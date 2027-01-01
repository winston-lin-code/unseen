/**
 * How the Unseen moves: it walks, leaps where it looks, sticks to whatever wall or ceiling it hits and
 * crawls over it. One pure step, run by the server (authority) and the client (prediction).
 */
import { baseSpeed, wishVector, type MovementIntent } from './gameRules.js';
import { groundAt, STEP_UP } from './maps/mapRules.js';
import { lidAt, type MapSpace } from './maps/space.js';
import type { Vec3 } from './protocol.js';

/** A leap: speed along the view, plus a push off the floor. */
export const LEAP_SPEED = 13;
export const LEAP_LIFT = 3.5;
/** A quick launch from a fresh grip saves a fifth of the normal leap cost. */
export const LEAP_COST = 0.2;
const CHAIN_COST = 0.16;
const CHAIN_SECONDS = 0.6;
const BUFFER_SECONDS = 0.14;
const LEDGE_SECONDS = 0.1;
export function leapCost(m?: UnseenMotion): number {
  return m?.grip && m.chainWindow ? CHAIN_COST : LEAP_COST;
}
export const CLIMB_SPEED = 3.8;
/** Stamina per second: hanging still, crawling, and resting on the floor. */
export const HANG_DRAIN = 0.05;
export const CRAWL_DRAIN = 0.09;
export const STAMINA_REGEN = 0.22;
/** A leap without the breath for it. */
const HOP_SPEED = 7;
const GRAVITY = 18;
const AIR_CONTROL = 7;
/** Half width and height of the body: it folds up small. */
export const UNSEEN_RADIUS = 0.38;
export const UNSEEN_HEIGHT = 1.1;
/** Ledges up to this much above the feet are vaulted in flight. */
const VAULT = 1.2;
/** How close a surface must be to hold on to it. */
const TOUCH = 0.12;
const STEP = 0.08;

type Axis = 'x' | 'y' | 'z';

/** Everything besides position the next step needs. In the snapshot, so the client can predict. */
export interface UnseenMotion {
  velocity: Vec3;
  /** Out of the surface it holds: (0,-1,0) under a ceiling. Absent when not clinging. */
  grip?: Vec3;
  air: boolean;
  /** In flight from a leap: sticks to what it hits. */
  leaping: boolean;
  /** Jump was down in the last step. */
  held: boolean;
  /** Remaining seconds, advanced by the same movement commands on both peers. */
  jumpBuffer?: number;
  ledgeGrace?: number;
  chainWindow?: number;
  /** Consecutive discounted launches without touching down. */
  chain?: number;
  /** 0..1 */
  stamina: number;
  /** Just came over an edge onto the ceiling: forward keeps meaning this way until the keys are let go. */
  onward?: { x: number; z: number };
}
export const restingMotion = (): UnseenMotion => ({ velocity: { x: 0, y: 0, z: 0 }, air: false, leaping: false, held: false, stamina: 1 });
export const copyMotion = (m: UnseenMotion): UnseenMotion => ({ ...m, velocity: { ...m.velocity }, ...(m.grip ? { grip: { ...m.grip } } : {}), ...(m.onward ? { onward: { ...m.onward } } : {}) });

export interface UnseenRules { /** Speed factor; 0 holds it still. */ speed: number; /** Able to hold on and leap. */ able: boolean }
export type UnseenIntent = MovementIntent & { pitch: number };

interface Block { /** Height of its top. */ top: number; /** A boundary or a door stops the body without supporting a grip. */ edge?: boolean }
const EDGE: Block = { top: Infinity, edge: true };

/** What stops a body at this point, if anything: the tallest thing in the way. */
function blockAt(space: MapSpace, p: Vec3): Block | undefined {
  const { bounds } = space.map, r = UNSEEN_RADIUS, { x, y, z } = p;
  if (x - r < bounds.minX || x + r > bounds.maxX || z - r < bounds.minZ || z + r > bounds.maxZ) return EDGE;
  let top = -Infinity;
  const floor = groundAt(space.map, x, z);
  if (floor > y + 1e-4) top = floor;
  for (const s of space.near(x, z)) {
    if (x + r <= s.minX || x - r >= s.maxX || z + r <= s.minZ || z - r >= s.maxZ || y >= s.hi - 1e-4 || y + UNSEEN_HEIGHT <= s.lo) continue;
    if (s.noGrip) return EDGE;
    if (s.hi > top) top = s.hi;
  }
  const lid = lidAt(space, x, z);
  if (lid === undefined) { if (top === -Infinity && y + UNSEEN_HEIGHT > space.sky) return EDGE; }
  else if (y + UNSEEN_HEIGHT > lid + 1e-4) top = Infinity;
  return top === -Infinity ? undefined : { top };
}

