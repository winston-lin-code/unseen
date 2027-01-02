/**
 * Things in a place that answer back: a parked car's alarm, a doorbell, a television left on. Each one is
 * anchored to something the map already has (a box, a house number, a pumpkin), so it follows the layout.
 * The server owns what is happening to them; a snapshot carries only the few that are not at rest.
 * They inform and unsettle. They never hurt, block, heal or hand anything out.
 */
import { groundAt } from './maps/mapRules.js';
import { getMap } from './maps/registry.js';
import type { DecorKind, GrayboxMap } from './maps/types.js';
import type { BlackoutState, MapId, Vec3 } from './protocol.js';

export type ReactiveKind = 'carAlarm' | 'busHorn' | 'garageDoor' | 'television' | 'mailbox' | 'pumpkin' | 'streetlight' | 'window' | 'doorbell';
/** on: doing its thing. voice: a television speaking in a stolen voice. out: no power (blackout). broken: until the round ends. */
export type ReactiveState = 'on' | 'voice' | 'out' | 'broken';
/** `endsAt` 0 = lasts the round. An entry stays in the list a while after `endsAt`: the thing is at rest and cannot be set off yet. */
export interface ReactiveEntry { id: string; state: ReactiveState; startedAt: number; endsAt: number }

export interface ReactiveObject {
  id: string;
  kind: ReactiveKind;
  /** Its middle, where it is seen and heard. */
  position: Vec3;
  /** The way its front looks: 0 = +z, a quarter turn = +x (three's rotation.y). */
  facing: number;
  /** World x/y/z extent, for reach and for what hits it. */
  size: Vec3;
}

interface ReactiveRule {
  /** How long it goes on, then how long nobody can set it off again. */
  runMs: number;
  restMs: number;
  /** Loud enough to be a noise in the world. */
  loud: boolean;
  /** Runs on electricity: a blackout stops it. */
  powered: boolean;
  /** A bullet or a thrown prop sets it off, or breaks it for the round. */
  hit: 'on' | 'broken' | undefined;
  /** E: verb and noun of the prompt. Absent = too small a thing to spend a prompt on. */
  use?: readonly [verb: string, noun: string];
  /** Name on the Disturb key. */
  name: string;
  /** Fixed to a wall: reached from its front only. */
  onWall?: boolean;
}

export const REACTIVE: Record<ReactiveKind, ReactiveRule> = {
  carAlarm: { runMs: 11_000, restMs: 20_000, loud: true, powered: true, hit: 'on', use: ['Set off', 'car alarm'], name: 'Car alarm' },
  busHorn: { runMs: 2600, restMs: 15_000, loud: true, powered: true, hit: undefined, use: ['Sound', 'bus horn'], name: 'Bus horn' },
  garageDoor: { runMs: 7000, restMs: 9000, loud: true, powered: false, hit: 'on', use: ['Drop', 'truck door'], name: 'Truck door' },
  television: { runMs: 14_000, restMs: 9000, loud: true, powered: true, hit: 'broken', use: ['Turn up', 'television'], name: 'Television' },
  mailbox: { runMs: 1800, restMs: 9000, loud: true, powered: false, hit: 'on', use: ['Rattle', 'mailbox'], name: 'Mailbox', onWall: true },
  pumpkin: { runMs: 5000, restMs: 9000, loud: false, powered: false, hit: 'on', name: 'Pumpkin' },
  streetlight: { runMs: 7000, restMs: 9000, loud: false, powered: true, hit: 'on', name: 'Streetlight' },
  window: { runMs: 8000, restMs: 14_000, loud: false, powered: true, hit: 'broken', name: 'Window', onWall: true },
  doorbell: { runMs: 2200, restMs: 9000, loud: true, powered: true, hit: undefined, use: ['Ring', 'doorbell'], name: 'Doorbell', onWall: true },
};

