import type { PlayerState, Role } from '../protocol.js';
import type { GrayboxMap, MapCollision, MapSpawn } from './types.js';

export function pointInsideCollision(x: number, z: number, collision: MapCollision, radius = 0.38): boolean {
  return x + radius > collision.minX && x - radius < collision.maxX && z + radius > collision.minZ && z - radius < collision.maxZ;
}

export function pointBlocked(map: GrayboxMap, x: number, z: number, extra: readonly MapCollision[] = []): boolean {
  return map.collisions.some(collision => pointInsideCollision(x, z, collision))
    || extra.some(collision => pointInsideCollision(x, z, collision));
}

/** Tallest lip you walk up without a jump: a stair, a kerb. */
export const STEP_UP = 0.5;

/** Height of the floor under a point. */
export function groundAt(map: Pick<GrayboxMap, 'rises'>, x: number, z: number): number {
  let best = 0;
  for (const r of map.rises ?? []) {
    if (x < r.minX || x > r.maxX || z < r.minZ || z > r.maxZ) continue;
    let y = r.y;
    if (r.ramp) {
      const { up, low } = r.ramp;
      const t = up === 'east' ? (x - r.minX) / (r.maxX - r.minX) : up === 'west' ? (r.maxX - x) / (r.maxX - r.minX)
        : up === 'south' ? (z - r.minZ) / (r.maxZ - r.minZ) : (r.maxZ - z) / (r.maxZ - r.minZ);
      y = low + (r.y - low) * t;
    }
    if (y > best) best = y;
  }
  return best;
}

/** Can a body at height `y` move onto (x, z)? Walls stop it, and so does a ledge it cannot step onto. */
export function canStandAt(map: GrayboxMap, x: number, z: number, y: number): boolean {
  return !pointBlocked(map, x, z) && groundAt(map, x, z) - y <= STEP_UP;
}

export function pointInBounds(map: GrayboxMap, x: number, z: number, margin = 0.38): boolean {
  return x - margin >= map.bounds.minX && x + margin <= map.bounds.maxX && z - margin >= map.bounds.minZ && z + margin <= map.bounds.maxZ;
}

export interface WallFace {
  collisionId: string;
  /** Unit outward normal of the face (axis-aligned), pointing from the wall toward the point. */
  normal: { x: number; z: number };
  /** Horizontal distance from the point to the face. */
  distance: number;
  /** Closest point on the wall footprint. */
  point: { x: number; z: number };
}

/**
 * Nearest wall face within `reach` of (x, z) across the map's collision footprints (wall-cling).
 * Points inside a footprint are ignored. At a corner the face is the axis with the larger offset.
 */
export function nearestWallFace(map: Pick<GrayboxMap, 'collisions'>, x: number, z: number, reach: number): WallFace | undefined {
  let best: WallFace | undefined;
  for (const c of map.collisions) {
    const px = Math.max(c.minX, Math.min(c.maxX, x)), pz = Math.max(c.minZ, Math.min(c.maxZ, z));
    const dx = x - px, dz = z - pz;
    const distance = Math.hypot(dx, dz);
    if (distance < 1e-9 || distance > reach || (best && distance >= best.distance)) continue;
    const normal = Math.abs(dx) >= Math.abs(dz) ? { x: Math.sign(dx), z: 0 } : { x: 0, z: Math.sign(dz) };
    best = { collisionId: c.id, normal, distance, point: { x: px, z: pz } };
  }
  return best;
}

type Occupant = Pick<PlayerState, 'role' | 'position'>;

// Keep allies more than two player radii apart and enemies beyond the 6-unit flare.
const ALLY_CLEARANCE = 1;
const ENEMY_CLEARANCE = 7;

export function safeSpawn(
  map: GrayboxMap, role: Role, index: number, occupied: readonly Occupant[] = [],
): MapSpawn | undefined {
  for (const team of [role, 'either']) {
    const pool = map.spawns.filter(spawn => spawn.team === team);
    for (let offset = 0; offset < pool.length; offset++) {
      const candidate = pool[(index + offset) % pool.length];
      if (!isSpawnClear(map, candidate)) continue;
      const { x, z } = candidate.position;
      const clear = occupied.every(other =>
        Math.hypot(x - other.position.x, z - other.position.z) >=
          (other.role === role ? ALLY_CLEARANCE : ENEMY_CLEARANCE));
      if (clear) return candidate;
    }
  }
  return undefined;
}

export function spawnForArrival(
  map: GrayboxMap, role: Role, players: Iterable<Pick<PlayerState, 'role' | 'position' | 'alive'>>,
) {
  const active = [...players].filter(player => player.alive);
  return safeSpawn(map, role, active.length, active);
}

// Reserve the entity first, regardless of which player the host selected.
// Ignore positions from the previous round and commit only a complete plan.
export function planRoundSpawns<T extends { role: Role }>(map: GrayboxMap, players: readonly T[]) {
  const ordered = [...players].sort((a, b) => Number(b.role === 'entity') - Number(a.role === 'entity'));
  const occupied: Occupant[] = [];
  const plan: Array<{ player: T; spawn: MapSpawn }> = [];
  for (const player of ordered) {
    const spawn = safeSpawn(map, player.role, plan.length, occupied);
    if (!spawn) return undefined;
    occupied.push({ role: player.role, position: spawn.position });
    plan.push({ player, spawn });
  }
  return plan;
}

export type RoundTransition = 'playing'|'lobby';
export function roundTransition(mode: 'hunt'|'sandbox', phase: 'lobby'|'playing', now: number, roundEndsAt: number, humansAlive: number, entityAlive: boolean): RoundTransition {
  if(phase!=='playing') return 'lobby';
  if(mode==='sandbox') return 'playing';
  if(roundEndsAt>0 && now>=roundEndsAt) return 'lobby';
  if(humansAlive===0 || !entityAlive) return 'lobby';
  return 'playing';
}

export function isSpawnClear(map: GrayboxMap, spawn: MapSpawn | undefined): spawn is MapSpawn {
  return !!spawn && pointInBounds(map,spawn.position.x,spawn.position.z) && !pointBlocked(map,spawn.position.x,spawn.position.z);
}

/** Clear distance from (x, z) along yaw (yaw 0 looks toward -z, matching movement). */
export function clearDistance(map: GrayboxMap, x: number, z: number, yaw: number, max = 24, step = 0.5): number {
  const dx = -Math.sin(yaw), dz = -Math.cos(yaw);
  for (let d = step; d <= max; d += step) {
    const px = x + dx * d, pz = z + dz * d;
    if (!pointInBounds(map, px, pz, 0.2) || pointBlocked(map, px, pz)) return d - step;
  }
  return max;
}

/**
 * Pick a spawn facing that looks into open space. Keeps the authored facing when it already has a
 * reasonably long view (>= 70% of the best of 16 directions), so designer intent survives.
 */
export function openFacing(map: GrayboxMap, x: number, z: number, authored: number): number {
  let best = authored, bestDistance = clearDistance(map, x, z, authored);
  const authoredDistance = bestDistance;
  for (let i = 0; i < 16; i++) {
    const yaw = -Math.PI + (i * Math.PI) / 8;
    const d = clearDistance(map, x, z, yaw);
    if (d > bestDistance + 0.01) { best = yaw; bestDistance = d; }
  }
  return authoredDistance >= bestDistance * 0.7 ? authored : best;
}
