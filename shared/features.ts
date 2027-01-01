// Pure, server-authoritative rules for wards, revives, equipment and entity abilities.
// The server composes these; tests exercise them directly without sockets.
import type { AbilityName, BlackoutState, MachineState, Mode, MotionBearing, RoundWinner, Vec3, WardState } from './protocol.js';
import type { GrayboxMap, MapCollision } from './maps/types.js';
import { groundAt, pointBlocked, pointInBounds } from './maps/mapRules.js';

// Wards and containment
export const WARD_RANGE = 2.2;
// Carry the flame: lanterns taken from lit wards kindle unlit ones.
/** One flame per ward this often (longer for big teams, see packFactor). */
export const WARD_FLAME_COOLDOWN_MS = 24_000;
export const KINDLE_CHANNEL_MS = 5000;
/** In the Long Dark there is no flame left to carry: relight a ward by hand with this slower channel. */
export const SPARK_CHANNEL_MS = 15_000;
export const LANTERN_PICKUP_RANGE = 2;
export const LANTERN_GUTTER_MS = 10_000;
export const LANTERN_BURN_RANGE = 5;
export const LANTERN_BURN_PER_SECOND = 0.10;
export const LANTERN_SPEED = 0.9;
export const CHANNEL_MOVE_LIMIT = 1.2;
export const WARD_REGION_RADIUS = 14;
export const WARDS_START_LIT = 2;
/**
 * Team size: the numbers in this file are tuned for PACK_SIZE humans. With more, each one's light
 * burns the veil less, wards hand out flames less often and the Unseen snuffs faster; a pair gets
 * the opposite help. One packFactor drives all three.
 */
export const PACK_SIZE = 3;
export const PACK_EXPONENT = 1.75;
// Snuffing (entity) and ward light
export const SNUFF_RANGE = 2.2;
export const SNUFF_CHANNEL_MS = 4000;
/** However big the team, a snuff stays long enough to see and interrupt. */
export const SNUFF_CHANNEL_MIN_MS = 1500;
export const WARD_BURN_RANGE = 6;
export const WARD_BURN_PER_SECOND = 0.08;
// Regional light
export const LIT_REGION_BATTERY_GAIN_PER_SECOND = 0.004;
export const DARK_BATTERY_DRAIN_MULTIPLIER = 1.25;
export const LIT_REGION_REGEN_MULTIPLIER = 0.5;
export const DARK_REGEN_MULTIPLIER = 1.5;
// Objectives
export const BINDING_HOUR_VEIL_CAP = 0.75;
export const LONG_DARK_GRACE_MS = 60_000;
export const LONG_DARK_MS = 45_000;
export const TIMER_WIN_LIT_WARDS = 3;
// Echoes
export const ECHO_SPEED = 1.2;
export const PING_COOLDOWN_MS = 20_000;
export const PING_RANGE = 18;
// Revive
export const REVIVE_RANGE = 2;
export const REVIVE_CHANNEL_MS = 3000;
export const REVIVE_HEALTH_FRACTION = 0.4;
// Flashlight
// A brief rendezvous is free. Sustained grouping interferes with powered flashlights in Hunt.
export const CROWD_RADIUS = 4;
export const CROWD_GRACE_MS = 6000;
export const CROWD_DRAIN_MULTIPLIER = 1.75;
export const BATTERY_DRAIN_SECONDS = 160;
export const BATTERY_RECHARGE_SECONDS = 45;
export const BATTERY_RELIGHT_MIN = 0.15;
export const FLASHLIGHT_RANGE = 9;
export const FLASHLIGHT_HALF_ANGLE = 22 * Math.PI / 180;
export const EXPOSE_MS = 400;
export const EXPOSED_SPEED = 0.8;
// Focus beam and veil ("light is the weapon")
export const FOCUS_RANGE = 14;
export const FOCUS_HALF_ANGLE = 10 * Math.PI / 180;
export const FOCUS_DRAIN_MULTIPLIER = 4;
export const VEIL_BURN_PER_BEAM = 0.16;
export const FLARE_VEIL_DAMAGE = 0.3;
export const VEIL_REGEN_DELAY_MS = 3000;
export const VEIL_REGEN_PER_SECOND = 0.08;
export const VEIL_BLACKOUT_REGEN_PER_SECOND = 0.15;
export const VEIL_AFTER_UNVEIL = 0.3;
export const UNVEIL_MS = 8000;
export const UNVEILED_SPEED = 0.6;
export const BIND_RANGE = 3;
export const BIND_CANCEL_RANGE = 3.5;
export const BIND_CHANNEL_MS = 2000;
export const BIND_IMMUNITY_MS = 3000;
export const BIND_PUSHBACK = 3;
export const BIND_STAGGER_MS = 3000;
// Flares and motion detector
export const MAX_FLARES = 3;
export const FLARE_COOLDOWN_MS = 8000;
export const FLARE_RANGE = 6;
export const MOTION_RANGE = 12;
export const MOTION_COOLDOWN_MS = 2500;
export const MOTION_RECENT_MS = 600;
// Entity
export const BASE_ATTACK_DAMAGE = 35;
export const ATTACK_RANGE = 2.6;
export const ATTACK_COOLDOWN_MS = 1200;
export const HUNGER_RANGE = 12;
export const HUNGER_RISE_PER_SECOND = 0.06;
export const HUNGER_EXPOSED_DRAIN_PER_SECOND = 0.25;
export const HUNGER_BURST_MS = 1500;
export const HUNGER_BURST_SPEED = 1.25;
export const AMBUSH_STILL_MS = 2000;
export const AMBUSH_WINDOW_MS = 1000;
export const AMBUSH_MULTIPLIER = 1.5;
export const BLACKOUT_COOLDOWN_MS = 15000;
export const BLACKOUT_RADIUS = 10;
export const BLACKOUT_MS = 8000;
export const DECOY_COOLDOWN_MS = 15000;
export const DECOY_RANGE = 10;
export const DECOY_MS = 6000;