/** E reaches this far from the thing's edge. */
export const REACTIVE_REACH = 1.5;
/** Disturb: as far as it always reached, at whatever stands in the middle of the view. */
export const REACTIVE_SIGHT = 12;
export const REACTIVE_SIGHT_ANGLE = 20 * Math.PI / 180;
/** A decoy that lands this close to a front door rings its bell. */
export const DOORBELL_RANGE = 4;
/** A stolen voice thrown this close to a television comes out of it. */
export const TELEVISION_RANGE = 3;
/** One player sets things off by hand no faster than this. */
export const REACTIVE_TOUCH_MS = 1200;
export const REACTIVE_NOISE_MS = 3000;
/** Noises made by these start with this: their own sound is played instead of the usual one. */
export const REACTIVE_NOISE = 'r-';

// ---- Where they are ------------------------------------------------------------------------------

interface Placed {
  id: string;
  kind: ReactiveKind;
  /** What the map already has there. `n`: which one of that decor, in map order. */
  on: { box: string } | { sign: string } | { decor: DecorKind; n: number };
  facing: number;
  /** -1..1 across the box on each axis (default its middle). */
  at?: readonly [number, number, number];
  /** Metres to the viewer's right, up, and out toward the viewer. */
  shift?: readonly [number, number, number];
  /** Exact height above 0 instead of the anchor's. */
  y?: number;
  /** World extent when it is not the whole box. */
  size?: readonly [number, number, number];
}

const EAST = Math.PI / 2, SOUTH = Math.PI, WEST = -Math.PI / 2;
const TV = [0.72, 0.54, 0.5] as const, BELL = [0.2, 0.3, 0.2] as const, BOX = [0.46, 0.34, 0.34] as const, PUMPKIN = [0.6, 0.6, 0.6] as const;
/** In front of the curtains, behind the bars of the frame. */
const PANE = [0, 0, 0.035] as const;

/** Add a map here and it is done: the server, the prompts and the drawing all read this. */
const PLACES: Partial<Record<MapId, readonly Placed[]>> = {
  'starfall-galleria': [
    { id: 'tv-rewind', kind: 'television', on: { box: 'rewind' }, at: [0,0,1], shift: [0,0,0.19], y: 1.32, size: TV, facing: 0 },
  ],
  'hollow-lane': [
    { id: 'car-sedan', kind: 'carAlarm', on: { box: 'stalled-sedan' }, facing: EAST },
    { id: 'car-pickup', kind: 'carAlarm', on: { box: 'parked-pickup' }, facing: WEST },
    { id: 'bus-horn', kind: 'busHorn', on: { box: 'school-bus' }, at: [0, 0, 1], size: [2.6, 2.9, 2.6], facing: 0 },
    { id: 'truck-door', kind: 'garageDoor', on: { box: 'moving-truck' }, at: [-1, 0.1, 0], shift: [0, 0, 0.1], size: [0.4, 2.3, 2], facing: WEST },
    { id: 'tv-no7', kind: 'television', on: { box: 'no7-counter' }, at: [0, 1, 0], shift: [0, 0.29, 0], size: TV, facing: 0 },
    { id: 'tv-no9', kind: 'television', on: { box: 'no9-boxes' }, at: [0, 1, 0], shift: [0, 0.29, 0], size: TV, facing: 0.5 },
    { id: 'tv-no4', kind: 'television', on: { box: 'no4-piano' }, at: [0, 1, 0], shift: [0, 0.29, 0], size: TV, facing: SOUTH },
    { id: 'bell-no7', kind: 'doorbell', on: { sign: 'number-7' }, shift: [0, -0.46, 0], size: BELL, facing: 0 },
    { id: 'bell-no9', kind: 'doorbell', on: { sign: 'number-9' }, shift: [0, -0.46, 0], size: BELL, facing: 0 },
    { id: 'bell-no4', kind: 'doorbell', on: { box: 'no4-front-east' }, at: [-1, 0, -1], shift: [-0.45, 0, 0.02], y: 1.45, size: BELL, facing: SOUTH },
    { id: 'mail-no7', kind: 'mailbox', on: { sign: 'number-7' }, shift: [0.95, -0.42, 0.1], size: BOX, facing: 0 },
    { id: 'mail-no9', kind: 'mailbox', on: { sign: 'number-9' }, shift: [0.95, -0.42, 0.1], size: BOX, facing: 0 },
    { id: 'window-no7', kind: 'window', on: { decor: 'window', n: 1 }, shift: PANE, facing: 0 },
    { id: 'window-no7-west', kind: 'window', on: { decor: 'window', n: 0 }, shift: PANE, facing: 0 },
    { id: 'window-no9', kind: 'window', on: { decor: 'window', n: 9 }, shift: PANE, facing: 0 },
    { id: 'window-no4', kind: 'window', on: { decor: 'window', n: 16 }, shift: PANE, facing: SOUTH },
    { id: 'streetlight', kind: 'streetlight', on: { box: 'streetlight-pole' }, at: [0, 1, 0], size: [1, 0.9, 1], facing: 0 },
    { id: 'pumpkin-no7', kind: 'pumpkin', on: { decor: 'pumpkin', n: 0 }, size: PUMPKIN, facing: 0 },
    { id: 'pumpkin-no9', kind: 'pumpkin', on: { decor: 'pumpkin', n: 2 }, size: PUMPKIN, facing: 0 },
    { id: 'pumpkin-no4', kind: 'pumpkin', on: { decor: 'pumpkin', n: 4 }, size: PUMPKIN, facing: 0 },
    { id: 'pumpkin-kerb', kind: 'pumpkin', on: { decor: 'pumpkin', n: 10 }, size: PUMPKIN, facing: 0 },
  ],
};

