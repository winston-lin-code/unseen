/**
 * The Unseen's own hands, seen from behind its eyes. One sculpted hand, skinned to a small skeleton (four
 * joints to a finger), posed from what the body is doing: hanging, crawling, coiled, in flight, landing,
 * tearing. On a wall or ceiling the claws are planted on the real surface, in the world, and stay there
 * until the body has moved on. Everything here is display; nothing waits for it.
 *
 * Space: "view" is camera space in metres (x right, y up, -z ahead). The view model is drawn smaller and
 * nearer by one factor about the eye, so a hand placed on a real wall in view space also looks to be on it.
 */
import * as THREE from 'three';
import { Flesh, type P3 } from './handSculpt';

const HIDE = 0x6b5c60, HIDE_DARK = 0x3f3338, HIDE_TIP = 0x1f181b, HIDE_CORD = 0x82706f, VEIN = 0x34283c, CLAW = 0x9c8d79, CLAW_DARK = 0x4a3f35;

const WRIST: P3 = [0, -0.002, 0.066];
/** Joints of each finger, knuckle to tip; the thumb comes last. */
const DIGITS: readonly (readonly P3[])[] = [
  ...[0, 1, 2, 3].map((i): P3[] => {
    const x = (i - 1.5) * 0.0225, l = [0.9, 1.1, 1, 0.8][i], z = -0.035 - [0.003, 0.008, 0.005, 0][i];
    return [[x, 0.004, z], [x * 1.55, 0.034, z - 0.056 * l], [x * 2, 0.036, z - 0.1 * l], [x * 2.25, 0.019, z - 0.134 * l], [x * 2.35, -0.006, z - 0.152 * l]];
  }),
  [[-0.024, -0.004, 0.026], [-0.046, 0.002, 0.004], [-0.067, 0.006, -0.02], [-0.078, 0.0, -0.045], [-0.081, -0.012, -0.066]],
];
/** Height of the palm over a surface when the claw points rest on it. */
const CLAW_HEIGHT = 0.064;

/**
 * The right hand: too long, too thin, one joint too many. Starved skin sunk between the bones, swollen
 * joints, cords standing off the back, black at the finger ends where the claws have split through.
 */
function clawFlesh(): Flesh {
  const f = new Flesh(), wrist = WRIST;
  for (let i = 0; i < 4; i++) {
    const J = DIGITS[i], [x, , z] = J[0];
    const mid = (a: P3, b: P3): P3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 0.0012, (a[2] + b[2]) / 2];
    // Thick at every joint, thin to the bone between them.
    f.finger([J[0], mid(J[0], J[1]), J[1], mid(J[1], J[2]), J[2], mid(J[2], J[3]), J[3], J[4]], [0.0112, 0.0064, 0.0089, 0.0054, 0.0078, 0.0048, 0.007, 0.0056], HIDE);
    f.finger([mid(J[2], J[3]), J[3], J[4]], [0.0046, 0.0068, 0.0058], HIDE_TIP);
    f.mass([J[0], wrist], [0.0092, 0.0115], HIDE_DARK);
    // Tendon from the wrist over the knuckle and along the first bone.
    f.ridge([[wrist[0] + (i - 1.5) * 0.006, 0.0125, 0.058], [x * 0.7, 0.0155, 0.006], [x, 0.0165, z + 0.002], mid([x, 0.012, z], [J[1][0], J[1][1] + 0.0065, J[1][2]])], [0.0026, 0.0028, 0.0034, 0.0014], HIDE_CORD);
    for (const j of [1, 2]) f.ridge([[J[j][0] - 0.004, J[j][1] + 0.0068, J[j][2]], [J[j][0] + 0.004, J[j][1] + 0.0068, J[j][2]]], [0.0022, 0.0022], HIDE_DARK);
    // Claw: a thick ridged root, then a long hook.
    const T = J[4];
    f.claw([[T[0], T[1] + 0.003, T[2] + 0.004], [T[0] * 1.01, T[1] - 0.014, T[2] - 0.016], [T[0] * 1.01, T[1] - 0.036, T[2] - 0.024], [T[0] * 0.98, T[1] - 0.062, T[2] - 0.021]], [0.0058, 0.0046, 0.0028, 0.0003], CLAW);
    f.claw([[T[0], T[1] + 0.0045, T[2] + 0.002], [T[0] * 1.01, T[1] - 0.0135, T[2] - 0.0195]], [0.0024, 0.0012], CLAW_DARK);
  }
  f.finger(DIGITS[4], [0.0125, 0.0078, 0.0098, 0.0062, 0.0066], HIDE);
  f.claw([[-0.081, -0.009, -0.062], [-0.081, -0.028, -0.084], [-0.076, -0.05, -0.092], [-0.07, -0.068, -0.089]], [0.0062, 0.0046, 0.0026, 0.0003], CLAW);
  f.mass([[-0.02, -0.007, 0.012], wrist], [0.0115, 0.013], HIDE).mass([[0.024, -0.006, 0.004], wrist], [0.0095, 0.012], HIDE_DARK);
  // Veins that wander between the tendons.
  f.ridge([[0.012, 0.0135, -0.018], [0.018, 0.0125, 0.006], [0.009, 0.0135, 0.03], [0.011, 0.0135, 0.062]], [0.0012, 0.0017, 0.0017, 0.0018], VEIN);
  f.ridge([[0.018, 0.0125, 0.006], [0.028, 0.006, 0.02], [0.019, 0.0085, 0.05]], [0.0012, 0.0015, 0.0014], VEIN);
  f.ridge([[-0.012, 0.0135, -0.012], [-0.021, 0.009, 0.014], [-0.012, 0.011, 0.052]], [0.0012, 0.0016, 0.0015], VEIN);
  // Wrist bones, then a forearm that is two bones and little else.
  f.ridge([[0.012, 0.008, 0.074], [0.0125, 0.0085, 0.079]], [0.0085, 0.0085], HIDE);
  f.mass([wrist, [0.01, -0.008, 0.115], [0.025, -0.038, 0.2], [0.05, -0.09, 0.32], [0.07, -0.13, 0.43]], [0.0125, 0.0105, 0.0135, 0.0185, 0.02], HIDE);
  f.mass([[0.013, 0.004, 0.076], [0.026, -0.012, 0.15], [0.046, -0.05, 0.26], [0.082, -0.115, 0.43]], [0.0085, 0.0075, 0.0095, 0.014], HIDE_DARK);
  f.ridge([[0.004, 0.0125, 0.066], [0.011, 0.004, 0.12], [0.022, -0.02, 0.19], [0.045, -0.066, 0.3]], [0.0024, 0.0026, 0.003, 0.0024], HIDE_CORD);
  f.ridge([[0.011, 0.0135, 0.062], [0.021, 0.001, 0.115], [0.027, -0.008, 0.17], [0.05, -0.044, 0.26]], [0.0018, 0.0018, 0.002, 0.0016], VEIN);
  return f;
}

