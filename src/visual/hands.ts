/**
 * First-person hands: a torch hand and a tool hand for the living, claws for the Unseen, and the
 * hands on Purge guns. Each hand is one merged, vertex-coloured mesh (one draw call). Everything
 * hangs from the camera at a reduced scale, which looks the same but keeps it out of nearby walls.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ToolKind, WeaponKind } from '../../shared/wave3';
import type { TextureLibrary } from './textures';
import { Flesh, wrapHand, type GripOptions, type HandColors, type P3 } from './handSculpt';

const SKIN = 0xb98d70, SKIN_DARK = 0x9a7159, SLEEVE = 0x3a4450, CUFF = 0x2a323b;
const HIDE = 0x6b5c60, HIDE_DARK = 0x3f3338, HIDE_TIP = 0x1f181b, HIDE_CORD = 0x82706f, VEIN = 0x34283c, CLAW = 0x9c8d79, CLAW_DARK = 0x4a3f35;

/** Collects coloured primitives and merges them into one geometry. */
class Sculpt {
  private readonly parts: (THREE.BufferGeometry | Generator<void, THREE.BufferGeometry>)[] = [];

  add(geometry: THREE.BufferGeometry, color: number, at: P3 = [0, 0, 0], rot: P3 = [0, 0, 0], scale: P3 = [1, 1, 1]): this {
    geometry.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(...scale)));
    const c = new THREE.Color(color), n = geometry.getAttribute('position').count, colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b; }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.parts.push(geometry);
    return this;
  }
  /** A sculpted hand, ready-coloured, meshed when the parts are put together. */
  flesh(flesh: Flesh, cell?: number): this { this.parts.push(flesh.steps(cell)); return this; }
  box(w: number, h: number, d: number, color: number, at: P3, rot?: P3) { return this.add(new THREE.BoxGeometry(w, h, d), color, at, rot); }
  ball(r: number, color: number, at: P3, scale?: P3) { return this.add(new THREE.SphereGeometry(r, 10, 7), color, at, undefined, scale); }
  /** Cylinder along z. */
  rod(r0: number, r1: number, length: number, color: number, at: P3) { return this.add(new THREE.CylinderGeometry(r0, r1, length, 14).rotateX(Math.PI / 2), color, at); }
  /** Cylinder along y. */
  post(r: number, length: number, color: number, at: P3) { return this.add(new THREE.CylinderGeometry(r, r, length, 12), color, at); }
  /** Tapered tube through the points, rounded at every joint. */
  chain(points: readonly P3[], radii: readonly number[], color: number): this {
    this.ball(radii[0], color, points[0]);
    for (let i = 0; i + 1 < points.length; i++) {
      const a = new THREE.Vector3(...points[i]), b = new THREE.Vector3(...points[i + 1]);
      const tube = new THREE.CylinderGeometry(radii[i + 1], radii[i], a.distanceTo(b), 12, 1, true);
      const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      tube.applyMatrix4(new THREE.Matrix4().compose(a.add(b).multiplyScalar(0.5), turn, new THREE.Vector3(1, 1, 1)));
      this.add(tube, color);
      this.ball(radii[i + 1], color, points[i + 1]);
    }
    return this;
  }
  *steps(): Generator<void, THREE.BufferGeometry> {
    const made: THREE.BufferGeometry[] = [];
    for (const p of this.parts) made.push(p instanceof THREE.BufferGeometry ? p : yield* p);
    const parts = made.map((p) => (p.index ? p.toNonIndexed() : p)), merged = mergeGeometries(parts)!;
    for (const p of made) p.dispose();
    merged.userData.shared = true;
    return merged;
  }
}

const BARE: HandColors = { skin: SKIN, dark: SKIN_DARK, nail: 0xd9b7a2 };
/** Soldiers wear gloves: worn tan with a hard guard over the knuckles. */
const GLOVED: HandColors = { skin: 0x7c7566, dark: 0x5a554a, guard: 0x3a3935 };

/** Adds a hand wrapped round something, with its sleeve. */
function grip(s: Sculpt, o: GripOptions): Sculpt {
  const flesh = new Flesh(), wrist = wrapHand(flesh, o);
  s.flesh(flesh);
  forearm(s, wrist, o.elbow, o.colors);
  return s;
}