function place(map: GrayboxMap, p: Placed): ReactiveObject | undefined {
  let at: Vec3, size: Vec3 = { x: 0.3, y: 0.3, z: 0.3 };
  if ('box' in p.on) {
    const id = p.on.box, box = map.geometry.find(b => b.id === id);
    if (!box) return undefined;
    const [u, v, w] = p.at ?? [0, 0, 0];
    at = { x: box.position.x + u * box.size.x / 2, y: box.position.y + v * box.size.y / 2, z: box.position.z + w * box.size.z / 2 };
    size = { ...box.size };
  } else if ('sign' in p.on) {
    const id = p.on.sign, sign = map.signs?.find(s => s.id === id);
    if (!sign) return undefined;
    at = { ...sign.position };
  } else {
    const { decor, n } = p.on, item = map.decor?.filter(d => d.kind === decor)[n];
    if (!item) return undefined;
    const hung = decor === 'window';
    at = { x: item.x, y: hung ? item.y ?? 1.75 : (item.y ?? 0) + groundAt(map, item.x, item.z) + 0.25 * (item.scale ?? 1), z: item.z };
    if (hung) { const [wide, high] = item.size ?? [1.6, 1.3], across = Math.abs(Math.sin(p.facing)) > 0.5; size = { x: across ? 0.06 : wide, y: high, z: across ? wide : 0.06 }; }
  }
  const [right, up, out] = p.shift ?? [0, 0, 0], sin = Math.sin(p.facing), cos = Math.cos(p.facing);
  at = { x: at.x + cos * right + sin * out, y: p.y ?? at.y + up, z: at.z - sin * right + cos * out };
  if (p.size) size = { x: p.size[0], y: p.size[1], z: p.size[2] };
  return { id: p.id, kind: p.kind, position: at, facing: p.facing, size };
}

/** How many a map asks for (an anchor that left the map is skipped; the tests notice). */
export const reactiveCount = (mapId: MapId) => PLACES[mapId]?.length ?? 0;

const placed = new Map<MapId, readonly ReactiveObject[]>();
export function reactiveObjects(mapId: MapId | undefined): readonly ReactiveObject[] {
  if (!mapId) return [];
  let list = placed.get(mapId);
  if (!list) {
    const map = getMap(mapId);
    list = (PLACES[mapId] ?? []).map(p => place(map, p)).filter((o): o is ReactiveObject => !!o);
    placed.set(mapId, list);
  }
  return list;
}

