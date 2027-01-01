/**
 * Display-only smoothing of authoritative 20 Hz snapshots.
 *
 * Nothing here feeds back into the server: remote players and props are drawn
 * slightly in the past between two received snapshots, and the local camera is
 * predicted by replaying the movement commands the server has not confirmed yet.
 */
import type { PlayerState, PropState, RoomSnapshot, Role, Vec3 } from '../../shared/protocol';
import { baseSpeed, wishVector, type MovementIntent } from '../../shared/gameRules';
import { STEP_UP } from '../../shared/maps/mapRules';
import { springStep } from '../visual/wave3Math';
import { allowedIntent, MAX_COMMAND_MS, MOVE_BANK_MS, speedFactor, type SpeedState } from '../../shared/movement';

/** Tuning for remote interpolation. All times are milliseconds of server time. */
export const INTERPOLATION_TUNING = {
  /** Remotes are drawn this far behind the server clock: more when snapshots arrive unevenly. */
  minDelayMs: 70,
  maxDelayMs: 300,
  /** Play-back may run this much fast or slow to change its delay unseen. */
  slew: 0.08,
  /** Past the newest snapshot, keep moving along the last velocity for at most this long. */
  maxExtrapolationMs: 100,
  /** Fade of a wrong guess past the newest snapshot. */
  errorTauMs: 90,
  /** A jump larger than `snapBaseDistance + snapSpeed * gapSeconds` is a teleport/respawn. */
  snapBaseDistance: 2.5,
  snapSpeed: 14,
  /** Snapshots older than this (relative to the newest) are discarded. */
  bufferMs: 1000,
  maxFrames: 40,
};

/** Tuning for local camera prediction/reconciliation. */
export const PREDICTION_TUNING = {
  /** Length of one movement command. */
  commandMs: 50,
  /** Feet reach full speed, and stop, over this long. Part of the commands, so the server moves the same way. */
  startSeconds: 0.09,
  stopSeconds: 0.07,
  /** How quickly whatever the server disagreed about fades (1/s). */
  correctionRate: 14,
  /** How quickly the eyes follow the feet up and down stairs and kerbs (1/s): higher is stiffer. */
  stepRate: 28,
  /** With this much movement unconfirmed the connection has stalled: stand still. */
  maxPendingMs: 1200,
  /** Differences beyond this teleport the display. */
  snapDistance: 3.5,
  /** The server may be this far from every recent height of ours before we take its height. */
  heightTolerance: 0.3,
  heightMemoryMs: 900,
  gravity: 18,
};

export function lerp(a: number, b: number, t: number): number { return a + (b - a) * t; }

/** Shortest-path angle interpolation in radians. */
export function lerpAngle(a: number, b: number, t: number): number {
  let delta = (b - a) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return a + delta * t;
}

function lerpVec(a: Vec3, b: Vec3, t: number): Vec3 {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
}

function clonePlayer(p: PlayerState, position: Vec3 = p.position): PlayerState { return { ...p, position: { ...position } }; }
function cloneProp(p: PropState, position: Vec3 = p.position): PropState { return { ...p, position: { ...position }, velocity: { ...p.velocity } }; }

function distance(a: Vec3, b: Vec3): number { return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z); }
function finiteVec(v: Vec3 | undefined): v is Vec3 { return !!v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z); }

/**
 * Estimates `serverTime - Date.now()` from snapshot arrivals. Fast packets
 * (larger samples) pull the estimate up quickly; delayed packets lower it only
 * slowly, which keeps network jitter out of the render clock.
 */
export class ServerClock {
  private offset?: number;
  observe(serverTime: number, localNow: number): void {
    if (!Number.isFinite(serverTime) || !Number.isFinite(localNow)) return;
    const sample = serverTime - localNow;
    if (this.offset === undefined || Math.abs(sample - this.offset) > 750) this.offset = sample;
    else if (sample > this.offset) this.offset += (sample - this.offset) * 0.35;
    else this.offset += (sample - this.offset) * 0.04;
  }
  get ready(): boolean { return this.offset !== undefined; }
  get offsetMs(): number { return this.offset ?? 0; }
  serverNow(localNow: number): number { return localNow + (this.offset ?? 0); }
  reset(): void { this.offset = undefined; }
}

