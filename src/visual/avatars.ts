/**
 * Procedural player avatars. Humans: readable jointed silhouettes with a per-player jacket colour,
 * a chest lamp and a distance-faded name tag. The Unseen: a tall, hunched, long-armed figure with
 * the refractive shimmer material and eyes that only ignite while manifested.
 *
 * Geometry is shared (module cache, flagged `userData.shared`); each avatar owns only its few
 * materials and its name-tag texture. `update` is allocation free and safe to call every frame.
 */
import * as THREE from 'three';
import type { PlayerState } from '../../shared/protocol';
import { hash01 } from './mapMood';
import type { TextureLibrary } from './textures';
import { applyUnseenState, createUnseenMaterial, type UnseenMaterial } from './unseenMaterial';
import { createWeaponModel, type WeaponModel } from './viewmodel';
import { CLING_HEIGHT, type WeaponKind } from '../../shared/wave3';

const JACKETS = ['#c8763a', '#3f8fb5', '#8fae4a', '#b8506e', '#d0b04a', '#7277c8', '#46b39b', '#b8b4aa'];

const sharedGeometry = new Map<string, THREE.BufferGeometry>();
function geo(key: string, make: () => THREE.BufferGeometry) {
  let geometry = sharedGeometry.get(key);
  if (!geometry) {
    geometry = make();
    geometry.userData.shared = true;
    sharedGeometry.set(key, geometry);
  }
  return geometry;
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

export interface AvatarContext {
  textures: TextureLibrary;
  refraction: boolean;
  cameraPosition: THREE.Vector3;
  /** Server-clock now for exposure / unveil timers (set by the world each frame). */
  serverNow?: number;
  /** 0..1 while the local player is the Unseen: humans glow warm ("predator sense"). */
  entityVision?: number;
  /** 0..1 while the local player is an Echo: the Unseen shows as a faint outline within 18 m. */
  echoVision?: number;
  /** 0..1 Cold Wind omen: carried flames lean and gutter. */
  wind?: number;
}

/** Fields the server is adding for "light is the weapon"; read defensively until they ship. */
export interface VeilFields { veil?: number; unveiledUntil?: number; focusing?: boolean; lantern?: boolean }
export function veilOf(player: PlayerState): VeilFields { return player as PlayerState & VeilFields; }

/** Shared lantern model (held by remote carriers, dropped on the ground, first-person). */
export function createLanternModel(textures: TextureLibrary, owned: Array<{ dispose(): void }>) {
  const group = new THREE.Group();
  const frame = new THREE.MeshStandardMaterial({ color: 0x2c2620, roughness: 0.6, metalness: 0.7 });
  const glass = new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffa24a, emissiveIntensity: 2.4, roughness: 0.2 });
  const flame = new THREE.SpriteMaterial({ map: textures.glow(), color: 0xffb066, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  owned.push(frame, glass, flame);
  const cap = new THREE.Mesh(geo('l-cap', () => new THREE.ConeGeometry(0.09, 0.07, 6).translate(0, 0.16, 0)), frame);
  const base = new THREE.Mesh(geo('l-base', () => new THREE.CylinderGeometry(0.08, 0.09, 0.03, 6)), frame);
  const body = new THREE.Mesh(geo('l-body', () => new THREE.CylinderGeometry(0.065, 0.065, 0.2, 6).translate(0, 0.1, 0)), glass);
  const handle = new THREE.Mesh(geo('l-handle', () => new THREE.TorusGeometry(0.05, 0.008, 4, 10, Math.PI).translate(0, 0.2, 0)), frame);
  const sprite = new THREE.Sprite(flame);
  sprite.position.y = 0.1;
  sprite.scale.setScalar(0.7);
  for (const m of [cap, base, body, handle]) m.castShadow = false;
  group.add(cap, base, body, handle, sprite);
  return { group, glass, flame, sprite };
}

/**
 * Unseen visibility for a viewer, from server state. 0 = distorted haze, 1 = fully manifest.
 * Unveiled (veil gone) and revealed are full; flare-marked and flashlight-exposed are strong.
 */
export function unseenManifestTarget(player: PlayerState, serverNow: number): number {
  const v = veilOf(player);
  if ((v.unveiledUntil ?? 0) > serverNow || player.revealUntil > serverNow) return 1;
  if ((player.exposedUntil ?? 0) > serverNow) return 0.85;
  if (player.markedUntil > serverNow) return 0.72;
  return 0;
}

export abstract class Avatar {
  readonly group = new THREE.Group();
  readonly role: PlayerState['role'];
  readonly alive: boolean;
  readonly name: string;
  protected readonly owned: Array<{ dispose(): void }> = [];
  protected lastX = 0;
  protected lastZ = 0;
  protected hasLast = false;
  protected stride = 0;
  protected speed = 0;
  protected readonly seed: number;

  constructor(player: PlayerState) {
    this.role = player.role;
    this.alive = player.alive;
    this.name = player.name;
    this.seed = hash01(player.id);
  }

  matches(player: PlayerState) {
    return player.role === this.role && player.alive === this.alive && player.name === this.name;
  }

  protected own<T extends { dispose(): void }>(resource: T) {
    this.owned.push(resource);
    return resource;
  }

  protected track(player: PlayerState, dt: number) {
    const { x, z } = player.position;
    if (!this.hasLast) {
      this.lastX = x;
      this.lastZ = z;
      this.hasLast = true;
    }
    const moved = Math.hypot(x - this.lastX, z - this.lastZ);
    this.lastX = x;
    this.lastZ = z;
    // Teleports (respawns) should not spin the legs.
    const step = moved > 2 ? 0 : moved;
    this.stride += step * 5.4;
    const instant = dt > 0 ? step / dt : 0;
    this.speed += (Math.min(8, instant) - this.speed) * Math.min(1, dt * 10);
  }

  abstract update(player: PlayerState, now: number, time: number, dt: number, visible: boolean): void;

  /** Transform-only placement (no animation state change); cheap enough for every call. */
  place(player: PlayerState, visible: boolean) {
    this.group.position.set(player.position.x, player.position.y, player.position.z);
    this.group.rotation.y = player.rotation;
    this.group.visible = visible;
  }

  dispose() {
    this.group.removeFromParent();
    for (const resource of this.owned) resource.dispose();
    this.owned.length = 0;
  }
}

export class HumanAvatar extends Avatar {
  private readonly body = new THREE.Group();
  private readonly legL = new THREE.Group();
  private readonly legR = new THREE.Group();
  private readonly armL = new THREE.Group();
  private readonly armR = new THREE.Group();
  private readonly torso: THREE.Mesh;
  private readonly tag?: THREE.Sprite;
  private readonly tagMaterial?: THREE.SpriteMaterial;
  private readonly lampGlow: THREE.SpriteMaterial;
  private readonly lampSprite: THREE.Sprite;
  private readonly beam: THREE.Mesh;
  private readonly beamMaterial: THREE.MeshBasicMaterial;
  private readonly heatMaterials: THREE.MeshStandardMaterial[];
  private focus = 0;
  private crouch = 0;
  private readonly lantern: ReturnType<typeof createLanternModel>;
  private readonly lanternPool: THREE.Sprite;
  private weapon?: WeaponModel;
  private weaponKind?: WeaponKind;
  private aim = 0;
  private knocked = 0;

  constructor(player: PlayerState, private readonly ctx: AvatarContext) {
    super(player);
    const accent = JACKETS[Math.floor(this.seed * JACKETS.length) % JACKETS.length];
    const down = !player.alive;
    const desaturate = (hex: string) => {
      const color = new THREE.Color(hex);
      if (down) color.lerp(new THREE.Color(0x3a3c3e), 0.6);
      return color;
    };
    const jacket = this.own(new THREE.MeshStandardMaterial({ color: desaturate(accent), roughness: 0.78, metalness: 0.02 }));
    const pants = this.own(new THREE.MeshStandardMaterial({ color: desaturate('#2b2f37'), roughness: 0.9 }));
    const skinTone = ['#c9a58a', '#a77b5c', '#e0bfa4', '#7d5843'][Math.floor(this.seed * 997) % 4];
    const skin = this.own(new THREE.MeshStandardMaterial({ color: desaturate(skinTone), roughness: 0.7 }));
    const gear = this.own(new THREE.MeshStandardMaterial({ color: desaturate('#3b352c'), roughness: 0.85 }));
    const lamp = this.own(new THREE.MeshStandardMaterial({ color: 0xdfe8ff, emissive: down ? 0x000000 : 0xcfe0ff, emissiveIntensity: 2.2 }));

    const torsoGeo = geo('h-torso', () => new THREE.CapsuleGeometry(0.22, 0.42, 4, 10));
    const headGeo = geo('h-head', () => new THREE.SphereGeometry(0.15, 14, 10));
    const legGeo = geo('h-leg', () => new THREE.CapsuleGeometry(0.095, 0.7, 3, 8).translate(0, -0.44, 0));
    const armGeo = geo('h-arm', () => new THREE.CapsuleGeometry(0.068, 0.48, 3, 8).translate(0, -0.3, 0));
    const packGeo = geo('h-pack', () => new THREE.BoxGeometry(0.32, 0.38, 0.16));
    const lampGeo = geo('h-lamp', () => new THREE.BoxGeometry(0.08, 0.06, 0.07));
    const hoodGeo = geo('h-hood', () => new THREE.SphereGeometry(0.162, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55));

    this.torso = mesh(torsoGeo, jacket, 0, 1.24, 0);
    this.torso.scale.set(1, 1, 0.72);
    const head = mesh(headGeo, skin, 0, 1.66, 0);
    head.scale.set(0.95, 1.08, 1);
    const hood = mesh(hoodGeo, jacket, 0, 1.68, 0.012);
    const pack = mesh(packGeo, gear, 0, 1.27, 0.2);
    const lampMesh = mesh(lampGeo, lamp, 0.1, 1.38, -0.19);
    lampMesh.castShadow = false;

    this.legL.position.set(-0.11, 0.92, 0);
    this.legR.position.set(0.11, 0.92, 0);
    this.legL.add(mesh(legGeo, pants));
    this.legR.add(mesh(legGeo, pants));
    this.armL.position.set(-0.29, 1.45, 0);
    this.armR.position.set(0.29, 1.45, 0);
    this.armL.add(mesh(armGeo, jacket));
    this.armR.add(mesh(armGeo, jacket));
    this.armL.rotation.z = -0.08;
    this.armR.rotation.z = 0.08;

    this.lampGlow = this.own(new THREE.SpriteMaterial({
      map: ctx.textures.glow(), color: 0xcfe0ff, transparent: true, opacity: down ? 0.12 : 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    const glow = new THREE.Sprite(this.lampGlow);
    glow.position.set(0.1, 1.38, -0.24);
    glow.scale.setScalar(0.34);
    this.lampSprite = glow;

    // Focus beam as seen by others: a narrow, hot additive cone ahead of the chest lamp.
    const beamGeo = geo('h-beam', () => new THREE.ConeGeometry(0.32, 6, 12, 1, true).translate(0, -3, 0).rotateX(Math.PI / 2));
    this.beamMaterial = this.own(new THREE.MeshBasicMaterial({ color: 0xfff0c8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.beam = new THREE.Mesh(beamGeo, this.beamMaterial);
    this.beam.position.set(0.1, 1.38, -0.26);
    this.beam.castShadow = false;
    this.beam.visible = false;
    this.heatMaterials = [jacket, pants, skin];

    // Carried flame: a lantern in the right hand plus a warm pool of fake light on the floor.
    this.lantern = createLanternModel(ctx.textures, this.owned);
    this.lantern.group.position.set(0, -0.62, -0.04);
    this.lantern.group.visible = false;
    this.armR.add(this.lantern.group);
    const poolMaterial = this.own(new THREE.SpriteMaterial({ map: ctx.textures.glow(), color: 0xff9a48, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.lanternPool = new THREE.Sprite(poolMaterial);
    this.lanternPool.position.set(0.3, 0.9, -0.1);
    this.lanternPool.scale.setScalar(4.2);
    this.lanternPool.visible = false;
    this.group.add(this.lanternPool);

    this.body.add(this.torso, head, hood, pack, lampMesh, glow, this.beam, this.legL, this.legR, this.armL, this.armR);
    this.group.add(this.body);

    if (down) {
      // Collapsed: lying on the floor, still clearly a person.
      this.body.rotation.x = -1.42;
      this.body.position.set(0, 0.2, 0.2);
    }

    const tagTexture = this.own(ctx.textures.nameTag(player.name, accent, down));
    this.tagMaterial = this.own(new THREE.SpriteMaterial({ map: tagTexture, transparent: true, depthWrite: false, fog: false }));
    this.tag = new THREE.Sprite(this.tagMaterial);
    this.tag.position.set(0, down ? 0.75 : 2.12, 0);
    this.tag.scale.set(1.15, 0.29, 1);
    this.tag.renderOrder = 10;
    this.group.add(this.tag);
  }

  update(player: PlayerState, _now: number, time: number, dt: number, visible: boolean) {
    this.track(player, dt);
    this.group.position.set(player.position.x, player.position.y, player.position.z);
    this.group.rotation.y = player.rotation;
    this.group.visible = visible;
    if (!visible) return;

    // Purge: a soldier holds their equipped weapon (shared model, swapped when it changes).
    const equipped = this.alive ? player.weapon?.equipped : undefined;
    if (equipped !== this.weaponKind) {
      this.weapon?.group.removeFromParent();
      this.weapon = equipped ? createWeaponModel(equipped) : undefined;
      this.weaponKind = equipped;
      if (this.weapon) {
        this.weapon.group.position.set(0.02, -0.6, -0.02);
        this.weapon.group.rotation.set(-Math.PI / 2, 0, 0);
        this.weapon.group.scale.setScalar(1.05);
        this.armR.add(this.weapon.group);
      }
    }
    this.aim += ((this.weapon ? 1 : 0) - this.aim) * Math.min(1, dt * 8);
    const serverNow = this.ctx.serverNow ?? _now;
    const knockedDown = this.alive && (player.knockedUntil ?? 0) > serverNow;
    this.knocked += ((knockedDown ? 1 : 0) - this.knocked) * Math.min(1, dt * (knockedDown ? 14 : 4));

    if (this.alive) {
      this.crouch += ((player.crouching ? 1 : 0) - this.crouch) * Math.min(1, dt * 10);
      const moving = Math.min(1, this.speed / 3.2);
      const swing = Math.sin(this.stride) * 0.62 * moving;
      this.legL.rotation.x = swing - this.crouch * 0.9;
      this.legR.rotation.x = -swing - this.crouch * 0.9;
      this.armL.rotation.x = (-swing * 0.7 + this.crouch * 0.3) * (1 - this.aim) + 1.05 * this.aim;
      this.armR.rotation.x = (swing * 0.7 + this.crouch * 0.3) * (1 - this.aim) + 1.32 * this.aim;
      this.armL.rotation.z = -0.08 - 0.45 * this.aim;
      this.body.position.y = -this.crouch * 0.34 + Math.abs(Math.cos(this.stride)) * 0.035 * moving - this.knocked * 0.75;
      this.body.rotation.x = -this.crouch * 0.22 - this.knocked * 1.25;
      this.torso.scale.y = 1 + Math.sin(time * 2.1 + this.seed * 9) * 0.012;
      const on = player.flashlightOn ?? true;
      this.focus += ((veilOf(player).focusing && on ? 1 : 0) - this.focus) * Math.min(1, dt * 12);
      const base = on ? 0.45 + Math.sin(time * 13 + this.seed * 40) * 0.04 : 0.08;
      this.lampGlow.opacity = base + this.focus * 0.5;
      this.lampGlow.color.setHex(this.focus > 0.5 ? 0xfff1c4 : 0xcfe0ff);
      this.lampSprite.scale.setScalar(0.34 + this.focus * 0.5);
      this.beam.visible = this.focus > 0.02;
      this.beamMaterial.opacity = this.focus * (0.16 + Math.sin(time * 31 + this.seed * 7) * 0.02);
    } else {
      // Downed: the chest lamp gutters faintly so allies can find them in the dark.
      this.lampGlow.opacity = 0.1 + 0.08 * Math.max(0, Math.sin(time * 1.4 + this.seed * 5));
    }
    const carrying = this.alive && !!veilOf(player).lantern;
    this.lantern.group.visible = carrying;
    this.lanternPool.visible = carrying;
    if (carrying) {
      const wind = this.ctx.wind ?? 0;
      const flick = 0.85 + (0.15 + 0.4 * wind) * Math.sin(time * (19 + wind * 14) + this.seed * 30) * Math.sin(time * 7.7);
      this.lantern.sprite.position.set(0.05 * wind * (0.7 + 0.3 * Math.sin(time * 3.1)), 0.1, 0.03 * wind);
      this.lantern.sprite.scale.set(0.7 * (1 + 0.25 * wind), 0.7 * (1 - 0.2 * wind), 1);
      this.lantern.flame.opacity = 0.9 * flick;
      this.lantern.glass.emissiveIntensity = 2.4 * flick;
      (this.lanternPool.material as THREE.SpriteMaterial).opacity = 0.3 * flick;
    }
    // Predator sense: for the Unseen, living humans glow warm.
    const heat = this.alive ? (this.ctx.entityVision ?? 0) : 0;
    for (const m of this.heatMaterials) {
      m.emissive.setRGB(0.95 * heat, 0.42 * heat, 0.16 * heat);
      m.emissiveIntensity = 0.55;
    }

    if (this.tag && this.tagMaterial) {
      const distance = this.ctx.cameraPosition.distanceTo(this.group.position);
      this.tagMaterial.opacity = distance < 11 ? 1 : Math.max(0, 1 - (distance - 11) / 8);
      this.tag.visible = this.tagMaterial.opacity > 0.01;
      this.tag.position.y = (this.alive ? 2.12 - this.crouch * 0.36 : 0.75);
    }
  }
}

export class UnseenAvatar extends Avatar {
  private readonly body = new THREE.Group();
  private readonly head: THREE.Mesh;
  private readonly armL = new THREE.Group();
  private readonly armR = new THREE.Group();
  private readonly legL = new THREE.Group();
  private readonly legR = new THREE.Group();
  private readonly skin: UnseenMaterial;
  private readonly eyeMaterial: THREE.MeshBasicMaterial;
  private readonly eyeGlow: THREE.SpriteMaterial;
  private readonly meshes: THREE.Mesh[] = [];
  private readonly sizzle: THREE.SpriteMaterial;
  private readonly sizzleSprites: THREE.Sprite[] = [];
  private manifest = 0;
  private burn = 0;
  private unveil = 0;
  private lastVeil = 1;
  private burnHold = 0;
  private hitFlare = 0;
  private cling = 0;
  private clingYaw = 0;
  private leap = 0;

  /** Brief shimmer flare (shot hit, photo flash). */
  flare(amount = 1) { this.hitFlare = Math.min(1.5, this.hitFlare + amount); }

  constructor(player: PlayerState, private readonly ctx: AvatarContext) {
    super(player);
    this.skin = createUnseenMaterial(ctx.refraction, ctx.textures.hazeNormal());
    this.own(this.skin.material);
    const material = this.skin.material;

    const torsoGeo = geo('u-torso', () => new THREE.CapsuleGeometry(0.17, 0.62, 4, 12));
    const headGeo = geo('u-head', () => new THREE.SphereGeometry(0.13, 16, 12));
    const limbGeo = geo('u-limb', () => new THREE.CapsuleGeometry(0.052, 0.98, 3, 8).translate(0, -0.54, 0));
    const legGeo = geo('u-leg', () => new THREE.CapsuleGeometry(0.07, 0.92, 3, 8).translate(0, -0.52, 0));
    const clawGeo = geo('u-claw', () => new THREE.ConeGeometry(0.016, 0.24, 5).translate(0, -0.12, 0));
    const eyeGeo = geo('u-eye', () => new THREE.SphereGeometry(0.02, 8, 6));

    const add = (parent: THREE.Object3D, m: THREE.Mesh) => {
      m.castShadow = false;
      this.meshes.push(m);
      parent.add(m);
      return m;
    };

    const torso = add(this.body, new THREE.Mesh(torsoGeo, material));
    torso.position.set(0, 1.5, 0);
    torso.rotation.x = -0.28;
    torso.scale.set(1, 1, 0.7);
    this.head = add(this.body, new THREE.Mesh(headGeo, material));
    this.head.position.set(0, 1.98, -0.2);
    this.head.scale.set(0.82, 1.4, 1);

    this.armL.position.set(-0.25, 1.76, -0.1);
    this.armR.position.set(0.25, 1.76, -0.1);
    this.armL.rotation.z = -0.14;
    this.armR.rotation.z = 0.14;
    for (const arm of [this.armL, this.armR]) {
      add(arm, new THREE.Mesh(limbGeo, material));
      for (let i = 0; i < 3; i++) {
        const claw = add(arm, new THREE.Mesh(clawGeo, material));
        claw.position.set((i - 1) * 0.028, -1.08, -0.01);
        claw.rotation.x = -0.25 + i * 0.05;
      }
      this.body.add(arm);
    }
    this.legL.position.set(-0.1, 1.08, 0.04);
    this.legR.position.set(0.1, 1.08, 0.04);
    add(this.legL, new THREE.Mesh(legGeo, material));
    add(this.legR, new THREE.Mesh(legGeo, material));
    this.body.add(this.legL, this.legR);

    this.eyeMaterial = this.own(new THREE.MeshBasicMaterial({ color: 0xff2440, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(eyeGeo, this.eyeMaterial);
      eye.position.set(side * 0.045, 0.02, -0.12);
      this.head.add(eye);
    }
    this.eyeGlow = this.own(new THREE.SpriteMaterial({ map: ctx.textures.glow(), color: 0xff2440, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    const glow = new THREE.Sprite(this.eyeGlow);
    glow.position.set(0, 0.02, -0.16);
    glow.scale.setScalar(0.32);
    this.head.add(glow);

    // Sizzle: hot, flickering embers that cling to the silhouette while light burns the veil.
    this.sizzle = this.own(new THREE.SpriteMaterial({ map: ctx.textures.glow(), color: 0xff8a3a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    const spots: Array<[number, number, number]> = [[0, 1.55, -0.1], [-0.22, 1.2, 0], [0.2, 1.75, 0], [0.05, 0.75, 0.05]];
    for (const [x, y, z] of spots) {
      const sprite = new THREE.Sprite(this.sizzle);
      sprite.position.set(x, y, z);
      sprite.scale.setScalar(0.5);
      sprite.visible = false;
      this.sizzleSprites.push(sprite);
      this.body.add(sprite);
    }

    this.group.add(this.body);
  }

  update(player: PlayerState, now: number, time: number, dt: number, visible: boolean) {
    this.track(player, dt);
    const serverNow = this.ctx.serverNow ?? now;
    // Wall-cling: hang on the wall at cling height, back to the wall, facing out along its normal.
    const clinging = !!player.cling && player.alive;
    if (player.cling) this.clingYaw = Math.atan2(-player.cling.normal.x, -player.cling.normal.z);
    this.cling += ((clinging ? 1 : 0) - this.cling) * Math.min(1, dt * 9);
    const pouncing = !!player.pounce && serverNow < player.pounce.endsAt;
    this.leap += ((pouncing ? 1 : 0) - this.leap) * Math.min(1, dt * 12);
    const clingDrop = clinging ? Math.min(player.position.y, CLING_HEIGHT) - 1.15 : 0;
    this.group.position.set(player.position.x, clinging ? clingDrop : player.position.y, player.position.z);
    this.group.rotation.y = clinging ? this.clingYaw : player.rotation;
    this.group.visible = visible;
    if (!visible) return;

    const target = unseenManifestTarget(player, serverNow);
    this.manifest += (target - this.manifest) * Math.min(1, dt * (target > this.manifest ? 9 : 2.5));
    const v = veilOf(player);
    const unveiled = (v.unveiledUntil ?? 0) > serverNow;
    this.unveil += ((unveiled ? 1 : 0) - this.unveil) * Math.min(1, dt * 6);
    // Burning: in a beam right now, or the veil just dropped.
    const veil = typeof v.veil === 'number' ? v.veil : 1;
    if (veil < this.lastVeil - 0.0005) this.burnHold = 0.35;
    this.lastVeil = veil;
    this.burnHold = Math.max(0, this.burnHold - dt);
    const burning = !unveiled && ((player.exposedUntil ?? 0) > serverNow || this.burnHold > 0);
    this.burn += ((burning ? 1 : 0) - this.burn) * Math.min(1, dt * (burning ? 10 : 3));

    // Movement and proximity make the haze more noticeable: never fully invisible.
    const moving = Math.min(1, this.speed / 4);
    const distance = this.ctx.cameraPosition.distanceTo(this.group.position);
    const near = distance < 6 ? (6 - distance) / 6 : 0;
    const hunger = Math.max(0, Math.min(1, player.hunger ?? 0));
    const sizzle = 0.6 + 0.4 * Math.sin(time * 47 + this.seed * 9) * Math.sin(time * 19);
    const echoSight = (this.ctx.echoVision ?? 0) * (distance < 18 ? Math.min(1, (18 - distance) / 4) : 0) * 0.55;
    this.hitFlare = Math.max(0, this.hitFlare - dt * 3.5);
    // Clinging the shimmer is held almost perfectly still (nearly invisible); a hit flares it.
    const stillness = 1 - this.cling * 0.7;
    applyUnseenState(this.skin, time, Math.min(1, this.manifest + this.hitFlare * 0.35), (moving * 0.35 + near * 0.3 + hunger * near * 0.35) * stillness + this.burn * 0.9 * sizzle + this.unveil * 1.4 + echoSight + this.hitFlare * 1.6);
    // Rim colour: blood red at rest, ember orange while burning, white-hot cracks when unveiled.
    const rim = this.skin.uniforms.uRimColor.value;
    rim.setRGB(1, 0.16 + this.burn * 0.38 + this.unveil * 0.55, 0.28 - this.burn * 0.12 + this.unveil * 0.3);
    const embers = Math.max(this.burn, this.unveil * 0.7);
    this.sizzle.opacity = embers * (0.35 + 0.35 * sizzle);
    this.sizzle.color.setRGB(1, 0.5 + this.unveil * 0.35, 0.2 + this.unveil * 0.3);
    for (let i = 0; i < this.sizzleSprites.length; i++) {
      const sprite = this.sizzleSprites[i];
      sprite.visible = embers > 0.02;
      if (sprite.visible) sprite.scale.setScalar(0.35 + 0.25 * Math.abs(Math.sin(time * (9 + i * 3) + i)) + this.unveil * 0.25);
    }

    const swing = Math.sin(this.stride * 0.8) * 0.45 * moving * (1 - this.cling);
    const c = this.cling, l = this.leap * (1 - c);
    this.legL.rotation.x = swing * (1 - l) - 0.95 * c - 0.7 * l;
    this.legR.rotation.x = -swing * (1 - l) - 0.75 * c - 0.7 * l;
    this.armL.rotation.x = (-swing * 0.5 + Math.sin(time * 0.9 + this.seed * 7) * 0.08 - 0.12) * (1 - c - l) + 0.2 * c + 1.45 * l;
    this.armR.rotation.x = (swing * 0.5 + Math.sin(time * 0.8 + this.seed * 3) * 0.08 - 0.12) * (1 - c - l) + 0.2 * c + 1.45 * l;
    this.armL.rotation.z = -0.14 - 2.0 * c;
    this.armR.rotation.z = 0.14 + 2.0 * c;
    this.body.position.y = player.crouching && !clinging ? -0.45 : 0;
    this.body.position.z = 0.12 * c;
    this.body.rotation.x = 0.12 * c - 0.55 * l;

    // An occasional, unnatural head twitch.
    const twitch = ((time * 0.31 + this.seed * 5) % 1) < 0.035;
    this.head.rotation.z = twitch ? Math.sin(time * 70) * 0.35 : Math.sin(time * 0.6 + this.seed) * 0.08;
    this.head.rotation.x = Math.sin(time * 0.45 + this.seed * 2) * 0.1 + 0.45 * this.cling;

    // Hunger shows only up close: a red glint in the eyes within ~5 m.
    const hungerEyes = distance < 5 ? hunger * (1 - distance / 5) * 0.85 : 0;
    const eyes = Math.min(1, Math.max((this.manifest - 0.25) / 0.75, hungerEyes, this.unveil));
    this.eyeMaterial.opacity = eyes;
    this.eyeGlow.opacity = eyes * (0.7 + Math.sin(time * 9) * 0.15);
    const castShadow = this.manifest > 0.5;
    if (this.meshes[0].castShadow !== castShadow) for (const m of this.meshes) m.castShadow = castShadow;
  }
}

export function createAvatar(player: PlayerState, ctx: AvatarContext): Avatar {
  return player.role === 'entity' ? new UnseenAvatar(player, ctx) : new HumanAvatar(player, ctx);
}