// ---- Finding one ---------------------------------------------------------------------------------

type Flat = { x: number; z: number };
const past = (v: number, half: number) => Math.max(0, Math.abs(v) - half);
/** Metres across the ground from a point to the thing's edge. */
const edgeDistance = (o: ReactiveObject, p: Flat) => Math.hypot(past(p.x - o.position.x, o.size.x / 2), past(p.z - o.position.z, o.size.z / 2));
const inFront = (o: ReactiveObject, p: Flat) => (p.x - o.position.x) * Math.sin(o.facing) + (p.z - o.position.z) * Math.cos(o.facing) > 0;
/** Angle between where `yaw` looks and the nearest part of the thing. */
function offAim(o: ReactiveObject, p: Flat, yaw: number): number {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const clamp = (v: number, c: number, half: number) => Math.max(c - half, Math.min(c + half, v));
  const along = Math.max(0, (o.position.x - p.x) * fx + (o.position.z - p.z) * fz);
  const dx = clamp(p.x + fx * along, o.position.x, o.size.x / 2) - p.x, dz = clamp(p.z + fz * along, o.position.z, o.size.z / 2) - p.z;
  const d = Math.hypot(dx, dz);
  return d < 1e-6 ? 0 : Math.acos(Math.max(-1, Math.min(1, (dx * fx + dz * fz) / d)));
}

export const findEntry = (entries: readonly ReactiveEntry[] | undefined, id: string) => entries?.find(e => e.id === id);
export const isActive = (e: ReactiveEntry | undefined, now: number) => !!e && (e.endsAt === 0 || now < e.endsAt);
/** At rest and powered: it can be set off. */
export const isReady = (entries: readonly ReactiveEntry[] | undefined, o: ReactiveObject) => !findEntry(entries, o.id);

interface Near { position: Vec3; rotation: number }

/** What E would set off from here: in arm's reach, in view, on its front side. */
export function reactiveInReach(objects: readonly ReactiveObject[], entries: readonly ReactiveEntry[] | undefined, who: Near): ReactiveObject | undefined {
  let best: ReactiveObject | undefined, bestD = REACTIVE_REACH;
  for (const o of objects) {
    const rule = REACTIVE[o.kind];
    if (!rule.use || !isReady(entries, o) || Math.abs(o.position.y - who.position.y - 1) > 1.6) continue;
    const d = edgeDistance(o, who.position);
    if (d > bestD || (rule.onWall && !inFront(o, who.position)) || offAim(o, who.position, who.rotation) > 0.8) continue;
    best = o; bestD = d;
  }
  return best;
}

/** What Disturb would set off: the one most squarely in view, the nearer of two alike. Walls do not stop it. */
export function reactiveInSight(objects: readonly ReactiveObject[], entries: readonly ReactiveEntry[] | undefined, who: Near): ReactiveObject | undefined {
  let best: ReactiveObject | undefined, bestScore = Infinity;
  for (const o of objects) {
    const d = edgeDistance(o, who.position), off = offAim(o, who.position, who.rotation), score = off + d * 0.01;
    if (d > REACTIVE_SIGHT || off > REACTIVE_SIGHT_ANGLE || score >= bestScore || !isReady(entries, o)) continue;
    best = o; bestScore = score;
  }
  return best;
}

/** Nearest of one kind around a point; things on a wall only count from their front. */
export function reactiveBeside(objects: readonly ReactiveObject[], kind: ReactiveKind, point: Flat, range: number): ReactiveObject | undefined {
  let best: ReactiveObject | undefined, bestD = range;
  for (const o of objects) {
    const d = o.kind === kind ? edgeDistance(o, point) : Infinity;
    if (d > bestD || (REACTIVE[kind].onWall && !inFront(o, point))) continue;
    best = o; bestD = d;
  }
  return best;
}

