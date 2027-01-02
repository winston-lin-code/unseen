// Pure, server-authoritative rules for wave 3 (shared/wave3.ts): instant camera, scanner bands,
// pounce paths, Purge hitscan with lag compensation, weapon ammo, omen scheduling and the
// round-end reveal reel. The server composes these; tests exercise them without sockets.
import type { RoundWinner, Vec3 } from './protocol.js';
import type { GrayboxMap, MapCollision } from './maps/types.js';
import { groundAt, nearestWallFace } from './maps/mapRules.js';
import { lidAt, solidAt, spaceOf, type MapSpace } from './maps/space.js';
import { horizontalDistance } from './features.js';
import {
  ALARM_REACH, ALARM_SPAN, BOMB_DAMAGE, BOMB_RADIUS, CAMERA_CONE, CAMERA_RANGE, HIT_HEIGHT, HIT_RADIUS, MAX_REWIND_MS, OMEN_COPY, OMEN_DURATION_MS, OMEN_FIRST_MS,
  OMEN_GAP_MS, OMEN_KINDS, PRIMARY_WEAPONS, REEL_SAMPLE_MS, SCANNER_BANDS, TOOL_KINDS, WEAPONS,
  type OmenKind, type OmenState, type PrimaryWeapon, type ReelMoment, type ReelMomentKind, type ReelTrack, type RoundReel,
  type ScanBand, type ToolKind, type WeaponKind, type WeaponSpec, type WeaponState,
} from './wave3.js';

type Flat = { x: number; z: number };

export const EYE_HEIGHT = 1.6;
export const CROUCH_EYE_HEIGHT = 1.1;
export const PITCH_LIMIT = 1.45;
/** Shots may arrive this much early (network jitter) and still respect the weapon interval. */
export const FIRE_JITTER_MS = 20;
/** Entity feeding reach (m) from a downed soldier. */
export const FEED_RANGE = 2.2;
/** Position history kept per player for lag compensation. */
export const HISTORY_MS = 1000;

export function isToolKind(value: unknown): value is ToolKind {
  return typeof value === 'string' && (TOOL_KINDS as readonly string[]).includes(value);
}
export function isPrimaryWeapon(value: unknown): value is PrimaryWeapon {
  return typeof value === 'string' && (PRIMARY_WEAPONS as readonly string[]).includes(value);
}
export function isWeaponKind(value: unknown): value is WeaponKind {
  return value === 'pistol' || isPrimaryWeapon(value);
}

/** Validate a setLoadout message. Returns the fields to apply, or undefined if anything is invalid or nothing is set. */
export function parseLoadout(msg: unknown): { tool?: ToolKind; primary?: PrimaryWeapon } | undefined {
  if (!msg || typeof msg !== 'object') return undefined;
  const { tool, primary } = msg as Record<string, unknown>;
  if (tool === undefined && primary === undefined) return undefined;
  if (tool !== undefined && !isToolKind(tool)) return undefined;
  if (primary !== undefined && !isPrimaryWeapon(primary)) return undefined;
  return { ...(tool !== undefined ? { tool } : {}), ...(primary !== undefined ? { primary } : {}) };
}

export function clampPitch(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, value)) : 0;
}

/** Unit view direction; yaw 0 looks toward -Z (movement convention), pitch up positive. */
export function viewDirection(yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  return { x: -Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c };
}

// ---- Instant camera ----
/**
 * Is a body standing at `target` (feet position) inside the camera cone seen from `eye`?
 * Horizontal range and 2D line of sight; the cone is tested against five points up the body,
 * so a clinging Unseen overhead needs the camera tilted up.
 */
export function cameraCatches(map: ShotMap, eye: Vec3, yaw: number, pitch: number, target: Vec3, range = CAMERA_RANGE, cone = CAMERA_CONE, crouching = false): boolean {
  if (horizontalDistance(eye, target) > range) return false;
  if (!sightClear(map, eye, target, crouching)) return false;
  const dir = viewDirection(yaw, pitch);
  const minCos = Math.cos(cone);
  for (let i = 0; i <= 4; i++) {
    const v = { x: target.x - eye.x, y: target.y + HIT_HEIGHT * i / 4 - eye.y, z: target.z - eye.z };
    const len = Math.hypot(v.x, v.y, v.z);
    if (len < 1e-6) return true;
    if ((v.x * dir.x + v.y * dir.y + v.z * dir.z) / len >= minCos) return true;
  }
  return false;
}