export const ABILITY_NAMES: readonly AbilityName[] = ['attack','whisper','disturb','reveal','flare','flashlight','motion','blackout','decoy','ping','pounce','stab','bomb','sense','alarm','tool','reload','swap'];
export const INTERACT_ACTIONS = ['grab','drop','throw','use'] as const;
export type InteractAction = typeof INTERACT_ACTIONS[number];

export function isAbilityName(value: unknown): value is AbilityName {
  return typeof value === 'string' && (ABILITY_NAMES as readonly string[]).includes(value);
}
export function isInteractAction(value: unknown): value is InteractAction {
  return typeof value === 'string' && (INTERACT_ACTIONS as readonly string[]).includes(value);
}

type Flat = { x: number; z: number };

export function horizontalDistance(a: Flat, b: Flat): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Same convention as calculateMovementDelta: yaw 0 faces -Z, positive strafe is +X. */
export function yawForward(yaw: number): Flat {
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
}
export function yawRight(yaw: number): Flat {
  return { x: Math.cos(yaw), z: -Math.sin(yaw) };
}

/** Coarse quadrant of `target` relative to an observer. Never exposes distance or exact angle. */
export function motionBearing(origin: Flat, yaw: number, target: Flat): MotionBearing {
  const rel = { x: target.x - origin.x, z: target.z - origin.z };
  const f = yawForward(yaw), r = yawRight(yaw);
  const ahead = rel.x * f.x + rel.z * f.z;
  const right = rel.x * r.x + rel.z * r.z;
  const angle = Math.atan2(right, ahead);
  if (Math.abs(angle) <= Math.PI / 4) return 'ahead';
  if (Math.abs(angle) >= Math.PI * 3 / 4) return 'behind';
  return angle > 0 ? 'right' : 'left';
}

/** 2D segment vs axis-aligned box (slab test). */
export function segmentHitsBox(a: Flat, b: Flat, box: Pick<MapCollision,'minX'|'maxX'|'minZ'|'maxZ'>): boolean {
  let t0 = 0, t1 = 1;
  const d = { x: b.x - a.x, z: b.z - a.z };
  for (const [p, dp, min, max] of [[a.x, d.x, box.minX, box.maxX], [a.z, d.z, box.minZ, box.maxZ]] as const) {
    if (Math.abs(dp) < 1e-9) {
      if (p < min || p > max) return false;
      continue;
    }
    let near = (min - p) / dp, far = (max - p) / dp;
    if (near > far) [near, far] = [far, near];
    t0 = Math.max(t0, near); t1 = Math.min(t1, far);
    if (t0 > t1) return false;
  }
  return true;
}