// ---- Skeleton -----------------------------------------------------------------------------------

const PALM = 0, FOREARM = 1, JOINTS = 4, digitBone = (digit: number, joint: number) => 2 + digit * JOINTS + joint;
const BONES = 2 + DIGITS.length * JOINTS;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number, from = 0, to = 1) => { const t = clamp01((x - from) / (to - from)); return t * t * (3 - 2 * t); };

/** Arc length at each joint. */
const ALONG = DIGITS.map((J) => { let s = 0; return J.map((p, i) => (s += i ? Math.hypot(p[0] - J[i - 1][0], p[1] - J[i - 1][1], p[2] - J[i - 1][2]) : 0)); });
/** How far a bend spreads to either side of a joint. */
const KNUCKLE_SOFT = 0.011, JOINT_SOFT = 0.0075;

function onSegment(x: number, y: number, z: number, a: P3, b: P3): { t: number; d: number } {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], t = ((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz), c = clamp01(t);
  return { t, d: Math.hypot(x - a[0] - dx * c, y - a[1] - dy * c, z - a[2] - dz * c) };
}

/** Which bones carry a point of the resting hand: up to four [bone, share] pairs, shares adding to 1. */
export function clawWeights(x: number, y: number, z: number): [number, number][] {
  let digit = 0, nearest = Infinity, s = 0;
  for (let i = 0; i < DIGITS.length; i++) {
    const J = DIGITS[i];
    for (let k = 0; k + 1 < J.length; k++) {
      const { t, d } = onSegment(x, y, z, J[k], J[k + 1]);
      if (d >= nearest) continue;
      const length = ALONG[i][k + 1] - ALONG[i][k];
      // Past either end the axis runs on: claws hang off the last bone, the palm lies behind the first.
      nearest = d; digit = i; s = ALONG[i][k] + length * (k === 0 ? Math.min(1, t) : k + 2 === J.length ? Math.max(0, t) : clamp01(t));
    }
  }
  let palm = Infinity;
  for (const J of DIGITS.slice(0, 4)) palm = Math.min(palm, onSegment(x, y, z, J[0], WRIST).d);
  // The thumb leaves the side of the palm: what is nearer the palm's own bones stays with the palm.
  const own = digit === 4 ? smooth(palm - nearest, -0.006, 0.006) : 1;
  const at = ALONG[digit], past = (k: number) => k >= JOINTS ? 0 : smooth(s, at[k] - (k ? JOINT_SOFT : KNUCKLE_SOFT), at[k] + (k ? JOINT_SOFT : KNUCKLE_SOFT)) * own;
  const out: [number, number][] = [];
  const rest = 1 - past(0), arm = smooth(z, WRIST[2] - 0.006, WRIST[2] + 0.034);
  if (rest * (1 - arm) > 1e-4) out.push([PALM, rest * (1 - arm)]);
  if (rest * arm > 1e-4) out.push([FOREARM, rest * arm]);
  for (let k = 0; k < JOINTS; k++) { const w = past(k) - past(k + 1); if (w > 1e-4) out.push([digitBone(digit, k), w]); }
  out.sort((a, b) => b[1] - a[1]).splice(4);
  const sum = out.reduce((a, b) => a + b[1], 0);
  for (const pair of out) pair[1] /= sum;
  return out;
}

/** The hand meshed and bound to its bones, a little at a time. */
export function* clawMesh(): Generator<void, THREE.BufferGeometry> {
  const geometry = yield* clawFlesh().steps(0.0027, true);
  const p = geometry.getAttribute('position'), index = new Uint8Array(p.count * 4), weight = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) {
    if (i % 256 === 0) yield;
    clawWeights(p.getX(i), p.getY(i), p.getZ(i)).forEach(([bone, w], k) => { index[i * 4 + k] = bone; weight[i * 4 + k] = w; });
  }
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
  geometry.userData.shared = true;
  return geometry;
}

const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
/** Axis each digit closes about: fingers straight down, the thumb across the palm. */
const FLEX = DIGITS.map((J, i) => {
  const d = v3(J[1][0] - J[0][0], i < 4 ? 0 : J[1][1] - J[0][1], J[1][2] - J[0][2]).normalize();
  return d.cross(i < 4 ? v3(0, -1, 0) : v3(0.55, -0.8, -0.2)).normalize();
});
const UP = v3(0, 1, 0);
const ARM_REST = v3(0.07, -0.128, 0.364).normalize();
/** Share of a curl each joint takes, and what it takes to lay an arched finger out straight. */
const CURL = [0.6, 0.95, 0.8, 0.45], STRAIGHT = [0.5, -0.5, -0.5, -0.3];

/** How the fingers are held. Zero is the resting arch. */
export interface Grasp { /** 1 is a fist; below zero opens. */ curl: number; /** 1 lays the fingers out straight. */ flat: number; /** Fan (+) or press together (-). */ fan: number; thumb: number }

class ClawRig {
  readonly group = new THREE.Group();
  readonly skeleton: THREE.Skeleton;
  private readonly bones: THREE.Bone[] = [];
  /** Each digit follows in its own time. */
  private readonly curl = new Float32Array(5);
  private readonly flat = new Float32Array(5);
  private fan = 0;
  private readonly q = new THREE.Quaternion();