/** Wrist into cuff and sleeve, turned as one piece: a rolled hem, then cloth with a few soft folds. */
function forearm(s: Sculpt, wrist: P3, elbow: P3, colors: HandColors): void {
  const a = new THREE.Vector3(...wrist), axis = new THREE.Vector3(...elbow).sub(a), length = axis.length(), turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize());
  const part = (color: number, profile: [number, number][]) => {
    const g = new THREE.LatheGeometry(profile.map(([t, r]) => new THREE.Vector2(r, t * length)), 18);
    s.add(g.applyMatrix4(new THREE.Matrix4().compose(a, turn, new THREE.Vector3(1, 1, 1))), color);
  };
  part(colors.dark, [[-0.02, 0.012], [0, 0.0185], [0.1, 0.021], [0.16, 0.022]]);
  part(CUFF, [[0.1, 0.021], [0.092, 0.027], [0.1, 0.0302], [0.115, 0.031], [0.2, 0.0318], [0.208, 0.0305], [0.21, 0.028]]);
  part(SLEEVE, Array.from({ length: 22 }, (_, i) => { const t = 0.2 + i / 21 * 0.8; return [t, 0.0315 + 0.017 * (t - 0.2) / 0.8 + 0.0011 * Math.sin(t * 47) * Math.sin(t * 19 + 1)] as [number, number]; }));
}

/** Relaxed open left hand. */
function openHand(s: Sculpt): void {
  const f = new Flesh(), wrist: P3 = [0, -0.004, 0.052];
  for (let i = 0; i < 4; i++) {
    const x = (1.5 - i) * 0.0192, l = [0.88, 1, 0.94, 0.76][i], r = [0.0092, 0.0096, 0.0092, 0.008][i], knuckle: P3 = [x, 0.001, -0.036 + 0.004 * Math.abs(i - 1)];
    const tip: P3 = [x * 1.16, -0.036, -0.036 - 0.077 * l];
    f.finger([knuckle, [x * 1.12, 0.005, -0.036 - 0.041 * l], [x * 1.18, -0.013, -0.036 - 0.065 * l], tip], [r * 1.1, r, r * 0.92, r * 0.78], SKIN);
    f.mass([knuckle, wrist], [r * 1.1, 0.0165], SKIN).ridge([[x, 0.0105, -0.034], [x * 0.35, 0.01, 0.04]], [0.0024, 0.001], SKIN_DARK);
    f.claw([[tip[0], tip[1] + 0.0065, tip[2] - 0.0045], [tip[0], tip[1] + 0.001, tip[2] - 0.0065]], [0.0042, 0.0038], BARE.nail!);
  }
  f.mass([[0.026, -0.007, 0.012], wrist], [0.014, 0.018], SKIN).mass([[-0.028, -0.006, -0.006], wrist], [0.012, 0.018], SKIN_DARK);
  f.finger([[0.028, -0.006, 0.014], [0.049, -0.015, -0.014], [0.049, -0.026, -0.036], [0.044, -0.035, -0.054]], [0.0125, 0.0112, 0.01, 0.0082], SKIN);
  s.flesh(f);
  forearm(s, wrist, [-0.06, -0.12, 0.36], BARE);
}

/**
 * The Unseen's right hand: too long, too thin, one joint too many. Starved skin sunk between the
 * bones, swollen joints, cords standing off the back, black at the finger ends where the claws
 * have split through.
 */
function clawHand(s: Sculpt): void {
  const f = new Flesh(), wrist: P3 = [0, -0.002, 0.066];
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.0225, l = [0.9, 1.1, 1, 0.8][i], z = -0.035 - [0.003, 0.008, 0.005, 0][i];
    const J: P3[] = [[x, 0.004, z], [x * 1.55, 0.034, z - 0.056 * l], [x * 2, 0.036, z - 0.1 * l], [x * 2.25, 0.019, z - 0.134 * l], [x * 2.35, -0.006, z - 0.152 * l]];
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
  f.finger([[-0.024, -0.004, 0.026], [-0.046, 0.002, 0.004], [-0.067, 0.006, -0.02], [-0.078, 0.0, -0.045], [-0.081, -0.012, -0.066]], [0.0125, 0.0078, 0.0098, 0.0062, 0.0066], HIDE);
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
  s.flesh(f, 0.0027);
}