export function lineOfSightClear(map: Pick<GrayboxMap,'collisions'>, a: Flat, b: Flat): boolean {
  return !map.collisions.some(box => segmentHitsBox(a, b, box));
}

/** Is `target` inside a flashlight cone held at `origin` facing `yaw`? (LOS checked separately.) */
export function inFlashlightCone(origin: Flat, yaw: number, target: Flat, range = FLASHLIGHT_RANGE, halfAngle = FLASHLIGHT_HALF_ANGLE): boolean {
  const rel = { x: target.x - origin.x, z: target.z - origin.z };
  const dist = Math.hypot(rel.x, rel.z);
  if (dist > range) return false;
  if (dist < 1e-6) return true;
  const f = yawForward(yaw);
  const cos = (rel.x * f.x + rel.z * f.z) / dist;
  return cos >= Math.cos(halfAngle);
}

export function insideBlackout(position: Flat, blackouts: readonly BlackoutState[], now: number): boolean {
  return blackouts.some(b => b.until > now && horizontalDistance(position, b.position) <= b.radius);
}

export interface FlashlightState { wanted: boolean; battery: number }
/**
 * Advance a human flashlight. `wanted` is the player's switch; the effective light is
 * off while dead-battery, downed, or inside a blackout (which does not drain).
 * Returns whether the light is effectively on after the step.
 */
export type LightRegion = 'lit' | 'dark' | 'none';
export function stepFlashlight(state: FlashlightState, dtSeconds: number, blackedOut: boolean, alive = true, focusing = false, region: LightRegion = 'none', interference = false): boolean {
  const dt = Math.max(0, Number.isFinite(dtSeconds) ? dtSeconds : 0);
  const on = state.wanted && alive && !blackedOut && state.battery > 0;
  if (on) {
    if (region === 'lit' && !focusing && !interference) {
      // Ward light trickle-charges a lit flashlight.
      state.battery = Math.min(1, state.battery + LIT_REGION_BATTERY_GAIN_PER_SECOND * dt);
      return true;
    }
    const drain = (interference ? CROWD_DRAIN_MULTIPLIER : 1) * (focusing ? FOCUS_DRAIN_MULTIPLIER : 1) * (region === 'dark' ? DARK_BATTERY_DRAIN_MULTIPLIER : 1);
    state.battery = Math.max(0, state.battery - dt * drain / BATTERY_DRAIN_SECONDS);
    if (state.battery <= 0) { state.battery = 0; state.wanted = false; return false; }
    return true;
  }
  state.battery = Math.min(1, state.battery + dt / BATTERY_RECHARGE_SECONDS);
  return false;
}

/** Toggle the flashlight switch. Turning on needs more than BATTERY_RELIGHT_MIN charge. */
export function toggleFlashlight(state: FlashlightState): boolean {
  if (state.wanted) { state.wanted = false; return true; }
  if (state.battery <= BATTERY_RELIGHT_MIN) return false;
  state.wanted = true;
  return true;
}

export interface HungerInputs { nearHuman: boolean; exposed: boolean; marked: boolean; revealed: boolean }
export function stepHunger(hunger: number, dtSeconds: number, s: HungerInputs): number {
  const dt = Math.max(0, Number.isFinite(dtSeconds) ? dtSeconds : 0);
  let next = Number.isFinite(hunger) ? hunger : 0;
  if (s.exposed) next -= HUNGER_EXPOSED_DRAIN_PER_SECOND * dt;
  else if (s.nearHuman && !s.marked && !s.revealed) next += HUNGER_RISE_PER_SECOND * dt;
  return Math.max(0, Math.min(1, next));
}

export function attackDamage(hungry: boolean, ambush: boolean, base = BASE_ATTACK_DAMAGE): number {
  return Math.round(base * (hungry ? 2 : 1) * (ambush ? AMBUSH_MULTIPLIER : 1));
}