/**
 * The moment remotes are drawn at. Runs with the frames, not the wall clock, and changes its distance
 * to the server clock by playing a little fast or slow, so late snapshots neither stop nor jolt anyone.
 */
export class RenderClock {
  private time?: number;
  private late = 0;
  constructor(private readonly tuning = INTERPOLATION_TUNING, private readonly fixedDelay?: number) {}
  /** `lateMs`: how much later than the quickest ones this snapshot arrived. */
  observe(lateMs: number): void {
    if (!Number.isFinite(lateMs)) return;
    this.late = Math.max(lateMs, this.late * 0.992, 0);
  }
  get delayMs(): number {
    return this.fixedDelay ?? Math.max(this.tuning.minDelayMs, Math.min(this.tuning.maxDelayMs, 60 + this.late));
  }
  advance(serverNow: number, dtMs: number): number {
    const target = serverNow - this.delayMs, next = (this.time ?? target) + dtMs, error = target - next;
    const most = this.tuning.slew * dtMs;
    this.time = Math.abs(error) > 400 ? target : next + Math.max(-most, Math.min(most, error * 0.1));
    return this.time;
  }
  get now(): number | undefined { return this.time; }
  reset(): void { this.time = undefined; this.late = 0; }
}

/** One player's own timeline: where they were, by the time their commands had covered. */
interface Track {
  points: Array<{ t: number; position: Vec3; rotation: number }>;
  /** How far this player's commands trail the server clock at worst, and the part of it in use. */
  lag: number;
  shift: number;
}

interface BufferedFrame {
  time: number;
  players: Map<string, PlayerState>;
  props: Map<string, PropState>;
}

export interface InterpolatedState {
  players: PlayerState[];
  props: PropState[];
  /** Server time actually sampled (after clamping to the buffer). */
  sampledTime: number;
}

/** Ordered snapshot buffer with interpolation, bounded extrapolation and teleport snapping. */
export class SnapshotInterpolator {
  private frames: BufferedFrame[] = [];
  private tracks = new Map<string, Track>();
  private lastSample?: number;
  /** Set while drawing past the newest snapshot; new data then rarely agrees with the guess. */
  private guessing = false;
  private fresh = false;
  private shown = new Map<string, Vec3>();
  private errors = new Map<string, Vec3>();
  /** Floor height: walkers follow it, only jumpers and fallers move by the server's height. */
  ground: (x: number, z: number) => number = () => 0;
  constructor(private readonly tuning = INTERPOLATION_TUNING) {}

  get size(): number { return this.frames.length; }
  get newestTime(): number | undefined { return this.frames.at(-1)?.time; }

  push(snapshot: Pick<RoomSnapshot, 'serverTime' | 'players' | 'props'>): void {
    const time = snapshot.serverTime;
    if (!Number.isFinite(time)) return;
    const frame: BufferedFrame = {
      time,
      players: new Map(snapshot.players.map(p => [p.id, p])),
      props: new Map(snapshot.props.map(p => [p.id, p])),
    };
    // Insert in order; a duplicate timestamp replaces the earlier copy.
    let index = this.frames.length;
    while (index > 0 && this.frames[index - 1].time > time) index--;
    if (index > 0 && this.frames[index - 1].time === time) this.frames[index - 1] = frame;
    else this.frames.splice(index, 0, frame);
    const newest = this.frames[this.frames.length - 1].time;
    while (this.frames.length > 2 && (this.frames[0].time < newest - this.tuning.bufferMs || this.frames.length > this.tuning.maxFrames)) this.frames.shift();
    this.fresh = true;
    if (time === newest) this.track(snapshot.players, time);
  }