function torchModel(s: Sculpt): void {
  s.rod(0.019, 0.019, 0.17, 0x24272b, [0, 0, 0]);
  for (let i = 0; i < 5; i++) s.rod(0.0205, 0.0205, 0.006, 0x121416, [0, 0, 0.05 - i * 0.02]);
  s.rod(0.02, 0.034, 0.045, 0x30343a, [0, 0, -0.107]);
  s.rod(0.036, 0.036, 0.022, 0x454b52, [0, 0, -0.14]);
  s.rod(0.021, 0.021, 0.014, 0x454b52, [0, 0, 0.09]);
  s.box(0.011, 0.006, 0.022, 0xa53a2c, [0, 0.021, -0.066]);
}

type Held = ToolKind | 'flare' | 'radio';
const TILT: P3 = [-0.35, 0, 0];
/** Tools stand on the origin and face the player's back. */
const TOOL_SCULPTS: Record<Held, (s: Sculpt) => void> = {
  camera: (s) => {
    s.box(0.13, 0.078, 0.05, 0x23262a, [0, 0.05, 0]).box(0.132, 0.02, 0.052, 0x8a8f94, [0, 0.082, 0]);
    s.rod(0.027, 0.03, 0.045, 0x15171a, [0.008, 0.045, -0.045]).box(0.036, 0.022, 0.022, 0xd8dde0, [-0.036, 0.1, -0.006]);
    s.box(0.034, 0.024, 0.003, 0x0c0e10, [0.004, 0.07, 0.0265]).box(0.06, 0.03, 0.003, 0x5c7f8c, [0.004, 0.036, 0.0265]).ball(0.007, 0xb03a2c, [0.045, 0.095, 0]);
  },
  scanner: (s) => {
    s.box(0.078, 0.125, 0.03, 0x3b4430, [0, 0.07, 0], TILT).box(0.06, 0.052, 0.004, 0x9fe6b0, [0, 0.09, 0.022], TILT).box(0.05, 0.004, 0.003, 0x24402c, [0, 0.092, 0.0245], TILT);
    for (let i = 0; i < 3; i++) s.box(0.012, 0.01, 0.006, i ? 0x1c2118 : 0xb4542c, [(i - 1) * 0.02, 0.043, 0.007 + 0.017], TILT);
    s.chain([[0.028, 0.12, -0.02], [0.032, 0.21, -0.055]], [0.0035, 0.0022], 0x8a8f94).ball(0.005, 0xb4542c, [0.032, 0.212, -0.056]);
  },
  medkit: (s) => {
    s.box(0.13, 0.085, 0.055, 0xd9d4c8, [0, 0.05, 0]).box(0.132, 0.008, 0.057, 0x8e8a80, [0, 0.076, 0]);
    s.box(0.045, 0.014, 0.003, 0xb02a26, [0, 0.042, 0.0285]).box(0.014, 0.045, 0.003, 0xb02a26, [0, 0.042, 0.0285]);
    s.chain([[-0.03, 0.09, 0], [-0.024, 0.112, 0], [0.024, 0.112, 0], [0.03, 0.09, 0]], [0.004, 0.004, 0.004, 0.004], 0x4a4a48);
  },
  battery: (s) => { for (const x of [-0.021, 0.021]) s.post(0.019, 0.1, 0x23262a, [x, 0.055, 0]).post(0.0195, 0.03, 0xc58a2c, [x, 0.09, 0]).post(0.007, 0.01, 0xb9bdc0, [x, 0.11, 0]); },
  radio: (s) => {
    s.box(0.062, 0.128, 0.034, 0x2b2f2c, [0, 0.055, 0]).box(0.054, 0.02, 0.036, 0x1a1d1b, [0, 0.112, 0]);
    for (let i = 0; i < 6; i++) s.box(0.04, 0.0032, 0.002, 0x121413, [0, 0.03 + i * 0.0068, 0.0175]);
    s.box(0.034, 0.018, 0.002, 0x7d8a6a, [0, 0.088, 0.0175]).box(0.009, 0.045, 0.018, 0xb4542c, [-0.034, 0.06, 0]);
    s.post(0.0075, 0.016, 0x121413, [0.018, 0.128, 0]).chain([[-0.018, 0.12, 0], [-0.018, 0.15, 0], [-0.019, 0.25, -0.004]], [0.0085, 0.0065, 0.0045], 0x161817);
  },
  flare: (s) => { s.post(0.012, 0.2, 0xb8352a, [0, 0.07, 0]).post(0.0125, 0.03, 0xe8dcc8, [0, 0.175, 0]); },
};
const HELD = Object.keys(TOOL_SCULPTS) as Held[];