export interface AmbushState { stillSince?: number; windowUntil: number }
/** Track crouched stillness from each movement intent. */
export function updateAmbush(state: AmbushState, crouching: boolean, moving: boolean, now: number): void {
  if (crouching && !moving) { state.stillSince ??= now; return; }
  if (state.stillSince !== undefined && now - state.stillSince >= AMBUSH_STILL_MS) state.windowUntil = now + AMBUSH_WINDOW_MS;
  state.stillSince = undefined;
}
export function ambushReady(state: AmbushState, now: number): boolean {
  return (state.stillSince !== undefined && now - state.stillSince >= AMBUSH_STILL_MS) || now <= state.windowUntil;
}
export function consumeAmbush(state: AmbushState, now: number): void {
  state.windowUntil = 0;
  if (state.stillSince !== undefined) state.stillSince = now;
}

export function entitySpeedMultiplier(now: number, exposedUntil: number, burstUntil: number, unveiledUntil = 0): number {
  if (now < unveiledUntil) return UNVEILED_SPEED;
  return (now < exposedUntil ? EXPOSED_SPEED : 1) * (now < burstUntil ? HUNGER_BURST_SPEED : 1);
}

/** 2.0 for one or two humans, 1 at PACK_SIZE, then 0.60 at 4, 0.41 at 5, 0.30 at 6, 0.23 at 7. */
export function packFactor(humans: number): number {
  return (PACK_SIZE / Math.max(2, humans)) ** PACK_EXPONENT;
}
/** Snuff channel against this many humans: never longer than SNUFF_CHANNEL_MS. */
export function snuffChannelMs(humans: number): number {
  return Math.max(SNUFF_CHANNEL_MIN_MS, Math.round(SNUFF_CHANNEL_MS * Math.min(1, packFactor(humans))));
}
/** Time before a ward hands out its next flame with this many humans. */
export function flameCooldownMs(humans: number): number {
  return Math.round(WARD_FLAME_COOLDOWN_MS / packFactor(humans));
}
/** How a human at a dark ward can light it: with a carried flame, or by hand while the Long Dark runs. */
export function kindleChannel(lantern: boolean, longDark: boolean): { kind: 'kindle' | 'ward'; ms: number } | undefined {
  if (lantern) return { kind: 'kindle', ms: KINDLE_CHANNEL_MS };
  return longDark ? { kind: 'ward', ms: SPARK_CHANNEL_MS } : undefined;
}

export interface VeilState { veil: number; lastBurnAt: number; immuneUntil: number }
/**
 * Advance the veil one tick. `beams` is the number of focused beams on the entity (with LOS).
 * Returns true when this step burns the veil to zero (caller unveils the entity).
 * Not called while unveiled.
 */
/**
 * Veil burn per second: focused beams stack, lantern carriers within 5 m stack, plus lit-ward
 * light when close to an unblacked lit ward. `pack` (packFactor) scales the humans' light only.
 */
export function veilBurnRate(focusedBeams: number, nearLitWard: boolean, lanternsNear = 0, pack = 1): number {
  return (Math.max(0, focusedBeams) * VEIL_BURN_PER_BEAM + Math.max(0, lanternsNear) * LANTERN_BURN_PER_SECOND) * pack
    + (nearLitWard ? WARD_BURN_PER_SECOND : 0);
}

/** Veil regen per second: blackout boosts it; lit regions halve it; the dark adds 50%. */
export function veilRegenRate(inBlackout: boolean, region: LightRegion): number {
  const base = inBlackout ? VEIL_BLACKOUT_REGEN_PER_SECOND : VEIL_REGEN_PER_SECOND;
  return base * (region === 'lit' ? LIT_REGION_REGEN_MULTIPLIER : region === 'dark' ? DARK_REGEN_MULTIPLIER : 1);
}

/**
 * Advance the veil one tick with a burn rate (per second) and a regen rate (per second, applied
 * only VEIL_REGEN_DELAY_MS after the last burn). `cap` limits the veil (Binding Hour: BINDING_HOUR_VEIL_CAP).
 * Returns true when this step burns the veil to zero. Not called while unveiled.
 */
export function stepVeil(state: VeilState, burnPerSecond: number, dtSeconds: number, now: number, regenPerSecond = VEIL_REGEN_PER_SECOND, cap = 1): boolean {
  const dt = Math.max(0, Number.isFinite(dtSeconds) ? dtSeconds : 0);
  let unveiled = false;
  if (burnPerSecond > 0 && now >= state.immuneUntil) {
    state.veil = Math.max(0, state.veil - burnPerSecond * dt);
    state.lastBurnAt = now;
    unveiled = state.veil <= 0;
  } else if (now - state.lastBurnAt >= VEIL_REGEN_DELAY_MS) {
    state.veil = Math.min(1, state.veil + Math.max(0, regenPerSecond) * dt);
  }
  state.veil = Math.min(state.veil, cap);
  return unveiled;
}