  clear(): void { this.frames = []; this.tracks.clear(); this.lastSample = undefined; this.guessing = false; this.shown.clear(); this.errors.clear(); }

  private track(players: readonly PlayerState[], time: number): void {
    for (const id of this.tracks.keys()) if (!players.some(p => p.id === id)) this.tracks.delete(id);
    for (const p of players) {
      if (typeof p.movedAt !== 'number' || !finiteVec(p.position)) { this.tracks.delete(p.id); continue; }
      let track = this.tracks.get(p.id);
      const lag = Math.max(0, Math.min(MOVE_BANK_MS, time - p.movedAt));
      if (!track) this.tracks.set(p.id, track = { points: [], lag, shift: lag });
      track.lag = Math.max(lag, track.lag * 0.995);
      const at = Math.max(p.movedAt, time - MOVE_BANK_MS), last = track.points.at(-1);
      const point = { t: at, position: { ...p.position }, rotation: p.rotation };
      if (last && at <= last.t) { point.t = last.t; track.points[track.points.length - 1] = point; }
      else track.points.push(point);
      while (track.points.length > 2 && track.points[1].t < time - this.tuning.bufferMs) track.points.shift();
    }
  }

  /** On the floor in both snapshots around this moment. Jumps and falls run on the server's clock, not the player's. */
  private walking(id: string, renderTime: number): boolean {
    let i = this.frames.length - 1;
    while (i > 1 && this.frames[i - 1].time > renderTime) i--;
    return [this.frames[i - 1], this.frames[i]].every(frame => this.onFloor(frame?.players.get(id)?.position));
  }
  private onFloor(p: Vec3 | undefined): boolean { return !!p && p.y - this.ground(p.x, p.z) < 0.02; }

  /** Replaces walking position and heading by the player's own, evenly timed ones. */
  private retime(state: InterpolatedState, renderTime: number, passed: number): InterpolatedState {
    for (const p of state.players) {
      const track = this.tracks.get(p.id);
      if (!track || track.points.length < 2) continue;
      const most = this.tuning.slew * passed;
      track.shift += Math.max(-most, Math.min(most, track.lag - track.shift));
      const at = renderTime - track.shift, points = track.points;
      let i = points.length - 2;
      while (i > 0 && points[i].t > at) i--;
      const a = points[i], b = points[i + 1], span = b.t - a.t;
      if (at < a.t || span <= 0) continue;
      if (distance(a.position, b.position) > this.snapLimit(span)) { p.position = { ...(at < b.t ? a : b).position }; continue; }
      if (at > b.t) this.guessing = true;
      const k = Math.min((at - a.t) / span, 1 + this.tuning.maxExtrapolationMs / span);
      const y = this.onFloor(a.position) && this.onFloor(b.position) && this.walking(p.id, renderTime) ? lerp(a.position.y, b.position.y, Math.min(1, k)) : p.position.y;
      p.position = { x: lerp(a.position.x, b.position.x, k), y, z: lerp(a.position.z, b.position.z, k) };
      p.rotation = lerpAngle(a.rotation, b.rotation, Math.min(1, k));
    }
    return state;
  }

