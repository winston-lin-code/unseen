/**
 * The Unseen. To the living it is next to nothing: a faint bend of the background when it moves or
 * stands within arm's reach. Light tears patches of the real body open; only a dropped veil or its
 * own Reveal shows all of it. Posing is procedural (planted feet, two-bone legs, blended arm poses)
 * and `update` allocates nothing.
 */
import * as THREE from 'three';
import { UNSEEN_HEIGHT } from '../../shared/unseenMove';
import type { PlayerState } from '../../shared/protocol';
import { Avatar, type AvatarContext, veilOf } from './avatarBase';
import { BONE, createUnseenSkeleton, REST, unseenBodyGeometry } from './unseenBody';
import { createUnseenMaterials, setRippleMode, type UnseenMaterials } from './unseenMaterial';

/**
 * How much of the body is torn open for a viewer, from server state. 0 = nothing at all (only the
 * refraction ripple), 1 = the whole creature. Unveiled and Reveal are full; a flare/photo mark
 * leaves ragged patches; an ordinary torch beam opens nothing (it only draws a glassy glint).
 * A focused beam adds its own patches while the veil is actually burning.
 */
export function unseenManifestTarget(player: PlayerState, serverNow: number): number {
  const v = veilOf(player);
  if ((v.unveiledUntil ?? 0) > serverNow || player.revealUntil > serverNow) return 1;
  if (player.markedUntil > serverNow) return 0.42;
  return 0;
}

/** Background bend in metres. Zero (nothing is drawn at all) when still and out of arm's reach. */
export function unseenWarp(speed: number, distance: number, cling: number): number {
  const reach = Math.max(0, Math.min(1, (2.5 - distance) / 1.5));
  const moving = Math.max(0, Math.min(1.35, (speed - 0.15) / 4.2));
  const close = Math.max(0, Math.min(1, (9 - distance) / 7));
  return reach * 0.014 * (1 - cling * 0.9) + moving * (0.035 + 0.04 * close) * (1 - cling * 0.9);
}

/** Sculpted at 2 m; it should have to stoop under a door frame. */
const SCALE = 1.1;
/** Length of the body laid out flat under a ceiling. */
const LAID_OUT = 1.9;
/** Cover while a focused beam is burning the veil, and at the peak of a shot or photo hit. */
const BURN_COVER = 0.44;
const HIT_COVER = 0.52;

const vec = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const between = (a: readonly number[], b: readonly number[]) => vec(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

const UPPER = between(REST.shoulder, REST.elbow).normalize();
const FORE = between(REST.elbow, REST.wrist).normalize();
const HAND = between(REST.wrist, REST.knuckles).normalize();
const THIGH = between(REST.hip, REST.knee), SHIN = between(REST.knee, REST.hock), FOOT = between(REST.hock, REST.ball);
const THIGH_LEN = THIGH.length(), SHIN_LEN = SHIN.length(), FOOT_LEN = FOOT.length();
THIGH.normalize(); SHIN.normalize(); FOOT.normalize();

/** Limb directions in body space for the right side (x mirrors): upper arm, forearm, hand, thigh, shin, foot. */
interface Pose { arm: readonly THREE.Vector3[]; leg: readonly THREE.Vector3[] }
const pose = (...d: THREE.Vector3[]): Pose => { for (const v of d) v.normalize(); return { arm: d.slice(0, 3), leg: d.slice(3) }; };
const HANG = pose(vec(0.24, -0.93, 0.1), vec(0.07, -0.9, -0.42), vec(-0.02, -0.95, -0.3));
const SPRINT = pose(vec(0.36, -0.72, -0.35), vec(0.02, -0.62, -0.78), vec(0, -0.75, -0.65));
const CROUCH = pose(vec(0.42, -0.8, -0.2), vec(-0.1, -0.7, -0.7), vec(0.02, -0.8, -0.55));
/** Back to the wall, limbs splayed, palms flat behind it. */
const CLING = pose(vec(0.86, 0.36, 0.2), vec(0.5, 0.86, 0.1), vec(0.25, 0.96, 0.05), vec(0.86, -0.02, -0.42), vec(0.3, -0.86, 0.4), vec(0.35, -0.75, 0.5));
const LEAP = pose(vec(0.3, 0.14, -0.95), vec(-0.08, 0.1, -1), vec(0, -0.22, -0.97), vec(0.22, -0.66, 0.6), vec(0.05, -0.12, 1), vec(0, -0.4, 0.92));
/** Shown: elbows down, forearms folded inward, claws hooked toward the viewer. */
const MENACE = pose(vec(0.54, -0.85, 0.05), vec(-0.23, -0.2, -0.95), vec(-0.08, -0.14, -1));
const DEAD = pose(vec(0.95, -0.1, -0.5), vec(0.4, 0, -0.9), vec(0.1, -0.05, -1), vec(0.4, -0.1, 0.9), vec(0.2, -0.05, 0.98), vec(0, -0.2, 1));

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => { const t = clamp01(x); return t * t * (3 - 2 * t); };
const ease = (current: number, target: number, rate: number, dt: number) => current + (target - current) * (1 - Math.exp(-rate * dt));
const hash = (n: number) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };

// Scratch (one avatar poses at a time).
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
const hipsQ = new THREE.Quaternion(), spineQ = new THREE.Quaternion(), chestQ = new THREE.Quaternion(), neckQ = new THREE.Quaternion(), headQ = new THREE.Quaternion();
const d0 = vec(0, 0, 0), d1 = vec(0, 0, 0), d2 = vec(0, 0, 0), restDir = vec(0, 0, 0);
const hipAt = vec(0, 0, 0), foot = vec(0, 0, 0), hock = vec(0, 0, 0), knee = vec(0, 0, 0), pole = vec(0, 0, 0), toe = vec(0, 0, 0);

export class UnseenAvatar extends Avatar {
  private readonly body = new THREE.Group();
  private readonly skeleton = createUnseenSkeleton();
  private readonly bones = this.skeleton.bones;
  private readonly skin: UnseenMaterials;
  private readonly flesh: THREE.SkinnedMesh;
  private readonly veilMesh: THREE.SkinnedMesh;
  private manifest = 0;
  private burn = 0;
  private burnHold = 0;
  private lastVeil = 1;
  private glint = 0;
  private hitFlare = 0;
  private cling = 0;
  private clingYaw = 0;
  /** 0 upright .. 1 spread under a ceiling. */
  private flat = 0;
  private leap = 0;
  private crouch = 0;
  private menace = 0;
  private fall = 0;
  private gait = 0;
  private travelled = 0;
  private velX = 0;
  private velZ = 0;
  private prevX = 0;
  private prevZ = 0;
  private placed = false;
  private headYaw = 0;
  private headRoll = 0;
  private headPitch = 0;
  /** Frames left in which the (invisible) meshes are still submitted, so shaders compile up front. */
  private warm = 3;

  /** Something struck it (bullet, photo flash): patches tear open and close again within a second. */
  flare(amount = 1) { this.hitFlare = Math.min(1.3, this.hitFlare + amount); }

