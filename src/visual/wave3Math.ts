/**
 * Pure (DOM/WebGL-free) helpers for the wave-3 visuals: mirror reflection, sound-sight ring
 * filtering, the polaroid camera, pounce arcs, weapon animation curves, omen grading and a
 * fixed-size slot pool. Everything here is unit tested in Node.
 */
import type { NoiseState, PlayerState, Vec3 } from '../../shared/protocol';
import type { MapCollision } from '../../shared/maps/types';
import type { MapMirror, OmenKind, PhotoEvent, PounceState, WeaponKind } from '../../shared/wave3';

// ---------------------------------------------------------------------------------------------
// Slot pool

/**
 * Fixed-size pool of effect slots (tracers, flashes, rings, decals). `acquire` hands out a free
 * (expired) slot if there is one, otherwise steals the oldest. Never allocates after construction.
 */
export class SlotPool {
  readonly bornAt: Float64Array;
  readonly lifeMs: Float64Array;
  constructor(readonly size: number) {
    this.bornAt = new Float64Array(size).fill(-Infinity);
    this.lifeMs = new Float64Array(size);
  }
  acquire(now: number, lifeMs: number): number {
    let best = 0;
    let bestScore = Infinity;
    for (let i = 0; i < this.size; i++) {
      const end = this.bornAt[i] + this.lifeMs[i];
      if (end <= now) { best = i; break; }
      // Steal the slot that started first.
      if (this.bornAt[i] < bestScore) { bestScore = this.bornAt[i]; best = i; }
    }
    this.bornAt[best] = now;
    this.lifeMs[best] = lifeMs;
    return best;
  }
  /** 0 at birth, 1 at (or past) the end of life; >1 never returned. Negative = never used. */
  progress(i: number, now: number): number {
    if (!Number.isFinite(this.bornAt[i])) return -1;
    const life = this.lifeMs[i];
    return life > 0 ? Math.min(1, Math.max(0, (now - this.bornAt[i]) / life)) : 1;
  }
  active(i: number, now: number): boolean {
    return Number.isFinite(this.bornAt[i]) && now - this.bornAt[i] < this.lifeMs[i];
  }
  activeCount(now: number): number {
    let n = 0;
    for (let i = 0; i < this.size; i++) if (this.active(i, now)) n++;
    return n;
  }
  clear(): void { this.bornAt.fill(-Infinity); }
}

// ---------------------------------------------------------------------------------------------
// Mirrors

/**
 * Outward glass normal for a mirror facing. Same convention as wall signs (MapLabel): the glass
 * plane is rotated like `facingRotation` in mapBuilder, so north = +z, south = -z, east = +x,
 * west = -x. The normal points away from the wall into the room.
 */
export function mirrorNormal(facing: MapMirror['facing']): { x: number; z: number } {
  switch (facing) {
    case 'south': return { x: 0, z: -1 };
    case 'east': return { x: 1, z: 0 };
    case 'west': return { x: -1, z: 0 };
    default: return { x: 0, z: 1 };
  }
}

/** Yaw (world convention: yaw 0 looks toward -z) that turns a +z-facing plane to the mirror facing. */
export function mirrorRotation(facing: MapMirror['facing']): number {
  if (facing === 'south') return Math.PI;
  if (facing === 'east') return Math.PI / 2;
  if (facing === 'west') return -Math.PI / 2;
  return 0;
}

export interface MirrorFrame {
  id: string;
  /** Glass centre. */
  cx: number; cy: number; cz: number;
  /** Outward normal (x/z). */
  nx: number; nz: number;
  /** Tangent along the glass (x/z), right-handed with the normal and +y. */
  tx: number; tz: number;
  halfW: number; halfH: number;
}

export function mirrorFrame(mirror: MapMirror): MirrorFrame {
  const n = mirrorNormal(mirror.facing);
  return {
    id: mirror.id,
    cx: mirror.position.x, cy: mirror.position.y, cz: mirror.position.z,
    nx: n.x, nz: n.z,
    // up x normal = tangent
    tx: n.z, tz: -n.x,
    halfW: mirror.width / 2, halfH: mirror.height / 2,
  };
}