  /** Sample the buffer at a server-clock time (already including the render delay). */
  sample(renderTime: number): InterpolatedState {
    const last = this.lastSample, passed = Math.max(0, Math.min(200, renderTime - (last ?? renderTime)));
    if (this.fresh && this.guessing && last !== undefined) {
      // We guessed ahead and now know better: start from where they were shown and fade the difference.
      const known = this.retime(this.sampleFrames(last), last, 0);
      for (const item of [...known.players, ...known.props]) {
        const was = this.shown.get(item.id);
        if (was && distance(was, item.position) < 1.5) this.errors.set(item.id, { x: was.x - item.position.x, y: was.y - item.position.y, z: was.z - item.position.z });
      }
    }
    this.fresh = false; this.lastSample = renderTime;
    this.guessing = this.frames.length > 1 && renderTime > this.frames[this.frames.length - 1].time;
    const state = this.retime(this.sampleFrames(renderTime), renderTime, passed);
    const fade = Math.exp(-passed / this.tuning.errorTauMs);
    this.shown.clear();
    for (const item of [...state.players, ...state.props]) {
      const error = this.errors.get(item.id);
      if (error) {
        error.x *= fade; error.y *= fade; error.z *= fade;
        if (Math.hypot(error.x, error.y, error.z) < 0.002) this.errors.delete(item.id);
        else item.position = { x: item.position.x + error.x, y: item.position.y + error.y, z: item.position.z + error.z };
      }
      this.shown.set(item.id, item.position);
    }
    return state;
  }

  private sampleFrames(renderTime: number): InterpolatedState {
    const frames = this.frames;
    if (frames.length === 0) return { players: [], props: [], sampledTime: renderTime };
    if (frames.length === 1 || renderTime <= frames[0].time) {
      const only = renderTime <= frames[0].time ? frames[0] : frames[frames.length - 1];
      return { players: [...only.players.values()].map(p => clonePlayer(p)), props: [...only.props.values()].map(p => cloneProp(p)), sampledTime: only.time };
    }
    const last = frames[frames.length - 1];
    if (renderTime >= last.time) {
      const prev = frames[frames.length - 2];
      const ahead = Math.min(renderTime - last.time, this.tuning.maxExtrapolationMs);
      return this.extrapolate(prev, last, ahead);
    }
    let i = frames.length - 2;
    while (i > 0 && frames[i].time > renderTime) i--;
    const a = frames[i];
    const b = frames[i + 1];
    const t = (renderTime - a.time) / Math.max(1, b.time - a.time);
    return this.blend(a, b, Math.max(0, Math.min(1, t)), renderTime);
  }

  private snapLimit(gapMs: number): number {
    return this.tuning.snapBaseDistance + this.tuning.snapSpeed * Math.max(0, gapMs) / 1000;
  }

  private blend(a: BufferedFrame, b: BufferedFrame, t: number, time: number): InterpolatedState {
    const limit = this.snapLimit(b.time - a.time);
    const players: PlayerState[] = [];
    for (const next of b.players.values()) {
      const prev = a.players.get(next.id);
      if (!prev || !finiteVec(prev.position) || !finiteVec(next.position) || distance(prev.position, next.position) > limit || prev.alive !== next.alive) {
        players.push(clonePlayer(prev && t < 0.5 && prev.alive === next.alive ? prev : next));
        continue;
      }
      players.push({ ...clonePlayer(next, lerpVec(prev.position, next.position, t)), rotation: lerpAngle(prev.rotation, next.rotation, t), crouching: t < 0.5 ? prev.crouching : next.crouching });
    }
    const props: PropState[] = [];
    for (const next of b.props.values()) {
      const prev = a.props.get(next.id);
      if (!prev || !finiteVec(prev.position) || !finiteVec(next.position) || distance(prev.position, next.position) > limit) {
        props.push(cloneProp(prev && t < 0.5 ? prev : next));
        continue;
      }
      props.push({ ...cloneProp(next, lerpVec(prev.position, next.position, t)), rotation: lerpAngle(prev.rotation, next.rotation, t) });
    }
    return { players, props, sampledTime: time };
  }

  private extrapolate(prev: BufferedFrame, last: BufferedFrame, aheadMs: number): InterpolatedState {
    const gap = Math.max(1, last.time - prev.time);
    const limit = this.snapLimit(gap);
    const k = aheadMs / gap;
    const project = (a: Vec3 | undefined, b: Vec3): Vec3 => {
      if (!finiteVec(a) || !finiteVec(b) || distance(a, b) > limit) return { ...b };
      return { x: b.x + (b.x - a.x) * k, y: Math.max(0, b.y + (b.y - a.y) * k), z: b.z + (b.z - a.z) * k };
    };
    const players = [...last.players.values()].map(p => {
      const before = prev.players.get(p.id);
      return clonePlayer(p, before && before.alive === p.alive && p.alive ? project(before.position, p.position) : p.position);
    });
    const props = [...last.props.values()].map(p => cloneProp(p, project(prev.props.get(p.id)?.position, p.position)));
    return { players, props, sampledTime: last.time + aheadMs };
  }
}