const cache = new Map<string, THREE.BufferGeometry>();
function sculpted(key: string, make: (s: Sculpt) => void): THREE.BufferGeometry {
  const made = cache.get(key);
  if (made) return made;
  const g = new THREE.BufferGeometry();
  cache.set(key, g);
  waiting.push((function* () { const s = new Sculpt(); make(s); const built = yield* s.steps(); g.copy(built); built.dispose(); })());
  if (typeof window === 'undefined') finishHands();
  else if (waiting.length === 1) window.setTimeout(sculptNext, SCULPT_GAP_MS);
  return g;
}
/**
 * Sculpting every hand takes about a second, so they are made one after another once the page is up,
 * a few milliseconds at a time: the queue may still be running when a quick player's round starts.
 * Until then a hand is simply empty.
 */
const waiting: Generator<void, void>[] = [];
const SCULPT_GAP_MS = 10, SCULPT_SLICE_MS = 5;
function sculptNext(): void {
  const until = performance.now() + SCULPT_SLICE_MS;
  while (waiting.length && performance.now() < until) if (waiting[0].next().done) waiting.shift();
  if (waiting.length) window.setTimeout(sculptNext, SCULPT_GAP_MS);
}
/** Make whatever is still waiting, now. */
export function finishHands(): void { for (const job of waiting.splice(0)) while (!job.next().done) { /* to the end */ } }

const unit = (x: number, y: number, z: number): P3 => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; };
/** Where a left hand is in a gun's own space: holding it steady, on the magazine or a shell, or working the action. */
export type GunHand = 'fire' | 'support' | 'mag' | 'action';
/** Hands on a Purge gun, in the gun's own space (forward -z). Fore-ends are held from below on the left. */
export function gunHandGeometry(kind: WeaponKind, hand: GunHand): THREE.BufferGeometry {
  // The pump is worked by the hand that holds it.
  if (kind === 'shotgun' && hand === 'action') hand = 'support';
  return sculpted(`gun-${kind}-${hand}`, (s) => {
    const colors = GLOVED, fore = (y: number, z: number, r: number, elbow: P3): GripOptions => ({ at: [0, y, z], out: unit(-0.86, -0.5, 0), along: [0, 0, 1], ahead: unit(0.5, -0.86, 0), hw: r, hd: r, elbow, colors, close: 0.7, wrist: [0.03, 0.072, -0.02], thumb: [[-r * 0.98, y + r * 0.62, z + 0.012], [-r * 0.92, y + r * 0.92, z - 0.016], [-r * 0.86, y + r * 0.95, z - 0.04]] });
    if (kind === 'pistol') {
      const along = unit(0, -1, 0.3), ahead = unit(0, -0.3, -1);
      if (hand === 'fire') grip(s, { at: [0, -0.046, 0.012], out: [1, 0, 0], along, ahead, hw: 0.0158, hd: 0.0245, elbow: [0.1, -0.23, 0.36], colors, index: [[0.0245, -0.0115, -0.031], [0.0155, -0.0145, -0.05], [0.0005, -0.0155, -0.0545]], thumb: [[-0.019, -0.004, 0.026], [-0.0245, 0.0035, -0.001], [-0.0235, 0.0065, -0.024]] });
      // Wrapped over the firing hand's fingers, thumb forward along the frame.
      else if (hand === 'support') grip(s, { at: [-0.0035, -0.058, 0.0035], out: [-1, 0, 0], along, ahead: unit(0.1, -0.3, -1), hw: 0.0265, hd: 0.041, elbow: [-0.22, -0.25, 0.25], colors, close: 0.62, thumb: [[-0.0335, -0.021, 0.006], [-0.0295, -0.0125, -0.028], [-0.0245, -0.0105, -0.053]] });
      // Under the magazine: fingers along its left side, heel below the floor plate.
      else if (hand === 'mag') grip(s, { at: [0, -0.108, 0.026], out: [-1, 0, 0], along: unit(0, -0.42, 0.9), ahead: unit(0, -0.9, -0.42), hw: 0.0125, hd: 0.019, elbow: [-0.17, -0.27, 0.2], colors, close: 0.5 });
      // Over the back of the slide.
      else grip(s, { at: [0, 0.037, 0.008], out: unit(-0.35, 0.94, 0), along: unit(0.1, 0, 1), ahead: unit(0.94, 0.35, 0), hw: 0.0185, hd: 0.0165, elbow: [-0.24, -0.06, 0.24], colors, close: 0.6 });
    } else if (kind === 'rifle') {
      if (hand === 'fire') grip(s, { at: [0, -0.082, 0.0205], out: [1, 0, 0], along: unit(0, -1, 0.34), ahead: unit(0, -0.34, -1), hw: 0.0185, hd: 0.0255, elbow: [0.1, -0.25, 0.37], colors, index: [[0.0275, -0.041, -0.021], [0.0165, -0.0435, -0.045], [0.0005, -0.0445, -0.0535]], thumb: [[-0.017, -0.033, 0.034], [-0.0265, -0.03, 0.008], [-0.0265, -0.032, -0.014]] });
      else if (hand === 'support') grip(s, fore(0.03, -0.35, 0.03, [-0.2, -0.27, -0.02]));
      else if (hand === 'mag') grip(s, { at: [0, -0.122, -0.143], out: [-1, 0, 0], along: unit(0, -1, -0.2), ahead: unit(0, 0.2, -1), hw: 0.0145, hd: 0.0325, elbow: [-0.19, -0.3, 0.12], colors });
      else grip(s, { at: [-0.014, 0.052, 0.072], out: unit(-0.3, 0.95, 0), along: unit(1, 0, 0.1), ahead: unit(0, 0.1, -1), hw: 0.007, hd: 0.0085, elbow: [-0.24, -0.1, 0.3], colors, close: 0.7 });
    } else if (hand === 'fire') grip(s, { at: [0, -0.028, 0.064], out: unit(0.97, 0.2, 0), along: unit(0, -0.52, 0.85), ahead: unit(0, -0.85, -0.52), hw: 0.0215, hd: 0.0315, wrist: [0.022, 0.062, -0.044], elbow: [0.12, -0.24, 0.42], colors, index: [[0.0265, -0.041, 0.008], [0.0165, -0.0455, -0.026], [0.0005, -0.0465, -0.0475]], thumb: [[-0.008, 0.032, 0.085], [-0.0255, 0.027, 0.058], [-0.0295, 0.013, 0.036]] });
    else if (hand === 'support') grip(s, fore(0.011, -0.385, 0.0275, [-0.2, -0.27, -0.06]));
    // A shell pinched between thumb and fingers, held up to the gate under the receiver.
    else grip(s, { at: [0, -0.05, -0.112], out: unit(0.3, -0.95, 0), along: [0, 0, 1], ahead: unit(0.95, 0.3, 0), hw: 0.0105, hd: 0.0105, wrist: [0.03, 0.072, -0.02], elbow: [0.14, -0.5, 0.26], colors, close: 0.7 });
  });
}
export function shellGeometry(): THREE.BufferGeometry {
  return sculpted('shell', (s) => { s.rod(0.0098, 0.0098, 0.05, 0x9a2f26, [0, -0.05, -0.125]).rod(0.0104, 0.0104, 0.014, 0xb98a3c, [0, -0.05, -0.096]); });
}

