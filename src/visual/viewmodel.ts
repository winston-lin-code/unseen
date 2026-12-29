/**
 * Procedural Purge weapons: shared low-poly models (rifle, shotgun, pistol) used both as the local
 * soldier's first-person viewmodel and in remote soldiers' hands. Geometry and materials are
 * module-shared (flagged `userData.shared`) so avatars never own or dispose them.
 *
 * The viewmodel animates sway, bob, per-shot recoil (spring), reload (driven by the server's
 * `weapon.reloadUntil`) and swaps. `update` is allocation free.
 */
import * as THREE from 'three';
import { WEAPONS, type WeaponKind } from '../../shared/wave3';
import { reloadPhase, reloadPose, WEAPON_FEEL } from './wave3Math';
import type { TextureLibrary } from './textures';

const geometries = new Map<string, THREE.BufferGeometry>();
function geo(key: string, make: () => THREE.BufferGeometry) {
  let g = geometries.get(key);
  if (!g) { g = make(); g.userData.shared = true; geometries.set(key, g); }
  return g;
}

let sharedMaterials: { metal: THREE.MeshStandardMaterial; polymer: THREE.MeshStandardMaterial; wood: THREE.MeshStandardMaterial; worn: THREE.MeshStandardMaterial } | undefined;
function materials() {
  if (!sharedMaterials) {
    sharedMaterials = {
      metal: new THREE.MeshStandardMaterial({ color: 0x2b2e31, roughness: 0.42, metalness: 0.75 }),
      polymer: new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.82, metalness: 0.05 }),
      wood: new THREE.MeshStandardMaterial({ color: 0x4d3423, roughness: 0.66, metalness: 0 }),
      worn: new THREE.MeshStandardMaterial({ color: 0x55585a, roughness: 0.35, metalness: 0.85 }),
    };
    for (const m of Object.values(sharedMaterials)) m.userData.shared = true;
  }
  return sharedMaterials;
}

function box(key: string, w: number, h: number, d: number) { return geo(key, () => new THREE.BoxGeometry(w, h, d)); }
function tube(key: string, r: number, length: number) { return geo(key, () => new THREE.CylinderGeometry(r, r, length, 10).rotateX(Math.PI / 2)); }

function part(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number, rx = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.rotation.x = rx;
  m.castShadow = false;
  m.receiveShadow = false;
  parent.add(m);
  return m;
}

export interface WeaponModel {
  group: THREE.Group;
  kind: WeaponKind;
  /** Muzzle tip in the model's local space (forward is -z). */
  muzzle: THREE.Vector3;
  /** Magazine / pump part animated during reloads. */
  mag: THREE.Object3D;
}

/** Builds a weapon (forward -z, grip near the origin). Cheap: shared geometry and materials. */
export function createWeaponModel(kind: WeaponKind): WeaponModel {
  const m = materials();
  const group = new THREE.Group();
  group.name = `weapon-${kind}`;
  let muzzle: THREE.Vector3;
  let mag: THREE.Object3D;
  if (kind === 'rifle') {
    part(group, box('r-receiver', 0.055, 0.085, 0.36), m.metal, 0, 0.02, -0.1);
    part(group, box('r-handguard', 0.06, 0.06, 0.22), m.polymer, 0, 0.02, -0.38);
    part(group, tube('r-barrel', 0.011, 0.26), m.worn, 0, 0.03, -0.6);
    part(group, box('r-stock', 0.045, 0.085, 0.24), m.polymer, 0, 0.0, 0.18);
    part(group, box('r-grip', 0.035, 0.1, 0.045), m.polymer, 0, -0.065, 0.02, 0.3);
    part(group, box('r-sight', 0.02, 0.035, 0.06), m.metal, 0, 0.08, -0.08);
    part(group, box('r-front', 0.012, 0.04, 0.015), m.metal, 0, 0.07, -0.47);
    mag = part(group, box('r-mag', 0.032, 0.13, 0.06), m.metal, 0, -0.09, -0.15, -0.18);
    muzzle = new THREE.Vector3(0, 0.03, -0.74);
  } else if (kind === 'shotgun') {
    part(group, box('s-receiver', 0.06, 0.08, 0.26), m.metal, 0, 0.02, -0.06);
    part(group, tube('s-barrel', 0.016, 0.62), m.worn, 0, 0.045, -0.5);
    part(group, tube('s-tube', 0.013, 0.5), m.metal, 0, 0.005, -0.44);
    part(group, box('s-stock', 0.05, 0.09, 0.28), m.wood, 0, -0.01, 0.2, 0.08);
    part(group, box('s-grip', 0.036, 0.09, 0.05), m.wood, 0, -0.06, 0.05, 0.35);
    mag = part(group, box('s-pump', 0.055, 0.05, 0.16), m.wood, 0, 0.0, -0.38);
    muzzle = new THREE.Vector3(0, 0.045, -0.82);
  } else {
    part(group, box('p-slide', 0.032, 0.04, 0.19), m.metal, 0, 0.035, -0.06);
    part(group, box('p-frame', 0.03, 0.025, 0.15), m.polymer, 0, 0.005, -0.05);
    part(group, box('p-grip', 0.03, 0.1, 0.048), m.polymer, 0, -0.045, 0.02, 0.22);
    part(group, box('p-sight', 0.01, 0.012, 0.012), m.worn, 0, 0.062, -0.14);
    mag = part(group, box('p-mag', 0.024, 0.04, 0.036), m.metal, 0, -0.095, 0.035, 0.22);
    muzzle = new THREE.Vector3(0, 0.035, -0.16);
  }
  return { group, kind, muzzle, mag };
}

