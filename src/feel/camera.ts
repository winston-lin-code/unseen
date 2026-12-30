/**
 * Procedural first-person camera feel. Pure display: consumes the smoothed
 * local motion plus snapshot-derived health/mark state and returns small
 * offsets for `world.setCameraPose`. Deterministic (no Math.random) so it can
 * be unit tested and never drifts.
 */
import type { Role } from '../../shared/protocol';
import { springStep } from '../visual/wave3Math';

export interface CameraFeelInput {
  /** Frame delta in seconds (clamped internally to 0–0.1). */
  dt: number;
  /** Monotonic seconds, used for breathing/distortion phases. */
  time: number;
  role: Role;
  /** Horizontal display speed in m/s. */
  speed: number;
  sprint: boolean;
  crouch: boolean;
  /** Smoothed eye-base height above floor (feet position y). */
  height: number;
  alive: boolean;
  health: number;
  maxHealth: number;
  /** True while the local player is marked by a flare (entity) — rising edge triggers a jolt. */
  marked: boolean;
  /** 0–1 proximity of the opposing role (entity for humans, nearest human for the entity). */
  threat: number;
  reducedMotion: boolean;
  /** 0–1 extra dread (e.g. standing inside a blackout): slight FOV squeeze, heavier breath. */
  dread?: number;
  /** Entity caught in a flashlight beam: rising edge recoils, sustained narrows/slows. */
  exposed?: boolean;
  /** Entity at full hunger: subtle FOV pulse. */
  empowered?: boolean;
  /** Human channeling a ward/revive: slow breathing sway. */
  channeling?: boolean;
}

export interface CameraFeelOutput {
  /** Vertical offset in metres (bob + landing dip + crouch/downed eye drop). */
  bobY: number;
  /** Lateral offset in metres along the camera's right vector. */
  swayX: number;
  /** Roll in radians. */
  roll: number;
  /** Extra pitch in radians (landing nod, shake). */
  pitchOffset: number;
  /** Degrees added to the base field of view. */
  fovOffset: number;
  /** 0 standing – 1 fully crouched (smoothed). */
  crouchBlend: number;
  /** True on the frame a footfall lands (sync footstep audio to the bob). */
  footstep: boolean;
  /** Current camera shake trauma 0–1 (useful for vignette/post FX). */
  trauma: number;
}

export interface CameraProfile {
  /** Metres travelled per footfall. */
  stepLength: number;
  bobAmplitude: number;
  sprintBobAmplitude: number;
  crouchBobAmplitude: number;
  swayAmplitude: number;
  rollAmplitude: number;
  referenceSpeed: number;
  sprintFov: number;
  baseFov: number;
  breathAmplitude: number;
  breathRate: number;
  /** Entity distortion breathing: fov wobble (deg) and roll wobble (rad). */
  distortionFov: number;
  distortionRoll: number;
  threatFov: number;
  landingScale: number;
}

/** Tuning constants: edit here. Humans are grounded and heavy; The Unseen floats. */
export const CAMERA_PROFILES: Record<Role, CameraProfile> = {
  human: {
    stepLength: 1.25, bobAmplitude: 0.026, sprintBobAmplitude: 0.036, crouchBobAmplitude: 0.016,
    swayAmplitude: 0.012, rollAmplitude: 0.005, referenceSpeed: 3.8, sprintFov: 5, baseFov: 0,
    breathAmplitude: 0.006, breathRate: 1.6, distortionFov: 0, distortionRoll: 0, threatFov: -4.5, landingScale: 1,
  },
  entity: {
    stepLength: 2.1, bobAmplitude: 0.016, sprintBobAmplitude: 0.022, crouchBobAmplitude: 0.01,
    swayAmplitude: 0.018, rollAmplitude: 0.008, referenceSpeed: 5.8, sprintFov: 7, baseFov: 3,
    breathAmplitude: 0.012, breathRate: 0.9, distortionFov: 1.4, distortionRoll: 0.009, threatFov: 2, landingScale: 0.45,
  },
};

/** Settling rate (1/s) of the weapon kick: back on target within ~0.3 s. */
const KICK_RATE = 16;

