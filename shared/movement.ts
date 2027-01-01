/**
 * How a player moves, shared by the server (authority) and the client (prediction): both must reach
 * the same place from the same command, or the view is pulled back.
 */
import { baseSpeed, wishVector, type MovementIntent } from './gameRules.js';
import type { GrayboxMap } from './maps/types.js';
import type { PlayerState } from './protocol.js';
import { canStandAt, groundAt, STEP_UP } from './maps/mapRules.js';
import { ECHO_SPEED, entitySpeedMultiplier, LANTERN_SPEED } from './features.js';
import type { VerticalState } from './physics.js';
import { spaceOf } from './maps/space.js';
import { restingMotion, stepUnseen, type UnseenRules } from './unseenMove.js';

/** The longest command the server runs in one go (ms). */
export const MAX_COMMAND_MS = 100;
/** Unspent time a player may keep, so commands bunched up by the network still count in full (ms). */
export const MOVE_BANK_MS = 300;
/** Bank nobody needed for this long is forfeited (ms). */
const BANK_WINDOW_MS = 1000;
const BODY_MARGIN = 0.38;
const SUBSTEP = 0.1;

export type SpeedState = Pick<PlayerState, 'role' | 'echo' | 'lantern' | 'exposedUntil' | 'unveiledUntil' | 'burstUntil' | 'staggerUntil'>;

/** Everything that slows or speeds a player on top of walking, sprinting and crouching. */
export function speedFactor(p: SpeedState, now: number): number {
  if (p.echo) return ECHO_SPEED;
  if (p.role !== 'entity') return p.lantern ? LANTERN_SPEED : 1;
  return now < (p.staggerUntil ?? 0) ? 0 : entitySpeedMultiplier(now, p.exposedUntil ?? 0, p.burstUntil ?? 0, p.unveiledUntil ?? 0);
}

/** The Unseen cannot leap or hold on while it is unveiled or staggered. */
export function unseenRules(p: SpeedState, now: number): UnseenRules {
  return { speed: speedFactor(p, now), able: now >= (p.unveiledUntil ?? 0) && now >= (p.staggerUntil ?? 0) };
}

/** Both hands on a lantern: no sprint. An Echo drifts: no crouch. */
export function allowedIntent<T extends Pick<MovementIntent, 'sprint' | 'crouch'>>(p: SpeedState, intent: T): T {
  if (p.echo) return intent.crouch ? { ...intent, crouch: false } : intent;
  return p.lantern && intent.sprint ? { ...intent, sprint: false } : intent;
}

export interface MoveClock {
  /** Server time this player's movement has been paid up to. Never later than now. */
  movedAt: number;
  windowAt: number;
  windowSlack: number;
}
export function createMoveClock(): MoveClock { return { movedAt: 0, windowAt: 0, windowSlack: Infinity }; }

/**
 * Seconds of movement granted to one command. A client claims a duration, but can only spend server
 * time that has really passed since its last command, so neither lying nor flooding gains distance.
 * Without a claim the command covers the time since the previous one.
 */
export function spendMoveTime(clock: MoveClock, now: number, claimedMs?: unknown): number {
  const claimed = typeof claimedMs === 'number' && Number.isFinite(claimedMs) ? Math.max(0, Math.min(MAX_COMMAND_MS, claimedMs)) : undefined;
  const bank = claimed === undefined ? MAX_COMMAND_MS : MOVE_BANK_MS;
  const from = Math.min(now, clock.movedAt > 0 ? Math.max(clock.movedAt, now - bank) : now - 50);
  const spent = Math.min(claimed ?? Infinity, now - from);
  clock.movedAt = from + spent;
  clock.windowSlack = Math.min(clock.windowSlack, now - clock.movedAt);
  if (now - clock.windowAt >= BANK_WINDOW_MS) {
    if (clock.windowAt > 0) clock.movedAt += clock.windowSlack / 2;
    clock.windowAt = now; clock.windowSlack = Infinity;
  }
  return spent / 1000;
}

/**
 * Walks from a point, sliding along walls and refusing ledges. Small steps and a close stop make the
 * result (nearly) independent of how the way is cut into commands and frames.
 */
export function walk(map: GrayboxMap, from: { x: number; y: number; z: number }, dx: number, dz: number): { x: number; y: number; z: number } {
  const { minX, maxX, minZ, maxZ } = map.bounds;
  const at = { x: from.x, y: Math.max(from.y, groundAt(map, from.x, from.z)), z: from.z };
  const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) / SUBSTEP);
  for (let i = 0; i < steps; i++) {
    for (const axis of ['x', 'z'] as const) {
      const step = (axis === 'x' ? dx : dz) / steps;
      if (!step) continue;
      const free = (k: number) => {
        const x = axis === 'x' ? Math.max(minX + BODY_MARGIN, Math.min(maxX - BODY_MARGIN, at.x + step * k)) : at.x;
        const z = axis === 'z' ? Math.max(minZ + BODY_MARGIN, Math.min(maxZ - BODY_MARGIN, at.z + step * k)) : at.z;
        return canStandAt(map, x, z, at.y) ? { x, z } : undefined;
      };
      let next = free(1);
      if (!next) for (let k = 0.5, size = 0.25, n = 0; n < 5; n++, size /= 2) {
        const found = free(k);
        if (found) next = found;
        k += found ? size : -size;
      }
      if (next) { at.x = next.x; at.z = next.z; at.y = Math.max(at.y, groundAt(map, at.x, at.z)); }
    }
  }
  return at;
}

/** The server's side of one movement command. `frozen`: it is heard (and its time spent) but moves nobody. */
export function runMoveCommand(map: GrayboxMap, player: Pick<PlayerState, 'role' | 'position' | 'lastInputAt' | 'ack'>, clock: MoveClock,
  msg: { seq?: unknown; dt?: unknown }, intent: MovementIntent, speed: SpeedState, now: number, frozen = false): void {
  const seconds = spendMoveTime(clock, now, msg.dt);
  player.lastInputAt = now;
  if (typeof msg.seq === 'number' && Number.isSafeInteger(msg.seq)) player.ack = msg.seq;
  if (frozen) return;
  const wish = wishVector(intent), length = baseSpeed(player.role, intent) * speedFactor(speed, now) * seconds;
  Object.assign(player.position, walk(map, player.position, wish.x * length, wish.z * length));
}

/** The same for the Unseen: one command of running, leaping or crawling. */
export function runUnseenCommand(map: GrayboxMap, player: Pick<PlayerState, 'position' | 'lastInputAt' | 'ack' | 'motion'>, clock: MoveClock,
  msg: { seq?: unknown; dt?: unknown }, intent: MovementIntent & { pitch: number }, speed: SpeedState, now: number): ReturnType<typeof stepUnseen> {
  const seconds = spendMoveTime(clock, now, msg.dt);
  player.lastInputAt = now;
  if (typeof msg.seq === 'number' && Number.isSafeInteger(msg.seq)) player.ack = msg.seq;
  return stepUnseen(spaceOf(map), player.position, player.motion ??= restingMotion(), intent, unseenRules(speed, now), seconds);
}

/** Feet stay on a slope or stair they walk down; without this they hang in the air until the next physics tick. */
export function settleOnGround(map: GrayboxMap, position: { x: number; y: number; z: number }, vertical: VerticalState): void {
  const ground = groundAt(map, position.x, position.z);
  if (vertical.grounded && vertical.velocityY <= 0 && position.y - ground <= STEP_UP) position.y = ground;
}