/** Everything a straight line from `a` to `b` touches, give or take `pad` metres. A point: a = b. */
export function reactivesTouched(objects: readonly ReactiveObject[], a: Vec3, b: Vec3, pad: number): ReactiveObject[] {
  return objects.filter(o => {
    let t0 = 0, t1 = 1;
    for (const k of ['x', 'y', 'z'] as const) {
      const lo = o.position[k] - o.size[k] / 2 - pad, hi = o.position[k] + o.size[k] / 2 + pad, d = b[k] - a[k];
      if (Math.abs(d) < 1e-9) { if (a[k] < lo || a[k] > hi) return false; continue; }
      const near = (lo - a[k]) / d, far = (hi - a[k]) / d;
      t0 = Math.max(t0, Math.min(near, far)); t1 = Math.min(t1, Math.max(near, far));
      if (t0 > t1) return false;
    }
    return true;
  });
}

// ---- What happens to them (server) -----------------------------------------------------------------

/** Set one off. False while it is busy, resting, broken or without power. */
export function startReactive(entries: ReactiveEntry[], o: ReactiveObject, now: number): boolean {
  if (!isReady(entries, o)) return false;
  entries.push({ id: o.id, state: 'on', startedAt: now, endsAt: now + REACTIVE[o.kind].runMs });
  return true;
}

/** A bullet, a thrown prop or a blast. Returns what it did, if anything. */
export function hitReactive(entries: ReactiveEntry[], o: ReactiveObject, now: number): 'on' | 'broken' | undefined {
  const does = REACTIVE[o.kind].hit;
  if (does === 'on') return startReactive(entries, o, now) ? 'on' : undefined;
  if (!does || findEntry(entries, o.id)?.state === 'broken') return undefined;
  replaceEntry(entries, { id: o.id, state: 'broken', startedAt: now, endsAt: 0 });
  return 'broken';
}

/** The television speaks. It may interrupt its own static, but not a blackout or a broken screen. */
export function speakThrough(entries: ReactiveEntry[], o: ReactiveObject, now: number, until: number): boolean {
  if (!canSpeak(entries, o)) return false;
  replaceEntry(entries, { id: o.id, state: 'voice', startedAt: now, endsAt: until });
  return true;
}
export function canSpeak(entries: readonly ReactiveEntry[], o: ReactiveObject): boolean {
  const state = findEntry(entries, o.id)?.state;
  return o.kind === 'television' && state !== 'out' && state !== 'broken';
}

/** A blackout falls: everything electric in it stops until the power is back. */
export function powerCut(entries: ReactiveEntry[], objects: readonly ReactiveObject[], blackout: BlackoutState, now: number) {
  for (const o of objects) {
    if (!REACTIVE[o.kind].powered || Math.hypot(o.position.x - blackout.position.x, o.position.z - blackout.position.z) > blackout.radius) continue;
    const had = findEntry(entries, o.id);
    if (had?.state === 'broken') continue;
    replaceEntry(entries, { id: o.id, state: 'out', startedAt: had?.state === 'out' ? had.startedAt : now, endsAt: Math.max(blackout.until, had?.state === 'out' ? had.endsAt : 0) });
  }
}

/** Drops what is over and rested. `speaking`: a stolen voice is still playing (a withdrawn one goes quiet at once). */
export function stepReactives(entries: readonly ReactiveEntry[], objects: readonly ReactiveObject[], now: number, speaking: boolean): ReactiveEntry[] {
  return entries.flatMap(e => {
    const o = objects.find(x => x.id === e.id);
    if (!o) return [];
    const entry = e.state === 'voice' && !speaking && e.endsAt > now ? { ...e, endsAt: now } : e;
    const rest = entry.state === 'out' ? 0 : REACTIVE[o.kind].restMs;
    return entry.endsAt === 0 || now < entry.endsAt + rest ? [entry] : [];
  });
}

function replaceEntry(entries: ReactiveEntry[], entry: ReactiveEntry) {
  const i = entries.findIndex(e => e.id === entry.id);
  if (i < 0) entries.push(entry); else entries[i] = entry;
}