/** Where a point ends up after a horizontal step; default is unobstructed. */
export type CollideFn = (from: Vec3, dx: number, dz: number) => { x: number; z: number };
const freeMove: CollideFn = (from, dx, dz) => ({ x: from.x + dx, z: from.z + dz });

export interface PredictionStepInput {
  intent?: MovementIntent;
  role: Role;
  /** False while dead, in the lobby, or otherwise ignored by the server: nothing is sent either. */
  canMove: boolean;
  /** The server hears the commands but does not move us (clinging, mid-pounce, knocked down). */
  frozen?: boolean;
}

/** What the server will apply to a command it receives at `at` (server time). */
export interface MotionRules {
  speed: SpeedState;
  frozenUntil?: number;
}

/** One stretch of movement, sent to the server and kept until a snapshot confirms it. */
export interface MoveCommand {
  seq: number;
  dt: number;
  forward: number;
  strafe: number;
  sprint: boolean;
  crouch: boolean;
  jump: boolean;
  yaw: number;
  /** The Unseen leaps where it looks; humans leave it out. */
  pitch?: number;
}
/** Running number of the commands, shared by whoever predicts: the server must never see it go back. */
export interface CommandCounter { seq: number }
interface PendingCommand extends MoveCommand {
  sentAt: number;
  /** Height at the start: decides which ledges it can cross. */
  y: number;
}

/**
 * Local first-person prediction by command replay.
 *
 * Every frame adds to an open command; it is closed and handed to `onCommand` every 50 ms, or at once
 * when a key changes. A snapshot names the last command it includes, so the true position is the
 * server's plus the commands still under way, walked with the server's own rules. Any network delay
 * therefore causes no pull-back. What does differ (a shove, a slow-down we heard of late) is
 * faded out of the view; large differences snap. Jumps and falls run locally.
 */
export class LocalMotionPredictor {
  /** Called with each finished command, in order. */
  onCommand?: (command: MoveCommand) => void;
  private feet?: Vec3;
  /** Position at the start of the open command. */
  private base: Vec3 = { x: 0, y: 0, z: 0 };
  private auth?: Vec3;
  private authAt = 0;
  private open = { x: 0, z: 0, ms: 0, sprint: false, crouch: false, jump: false, yaw: 0 };
  private pending: PendingCommand[] = [];
  /** Eased input direction, world space, 0..1. */
  private wish = { x: 0, z: 0 };
  private lastKeys = '';
  private jumpHeld = false;
  private velocityY = 0;
  private grounded = true;
  /** Shown minus predicted, fading to nothing. */
  private offset: Vec3 = { x: 0, y: 0, z: 0 };
  private offsetVelocity: Vec3 = { x: 0, y: 0, z: 0 };
  private openSpeed = 0;
  private heights: Array<{ t: number; y: number }> = [];
  private roundTrip = 0.1;
  private rules: MotionRules = { speed: { role: 'human' } };
  /** Server time minus local time, once known. */
  private clockOffset = 0;
  private velocityValue: Vec3 = { x: 0, y: 0, z: 0 };
  private ground: (x: number, z: number) => number = () => 0;
  constructor(private readonly tuning = PREDICTION_TUNING, private collide: CollideFn = freeMove, private readonly counter: CommandCounter = { seq: 0 }) {}