let softMatcap: THREE.Texture | null | undefined;
/** Flat, soft shading: a hard one draws an outline round every knuckle and the hand turns into a mannequin's. */
export function skinMatcap(): THREE.Texture | null {
  if (softMatcap !== undefined) return softMatcap;
  const c = typeof document === 'undefined' ? undefined : document.createElement('canvas');
  const g = c?.getContext('2d');
  if (!c || !g) return (softMatcap = null);
  c.width = c.height = 128;
  g.fillStyle = '#565250'; g.fillRect(0, 0, 128, 128);
  const body = g.createRadialGradient(52, 34, 6, 64, 62, 72);
  body.addColorStop(0, '#d2cbc4'); body.addColorStop(0.45, '#a59d97'); body.addColorStop(0.8, '#77706c'); body.addColorStop(1, '#565250');
  g.fillStyle = body; g.fillRect(0, 0, 128, 128);
  softMatcap = new THREE.CanvasTexture(c);
  softMatcap.colorSpace = THREE.SRGBColorSpace;
  return softMatcap;
}

const GESTURE_SECONDS = { slash: 0.42, throw: 0.5, scan: 1.3, tool: 0.8, toggle: 0.18, blackout: 0.95, whisper: 1.1, decoy: 0.55, reveal: 1.5, disturb: 0.6 } as const;
export type HandGesture = keyof typeof GESTURE_SECONDS;