/** Signed distance of a point in front of the glass (positive = room side). */
export function mirrorSignedDistance(frame: MirrorFrame, x: number, z: number): number {
  return (x - frame.cx) * frame.nx + (z - frame.cz) * frame.nz;
}

/** Reflect a point across the glass plane (y unchanged). Writes into and returns `out`. */
export function reflectAcrossMirror<T extends { x: number; y: number; z: number }>(frame: MirrorFrame, p: { x: number; y: number; z: number }, out: T): T {
  const d = mirrorSignedDistance(frame, p.x, p.z);
  out.x = p.x - 2 * d * frame.nx;
  out.y = p.y;
  out.z = p.z - 2 * d * frame.nz;
  return out;
}

/** Reflect a facing yaw (forward = (-sin yaw, -cos yaw)) across the glass plane. */
export function reflectYaw(frame: MirrorFrame, yaw: number): number {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const d = fx * frame.nx + fz * frame.nz;
  const rx = fx - 2 * d * frame.nx, rz = fz - 2 * d * frame.nz;
  return Math.atan2(-rx, -rz);
}

export const MIRROR_TUNING = {
  /** The reflection is fully drawn within this distance of the glass, fading out by `fadeTo`. */
  fullWithin: 7,
  fadeTo: 9.5,
  /** Lateral slack beyond the glass edge (the viewer may see it at an angle). */
  lateral: 5,
};

/**
 * 0..1 strength of the Unseen's reflection in a mirror: it must stand in front of the glass,
 * roughly within the glass's lateral reach, and close enough. The glass rectangle itself does the
 * exact clipping per viewer.
 */
export function mirrorReflectionStrength(frame: MirrorFrame, entity: { x: number; z: number }): number {
  const d = mirrorSignedDistance(frame, entity.x, entity.z);
  if (!(d > 0.05)) return 0;
  const lateral = Math.abs((entity.x - frame.cx) * frame.tx + (entity.z - frame.cz) * frame.tz);
  if (lateral > frame.halfW + MIRROR_TUNING.lateral) return 0;
  const reach = Math.hypot(d, Math.max(0, lateral - frame.halfW));
  if (reach >= MIRROR_TUNING.fadeTo) return 0;
  if (reach <= MIRROR_TUNING.fullWithin) return 1;
  return 1 - (reach - MIRROR_TUNING.fullWithin) / (MIRROR_TUNING.fadeTo - MIRROR_TUNING.fullWithin);
}

/**
 * Wall face (collision footprint side) a mirror hangs on, or undefined. The glass must sit within
 * `gap` of the face, the face normal must match the mirror facing, and the glass must fit along it.
 */