  constructor(geometry: THREE.BufferGeometry, skin: THREE.Material, depth: THREE.Material, private readonly side: 1 | -1) {
    for (let i = 0; i < BONES; i++) this.bones.push(new THREE.Bone());
    const inverse: THREE.Matrix4[] = [], set = (bone: number, at: P3, parent?: number, from: P3 = [0, 0, 0]) => {
      this.bones[bone].position.set(at[0] - from[0], at[1] - from[1], at[2] - from[2]);
      if (parent !== undefined) this.bones[parent].add(this.bones[bone]);
      inverse[bone] = new THREE.Matrix4().makeTranslation(-at[0], -at[1], -at[2]);
    };
    set(PALM, [0, 0, 0]); set(FOREARM, WRIST, PALM);
    DIGITS.forEach((J, i) => { for (let k = 0; k < JOINTS; k++) set(digitBone(i, k), J[k], k ? digitBone(i, k - 1) : PALM, k ? J[k - 1] : undefined); });
    this.skeleton = new THREE.Skeleton(this.bones, inverse);
    const mirror = new THREE.Group();
    mirror.scale.x = side;
    mirror.add(this.bones[PALM]);
    // First the depth alone, then the skin: a hand that is half there must not show its own inside.
    [depth, skin].forEach((material, i) => {
      const mesh = new THREE.SkinnedMesh(geometry, material);
      mesh.bind(this.skeleton, new THREE.Matrix4());
      mesh.renderOrder = 20 + i; mesh.frustumCulled = false;
      // An empty bound: nothing here is culled or picked, and the mesh may still be being sculpted.
      mesh.boundingSphere = new THREE.Sphere(); mesh.boundingBox = new THREE.Box3();
      mirror.add(mesh);
    });
    this.group.add(mirror);
  }

  /** `elbow` in the same space as the hand. `tone` is a small unrest per finger. */
  pose(dt: number, grasp: Grasp, tone: readonly number[], elbow: THREE.Vector3, rate: number): void {
    const { bones, q } = this;
    this.fan += (grasp.fan - this.fan) * (1 - Math.exp(-dt * rate));
    for (let i = 0; i < 5; i++) {
      const follow = 1 - Math.exp(-dt * rate * FOLLOW[i]);
      this.curl[i] += ((i === 4 ? grasp.thumb : grasp.curl) - this.curl[i]) * follow;
      this.flat[i] += (grasp.flat - this.flat[i]) * follow;
      const thumb = i === 4, curl = this.curl[i] + tone[i], flat = this.flat[i] * (thumb ? 0.3 : 1);
      for (let k = 0; k < JOINTS; k++) bones[digitBone(i, k)].quaternion.setFromAxisAngle(FLEX[i], Math.max(k ? -0.75 : -0.6, curl * CURL[k] * (thumb ? 0.6 : 1) + flat * STRAIGHT[k]));
      bones[digitBone(i, 0)].quaternion.premultiply(q.setFromAxisAngle(UP, this.fan * (thumb ? 0.5 : (1.5 - i) * 0.2)));
    }
    // The forearm runs to the elbow wherever the hand is.
    const aim = scratch.copy(elbow).sub(this.group.position).applyQuaternion(q.copy(this.group.quaternion).invert());
    aim.x *= this.side;
    aim.x -= WRIST[0]; aim.y -= WRIST[1]; aim.z -= WRIST[2];
    bones[FOREARM].quaternion.setFromUnitVectors(ARM_REST, aim.normalize());
  }
}
const FOLLOW = [1.25, 1, 0.82, 0.68, 0.9];
const scratch = v3();

// ---- Motion -------------------------------------------------------------------------------------

export interface SurfaceContact { /** A point on the surface. */ point: { x: number; y: number; z: number }; /** Out of the surface. */ normal: { x: number; y: number; z: number } }
/** What the local creature's body is doing this frame (from prediction: nothing here is asked of the server). */
export interface CreatureMotion {
  velocity: { x: number; y: number; z: number };
  grip?: SurfaceContact;
  air: boolean;
  leaping: boolean;
  crouch: boolean;
  /** 0..1 */
  stamina: number;
  /** Hand-over-hand count: one hand comes down at every whole number. */
  reaches: number;
  /** In flight: the surface it is about to catch, and in how many seconds. */
  ahead?: SurfaceContact & { seconds: number };
}
/** What just happened to it; `strength` 0..1. */
export type CreatureMoment = 'leap' | 'grip' | 'land' | 'catch';

const GESTURES = { slash: 0.66, windup: 2.1, blackout: 0.95, whisper: 1.1, decoy: 0.55, reveal: 1.5, disturb: 0.6 } as const;
export type ClawGesture = keyof typeof GESTURES;
export const isClawGesture = (g: string): g is ClawGesture => g in GESTURES;
/** Seconds into a windup at which the server lands the blow. */
export const STAB_AT = 1.5;
/** Where in a slash the claws cross the middle of the view. */
const CONTACT = 0.075;

interface Place { at: THREE.Vector3; turn: THREE.Quaternion }
const place = (): Place => ({ at: v3(), turn: new THREE.Quaternion() });
const euler = new THREE.Euler();
const setPlace = (p: Place, x: number, y: number, z: number, rx: number, ry: number, rz: number) => { p.at.set(x, y, z); p.turn.setFromEuler(euler.set(rx, ry, rz)); return p; };
const mixPlace = (a: Place, b: Place, t: number) => { if (t > 0) { a.at.lerp(b.at, Math.min(1, t)); a.turn.slerp(b.turn, Math.min(1, t)); } return a; };
const addGrasp = (g: Grasp, to: Grasp, t: number) => { g.curl += (to.curl - g.curl) * t; g.flat += (to.flat - g.flat) * t; g.fan += (to.fan - g.fan) * t; g.thumb += (to.thumb - g.thumb) * t; };
const REST: Grasp = { curl: 0, flat: 0, fan: 0, thumb: 0 };