export function scanBand(distance: number): ScanBand {
  if (distance <= SCANNER_BANDS.near) return 'near';
  if (distance <= SCANNER_BANDS.mid) return 'mid';
  return 'far';
}

// ---- Wall-cling ----
/** The human a blow lands on: the nearest in front within reach, with nothing solid between. */
export function strikeTarget<T extends { position: Vec3 }>(map: ShotMap, from: Vec3, yaw: number, pitch: number, prey: readonly T[], reach: number): T | undefined {
  const look = viewDirection(yaw, pitch), eye = { x: from.x, y: from.y + 1, z: from.z };
  let best: T | undefined, nearest = reach;
  for (const p of prey) {
    // The blow goes for the closest part of the body, head to knee.
    const y = Math.max(p.position.y + 0.5, Math.min(p.position.y + 1.6, eye.y));
    const dx = p.position.x - eye.x, dy = y - eye.y, dz = p.position.z - eye.z, d = Math.hypot(dx, dy, dz);
    if (d >= nearest) continue;
    if (d > 0.9 && (dx * look.x + dy * look.y + dz * look.z) / d < 0.35) continue;
    if (d > 0.3 && rayWallDistance(map, eye, { x: dx / d, y: dy / d, z: dz / d }, d) < d - 0.1) continue;
    best = p; nearest = d;
  }
  return best;
}

/** Closest distance from point p to segment ab, and the segment parameter there. */
export function segmentPointDistance(a: Flat, b: Flat, p: Flat): { distance: number; t: number } {
  const dx = b.x - a.x, dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  const t = len2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / len2));
  return { distance: Math.hypot(a.x + dx * t - p.x, a.z + dz * t - p.z), t };
}

/** First target (earliest along a→b) within `radius` of the swept segment. */
export function firstTouched<T>(a: Flat, b: Flat, targets: readonly T[], position: (target: T) => Flat, radius: number): T | undefined {
  let best: T | undefined, bestT = Infinity;
  for (const target of targets) {
    const { distance, t } = segmentPointDistance(a, b, position(target));
    if (distance <= radius && t < bestT) { best = target; bestT = t; }
  }
  return best;
}

// ---- Pipe bombs and trip alarms ----
export interface BombBody { position: Vec3; velocity: Vec3 }
/** One tick of a thrown pipe bomb: it falls, bounces off whatever it meets and rolls to a stop. */
export function stepBomb(space: MapSpace, bomb: BombBody, dt: number): void {
  const { position: p, velocity: v } = bomb;
  v.y -= 16 * dt;
  const steps = Math.max(1, Math.ceil(Math.hypot(v.x, v.y, v.z) * dt / 0.1));
  for (let i = 0; i < steps; i++) for (const axis of ['x', 'y', 'z'] as const) {
    const to = { ...p, [axis]: p[axis] + v[axis] * dt / steps };
    if (!solidAt(space, to.x, to.y, to.z, 0.08)) { p[axis] = to[axis]; continue; }
    v[axis] *= -0.4;
    if (axis === 'y') { v.x *= 0.7; v.z *= 0.7; if (Math.abs(v.y) < 1) v.y = 0; }
  }
}
/** Damage at a distance from a blast: full within 2 m, nothing at the edge. */
export const blastDamage = (distance: number): number => Math.round(BOMB_DAMAGE * Math.max(0, Math.min(1, (BOMB_RADIUS - distance) / (BOMB_RADIUS - 2))));