/** Tuning for state-driven feel (blackout dread, exposure, hunger, channeling). */
export const CAMERA_STATE_FEEL = {
  dreadFov: -2.5,
  dreadBreath: 1,
  exposedRecoilTrauma: 0.22,
  exposedRecoilPitch: 0.05,
  exposedFov: -3,
  /** Bob/sway multiplier while exposed (heavier, slowed feel). */
  exposedMotionScale: 0.55,
  empoweredFov: 1.6,
  empoweredRate: 0.8,
  channelSwayX: 0.014,
  channelRoll: 0.007,
  channelBobY: 0.01,
  channelRate: 0.22,
};

export const CAMERA_LIMITS = {
  maxRollAlive: 0.08,
  maxRollDowned: 0.32,
  minFov: -10,
  maxFov: 14,
  minBobY: -0.25,
  maxBobY: 0.15,
  maxSway: 0.08,
  maxPitch: 0.06,
  crouchDrop: 0.6,
  /** Ceiling for stacked weapon kick, so full-auto climbs a little and holds. */
  maxKick: 0.045,
  downedDrop: 1.05,
};

function clamp(v: number, min: number, max: number): number { return Math.max(min, Math.min(max, v)); }
function approach(current: number, target: number, dt: number, tau: number): number {
  return current + (target - current) * (1 - Math.exp(-dt / Math.max(1e-4, tau)));
}

export class CameraFeel {
  private phase = 0;
  private intensity = 0;
  private crouchBlend = 0;
  private downedBlend = 0;
  private landOffset = 0;
  private landVelocity = 0;
  private trauma = 0;
  private markPulse = 0;
  private fovSprint = 0;
  private threatSmoothed = 0;
  private lastHealth?: number;
  private lastMarked = false;
  private lastHeight = 0;
  private verticalVelocity = 0;
  private airborne = false;
  private peakFallSpeed = 0;
  private lastRole?: Role;
  private dread = 0;
  private exposedBlend = 0;
  private recoil = 0;
  private lastExposed = false;
  private empoweredBlend = 0;
  private channelBlend = 0;
  private kick = 0;
  private kickVelocity = 0;

  /** Directly add shake (e.g. from a nearby attack effect). */
  addTrauma(amount: number): void { this.trauma = clamp(this.trauma + Math.max(0, amount), 0, 1); }

  /** Weapon recoil: nod up by about `peak` radians and settle straight back (no effect with reduced motion). */
  addKick(peak: number): void { this.kickVelocity += Math.max(0, peak) * Math.E * KICK_RATE; }

  reset(): void {
    this.phase = 0; this.intensity = 0; this.crouchBlend = 0; this.downedBlend = 0; this.landOffset = 0; this.landVelocity = 0;
    this.trauma = 0; this.markPulse = 0; this.fovSprint = 0; this.threatSmoothed = 0; this.lastHealth = undefined; this.lastMarked = false;
    this.lastHeight = 0; this.verticalVelocity = 0; this.airborne = false; this.peakFallSpeed = 0; this.lastRole = undefined;
    this.dread = 0; this.exposedBlend = 0; this.recoil = 0; this.lastExposed = false; this.empoweredBlend = 0; this.channelBlend = 0; this.kick = 0; this.kickVelocity = 0;
  }

