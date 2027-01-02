/** The living: skinned, clothed figures with a per-player jacket, a distance-matched gait, a chest lamp and a name tag. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PlayerState } from '../../shared/protocol';
import type { WeaponKind } from '../../shared/wave3';
import { Avatar, type AvatarContext, createLanternModel, geo, veilOf } from './avatarBase';
import { createWeaponModel, MUZZLES } from './gunModels';
import { B, BUILDS, HEADS, J, LAMP, SLOTS, type Slot, bodyGeometry, clothTexture, createSkeleton, torchGeometry } from './humanBody';

/** Player colours: the name tag shows them pure, cloth wears them dyed and dirty. */
const JACKETS = ['#c8763a', '#3f8fb5', '#8fae4a', '#b8506e', '#d0b04a', '#7277c8', '#46b39b', '#b8b4aa'];
const TROUSERS = ['#3a4250', '#4a4438', '#33383a', '#52483c', '#3d4a40'];
const SKINS = ['#b88f74', '#94694c', '#c9a489', '#6c4936', '#b3856a', '#523628'];
/** Darkest first: deeper skin tones pick from the front of the list. */
const HAIR = ['#17151a', '#2a1f18', '#3a2a20', '#5a3d26', '#6b6560', '#8a6a42', '#6e3320'];

type V3 = THREE.Vector3;
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number, lo: number, hi: number) => { const t = clamp01((x - lo) / (hi - lo)); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const TAU = Math.PI * 2;

/**
 * The torch is a dozen times too bright at arm's length and would bleach every face to white. A gentle
 * shoulder on the light received (not the colour) keeps dark things dark and faces modelled up close and leaves anything dim untouched.
 */
function softenGlare(shader: { fragmentShader: string }) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
    `{
      const vec3 luma = vec3( 0.2126, 0.7152, 0.0722 );
      float received = dot( outgoingLight, luma ) / max( 0.004, dot( diffuseColor.rgb, luma ) );
      if ( received > 0.3 ) outgoingLight *= pow( received / 0.3, -0.62 );
    }
    #include <opaque_fragment>`);
}

/** World-space hand turn from where the fingers point and where the palm faces. */
function handTurn(fingers: V3, palm: V3, side: number): THREE.Quaternion {
  const y = fingers.clone().normalize().negate(), x = palm.clone().normalize().multiplyScalar(-side);
  x.addScaledVector(y, -x.dot(y)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, v3().crossVectors(x, y)));
}
/** A grip on an object: wrist offset from the object's origin and the hand's turn, both in object space. */
interface Grip { wrist: V3; turn: THREE.Quaternion; curl: number }
function gripAt(point: V3, fingers: V3, palm: V3, side: number, thickness: number, curl: number): Grip {
  const f = fingers.clone().normalize(), n = palm.clone().normalize();
  return { wrist: point.clone().addScaledVector(f, -0.083).addScaledVector(n, -(0.017 + thickness)), turn: handTurn(fingers, palm, side), curl };
}

/** How each gun is carried: its place relative to the chest joint, and where both hands go. */
interface Hold { at: V3; right: Grip; left: Grip; blade: number }
const HOLDS: Record<WeaponKind, Hold> = {
  rifle: {
    at: v3(0.085, 0.12, -0.3), blade: 0.5,
    right: gripAt(v3(0, -0.06, 0.022), v3(0, -0.28, -1), v3(-1, 0, 0), 1, 0.012, 1.25),
    left: gripAt(v3(0, -0.012, -0.31), v3(0.62, 0.05, -0.75), v3(0.1, 1, 0.1), -1, 0.022, 0.95),
  },
  shotgun: {
    at: v3(0.085, 0.12, -0.28), blade: 0.52,
    right: gripAt(v3(0, -0.055, 0.045), v3(0, -0.35, -1), v3(-1, 0, 0), 1, 0.014, 1.25),
    left: gripAt(v3(0, -0.02, -0.35), v3(0.62, 0.05, -0.75), v3(0.1, 1, 0.1), -1, 0.02, 0.95),
  },
  pistol: {
    at: v3(0.02, 0.15, -0.45), blade: 0.08,
    right: gripAt(v3(0, -0.04, 0.02), v3(0, -0.2, -1), v3(-1, 0, 0), 1, 0.01, 1.3),
    left: gripAt(v3(-0.012, -0.055, 0.0), v3(0.35, -0.1, -1), v3(1, 0.25, 0), -1, 0.024, 1.1),
  },
};
const TORCH_GRIP = gripAt(v3(0, 0, 0.012), v3(-0.62, 0.3, -0.72), v3(-0.45, 0.85, 0.35), 1, 0.012, 1.35);
const LANTERN_GRIP = gripAt(v3(), v3(-0.25, -0.75, -0.62), v3(-0.9, 0.1, 0.25), 1, 0.004, 1.45);

