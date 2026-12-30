/**
 * Display-only smoothing of authoritative 20 Hz snapshots.
 *
 * Nothing here feeds back into the server: remote players and props are drawn
 * slightly in the past between two received snapshots, and the local camera is
 * predicted from the current input intent and continuously pulled back toward
 * the latest authoritative position.
 */
import type { PlayerState, PropState, RoomSnapshot, Role, Vec3 } from '../../shared/protocol';
import { calculateMovementDelta, type MovementIntent } from '../../shared/gameRules';

/** Tuning for remote interpolation. All times are milliseconds of server time. */
export const INTERPOLATION_TUNING = {
  /** Remotes render this far behind the estimated server clock (two snapshot intervals). */
  remoteDelayMs: 100,
  /** Past the newest snapshot, keep moving along the last velocity for at most this long. */
  maxExtrapolationMs: 100,
  /** A jump larger than `snapBaseDistance + snapSpeed * gapSeconds` is a teleport/respawn. */
  snapBaseDistance: 2.5,
  snapSpeed: 14,
  /** Snapshots older than this (relative to the newest) are discarded. */
  bufferMs: 1000,
  maxFrames: 40,
};

/** Tuning for local camera prediction/reconciliation. */
export const PREDICTION_TUNING = {
  /** Time constant for blending measured divergence into the display. */
  correctionTauSeconds: 0.12,
  /** Slower settle at rest so the final few centimetres never read as a pull-back. */
  idleCorrectionTauSeconds: 0.3,
  /** Disagreement tolerated while moving (metres). */
  movingDeadzone: 0.06,
  /** Length of the displayed-path history used for time-aligned comparison. */
  historySeconds: 0.6,
  /** Input→snapshot latency estimate: start value, clamp, and learning rate. */
  initialLatencySeconds: 0.08,
  minLatencySeconds: 0.02,
  maxLatencySeconds: 0.3,
  latencyBlend: 0.25,
  /** The display may run at most this far from the last authoritative position. */
  maxLeadDistance: 1.6,
  /** Beyond this distance (respawn, teleport, correction) the camera snaps. */
  snapDistance: 3,
  /** Vertical smoothing time constant. */
  verticalTauSeconds: 0.04,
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
  }

  clear(): void { this.frames = []; }

  /** Sample the buffer at a server-clock time (already including the render delay). */
  sample(renderTime: number): InterpolatedState {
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

/** Horizontal collision step; default is unobstructed. */
export type CollideFn = (from: Vec3, dx: number, dz: number) => { x: number; z: number };
const freeMove: CollideFn = (from, dx, dz) => ({ x: from.x + dx, z: from.z + dz });

export interface PredictionStepInput {
  intent?: MovementIntent;
  role: Role;
  /** False while dead, in the lobby, or otherwise ignored by the server. */
  canMove: boolean;
}

interface HistoryPoint { t: number; x: number; z: number }

/**
 * Local first-person smoothing with time-aligned reconciliation.
 *
 * The display position integrates the current input intent every frame
 * (instant response, same speeds and per-axis collision as the server). A
 * short history of displayed positions is kept; each authoritative snapshot is
 * compared with where the display was one estimated input→snapshot latency ago
 * (latency is learned by matching the snapshot against the recent path), and
 * only that divergence is blended in. Ordinary network lag therefore causes no
 * rubber-banding; real disagreements (blocked moves, server clamps, dropped
 * inputs) are corrected smoothly, and large ones snap. Vertical motion follows
 * the server ballistically. Display-only: nothing is sent to the server.
 */
export class LocalMotionPredictor {
  private display?: Vec3;
  private auth?: Vec3;
  private authAt = 0;
  private authVy = 0;
  private history: HistoryPoint[] = [];
  private correction = { x: 0, z: 0 };
  private latencySeconds: number;
  private movingSince?: number;
  private velocityValue: Vec3 = { x: 0, y: 0, z: 0 };
  /** Floor height under a point: jump arcs are predicted above it. */
  private ground: (x: number, z: number) => number = () => 0;
  constructor(private readonly tuning = PREDICTION_TUNING, private collide: CollideFn = freeMove) {
    this.latencySeconds = tuning.initialLatencySeconds;
  }

  setCollision(collide?: CollideFn, ground?: (x: number, z: number) => number): void { this.collide = collide ?? freeMove; this.ground = ground ?? (() => 0); }
  get position(): Vec3 | undefined { return this.display ? { ...this.display } : undefined; }
  get authoritative(): Vec3 | undefined { return this.auth ? { ...this.auth } : undefined; }
  /** Learned input→snapshot latency in seconds. */
  get latency(): number { return this.latencySeconds; }
  /** Smoothed display velocity (m/s). */
  get velocity(): Vec3 { return { ...this.velocityValue }; }

  /** Feed the local player's authoritative position from a snapshot. */
  reconcile(position: Vec3, localNow: number, forceSnap = false): void {
    if (!finiteVec(position)) return;
    const previous = this.auth;
    const previousAt = this.authAt;
    if (previous && localNow > previousAt && position.y - this.ground(position.x, position.z) > 0.02) {
      const dt = Math.min(0.2, (localNow - previousAt) / 1000);
      this.authVy = (position.y - this.ground(position.x, position.z) - previous.y + this.ground(previous.x, previous.z)) / dt - 0.5 * this.tuning.gravity * dt;
    } else this.authVy = 0;
    this.auth = { ...position };
    this.authAt = localNow;
    const display = this.display;
    if (!display || forceSnap || Math.hypot(display.x - position.x, display.z - position.z) > this.tuning.snapDistance) {
      this.snapTo(position, localNow);
      return;
    }
    const match = this.closestOnHistory(position);
    let lag = this.latencySeconds;
    if (match) {
      // While moving, the closest point on our own recent path is where the
      // server "is" in our timeline: only cross-track divergence is corrected.
      const measured = Math.max(this.tuning.minLatencySeconds, Math.min(this.tuning.maxLatencySeconds, (localNow - match.t) / 1000));
      this.latencySeconds += (measured - this.latencySeconds) * this.tuning.latencyBlend;
      lag = (localNow - match.t) / 1000;
    } else if (this.movingSince !== undefined) {
      // Just started moving and the server has not caught up yet: give it up to
      // maxLatency before treating the stationary server as a disagreement.
      lag = Math.max(lag, Math.min(this.tuning.maxLatencySeconds, (localNow - this.movingSince) / 1000));
    }
    const reference = this.historyAt(localNow - lag * 1000) ?? display;
    this.correction = { x: position.x - reference.x, z: position.z - reference.z };
  }

  step(localNow: number, dtSeconds: number, input: PredictionStepInput): Vec3 | undefined {
    const auth = this.auth;
    if (!auth) return undefined;
    if (!this.display) this.snapTo(auth, localNow);
    const display = this.display!;
    const dt = Math.max(0, Math.min(0.1, Number.isFinite(dtSeconds) ? dtSeconds : 0));
    const before = { ...display };

    if (input.canMove && input.intent && dt > 0) {
      const delta = calculateMovementDelta(input.intent, input.role, 1000, 1000 + dt * 1000);
      const next = this.collide(display, delta.dx, delta.dz);
      display.x = next.x; display.z = next.z;
    }

    // Blend in the measured divergence; shift the history with it so later
    // snapshots are compared against the corrected path.
    // While moving, tolerate a few centimetres of disagreement (latency-estimate
    // noise) so stopping never pulls the camera backwards; settle fully at rest.
    const moving = input.canMove && !!input.intent && Math.hypot(input.intent.forward, input.intent.strafe) > 0.01;
    if (moving) this.movingSince ??= localNow; else this.movingSince = undefined;
    const magnitude = Math.hypot(this.correction.x, this.correction.z);
    const tau = moving ? this.tuning.correctionTauSeconds : this.tuning.idleCorrectionTauSeconds;
    const deadzone = moving ? this.tuning.movingDeadzone : 0;
    const k = dt > 0 && magnitude > deadzone ? (1 - Math.exp(-dt / tau)) * (magnitude - deadzone) / magnitude : 0;
    const ax = this.correction.x * k, az = this.correction.z * k;
    if (ax !== 0 || az !== 0) {
      display.x += ax; display.z += az;
      this.correction.x -= ax; this.correction.z -= az;
      for (const point of this.history) { point.x += ax; point.z += az; }
    }

    // Never drift unboundedly from the server (e.g. snapshots stopped arriving).
    const ex = display.x - auth.x, ez = display.z - auth.z;
    const error = Math.hypot(ex, ez);
    if (error > this.tuning.snapDistance) this.snapTo(auth, localNow);
    else if (error > this.tuning.maxLeadDistance) {
      const scale = this.tuning.maxLeadDistance / error;
      display.x = auth.x + ex * scale; display.z = auth.z + ez * scale;
    }

    this.history.push({ t: localNow, x: display.x, z: display.z });
    const horizon = localNow - this.tuning.historySeconds * 1000;
    while (this.history.length > 2 && this.history[1].t < horizon) this.history.shift();

    const ySince = Math.max(0, Math.min(0.1, (localNow - this.authAt) / 1000));
    const air = Math.max(0, auth.y - this.ground(auth.x, auth.z)), underfoot = this.ground(display.x, display.z);
    const targetY = air > 0.02 || this.authVy > 0
      ? underfoot + Math.max(0, air + this.authVy * ySince - 0.5 * this.tuning.gravity * ySince * ySince)
      : underfoot;
    const ky = dt > 0 ? 1 - Math.exp(-dt / this.tuning.verticalTauSeconds) : 0;
    display.y += (targetY - display.y) * ky;
    if (Math.abs(display.y - targetY) > this.tuning.snapDistance) display.y = targetY;

    if (dt > 0) {
      const blend = 1 - Math.exp(-dt / 0.06);
      this.velocityValue = {
        x: lerp(this.velocityValue.x, (display.x - before.x) / dt, blend),
        y: lerp(this.velocityValue.y, (display.y - before.y) / dt, blend),
        z: lerp(this.velocityValue.z, (display.z - before.z) / dt, blend),
      };
    }
    return { ...display };
  }

  reset(): void {
    this.display = undefined; this.auth = undefined; this.authAt = 0; this.authVy = 0;
    this.history = []; this.correction = { x: 0, z: 0 }; this.movingSince = undefined;
    this.latencySeconds = this.tuning.initialLatencySeconds;
    this.velocityValue = { x: 0, y: 0, z: 0 };
  }

  private snapTo(position: Vec3, localNow: number): void {
    this.display = { ...position };
    this.history = [{ t: localNow, x: position.x, z: position.z }];
    this.correction = { x: 0, z: 0 };
    this.velocityValue = { x: 0, y: 0, z: 0 };
  }

  private historyAt(time: number): { x: number; z: number } | undefined {
    const h = this.history;
    if (h.length === 0) return undefined;
    if (time <= h[0].t) return h[0];
    for (let i = h.length - 1; i > 0; i--) {
      const a = h[i - 1], b = h[i];
      if (time >= a.t) {
        const t = b.t > a.t ? Math.min(1, (time - a.t) / (b.t - a.t)) : 1;
        return { x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t) };
      }
    }
    return h[h.length - 1];
  }

  /** Time of the closest point on the recent path, only when the match is unambiguous. */
  private closestOnHistory(p: Vec3): { t: number } | undefined {
    const h = this.history;
    if (h.length < 3) return undefined;
    let pathLength = 0;
    let best = Infinity, bestT = 0, bestIndex = -1, bestFraction = 0;
    for (let i = 1; i < h.length; i++) {
      const a = h[i - 1], b = h[i];
      const sx = b.x - a.x, sz = b.z - a.z;
      const lengthSq = sx * sx + sz * sz;
      pathLength += Math.sqrt(lengthSq);
      const f = lengthSq > 1e-9 ? Math.max(0, Math.min(1, ((p.x - a.x) * sx + (p.z - a.z) * sz) / lengthSq)) : 0;
      const d = Math.hypot(a.x + sx * f - p.x, a.z + sz * f - p.z);
      if (d < best) { best = d; bestT = a.t + (b.t - a.t) * f; bestIndex = i; bestFraction = f; }
    }
    const atOldest = bestIndex === 1 && bestFraction === 0;
    const atNewest = bestIndex === h.length - 1 && bestFraction === 1;
    // Only learn from moving paths: on a stationary tail every time matches.
    const newest = h[h.length - 1];
    const recent = this.historyAt(newest.t - 100);
    const recentlyMoving = !!recent && Math.hypot(newest.x - recent.x, newest.z - recent.z) > 0.08;
    const segmentMoving = Math.hypot(h[bestIndex].x - h[bestIndex - 1].x, h[bestIndex].z - h[bestIndex - 1].z) > 1e-4;
    if (pathLength < 0.25 || atOldest || atNewest || best > 0.5 || !recentlyMoving || !segmentMoving) return undefined;
    return { t: bestT };
  }
}