interface Hand {
  side: 1 | -1;
  rig: ClawRig;
  place: Place;
  grasp: Grasp;
  tone: number[];
  /** Where it holds the surface, in the world; where it let go; and how far along the next reach is (1 = planted). */
  anchor: THREE.Vector3; from: THREE.Vector3; reach: number; rate: number;
  /** Springs back after taking weight. */
  press: number; pressSpeed: number;
  act?: ClawGesture; actAt: number; held: number;
  shadow: THREE.Mesh;
}

/** Seconds of a reach made while not crawling. */
const SETTLE = 0.17;
/** Part of a hand's cycle it stays planted. */
const PLANTED = 0.4;
const ARM = 0.78;

const PINCH: Grasp = { curl: 0.1, flat: 0.1, fan: 0.5, thumb: 0.1 };
const FIST: Grasp = { curl: 0.85, flat: 0, fan: -0.3, thumb: 0.9 };
const OPEN: Grasp = { curl: -0.12, flat: 0.45, fan: 1, thumb: -0.5 };
const HOOK: Grasp = { curl: 0.28, flat: 0, fan: 0.7, thumb: 0.1 };
const BLADE: Grasp = { curl: 0.02, flat: 0.95, fan: -0.75, thumb: 0.9 };

export class ClawHands {
  readonly root = new THREE.Group();
  private readonly hands: [Hand, Hand];
  private readonly shadowMaterial: THREE.ShaderMaterial;
  private readonly depth: THREE.Material;
  private readonly veil = { uTime: { value: 0 }, uSolid: { value: 0 } };
  /** 0 free .. 1 on the surface. */
  private onSurface = 0;
  private readonly normal = v3(0, 0, 1);
  private readonly surface = v3();
  private sinceLeap = 9;
  private leapt = 0;
  private fromWall = false;
  private held = false;
  private airborne = 0;
  private stride = 0;
  private gait = 0;
  private haste = 0;
  private low = 0;
  private crouch = 0;
  private reaches = 0;
  private slashSide: 1 | -1 = -1;
  // Scratch.
  private readonly eye = v3();
  private readonly toView = new THREE.Quaternion();
  private readonly toWorld = new THREE.Quaternion();
  private readonly n = v3();
  private readonly f = v3();
  private readonly r = v3();
  private readonly a = v3();
  private readonly b = v3();
  private readonly elbow = v3();
  private readonly other = place();
  private readonly basis = new THREE.Matrix4();

  constructor(geometry: THREE.BufferGeometry, private readonly skin: THREE.MeshMatcapMaterial) {
    const depth = skin.clone();
    for (const m of [skin, depth]) { m.transparent = true; veilOver(m, this.veil); }
    depth.colorWrite = false;
    this.shadowMaterial = new THREE.ShaderMaterial({
      uniforms: { uDark: { value: 0 } }, transparent: true, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform float uDark; varying vec2 vUv; void main() { float d = max(0.0, 1.0 - length(vUv)); gl_FragColor = vec4(0.0, 0.0, 0.0, d * d * uDark); }',
    });
    this.depth = depth;
    const plane = new THREE.PlaneGeometry(0.34, 0.4);
    const hand = (side: 1 | -1): Hand => {
      const rig = new ClawRig(geometry, skin, depth, side), shadow = new THREE.Mesh(plane, this.shadowMaterial);
      shadow.renderOrder = 19; shadow.frustumCulled = false; shadow.visible = false;
      this.root.add(rig.group, shadow);
      return { side, rig, shadow, place: place(), grasp: { ...REST }, tone: [0, 0, 0, 0, 0], anchor: v3(), from: v3(), reach: 1, rate: 1 / SETTLE, press: 0, pressSpeed: 0, actAt: 0, held: 0 };
    };
    this.hands = [hand(1), hand(-1)];
    for (const h of this.hands) this.free(h, h.place, 0, 1);
  }

  /** 0 free .. 1 on a surface: what is planted does not sway with the view. */
  get holding(): number { return this.onSurface; }
  /** Side the last slash came from (+1 right). */
  get cutting(): 1 | -1 { return this.slashSide; }

  play(gesture: ClawGesture): void {
    if (gesture === 'slash') this.slashSide = this.slashSide === 1 ? -1 : 1;
    const both = gesture === 'blackout' || gesture === 'reveal' || gesture === 'windup';
    const side = gesture === 'slash' ? this.slashSide : gesture === 'decoy' ? -1 : 1;
    for (const h of this.hands) if (both || h.side === side) { h.act = gesture; h.actAt = 0; h.held = 0; }
  }

  moment(moment: CreatureMoment, strength = 1): void {
    const push = (h: Hand, peak: number) => { h.pressSpeed += peak * Math.E * PRESS_RATE; };
    switch (moment) {
      case 'leap': this.sinceLeap = 0; this.leapt = 1; this.fromWall = this.onSurface > 0.5; break;
      case 'grip':
        this.sinceLeap = 9;
        for (const h of this.hands) {
          // From wherever the hand is in the air to the wall: the last of a reach, one just behind the other.
          h.from.copy(h.place.at).applyQuaternion(this.toWorld).add(this.eye); h.reach = h.side > 0 ? 0.55 : 0.35; h.rate = 1 / 0.12;
          push(h, 0.5 + 0.5 * strength);
        }
        break;
      case 'land': this.sinceLeap = 9; for (const h of this.hands) push(h, strength * (h.side > 0 ? 1 : 0.85)); break;
      case 'catch': {
        // The claws are in something: the hand is stopped there, then has to tear itself free.
        const h = this.hands.reduce((a, b) => (b.act === 'slash' || b.act === 'windup') && (!(a.act === 'slash' || a.act === 'windup') || b.actAt < a.actAt) ? b : a);
        if (h.act === 'windup') { h.held = 0.14; h.actAt = Math.max(h.actAt, STAB_AT + 0.06); }
        else if (h.act === 'slash' && h.actAt < 0.4) h.held = 0.1;
        break;
      }
    }
  }