/** Apply a flare hit to the veil. Returns true when it unveils the entity. */
export function flareVeil(state: VeilState, now: number, pack = 1): boolean {
  if (now < state.immuneUntil) return false;
  state.veil = Math.max(0, state.veil - FLARE_VEIL_DAMAGE * pack);
  state.lastBurnAt = now;
  return state.veil <= 0;
}

// ---- The great machine of each place ----
export const MACHINE_RANGE = 2.2;
export const MACHINE_START_MS = 2500;
export const MACHINE_RUN_MS = 25_000;
export const MACHINE_REST_MS = 55_000;
export const MACHINE_WRECK_MS = 3000;
export const MACHINE_WRECKED_MS = 70_000;
/** Veil burned per second by its light (a ward burns 0.08). */
export const MACHINE_BURN_PER_SECOND = 0.1;

/** What a phase turns into when its time is up. */
export function stepMachine(machine: MachineState, now: number): MachineState {
  if (machine.phase === 'ready' || now < machine.until) return machine;
  return machine.phase === 'running' ? { ...machine, phase: 'resting', until: now + MACHINE_REST_MS } : { ...machine, phase: 'ready', until: 0 };
}

/** Inside the running machine's light: in reach, not blacked out, and no wall in between. */
export function inMachineLight(map: Pick<GrayboxMap, 'collisions' | 'machine'> & Partial<Pick<GrayboxMap, 'geometry'>>, machine: MachineState | undefined, position: Flat, blackouts: readonly BlackoutState[], now: number): boolean {
  if (machine?.phase !== 'running' || !map.machine) return false;
  const { center, radius } = map.machine;
  if (horizontalDistance(center, position) > radius || insideBlackout(position, blackouts, now)) return false;
  // It hangs above furniture, so only walls and buildings throw a shadow. The thing itself does not.
  return !(map.geometry ?? []).some(b => b.collisionId && (b.kind === 'wall' || b.kind === 'building') && b.size.y > 2
    && segmentHitsBox(center, position, { minX: b.position.x - b.size.x / 2, maxX: b.position.x + b.size.x / 2, minZ: b.position.z - b.size.z / 2, maxZ: b.position.z + b.size.z / 2 }));
}

/** Walk up to DECOY_RANGE ahead in small steps and stop at the last walkable point. */
export function decoyPosition(map: GrayboxMap, origin: Vec3, yaw: number, range = DECOY_RANGE): Vec3 {
  return walkableAlong(map, origin, yawForward(yaw), range);
}

/** Furthest walkable point along a horizontal direction, in 0.5 m steps (origin if none). */
export function walkableAlong(map: GrayboxMap, origin: Vec3, direction: Flat, range: number): Vec3 {
  const len = Math.hypot(direction.x, direction.z);
  const f = len > 1e-9 ? { x: direction.x / len, z: direction.z / len } : { x: 0, z: 0 };
  let best = { x: origin.x, y: groundAt(map, origin.x, origin.z), z: origin.z };
  for (let d = 0.5; d <= range + 1e-9; d += 0.5) {
    const x = origin.x + f.x * d, z = origin.z + f.z * d;
    if (!pointInBounds(map, x, z) || pointBlocked(map, x, z)) break;
    best = { x, y: groundAt(map, x, z), z };
  }
  return best;
}

/** HUD containment: number of lit wards. */
export function containmentScore(wards: readonly Pick<WardState,'lit'>[] | undefined): number {
  return (wards ?? []).filter(w => w.lit).length;
}

/** Consume one flare charge. Sandbox flares are unlimited; Purge soldiers carry none. */
export function consumeFlare(flares: number | undefined, mode: Mode): { ok: boolean; flares: number } {
  if (mode === 'purge') return { ok: false, flares: 0 };
  const current = flares ?? MAX_FLARES;
  if (mode === 'sandbox') return { ok: true, flares: current };
  if (current <= 0) return { ok: false, flares: 0 };
  return { ok: true, flares: current - 1 };
}

