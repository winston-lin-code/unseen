/**
 * Prediction for the local Unseen: replays the movement commands the server has not confirmed through the
 * server's own step (shared/unseenMove.ts), leaps, walls and ceilings included. Same surface as
 * LocalMotionPredictor, which does the walking of humans.
 */
import type { MovementIntent } from '../../shared/gameRules';
import { MAX_COMMAND_MS, MOVE_BANK_MS, unseenRules, type SpeedState } from '../../shared/movement';
import { spaceOf, type MapSpace } from '../../shared/maps/space';
import type { GrayboxMap } from '../../shared/maps/types';
import type { Vec3 } from '../../shared/protocol';
import { copyMotion, restingMotion, stepUnseen, UNSEEN_HEIGHT, UNSEEN_RADIUS, type UnseenIntent, type UnseenMotion } from '../../shared/unseenMove';
import { springStep } from '../visual/wave3Math';
import { PREDICTION_TUNING, type CommandCounter, type MoveCommand } from './interpolation';

interface Pending extends MoveCommand { pitch: number; sentAt: number }
export type UnseenMoment = 'leap' | 'grip' | 'land';
export interface SurfaceHold { /** On the surface, level with the body. */ point: Vec3; /** Out of it. */ normal: Vec3 }
const FORESEE_STEP = 0.045;
/** Where a body at `p` touches what it holds. */
export function surfaceOf(p: Vec3, n: Vec3): SurfaceHold {
  const middle = UNSEEN_HEIGHT / 2, reach = n.y ? middle : UNSEEN_RADIUS;
  return { point: { x: p.x - n.x * reach, y: p.y + middle - n.y * reach, z: p.z - n.z * reach }, normal: { ...n } };
}
const none = (): Vec3 => ({ x: 0, y: 0, z: 0 });

export class UnseenPredictor {
  onCommand?: (command: MoveCommand) => void;
  /** What the local body just did, for sounds and camera. */
  onMoment?: (moment: UnseenMoment) => void;
  private space?: MapSpace;
  private base?: Vec3;
  private baseMotion: UnseenMotion = restingMotion();
  private feet?: Vec3;
  private motionValue: UnseenMotion = restingMotion();
  private pending: Pending[] = [];
  private open = { ms: 0, forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0, pitch: 0 };
  private wish = { forward: 0, strafe: 0 };
  private keys = '';
  private offset = none();
  private offsetVelocity = none();
  private velocityValue = none();
  /** Speed it last had off a surface: what a catch has to take up. */
  impact = 0;
  private speed: SpeedState = { role: 'entity' };
  private clockOffset = 0;
  private roundTrip = 0.1;

  constructor(private readonly counter: CommandCounter, private readonly tuning = PREDICTION_TUNING) {}

  setMap(map: GrayboxMap): void { this.space = spaceOf(map); }
  setRules(speed: SpeedState, clockOffset: number): void { this.speed = speed; this.clockOffset = clockOffset; }
  get position(): Vec3 | undefined { return this.feet && { x: this.feet.x + this.offset.x, y: this.feet.y + this.offset.y, z: this.feet.z + this.offset.z }; }
  get motion(): UnseenMotion { return this.motionValue; }
  /** The body itself, without the smoothing of `position`: what it holds is measured from here. */
  get body(): Vec3 | undefined { return this.feet; }
  get velocity(): Vec3 { return { ...this.velocityValue }; }
  get ready(): boolean { return !!this.feet; }

  reset(): void {
    this.base = this.feet = undefined; this.pending = []; this.open.ms = 0; this.open.jump = false; this.keys = '';
    this.wish = { forward: 0, strafe: 0 }; this.offset = none(); this.offsetVelocity = none(); this.velocityValue = none();
  }

  reconcile(position: Vec3, motion: UnseenMotion, localNow: number, snap: boolean, ack = this.counter.seq): void {
    const acked = this.pending.find(c => c.seq === ack);
    if (acked) this.roundTrip += (Math.max(0, Math.min(1, (localNow - acked.sentAt) / 1000)) - this.roundTrip) * 0.2;
    this.pending = this.pending.filter(c => c.seq > ack);
    const shown = this.position;
    this.base = { ...position }; this.baseMotion = copyMotion(motion);
    for (const c of this.pending) this.run(this.base, this.baseMotion, c, c.dt, c.sentAt);
    this.preview(localNow);
    const now = this.feet!;
    if (!shown || snap || Math.hypot(shown.x - now.x, shown.y - now.y, shown.z - now.z) > this.tuning.snapDistance) { this.offset = none(); this.offsetVelocity = none(); return; }
    this.offset = { x: shown.x - now.x, y: shown.y - now.y, z: shown.z - now.z };
  }