  /** `eye`, `view`: the camera. `solid` 1 when light or its own will has made it visible. */
  update(dt: number, time: number, eye: THREE.Vector3, view: THREE.Quaternion, body: CreatureMotion | undefined, solid: number, calm: number): void {
    this.eye.copy(eye); this.toWorld.copy(view); this.toView.copy(view).invert();
    this.veil.uTime.value = time;
    // Effort thickens it: a striking hand is easier to see than a resting one.
    solid = Math.max(solid, this.hands.some((h) => h.act) ? 0.55 : 0);
    this.veil.uSolid.value += (solid - this.veil.uSolid.value) * (1 - Math.exp(-dt * (solid > this.veil.uSolid.value ? 9 : 2.5)));
    this.skin.color.setScalar(0.76 + 0.16 * this.veil.uSolid.value);

    const grip = body?.grip, air = !!body?.air, v = body?.velocity, ground = v ? Math.hypot(v.x, v.z) : 0, speed = v ? Math.hypot(v.x, v.y, v.z) : 0;
    const ease = (current: number, target: number, rate: number) => current + (target - current) * (1 - Math.exp(-dt * rate));
    this.sinceLeap += dt;
    const running = grip || air ? 0 : ground;
    this.stride = ease(this.stride, clamp01(running / 4), 9);
    this.haste = ease(this.haste, clamp01((running - 4.2) / 2.2), 7);
    this.crouch = ease(this.crouch, body?.crouch ? 1 : 0, 9);
    this.airborne = ease(this.airborne, air ? 1 : 0, air ? 22 : 15);
    // One swing of both arms for two footfalls of the camera (camera.ts).
    this.gait += running * dt / 4.2;
    this.low = ease(this.low, clamp01((0.3 - (body?.stamina ?? 1)) / 0.3), 4);

    if (grip) {
      // Round a corner or over on to the ceiling: both hands leave the old surface for the new one, one after the other.
      const n = grip.normal;
      if (this.held && this.normal.x * n.x + this.normal.y * n.y + this.normal.z * n.z < 0.5) for (const h of this.hands) { h.from.copy(h.anchor); h.reach = h.side > 0 ? 0 : -0.3; h.rate = 1.3 / SETTLE; }
      this.normal.copy(n as THREE.Vector3); this.surface.copy(grip.point as THREE.Vector3);
    } else if (body?.ahead && body.leaping) { this.normal.copy(body.ahead.normal as THREE.Vector3); this.surface.copy(body.ahead.point as THREE.Vector3); }
    this.held = !!grip;
    // Off a wall the hands stay on it a moment longer: that is the push.
    const pushing = !grip && this.fromWall && this.sinceLeap < 0.085;
    const ahead = !grip && !pushing && body?.leaping && body.ahead ? smooth(0.34 - body.ahead.seconds, 0, 0.24) * smooth(this.sinceLeap, 0.1, 0.22) : 0;
    this.onSurface = grip || pushing ? ease(this.onSurface, 1, 34) : ahead > 0 ? Math.max(ahead, ease(this.onSurface, 0, 20)) : ease(this.onSurface, 0, 16);
    this.frame();
    const away = smooth(this.n.z * -1, 0.2, 0.62);
    const moved = body ? body.reaches - this.reaches : 0;
    this.reaches = body?.reaches ?? 0;
    const crawling = !!grip && speed > 0.5;

    for (const h of this.hands) {
      this.act(h, dt);
      this.free(h, h.place, time, calm);
      if (this.onSurface > 0.002) {
        this.climb(h, !!grip, crawling, moved, v, dt);
        this.hold(h, this.other);
        mixPlace(h.place, this.other, this.onSurface * (1 - away) * (1 - busy(h)));
      }
      this.gesture(h, time, calm);
      // Tired arms shake.
      if (this.low > 0.01 && this.onSurface > 0.2) { const k = this.low * this.low * 0.0022; h.place.at.x += Math.sin(time * 47 + h.side) * k; h.place.at.y += Math.sin(time * 53 + h.side * 2) * k; }
      [h.press, h.pressSpeed] = spring(h.press, h.pressSpeed, dt);
      h.rig.group.position.copy(h.place.at); h.rig.group.quaternion.copy(h.place.turn);
      this.unrest(h, time, calm);
      // Elbows: low and wide at rest, out to the side on a wall.
      const s = h.side, on = this.onSurface * (1 - away);
      this.elbow.set(s * (0.38 + 0.06 * on), -0.5 + 0.06 * on + 0.35 * Math.max(0, h.place.at.y), -0.06 + 0.16 * on);
      h.rig.pose(dt, h.grasp, h.tone, this.elbow, h.act || air ? 34 : 16);
      this.castShadow(h, this.onSurface * (1 - away) * (1 - busy(h)) * (grip ? 1 : 0));
    }
  }

  /** The surface as the eye sees it: its normal, the way the fingers point along it, and to the right. */
  private frame(): void {
    const { n, f, r } = this;
    n.copy(this.normal).applyQuaternion(this.toView);
    // Ahead along the surface; face on to it, up it.
    const into = clamp01(n.z);
    f.set(0, 0, -1).addScaledVector(n, n.z);
    this.a.set(0, 1, 0).addScaledVector(n, -n.y);
    f.addScaledVector(this.a, into * into + 0.02).normalize();
    r.crossVectors(f, n);
    // Under a ceiling that turns over as the view swings up to it; right stays right.
    if (this.normal.y < -0.5 && r.x < 0) r.negate();
  }

  /** Where this hand wants to hold, in view space, `lead` metres ahead along the way it is going. */
  private home(h: Hand, out: THREE.Vector3): THREE.Vector3 {
    const { n, f, r } = this, into = clamp01(n.z), face = into * into;
    // Still in the air, the hands go for it as far as the arms allow.
    const gap = Math.max(-0.52, this.a.copy(this.surface).sub(this.eye).applyQuaternion(this.toView).dot(n));
    out.copy(n).multiplyScalar(gap).addScaledVector(f, 0.47 - 0.51 * face).addScaledVector(r, h.side * (0.16 + 0.1 * face));
    // On a side wall both hands sit a little low; under a ceiling well out in front.
    out.y -= 0.05 * (1 - face) * (1 - Math.abs(n.y));
    if (this.normal.y < -0.5) out.addScaledVector(f, 0.14 * (1 - face)).addScaledVector(r, h.side * 0.07 * (1 - face));
    return out;
  }

