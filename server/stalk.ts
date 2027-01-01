import type { GrayboxMap } from '../shared/maps/types.js';
import type { Mode, PlayerState, ServerMessage } from '../shared/protocol.js';
import { STALK_CAST_SECONDS, STALK_COOLDOWN_MS, STALK_RANGE, STALK_REVEAL_SECONDS } from '../shared/stalk.js';
import { EYE_HEIGHT, CROUCH_EYE_HEIGHT, sightClear, viewDirection } from '../shared/wave3Rules.js';
import { UNSEEN_HEIGHT } from '../shared/unseenMove.js';

type Cue = Extract<ServerMessage, { type: 'dread' }>;
type Status = Extract<ServerMessage, { type: 'stalk' }>;
const LOCK_GRACE_MS = 1250;
const ACQUIRE = Math.cos(Math.PI / 12), RETAIN = Math.cos(Math.PI / 9);

function livingHuman(p?: PlayerState): p is PlayerState {
  return !!p && p.role === 'human' && p.alive && !p.echo;
}

/** Give some latitude when following a moving target through a group. No wall tracking.
 * An overhead Unseen must actually look down. Aim anywhere from the knees to the head. */
export function watched(map: GrayboxMap, entity: PlayerState, pitch: number, roster: Iterable<PlayerState>, lock?: string) {
  const grip = entity.cling?.normal;
  const height = grip ? (grip.y ? UNSEEN_HEIGHT - 0.3 : 0.95) : entity.crouching ? CROUCH_EYE_HEIGHT : EYE_HEIGHT;
  const eye = { ...entity.position, y: entity.position.y + height };
  const look = viewDirection(entity.rotation, pitch);
  let best: PlayerState | undefined, score = ACQUIRE;
  for (const human of roster) {
    if (!livingHuman(human)) continue;
    const dx = human.position.x - eye.x, dz = human.position.z - eye.z;
    const horizontal = Math.hypot(dx, dz);
    if (horizontal > STALK_RANGE) continue;
    // Compare aim pitch to the closest point on the target's vertical silhouette.
    const aimY = horizontal * Math.tan(pitch);
    const feet = human.position.y - eye.y;
    const dy = Math.max(feet + 0.3, Math.min(feet + (human.crouching ? 0.95 : 1.7), aimY));
    const length = Math.hypot(dx, dy, dz);
    if (length < 0.01 || length > STALK_RANGE) continue;
    const dot = (dx * look.x + dy * look.y + dz * look.z) / length;
    const locked = human.id === lock;
    if (dot < (locked ? RETAIN : score) || !sightClear(map, eye, human.position, human.crouching)) continue;
    if (locked) return human;
    best = human;
    score = dot;
  }
  return best;
}

/** Owned by the Unseen, never sent in room snapshots. Time advances only on server ticks.
 * Losing sight freezes progress briefly but never lets a cast land through a wall. */
export class Stalk {
  private targetId?: string;
  private charge = 0;
  private seenAt = 0;
  private paused = false;
  private readyAt = 0;
  private hintsReadyAt = 0;
  private last: Status = { type: 'stalk', seconds: 0, readyAt: 0 };

  interrupt() {
    this.targetId = undefined;
    this.charge = 0;
    this.paused = false;
  }

  status(): Status | undefined {
    const seconds = Math.floor(this.charge / 250) / 4;
    if (this.targetId === this.last.targetId && seconds === this.last.seconds && this.readyAt === this.last.readyAt) return;
    return this.last = { type: 'stalk', targetId: this.targetId, seconds, readyAt: this.readyAt };
  }

  tick(players: ReadonlyMap<string, PlayerState>, target: PlayerState | undefined, now: number): Cue | undefined {
    if (now < this.readyAt) return;
    this.readyAt = 0;
    if (this.targetId && (!livingHuman(players.get(this.targetId)) || now - this.seenAt > LOCK_GRACE_MS)) this.interrupt();
    if (!livingHuman(target)) {
      this.paused = true;
      return;
    }
    if (this.targetId !== target.id) {
      this.interrupt();
      this.targetId = target.id;
      this.seenAt = now;
    }
    const previous = this.charge;
    // Long stalls cannot award a whole stage on a single server tick.
    const delta = this.paused ? 0 : Math.max(0, Math.min(now - this.seenAt, 200));
    this.charge = Math.min(STALK_REVEAL_SECONDS * 1000, previous + delta);
    this.seenAt = now;
    this.paused = false;
    if (previous < 3000 && this.charge >= 3000 && now >= this.hintsReadyAt) {
      this.hintsReadyAt = now + 12_000;
      return { type: 'dread', kind: 'trail' };
    }
    if (previous < 6000 && this.charge >= 6000) {
      return { type: 'dread', kind: (['environment', 'map', 'darkness'] as const)[Math.floor(Math.random() * 3)] };
    }
  }

  spend(players: ReadonlyMap<string, PlayerState>, target: PlayerState | undefined, mode: Mode, now: number): Cue | undefined {
    if (!livingHuman(target) || target.id !== this.targetId || this.paused || this.charge < STALK_CAST_SECONDS * 1000
      || now - this.seenAt > LOCK_GRACE_MS || now < this.readyAt) return;
    const reveal = this.charge >= STALK_REVEAL_SECONDS * 1000;
    this.interrupt();
    this.readyAt = now + STALK_COOLDOWN_MS;
    if (reveal) return { type: 'dread', kind: 'reveal' };
    // Never bait a soldier into firing at a teammate.
    const friends = [...players.values()].filter(p => mode !== 'purge' && p.id !== target.id && livingHuman(p));
    if (friends.length) return { type: 'dread', kind: 'double', sourceId: friends[Math.floor(Math.random() * friends.length)].id };
    return { type: 'dread', kind: target.flashlightOn ? 'ceiling' : 'darkness' };
  }

  aim(map: GrayboxMap, entity: PlayerState, pitch: number, players: ReadonlyMap<string, PlayerState>, now: number) {
    if (now < this.readyAt) return;
    return watched(map, entity, pitch, players.values(), this.targetId);
  }
}