  setCollision(collide?: CollideFn, ground?: (x: number, z: number) => number): void { this.collide = collide ?? freeMove; this.ground = ground ?? (() => 0); }
  /** Position to show. */
  get position(): Vec3 | undefined { return this.feet && { x: this.feet.x + this.offset.x, y: this.feet.y + this.offset.y, z: this.feet.z + this.offset.z }; }
  get authoritative(): Vec3 | undefined { return this.auth ? { ...this.auth } : undefined; }
  /** Command→snapshot time in seconds. */
  get latency(): number { return this.roundTrip; }
  /** Smoothed walking velocity (m/s), without corrections. */
  get velocity(): Vec3 { return { ...this.velocityValue }; }
  /** Metres between the feet and the floor (0 on stairs and kerbs). */
  get airHeight(): number { return this.feet && !this.grounded ? Math.max(0, this.feet.y - this.ground(this.feet.x, this.feet.z)) : 0; }

  /** Speed effects and holds from the newest snapshot. `clockOffset` = server time - local time. */
  setRules(rules: MotionRules, clockOffset = this.clockOffset): void { this.rules = rules; this.clockOffset = clockOffset; }

  /** Something else owns the motion (cling, pounce): carry on from there. */
  place(position: Vec3): void {
    if (!this.feet) return;
    this.feet = { ...position }; this.base = { ...position };
    this.offset = { x: 0, y: 0, z: 0 }; this.offsetVelocity = { x: 0, y: 0, z: 0 };
    this.velocityY = 0; this.grounded = position.y - this.ground(position.x, position.z) <= 0.02;
    this.open.x = this.open.z = 0;
  }

  /** Feed the local player's authoritative position from a snapshot. `ack` = last command it includes. */
  reconcile(position: Vec3, localNow: number, forceSnap = false, ack = this.counter.seq): void {
    if (!finiteVec(position)) return;
    const previous = this.auth, previousAt = this.authAt;
    this.auth = { ...position }; this.authAt = localNow;
    const acked = this.pending.find(c => c.seq === ack);
    if (acked) {
      const sample = Math.max(0, Math.min(1, (localNow - acked.sentAt) / 1000));
      this.roundTrip += (sample - this.roundTrip) * 0.2;
    }
    this.pending = this.pending.filter(c => c.seq > ack);
    const shown = this.position;
    // Replay what the server has not seen yet.
    let at = { x: position.x, z: position.z };
    for (const c of this.pending) {
      const wish = wishVector(c), length = this.speedAt(c, c.sentAt) * c.dt / 1000;
      at = this.collide({ x: at.x, y: c.y, z: at.z }, wish.x * length, wish.z * length);
    }
    const height = this.feet?.y ?? position.y;
    this.base = { x: at.x, y: height, z: at.z };
    const length = this.speedAt(this.open, localNow) / 1000;
    const now = this.collide(this.base, this.open.x * length, this.open.z * length);
    if (!shown || forceSnap || Math.hypot(shown.x - now.x, shown.z - now.z) > this.tuning.snapDistance) {
      this.feet = { x: now.x, y: position.y, z: now.z };
      this.base.y = position.y;
      this.offset = { x: 0, y: 0, z: 0 }; this.offsetVelocity = { x: 0, y: 0, z: 0 };
      this.velocityY = 0; this.grounded = position.y - this.ground(position.x, position.z) <= 0.02;
      this.heights = [{ t: localNow, y: position.y }];
      return;
    }
    const y = height;
    this.feet = { x: now.x, y, z: now.z };
    this.offset = { x: shown.x - now.x, y: shown.y - y, z: shown.z - now.z };
    // In the air (or not) for a reason we do not know: take the server's height and speed.
    if (this.heights.length && !this.heights.some(h => Math.abs(h.y - position.y) < this.tuning.heightTolerance)) {
      const dt = Math.min(0.2, (localNow - previousAt) / 1000);
      this.velocityY = previous && dt > 0 ? Math.max(-12, Math.min(10, (position.y - previous.y) / dt - this.tuning.gravity * dt / 2)) : 0;
      this.feet.y = position.y; this.grounded = false;
      this.offset.y = shown.y - position.y;
      this.heights = [{ t: localNow, y: position.y }];
    }
  }