/** Remote guns are merged per material once, so a soldier's rifle costs a few draw calls instead of a dozen. */
const gunParts = new Map<WeaponKind, Array<[THREE.BufferGeometry, THREE.Material]>>();
function mergedWeapon(kind: WeaponKind): THREE.Group {
  let parts = gunParts.get(kind);
  if (!parts) {
    const model = createWeaponModel(kind).group, byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
    model.updateMatrixWorld(true);
    model.traverse((o) => {
      const part = o as THREE.Mesh;
      if (!part.isMesh || Array.isArray(part.material)) return;
      const source = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone(), g = new THREE.BufferGeometry();
      const count = source.getAttribute('position').count;
      for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3]] as const) {
        const from = source.getAttribute(name);
        const data = new Float32Array(count * size).fill(name === 'color' ? 1 : 0);
        if (from) for (let i = 0; i < count; i++) for (let c = 0; c < size; c++) data[i * size + c] = from.getComponent(i, c);
        g.setAttribute(name, new THREE.BufferAttribute(data, size));
      }
      g.applyMatrix4(part.matrixWorld);
      source.dispose();
      const list = byMaterial.get(part.material) ?? [];
      list.push(g);
      byMaterial.set(part.material, list);
    });
    parts = [...byMaterial].map(([material, list]) => {
      const merged = mergeGeometries(list)!;
      for (const g of list) g.dispose();
      merged.userData.shared = true;
      const softened = material.clone();
      softened.onBeforeCompile = softenGlare;
      softened.userData.shared = true;
      return [merged, softened];
    });
    gunParts.set(kind, parts);
  }
  const group = new THREE.Group();
  for (const [geometry, material] of parts) {
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = true;
    group.add(m);
  }
  return group;
}

// Scratch space: `update` allocates nothing.
const ONE = new THREE.Quaternion(), X = v3(1, 0, 0);
const euler = new THREE.Euler(), matrix = new THREE.Matrix4();
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qUpper = new THREE.Quaternion(), qLower = new THREE.Quaternion(), qObject = new THREE.Quaternion();
const joint = v3(), reach = v3(), poleOut = v3(), axisX = v3(), axisY = v3(), axisZ = v3(), temp = v3(), pole = v3(), object = v3();
const target = v3(), targetTurn = new THREE.Quaternion(), footTurn = new THREE.Quaternion();
const turnOf = (q: THREE.Quaternion, x: number, y: number, z: number) => q.setFromEuler(euler.set(x, y, z, 'YXZ'));

export class HumanAvatar extends Avatar {
  private readonly body = new THREE.Group();
  /** Flinch left (0..1) and which way the blow went, in body space. */
  private hurt = 0;
  private hurtX = 0;
  private hurtZ = 0;
  private readonly soldier: boolean;
  private readonly bones: THREE.Bone[];
  /** Joint places and turns relative to the avatar, filled from the hips outwards each frame. */
  private readonly at: V3[] = Array.from({ length: 5 }, () => v3());
  private readonly turn: THREE.Quaternion[] = Array.from({ length: 5 }, () => new THREE.Quaternion());
  private readonly tag?: THREE.Sprite;
  private readonly tagMaterial?: THREE.SpriteMaterial;
  private readonly lampGlow: THREE.SpriteMaterial;
  private readonly lampSprite: THREE.Sprite;
  private readonly lampMaterial: THREE.MeshStandardMaterial;
  private readonly beam: THREE.Mesh;
  private readonly beamMaterial: THREE.MeshBasicMaterial;
  private readonly heatMaterials: THREE.MeshStandardMaterial[];
  private readonly torch = new THREE.Group();
  private readonly lantern: ReturnType<typeof createLanternModel>;
  private readonly lanternPool: THREE.Sprite;
  private weapon?: THREE.Group;
  private weaponKind?: WeaponKind;
  private hold = HOLDS.rifle;
  private focus = 0;
  private crouch = 0;
  private aim = 0;
  private knocked = 0;
  private torchUp = 0;
  private carry = 0;
  private phase = 0;
  private going = 0;
  private turning = 0;
  private lastYaw = 0;
  /** Direction of travel in the avatar's own frame (forward is -z). */
  private headingX = 0;
  private headingZ = -1;