/** Where an alarm goes when a soldier points at a wall: its beam runs straight across to the next one. */
export function alarmBeam(map: GrayboxMap, eye: Vec3, yaw: number, pitch: number): { from: Vec3; to: Vec3 } | undefined {
  const look = viewDirection(yaw, pitch), d = rayWallDistance(map, eye, look, ALARM_REACH);
  if (d >= ALARM_REACH - 0.01) return undefined;
  const hit = { x: eye.x + look.x * d, y: eye.y + look.y * d, z: eye.z + look.z * d };
  const face = nearestWallFace(map, hit.x - look.x * 0.05, hit.z - look.z * 0.05, 0.3);
  if (!face) return undefined;
  const n = { x: face.normal.x, y: 0, z: face.normal.z };
  const from = { x: hit.x + n.x * 0.06, y: Math.max(groundAt(map, hit.x + n.x * 0.3, hit.z + n.z * 0.3) + 0.3, hit.y), z: hit.z + n.z * 0.06 };
  const span = rayWallDistance(map, from, n, ALARM_SPAN);
  return { from, to: { x: from.x + n.x * span, y: from.y, z: from.z + n.z * span } };
}
export function crossesBeam(beam: { from: Vec3; to: Vec3 }, feet: Vec3, height: number): boolean {
  return beam.from.y > feet.y && beam.from.y < feet.y + height && segmentPointDistance(beam.from, beam.to, feet).distance < 0.4;
}

// ---- Hitscan ----
/** Entry parameter (0..1) of 2D segment a→b into an axis-aligned box, or undefined if it misses. */
export function segmentBoxEntry(a: Flat, b: Flat, box: Pick<MapCollision, 'minX' | 'maxX' | 'minZ' | 'maxZ'>): number | undefined {
  let t0 = 0, t1 = 1;
  const d = { x: b.x - a.x, z: b.z - a.z };
  for (const [p, dp, min, max] of [[a.x, d.x, box.minX, box.maxX], [a.z, d.z, box.minZ, box.maxZ]] as const) {
    if (Math.abs(dp) < 1e-9) {
      if (p < min || p > max) return undefined;
      continue;
    }
    let near = (min - p) / dp, far = (max - p) / dp;
    if (near > far) [near, far] = [far, near];
    t0 = Math.max(t0, near); t1 = Math.min(t1, far);
    if (t0 > t1) return undefined;
  }
  return t0;
}

type ShotMap = Pick<GrayboxMap, 'collisions'> & Partial<Pick<GrayboxMap, 'geometry' | 'rises'>>;
const isWholeMap = (map: ShotMap): map is GrayboxMap => 'floors' in map && 'bounds' in map;
const spanCache = new WeakMap<object, Map<string, [number, number]>>();
/** Vertical extent [bottom, top] of each collision footprint, from the visual boxes that use it. */
export function collisionSpans(map: ShotMap): Map<string, [number, number]> {
  let spans = spanCache.get(map);
  if (spans) return spans;
  spans = new Map();
  for (const box of map.geometry ?? []) {
    if (!box.collisionId) continue;
    const lo = box.position.y - box.size.y / 2, hi = box.position.y + box.size.y / 2;
    const prev = spans.get(box.collisionId);
    spans.set(box.collisionId, prev ? [Math.min(prev[0], lo), Math.max(prev[1], hi)] : [lo, hi]);
  }
  spanCache.set(map, spans);
  return spans;
}

/**
 * Distance along a unit 3D ray to the first solid it really touches, or the floor, capped at range.
 * A footprint only stops the ray if the ray is inside the box's height while crossing it, so shots
 * pass over crates and low walls (and under nothing: footprints without a visual box are full height).
 */
