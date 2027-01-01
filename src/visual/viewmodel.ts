/**
 * First-person Purge gun: sway, bob, per-shot recoil (spring), reload (driven by the server's
 * `weapon.reloadUntil`) and swaps. Models live in gunModels.ts. `update` is allocation free.
 */
import * as THREE from 'three';
import { WEAPONS, type WeaponKind } from '../../shared/wave3';
import { reloadMotion, reloadPhase, RELOAD_MARKS, springStep, WEAPON_FEEL, type ReloadHand } from './wave3Math';
import { muzzleFlashShapes } from './combat';
import { createViewWeaponModel, HOLD, type ViewWeaponModel } from './gunModels';

const SWAP_SECONDS = 0.2;
/** How far each gun's moving part travels (m). */
const ACTION_TRAVEL: Record<WeaponKind, number> = { rifle: 0.05, shotgun: 0.075, pistol: 0.036 };
/** Own muzzle flash: one to two frames at 60 fps, right at the end of the barrel and a fraction of the size others see. */
const FLASH_SECONDS = 0.024;
const FLASH_SCALE = 0.3;
const FLASH_OPACITY = 0.42;

export class Viewmodel {
  /** Attach to the camera. */
  readonly root = new THREE.Group();
  private readonly pivot = new THREE.Group();
  private readonly models: Record<WeaponKind, ViewWeaponModel>;
  private readonly magRest = new Map<WeaponKind, THREE.Vector3>();
  private readonly flash: THREE.Sprite;
  private readonly flashMaterial: THREE.SpriteMaterial;
  private wanted: WeaponKind | null = null;
  private shown: WeaponKind | null = null;
  /** 0 = lowered out of view, 1 = raised. */
  private raise = 0;
  private kick = 0;
  private kickVel = 0;
  private pitchKick = 0;
  private pitchVel = 0;
  /** Seconds of flash left. */
  private flashT = 0;
  private flashSpread = 1;
  private readonly flashMaps = muzzleFlashShapes();
  private swayX = 0;
  private swayY = 0;
  private lastYaw = 0;
  private lastPitch = 0;
  private hasLast = false;
  private bob = 0;
  /** Seconds since the last shot: the slide jumps back, the pump is worked. */
  private sinceShot = 9;
  private readonly scratch = new THREE.Vector3();

  constructor(_textures?: unknown) {
    this.models = { rifle: createViewWeaponModel('rifle'), shotgun: createViewWeaponModel('shotgun'), pistol: createViewWeaponModel('pistol') };
    for (const model of Object.values(this.models)) {
      model.group.visible = false;
      model.group.traverse((o) => { o.renderOrder = 21; o.frustumCulled = false; });
      this.magRest.set(model.kind, model.mag.position.clone());
      this.pivot.add(model.group);
    }
    this.flashMaterial = new THREE.SpriteMaterial({ map: this.flashMaps[0], color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false });
    this.flash = new THREE.Sprite(this.flashMaterial);
    this.flash.renderOrder = 22;
    this.flash.visible = false;
    this.pivot.add(this.flash);
    this.root.add(this.pivot);
    this.root.visible = false;
  }

  /** Weapon in hand (null hides). A change plays the lower/raise swap animation. */
  setKind(kind: WeaponKind | null): void { this.wanted = kind; }
  get kind(): WeaponKind | null { return this.shown; }

  /** Per-shot recoil and muzzle flash. */
  fire(kind?: WeaponKind): void {
    const k = kind ?? this.shown;
    if (!k) return;
    this.sinceShot = 0;
    const feel = WEAPON_FEEL[k];
    // Immediate impulse, then a critically damped return. Bound accumulation
    // independently of frame rate when firing a full magazine.
    this.kick = Math.min(feel.kickBack, this.kick + feel.kickBack * .22);
    this.kickVel += feel.kickBack * feel.recover * 1.75;
    this.pitchVel += feel.kickPitch * feel.recover * 2.45;
    this.flashT = FLASH_SECONDS;
    this.flashSpread = 0.7 + Math.random() * 0.6;
    this.flashMaterial.map = this.flashMaps[(Math.random() * this.flashMaps.length) | 0];
    this.flashMaterial.rotation = Math.random() * Math.PI * 2;
  }