export function nearest<T>(origin: Flat, items: readonly T[], position: (item: T) => Flat, maxDistance: number): T | undefined {
  let best: T | undefined, bestD = Infinity;
  for (const item of items) {
    const d = horizontalDistance(origin, position(item));
    if (d <= maxDistance && d < bestD) { best = item; bestD = d; }
  }
  return best;
}

/** Is a point inside any lit ward's light region? */
export function lightRegionAt(position: Flat, wards: readonly WardState[]): LightRegion {
  return wards.some(w => w.lit && horizontalDistance(position, w.position) <= w.region) ? 'lit' : 'dark';
}

/** Is the entity within ward-burn range of a lit ward that is not inside an active blackout? */
export function nearBurningWard(position: Flat, wards: readonly WardState[], blackouts: readonly BlackoutState[], now: number): boolean {
  return wards.some(w => w.lit && horizontalDistance(position, w.position) <= WARD_BURN_RANGE && !insideBlackout(w.position, blackouts, now));
}

/** The WARDS_START_LIT wards farthest from the entity's start are lit at round start. */
export function initialLitWardIds(wards: readonly Pick<WardState,'id'|'position'>[], entityStart: Flat | undefined, count = WARDS_START_LIT): string[] {
  const origin = entityStart ?? { x: 0, z: 0 };
  return [...wards].sort((a, b) => horizontalDistance(b.position, origin) - horizontalDistance(a.position, origin))
    .slice(0, count).map(w => w.id);
}

export interface ObjectiveState { bindingHour: boolean; longDarkEndsAt?: number }
export type ObjectiveEvent = 'bindingHourStart' | 'bindingHourEnd' | 'longDarkStart' | 'longDarkCancel';
/**
 * Binding Hour (all wards lit) and the Long Dark (all wards dark and no lantern carried or dropped;
 * Hunt only, after a 60 s grace). Mutates `state`; returns events and an entity winner on expiry.
 */
export function updateObjectives(state: ObjectiveState, wards: readonly Pick<WardState,'lit'>[], mode: Mode, now: number, roundStartedAt: number, flamesAlive = 0): { events: ObjectiveEvent[]; winner?: RoundWinner } {
  const events: ObjectiveEvent[] = [];
  const litWards = wards.filter(w => w.lit).length;
  const lit = litWards + Math.max(0, flamesAlive);
  const allLit = wards.length > 0 && litWards === wards.length;
  if (allLit !== state.bindingHour) { state.bindingHour = allLit; events.push(allLit ? 'bindingHourStart' : 'bindingHourEnd'); }
  if (mode !== 'hunt') { state.longDarkEndsAt = undefined; return { events }; }
  if (lit > 0) {
    if (state.longDarkEndsAt !== undefined) { state.longDarkEndsAt = undefined; events.push('longDarkCancel'); }
    return { events };
  }
  if (state.longDarkEndsAt === undefined) {
    if (now - roundStartedAt >= LONG_DARK_GRACE_MS) { state.longDarkEndsAt = now + LONG_DARK_MS; events.push('longDarkStart'); }
    return { events };
  }
  return now >= state.longDarkEndsAt ? { events, winner: 'entity' } : { events };
}

/** Hunt timer expiry: humans win holding TIMER_WIN_LIT_WARDS or more lit wards. */
export function timerWinner(litWards: number): RoundWinner {
  return litWards >= TIMER_WIN_LIT_WARDS ? 'humans' : 'entity';
}

/** Rounded (1 m) position for an earned Echo ping. */
export function roundedPosition(p: Vec3): Vec3 {
  return { x: Math.round(p.x), y: 0, z: Math.round(p.z) };
}

export type HumanUse = 'bind' | 'revive' | 'kindle' | 'takeFlame' | 'pickUp' | 'grab';
/** Human 'use' priority: bind > revive > place lantern (kindle) > take flame > pick up dropped lantern > grab prop. */
export function pickHumanUse(options: Partial<Record<HumanUse, boolean>>): HumanUse | undefined {
  for (const use of ['bind','revive','kindle','takeFlame','pickUp','grab'] as const) if (options[use]) return use;
  return undefined;
}