  constructor(player: PlayerState, private readonly ctx: AvatarContext) {
    super(player);
    this.skin = createUnseenMaterials(ctx.refraction);
    this.own(this.skin.flesh);
    this.own(this.skin.veil);
    this.own(this.skeleton);
    const geometry = unseenBodyGeometry();
    this.flesh = new THREE.SkinnedMesh(geometry, this.skin.flesh);
    this.veilMesh = new THREE.SkinnedMesh(geometry, this.skin.veil);
    const identity = new THREE.Matrix4();
    for (const mesh of [this.flesh, this.veilMesh]) {
      mesh.bind(this.skeleton, identity);
      // Any pose fits; skips three's per-vertex bound of the skinned pose.
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.1, 0), 2.3);
      mesh.castShadow = false;
    }
    this.body.scale.setScalar(SCALE);
    this.body.add(this.bones[0], this.flesh, this.veilMesh);
    this.group.add(this.body);
  }

  update(player: PlayerState, now: number, time: number, dt: number, visible: boolean) {
    this.track(player, dt);
    const serverNow = this.ctx.serverNow ?? now;
    // Clinging: back to the wall, facing out along its normal; under a ceiling the same pose laid flat, face down.
    const clinging = !!player.cling && player.alive;
    const overhead = clinging && player.cling!.normal.y < 0;
    if (player.cling) this.clingYaw = overhead ? player.rotation : Math.atan2(-player.cling.normal.x, -player.cling.normal.z);
    this.flat = ease(this.flat, overhead ? 1 : 0, 10, dt);
    this.cling = ease(this.cling, clinging ? 1 : 0, 9, dt);
    const pouncing = !!player.leaping && player.alive;
    this.leap = ease(this.leap, pouncing ? 1 : 0, 13, dt);
    this.crouch = ease(this.crouch, player.crouching && !clinging ? 1 : 0, 8, dt);
    const yaw = clinging ? this.clingYaw : player.rotation;
    const flat = smooth(this.flat), half = LAID_OUT / 2 * flat;
    this.group.position.set(player.position.x + Math.sin(yaw) * half, player.position.y + (UNSEEN_HEIGHT - 0.3) * flat, player.position.z + Math.cos(yaw) * half);
    this.group.rotation.set(-Math.PI / 2 * flat, yaw, 0, 'YXZ');
    this.group.visible = visible;
    this.trackVelocity(player, yaw, dt);

    // --- What the light has opened -------------------------------------------------------------
    const target = player.alive ? unseenManifestTarget(player, serverNow) : 1;
    this.manifest = ease(this.manifest, target, target > this.manifest ? 9 : 3, dt);
    const v = veilOf(player);
    const veil = typeof v.veil === 'number' ? v.veil : 1;
    if (veil < this.lastVeil - 0.0005) this.burnHold = 0.35;
    this.lastVeil = veil;
    this.burnHold = Math.max(0, this.burnHold - dt);
    this.burn = ease(this.burn, target < 1 && this.burnHold > 0 ? 1 : 0, this.burnHold > 0 ? 10 : 3.5, dt);
    this.hitFlare = Math.max(0, this.hitFlare - dt * 1.5);
    const exposed = (player.exposedUntil ?? 0) > serverNow;
    this.glint = ease(this.glint, exposed ? 1 : 0, exposed ? 9 : 3.5, dt);
    this.menace = ease(this.menace, (target === 1 || !!player.stabAt) && player.alive ? 1 : 0, 5, dt);
    this.fall = player.alive ? 0 : Math.min(1, this.fall + dt * 1.3);
    if (!visible) return;

    const flicker = 0.9 + 0.1 * Math.sin(time * 23 + this.seed * 9) * Math.sin(time * 9.7);
    const cover = Math.max(this.manifest, smooth(this.hitFlare) * HIT_COVER, this.burn * BURN_COVER * flicker);
    const distance = this.ctx.cameraPosition.distanceTo(this.group.position) - 0.4;
    const u = this.skin.uniforms;
    u.uTime.value = time;
    u.uCover.value = cover > 0.985 ? 1 : cover;
    u.uBurn.value = this.burn;
    u.uWarp.value = unseenWarp(this.speed, distance, this.cling) + (this.burn + smooth(this.hitFlare)) * 0.02;
    u.uGlint.value = this.glint * 0.24 + this.burn * 0.15;
    u.uEcho.value = (this.ctx.echoVision ?? 0) * clamp01((18 - distance) / 4) * 0.5;
    setRippleMode(this.skin);
    // Nothing to show means nothing is drawn: no pass, no outline, no cost.
    const warming = this.warm > 0;
    if (warming) this.warm--;
    this.flesh.visible = warming || cover > 0.01;
    this.veilMesh.visible = warming || (cover < 0.985 && (u.uWarp.value > 0.0015 || u.uGlint.value > 0.01 || u.uEcho.value > 0.01));
    this.flesh.castShadow = cover > 0.9;
    if (this.flesh.visible || this.veilMesh.visible) this.pose(time, dt);
  }

  /** Smoothed velocity in body space (x right, z back) and distance walked. */
  private trackVelocity(player: PlayerState, yaw: number, dt: number) {
    const { x, z } = player.position;
    if (!this.placed) { this.prevX = x; this.prevZ = z; this.placed = true; }
    let mx = x - this.prevX, mz = z - this.prevZ;
    this.prevX = x; this.prevZ = z;
    this.travelled = Math.hypot(mx, mz);
    if (this.travelled > 2) { mx = 0; mz = 0; this.travelled = 0; }
    if (dt <= 0) return;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    this.velX = ease(this.velX, (mx * c - mz * s) / dt, 10, dt);
    this.velZ = ease(this.velZ, (mx * s + mz * c) / dt, 10, dt);
  }

  private pose(time: number, dt: number) {
    const b = this.bones;
    const cling = smooth(this.cling), leap = smooth(this.leap) * (1 - cling), fall = smooth(this.fall);
    const ground = (1 - cling) * (1 - leap) * (1 - fall);
    const moving = clamp01(this.speed / 1.2) * ground;
    const sprint = smooth((this.speed - 3) / 2.6) * ground;
    const crouch = this.crouch * ground;
    const menace = this.menace * ground;
    const breath = Math.sin(time * 1.15 + this.seed * 6);

    // Long strides: the cadence follows the ground actually covered, so planted feet do not skate.
    const stride = 1.15 + 0.2 * Math.min(6, this.speed) - 0.35 * crouch;
    this.gait = (this.gait + this.travelled / SCALE / stride) % 1;
    const swing = Math.sin(this.gait * Math.PI * 2);

    // Trunk: hunched at rest, low and level at speed, reared up when it shows itself.
    const lean = (0.34 + 0.5 * sprint + 0.42 * crouch - 0.06 * menace + 0.04 * moving) * ground + 0.95 * leap - 0.12 * cling + 1.25 * fall;
    const bob = Math.abs(Math.cos(this.gait * Math.PI * 2)) * 0.035 * moving;
    b[0].position.set(
      0.018 * swing * moving,
      REST.hips[1] - (0.03 + 0.1 * sprint + 0.4 * crouch - 0.035 * menace) * ground - 0.03 * leap - bob - 0.86 * fall + 0.004 * breath,
      REST.hips[2] + 0.1 * sprint + 0.09 * crouch + 0.05 * cling,
    );
    hipsQ.setFromEuler(euler.set(-lean * 0.55, swing * 0.13 * moving, 0.06 * swing * moving));
    spineQ.setFromEuler(euler.set(-lean * 0.85, 0, 0.03 * breath * (1 - moving)));
    chestQ.setFromEuler(euler.set(-lean * 1.1 - 0.02 * breath, -swing * 0.17 * moving, 0));
    this.local(0, qb.identity(), hipsQ);
    this.local(BONE.spine, hipsQ, spineQ);
    this.local(BONE.chest, spineQ, chestQ);

    // Head: always on the prey. It drifts over slowly, holds too long, then slips a few degrees.
    const beat = time * 0.27 + this.seed * 11, step = Math.floor(beat);
    const rollTarget = (hash(step + this.seed) - 0.5) * (0.75 + 0.5 * menace);
    const yawTarget = (hash(step + 31.7) - 0.5) * 0.7 * (1 - sprint) * (1 - 0.8 * menace);
    const slip = beat - step < 0.06 ? 9 : 0.7;
    this.headRoll = ease(this.headRoll, rollTarget * (1 - 0.7 * leap), slip, dt);
    this.headYaw = ease(this.headYaw, yawTarget, slip * 0.8, dt);
    this.headPitch = ease(this.headPitch, 0.1 * sprint + 0.22 * cling - 0.08 * menace - 0.12 * leap, 5, dt);
    const tremor = menace * 0.012 * Math.sin(time * 41);
    headQ.setFromEuler(euler.set(-this.headPitch - 0.9 * fall, this.headYaw + tremor, this.headRoll));
    neckQ.copy(chestQ).slerp(headQ, 0.45);
    this.local(BONE.neck, chestQ, neckQ);
    this.local(BONE.head, neckQ, headQ);
    const jaw = 0.05 + 0.03 * breath + menace * (0.5 + 0.06 * Math.sin(time * 7.3)) + 0.55 * leap + 0.12 * sprint + 0.3 * fall;
    // A staggered inhale lifts the rib cage before the jaw catches up.
    const inhale = Math.pow(.5 + .5 * breath, 3) * (1 - fall);
    b[BONE.chest].scale.set(1+.039*inhale,1,1+.052*inhale);
    const click = Math.pow(Math.max(0,Math.sin(time*2.36+this.seed*8)),14)*(1-fall);
    b[BONE.jaw].quaternion.setFromEuler(euler.set(-jaw-.108*click,.07*click,.035*inhale));

    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      this.poseArm(side, time, swing * side, moving, sprint, crouch, menace, cling, leap, fall);
      this.poseLeg(side, stride, moving, sprint, crouch, cling, leap, fall);
    }
  }

  private poseArm(side: number, time: number, swing: number, moving: number, sprint: number, crouch: number, menace: number, cling: number, leap: number, fall: number) {
    const base = side < 0 ? BONE.armL : BONE.armR;
    d0.copy(HANG.arm[0]); d1.copy(HANG.arm[1]); d2.copy(HANG.arm[2]);
    this.blend(CROUCH.arm, crouch); this.blend(SPRINT.arm, sprint); this.blend(MENACE.arm, menace * (1 - 0.5 * sprint));
    // One wrist rises while the other hangs loose. Wall and leap poses still take over.
    const stalk = menace * (1 - sprint) * side * (.23 + .12 * Math.sin(time * 2 + this.seed * 8));
    d0.z -= stalk * .6;
    d1.y += stalk * 1.55;
    d2.y += stalk;
    // Arms swing against the legs; long, loose, a little out of time with each other.
    const reach = swing * moving * (0.22 + 0.3 * sprint) * (1 - 0.6 * menace) + 0.035 * Math.sin(time * (0.8 + 0.13 * side) + this.seed * 5);
    d0.z += reach; d1.z += reach * 1.25; d2.z += reach * 1.1;
    d0.y += Math.abs(reach) * 0.2;
    this.blend(CLING.arm, cling); this.blend(LEAP.arm, leap); this.blend(DEAD.arm, fall);
    d0.x *= side; d1.x *= side; d2.x *= side;
    this.aim(qa, UPPER, d0, side); this.local(base, chestQ, qa);
    this.aim(qb, FORE, d1, side); this.local(base + 1, qa, qb);
    this.aim(qa, HAND, d2, side); this.local(base + 2, qb, qa);
    // Fingers work slowly, never quite together; hooked when it shows itself.
    const curl = 0.12 + 0.1 * Math.sin(time * 0.9 + side + this.seed * 4) + 0.4 * menace + 0.25 * sprint - 0.3 * cling - 0.25 * leap;
    this.bones[base + 3].quaternion.setFromEuler(euler.set(-curl, 0, 0));
  }

  private poseLeg(side: number, stride: number, moving: number, sprint: number, crouch: number, cling: number, leap: number, fall: number) {
    const base = side < 0 ? BONE.legL : BONE.legR;
    const hips = this.bones[0].position;
    hipAt.set(side * REST.hip[0], REST.hip[1] - REST.hips[1], REST.hip[2] - REST.hips[2]).applyQuaternion(hipsQ).add(hips);
    // Foot path: on the ground it moves back exactly as fast as the body moves forward.
    const phase = (this.gait + (side < 0 ? 0 : 0.5)) % 1;
    const duty = 0.62 - 0.2 * sprint;
    const reach = stride * duty * 0.5;
    let along: number, lift = 0;
    if (phase < duty) along = 1 - (phase / duty) * 2;
    else { const t = (phase - duty) / (1 - duty); along = -Math.cos(t * Math.PI); lift = Math.sin(t * Math.PI); }
    const speed = Math.hypot(this.velX, this.velZ) || 1;
    const dx = (this.velX / speed) * moving, dz = (this.velZ / speed) * moving;
    foot.set(
      side * (REST.ball[0] + 0.05 * crouch - 0.03 * moving) + dx * along * reach,
      REST.ball[1] + lift * (0.13 + 0.16 * sprint) * moving,
      REST.ball[2] + dz * along * reach + (side < 0 ? -0.05 : 0.07) * (1 - moving),
    );
    // Heel rides up as the foot trails and folds through the swing.
    const roll = (Math.max(0, -along) * 0.45 + lift * 0.35) * moving;
    const cr = Math.cos(roll), sr = Math.sin(roll);
    hock.set(0, -FOOT.y * cr + FOOT.z * sr, -FOOT.z * cr - FOOT.y * sr).multiplyScalar(FOOT_LEN);
    // Rolling forward carries the hock up and over the ball of the foot.
    if (roll > 0) hock.set(0, FOOT_LEN * Math.sin(Math.atan2(-FOOT.y, -FOOT.z) + roll), FOOT_LEN * Math.cos(Math.atan2(-FOOT.y, -FOOT.z) + roll));
    hock.add(foot);
    // Two-bone leg, knee forward and slightly out.
    d0.copy(hock).sub(hipAt);
    const dist = Math.max(0.12, Math.min(THIGH_LEN + SHIN_LEN - 0.004, d0.length()));
    d0.normalize();
    hock.copy(hipAt).addScaledVector(d0, dist);
    const cosine = Math.max(-1, Math.min(1, (THIGH_LEN * THIGH_LEN + dist * dist - SHIN_LEN * SHIN_LEN) / (2 * THIGH_LEN * dist)));
    pole.set(side * (0.12 + 0.35 * crouch), 0.1, -1);
    pole.addScaledVector(d0, -pole.dot(d0)).normalize();
    knee.copy(hipAt).addScaledVector(d0, THIGH_LEN * cosine).addScaledVector(pole, THIGH_LEN * Math.sqrt(1 - cosine * cosine));
    d0.copy(knee).sub(hipAt).normalize();
    d1.copy(hock).sub(knee).normalize();
    d2.copy(foot).sub(hock).normalize();
    d0.x *= side; d1.x *= side; d2.x *= side;
    this.blend(CLING.leg, cling); this.blend(LEAP.leg, leap); this.blend(DEAD.leg, fall);
    d0.x *= side; d1.x *= side; d2.x *= side;
    this.aim(qa, THIGH, d0, side); this.local(base, hipsQ, qa);
    this.aim(qb, SHIN, d1, side); this.local(base + 1, qa, qb);
    this.aim(qa, FOOT, d2, side); this.local(base + 2, qb, qa);
    // Toes stay flat on the floor, droop in the air, grip on the wall.
    toe.set(-(0.5 * lift * moving + 1.1 * leap + 0.75 * cling + 1.2 * fall), 0, 0);
    qb.setFromEuler(euler.set(toe.x, side * -0.12, 0));
    this.local(base + 3, qa, qb);
  }

  private blend(to: readonly THREE.Vector3[], amount: number) {
    if (amount < 0.001) return;
    d0.lerp(to[0], amount); d1.lerp(to[1], amount); d2.lerp(to[2], amount);
  }

  /** Orientation (body space) that carries a bone's rest direction onto `dir` (normalised here). */
  private aim(out: THREE.Quaternion, rest: THREE.Vector3, dir: THREE.Vector3, side: number) {
    restDir.set(rest.x * side, rest.y, rest.z);
    out.setFromUnitVectors(restDir, dir.normalize());
  }

  /** Bone rotation relative to its parent, both given in body space. */
  private local(bone: number, parent: THREE.Quaternion, own: THREE.Quaternion) {
    this.bones[bone].quaternion.copy(parent).invert().multiply(own);
  }
}