  constructor(player: PlayerState, private readonly ctx: AvatarContext, private readonly disguiseId?: string) {
    super(player);
    const accent = JACKETS[Math.floor(this.seed * JACKETS.length) % JACKETS.length];
    const down = !player.alive;
    const soldier = this.soldier = !!player.weapon;
    const pickOf = <T,>(list: readonly T[], salt: number) => list[Math.floor(this.seed * salt) % list.length];
    const style = Math.floor(this.seed * 1543) % HEADS, build = Math.floor(this.seed * 577) % BUILDS;
    const skinIndex = Math.floor(this.seed * 997) % SKINS.length;
    const material = (hex: string, roughness: number, cloth: boolean, dye = false) => {
      const color = new THREE.Color(hex);
      if (dye) color.lerp(new THREE.Color(0x2a2c2e), 0.3).multiplyScalar(0.72);
      if (down) color.lerp(new THREE.Color(0x3a3c3e), 0.45);
      const map = cloth ? clothTexture() : null;
      const made = this.own(new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, vertexColors: true, map, bumpMap: map, bumpScale: 0.7 }));
      made.onBeforeCompile = softenGlare;
      return made;
    };
    const lamp = this.lampMaterial = this.own(new THREE.MeshStandardMaterial({ color: 0xdfe8ff, emissive: down ? 0x000000 : 0xcfe0ff, emissiveIntensity: 2.2 }));
    const materials: Record<Slot, THREE.MeshStandardMaterial> = {
      jacket: material(soldier ? '#46545a' : accent, 0.86, true, !soldier),
      pants: material(soldier ? '#343b40' : pickOf(TROUSERS, 211), 0.92, true),
      skin: material(SKINS[skinIndex], 0.62, false),
      detail: material('#ffffff', 0.78, true),
      hair: soldier ? material(accent, 0.8, true) : material(HAIR[Math.floor(this.seed * 389) % (skinIndex % 2 ? 3 : HAIR.length)], 0.72, false),
      lamp,
    };
    this.heatMaterials = [materials.jacket, materials.pants, materials.skin, materials.hair, materials.detail];

    const skeleton = createSkeleton(build);
    this.bones = skeleton.bones;
    this.own({ dispose: () => skeleton.dispose() });
    const figure = new THREE.Group();
    figure.add(this.bones[0]);
    const geometry = bodyGeometry({ build, style, soldier });
    for (const slot of SLOTS) {
      const part = new THREE.SkinnedMesh(geometry[slot], materials[slot]);
      part.bind(skeleton, matrix.identity());
      // Bounds cover every pose, so culling never needs the bones.
      part.boundingSphere = new THREE.Sphere(v3(0, 0.8, 0), 1.6);
      part.castShadow = slot !== 'lamp';
      figure.add(part);
    }

    this.lampGlow = this.own(new THREE.SpriteMaterial({
      map: ctx.textures.glow(), color: 0xcfe0ff, transparent: true, opacity: down ? 0.12 : 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.lampSprite = new THREE.Sprite(this.lampGlow);
    this.lampSprite.position.set(LAMP.x, LAMP.y, -0.24);
    this.lampSprite.scale.setScalar(0.34);

    // Focus beam as seen by others: a narrow, hot additive cone ahead of the chest lamp.
    const beamGeo = geo('h-beam', () => new THREE.ConeGeometry(0.32, 6, 12, 1, true).translate(0, -3, 0).rotateX(Math.PI / 2));
    this.beamMaterial = this.own(new THREE.MeshBasicMaterial({ color: 0xfff0c8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.beam = new THREE.Mesh(beamGeo, this.beamMaterial);
    this.beam.position.set(LAMP.x, LAMP.y, -0.26);
    this.beam.castShadow = false;
    this.beam.visible = false;

    // Held in the right hand while the light is on and nothing else needs the hand.
    const [housing, lens] = torchGeometry();
    this.torch.add(new THREE.Mesh(housing, materials.detail), new THREE.Mesh(lens, lamp));
    this.torch.visible = false;

    // Carried flame: a lantern in the right hand plus a warm pool of fake light on the floor.
    this.lantern = createLanternModel(ctx.textures, this.owned);
    this.lantern.group.visible = false;
    const poolMaterial = this.own(new THREE.SpriteMaterial({ map: ctx.textures.glow(), color: 0xff9a48, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.lanternPool = new THREE.Sprite(poolMaterial);
    this.lanternPool.position.set(0.3, 0.9, -0.1);
    this.lanternPool.scale.setScalar(4.2);
    this.lanternPool.visible = false;
    this.group.add(this.lanternPool);

    this.body.add(figure, this.lampSprite, this.beam, this.torch, this.lantern.group);
    this.group.add(this.body);

    const tagTexture = this.own(ctx.textures.nameTag(player.name, accent, down));
    this.tagMaterial = this.own(new THREE.SpriteMaterial({ map: tagTexture, transparent: true, depthWrite: false, fog: false }));
    this.tag = new THREE.Sprite(this.tagMaterial);
    this.tag.position.set(0, down ? 0.75 : 2.12, 0);
    this.tag.scale.set(1.15, 0.29, 1);
    this.tag.renderOrder = 10;
    this.group.add(this.tag);

    this.lastYaw = player.rotation;
    this.torchUp = player.flashlightOn ?? true ? 1 : 0;
    if (down) this.poseDowned(); else this.poseStanding(0);
  }

  /** Soldiers are dressed differently, so gaining or losing a loadout rebuilds the figure. */
  matches(player: PlayerState, source?: PlayerState) {
    if (source) return this.disguiseId === source.id && this.name === source.name && this.soldier === !!source.weapon;
    return !this.disguiseId && super.matches(player) && !!player.weapon === this.soldier;
  }

  /** World position of the end of the barrel of the gun they are holding; false when unarmed. */
  muzzleWorld(out: THREE.Vector3): boolean {
    if (!this.weapon || !this.weaponKind) return false;
    this.weapon.updateWorldMatrix(true, false);
    out.set(...MUZZLES[this.weaponKind]).applyMatrix4(this.weapon.matrixWorld);
    return true;
  }

  /** Struck: thrown a little along (x, z) in the world, doubling over the wound, then upright again. */
  flinch(x: number, z: number, amount: number) {
    const c = Math.cos(this.group.rotation.y), s = Math.sin(this.group.rotation.y);
    this.hurt = Math.max(this.hurt, amount);
    this.hurtX = x * c - z * s;
    this.hurtZ = x * s + z * c;
  }

  update(player: PlayerState, _now: number, time: number, dt: number, visible: boolean) {
    this.trackHeading(player, dt);
    this.track(player, dt);
    this.group.position.set(player.position.x, player.position.y, player.position.z);
    this.group.rotation.y = player.rotation;
    this.group.visible = visible;
    this.hurt = Math.max(0, this.hurt - dt * 2.2);
    // Straight in on the first frame, slow out. A body on the floor does not tip over again.
    const reel = this.alive ? this.hurt * this.hurt * (3 - 2 * this.hurt) : 0;
    this.body.rotation.set(this.hurtZ * 0.2 * reel, 0, -this.hurtX * 0.2 * reel);
    this.body.position.set(this.hurtX * 0.09 * reel, -0.03 * reel, this.hurtZ * 0.09 * reel);
    if (!visible) return;

    // Purge: a soldier holds their equipped weapon (shared model, swapped when it changes).
    const equipped = this.alive ? player.weapon?.equipped : undefined;
    if (equipped !== this.weaponKind) {
      this.weapon?.removeFromParent();
      this.weapon = equipped ? mergedWeapon(equipped) : undefined;
      this.weaponKind = equipped;
      if (equipped) this.hold = HOLDS[equipped];
      if (this.weapon) this.body.add(this.weapon);
    }
    const carrying = this.alive && !!veilOf(player).lantern;
    if (this.alive) {
      const serverNow = this.ctx.serverNow ?? _now;
      const knockedDown = (player.knockedUntil ?? 0) > serverNow;
      const on = this.disguiseId !== undefined || (player.flashlightOn ?? true);
      this.knocked += ((knockedDown ? 1 : 0) - this.knocked) * Math.min(1, dt * (knockedDown ? 14 : 4));
      this.aim += ((this.weapon ? 1 : 0) - this.aim) * Math.min(1, dt * 8);
      this.crouch += ((player.crouching ? 1 : 0) - this.crouch) * Math.min(1, dt * 10);
      this.carry += ((carrying ? 1 : 0) - this.carry) * Math.min(1, dt * 9);
      this.torchUp += ((on && !carrying && !this.weapon ? 1 : 0) - this.torchUp) * Math.min(1, dt * 9);
      this.focus += ((veilOf(player).focusing && on ? 1 : 0) - this.focus) * Math.min(1, dt * 12);
      this.poseStanding(time);

      const base = on ? 0.45 + Math.sin(time * 13 + this.seed * 40) * 0.04 : 0.08;
      this.lampGlow.opacity = base + this.focus * 0.5;
      this.lampGlow.color.setHex(this.focus > 0.5 ? 0xfff1c4 : 0xcfe0ff);
      this.lampMaterial.emissiveIntensity = on ? 2.2 : 0.12;
      this.lampSprite.scale.setScalar(0.34 + this.focus * 0.5);
      this.beam.visible = this.focus > 0.02;
      this.beamMaterial.opacity = this.focus * (0.16 + Math.sin(time * 31 + this.seed * 7) * 0.02);
    } else {
      // Downed: the chest lamp gutters faintly so allies can find them in the dark.
      this.lampGlow.opacity = 0.1 + 0.08 * Math.max(0, Math.sin(time * 1.4 + this.seed * 5));
    }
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

  // ---- Motion --------------------------------------------------------------------------------

  /** Metres covered by one full cycle (two steps) at the current speed. */
  private cycleLength() {
    return mix(0.8 + 0.49 * this.speed, 0.75 + 0.35 * this.speed, this.crouch);
  }

  private trackHeading(player: PlayerState, dt: number) {
    const yaw = player.rotation;
    let turned = yaw - this.lastYaw;
    turned -= Math.round(turned / TAU) * TAU;
    this.lastYaw = yaw;
    const dx = this.hasLast ? player.position.x - this.lastX : 0, dz = this.hasLast ? player.position.z - this.lastZ : 0;
    const moved = Math.hypot(dx, dz);
    if (moved < 2) {
      this.phase += moved / this.cycleLength();
      if (moved > 1e-4) {
        const c = Math.cos(yaw), s = Math.sin(yaw), k = Math.min(1, dt * 14);
        this.headingX += ((dx * c - dz * s) / moved - this.headingX) * k;
        this.headingZ += ((dx * s + dz * c) / moved - this.headingZ) * k;
      }
    }
    // Turning on the spot shuffles the feet instead of spinning them.
    const pivot = dt > 0 && this.speed < 0.5 ? Math.min(1, Math.abs(turned) / dt / 2.5) : 0;
    this.turning += (pivot - this.turning) * Math.min(1, dt * 8);
    if (pivot > 0) this.phase += Math.min(0.08, Math.abs(turned) * 0.22);
    if (this.phase > 1000) this.phase -= 1000;
    this.going += (smooth(this.speed, 0.15, 1.3) - this.going) * Math.min(1, dt * 14);
  }

  /** Chains one spine joint onto its parent. */
  private chain(index: number, parent: number, x: number, y: number, z: number) {
    const bone = this.bones[index];
    turnOf(bone.quaternion, x, y, z);
    this.follow(index, parent);
  }
  private follow(index: number, parent: number) {
    const bone = this.bones[index];
    this.at[index].copy(bone.position).applyQuaternion(this.turn[parent]).add(this.at[parent]);
    this.turn[index].copy(this.turn[parent]).multiply(bone.quaternion);
  }
  /** Turns the neck and head so the face points along `want`, whatever the chest is doing. */
  private face(want: THREE.Quaternion) {
    const neck = this.bones[B.neck], head = this.bones[B.head];
    qa.copy(this.turn[B.chest]).invert().multiply(want);
    neck.quaternion.copy(ONE).slerp(qa, 0.45);
    this.follow(B.neck, B.chest);
    head.quaternion.copy(this.turn[B.neck]).invert().multiply(want);
  }

  /**
   * Two-bone reach: puts the end of a limb at `target`, bending towards `pole`; `bend` is -1 for knees
   * and 1 for elbows. The end bone gets `endTurn` in avatar space, eased in by `ease` from following the limb.
   */
  private limb(upper: number, parent: number, a: number, b: number, bend: 1 | -1, endTurn: THREE.Quaternion, ease: number) {
    const upperBone = this.bones[upper], lowerBone = this.bones[upper + 1], endBone = this.bones[upper + 2];
    joint.copy(upperBone.position).applyQuaternion(this.turn[parent]).add(this.at[parent]);
    reach.copy(target).sub(joint);
    const length = Math.min(a + b - 0.002, Math.max(0.12, reach.length()));
    reach.normalize();
    poleOut.copy(pole).addScaledVector(reach, -pole.dot(reach)).normalize();
    const cos = (a * a + length * length - b * b) / (2 * a * length);
    axisY.copy(reach).multiplyScalar(cos).addScaledVector(poleOut, Math.sqrt(Math.max(0, 1 - cos * cos))).negate().normalize();
    axisX.crossVectors(reach, poleOut).multiplyScalar(-bend).normalize();
    axisZ.crossVectors(axisX, axisY);
    qUpper.setFromRotationMatrix(matrix.makeBasis(axisX, axisY, axisZ));
    upperBone.quaternion.copy(this.turn[parent]).invert().multiply(qUpper);
    const knee = Math.PI - Math.acos(Math.max(-1, Math.min(1, (a * a + b * b - length * length) / (2 * a * b))));
    lowerBone.quaternion.setFromAxisAngle(X, bend * knee);
    qLower.copy(qUpper).multiply(lowerBone.quaternion);
    qa.copy(qLower).invert().multiply(endTurn);
    endBone.quaternion.copy(ONE).slerp(qa, ease);
  }

  private curl(hand: number, side: number, amount: number) {
    this.bones[hand + 1].quaternion.setFromAxisAngle(axisZ.set(0, 0, 1), -side * amount * 0.85);
    this.bones[hand + 2].quaternion.setFromAxisAngle(axisZ, -side * amount * 1.15);
  }

  private poseStanding(time: number) {
    const cycle = this.cycleLength(), stance = Math.min(0.62, Math.max(0.26, 0.86 / cycle));
    const go = this.going, step = Math.max(go, this.turning * 0.8), run = smooth(this.speed, 2.6, 5) * go, sprint = smooth(this.speed, 4.3, 5.3) * go;
    const crouch = this.crouch, still = 1 - go, aim = this.aim, down = this.knocked, up = 1 - down;
    const turnPhase = this.phase * TAU, ahead = -this.headingZ;
    const blade = this.hold.blade * aim * (1 - sprint * 0.4);
    const breath = Math.sin(time * mix(1.7, 3.4, run) + this.seed * 9), drift = Math.sin(time * 0.43 + this.seed * 21), glance = Math.sin(time * 0.31 + this.seed * 50) * Math.sin(time * 0.77 + this.seed * 13);

    // Pelvis: rises and falls with the step, sways over the planted foot, turns with the legs.
    const bounce = Math.cos((turnPhase - stance * Math.PI) * 2) * mix(0.014, -0.03, run) * go;
    const hips = this.bones[B.hips], sway = Math.cos(turnPhase - stance * Math.PI);
    const drop = 0.006 + go * mix(0.028, 0.055, run) + crouch * (0.43 - go * 0.11) + aim * 0.02;
    hips.position.set(-sway * 0.02 * go + drift * 0.014 * still, J.hipsY - drop + bounce + breath * 0.0015, crouch * 0.1);
    const lean = ahead * mix(0.03, 0.1, run) * go + sprint * 0.1 * Math.max(0, ahead);
    turnOf(hips.quaternion, -lean * 0.6 - crouch * 0.38, -Math.cos(turnPhase) * mix(0.09, 0.15, run) * go * ahead - blade * 0.4, sway * 0.035 * go - drift * 0.02 * still - this.headingX * 0.05 * go);
    if (down > 0.001) {
      // Knocked flat on the back, knees up.
      hips.position.lerp(temp.set(0, 0.16, 0.05), down);
      hips.quaternion.slerp(turnOf(qa, Math.PI / 2 - 0.12, 0, 0), down);
    }
    this.at[B.hips].copy(hips.position);
    this.turn[B.hips].copy(hips.quaternion);
    const counter = Math.cos(turnPhase) * mix(0.1, 0.17, run) * go * ahead;
    this.chain(B.spine, B.hips, (-lean * 0.7 - crouch * 0.2 + breath * 0.004) * up - down * 0.18 - this.hurt * 0.3 * up, counter - blade * 0.3, (-sway * 0.03 * go + drift * 0.018 * still) * up);
    this.chain(B.chest, B.spine, (-lean * 0.4 - crouch * 0.12 + breath * 0.012) * up - down * 0.22 - this.hurt * 0.26 * up, counter * 0.8 - blade * 0.3, (-sway * 0.012 * go) * up);

    // The face keeps looking ahead, with small living movements.
    turnOf(qObject, (0.02 * breath - 0.03 * sprint + 0.03 * glance * still - 0.05 * aim) * up + down * 1.05, (glance * 0.16 * still + 0.03 * Math.sin(turnPhase) * go) * (1 - aim * 0.8), drift * 0.02 - aim * 0.09 * (this.hold.blade > 0.3 ? 1 : 0));
    this.face(qObject);
    // At close range the borrowed face always rests just a little crooked.
    if (this.disguiseId) this.bones[B.head].rotateZ(.21);

    this.stepLeg(0, stance, cycle, step, run, down);
    this.stepLeg(1, stance, cycle, step, run, down);

    const chestAt = this.at[B.chest], chestTurn = this.turn[B.chest];
    // Chest lamp glow and beam ride the chest but always shine straight ahead.
    temp.set(LAMP.x, LAMP.y - J.chestY, LAMP.z - 0.03).applyQuaternion(chestTurn).add(chestAt);
    this.lampSprite.position.set(temp.x, temp.y, temp.z - 0.02);
    this.beam.position.set(temp.x, temp.y, temp.z - 0.04);

    // Free arms: swing against the legs, elbows closing as the pace picks up.
    const armed = Math.max(aim, 0.0001);
    for (let side = -1; side <= 1; side += 2) {
      const right = side > 0, arm = right ? B.armR : B.armL;
      const swing = (right ? 1 : -1) * Math.cos(turnPhase) * go * (0.3 + 0.7 * Math.abs(ahead));
      const shoulder = 0.04 + crouch * 0.35 - run * 0.16 + swing * mix(0.38, 0.6, run), elbow = 0.22 + drift * 0.03 + 0.12 * go + run * 1.3 + crouch * 0.55 + swing * mix(0.16, 0.3, run);
      const upperX = J.shoulderX * side, out = 0.045 + run * 0.02 + crouch * 0.03;
      target.set(upperX + side * (out - run * 0.05 * Math.max(0, swing)), J.shoulderY - J.chestY - Math.cos(shoulder) * J.upperArm - Math.cos(shoulder + elbow) * J.foreArm, -Math.sin(shoulder) * J.upperArm - Math.sin(shoulder + elbow) * J.foreArm);
      target.applyQuaternion(chestTurn).add(chestAt);
      pole.set(side * 0.25, 0, 1).applyQuaternion(chestTurn);
      let ease = 0, curl = 0.42 + run * 0.55;
      targetTurn.copy(ONE);
      if (right) {
        // Torch hand: raised beside the chest lamp, steady while the body moves.
        const torch = this.torchUp * up;
        if (torch > 0.001) {
          object.set(0.18 + Math.sin(turnPhase) * 0.008 * go, chestAt.y + 0.085 + breath * 0.003 + bounce * 0.3, chestAt.z - 0.33);
          temp.copy(TORCH_GRIP.wrist).add(object);
          target.lerp(temp, torch); pole.lerp(temp.set(0.4, -1, 0.3), torch);
          targetTurn.copy(TORCH_GRIP.turn); ease = torch; curl = mix(curl, TORCH_GRIP.curl, torch);
          this.torch.position.copy(object);
          this.torch.rotation.set(-0.03 + glance * 0.05 * still, glance * 0.08 * still, 0);
        }
        this.torch.visible = torch > 0.6;
        if (this.carry > 0.001) {
          object.set(0.27 + drift * 0.01, chestAt.y - 0.2 - bounce, chestAt.z - 0.3 + swing * 0.03);
          temp.copy(LANTERN_GRIP.wrist).add(object);
          target.lerp(temp, this.carry); pole.lerp(temp.set(0.6, -0.5, 0.8), this.carry);
          targetTurn.copy(LANTERN_GRIP.turn); ease = Math.max(ease * (1 - this.carry), this.carry); curl = mix(curl, LANTERN_GRIP.curl, this.carry);
          // The lantern hangs from the fist by its handle and swings a little.
          this.lantern.group.rotation.set(Math.cos(turnPhase * 2) * 0.09 * go, 0, drift * 0.05 + sway * 0.07 * go);
          this.lantern.group.position.copy(object).add(temp.set(0, -0.245, 0).applyQuaternion(this.lantern.group.quaternion));
        }
      }
      if (this.weapon && aim > 0.001) {
        // The gun is placed against the shoulder; both hands go to it.
        const h = this.hold, low = sprint * (1 - down);
        turnOf(qObject, -0.03 - low * 0.42 + down * 0.45 + breath * 0.006, low * 0.5, -low * 0.15);
        object.copy(h.at).add(chestAt);
        object.y += breath * 0.003 - low * 0.08 + down * 0.16; object.z += low * 0.05 - down * 0.02; object.x += Math.sin(turnPhase) * 0.01 * go + low * 0.03;
        const grip = right ? h.right : h.left;
        temp.copy(grip.wrist).applyQuaternion(qObject).add(object);
        target.lerp(temp, armed); pole.lerp(temp.set(right ? 0.75 : -0.35, -1, 0.25), armed);
        targetTurn.copy(qObject).multiply(grip.turn); ease = armed; curl = mix(curl, grip.curl, armed);
        if (right) { this.weapon.position.copy(object); this.weapon.quaternion.copy(qObject); }
      } else if (down > 0.001) {
        // One hand on the floor, the other thrown up to fend something off.
        if (right) { target.lerp(temp.set(0.16, 0.62, -0.05), down); pole.lerp(temp.set(1, -0.4, 0), down); }
        else { target.lerp(temp.set(-0.46, 0.09, 0.22), down); pole.lerp(temp.set(-0.6, 0.6, 0.6), down); }
        curl = mix(curl, 0.2, down);
      }
      this.limb(arm, B.chest, J.upperArm, J.foreArm, 1, targetTurn, ease);
      this.curl(arm + 2, side, curl);
    }
  }

  /** One leg of the gait. The planted foot moves back exactly as fast as the body moves on. */
  private stepLeg(leg: 0 | 1, stance: number, cycle: number, step: number, run: number, down: number) {
    const side = leg ? 1 : -1, go = this.going, crouch = this.crouch;
    let at = (this.phase + leg * 0.5) % 1;
    const half = stance * cycle * 0.5;
    let along: number, lift = 0, heel: number, toes = 0;
    if (at < stance) {
      at /= stance;
      along = half * (1 - 2 * at);
      heel = smooth(at, 0.5, 1) * mix(0.55, 0.85, run) - (1 - smooth(at, 0, 0.16)) * mix(0.28, 0.1, run);
      toes = Math.max(0, heel);
    } else {
      at = (at - stance) / (1 - stance);
      const swing = at * at * (3 - 2 * at);
      along = half * (2 * swing - 1);
      lift = Math.sin(Math.PI * Math.pow(at, 0.78)) * (mix(0.075, 0.27, run) * (1 - crouch * 0.45));
      heel = mix(mix(0.55, 0.85, run), -mix(0.28, 0.1, run), smooth(at, 0.05, 0.9)) + Math.sin(Math.PI * at) * run * 0.45;
      toes = Math.max(0, heel) * (1 - smooth(at, 0, 0.3));
    }
    const turn = go < 0.02 ? step : 1;
    lift *= turn * step; heel *= go; toes *= go;
    // Standing: weight on both feet; a crouch puts one foot forward with the other heel up; a gun blades the stance.
    const rest = 1 - go, blade = this.aim * this.hold.blade * 2;
    const restZ = (leg ? 0.2 : -0.17) * crouch + (leg ? 0.11 : -0.12) * blade * (1 - crouch) + (leg ? 0.025 : -0.02), restHeel = leg ? crouch * 0.75 : 0;
    const bend = heel + restHeel * rest;
    target.set(side * mix(0.1 + crouch * 0.035 + blade * 0.02, mix(0.085, 0.055, run) + crouch * 0.03, go) + this.headingX * along * go, J.ankleY + lift, restZ * rest + this.headingZ * along * go);
    if (bend > 0) {
      // Rolling over the ball of the foot raises and advances the ankle.
      const s = Math.sin(bend), c = Math.cos(bend), h = J.ankleY - J.toeY;
      target.y += J.toeY - J.ankleY + h * c - J.toeZ * s;
      target.z += J.toeZ - J.toeZ * c - h * s;
    } else target.y -= bend * 0.05;
    toes += restHeel * rest;
    turnOf(footTurn, -bend, -side * mix(0.16, 0.06, go), 0);
    pole.set(side * (0.14 + crouch * 0.12), 0, -1).applyQuaternion(this.turn[B.hips]);
    if (down > 0.001) {
      target.lerp(temp.set(side * 0.15, 0.09, leg ? -0.62 : -0.48), down);
      footTurn.slerp(ONE, down);
      pole.lerp(temp.set(side * 0.25, 1, -0.3), down);
      toes *= 1 - down;
    }
    const thigh = leg ? B.thighR : B.thighL;
    this.limb(thigh, B.hips, J.thigh, J.shin, -1, footTurn, 1);
    this.bones[thigh + 3].quaternion.setFromAxisAngle(X, toes);
  }

  /** Lying face down where they fell: one arm flung past the head, one knee drawn up. */
  private poseDowned() {
    const hips = this.bones[B.hips];
    hips.position.set(0, 0.135, 0.12);
    turnOf(hips.quaternion, -Math.PI / 2, 0, 0);
    hips.quaternion.multiply(turnOf(qa, 0.02, 0.16, 0.05));
    this.at[B.hips].copy(hips.position);
    this.turn[B.hips].copy(hips.quaternion);
    this.chain(B.spine, B.hips, 0.03, -0.08, -0.1);
    this.chain(B.chest, B.spine, 0.02, -0.08, -0.08);
    this.chain(B.neck, B.chest, 0.1, -0.35, 0.05);
    turnOf(this.bones[B.head].quaternion, 0.08, -0.75, 0.1);

    target.set(0.2, 0.085, 0.975); pole.set(0.3, -1, 0);
    this.limb(B.thighR, B.hips, J.thigh, J.shin, -1, turnOf(footTurn, -2.45, -0.4, 0), 1);
    target.set(-0.3, 0.075, 0.5); pole.set(-1, -0.12, -0.35);
    this.limb(B.thighL, B.hips, J.thigh, J.shin, -1, turnOf(footTurn, -2.2, 0.9, 0), 1);
    target.set(0.33, 0.045, -0.84); pole.set(1, 0.1, 0.5);
    this.limb(B.armR, B.chest, J.upperArm, J.foreArm, 1, targetTurn.copy(DOWN_RIGHT), 1);
    target.set(-0.4, 0.05, 0.02); pole.set(-1, 0.25, 0);
    this.limb(B.armL, B.chest, J.upperArm, J.foreArm, 1, targetTurn.copy(DOWN_LEFT), 1);
    this.curl(B.handR, 1, 0.35);
    this.curl(B.handL, -1, 0.55);
    this.lampSprite.position.set(LAMP.x, 0.12, -0.3);
  }
}

const DOWN_RIGHT = handTurn(v3(-0.25, -0.05, -1), v3(0, -1, 0), 1);
const DOWN_LEFT = handTurn(v3(-0.15, -0.05, 1), v3(0.15, 1, 0), -1);