  update(input: CameraFeelInput): CameraFeelOutput {
    const dt = clamp(Number.isFinite(input.dt) ? input.dt : 0, 0, 0.1);
    const profile = CAMERA_PROFILES[input.role] ?? CAMERA_PROFILES.human;
    const motion = input.reducedMotion ? 0 : 1;
    if (this.lastRole !== input.role) { this.lastHealth = undefined; this.lastRole = input.role; }
    const speed = Number.isFinite(input.speed) ? Math.max(0, input.speed) : 0;
    const moving = input.alive && speed > 0.25;

    // Damage and flare marks feed trauma (rising edges only).
    if (this.lastHealth !== undefined && input.health < this.lastHealth && input.maxHealth > 0) {
      this.trauma = clamp(this.trauma + 0.35 + 2 * (this.lastHealth - input.health) / input.maxHealth, 0, 1);
    }
    this.lastHealth = input.health;
    if (input.marked && !this.lastMarked) { this.trauma = clamp(this.trauma + 0.45, 0, 1); this.markPulse = 1; }
    this.lastMarked = input.marked;
    const exposed = !!input.exposed && input.alive;
    if (exposed && !this.lastExposed) { this.trauma = clamp(this.trauma + CAMERA_STATE_FEEL.exposedRecoilTrauma, 0, 1); this.recoil = 1; }
    this.lastExposed = exposed;

    // Landing detection from the smoothed height.
    const height = Number.isFinite(input.height) ? input.height : 0;
    if (dt > 0) this.verticalVelocity = (height - this.lastHeight) / dt;
    this.lastHeight = height;
    if (height > 0.08) { this.airborne = true; this.peakFallSpeed = Math.max(this.peakFallSpeed, -this.verticalVelocity); }
    else if (this.airborne) {
      this.airborne = false;
      const impact = clamp(Math.max(this.peakFallSpeed, 2.5) * 0.25 * profile.landingScale, 0, 1.8);
      this.landVelocity -= impact;
      this.peakFallSpeed = 0;
    }
    // Critically damped spring back to zero.
    const k = 140, c = 2 * Math.sqrt(k);
    this.landVelocity += (-k * this.landOffset - c * this.landVelocity) * dt;
    this.landOffset = clamp(this.landOffset + this.landVelocity * dt, -0.16, 0.05);

    // Footfall phase driven by distance travelled.
    const footfallsBefore = Math.floor(this.phase);
    if (moving && height <= 0.08) this.phase += speed * dt / profile.stepLength;
    const footstep = moving && height <= 0.08 && Math.floor(this.phase) > footfallsBefore;
    const targetIntensity = moving && height <= 0.08 ? clamp(speed / profile.referenceSpeed, 0, 1.35) : 0;
    this.intensity = approach(this.intensity, targetIntensity, dt, targetIntensity > this.intensity ? 0.08 : 0.18);

    this.crouchBlend = approach(this.crouchBlend, input.crouch && input.alive ? 1 : 0, dt, 0.085);
    this.downedBlend = approach(this.downedBlend, input.alive ? 0 : 1, dt, input.alive ? 0.35 : 0.22);
    this.fovSprint = approach(this.fovSprint, input.sprint && moving && !input.crouch ? 1 : 0, dt, 0.22);
    this.threatSmoothed = approach(this.threatSmoothed, clamp(input.threat, 0, 1), dt, 0.6);
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    this.markPulse = Math.max(0, this.markPulse - dt * 1.6);
    this.recoil = Math.max(0, this.recoil - dt * 2.2);
    this.dread = approach(this.dread, clamp(Number.isFinite(input.dread) ? input.dread! : 0, 0, 1), dt, 1.2);
    this.exposedBlend = approach(this.exposedBlend, exposed ? 1 : 0, dt, exposed ? 0.12 : 0.6);
    this.empoweredBlend = approach(this.empoweredBlend, input.empowered && input.alive ? 1 : 0, dt, 0.8);
    this.channelBlend = approach(this.channelBlend, input.channeling && input.alive ? 1 : 0, dt, 0.7);
    [this.kick, this.kickVelocity] = springStep(this.kick, this.kickVelocity, KICK_RATE, dt);
    this.kick = Math.min(CAMERA_LIMITS.maxKick, this.kick);
    const motionScale = 1 - (1 - CAMERA_STATE_FEEL.exposedMotionScale) * this.exposedBlend;

    const amplitude = input.crouch ? profile.crouchBobAmplitude : input.sprint ? profile.sprintBobAmplitude : profile.bobAmplitude;
    const theta = this.phase * Math.PI; // one footfall per half cycle
    const t = Number.isFinite(input.time) ? input.time : 0;
    const breath = Math.sin(t * profile.breathRate * Math.PI * 2 / 3) * profile.breathAmplitude * (1 - this.intensity * 0.6)
      * (1 + CAMERA_STATE_FEEL.dreadBreath * this.dread);
    const channelPhase = t * CAMERA_STATE_FEEL.channelRate * Math.PI * 2;
    const bob = -Math.cos(theta * 2) * 0.5 * amplitude * this.intensity * motionScale
      + Math.sin(channelPhase * 2) * CAMERA_STATE_FEEL.channelBobY * this.channelBlend;
    const sway = Math.sin(theta) * profile.swayAmplitude * this.intensity * motionScale
      + Math.sin(channelPhase) * CAMERA_STATE_FEEL.channelSwayX * this.channelBlend;
    const strideRoll = Math.sin(theta) * profile.rollAmplitude * this.intensity * (input.sprint ? 1.4 : 1) * motionScale
      + Math.sin(channelPhase + 0.6) * CAMERA_STATE_FEEL.channelRoll * this.channelBlend;

    // Deterministic shake: incommensurate sines.
    const shake = this.trauma * this.trauma;
    const n1 = Math.sin(t * 37.1) * 0.6 + Math.sin(t * 61.7) * 0.4;
    const n2 = Math.sin(t * 43.3 + 1.7) * 0.6 + Math.sin(t * 71.9 + 0.4) * 0.4;
    const n3 = Math.sin(t * 29.3 + 2.9) * 0.5 + Math.sin(t * 53.1 + 1.1) * 0.5;

    const distortion = profile.distortionFov * (Math.sin(t * 1.3) * 0.7 + Math.sin(t * 3.1 + 0.8) * 0.3);
    const distortionRoll = profile.distortionRoll * Math.sin(t * 0.7 + 0.3);

    let roll = (strideRoll + distortionRoll + shake * 0.045 * n1) * motion;
    let fov = profile.baseFov + profile.sprintFov * this.fovSprint + profile.threatFov * this.threatSmoothed
      + distortion * (input.reducedMotion ? 0 : 1) - shake * 5 + this.markPulse * this.markPulse * 6 * (input.role === 'entity' ? 1 : -0.5)
      + CAMERA_STATE_FEEL.dreadFov * this.dread
      + CAMERA_STATE_FEEL.exposedFov * Math.max(this.exposedBlend, this.recoil)
      + CAMERA_STATE_FEEL.empoweredFov * this.empoweredBlend * (0.5 + 0.5 * Math.sin(t * CAMERA_STATE_FEEL.empoweredRate * Math.PI * 2));
    if (input.reducedMotion) fov = (profile.baseFov + profile.sprintFov * this.fovSprint) * 0.35;
    let bobY = (bob + breath + this.landOffset + shake * 0.05 * n2) * motion
      + (input.reducedMotion ? this.landOffset * 0.25 : 0);
    const swayX = clamp((sway + shake * 0.04 * n3) * motion, -CAMERA_LIMITS.maxSway, CAMERA_LIMITS.maxSway);
    const pitchOffset = clamp((this.landOffset * 0.25 + shake * 0.03 * n3 + CAMERA_STATE_FEEL.exposedRecoilPitch * this.recoil * this.recoil + this.kick) * motion, -CAMERA_LIMITS.maxPitch, CAMERA_LIMITS.maxPitch);

    roll = clamp(roll, -CAMERA_LIMITS.maxRollAlive, CAMERA_LIMITS.maxRollAlive);
    if (!input.reducedMotion) roll += this.downedBlend * 0.24;
    roll = clamp(roll, -CAMERA_LIMITS.maxRollDowned, CAMERA_LIMITS.maxRollDowned);
    bobY = clamp(bobY, CAMERA_LIMITS.minBobY, CAMERA_LIMITS.maxBobY)
      - this.crouchBlend * CAMERA_LIMITS.crouchDrop * (1 - this.downedBlend) - this.downedBlend * CAMERA_LIMITS.downedDrop;
    fov = clamp(fov, CAMERA_LIMITS.minFov, CAMERA_LIMITS.maxFov);

    if (input.reducedMotion) return { bobY, swayX: 0, roll: 0, pitchOffset: 0, fovOffset: fov, crouchBlend: this.crouchBlend, footstep, trauma: this.trauma };
    return { bobY, swayX, roll, pitchOffset, fovOffset: fov, crouchBlend: this.crouchBlend, footstep, trauma: this.trauma };
  }
}
