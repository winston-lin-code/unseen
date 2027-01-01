/**
 * Plays the real GameAudio graph (rooms, walls, limiter) into an OfflineAudioContext and measures it:
 * `npx vite`, then open /tools/audio/render.html. `?only=step` filters, results land in `window.results`.
 * dB figures are at the output with the default volume; `second` is the loudest separate hit that
 * follows the main one, which is how a footstep that sounds like two is caught without ears.
 */
import { GameAudio } from '../../src/audio';
import { RECORDINGS } from '../../src/soundscape/recordings';
import type { MapId } from '../../shared/protocol';

type Api = GameAudio & Record<string, any>;
interface Scene { name: string; map?: MapId; seconds?: number; at?: [number, number, number]; yaw?: number; seeds?: number; run: (a: Api) => void; tick?: (a: Api, t: number) => void; ambience?: boolean }
export interface Row { name: string; peak: number; loud: number; heard: number; rms: number; centroid: number; tail: number; second: number; hits: number; jump: number; clipped: number; voices: number; pan: number }

const RATE = 48000, START = 0.5;
let seconds = 3, last: OfflineAudioContext | undefined;
class Offline extends OfflineAudioContext {
  constructor() { super(2, Math.ceil(RATE * seconds), RATE); last = this; }
  override get state(): AudioContextState { return 'running'; }
  override async resume(): Promise<void> { /* already "running" */ }
  async close(): Promise<void> { /* nothing to close */ }
}
Object.defineProperty(window, 'AudioContext', { value: Offline, configurable: true });
Object.defineProperty(navigator, 'userActivation', { value: { isActive: true }, configurable: true });
const random = (seed: number) => { let s = seed * 7919 + 1; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dB = (v: number) => 20 * Math.log10(Math.max(1e-7, v));

/** Decoded once: every later context borrows the same buffers. */
let library: { buffers: Map<string, AudioBuffer>; recorded: Map<string, AudioBuffer[]> } | undefined;
async function make(map: MapId): Promise<Api> {
  const audio = new GameAudio() as Api;
  audio.setAmbienceMap(map);
  await audio.unlock();
  const bank = (audio as any).bank;
  if (!library) {
    for (let i = 0; i < 400 && (bank.recorded.size < RECORDINGS.size || bank.worker); i++) await sleep(100);
    library = { buffers: bank.buffers, recorded: bank.recorded };
    const proto = Object.getPrototypeOf(bank); proto.warm = () => undefined; proto.loadRecordings = async () => undefined;
  } else { bank.buffers = new Map(library.buffers); bank.recorded = library.recorded; }
  (audio as any).applyRoom();
  return audio;
}

/** A-weighting: how strongly the ear takes a frequency. */
const ear = (f: number) => { const g = f * f; return 1.2589 * (12194 ** 2 * g * g) / ((g + 20.6 ** 2) * Math.sqrt((g + 107.7 ** 2) * (g + 737.9 ** 2)) * (g + 12194 ** 2)); };
function spectrum(x: Float32Array, from: number): { centroid: number; heard: number } {
  // Energy-weighted mean frequency over overlapping 2048-point windows.
  const n = 2048; let top = 0, sum = 0, heard = 0;
  for (let at = from; at + n < x.length && at < from + RATE * 2; at += n / 2) {
    const re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = x[at + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
    for (let len = 2; len <= n; len <<= 1) for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const a = -2 * Math.PI * k / len, c = Math.cos(a), s = Math.sin(a), p = i + k, q = p + len / 2;
      const r = re[q] * c - im[q] * s, m = re[q] * s + im[q] * c; re[q] = re[p] - r; im[q] = im[p] - m; re[p] += r; im[p] += m;
    }
    let now = 0;
    for (let k = 1; k < n / 2; k++) { const e = re[k] ** 2 + im[k] ** 2, hz = k * RATE / n; top += e * hz; sum += e; now += e * ear(hz) ** 2; }
    heard = Math.max(heard, now);
  }
  return { centroid: sum ? top / sum : 0, heard: dB(Math.sqrt(heard * 2 / 0.375) / n) };
}

function measure(name: string, buffer: AudioBuffer, voices: number): Row {
  const l = buffer.getChannelData(0), r = buffer.getChannelData(1), from = Math.floor(START * RATE);
  let peak = 0, clipped = 0, jump = 0, el = 0, er = 0;
  for (let i = from; i < l.length; i++) { const v = Math.max(Math.abs(l[i]), Math.abs(r[i])); if (v > peak) peak = v; if (v >= 0.999) clipped++; jump = Math.max(jump, Math.abs(l[i] - l[i - 1]), Math.abs(r[i] - r[i - 1])); el += l[i] ** 2; er += r[i] ** 2; }
  const hop = Math.floor(RATE * 0.012), env: number[] = [];
  for (let i = from; i + hop < l.length; i += hop) { let e = 0; for (let k = 0; k < hop; k++) e += l[i + k] ** 2 + r[i + k] ** 2; env.push(Math.sqrt(e / hop / 2)); }
  const main = env.indexOf(Math.max(...env));
  let loud = 0; for (let i = 0; i + 4 <= env.length; i++) { let e = 0; for (let k = 0; k < 4; k++) e += env[i + k] ** 2; loud = Math.max(loud, Math.sqrt(e / 4)); }
  // Separate hits: a rise of 6 dB out of the lowest point since the last one.
  let hits = 1, second = 0, low = env[main];
  for (let i = main + 1; i < env.length; i++) { low = Math.min(low, env[i]); if (env[i] > low * 2 && env[i] > env[main] * 0.03) { second = Math.max(second, env[i]); let top = i; while (top + 1 < env.length && env[top + 1] >= env[top]) top++; second = Math.max(second, env[top]); if (env[top] > env[main] * 0.1) hits++; i = top; low = env[top]; } }
  let end = env.length - 1; while (end > 0 && env[end] < env[main] * 0.001) end--;
  const act = env.filter((v) => v > env[main] * 0.03); const rms = Math.sqrt(act.reduce((s, v) => s + v * v, 0) / Math.max(1, act.length));
  const mid = new Float32Array(l.length); for (let i = 0; i < l.length; i++) mid[i] = (l[i] + r[i]) / 2;
  return { name, peak: dB(peak), loud: dB(loud), rms: dB(rms), ...spectrum(mid, from), tail: end * 0.012, second: second ? dB(second / env[main]) : -99, hits, jump, clipped, voices, pan: (er - el) / Math.max(1e-12, er + el) };
}

async function render(scene: Scene, seed: number): Promise<{ row: Row; buffer: AudioBuffer }> {
  const real = Math.random; Math.random = random(seed);
  try {
    seconds = scene.seconds ?? 3;
    const a = await make(scene.map ?? 'hollow-lane'), context = last!;
    const [x, y, z] = scene.at ?? [0, 1.6, 0];
    a.setListener({ position: { x, y, z }, yaw: scene.yaw ?? 0 });
    if (scene.ambience) { const log: string[] = (window as any).events = []; a.onAmbientEvent = (kind: unknown) => log.push(`${context.currentTime.toFixed(0)} ${String(kind)}`); a.startAmbience(); }
    let voices = 0;
    const go = (at: number, then: () => void) => { void OfflineAudioContext.prototype.suspend.call(context, at).then(() => { then(); voices = Math.max(voices, a.activeVoiceCount); return OfflineAudioContext.prototype.resume.call(context); }); };
    go(START, () => scene.run(a));
    // The game calls update() every frame.
    for (let t = START + 1 / 30; t < seconds - 0.05; t += 1 / 30) { const at = t; go(at, () => { scene.tick?.(a, at); a.update(); }); }
    const buffer = await context.startRendering();
    return { row: measure(scene.name, buffer, voices), buffer };
  } finally { Math.random = real; }
}

const inFront = (d: number, y = 0) => ({ x: 0, y, z: -d });
const own = (o = {}) => (a: Api) => a.footstep('human', o);
const SCENES: Scene[] = [
  ...([['grass', 'hollow-lane', -13, 12], ['asphalt', 'hollow-lane', -9, 0], ['sidewalk', 'hollow-lane', -9, 5.6], ['gravel', 'hollow-lane', 1, -20.1], ['wood', 'hollow-lane', -4, -10], ['woodchips', 'hollow-lane', -20, 20.5], ['earth', 'hollow-lane', 6, 21],
    ['tile', 'starfall-galleria', -4, 0], ['carpet', 'starfall-galleria', -20, 13], ['metal', 'halcyon-ferry', 2, 11], ['snow', 'grand-aspen', 28, -19], ['stone', 'ashgrove-manor', -22, -6]] as const)
    .flatMap(([surface, map, x, z]) => {
      const k = 1.6, at: [number, number, number] = [x * k, 1.6, z * k];
      return [
        { name: `step own ${surface}`, map: map as MapId, at, seeds: 6, run: own() },
        { name: `step sprint ${surface}`, map: map as MapId, at, seeds: 6, run: own({ sprint: true }) },
        { name: `land ${surface}`, map: map as MapId, at, seeds: 6, run: (a: Api) => a.land('human', 4.5) },
        { name: `step claw ${surface}`, map: map as MapId, at, seeds: 6, run: (a: Api) => a.footstep('entity', {}) },
      ] as Scene[];
    }),
  ...[3, 8, 16, 28].map((d): Scene => ({ name: `step other ${d} m`, seeds: 6, at: [-9, 1.6, 0], run: (a) => a.footstep('human', { position: { x: -9 + d, y: 0, z: 0 } }) })),
  { name: 'claws grip own', at: [-32.2, 1.6, -18], seeds: 6, run: (a) => a.clingScrape(undefined) },
  { name: 'claws crawl own', at: [-32.2, 1.6, -18], seeds: 6, run: (a) => a.clingScrape(undefined, 0.45) },
  { name: 'claws crawl ceiling 7 m', map: 'ashgrove-manor', at: [0, 1.6, 0], seeds: 6, run: (a) => a.clingScrape({ x: 2, y: 7.5, z: 0 }, 0.6) },
  { name: 'claws crawl wall 7 m', map: 'ashgrove-manor', at: [0, 1.6, 0], seeds: 6, run: (a) => a.clingScrape({ x: 6.5, y: 1, z: 0 }, 0.6) },
  { name: 'pounce own', run: (a) => a.pounce(undefined) },
  { name: 'pounceLand own', run: (a) => a.pounceLand(undefined) },
  { name: 'pounceLand 6 m', run: (a) => a.pounceLand(inFront(6)) },
  ...[2, 10, 25, 50].map((d): Scene => ({ name: `blast ${d} m`, seconds: 6, run: (a) => a.blast(inFront(d)) })),
  ...[2, 10, 25].map((d): Scene => ({ name: `tripAlarm ${d} m`, seconds: 6, run: (a) => a.tripAlarm(inFront(d)) })),
  ...[2, 10].map((d): Scene => ({ name: `stabWindup ${d} m`, seconds: 4, run: (a) => a.stabWindup(inFront(d)) })),
  { name: 'stabWindup own', seconds: 4, run: (a) => a.stabWindup(undefined) },
  { name: 'rifle own', run: (a) => a.shot('rifle') },
  { name: 'rifle 10 m', run: (a) => a.shot('rifle', inFront(10)) },
  { name: 'shotgun own', run: (a) => a.shot('shotgun') },
  { name: 'roar 5 m', run: (a) => a.playCue('reveal', inFront(5)) },
  { name: 'hit own', run: (a) => a.playCue('hit') },
  { name: 'bottle 10 m', run: (a) => a.shatter(inFront(10)) },
  { name: 'everything at once', seconds: 5, run: (a) => { for (let i = 0; i < 4; i++) { a.shot('rifle'); a.blast(inFront(3 + i)); a.tripAlarm(inFront(4)); a.playCue('reveal', inFront(3)); } } },
  ...(['carAlarm', 'busHorn', 'garageDoor', 'television', 'mailbox', 'pumpkin', 'streetlight', 'window', 'doorbell'] as const).flatMap((kind): Scene[] => [
    { name: `reactive ${kind} 5 m`, seconds: 8, run: (a) => a.reactive?.(kind, 'start', inFront(5), 'a') },
    { name: `reactive ${kind} stopped`, seconds: 5, run: (a) => a.reactive?.(kind, 'start', inFront(5), 'a'), tick: (a, t) => { if (t > 1.5 && !(a as any).__s) { (a as any).__s = true; a.reactive?.(kind, 'stop', inFront(5), 'a'); } } },
    { name: `reactive ${kind} sabotage`, seconds: 7, run: (a) => a.reactive?.(kind, 'sabotage', inFront(5), 'a') },
  ]),
  { name: 'reactive machine sabotage', seconds: 9, run: (a) => a.reactive?.('machine', 'sabotage', inFront(5), 'm') },
  { name: 'machine wrecked', seconds: 9, run: (a) => a.machineTurn('wrecked', inFront(5)) },
  ...(['hollow-lane', 'ashgrove-manor', 'research-facility'] as const).map((map): Scene => ({ name: `ambience ${map} 60 s`, map, ambience: true, seconds: 60, at: [-9, 1.6, 2], run: () => undefined })),
  { name: 'ambience hollow-lane 240 s', ambience: true, seconds: 240, at: [-9, 1.6, 2], run: () => undefined },
];

declare global { interface Window { results?: Row[]; renderScene?: (name: string, seed?: number) => Promise<{ row: Row; buffer: AudioBuffer }>; SCENES?: Scene[] } }
window.SCENES = SCENES;
window.renderScene = (name, seed = 1) => render(SCENES.find((s) => s.name === name)!, seed);
const only = new URLSearchParams(location.search).get('only') ?? '';
const rows: Row[] = [];
for (const scene of SCENES.filter((s) => only !== 'none' && new RegExp(only).test(s.name))) {
  const takes: Row[] = [];
  for (let seed = 1; seed <= (scene.seeds ?? 1); seed++) takes.push((await render(scene, seed)).row);
  const row = { ...takes[0] };
  for (const key of ['peak', 'loud', 'heard', 'rms', 'centroid', 'tail', 'pan'] as const) row[key] = takes.reduce((s, t) => s + t[key], 0) / takes.length;
  for (const key of ['second', 'hits', 'jump', 'clipped', 'voices'] as const) row[key] = Math.max(...takes.map((t) => t[key]));
  rows.push(row);
  document.querySelector('#out')!.textContent = rows.map((r) => `${r.name.padEnd(32)} peak ${r.peak.toFixed(1).padStart(6)}  loud ${r.loud.toFixed(1).padStart(6)}  heard ${r.heard.toFixed(1).padStart(6)}  centre ${r.centroid.toFixed(0).padStart(5)} Hz  tail ${r.tail.toFixed(2)} s  second ${r.second.toFixed(0).padStart(4)}  hits ${r.hits}  jump ${r.jump.toFixed(3)}  clip ${r.clipped}  voices ${r.voices}  pan ${r.pan.toFixed(2)}`).join('\n');
}
window.results = rows;