  step(localNow: number, dtSeconds: number, input: PredictionStepInput): Vec3 | undefined {
    const auth = this.auth;
    if (!auth) return undefined;
    this.feet ??= { ...auth };
    const dt = Math.max(0, Math.min(MAX_COMMAND_MS / 1000, Number.isFinite(dtSeconds) ? dtSeconds : 0));
    const before = { ...this.feet };
    const sending = input.canMove && !!input.intent;
    // Like the server: a new jump needs a command without one before it.
    const jump = sending && !input.frozen && !!input.intent!.jump && !this.jumpHeld;
    if (!sending) { this.pending = []; this.open.x = this.open.z = this.open.ms = 0; this.wish.x = this.wish.z = 0; this.lastKeys = ''; this.base = { ...before }; }
    else if (dt > 0) {
      const intent = allowedIntent(this.rules.speed, input.intent!);
      this.advance(localNow, dt, intent, !!input.frozen);
    }
    const position = this.feet;
    this.stepHeight(position, dt, jump, input.role);
    this.heights.push({ t: localNow, y: position.y });
    while (this.heights.length > 1 && this.heights[0].t < localNow - this.tuning.heightMemoryMs) this.heights.shift();

    for (const axis of ['x', 'y', 'z'] as const)
      [this.offset[axis], this.offsetVelocity[axis]] = springStep(this.offset[axis], this.offsetVelocity[axis], axis === 'y' ? this.tuning.stepRate : this.tuning.correctionRate, dt);
    if (dt > 0) {
      const blend = 1 - Math.exp(-dt / 0.06);
      this.velocityValue = {
        x: lerp(this.velocityValue.x, (position.x - before.x) / dt, blend),
        y: lerp(this.velocityValue.y, (position.y - before.y) / dt, blend),
        z: lerp(this.velocityValue.z, (position.z - before.z) / dt, blend),
      };
    }
    return this.position;
  }

  /** Forget everything but the running number: the server has already seen those. */
  reset(): void {
    this.feet = undefined; this.auth = undefined; this.authAt = 0; this.pending = []; this.heights = [];
    this.open = { x: 0, z: 0, ms: 0, sprint: false, crouch: false, jump: false, yaw: 0 };
    this.wish = { x: 0, z: 0 }; this.lastKeys = ''; this.jumpHeld = false;
    this.velocityY = 0; this.grounded = true; this.offset = { x: 0, y: 0, z: 0 }; this.offsetVelocity = { x: 0, y: 0, z: 0 };
    this.velocityValue = { x: 0, y: 0, z: 0 };
  }

  private speedAt(keys: Pick<MovementIntent, 'sprint' | 'crouch'>, sentAt: number): number {
    const at = sentAt + this.clockOffset + this.roundTrip * 1000 - 25;
    const { speed, frozenUntil = 0 } = this.rules;
    return at < frozenUntil ? 0 : baseSpeed(speed.role, keys) * speedFactor(speed, at);
  }

