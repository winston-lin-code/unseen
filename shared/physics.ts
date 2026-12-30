import { groundAt, pointBlocked, pointInBounds, STEP_UP } from './maps/mapRules.js';
import type { GrayboxMap } from './maps/types.js';
import type { PropState } from './protocol.js';

const GRAVITY = 18;

export interface VerticalState {
  velocityY: number;
  grounded: boolean;
  jumpHeld: boolean;
  lastStepAt: number;
}

export function clampPhysicsDt(previousAt: number, now: number, fallbackSeconds = 0.05): number {
  if (!Number.isFinite(previousAt) || !Number.isFinite(now)) return fallbackSeconds;
  if (previousAt <= 0) return fallbackSeconds;
  const elapsed = (now - previousAt) / 1000;
  if (!Number.isFinite(elapsed) || elapsed <= 0) return 0;
  return Math.min(0.1, elapsed);
}

export function requestJump(
  state: VerticalState,
  jumpPressed: boolean,
  role: 'human' | 'entity',
  y: number,
  ground = 0,
): number {
  if (!jumpPressed) {
    state.jumpHeld = false;
    return state.velocityY;
  }
  if (state.jumpHeld) return state.velocityY;

  state.jumpHeld = true;
  if (y <= ground + 0.001 && state.grounded) {
    state.velocityY = role === 'entity' ? 9.2 : 7.2;
  }
  return state.velocityY;
}

export function stepVertical(
  state: VerticalState,
  y: number,
  dtSeconds: number,
  ground = 0,
): { y: number; velocityY: number; grounded: boolean } {
  const dt = Number.isFinite(dtSeconds) ? Math.max(0, Math.min(0.1, dtSeconds)) : 0;
  let velocityY = Number.isFinite(state.velocityY) ? state.velocityY : 0;
  let nextY = y;

  // Walking down a slope or a stair keeps your feet on it; a bigger drop is a fall.
  if (state.grounded && velocityY <= 0 && nextY - ground <= STEP_UP) nextY = ground;
  if (nextY > ground || velocityY > 0) {
    velocityY -= GRAVITY * dt;
    nextY += velocityY * dt;
  }

  if (nextY <= ground) {
    nextY = ground;
    velocityY = 0;
  }

  nextY = Math.max(ground, Math.min(ground + 2.8, nextY));
  if (nextY >= ground + 2.8) velocityY = Math.min(velocityY, 0);
  const grounded = nextY === ground;
  state.velocityY = velocityY;
  state.grounded = grounded;
  state.lastStepAt = 0;
  return { y: nextY, velocityY, grounded };
}

export function throwVelocity(yaw: number, speed: number): { x: number; y: number; z: number } {
  const safeYaw = Number.isFinite(yaw) ? yaw : 0;
  const safeSpeed = Number.isFinite(speed) ? Math.max(0, speed) : 0;
  return { x: -Math.sin(safeYaw) * safeSpeed, y: 5, z: -Math.cos(safeYaw) * safeSpeed };
}

export function carriedPropOffset(yaw: number, distance = 1.2): { x: number; z: number } {
  const safeYaw = Number.isFinite(yaw) ? yaw : 0;
  const safeDistance = Number.isFinite(distance) ? distance : 0;
  return { x: -Math.sin(safeYaw) * safeDistance, z: -Math.cos(safeYaw) * safeDistance };
}

/** Server-owned free flight. Horizontal walls remain solid at every height. */
/** Returns what it ran into first this step, if anything. */
export function stepFreeProp(prop: PropState, map: GrayboxMap, dtSeconds: number): 'wall' | 'floor' | undefined {
  let met: 'wall' | 'floor' | undefined;
  if (prop.carrierId || !Number.isFinite(dtSeconds) || dtSeconds <= 0) return undefined;
  const { position, velocity } = prop;
  if (position.y === groundAt(map, position.x, position.z) && velocity.y === 0 && velocity.x === 0 && velocity.z === 0) return undefined;

  // Keep wall checks at most 50 ms apart, even after a delayed server tick.
  const elapsed = Math.min(dtSeconds, 0.1);
  const steps = Math.ceil(elapsed / 0.05);
  const dt = elapsed / steps;
  const drag = Math.pow(0.94, dt / 0.05);
  for (let i = 0; i < steps; i++) {
    const x = position.x + velocity.x * dt;
    const z = position.z + velocity.z * dt;
    if (pointInBounds(map, x, z, 0) && !pointBlocked(map, x, z) && groundAt(map, x, z) <= position.y + 0.1) {
      position.x = x;
      position.z = z;
    } else {
      met ??= 'wall';
      velocity.x *= -0.35;
      velocity.z *= -0.35;
    }
    velocity.x *= drag;
    velocity.z *= drag;
    prop.rotation += velocity.x * 0.4 * dt;

    // Integrate constant acceleration even if horizontal speed is zero or the prop is falling.
    position.y += velocity.y * dt - 0.5 * GRAVITY * dt * dt;
    velocity.y -= GRAVITY * dt;
    const ground = groundAt(map, position.x, position.z);
    if (position.y <= ground) {
      position.y = ground;
      velocity.x = velocity.y = velocity.z = 0;
      return met ?? 'floor';
    }
  }
  return met;
}