export function rayWallDistance(map: ShotMap, origin: Vec3, dir: Vec3, range: number): number {
  const end = { x: origin.x + dir.x * range, z: origin.z + dir.z * range };
  const spans = collisionSpans(map);
  let best = range;
  for (const box of map.collisions) {
    const t = segmentBoxEntry(origin, end, box);
    if (t === undefined || t * range >= best) continue;
    const span = spans.get(box.id);
    if (span) {
      // Exit distance: enter the reversed segment, then convert back.
      const back = segmentBoxEntry(end, origin, box) ?? 0;
      const tIn = t * range, tOut = (1 - back) * range;
      const y0 = origin.y + dir.y * tIn, y1 = origin.y + dir.y * tOut;
      if (Math.min(y0, y1) > span[1] || Math.max(y0, y1) < span[0]) continue;
      // Entering from above/below: the hit point is where the ray reaches the box's height.
      let hit = tIn;
      if (y0 > span[1] && dir.y < 0) hit = (span[1] - origin.y) / dir.y;
      else if (y0 < span[0] && dir.y > 0) hit = (span[0] - origin.y) / dir.y;
      best = Math.min(best, Math.max(tIn, hit));
      continue;
    }
    best = Math.min(best, t * range);
  }
  // Door headers, roofs and ceilings have no footprint, but stop a shot all the same.
  if (isWholeMap(map)) {
    const space = spaceOf(map);
    for (const s of space.overhead) {
      const t = segmentBoxEntry(origin, end, s);
      if (t === undefined || t * range >= best) continue;
      const tIn = t * range, tOut = (1 - (segmentBoxEntry(end, origin, s) ?? 0)) * range, y0 = origin.y + dir.y * tIn, y1 = origin.y + dir.y * tOut;
      if (Math.min(y0, y1) > s.hi || Math.max(y0, y1) < s.lo) continue;
      best = Math.min(best, y0 < s.lo ? (s.lo - origin.y) / dir.y : y0 > s.hi ? (s.hi - origin.y) / dir.y : tIn);
    }
    const lid = dir.y > 1e-9 ? lidAt(space, origin.x, origin.z) : undefined;
    if (lid !== undefined && origin.y < lid) best = Math.min(best, (lid - origin.y) / dir.y);
  }
  if (dir.y < -1e-9 && origin.y >= 0) best = Math.min(best, origin.y / -dir.y);
  // Raised floors are solid: stop where the ray first dips into one.
  if (map.rises?.length) for (let d = 0.2; d < best; d += 0.2) {
    if (origin.y + dir.y * d < groundAt(map, origin.x + dir.x * d, origin.z + dir.z * d) - 0.02) { best = d; break; }
  }
  return best;
}

/**
 * Can a light or lens at `eye` reach any part of a body standing at `feet`? Judged to the top of the
 * head, so a table hides you only while you crouch, and a balcony sees over the shelves below it.
 */
export function sightClear(map: ShotMap, eye: Vec3, feet: Vec3, crouching = false): boolean {
  const dx = feet.x - eye.x, dy = feet.y + (crouching ? 0.95 : 1.7) - eye.y, dz = feet.z - eye.z;
  const length = Math.hypot(dx, dy, dz);
  return length < 0.05 || rayWallDistance(map, eye, { x: dx / length, y: dy / length, z: dz / length }, length) >= length - 0.05;
}

/** Damage of one pellet at a distance: full out to 35% of range, easing to half at max range. */
export function damageAt(spec: Pick<WeaponSpec, 'damage' | 'range'>, distance: number): number {
  const start = spec.range * 0.35;
  if (distance <= start) return spec.damage;
  const f = Math.min(1, (distance - start) / (spec.range - start));
  return spec.damage * (1 - 0.5 * f);
}

/** Ray (unit dir) vs vertical cylinder standing on `base`. Returns the entry distance within range. */
export function rayCylinderHit(origin: Vec3, dir: Vec3, range: number, base: Vec3, radius = HIT_RADIUS, height = HIT_HEIGHT): number | undefined {
  const ox = origin.x - base.x, oz = origin.z - base.z;
  const a = dir.x * dir.x + dir.z * dir.z;
  const c = ox * ox + oz * oz - radius * radius;
  let tIn: number, tOut: number;
  if (a < 1e-12) {
    if (c > 0) return undefined;
    tIn = -Infinity; tOut = Infinity;
  } else {
    const b = 2 * (ox * dir.x + oz * dir.z);
    const disc = b * b - 4 * a * c;
    if (disc < 0) return undefined;
    const s = Math.sqrt(disc);
    tIn = (-b - s) / (2 * a); tOut = (-b + s) / (2 * a);
  }
  let yLo: number, yHi: number;
  const bottom = base.y, top = base.y + height;
  if (Math.abs(dir.y) < 1e-12) {
    if (origin.y < bottom || origin.y > top) return undefined;
    yLo = -Infinity; yHi = Infinity;
  } else {
    const t1 = (bottom - origin.y) / dir.y, t2 = (top - origin.y) / dir.y;
    yLo = Math.min(t1, t2); yHi = Math.max(t1, t2);
  }
  const lo = Math.max(tIn, yLo, 0), hi = Math.min(tOut, yHi, range);
  return lo <= hi ? lo : undefined;
}