  /** `active`: in the round and alive, so the server hears us. */
  step(localNow: number, dtSeconds: number, intent: UnseenIntent | undefined): Vec3 | undefined {
    if (!this.base || !this.feet) return undefined;
    const dt = Math.max(0, Math.min(MAX_COMMAND_MS / 1000, Number.isFinite(dtSeconds) ? dtSeconds : 0));
    const before = { ...this.feet }, held = !!this.motionValue.grip;
    if (!held) { const v = this.velocityValue; this.impact = Math.hypot(v.x, v.y, v.z); }
    if (!intent) { this.pending = []; this.open.ms = 0; this.open.jump = false; this.wish = { forward: 0, strafe: 0 }; }
    else if (dt > 0) this.advance(localNow, dt, intent);
    // Steps, kerbs and edges come in hard jumps; the eyes glide after the body.
    const jumped = this.feet.y - before.y - this.motionValue.velocity.y * dt;
    if (!this.motionValue.air && Math.abs(jumped) > 0.06) this.offset.y = Math.max(-0.9, Math.min(0.9, this.offset.y - jumped));
    for (const axis of ['x', 'y', 'z'] as const)
      [this.offset[axis], this.offsetVelocity[axis]] = springStep(this.offset[axis], this.offsetVelocity[axis], axis === 'y' ? this.tuning.stepRate : this.tuning.correctionRate, dt);
    if (dt > 0) {
      const blend = 1 - Math.exp(-dt / 0.06);
      for (const axis of ['x', 'y', 'z'] as const) this.velocityValue[axis] += ((this.feet[axis] - before[axis]) / dt - this.velocityValue[axis]) * blend;
    }
    // The flight ends where it catches: none of its speed is crawling.
    if (!held && this.motionValue.grip) this.velocityValue = none();
    return this.position;
  }

  private advance(localNow: number, dt: number, intent: UnseenIntent): void {
    const open = this.open;
    if (open.ms > 0 && (open.ms + dt * 1000 > MAX_COMMAND_MS || open.sprint !== intent.sprint || open.crouch !== intent.crouch)) this.close(localNow);
    const stalled = this.pending.reduce((sum, c) => sum + c.dt, 0) > Math.min(this.tuning.maxPendingMs, MOVE_BANK_MS);
    const target = stalled ? { forward: 0, strafe: 0 } : intent;
    for (const key of ['forward', 'strafe'] as const) {
      const gap = target[key] - this.wish[key], most = dt / (target[key] ? this.tuning.startSeconds : this.tuning.stopSeconds);
      this.wish[key] += Math.max(-most, Math.min(most, gap));
      open[key] += this.wish[key] * dt * 1000;
    }
    const pressed = intent.jump && !this.baseMotion.held && !open.jump;
    open.ms += dt * 1000; open.sprint = intent.sprint; open.crouch = intent.crouch; open.jump ||= intent.jump; open.yaw = intent.yaw; open.pitch = intent.pitch;
    const keys = `${intent.forward},${intent.strafe},${intent.sprint},${intent.crouch}`;
    if (open.ms >= this.tuning.commandMs - 0.5 || pressed || keys !== this.keys) this.close(localNow);
    else this.preview(localNow);
    this.keys = keys;
  }

  private command(): Omit<Pending, 'seq' | 'sentAt'> {
    const { ms, forward, strafe, sprint, crouch, jump, yaw, pitch } = this.open, round = (v: number) => Math.round(v * 1e4) / 1e4;
    return { dt: Math.round(Math.min(MAX_COMMAND_MS, ms) * 10) / 10, forward: round(ms ? forward / ms : 0), strafe: round(ms ? strafe / ms : 0), sprint, crouch, jump, yaw, pitch };
  }

  private close(localNow: number): void {
    const command = this.command();
    if (command.dt <= 0) return;
    const sent: Pending = { ...command, seq: ++this.counter.seq, sentAt: localNow };
    this.pending.push(sent);
    const event = this.run(this.base!, this.baseMotion, sent, sent.dt, localNow);
    Object.assign(this.open, { ms: 0, forward: 0, strafe: 0, jump: false });
    this.feet = { ...this.base! }; this.motionValue = copyMotion(this.baseMotion);
    this.onCommand?.(sent);
    if (event) this.onMoment?.(event);
  }

  /**
   * In a leap: the surface it will catch if nobody changes their mind, and when. The same step as the real
   * flight, run ahead in coarse strides, so the hands can already be reaching for it.
   */
  foresee(intent: UnseenIntent, most = 0.45): (SurfaceHold & { seconds: number }) | undefined {
    if (!this.feet || !this.space || !this.motionValue.leaping) return undefined;
    const at = { ...this.feet }, motion = copyMotion(this.motionValue), still = { ...intent, jump: false }, rules = unseenRules(this.speed, 0);
    for (let seconds = FORESEE_STEP; seconds <= most; seconds += FORESEE_STEP) {
      if (stepUnseen(this.space, at, motion, still, { ...rules, able: true }, FORESEE_STEP) === 'grip') return { ...surfaceOf(at, motion.grip!), seconds };
      if (!motion.air) return undefined;
    }
    return undefined;
  }

  /** The closed commands plus the one still being filled. */
  private preview(localNow: number): void {
    this.feet = { ...this.base! }; this.motionValue = copyMotion(this.baseMotion);
    if (this.open.ms > 0) { const c = this.command(); this.run(this.feet, this.motionValue, c, c.dt, localNow); }
  }

  private run(at: Vec3, motion: UnseenMotion, c: MovementIntent & { pitch: number }, ms: number, sentAt: number): UnseenMoment | undefined {
    return stepUnseen(this.space!, at, motion, c, unseenRules(this.speed, sentAt + this.clockOffset + this.roundTrip * 1000 - 25), ms / 1000);
  }
}
