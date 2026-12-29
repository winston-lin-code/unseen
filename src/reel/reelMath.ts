import { REEL_SAMPLE_MS } from '../../shared/wave3';
// Pure helpers for the round-end reveal reel: track decoding/interpolation, world→canvas
// mapping, timeline text. No DOM; unit-tested in tests/reel-math.test.ts.
import type { ReelMoment, ReelTrack, RoundReel } from '../../shared/wave3';

export interface ReelSample { t: number; x: number; z: number; alive: boolean; clinging: boolean; lantern: boolean }

/** Flags bit0 alive, bit1 clinging, bit2 lantern (shared/wave3.ts ReelTrack). */
export function decodeSamples(samples: readonly number[] | undefined): ReelSample[] {
  const out: ReelSample[] = [];
  if (!samples) return out;
  for (let i = 0; i + 3 < samples.length; i += 4) {
    const t = samples[i], x = samples[i + 1], z = samples[i + 2], flags = samples[i + 3];
    if (![t, x, z].every(Number.isFinite)) continue;
    out.push({ t, x, z, alive: (flags & 1) === 1, clinging: (flags & 2) === 2, lantern: (flags & 4) === 4 });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

/** Index of the last sample with s.t <= t (-1 when t precedes every sample). */
export function sampleIndexAt(samples: readonly ReelSample[], t: number): number {
  let lo = 0, hi = samples.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= t) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

/**
 * State of a track at time t (seconds since round start). Position is linear between samples;
 * flags come from the latest sample at or before t. Before the first sample the player is not
 * in the round yet (undefined); after the last sample the last state holds.
 */
export function sampleAt(samples: readonly ReelSample[], t: number): ReelSample | undefined {
  if (!samples.length) return undefined;
  const i = sampleIndexAt(samples, t);
  if (i < 0) return undefined;
  const a = samples[i];
  const b = samples[i + 1];
  if (!b || b.t <= a.t) return { ...a, t };
  // The server skips samples while nothing changes, so a long gap means "stood still": hold the
  // earlier position and only move during the final sample interval before the next sample.
  const step = REEL_SAMPLE_MS / 1000;
  const moveFrom = Math.max(a.t, b.t - step);
  if (t <= moveFrom) return { ...a, t };
  const f = Math.max(0, Math.min(1, (t - moveFrom) / (b.t - moveFrom)));
  return { ...a, t, x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
}

/** Path points from `since` to `t` (inclusive of the interpolated head at t). */
export function trailBetween(samples: readonly ReelSample[], since: number, t: number): ReelSample[] {
  const out: ReelSample[] = [];
  if (t < since) return out;
  const head = sampleAt(samples, t);
  const start = sampleAt(samples, since);
  if (start && since < t) out.push(start);
  for (const s of samples) if (s.t > since && s.t < t) out.push(s);
  if (head) out.push(head);
  return out;
}

export interface ReelDeath { t: number; x: number; z: number }

/** Moments a track went from alive to not alive. */
export function deathsOf(samples: readonly ReelSample[]): ReelDeath[] {
  const out: ReelDeath[] = [];
  for (let i = 1; i < samples.length; i++) if (samples[i - 1].alive && !samples[i].alive) out.push({ t: samples[i].t, x: samples[i].x, z: samples[i].z });
  return out;
}

export interface Bounds { minX: number; maxX: number; minZ: number; maxZ: number }

/** Map extent from its bounds, floors and collision footprints (whichever is widest). */
export function mapExtent(map: { bounds?: Bounds; floors?: Array<{ x: number; z: number; width: number; depth: number }>; collisions?: Bounds[] }): Bounds {
  const b: Bounds = map.bounds ? { ...map.bounds } : { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const f of map.floors ?? []) {
    b.minX = Math.min(b.minX, f.x - f.width / 2); b.maxX = Math.max(b.maxX, f.x + f.width / 2);
    b.minZ = Math.min(b.minZ, f.z - f.depth / 2); b.maxZ = Math.max(b.maxZ, f.z + f.depth / 2);
  }
  for (const c of map.collisions ?? []) {
    b.minX = Math.min(b.minX, c.minX); b.maxX = Math.max(b.maxX, c.maxX);
    b.minZ = Math.min(b.minZ, c.minZ); b.maxZ = Math.max(b.maxZ, c.maxZ);
  }
  if (!Number.isFinite(b.minX) || !Number.isFinite(b.minZ) || b.maxX <= b.minX || b.maxZ <= b.minZ) return { minX: -30, maxX: 30, minZ: -22, maxZ: 22 };
  return b;
}

/** canvasX = ox + x * scale, canvasY = oy + z * scale (top-down, +z down the screen). */
export interface View { scale: number; ox: number; oy: number }

/** Fits the bounds into a width×height canvas with padding, preserving aspect, centred. */
export function fitView(bounds: Bounds, width: number, height: number, padding = 16): View {
  const w = Math.max(1, width - padding * 2), h = Math.max(1, height - padding * 2);
  const bw = Math.max(1e-6, bounds.maxX - bounds.minX), bh = Math.max(1e-6, bounds.maxZ - bounds.minZ);
  const scale = Math.min(w / bw, h / bh);
  const cx = (bounds.minX + bounds.maxX) / 2, cz = (bounds.minZ + bounds.maxZ) / 2;
  return { scale, ox: width / 2 - cx * scale, oy: height / 2 - cz * scale };
}

/** A view zoomed by `zoom` around world point `focus`, which lands in the canvas centre. */
export function focusView(base: View, width: number, height: number, focus: { x: number; z: number }, zoom: number): View {
  const scale = base.scale * Math.max(1, zoom);
  return { scale, ox: width / 2 - focus.x * scale, oy: height / 2 - focus.z * scale };
}

/** Linear blend between two views (0 = a, 1 = b), for smooth zoom in/out. */
export function lerpView(a: View, b: View, f: number): View {
  const k = Math.max(0, Math.min(1, f));
  return { scale: a.scale + (b.scale - a.scale) * k, ox: a.ox + (b.ox - a.ox) * k, oy: a.oy + (b.oy - a.oy) * k };
}

export function worldToCanvas(view: View, x: number, z: number): { x: number; y: number } {
  return { x: view.ox + x * view.scale, y: view.oy + z * view.scale };
}

export function canvasToWorld(view: View, cx: number, cy: number): { x: number; z: number } {
  return { x: (cx - view.ox) / view.scale, z: (cy - view.oy) / view.scale };
}

/** "4:12" (minutes:seconds, floor). */
export function formatReelTime(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function momentLine(m: Pick<ReelMoment, 't' | 'text'>): string {
  return `${formatReelTime(m.t)} — ${m.text}`;
}

/** First near-miss strictly after `from` and at or before `to` (autoplay pauses on these). */
export function nextNearMiss(moments: readonly ReelMoment[], from: number, to: number): ReelMoment | undefined {
  let best: ReelMoment | undefined;
  for (const m of moments) if (m.kind === 'nearMiss' && m.t > from && m.t <= to && (!best || m.t < best.t)) best = m;
  return best;
}

/** The most recent moment within `window` seconds before t (for the caption). */
export function activeMoment(moments: readonly ReelMoment[], t: number, window: number): ReelMoment | undefined {
  let best: ReelMoment | undefined;
  for (const m of moments) if (m.t <= t && t - m.t <= window && (!best || m.t >= best.t)) best = m;
  return best;
}

export const REEL_SPEEDS = [1, 4, 16] as const;
export type ReelSpeed = (typeof REEL_SPEEDS)[number];

/** Default playback speed: about 30 s for the whole round, never slower than 1x. */
export function defaultSpeed(durationSec: number): ReelSpeed {
  if (durationSec <= 40) return 1;
  if (durationSec <= 150) return 4;
  return 16;
}

export function reelHeadline(winner: RoundReel['winner'], mode?: string): string {
  if (winner === 'humans') return mode === 'purge' ? 'THE SOLDIERS WIN' : 'THE HUMANS WIN';
  if (winner === 'entity') return 'THE UNSEEN WINS';
  return 'ROUND OVER';
}

/** Distinct, non-red colours for human dots (red is the Unseen's). */
const HUMAN_COLOURS = ['#9fd8cf', '#ffd27d', '#8fb8ff', '#c7a6ff', '#9fe88f', '#ffa86b', '#f29fd3', '#e6e6e6'];
export function humanColour(index: number): string { return HUMAN_COLOURS[((index % HUMAN_COLOURS.length) + HUMAN_COLOURS.length) % HUMAN_COLOURS.length]; }
export const ENTITY_COLOUR = '#ff3d5e';

export interface PreparedTrack { id: string; name: string; role: ReelTrack['role']; colour: string; samples: ReelSample[]; deaths: ReelDeath[] }

/** Decodes every track once and assigns colours (humans in order, the Unseen red). */
export function prepareTracks(tracks: readonly ReelTrack[]): PreparedTrack[] {
  let h = 0;
  return tracks.map((tr) => {
    const samples = decodeSamples(tr.samples);
    return { id: tr.id, name: tr.name, role: tr.role, colour: tr.role === 'entity' ? ENTITY_COLOUR : humanColour(h++), samples, deaths: deathsOf(samples) };
  });
}