  /** Hand over hand: a planted hand stays put in the world, then swings on to its next hold. */
  private climb(h: Hand, gripping: boolean, crawling: boolean, moved: number, v: CreatureMotion['velocity'] | undefined, dt: number): void {
    const { a, b } = this;
    this.home(h, a);
    if (crawling && v) { b.set(v.x, v.y, v.z).applyQuaternion(this.toView); b.addScaledVector(this.n, -b.dot(this.n)); if (b.lengthSq() > 0.01) a.addScaledVector(b.normalize(), 0.3 - 0.18 * clamp01(this.n.z)); }
    a.applyQuaternion(this.toWorld).add(this.eye);
    if (!gripping) { h.anchor.copy(a); h.from.copy(a); h.reach = Math.min(h.reach, 0.5); return; }
    const u = ((this.reaches + (h.side > 0 ? 0 : 1)) / 2) % 1, start = (rate: number) => { h.from.copy(h.anchor); h.reach = 0; h.rate = rate; };
    if (h.reach >= 1) {
      const gap = h.anchor.distanceTo(a), mate = this.hands[h.side > 0 ? 1 : 0];
      if (crawling) { if (u > PLANTED) start(0); }
      else if (gap > 0.42 || (gap > 0.15 && mate.reach >= 1)) start(1 / SETTLE);
    }
    if (h.reach < 1) {
      // Ground covered carries the hand to its next hold, so it lands exactly when the scrape is heard;
      // a body that stops puts it down by itself.
      if (crawling && h.rate === 0) h.reach += moved / 2 / (1 - PLANTED);
      else h.reach += dt * (h.rate || 1 / SETTLE);
      if (crawling && h.rate === 0 && moved > 0 && u < moved / 2 + 1e-4) h.reach = 1;
      if (h.reach >= 1) { h.reach = 1; h.pressSpeed += 0.45 * Math.E * PRESS_RATE; }
      const k = smooth(h.reach);
      h.anchor.copy(h.from).lerp(a, k);
      if (h.reach === 1) h.anchor.copy(a);
    }
  }

  /** The hand on its hold, claw points on the surface. */
  private hold(h: Hand, out: Place): void {
    const { n, f, r, b } = this, lift = h.reach < 1 ? Math.sin(Math.PI * clamp01(h.reach)) : 0;
    out.at.copy(h.anchor).sub(this.eye).applyQuaternion(this.toView);
    // No arm is longer than this, however fast the wall goes by.
    const reach = out.at.length();
    if (reach > ARM) out.at.multiplyScalar(ARM / reach);
    out.at.addScaledVector(n, CLAW_HEIGHT - 0.022 * clamp01(h.press) + lift * 0.075);
    b.copy(f).addScaledVector(r, h.side * 0.24).normalize();
    // Fingers along b, back of the hand out of the surface.
    this.a.crossVectors(b, n).normalize();
    this.basis.makeBasis(this.a, n, b.negate());
    out.turn.setFromRotationMatrix(this.basis);
    out.turn.multiply(tilt.setFromAxisAngle(X, 0.1 + 0.5 * lift));
    const g = h.grasp, on = this.onSurface;
    addGrasp(g, PINCH, on);
    g.curl += on * (0.42 * lift + 0.2 * clamp01(h.press)); g.fan += on * (0.5 * clamp01(h.press) - 0.5 * lift);
  }

  /** Hands in the air or ready at the waist: everything that is not a wall or a deed. */
  private free(h: Hand, out: Place, time: number, calm: number): void {
    const s = h.side, g = h.grasp, stride = this.stride, run = this.haste, low = this.crouch;
    // Breath lifts both hands, one a little behind the other, and hardly at all on the run.
    const breath = Math.sin(time * 1.25 - (s > 0 ? 0 : 0.35)) * (1 - 0.7 * stride), swing = Math.sin(this.gait * Math.PI * 2 + (s > 0 ? 0 : Math.PI)), rise = Math.cos(this.gait * Math.PI * 2 + (s > 0 ? 0 : Math.PI));
    const walk = stride * (1 - run) * calm, lope = run * calm;
    setPlace(out,
      s * (0.27 - 0.03 * run + 0.04 * low) - s * 0.02 * swing * walk - s * 0.06 * swing * lope,
      -0.272 + 0.007 * breath * calm - 0.03 * low + 0.02 * rise * walk + 0.055 * rise * lope - 0.01 * run,
      -0.43 - 0.06 * low - 0.045 * swing * walk - 0.13 * swing * lope,
      0.28 + 0.018 * breath * calm - 0.12 * low - 0.1 * swing * walk - 0.24 * swing * lope + 0.16 * rise * lope,
      s * (0.24 + 0.1 * run), -s * (0.16 + 0.12 * swing * lope));
    Object.assign(g, REST);
    g.curl = 0.06 + 0.05 * breath + 0.12 * stride + walk * 0.08 * swing + lope * (0.16 - 0.22 * swing) - 0.1 * low;
    g.fan = 0.12 - 0.3 * run + 0.5 * low; g.flat = 0.2 * low; g.thumb = 0.04 + 0.06 * breath;

    const t = this.sinceLeap, air = this.airborne;
    if (air > 0.002) {
      // Falling: arms out, claws wide, feeling for something.
      setPlace(this.other, s * 0.3, -0.15 + Math.sin(time * 5.1 + s) * 0.01 * calm, -0.45, 0.42, s * 0.05, -s * 0.34);
      mixPlace(out, this.other, air); addGrasp(g, OPEN, air);
    }
    if (t < 1.4 && this.leapt) {
      // The leap has already gone when this starts: a clench as it does, then both arms thrown after it.
      const coil = smooth(t, -0.02, 0.045) * (1 - smooth(t, 0.06, 0.15)), flung = smooth(t, 0.065, 0.2) * (1 - smooth(t, 0.55, 1.1)) * Math.max(air, 1 - smooth(t, 0.1, 0.3));
      setPlace(this.other, s * 0.2, -0.1 - 0.025 * s, -0.56, 0.02, -s * 0.1, -s * 0.16);
      mixPlace(out, this.other, flung); addGrasp(g, OPEN, flung);
      setPlace(this.other, s * 0.2, -0.29, -0.3, 0.72, s * 0.3, -s * 0.3);
      mixPlace(out, this.other, coil * (this.fromWall ? 0.5 : 1)); addGrasp(g, FIST, coil);
    } else this.leapt = 0;
    // Taking the ground: pressed down and forward with the fingers splayed, and up again.
    const p = Math.max(-0.2, h.press) * (1 - this.onSurface);
    if (Math.abs(p) > 0.002) {
      out.at.y -= 0.075 * p; out.at.z -= 0.05 * p; out.at.x += s * 0.03 * p;
      out.turn.multiply(tilt.setFromAxisAngle(X, -0.3 * p));
      addGrasp(g, OPEN, clamp01(p));
    }
  }