/** First-person pose per weapon: where it rests relative to the camera. */
const HOLD: Record<WeaponKind, { x: number; y: number; z: number; scale: number }> = {
  rifle: { x: 0.2, y: -0.2, z: -0.36, scale: 1 },
  shotgun: { x: 0.21, y: -0.21, z: -0.34, scale: 1 },
  pistol: { x: 0.17, y: -0.16, z: -0.38, scale: 1.15 },
};

const SWAP_SECONDS = 0.2;

export class Viewmodel {
  /** Attach to the camera. */
  readonly root = new THREE.Group();
  private readonly pivot = new THREE.Group();
  private readonly models: Record<WeaponKind, WeaponModel>;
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
  private flashT = 0;
  private swayX = 0;
  private swayY = 0;
  private lastYaw = 0;
  private lastPitch = 0;
  private hasLast = false;
  private bob = 0;
  private reloadAmount = 0;
  private readonly scratch = new THREE.Vector3();

  constructor(textures: TextureLibrary) {
    this.models = { rifle: createWeaponModel('rifle'), shotgun: createWeaponModel('shotgun'), pistol: createWeaponModel('pistol') };
    for (const model of Object.values(this.models)) {
      model.group.visible = false;
      model.group.traverse((o) => { o.renderOrder = 21; o.frustumCulled = false; });
      this.magRest.set(model.kind, model.mag.position.clone());
      this.pivot.add(model.group);
    }
    this.flashMaterial = new THREE.SpriteMaterial({ map: textures.muzzleFlash(), color: 0xffd08a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false });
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
    const feel = WEAPON_FEEL[k];
    this.kickVel += feel.kickBack * 26;
    this.pitchVel += feel.kickPitch * 26;
    this.flashT = 1;
    this.flash.material.rotation = Math.random() * Math.PI * 2;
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
        if (this.shown) this.models[this.shown].group.visible = true;
      }
    } else if (this.shown) this.raise = Math.min(1, this.raise + dt / SWAP_SECONDS);
    this.root.visible = !!this.shown || this.raise > 0;
    if (!this.shown) return;
    const kind = this.shown;
    const model = this.models[kind];
    const hold = HOLD[kind];
    const feel = WEAPON_FEEL[kind];

    // Recoil springs (critically damped-ish).
    const k = feel.recover * feel.recover, c = 2 * feel.recover;
    this.kickVel += (-k * this.kick - c * this.kickVel) * dt;
    this.kick += this.kickVel * dt;
    this.pitchVel += (-k * this.pitchKick - c * this.pitchVel) * dt;
    this.pitchKick += this.pitchVel * dt;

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
    const pose = reloadPose(phase);
    this.reloadAmount += ((phase >= 0 ? 1 : 0) - this.reloadAmount) * Math.min(1, dt * 12);
    const lowered = (1 - this.raise) * 0.32;

    this.pivot.position.set(
      hold.x + bobX + this.swayX,
      hold.y + bobY + this.swayY - lowered - pose.drop,
      hold.z + this.kick,
    );
    this.pivot.rotation.set(this.pitchKick + pose.tilt * 0.35 - (1 - this.raise) * 0.6, this.swayX * 1.5, -pose.tilt * 0.6 * this.reloadAmount);
    model.group.scale.setScalar(hold.scale);
    const rest = this.magRest.get(kind)!;
    if (kind === 'shotgun') model.mag.position.set(rest.x, rest.y, rest.z + 0.06 * pose.magOut);
    else model.mag.position.set(rest.x, rest.y - 0.16 * pose.magOut, rest.z + 0.03 * pose.magOut);
    model.mag.visible = pose.magOut < 0.98;

    // Muzzle flash sprite at the tip.
    this.flashT = Math.max(0, this.flashT - dt * 22);
    this.flash.visible = this.flashT > 0.01;
    if (this.flash.visible) {
      this.scratch.copy(model.muzzle).multiplyScalar(hold.scale);
      this.flash.position.set(this.scratch.x, this.scratch.y, this.scratch.z - 0.02);
      this.flash.scale.setScalar(feel.flashSize * 0.45 * (0.7 + 0.3 * this.flashT));
      this.flashMaterial.opacity = this.flashT;
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    this.flashMaterial.dispose();
  }
}