export function mirrorWallFace(collisions: readonly MapCollision[], mirror: MapMirror, gap = 0.12): MapCollision | undefined {
  const n = mirrorNormal(mirror.facing);
  const half = mirror.width / 2;
  const { x, z } = mirror.position;
  for (const c of collisions) {
    if (n.x !== 0) {
      const face = n.x > 0 ? c.maxX : c.minX;
      const off = (x - face) * n.x;
      if (off < -0.01 || off > gap) continue;
      if (z - half >= c.minZ - 0.01 && z + half <= c.maxZ + 0.01) return c;
    } else {
      const face = n.z > 0 ? c.maxZ : c.minZ;
      const off = (z - face) * n.z;
      if (off < -0.01 || off > gap) continue;
      if (x - half >= c.minX - 0.01 && x + half <= c.maxX + 0.01) return c;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Sound-sight (Unseen only)

export const SOUND_SIGHT = {
  range: 28,
  lifeMs: 1500,
  maxRings: 20,
};

export type SoundSightKind = 'footsteps' | 'gunfire' | 'ward' | 'voice' | 'bell';
const SOUND_SIGHT_KINDS: ReadonlySet<string> = new Set<SoundSightKind>(['footsteps', 'gunfire', 'ward', 'voice', 'bell']);

/** Ring colour per kind (linear-ish hex): cold steps, hot gunfire, warm ward, pale voice, deep bell. */
export function soundSightColor(kind: string): number {
  switch (kind) {
    case 'gunfire': return 0xff5a2a;
    case 'ward': return 0xffb35a;
    case 'voice': return 0xb8d8ff;
    case 'bell': return 0xc08aff;
    default: return 0x7fb4c8;
  }
}

/** Ring size (m) at full expansion per kind: louder sounds ripple wider. */
export function soundSightRadius(kind: string): number {
  switch (kind) {
    case 'gunfire': return 5.5;
    case 'bell': return 7;
    case 'ward': return 3.4;
    case 'voice': return 2.6;
    default: return 1.8;
  }
}

/**
 * Whether the Unseen should see a ring for a noise. Only audible kinds, never its own sounds, never
 * beyond range, and never footsteps from someone crouching (silent movement leaves no ripple).
 */
export function soundSightEligible(
  noise: Pick<NoiseState, 'kind' | 'position' | 'sourceId'>,
  viewer: { x: number; z: number },
  localId: string,
  players?: ReadonlyArray<Pick<PlayerState, 'id' | 'crouching' | 'alive'>>,
): boolean {
  if (!noise || !SOUND_SIGHT_KINDS.has(noise.kind) || !noise.position) return false;
  if (noise.sourceId && noise.sourceId === localId) return false;
  const d = Math.hypot(noise.position.x - viewer.x, noise.position.z - viewer.z);
  if (!(d <= SOUND_SIGHT.range)) return false;
  if (noise.kind === 'footsteps' && noise.sourceId && players) {
    const source = players.find(p => p.id === noise.sourceId);
    if (source && (source.crouching || !source.alive)) return false;
  }
  return true;
}

/** Ring opacity over its life: quick rise, long soft fade. Low alpha by design (not a wallhack). */
export function soundSightAlpha(progress: number): number {
  if (!(progress >= 0) || progress >= 1) return 0;
  const rise = Math.min(1, progress / 0.08);
  return 0.32 * rise * (1 - progress) * (1 - progress);
}

// ---------------------------------------------------------------------------------------------
// Polaroid camera

export const POLAROID = { width: 320, height: 240, fov: 58, near: 0.08, far: 40 };

/** Camera forward for a yaw/pitch (world convention: yaw 0 looks toward -z, pitch up positive). */
export function viewForward(yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  return { x: -Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c };
}

/**
 * Project a world point into the polaroid frame. u/v in 0..1 (v = 0 at the top); `inFrame` when
 * in front of the lens and within the picture.
 */
export function projectToPolaroid(photo: Pick<PhotoEvent, 'position' | 'yaw' | 'pitch'>, point: Vec3, fovDeg = POLAROID.fov, aspect = POLAROID.width / POLAROID.height) {
  const f = viewForward(photo.yaw, photo.pitch);
  // Right = forward x up, normalised on the ground plane; up = right x forward.
  const rx = -f.z, rz = f.x;
  const rl = Math.hypot(rx, rz) || 1;
  const r = { x: rx / rl, y: 0, z: rz / rl };
  const u = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
  const dx = point.x - photo.position.x, dy = point.y - photo.position.y, dz = point.z - photo.position.z;
  const depth = dx * f.x + dy * f.y + dz * f.z;
  const sx = dx * r.x + dy * r.y + dz * r.z;
  const sy = dx * u.x + dy * u.y + dz * u.z;
  const t = Math.tan((fovDeg * Math.PI) / 360);
  const ndcX = depth > 0 ? sx / (depth * t * aspect) : NaN;
  const ndcY = depth > 0 ? sy / (depth * t) : NaN;
  const inFrame = depth > POLAROID.near && Math.abs(ndcX) <= 1 && Math.abs(ndcY) <= 1;
  return { u: (ndcX + 1) / 2, v: (1 - ndcY) / 2, depth, inFrame };
}

/**
 * Where to stand the solid Unseen in a caught photo: its reported position, but nudged into the
 * picture if rounding/latency left it just outside the frame edge (the server said it was caught).
 */
export function polaroidSubjectPosition(photo: Pick<PhotoEvent, 'position' | 'yaw' | 'pitch' | 'entityPosition'>, fovDeg = POLAROID.fov): Vec3 | undefined {
  const e = photo.entityPosition;
  if (!e) return undefined;
  const probe = { x: e.x, y: e.y + 1.2, z: e.z };
  const p = projectToPolaroid(photo, probe, fovDeg);
  if (p.inFrame) return { ...e };
  const f = viewForward(photo.yaw, 0);
  const dist = Math.max(1.5, Math.min(14, Math.hypot(e.x - photo.position.x, e.z - photo.position.z)));
  // Slide toward the optical axis at the same distance.
  const ax = photo.position.x + f.x * dist, az = photo.position.z + f.z * dist;
  return { x: e.x + (ax - e.x) * 0.7, y: e.y, z: e.z + (az - e.z) * 0.7 };
}

/** Flash falloff for the developed picture: bright centre, darker corners, distance fade. */
export function flashFalloff(u: number, v: number): number {
  const dx = (u - 0.5) * 1.25, dy = (v - 0.48);
  const r2 = dx * dx + dy * dy;
  return Math.max(0.18, 1.18 - r2 * 2.6);
}

// ---------------------------------------------------------------------------------------------
// Pounce

/** Peak height (m) added at the middle of a pounce. */
export const POUNCE_ARC_HEIGHT = 1.1;

/** 0..1 progress of a pounce at a server time. */
export function pounceProgress(pounce: Pick<PounceState, 'startedAt' | 'endsAt'>, serverNow: number): number {
  const span = pounce.endsAt - pounce.startedAt;
  if (!(span > 0)) return 1;
  return Math.max(0, Math.min(1, (serverNow - pounce.startedAt) / span));
}

/** Position along a pounce arc (from -> to with a parabolic hop). Writes into `out`. */
export function pounceArc<T extends { x: number; y: number; z: number }>(pounce: PounceState, serverNow: number, out: T, height = POUNCE_ARC_HEIGHT): T {
  const t = pounceProgress(pounce, serverNow);
  // The server moves the leap at constant speed; only the hop is added.
  const s = t;
  out.x = pounce.from.x + (pounce.to.x - pounce.from.x) * s;
  out.z = pounce.from.z + (pounce.to.z - pounce.from.z) * s;
  out.y = pounce.from.y + (pounce.to.y - pounce.from.y) * s + 4 * height * t * (1 - t);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Weapons (viewmodel animation curves)

/** Exact step of a critically damped spring toward 0: stable at any frame time (Euler blew up below ~20 fps). */
export function springStep(value: number, velocity: number, rate: number, dt: number): [value: number, velocity: number] {
  const drive = velocity + rate * value, decay = Math.exp(-rate * dt);
  return [(value + drive * dt) * decay, (velocity - rate * drive * dt) * decay];
}

export interface WeaponFeel {
  /** Backward kick (m) and upward pitch kick (rad) per shot. */
  kickBack: number;
  kickPitch: number;
  /** Spring recovery rate (1/s). */
  recover: number;
  /** Muzzle flash sprite size (m, as seen on another soldier) and light peak. The torch is 38: a gun never outshines it. */
  flashSize: number;
  flashLight: number;
  /** Camera trauma per local shot (shake grows with its square, so this alone is barely felt). */
  trauma: number;
  /** Peak upward camera kick (rad) of one shot. Display only: aim is unchanged and it settles back. */
  climb: number;
}

export const WEAPON_FEEL: Record<WeaponKind, WeaponFeel> = {
  rifle: { kickBack: 0.055, kickPitch: 0.06, recover: 18, flashSize: 0.32, flashLight: 5, trauma: 0.05, climb: 0.005 },
  shotgun: { kickBack: 0.11, kickPitch: 0.16, recover: 9, flashSize: 0.46, flashLight: 9, trauma: 0.28, climb: 0.034 },
  pistol: { kickBack: 0.05, kickPitch: 0.09, recover: 14, flashSize: 0.26, flashLight: 4.5, trauma: 0.08, climb: 0.012 },
};

/** How fast the eye "recovers" from gunfire (1/s) and how strongly earlier shots dim the next flash. */
const HEAT_DECAY = 4;
const HEAT_DIMMING = 0.8;

/**
 * Dims repeated muzzle light: a lone shot gets its full flash, sustained rifle fire settles at under
 * half, so holding the trigger never strobes the room. One instance covers every shooter in view.
 */
export class MuzzleHeat {
  private heat = 0;
  private at = 0;
  /** Register a shot at `now` (ms). Returns its brightness share, 0..1. */
  fire(now: number): number {
    const before = this.heat * Math.exp(-HEAT_DECAY * Math.max(0, now - this.at) / 1000);
    this.heat = before + 1;
    this.at = now;
    return 1 / (1 + HEAT_DIMMING * before);
  }
  reset(): void { this.heat = 0; }
}

/** Which rounds draw a tracer. Your own are rarer: a streak from your own gun crosses your sights. */
export function drawsTracer(kind: WeaponKind, own: boolean, shot: number, pellet: number): boolean {
  if (kind === 'shotgun') return pellet % (own ? 4 : 3) === 1;
  if (kind === 'pistol') return !own;
  return shot % (own ? 4 : 2) === 0;
}

/** Reload animation phase 0..1 from the server's reloadUntil, or -1 when not reloading. */
export function reloadPhase(serverNow: number, reloadUntil: number | undefined, reloadMs: number): number {
  if (typeof reloadUntil !== 'number' || !(reloadUntil > serverNow) || !(reloadMs > 0)) return -1;
  return Math.max(0, Math.min(1, 1 - (reloadUntil - serverNow) / reloadMs));
}

/** Viewmodel lowering for a reload phase: down and tilted in the middle, back up at the end. */
export function reloadPose(phase: number): { drop: number; tilt: number; magOut: number } {
  if (phase < 0) return { drop: 0, tilt: 0, magOut: 0 };
  const inOut = Math.sin(Math.min(1, phase) * Math.PI);
  const mag = phase < 0.25 ? phase / 0.25 : phase < 0.65 ? 1 : Math.max(0, 1 - (phase - 0.65) / 0.2);
  return { drop: 0.09 * inOut, tilt: 0.55 * inOut, magOut: mag };
}

/** Guess the weapon of a shot when the shooter's state is unknown: pellets mean a shotgun. */
export function inferShotWeapon(equipped: WeaponKind | undefined, impacts: number): WeaponKind {
  if (equipped) return equipped;
  return impacts > 1 ? 'shotgun' : 'rifle';
}

// ---------------------------------------------------------------------------------------------
// Omens

export interface OmenGrade {
  /** Map light stutter amount 0..1. */
  stutter: number;
  /** Blood-moon tint amount 0..1. */
  blood: number;
  /** Cold wind (lantern lean / flicker) 0..1. */
  wind: number;
  /** Hush (ambience duck, footsteps muted) 0..1. */
  hush: number;
}

/** Envelope of an omen: eases in over 1.5 s and out over the last 2 s. 0 outside. */
export function omenEnvelope(startedAt: number, endsAt: number, serverNow: number): number {
  if (!(serverNow >= startedAt) || !(serverNow < endsAt)) return 0;
  const rise = Math.min(1, (serverNow - startedAt) / 1500);
  const fall = Math.min(1, (endsAt - serverNow) / 2000);
  return Math.max(0, Math.min(rise, fall));
}

export function omenGrade(omen: { kind: OmenKind; startedAt: number; endsAt: number } | undefined, serverNow: number): OmenGrade {
  const grade: OmenGrade = { stutter: 0, blood: 0, wind: 0, hush: 0 };
  if (!omen) return grade;
  const e = omenEnvelope(omen.startedAt, omen.endsAt, serverNow);
  if (omen.kind === 'flicker') grade.stutter = e;
  else if (omen.kind === 'bloodMoon') grade.blood = e;
  else if (omen.kind === 'coldWind') grade.wind = e;
  else if (omen.kind === 'hush') grade.hush = e;
  return grade;
}

/** Strong map-light stutter multiplier (flicker omen). Deterministic per light seed. */
export function omenStutter(time: number, seed: number, amount: number): number {
  if (!(amount > 0)) return 1;
  const gate = Math.sin(time * 13.7 + seed * 47) * Math.sin(time * 5.3 + seed * 11);
  const off = gate > 0.15 ? 0.04 : gate > -0.25 ? 0.45 + 0.55 * Math.abs(Math.sin(time * 71 + seed * 5)) : 1.2;
  return 1 + (off - 1) * amount;
}