  private act(h: Hand, dt: number): void {
    if (!h.act) return;
    if (h.held > 0) {
      h.held -= dt;
      // Word of a hit comes a little after the cut: the hand is pulled back to where it met the body.
      if (h.act === 'slash') h.actAt += (CONTACT - h.actAt) * (1 - Math.exp(-dt * 45));
      dt *= 0.1;
    }
    h.actAt += dt;
    if (h.actAt >= GESTURES[h.act]) h.act = undefined;
  }

  private gesture(h: Hand, time: number, calm: number): void {
    const s = h.side, o = this.other, g = h.grasp, out = h.place;
    if (!h.act) {
      // The idle hand balances the one that strikes.
      const mate = this.hands[s > 0 ? 1 : 0];
      if (mate.act === 'slash' && this.onSurface < 0.5) { const k = (1 - smooth(mate.actAt, 0.1, 0.5)) * smooth(mate.actAt, -0.02, 0.05); out.at.z += 0.07 * k; out.at.y -= 0.035 * k; out.at.x += s * 0.03 * k; g.curl += 0.3 * k; }
      return;
    }
    const t = h.actAt, k = t / GESTURES[h.act], caught = clamp01(h.held / 0.05);
    switch (h.act) {
      case 'slash': {
        // Up on the very first frame, across and down through the view, past it, and a slower way home.
        const on = smooth(t, -0.03, 0.025) * (1 - smooth(t, 0.3, GESTURES.slash)), cut = smooth(t, -0.035, 0.15), over = smooth(t, 0.12, 0.3);
        const e = cut, arc = Math.sin(Math.PI * e);
        setPlace(o,
          s * (0.32 - 0.46 * e - 0.12 * over), 0.13 - 0.27 * e - 0.14 * over, -0.38 - 0.13 * arc + 0.04 * over,
          0.95 - 1.1 * e - 0.3 * over, s * (-0.15 + 0.75 * e + 0.25 * over), s * (-0.5 + 1.25 * e + 0.35 * over));
        if (caught > 0) { o.at.x += Math.sin(time * 90) * 0.004 * caught * calm; o.at.z -= 0.05 * caught; }
        mixPlace(out, o, on);
        addGrasp(g, HOOK, on); g.curl += on * (-0.3 * (1 - e) + 0.35 * over + 0.45 * caught); g.fan += on * (0.4 - 0.9 * over);
        break;
      }
      case 'windup': {
        const drive = smooth(t, STAB_AT - 0.03, STAB_AT + 0.05), back = smooth(t, STAB_AT + 0.2, GESTURES.windup), draw = smooth(t, 0, 0.42), tense = clamp01(t / STAB_AT) * (1 - drive);
        const on = Math.max(draw, drive) * (1 - back), shake = Math.sin(time * 61 + s) * 0.0032 * tense * tense * calm;
        if (s > 0) {
          // Drawn back beside the jaw, fingers closing into a blade, until the arm can hardly hold it. Then in to the wrist.
          const sunk = smooth(t, STAB_AT + 0.05, STAB_AT + 0.2);
          setPlace(o, 0.25 + 0.035 * tense - 0.2 * drive + shake, -0.06 + 0.05 * tense + 0.01 * drive, -0.34 + 0.07 * tense - 0.3 * drive + 0.03 * sunk, 0.34 + 0.16 * tense - 0.34 * drive, 0.34 - 0.3 * drive, -0.5 - 0.35 * tense - 0.75 * drive - 0.4 * sunk);
          mixPlace(out, o, on); addGrasp(g, BLADE, on); g.curl += on * 0.5 * sunk * (caught > 0 ? 1.4 : 1);
        } else {
          // The other reaches out to take hold, and pulls in as the blow goes past it.
          setPlace(o, -0.17 - 0.02 * tense, -0.17 + 0.03 * tense - shake * 0.6, -0.54 - 0.04 * tense + 0.2 * drive, 0.2, -0.28, 0.35);
          mixPlace(out, o, on * 0.9); addGrasp(g, tense > 0 ? HOOK : FIST, on); g.curl += on * 0.3 * drive;
        }
        break;
      }
      // Both hands rise, open, and close on the light.
      case 'blackout': {
        const up = smooth(t, -0.02, 0.2) * (1 - smooth(t, 0.55, 0.95)), close = smooth(t, 0.2, 0.34);
        setPlace(o, s * (0.17 - 0.05 * close), -0.05 - 0.03 * close, -0.5 + 0.05 * close, 0.95, s * 0.25, s * 0.35);
        mixPlace(out, o, up); addGrasp(g, close > 0.05 ? FIST : OPEN, up); break;
      }
      case 'reveal': {
        const up = smooth(t, -0.02, 0.16) * (1 - smooth(t, 0.95, 1.5));
        setPlace(o, s * (0.34 + Math.sin(time * 71 + s) * 0.003 * calm), 0.02, -0.5, 0.95, -s * 0.1, -s * 0.5);
        mixPlace(out, o, up); addGrasp(g, OPEN, up); g.curl += 0.35 * up; break;
      }
      // Cupped beside the mouth.
      case 'whisper': {
        const up = smooth(t, -0.02, 0.2) * (1 - smooth(t, 0.75, 1.1));
        setPlace(o, 0.12, -0.2, -0.36, 0.75, 1.0, 0.25);
        mixPlace(out, o, up); addGrasp(g, { curl: 0.35, flat: 0, fan: -0.5, thumb: 0.2 }, up); break;
      }
      // Something let go of, into the dark.
      case 'decoy': {
        const up = smooth(k, -0.05, 0.3) * (1 - smooth(k, 0.5, 1)), open = smooth(k, 0.15, 0.35);
        setPlace(o, -0.17, -0.12, -0.5 - 0.1 * open, 0.3 - 0.5 * open, -0.2, 0.9);
        mixPlace(out, o, up); addGrasp(g, open > 0.1 ? OPEN : FIST, up); break;
      }
      // Reaches out, and turns the air like a handle.
      case 'disturb': {
        const up = smooth(k, -0.05, 0.25) * (1 - smooth(k, 0.55, 1)), turn = smooth(k, 0.2, 0.5);
        setPlace(o, 0.17, -0.09, -0.6, 0.3, 0.1, 0.35 - 0.95 * turn);
        mixPlace(out, o, up); addGrasp(g, HOOK, up); g.curl += up * 0.35 * turn; break;
      }
    }
  }