export interface HandsState {
  mode: 'none' | 'torch' | 'lantern' | 'carry' | 'claws';
  tool?: ToolKind;
  /** Torch output 0..1, and how far it is pushed into a focused beam. */
  light: number;
  focus: number;
  cling: boolean;
  /** Walkie-talkie raised to the mouth; `live` once it is really sending. */
  radio?: 'held' | 'live';
}

const SCALE = 0.42;
/** Eases 0 to 1 to 0 with a fast start: every gesture answers the key press at once. */
export function gestureArc(t: number, peak = 0.3): number {
  if (!(t > 0) || t >= 1) return 0;
  const k = t < peak ? t / peak : 1 - (t - peak) / (1 - peak);
  return k * k * (3 - 2 * k);
}

/** A right hand on a bar running away from the player (along z), fingers closing underneath. */
const RIGHT_BAR = { out: [0.97, 0.24, 0] as P3, along: [0, 0, 1] as P3, ahead: [0.24, -0.97, 0] as P3, wrist: [0.034, 0.074, -0.012] as P3 };

export class HandsView {
  readonly root = new THREE.Group();
  private readonly right = new THREE.Group();
  private readonly left = new THREE.Group();
  private readonly material: THREE.MeshMatcapMaterial;
  private readonly glow: THREE.Sprite;
  private readonly flareGlow: THREE.Sprite;
  private readonly radioLamp: THREE.Sprite;
  private talk = 0;
  private readonly torchHand: THREE.Mesh;
  private readonly bareRight: THREE.Mesh;
  private readonly openLeft: THREE.Mesh;
  private readonly openRight: THREE.Mesh;
  private readonly toolLeft: THREE.Mesh;
  private readonly claws: THREE.Mesh[];
  private readonly tools = new Map<Held, THREE.Mesh>();
  private mode: HandsState['mode'] = 'none';
  private raise = 0;
  private gesture?: HandGesture;
  private gestureAt = 0;
  private slashSide = -1;
  private bob = 0;
  private swayX = 0;
  private swayY = 0;
  private lastYaw = 0;
  private lastPitch = 0;
  private hasLast = false;