/** Highest thing under the feet. */
function floorUnder(space: MapSpace, p: Vec3): number {
  const r = UNSEEN_RADIUS;
  let best = groundAt(space.map, p.x, p.z);
  for (const s of space.near(p.x, p.z)) {
    if (s.hi > p.y + 1e-3 || s.hi <= best) continue;
    if (p.x + r > s.minX && p.x - r < s.maxX && p.z + r > s.minZ && p.z - r < s.maxZ) best = s.hi;
  }
  return best;
}

const along = (p: Vec3, axis: Axis, by: number): Vec3 => ({ ...p, [axis]: p[axis] + by });
const away = (p: Vec3, n: Vec3, by: number): Vec3 => ({ x: p.x + n.x * by, y: p.y + n.y * by, z: p.z + n.z * by });
const facing = (axis: Axis, sign: number): Vec3 => ({ x: axis === 'x' ? sign : 0, y: axis === 'y' ? sign : 0, z: axis === 'z' ? sign : 0 });
function holds(space: MapSpace, p: Vec3, n: Vec3): boolean { const b = blockAt(space, away(p, n, -TOUCH)); return !!b && !b.edge; }

/** As far as it goes before the block (a few mm short). */
function closeIn(space: MapSpace, p: Vec3, axis: Axis, step: number): void {
  let lo = 0, hi = 1;
  for (let i = 0; i < 6; i++) { const mid = (lo + hi) / 2; if (blockAt(space, along(p, axis, step * mid))) hi = mid; else lo = mid; }
  p[axis] += step * lo;
}

/** Advances position and motion in place. Returns what happened, for sounds. */
export function stepUnseen(space: MapSpace, p: Vec3, m: UnseenMotion, input: UnseenIntent, rules: UnseenRules, dt: number): 'leap' | 'grip' | 'land' | undefined {
  const pressed = input.jump && !m.held;
  m.held = input.jump;
  if (!(dt > 0)) return undefined;
  const able = rules.able && rules.speed > 0;
  const countdown = (left?: number) => left && left > dt ? left - dt : undefined;
  const canLink = able && !input.crouch;
  if (!canLink) m.jumpBuffer = m.ledgeGrace = m.chainWindow = m.chain = undefined;
  const late = m.air && pressed && !!m.ledgeGrace;
  const launch = able && (pressed || !!m.jumpBuffer);
  // A tap in flight buys one launch at contact. Holding Space never repeats.
  m.jumpBuffer = canLink && m.air && !late ? (pressed ? BUFFER_SECONDS : countdown(m.jumpBuffer)) : undefined;
  m.ledgeGrace = late ? undefined : countdown(m.ledgeGrace);
  if (m.grip) {
    if (!canLink || m.stamina <= 0) letGo(m);
    else if (launch) {
      leap(m, input, m.grip);
      fly(space, p, m, input, able, dt);
      return m.leaping ? 'leap' : m.grip ? 'grip' : undefined;
    } else {
      crawl(space, p, m, input, rules.speed, dt);
      m.chainWindow = m.grip ? countdown(m.chainWindow) : undefined;
      if (!m.chainWindow) m.chain = undefined;
      return undefined;
    }
  }
  if (!m.air || late) {
    if (launch) {
      const cheap = m.stamina < LEAP_COST;
      leap(m, input);
      const event = fly(space, p, m, input, able, dt);
      return event === 'grip' ? event : cheap ? undefined : 'leap';
    }
    run(space, p, m, input, rules.speed, dt);
    m.stamina = Math.min(1, m.stamina + STAMINA_REGEN * dt);
    return undefined;
  }
  return fly(space, p, m, input, able, dt);
}

export function viewVector(yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  return { x: -Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c };
}

function letGo(m: UnseenMotion): void {
  m.chain = m.chainWindow = undefined;
  const n = m.grip ?? { x: 0, y: 0, z: 0 };
  m.velocity = { x: n.x * 1.5, y: 0, z: n.z * 1.5 };
  m.grip = undefined; m.onward = undefined; m.air = true; m.leaping = false;
}