export interface ShotTarget { id: string; base: Vec3 }
export interface PelletResult { point: Vec3; distance: number; targetId?: string }
/** One pellet: nearest of the wall/floor stop and every target cylinder. */
export function tracePellet(map: ShotMap, origin: Vec3, dir: Vec3, range: number, targets: readonly ShotTarget[]): PelletResult {
  let best = rayWallDistance(map, origin, dir, range);
  let targetId: string | undefined;
  for (const target of targets) {
    const d = rayCylinderHit(origin, dir, range, target.base);
    if (d !== undefined && d < best) { best = d; targetId = target.id; }
  }
  return { point: { x: origin.x + dir.x * best, y: origin.y + dir.y * best, z: origin.z + dir.z * best }, distance: best, ...(targetId ? { targetId } : {}) };
}

/** Lag compensation: the time the shot is resolved at. */
export function clampRewind(viewTime: unknown, now: number, max = MAX_REWIND_MS): number {
  const t = typeof viewTime === 'number' && Number.isFinite(viewTime) ? viewTime : now;
  return Math.max(now - max, Math.min(now, t));
}

/** Small deterministic PRNG for seeded pellet spread and omen picks. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Pellet directions with uniform random spread inside the weapon's half-angle. */
export function pelletDirections(yaw: number, pitch: number, spec: Pick<WeaponSpec, 'pellets' | 'spread'>, rng: () => number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < spec.pellets; i++) {
    const r = spec.spread * Math.sqrt(rng()), theta = 2 * Math.PI * rng();
    out.push(viewDirection(yaw + r * Math.cos(theta), clampPitch(pitch + r * Math.sin(theta))));
  }
  return out;
}

/** Ring buffer of recent positions for lag compensation. */
export class PositionHistory {
  private samples: Array<{ t: number; x: number; y: number; z: number }> = [];
  constructor(private readonly keepMs = HISTORY_MS) {}
  push(t: number, p: Vec3) {
    this.samples.push({ t, x: p.x, y: p.y, z: p.z });
    // Keep one sample older than the window so a full rewind can still interpolate.
    while (this.samples.length > 2 && this.samples[1].t < t - this.keepMs) this.samples.shift();
  }
  get size() { return this.samples.length; }
  /**
   * Interpolated position at time t (clamped to the stored range). With `current` (the live
   * position at time `now`), times after the newest sample interpolate toward it.
   */
  at(t: number, now?: number, current?: Vec3): Vec3 | undefined {
    const s = this.samples;
    if (!s.length) return current ? { ...current } : undefined;
    const l = s[s.length - 1];
    if (t >= l.t) {
      if (!current || now === undefined || now <= l.t) return current && now !== undefined && t >= now ? { ...current } : { x: l.x, y: l.y, z: l.z };
      const k = Math.min(1, (t - l.t) / (now - l.t));
      return { x: l.x + (current.x - l.x) * k, y: l.y + (current.y - l.y) * k, z: l.z + (current.z - l.z) * k };
    }
    if (t <= s[0].t) return { x: s[0].x, y: s[0].y, z: s[0].z };
    for (let i = s.length - 2; i >= 0; i--) {
      const a = s[i], b = s[i + 1];
      if (a.t <= t) {
        const k = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
        return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
      }
    }
    return { x: s[0].x, y: s[0].y, z: s[0].z };
  }
}

// ---- Weapons ----
export function createWeaponState(primary: PrimaryWeapon): WeaponState {
  const full = (kind: WeaponKind) => ({ mag: WEAPONS[kind].magazine, reserve: WEAPONS[kind].reserve });
  return { primary, equipped: primary, ammo: { [primary]: full(primary), pistol: full('pistol') } };
}

/** Complete a finished reload (refill the equipped mag from reserve). Returns true if one completed. */
export function finishReload(state: WeaponState, now: number): boolean {
  if (state.reloadUntil === undefined || now < state.reloadUntil) return false;
  state.reloadUntil = undefined;
  const ammo = state.ammo[state.equipped];
  if (!ammo) return true;
  const need = Math.max(0, WEAPONS[state.equipped].magazine - ammo.mag);
  const take = Math.min(need, ammo.reserve);
  ammo.mag += take;
  if (Number.isFinite(ammo.reserve)) ammo.reserve -= take;
  return true;
}