  private advance(localNow: number, dt: number, intent: MovementIntent, frozen: boolean): void {
    const open = this.open, { role } = this.rules.speed;
    // One command has one pace: a change of pace closes the old one first.
    if (open.ms > 0 && (open.ms + dt * 1000 > MAX_COMMAND_MS || open.sprint !== intent.sprint || open.crouch !== intent.crouch)) this.close(localNow);
    const pace = baseSpeed(role, intent), oldPace = baseSpeed(role, open);
    if (pace > oldPace) { this.wish.x *= oldPace / pace; this.wish.z *= oldPace / pace; }
    open.sprint = intent.sprint; open.crouch = intent.crouch; open.yaw = intent.yaw;
    const stalled = this.pending.reduce((sum, c) => sum + c.dt, 0) > this.tuning.maxPendingMs;
    const target = frozen || stalled ? { x: 0, z: 0 } : wishVector(intent);
    const speed = this.speedAt(open, localNow) / 1000;
    if (open.ms > 0 && speed !== this.openSpeed) {
      // Slowed or freed part-way: the whole open command goes at the new speed, the view eases over.
      const was = this.feet!, now = this.collide({ x: this.base.x, y: was.y, z: this.base.z }, open.x * speed, open.z * speed);
      this.offset.x += was.x - now.x; this.offset.z += was.z - now.z;
    }
    this.openSpeed = speed;
    const dx = target.x - this.wish.x, dz = target.z - this.wish.z, gap = Math.hypot(dx, dz);
    const reach = dt / (Math.hypot(target.x, target.z) > 0.01 ? this.tuning.startSeconds : this.tuning.stopSeconds);
    const k = gap > reach ? reach / gap : 1;
    this.wish.x += dx * k; this.wish.z += dz * k;
    open.x += this.wish.x * dt * 1000; open.z += this.wish.z * dt * 1000; open.ms += dt * 1000;
    const pressed = intent.jump && !this.jumpHeld;
    open.jump ||= intent.jump;
    const at = this.collide({ x: this.base.x, y: this.feet!.y, z: this.base.z }, open.x * speed, open.z * speed);
    this.feet = { x: at.x, y: this.feet!.y, z: at.z };
    const keys = `${intent.forward},${intent.strafe},${intent.sprint},${intent.crouch}`;
    if (open.ms >= this.tuning.commandMs - 0.5 || pressed || keys !== this.lastKeys) this.close(localNow);
    this.lastKeys = keys;
  }

  private close(localNow: number): void {
    const open = this.open;
    const dt = Math.round(Math.min(MAX_COMMAND_MS, open.ms) * 10) / 10;
    if (dt <= 0) return;
    const x = open.x / open.ms, z = open.z / open.ms, sin = Math.sin(open.yaw), cos = Math.cos(open.yaw);
    const round = (v: number) => Math.round(v * 1e4) / 1e4;
    const command: MoveCommand = { seq: ++this.counter.seq, dt, forward: round(-sin * x - cos * z), strafe: round(cos * x - sin * z),
      sprint: open.sprint, crouch: open.crouch, jump: open.jump, yaw: open.yaw };
    this.pending.push({ ...command, sentAt: localNow, y: this.feet!.y });
    this.base = { ...this.feet! };
    open.x = open.z = open.ms = 0; this.jumpHeld = open.jump; open.jump = false;
    this.onCommand?.(command);
  }

  /** Same arcs as the server's 50 ms steps, but smooth. */
  private stepHeight(position: Vec3, dt: number, jump: boolean, role: Role): void {
    const ground = this.ground(position.x, position.z), { gravity } = this.tuning;
    if (this.rules.speed.echo) { this.feet!.y = ground; this.grounded = true; this.velocityY = 0; return; }
    if (this.grounded && jump) { this.velocityY = (role === 'entity' ? 9.2 : 7.2) - gravity * 0.025; this.grounded = false; }
    else if (this.grounded && position.y - ground > STEP_UP) this.grounded = false;
    if (this.grounded) {
      // Stairs and kerbs come in hard steps and corners; the eyes glide after the feet.
      this.offset.y = Math.max(-0.6, Math.min(0.6, this.offset.y - (ground - position.y)));
      position.y = ground;
      return;
    }
    position.y += this.velocityY * dt - gravity * dt * dt / 2;
    this.velocityY -= gravity * dt;
    if (position.y >= ground + 2.8) { position.y = ground + 2.8; this.velocityY = Math.min(0, this.velocityY); }
    if (position.y <= ground) {
      if (ground - position.y > 0.1) this.offset.y = Math.max(-0.6, Math.min(0.6, this.offset.y - (ground - position.y)));
      position.y = ground; this.velocityY = 0; this.grounded = true;
    }
  }
}