function leap(m: UnseenMotion, input: UnseenIntent, from?: Vec3): void {
  const look = viewVector(input.yaw, input.pitch);
  m.onward = undefined;
  const cost = leapCost(m);
  if (m.stamina < cost) {
    if (from) { letGo(m); return; }
    const wish = wishVector(input), speed = baseSpeed('entity', input);
    m.velocity = { x: wish.x * speed, y: HOP_SPEED, z: wish.z * speed };
    m.air = true; m.leaping = false;
    return;
  }
  m.stamina -= cost;
  m.chain = cost === CHAIN_COST ? (m.chain ?? 0) + 1 : undefined;
  m.chainWindow = undefined;
  if (!from) m.velocity = { x: look.x * LEAP_SPEED, y: Math.max(4, look.y * LEAP_SPEED + LEAP_LIFT), z: look.z * LEAP_SPEED };
  else {
    // Into the surface is no way to go: off a wall that means up and away, off a ceiling level or down.
    const into = look.x * from.x + look.y * from.y + look.z * from.z;
    if (into < 0.2) { look.x += from.x * (0.35 - into); look.y += from.y * (0.35 - into); look.z += from.z * (0.35 - into); }
    const length = Math.hypot(look.x, look.y, look.z) || 1, speed = LEAP_SPEED / length;
    m.velocity = { x: look.x * speed, y: look.y * speed + (from.y < 0 ? 0 : 2), z: look.z * speed };
  }
  m.grip = undefined; m.air = true; m.leaping = true;
}

/** On its feet: steps and low kerbs are walked up, a bigger drop is a fall. */
function run(space: MapSpace, p: Vec3, m: UnseenMotion, input: UnseenIntent, factor: number, dt: number): void {
  const wish = wishVector(input), speed = baseSpeed('entity', input) * factor;
  const move = { x: wish.x * speed * dt, z: wish.z * speed * dt };
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(move.x), Math.abs(move.z)) / STEP));
  for (let i = 0; i < steps; i++) {
    for (const axis of ['x', 'z'] as const) {
      const step = move[axis] / steps;
      if (!step) continue;
      const next = along(p, axis, step), block = blockAt(space, next);
      if (!block) { p[axis] = next[axis]; }
      else if (block.top - p.y <= STEP_UP && !blockAt(space, { ...next, y: block.top })) { p[axis] = next[axis]; p.y = block.top; }
      else closeIn(space, p, axis, step);
    }
    const floor = floorUnder(space, p);
    if (p.y - floor <= STEP_UP) p.y = floor;
    else { m.ledgeGrace = LEDGE_SECONDS; m.air = true; m.leaping = false; m.velocity = { x: wish.x * speed, y: 0, z: wish.z * speed }; return; }
  }
  m.velocity = { x: 0, y: 0, z: 0 };
}

function fly(space: MapSpace, p: Vec3, m: UnseenMotion, input: UnseenIntent, able: boolean, dt: number): 'grip' | 'land' | undefined {
  const v = m.velocity, wish = wishVector(input);
  const push = { x: wish.x * AIR_CONTROL, y: -GRAVITY, z: wish.z * AIR_CONTROL };
  // Steering never adds speed to a leap, it only bends it.
  const before = Math.max(5, Math.hypot(v.x, v.z));
  const move = { x: v.x * dt + push.x * dt * dt / 2, y: v.y * dt + push.y * dt * dt / 2, z: v.z * dt + push.z * dt * dt / 2 };
  v.x += push.x * dt; v.y += push.y * dt; v.z += push.z * dt;
  const fast = Math.hypot(v.x, v.z);
  if (fast > before) { v.x *= before / fast; v.z *= before / fast; }
  const sticky = able && m.stamina > 0.02 && (m.leaping || input.jump);
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(move.x), Math.abs(move.y), Math.abs(move.z)) / STEP));
  const stopped = { x: false, y: false, z: false };
  for (let i = 0; i < steps; i++) {
    for (const axis of ['x', 'z', 'y'] as const) {
      const step = move[axis] / steps;
      if (!step || stopped[axis]) continue;
      const next = along(p, axis, step), block = blockAt(space, next);
      if (!block) { p[axis] = next[axis]; continue; }
      if (axis !== 'y' && block.top - p.y <= VAULT && !blockAt(space, { ...next, y: block.top })) { p[axis] = next[axis]; p.y = block.top; v.y = Math.max(0, v.y); continue; }
      closeIn(space, p, axis, step);
      if (axis === 'y' && step < 0) {
        p.y = floorUnder(space, p); m.air = false; m.leaping = false; m.velocity = { x: 0, y: 0, z: 0 };
        m.ledgeGrace = m.chain = undefined;
        return 'land';
      }
      if (sticky && !block.edge) {
        m.ledgeGrace = undefined;
        m.chainWindow = m.leaping ? CHAIN_SECONDS : undefined;
        m.grip = facing(axis, -Math.sign(step)); m.air = false; m.leaping = false; m.onward = undefined; m.velocity = { x: 0, y: 0, z: 0 };
        return 'grip';
      }
      v[axis] = 0; stopped[axis] = true;
    }
  }
  return undefined;
}