export type FireRefusal = 'notEquipped' | 'reloading' | 'empty' | 'tooSoon';
/** Validate and consume one shot. Returns the refusal reason, or undefined when the shot goes off. */
export function tryFire(state: WeaponState, weapon: WeaponKind, now: number, lastShotAt: number, jitter = FIRE_JITTER_MS): FireRefusal | undefined {
  finishReload(state, now);
  if (state.equipped !== weapon) return 'notEquipped';
  if (state.reloadUntil !== undefined) return 'reloading';
  const ammo = state.ammo[weapon];
  if (!ammo || ammo.mag <= 0) return 'empty';
  if (now - lastShotAt < WEAPONS[weapon].interval - jitter) return 'tooSoon';
  ammo.mag -= 1;
  if (ammo.mag === 0) startReload(state, now);
  return undefined;
}

/** Start reloading the equipped weapon. False when full, already reloading or out of reserve. */
export function startReload(state: WeaponState, now: number): boolean {
  finishReload(state, now);
  if (state.reloadUntil !== undefined) return false;
  const ammo = state.ammo[state.equipped];
  const spec = WEAPONS[state.equipped];
  if (!ammo || ammo.mag >= spec.magazine || ammo.reserve <= 0) return false;
  state.reloadUntil = now + spec.reloadMs;
  return true;
}

/** Toggle primary ↔ pistol; cancels any reload. */
export function swapWeapon(state: WeaponState, now: number): WeaponKind {
  state.reloadUntil = undefined;
  state.equipped = state.equipped === 'pistol' ? state.primary : 'pistol';
  if (state.ammo[state.equipped]?.mag === 0) startReload(state, now);
  return state.equipped;
}

// ---- Omens ----
export interface OmenSchedule { current?: OmenState; nextAt: number; last?: OmenKind }
export function startOmenSchedule(roundStartedAt: number): OmenSchedule {
  return { nextAt: roundStartedAt + OMEN_FIRST_MS };
}
export function omenGap(rng: () => number = Math.random): number {
  const [min, max] = OMEN_GAP_MS;
  return Math.round(min + rng() * (max - min));
}
export function omenText(kind: OmenKind): string {
  return `${OMEN_COPY[kind].title}: ${OMEN_COPY[kind].line}`;
}
/**
 * Advance the omen schedule: end the current omen at its endsAt; start one when nextAt passes
 * (never the same kind twice in a row). On start, nextAt becomes endsAt + a random gap.
 */
export function stepOmens(schedule: OmenSchedule, now: number, rng: () => number = Math.random): { started?: OmenState; ended?: OmenState } {
  const out: { started?: OmenState; ended?: OmenState } = {};
  if (schedule.current && now >= schedule.current.endsAt) { out.ended = schedule.current; schedule.current = undefined; }
  if (!schedule.current && now >= schedule.nextAt) {
    const pool = OMEN_KINDS.filter(k => k !== schedule.last);
    const kind = pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
    const omen: OmenState = { kind, startedAt: now, endsAt: now + OMEN_DURATION_MS[kind] };
    schedule.current = omen; schedule.last = kind;
    schedule.nextAt = omen.endsAt + omenGap(rng);
    out.started = omen;
  }
  return out;
}
export function omenActive(schedule: OmenSchedule | undefined, kind: OmenKind, now: number): boolean {
  const c = schedule?.current;
  return !!c && c.kind === kind && now >= c.startedAt && now < c.endsAt;
}

// ---- Reveal reel ----
export const REEL_MAX_MOMENTS = 12;
export const REEL_MAX_BYTES = 120_000;
export const NEAR_MISS_RANGE = 3;
export const NEAR_MISS_COOLDOWN_MS = 20_000;
/** Higher wins a place among the 12 highlights. */
export const REEL_PRIORITY: Record<ReelMomentKind, number> = {
  kill: 10, feed: 9, bind: 8, down: 7, pounce: 6, slam: 6, photo: 5, mimic: 4, ward: 3, snuff: 3, nearMiss: 1,
};
/** Raw moments kept in memory before the lowest-priority ones are pruned. */
const RAW_MOMENT_CAP = 200;

export interface ReelSubject {
  id: string; name: string; role: 'human' | 'entity'; position: Flat; alive: boolean; clinging: boolean; lantern: boolean;
}
export function reelFlags(s: Pick<ReelSubject, 'alive' | 'clinging' | 'lantern'>): number {
  return (s.alive ? 1 : 0) | (s.clinging ? 2 : 0) | (s.lantern ? 4 : 0);
}
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Pick the highlights: top REEL_MAX_MOMENTS by priority (earlier first on ties), then chronological. */
export function selectMoments(moments: readonly ReelMoment[], max = REEL_MAX_MOMENTS): ReelMoment[] {
  return [...moments]
    .sort((a, b) => REEL_PRIORITY[b.kind] - REEL_PRIORITY[a.kind] || a.t - b.t)
    .slice(0, max)
    .sort((a, b) => a.t - b.t);
}

