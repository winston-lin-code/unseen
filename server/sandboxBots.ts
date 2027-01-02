import { groundAt, pointBlocked, pointInBounds, STEP_UP } from '../shared/maps/mapRules.js';
import { spaceOf } from '../shared/maps/space.js';
import type { GrayboxMap } from '../shared/maps/types.js';
import type { NoiseState, PlayerState, Vec3 } from '../shared/protocol.js';
import { sightClear } from '../shared/wave3Rules.js';
import { horizontalDistance as distance } from '../shared/voiceProtocol.js';
import type { MovementIntent } from '../shared/gameRules.js';

const CELL = 0.5;
const grids = new WeakMap<GrayboxMap, Grid>();

/** Rasterize static furniture once per map. Actual movement still uses the normal collision checks. */
class Grid {
  width: number;
  floor: Float32Array;
  constructor(readonly map: GrayboxMap) {
    const b = map.bounds;
    this.width = Math.ceil((b.maxX - b.minX) / CELL) + 1;
    this.floor = new Float32Array(this.width * (Math.ceil((b.maxZ - b.minZ) / CELL) + 1));
    for (let i = 0; i < this.floor.length; i++) {
      const x = this.x(i), z = this.z(i);
      this.floor[i] = pointInBounds(map, x, z) ? groundAt(map, x, z) : Infinity;
    }
    for (const c of map.collisions) {
      const left = Math.max(0, Math.ceil((c.minX - 0.4 - b.minX) / CELL));
      const right = Math.min(this.width, 1 + Math.floor((c.maxX + 0.4 - b.minX) / CELL));
      const top = Math.max(0, Math.ceil((c.minZ - 0.4 - b.minZ) / CELL));
      const bottom = Math.min(this.floor.length / this.width, 1 + Math.floor((c.maxZ + 0.4 - b.minZ) / CELL));
      for (let row = top; row < bottom; row++) this.floor.fill(Infinity, row * this.width + left, row * this.width + right);
    }
  }
  x(i: number) { return this.map.bounds.minX + (i % this.width) * CELL; }
  z(i: number) { return this.map.bounds.minZ + Math.floor(i / this.width) * CELL; }
  point(i: number) { return { x: this.x(i), y: this.floor[i], z: this.z(i) }; }
  nearest(p: Vec3, routes?: Int32Array) {
    const mid = Math.round((p.z - this.map.bounds.minZ) / CELL) * this.width + Math.round((p.x - this.map.bounds.minX) / CELL);
    let best = -1, gap = Infinity;
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
      const i = mid + dx + dz * this.width;
      if (!Number.isFinite(this.floor[i]) || (routes && routes[i] < 0)) continue;
      const d = (this.x(i) - p.x) ** 2 + (this.z(i) - p.z) ** 2 + (this.floor[i] - p.y) ** 2;
      if (d < gap) { best = i; gap = d; }
    }
    return best;
  }
}

/** Eye height can see over counters and stair edges where feet cannot go. */
function clearWalk(map: GrayboxMap, from: Vec3, to: Vec3) {
  const space = spaceOf(map), steps = Math.ceil(distance(from, to) / 0.2);
  let y = groundAt(map, from.x, from.z);
  for (let i = 1; i <= steps; i++) {
    const x = from.x + (to.x - from.x) * i / steps, z = from.z + (to.z - from.z) * i / steps;
    const floor = groundAt(map, x, z);
    if (floor - y > STEP_UP) return false;
    for (const s of space.near(x, z)) {
      if (s.lo < floor + 1.1 && s.hi > floor && x + 0.38 > s.minX && x - 0.38 < s.maxX && z + 0.38 > s.minZ && z - 0.38 < s.maxZ) return false;
    }
    y = floor;
  }
  return true;
}

const sees = (map: GrayboxMap, from: Vec3, to: Vec3) =>
  sightClear(map, { ...from, y: from.y + 1.5 }, to);

/** One reverse search shared by the entire group, refreshed only when the player moves. */
export class PracticeRoutes {
  private grid: Grid;
  private next: Int32Array;
  private queue: Int32Array;
  private count = 0;
  private goal = -1;
  private refreshAt = 0;
  constructor(map: GrayboxMap) {
    this.grid = grids.get(map) ?? new Grid(map);
    grids.set(map, this.grid);
    this.next = new Int32Array(this.grid.floor.length).fill(-1);
    this.queue = new Int32Array(this.next.length);
  }

  follow(p: Vec3, now: number) {
    if (now < this.refreshAt) return;
    this.refreshAt = now + 450;
    const g = this.grid, goal = g.nearest(p);
    if (goal < 0 || this.goal === goal) return;
    this.goal = goal;
    this.next.fill(-1);
    this.queue[0] = this.next[goal] = goal;
    this.count = 1;
    const steps = [1, -1, g.width, -g.width];
    for (let head = 0; head < this.count; head++) {
      const i = this.queue[head];
      for (const step of steps) {
        const j = i + step;
        if (this.next[j] !== -1 || Math.abs(g.floor[j] - g.floor[i]) > STEP_UP) continue;
        this.next[j] = i;
        this.queue[this.count++] = j;
      }
    }
  }