/** Where the keys lead on the surface held. On a wall, forward at it climbs; looking down climbs down. */
function crawlWish(m: UnseenMotion, n: Vec3, input: UnseenIntent): Vec3 {
  const { forward, strafe } = input, sin = Math.sin(input.yaw), cos = Math.cos(input.yaw);
  let d: Vec3;
  if (n.y) {
    if (m.onward && !forward && !strafe) m.onward = undefined;
    const on = m.onward;
    d = on ? { x: on.x, y: 0, z: on.z } : { x: -sin * forward + cos * strafe, y: 0, z: -cos * forward - sin * strafe };
  } else {
    const look = viewVector(input.yaw, input.pitch), into = look.x * n.x + look.z * n.z;
    const f = { x: look.x - n.x * into, y: look.y + Math.abs(into) * (look.y < -0.35 ? -1 : 1), z: look.z - n.z * into };
    const size = Math.hypot(f.x, f.y, f.z) || 1, side = cos * n.x - sin * n.z;
    d = { x: f.x / size * forward + (cos - n.x * side) * strafe, y: f.y / size * forward, z: f.z / size * forward + (-sin - n.z * side) * strafe };
  }
  const length = Math.hypot(d.x, d.y, d.z);
  return length > 1 ? { x: d.x / length, y: d.y / length, z: d.z / length } : d;
}

function crawl(space: MapSpace, p: Vec3, m: UnseenMotion, input: UnseenIntent, factor: number, dt: number): void {
  const n = m.grip!, d = crawlWish(m, n, input);
  const moving = Math.hypot(d.x, d.y, d.z) > 0.05;
  m.stamina = Math.max(0, m.stamina - (moving ? CRAWL_DRAIN : HANG_DRAIN) * dt);
  if (!moving) return;
  const reach = CLIMB_SPEED * factor * dt, steps = Math.max(1, Math.ceil(reach / STEP));
  const take = (grip: Vec3 | undefined) => { m.grip = grip; m.onward = undefined; };
  for (let i = 0; i < steps; i++) {
    for (const axis of ['x', 'y', 'z'] as const) {
      const step = d[axis] * reach / steps, sign = Math.sign(step);
      if (n[axis] || Math.abs(step) < 1e-5) continue;
      const next = along(p, axis, step), block = blockAt(space, next);
      if (!block) {
        if (holds(space, next, n)) { p[axis] = next[axis]; continue; }
        // Past the edge of what it holds: up over the top, or round the corner.
        if (Math.abs(d[axis]) < 0.4) continue;
        if (axis === 'y' && sign > 0) {
          const over = away(next, n, -0.5);
          if (!blockAt(space, over)) { Object.assign(p, over); p.y = floorUnder(space, over); if (over.y - p.y > STEP_UP) { p.y = over.y; m.air = true; } take(undefined); m.velocity = { x: 0, y: 0, z: 0 }; return; }
        }
        const round = away(next, n, -0.25), side = facing(axis, sign);
        if (!blockAt(space, round) && holds(space, round, side)) { Object.assign(p, round); take(side); return; }
        continue;
      }
      if (block.edge) continue;
      closeIn(space, p, axis, step);
      if (axis === 'y' && sign < 0) { p.y = floorUnder(space, p); m.air = false; take(undefined); return; }
      if (Math.abs(d[axis]) < 0.5) continue;
      if (axis === 'y') { take({ x: 0, y: -1, z: 0 }); m.onward = { x: n.x, z: n.z }; return; }
      // From the ceiling onto a wall only when looking down it, or pushing at a wall would flip back and forth.
      if (!n.y || input.pitch < -0.35) { take(facing(axis, -sign)); return; }
    }
  }
}