/** Keep every k-th sample (and always the last) of a flattened [t,x,z,flags] track. */
export function decimateSamples(samples: readonly number[], k: number): number[] {
  const n = samples.length / 4;
  if (k <= 1 || n <= 2) return [...samples];
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (i % k === 0 || i === n - 1) out.push(...samples.slice(i * 4, i * 4 + 4));
  return out;
}

/**
 * Records one round for the reveal reel. Samples are taken every REEL_SAMPLE_MS; a sample is
 * skipped when a player's position and flags did not change (clients hold the previous sample).
 */
export class ReelRecorder {
  private tracks = new Map<string, ReelTrack & { last?: [number, number, number] }>();
  private moments: ReelMoment[] = [];
  private lastSampleAt = -Infinity;
  private nearMissAt = new Map<string, number>();
  constructor(readonly mapId: string, readonly startedAt: number) {}

  private t(now: number) { return r1(Math.max(0, now - this.startedAt) / 1000); }

  /** Returns true when a sample was taken. */
  sample(now: number, subjects: Iterable<ReelSubject>, force = false): boolean {
    if (!force && now - this.lastSampleAt < REEL_SAMPLE_MS) return false;
    this.lastSampleAt = now;
    const t = this.t(now);
    for (const s of subjects) {
      let track = this.tracks.get(s.id);
      if (!track) { track = { id: s.id, name: s.name, role: s.role, samples: [] }; this.tracks.set(s.id, track); }
      track.name = s.name; track.role = s.role;
      const x = r1(s.position.x), z = r1(s.position.z), flags = reelFlags(s);
      const last = track.last;
      if (last && last[0] === x && last[1] === z && last[2] === flags) continue;
      track.last = [x, z, flags];
      track.samples.push(t, x, z, flags);
    }
    return true;
  }

  moment(now: number, kind: ReelMomentKind, text: string, position: Flat, playerId?: string) {
    this.moments.push({ t: this.t(now), kind, text, position: { x: r1(position.x), z: r1(position.z) }, ...(playerId ? { playerId } : {}) });
    if (this.moments.length > RAW_MOMENT_CAP) {
      // Drop the lowest-priority (latest on ties) moment.
      let worst = 0;
      for (let i = 1; i < this.moments.length; i++) {
        const a = this.moments[i], w = this.moments[worst];
        if (REEL_PRIORITY[a.kind] < REEL_PRIORITY[w.kind] || (REEL_PRIORITY[a.kind] === REEL_PRIORITY[w.kind] && a.t >= w.t)) worst = i;
      }
      this.moments.splice(worst, 1);
    }
  }

  /** A living human within NEAR_MISS_RANGE of an unexposed, unmarked Unseen (once per human per 20 s). */
  nearMiss(now: number, human: { id: string; name: string; position: Flat }, entity: { position: Flat }): boolean {
    if (horizontalDistance(human.position, entity.position) > NEAR_MISS_RANGE) return false;
    if (now - (this.nearMissAt.get(human.id) ?? -Infinity) < NEAR_MISS_COOLDOWN_MS) return false;
    this.nearMissAt.set(human.id, now);
    this.moment(now, 'nearMiss', `${human.name} passed within reach of the Unseen`, human.position, human.id);
    return true;
  }

  /** Build the reel, decimating tracks until the JSON fits in maxBytes. */
  finish(now: number, winner: RoundWinner, maxBytes = REEL_MAX_BYTES): RoundReel {
    const base = [...this.tracks.values()].map(({ id, name, role, samples }) => ({ id, name, role, samples }));
    const reel: RoundReel = { mapId: this.mapId, durationSec: this.t(now), winner, tracks: base, moments: selectMoments(this.moments) };
    for (let k = 2; JSON.stringify(reel).length > maxBytes && k <= 64; k *= 2) {
      reel.tracks = base.map(track => ({ ...track, samples: decimateSamples(track.samples, k) }));
    }
    return reel;
  }
}