  /** World position of the current muzzle (for the shared flash light). */
  muzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    const model = this.shown ? this.models[this.shown] : undefined;
    if (!model) return out.set(0, 0, 0);
    model.group.updateWorldMatrix(true, false);
    return out.copy(model.muzzle).applyMatrix4(model.group.matrixWorld);
  }

  /**
   * Animate. `yaw/pitch` are the camera angles (for sway), `speed` the local horizontal speed (bob),
   * `reloadUntil` the server reload deadline (server clock) and `serverNow` the server time.
   */
  update(dt: number, time: number, yaw: number, pitch: number, speed: number, serverNow: number, reloadUntil: number | undefined, reducedMotion: boolean): void {
    // Swap: lower the old weapon fully, switch, raise the new one.
    if (this.wanted !== this.shown) {
      this.raise = Math.max(0, this.raise - dt / SWAP_SECONDS);
      if (this.raise === 0) {
        if (this.shown) this.models[this.shown].group.visible = false;
        this.shown = this.wanted;
        this.kick = this.kickVel = this.pitchKick = this.pitchVel = this.flashT = 0;
        this.sinceShot = 9;
        if (this.shown) this.models[this.shown].group.visible = true;
      }
    } else if (this.shown) this.raise = Math.min(1, this.raise + dt / SWAP_SECONDS);
    this.root.visible = !!this.shown || this.raise > 0;
    if (!this.shown) return;
    const kind = this.shown;
    const model = this.models[kind];
    const hold = HOLD[kind];
    const feel = WEAPON_FEEL[kind];

    // Recoil springs.
    [this.kick, this.kickVel] = springStep(this.kick, this.kickVel, feel.recover, dt);
    [this.pitchKick, this.pitchVel] = springStep(this.pitchKick, this.pitchVel, feel.recover, dt);

    // Sway lags behind look motion.
    if (!this.hasLast) { this.lastYaw = yaw; this.lastPitch = pitch; this.hasLast = true; }
    let dyaw = yaw - this.lastYaw;
    if (dyaw > Math.PI) dyaw -= Math.PI * 2; else if (dyaw < -Math.PI) dyaw += Math.PI * 2;
    const dpitch = pitch - this.lastPitch;
    this.lastYaw = yaw; this.lastPitch = pitch;
    const swayScale = reducedMotion ? 0.3 : 1;
    this.swayX += (Math.max(-0.05, Math.min(0.05, dyaw * 0.6)) * swayScale - this.swayX) * Math.min(1, dt * 10);
    this.swayY += (Math.max(-0.04, Math.min(0.04, -dpitch * 0.6)) * swayScale - this.swayY) * Math.min(1, dt * 10);
    const moving = Math.min(1, speed / 4);
    if (!reducedMotion) this.bob += dt * (5 + speed * 1.6) * (moving > 0.05 ? 1 : 0.3);
    const bobX = reducedMotion ? 0 : Math.sin(this.bob) * 0.012 * moving;
    const bobY = reducedMotion ? 0 : -Math.abs(Math.cos(this.bob)) * 0.01 * moving + Math.sin(time * 1.3) * 0.002;

    const phase = reloadPhase(serverNow, reloadUntil, WEAPONS[kind].reloadMs);
    const pose = reloadMotion(kind, phase);
    const lowered = (1 - this.raise) * 0.32;

    const recoil = this.pitchKick * (reducedMotion ? .32 : 1);
    const backKick = this.kick * (reducedMotion ? .45 : 1);
    this.pivot.position.set(
      hold.x + bobX + this.swayX + pose.shift[0],
      hold.y + bobY + this.swayY + recoil * .07 - lowered + pose.shift[1],
      hold.z + backKick + pose.shift[2],
    );
    this.pivot.rotation.set(recoil + pose.turn[0] - (1 - this.raise) * 0.6, hold.yaw + this.swayX * 1.5 + pose.turn[1], hold.cant + recoil * .23 - pose.turn[2]);
    model.group.scale.setScalar(hold.scale);
    const rest = this.magRest.get(kind)!;
    model.mag.position.set(rest.x + pose.mag[0], rest.y + pose.mag[1], rest.z + pose.mag[2]);
    model.mag.visible = pose.magShown;
    // A shot throws a pistol's slide back for an instant; a shotgun is pumped by hand once it has kicked.
    this.sinceShot += dt;
    const t = this.sinceShot;
    // Snap open, pause at full travel and ease home. Pump and support hand move together.
    const cycle = kind === 'pistol' ? (t - .022) / .075 : (t - .19) / .36;
    const cycled = kind === 'pistol' ? 1 - THREE.MathUtils.smoothstep(cycle,0,1)
      : kind === 'shotgun' ? THREE.MathUtils.smoothstep(cycle,0,.42) - THREE.MathUtils.smoothstep(cycle,.52,1) : 0;
    const back = Math.max(pose.action, phase >= 0 ? 0 : cycled) * ACTION_TRAVEL[kind];
    model.action.position.z = back;
    for (const [name, hand] of Object.entries(model.hands) as [ReloadHand, THREE.Object3D][]) {
      hand.visible = name === pose.hand;
      if (!hand.visible) continue;
      // The hand that works the action goes back with it.
      const carried = name === 'action' ? (phase < RELOAD_MARKS[kind].action ? back : 0) : name === 'support' && kind === 'shotgun' ? back : 0;
      hand.position.set(pose.at[0], pose.at[1], pose.at[2] + carried);
    }
    if (model.shell) model.shell.visible = pose.magShown && pose.inHand;

    // Muzzle flash sprite at the tip. Decays after it is posed, so a slow frame still shows it once.
    this.flash.visible = this.flashT > 0.001;
    if (this.flash.visible) {
      this.scratch.copy(model.muzzle).multiplyScalar(hold.scale);
      const left = this.flashT / FLASH_SECONDS;
      this.flash.position.set(this.scratch.x, this.scratch.y, this.scratch.z - 0.015);
      const size = feel.flashSize * FLASH_SCALE;
      this.flash.scale.set(size * this.flashSpread, size / this.flashSpread, 1);
      this.flashMaterial.opacity = FLASH_OPACITY * left * (reducedMotion ? 0.4 : 1);
    }
    this.flashT = Math.max(0, this.flashT - dt);
  }

  dispose(): void {
    this.root.removeFromParent();
    this.flashMaterial.dispose();
  }
}