  constructor(textures: TextureLibrary) {
    this.material = new THREE.MeshMatcapMaterial({ matcap: skinMatcap(), vertexColors: true, fog: false });
    const mesh = (parent: THREE.Group, geometry: THREE.BufferGeometry, mirror = false) => {
      const m = new THREE.Mesh(geometry, this.material);
      m.renderOrder = 21; m.frustumCulled = false; m.visible = false;
      if (mirror) m.scale.x = -1;
      parent.add(m);
      return m;
    };
    this.torchHand = mesh(this.right, sculpted('torch-hand', (s) => { torchModel(s); grip(s, { at: [0, 0, 0.002], ...RIGHT_BAR, hw: 0.0205, hd: 0.0205, elbow: [0.12, -0.16, 0.42], colors: BARE }); }));
    this.bareRight = mesh(this.right, sculpted('bare-right', (s) => { grip(s, { at: [0, 0, 0], ...RIGHT_BAR, along: unit(0.48, 0, 0.88), out: unit(0.88, 0, -0.48), hw: 0.008, hd: 0.009, elbow: [0.14, -0.1, 0.4], colors: BARE }); }));
    this.toolLeft = mesh(this.left, sculpted('tool-hand', (s) => { grip(s, { at: [0, 0.012, 0], out: unit(-0.9, 0, 0.44), along: [0, -1, 0], ahead: unit(-0.44, 0, -0.9), hw: 0.026, hd: 0.022, elbow: [-0.1, -0.2, 0.3], colors: BARE }); }));
    this.openLeft = mesh(this.left, sculpted('open-hand', openHand));
    this.openRight = mesh(this.right, sculpted('open-hand', openHand), true);
    this.claws = [mesh(this.right, sculpted('claw', clawHand)), mesh(this.left, sculpted('claw', clawHand), true)];
    for (const kind of HELD) { const m = mesh(this.left, sculpted(`tool-${kind}`, TOOL_SCULPTS[kind])); m.position.y = 0.015; this.tools.set(kind, m); }
    const sprite = (parent: THREE.Group, color: number, y: number, z: number, size: number) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: textures.glow(), color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      s.position.set(0, y, z); s.scale.setScalar(size); s.renderOrder = 22; s.visible = false;
      parent.add(s);
      return s;
    };
    this.glow = sprite(this.right, 0xdfe8ff, 0, -0.165, 0.13);
    this.flareGlow = sprite(this.left, 0xff7a48, 0.2, 0, 0.17);
    this.radioLamp = sprite(this.left, 0xff3a2a, 0.137, 0.02, 0.035);
    this.root.add(this.right, this.left);
    this.root.scale.setScalar(SCALE);
    this.root.visible = false;
  }

  play(gesture: HandGesture): void {
    this.gesture = gesture;
    this.gestureAt = 0;
    if (gesture === 'slash') this.slashSide = -this.slashSide;
  }

  update(dt: number, time: number, yaw: number, pitch: number, speed: number, state: HandsState, reducedMotion: boolean): void {
    // A change of what is held lowers the hands and brings up the new thing.
    if (state.mode !== this.mode) {
      this.raise = this.mode === 'none' ? 0 : Math.max(0, this.raise - dt / 0.14);
      if (this.raise === 0) this.mode = state.mode;
    } else this.raise = Math.min(1, this.raise + dt / 0.22);
    this.root.visible = this.mode !== 'none';
    if (!this.root.visible) { this.hasLast = false; this.gesture = undefined; return; }

    if (!this.hasLast) { this.lastYaw = yaw; this.lastPitch = pitch; this.hasLast = true; }
    const dyaw = Math.atan2(Math.sin(yaw - this.lastYaw), Math.cos(yaw - this.lastYaw)), dpitch = pitch - this.lastPitch;
    this.lastYaw = yaw; this.lastPitch = pitch;
    const calm = reducedMotion ? 0.3 : 1, clamp = THREE.MathUtils.clamp;
    this.swayX += (clamp(dyaw * 0.7, -0.05, 0.05) * calm - this.swayX) * Math.min(1, dt * 9);
    this.swayY += (clamp(-dpitch * 0.7, -0.04, 0.04) * calm - this.swayY) * Math.min(1, dt * 9);
    const moving = Math.min(1, speed / 4);
    if (moving > 0.05) this.bob += dt * (4 + speed * 1.5);
    const bx = Math.sin(this.bob) * 0.014 * moving * calm, by = -Math.abs(Math.cos(this.bob)) * 0.014 * moving * calm + Math.sin(time * 1.4) * 0.003 * calm;
    const drop = (1 - this.raise) * (1 - this.raise) * 0.35;

    let t = 0;
    if (this.gesture) {
      this.gestureAt += dt;
      t = this.gestureAt / GESTURE_SECONDS[this.gesture];
      if (t >= 1) { this.gesture = undefined; t = 0; }
    }
    const g = this.gesture, claws = this.mode === 'claws', carry = this.mode === 'carry';
    this.talk += ((state.radio && !claws ? 1 : 0) - this.talk) * Math.min(1, dt * 14);
    const held: Held | undefined = claws || carry ? undefined : state.radio ? 'radio' : g === 'throw' ? (t < 0.42 ? 'flare' : undefined) : g === 'scan' ? 'scanner' : state.tool;
    this.torchHand.visible = this.mode === 'torch';
    this.bareRight.visible = this.mode === 'lantern';
    this.openRight.visible = carry;
    this.toolLeft.visible = !!held;
    this.openLeft.visible = !claws && !held;
    for (const c of this.claws) c.visible = claws;
    for (const [kind, mesh] of this.tools) mesh.visible = kind === held;
    this.flareGlow.visible = held === 'flare';
    this.radioLamp.visible = held === 'radio' && state.radio === 'live';
    this.glow.visible = this.torchHand.visible && state.light > 0.02;
    this.glow.material.opacity = 0.3 * Math.min(1, state.light);

    const R = this.right, L = this.left;
    if (claws) {
      const breathe = Math.sin(time * 1.1) * 0.006 * calm, up = state.cling ? 0.16 : 0;
      R.position.set(0.27 + bx, -0.27 + by + breathe + up, -0.44); R.rotation.set(0.28 + up * 2, 0.24, -0.16);
      L.position.set(-0.27 + bx, -0.275 - by * 0.6 + breathe + up, -0.42); L.rotation.set(0.28 + up * 2, -0.24, 0.16);
    } else if (carry) {
      R.position.set(0.25 + bx, -0.24 + by, -0.5); R.rotation.set(0.35, 0.35, 1);
      L.position.set(-0.25 + bx, -0.24 + by, -0.5); L.rotation.set(0.35, -0.35, -1);
    } else {
      const f = state.focus;
      if (this.mode === 'lantern') { R.position.set(0.235 + bx, -0.155 + by, -0.43); R.rotation.set(0.1, 0, 0); }
      else { R.position.set(0.235 - 0.05 * f + bx, -0.215 + 0.035 * f + by, -0.42 - 0.07 * f); R.rotation.set(0.06, 0.1, 0); }
      L.position.set(-0.27 + bx, (held ? -0.32 : -0.33) - by * 0.7, -0.5); L.rotation.set(held ? 0.08 : 0.3, held ? 0.22 : -0.25, held ? 0.06 : 0.2);
    }
    if (held === 'radio') { L.position.x += 0.1 * this.talk; L.position.y += 0.13 * this.talk; L.position.z += 0.05 * this.talk; L.rotation.z -= 0.22 * this.talk; L.rotation.y += 0.12 * this.talk; }
    else if (g) this.pose(g, t, calm);
    R.position.x += this.swayX; L.position.x += this.swayX;
    R.position.y += this.swayY - drop; L.position.y += this.swayY - drop;
    // With the torch out the hands are barely there, like everything else.
    this.material.color.setScalar(claws ? 0.75 : this.mode === 'lantern' ? 0.9 : 0.3 + 0.55 * Math.min(1, state.light));
  }

  private pose(g: HandGesture, t: number, calm: number): void {
    const R = this.right, L = this.left, k = gestureArc(t) * (0.5 + 0.5 * calm);
    const both = (dx: number, dy: number, dz: number, rx: number, rz: number) => {
      R.position.x += dx * k; L.position.x -= dx * k; R.rotation.z += rz * k; L.rotation.z -= rz * k;
      for (const H of [R, L]) { H.position.y += dy * k; H.position.z += dz * k; H.rotation.x += rx * k; }
    };
    switch (g) {
      case 'slash': {
        // Raised already on the first frame, then torn down across the view.
        const side = this.slashSide, H = side > 0 ? R : L;
        const cut = Math.min(1, t / 0.42), e = 1 - (1 - cut) ** 3, back = Math.max(0, (t - 0.5) / 0.5), hold = 1 - back * back * (3 - 2 * back);
        H.position.x += (side * (0.36 - 0.5 * e) - H.position.x) * hold;
        H.position.y += (0.17 - 0.36 * e - H.position.y) * hold;
        H.position.z += (-0.42 - 0.16 * Math.sin(cut * Math.PI) - H.position.z) * hold;
        H.rotation.set(0.28 + (0.75 - 1.15 * e) * hold, side * (0.24 + 0.5 * e * hold), side * (-0.16 + (0.5 + 0.5 * e) * hold));
        break;
      }
      case 'throw': {
        const wind = gestureArc(t / 0.5, 0.55), fling = gestureArc((t - 0.3) / 0.7, 0.28);
        L.position.x += 0.1 * wind + 0.16 * fling; L.position.y += 0.26 * wind + 0.24 * fling; L.position.z += 0.08 * wind - 0.2 * fling;
        L.rotation.x += 0.5 * wind - 0.9 * fling;
        break;
      }
      case 'scan': case 'tool': {
        const up = g === 'scan' ? Math.min(1, t * 7) * Math.min(1, (1 - t) * 4) : k;
        L.position.x += 0.15 * up; L.position.y += 0.15 * up; L.position.z += 0.02 * up; L.rotation.y -= 0.12 * up;
        break;
      }
      case 'toggle': R.position.z += 0.012 * k; R.rotation.x += 0.05 * k; break;
      // Both hands rise, then close: the light goes out in them.
      case 'blackout': both(-0.1, 0.2, -0.05, 0.75, 0.5); break;
      case 'reveal': both(0.06 + Math.sin(this.gestureAt * 71) * 0.004 * calm, 0.27, 0, 0.7, -0.35); break;
      case 'whisper': R.position.x -= 0.15 * k; R.position.y += 0.12 * k; R.rotation.y += 0.7 * k; R.rotation.x += 0.35 * k; break;
      case 'decoy': L.position.x += 0.1 * k; L.position.y += 0.1 * k; L.position.z -= 0.14 * k; L.rotation.x -= 0.35 * k; break;
      case 'disturb': R.position.x -= 0.08 * k; R.position.y += 0.15 * k; R.position.z -= 0.16 * k; R.rotation.x += 0.6 * k; break;
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    this.material.dispose(); this.glow.material.dispose(); this.radioLamp.material.dispose(); this.flareGlow.material.dispose();
  }
}