  /** Fingers are never quite still and never quite together; now and then the claws ripple closed, one after another. */
  private unrest(h: Hand, time: number, calm: number): void {
    const s = h.side, quiet = (1 - 0.7 * this.onSurface) * (h.act ? 0.3 : 1) * (1 - 0.6 * this.stride), seed = s > 0 ? 0 : 3.1;
    const beat = (time + seed * 1.3) / (s > 0 ? 7.3 : 9.1), into = (beat - Math.floor(beat)) * (s > 0 ? 7.3 : 9.1);
    for (let i = 0; i < 5; i++) {
      const drift = Math.sin(time * (0.63 + 0.11 * i) + i * 1.9 + seed) * 0.05 + Math.sin(time * (1.37 - 0.09 * i) + i * 2.7 + seed * 2) * 0.03;
      const wave = into - (i === 4 ? 0.3 : i * 0.085), flex = wave > 0 && wave < 0.9 ? Math.sin(Math.PI * Math.min(1, wave / 0.9) ** 0.6) * 0.34 : 0;
      h.tone[i] = (drift + flex) * quiet * (0.5 + 0.5 * calm) + Math.sin(time * 39 + i * 2.3) * 0.02 * this.low * this.onSurface;
    }
  }

  private castShadow(h: Hand, amount: number): void {
    h.shadow.visible = amount > 0.02;
    if (!h.shadow.visible) return;
    const lift = h.reach < 1 ? Math.sin(Math.PI * clamp01(h.reach)) : 0;
    this.shadowMaterial.uniforms.uDark.value = 0.85 * amount;
    // Under the hand, on the surface, towards the fingers.
    h.shadow.position.copy(h.place.at).addScaledVector(this.n, -(CLAW_HEIGHT + lift * 0.075) * 0.7).addScaledVector(this.f, 0.055);
    h.shadow.quaternion.setFromUnitVectors(Z, this.n);
    h.shadow.scale.setScalar(1 + 0.5 * lift);
  }

  dispose(): void {
    for (const h of this.hands) { h.rig.skeleton.dispose(); h.shadow.geometry.dispose(); }
    this.shadowMaterial.dispose(); this.depth.dispose();
  }
}

const X = v3(1, 0, 0), Z = v3(0, 0, 1), tilt = new THREE.Quaternion();
const PRESS_RATE = 15;
/** Critically damped return to zero, in exact steps. */
const spring = (value: number, speed: number, dt: number): [number, number] => {
  const e = Math.exp(-PRESS_RATE * dt), c = speed + PRESS_RATE * value;
  return [(value + c * dt) * e, (speed - PRESS_RATE * c * dt) * e];
};
/** How much a deed takes the hand off the wall. */
const busy = (h: Hand): number => h.act ? smooth(h.actAt, -0.03, 0.04) * (1 - smooth(h.actAt, GESTURES[h.act] - 0.25, GESTURES[h.act])) : 0;

/**
 * Its own body is hardly there to itself either: the skin swims, thins to glass in slow patches and at the
 * edges, and the arm is gone before the elbow. Light makes all of it solid.
 */
function veilOver(material: THREE.MeshMatcapMaterial, uniforms: { uTime: { value: number }; uSolid: { value: number } }): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRest;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uTime; uniform float uSolid; varying vec3 vRest;
float clawHash(vec3 p) { p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float clawNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(clawHash(i), clawHash(i + vec3(1,0,0)), f.x), mix(clawHash(i + vec3(0,1,0)), clawHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(clawHash(i + vec3(0,0,1)), clawHash(i + vec3(1,0,1)), f.x), mix(clawHash(i + vec3(0,1,1)), clawHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`)
      .replace('#include <opaque_fragment>', `
  float thin = 1.0 - uSolid;
  float swim = clawNoise(vRest * vec3(24.0, 24.0, 17.0) + vec3(0.0, uTime * 0.22, -uTime * 0.5));
  float patch_ = smoothstep(0.42, 0.78, swim);
  float edge = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
  // The bend of the light crawls over the skin where it is thinnest.
  float bend = clawNoise(vRest * 90.0 + vec3(uTime * 0.9, 0.0, -uTime * 1.3)) - 0.5;
  outgoingLight *= 1.0 + bend * 0.5 * thin * (0.3 + patch_);
  outgoingLight += vec3(0.05, 0.065, 0.08) * edge * edge * patch_ * thin;
  diffuseColor.a = mix(1.0, 0.95 - 0.58 * patch_ - 0.25 * edge * edge, thin);
  diffuseColor.a *= 1.0 - smoothstep(mix(0.13, 0.26, uSolid), mix(0.37, 0.42, uSolid), vRest.z);
  #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => 'claw-veil';
}