  /** Solo practice starts near the player, with space to react and a route back to them. */
  nearby(player: PlayerState, others: PlayerState[], liveMap = this.grid.map) {
    let best: Vec3 | undefined, score = -Infinity;
    for (let k = 0; k < Math.min(this.count, 1800); k++) {
      const p = this.grid.point(this.queue[k]), d = distance(p, player.position);
      if (d < 7 || d > 14 || others.some(o => distance(p, o.position) < (player.role === 'human' && o.role === 'entity' ? 7 : 2))) continue;
      const ahead = -Math.sin(player.rotation) * (p.x - player.position.x) - Math.cos(player.rotation) * (p.z - player.position.z);
      const rank = ahead / d - Math.abs(9 - d) * 0.12;
      if (rank <= score || pointBlocked(liveMap,p.x,p.z)) continue;
      const value = rank - (sees(liveMap, player.position, p) ? 0 : 3);
      if (value > score) { best = p; score = value; }
    }
    return best;
  }

  waypoint(from: Vec3, fallback: Vec3) {
    const i = this.grid.nearest(from, this.next);
    if (i < 0 || i === this.goal) return fallback;
    let aim = this.grid.point(i);
    for (let j = i, n = 0; n < 5 && j !== this.goal; n++) {
      j = this.next[j];
      const point = this.grid.point(j);
      if (!clearWalk(this.grid.map, from, point)) break;
      aim = point;
    }
    return aim;
  }
}

export interface BotState {
  panicUntil: number;
  escapeYaw?: number;
  attackAt: number;
  hauntAt: number;
  scares: number;
}

export function botIntent(map: GrayboxMap, routes: PracticeRoutes, bot: PlayerState, target: PlayerState,
                          group: PlayerState[], index: number, state: BotState, now: number, noises: readonly NoiseState[] = []) {
  const p = bot.position, goal = target.position, range = distance(p, goal);
  const hunter = bot.role === 'entity', panic = !hunter && now < state.panicUntil;
  const visible = range < 14 && sees(map, p, goal);
  const yawTo = (at: Vec3) => Math.atan2(p.x - at.x, p.z - at.z);
  const point = routes.waypoint(p, goal);
  const input: MovementIntent = { forward: Math.min(1, distance(p, point) / 0.35), strafe: 0, yaw: yawTo(point), sprint: range > 9, crouch: false, jump: false };
  // Out of sight, investigate the latest reachable footfall, including a thrown lure.
  if (hunter && !visible) {
    for (let i=noises.length-1;i>=0;i--) {
      const step=noises[i];
      if (!step.stride || step.expiresAt<=now || distance(p,step.position)>18 || !clearWalk(map,p,step.position)) continue;
      input.yaw=yawTo(step.position);
      input.forward=distance(p,step.position)>0.8 ? 1 : 0;
      return { input, visible, range };
    }
  }
  if (!panic) state.escapeYaw=undefined;
  if (panic) {
    // A low counter may block the direct walk *toward* the Unseen, even when
    // the bot sees it clearly. Pick an open escape lane instead of following it.
    const threat = target.role === 'entity' ? target : group.find(other => other.role === 'entity' && other.alive);
    if (threat) {
      input.forward = 0;
      const away = yawTo(threat.position) + Math.PI;
      // Look far enough to finish a stride. In a corner, run along a wall
      // rather than repeatedly steering into the counter directly behind us.
      const clear = (yaw:number,reach:number) => {
        const next={x:p.x-Math.sin(yaw)*reach,y:p.y,z:p.z-Math.cos(yaw)*reach};
        return pointInBounds(map,next.x,next.z) && clearWalk(map,p,next);
      };
      let yaw=state.escapeYaw;
      if (yaw===undefined || !clear(yaw,0.6)) {
        const options=[away,away+0.65,away-0.65,away+1.35,away-1.35,0,Math.PI/2,Math.PI,-Math.PI/2]
          .filter(a=>Math.cos(a-away)>-0.5);
        yaw=options.find(a=>clear(a,3.5)) ?? options.find(a=>clear(a,0.8));
        state.escapeYaw=yaw;
      }
      if (yaw!==undefined) {
        input.yaw=yaw;
        input.forward=1;
        input.sprint=true;
      }
      return { input, visible, range };
    }
  }
  if (visible && (range < 2.5 || clearWalk(map, p, goal))) {
    input.forward = 1;
    input.yaw = yawTo(goal);
    if (hunter) {
      // Telegraph the approach and leave time between slashes to escape.
      if (range < 1.65) input.forward = 0;
    } else if (range < 8) {
      const phase = now / 900 + index * 2.4;
      input.forward = Math.max(-0.62, Math.min(0.65, (range - 4.5 - Math.sin(phase)) * 0.45));
      input.strafe = Math.cos(phase) * 0.55;
      input.focus = target.role === 'entity' && Math.sin(phase * 0.6) > 0.82;
      for (const other of group) {
        if (other === bot || !other.alive || distance(p, other.position) > 1.3) continue;
        input.strafe += Math.sign((p.x - other.position.x) * Math.cos(input.yaw) - (p.z - other.position.z) * Math.sin(input.yaw)) * 0.65;
      }
    }
  }
  // Human teammates stay close to the player but turn their beams toward a nearby attacker.
  if (!hunter && target.role === 'human' && visible && range < 8 && !panic) {
    const enemy = group.find(other => other.role === 'entity' && other.alive);
    if (enemy && distance(p, enemy.position) < 7 && sees(map, p, enemy.position)) {
      input.yaw = yawTo(enemy.position);
      input.focus = Math.sin(now / 1500 + index * 2.4) > 0.82;
      input.forward = 0;
    }
  }
  return { input, visible, range };
}
