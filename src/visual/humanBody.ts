/**
 * The procedural human body: one skinned figure sculpted from lofted rings (clothes, boots, hands, a
 * modelled face), split only by material. Geometry is cached per look and shared by every avatar;
 * colours come from the avatar's materials plus baked vertex colours. Faces -z, 1.78 m tall, arms
 * hanging straight down in the bind pose so every joint turns about clean axes.
 */
import * as THREE from 'three';
import { geo } from './avatarBase';

// ---- Skeleton -------------------------------------------------------------------------------

export const B = {
  hips: 0, spine: 1, chest: 2, neck: 3, head: 4,
  armL: 5, foreL: 6, handL: 7, fingersL: 8, tipsL: 9,
  armR: 10, foreR: 11, handR: 12, fingersR: 13, tipsR: 14,
  thighL: 15, shinL: 16, footL: 17, toeL: 18,
  thighR: 19, shinR: 20, footR: 21, toeR: 22,
} as const;

/** Joint heights and segment lengths (metres). */
export const J = {
  hipsY: 0.95, spineY: 1.07, chestY: 1.24, neckY: 1.49, headY: 1.585,
  shoulderX: 0.19, shoulderY: 1.425, upperArm: 0.285, foreArm: 0.25, knuckle: 0.092, phalanx: 0.042,
  hipX: 0.092, hipY: 0.92, thigh: 0.42, shin: 0.41, ankleY: 0.09, toeZ: -0.12, toeY: 0.03,
} as const;

const SHOULDER = [0.98, 1, 0.9] as const;
export const BUILDS = 3;

export function createSkeleton(build: number): THREE.Skeleton {
  const bones: THREE.Bone[] = [];
  const add = (parent: number, x: number, y: number, z: number) => {
    const bone = new THREE.Bone();
    bone.position.set(x, y, z);
    if (parent >= 0) bones[parent].add(bone);
    return bones.push(bone) - 1;
  };
  const sx = J.shoulderX * SHOULDER[build];
  add(-1, 0, J.hipsY, 0);
  add(B.hips, 0, J.spineY - J.hipsY, 0);
  add(B.spine, 0, J.chestY - J.spineY, 0);
  add(B.chest, 0, J.neckY - J.chestY, 0.012);
  add(B.neck, 0, J.headY - J.neckY, -0.006);
  for (const side of [-1, 1]) {
    const arm = add(B.chest, sx * side, J.shoulderY - J.chestY, 0);
    const fore = add(arm, 0, -J.upperArm, 0);
    const hand = add(fore, 0, -J.foreArm, 0);
    const fingers = add(hand, 0, -J.knuckle, 0);
    add(fingers, 0, -J.phalanx, 0);
  }
  for (const side of [-1, 1]) {
    const thigh = add(B.hips, J.hipX * side, J.hipY - J.hipsY, 0);
    const shin = add(thigh, 0, -J.thigh, 0);
    const foot = add(shin, 0, -J.shin, 0);
    add(foot, 0, J.toeY - J.ankleY, J.toeZ);
  }
  bones[0].updateMatrixWorld(true);
  return new THREE.Skeleton(bones);
}

// ---- Sculpting kit --------------------------------------------------------------------------

type Bind = (x: number, y: number, z: number) => ReadonlyArray<readonly [number, number]>;
interface Shape { p: number[]; n: number[]; uv: number[]; shade: number[]; i: number[] }

const smooth = (x: number, lo: number, hi: number) => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};
const bell = (x: number, sigma: number) => Math.exp(-(x * x) / (2 * sigma * sigma));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const TAU = Math.PI * 2;
const FRONT = Math.PI / 2;
const CLOTH_REPEAT = 5;

/** Smooth interpolation through keyed values without overshoot. */
function curve(xs: readonly number[], ys: readonly number[], x: number): number {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let i = 0;
  while (x > xs[i + 1]) i++;
  const slope = (k: number) => (ys[k + 1] - ys[k]) / (xs[k + 1] - xs[k]);
  const tangent = (k: number) => {
    if (k === 0) return slope(0);
    if (k === n - 1) return slope(n - 2);
    const a = slope(k - 1), b = slope(k);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * tangent(i) + (3 * t2 - 2 * t3) * ys[i + 1] + (t3 - t2) * h * tangent(i + 1);
}

/** Ring key: height parameter, half width, depth to the front, depth to the back, centre x, centre z, squareness, real height. */
type Key = readonly [t: number, w: number, f: number, b: number, cx?: number, cz?: number, n?: number, y?: number];
class Profile {
  private readonly ts: number[];
  private readonly channels: number[][];
  readonly lo: number;
  readonly hi: number;
  constructor(keys: readonly Key[]) {
    this.ts = keys.map((k) => k[0]);
    this.channels = [1, 2, 3, 4, 5, 6, 7].map((c) => keys.map((k) => k[c] ?? (c === 6 ? 2 : c === 7 ? k[0] : 0)));
    this.lo = this.ts[0];
    this.hi = this.ts[this.ts.length - 1];
  }
  value(channel: number, t: number) { return curve(this.ts, this.channels[channel], t); }
  /** Point at angle `a` (0 = right, 90 deg = front, 270 deg = back), pushed out by `off`. */
  point(a: number, t: number, off = 0): THREE.Vector3 {
    const c = Math.cos(a), s = Math.sin(a), e = 2 / this.value(5, t);
    const w = Math.max(0, this.value(0, t) + off), d = Math.max(0, (s > 0 ? this.value(1, t) : this.value(2, t)) + off);
    return new THREE.Vector3(
      this.value(3, t) + Math.sign(c) * Math.abs(c) ** e * w,
      this.value(6, t),
      this.value(4, t) - Math.sign(s) * Math.abs(s) ** e * d,
    );
  }
}

/** Fills smooth normals, treating vertices at the same place as one (so UV seams stay invisible). */
function smoothNormals(s: Shape): Shape {
  const sums = new Map<string, THREE.Vector3>();
  const key = (i: number) => `${Math.round(s.p[i * 3] * 2e4)},${Math.round(s.p[i * 3 + 1] * 2e4)},${Math.round(s.p[i * 3 + 2] * 2e4)}`;
  const keys: string[] = [];
  for (let i = 0; i < s.p.length / 3; i++) { keys.push(key(i)); if (!sums.has(keys[i])) sums.set(keys[i], new THREE.Vector3()); }
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let k = 0; k < s.i.length; k += 3) {
    a.fromArray(s.p, s.i[k] * 3); b.fromArray(s.p, s.i[k + 1] * 3).sub(a); c.fromArray(s.p, s.i[k + 2] * 3).sub(a);
    b.cross(c);
    for (let j = 0; j < 3; j++) sums.get(keys[s.i[k + j]])!.add(b);
  }
  s.n = [];
  for (const k of keys) { a.copy(sums.get(k)!).normalize(); s.n.push(a.x, a.y, a.z); }
  return s;
}

/** A grid surface: `at(u, v)` for u, v in 0..1; u runs counter-clockwise seen from above, v runs up. */
function sheet(cols: number, rows: number, at: (u: number, v: number) => THREE.Vector3, shade?: (u: number, v: number) => number, caps = ''): Shape {
  const s: Shape = { p: [], n: [], uv: [], shade: [], i: [] };
  let around = 0;
  const mid = 0.5;
  for (let i = 0; i < 12; i++) around += at(i / 12, mid).distanceTo(at((i + 1) / 12, mid));
  const repeat = Math.max(1, Math.round(around * CLOTH_REPEAT));
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
    const u = c / cols, v = r / rows, q = at(u, v);
    s.p.push(q.x, q.y, q.z);
    s.uv.push(u * repeat, (q.y + q.z * 0.35) * CLOTH_REPEAT);
    s.shade.push(shade ? shade(u, v) : 1);
  }
  const w = cols + 1;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const k = r * w + c;
    s.i.push(k, k + 1, k + w + 1, k, k + w + 1, k + w);
  }
  for (const [flag, row] of [['b', 0], ['t', rows]] as const) {
    if (!caps.includes(flag)) continue;
    const base = row * w, centre = new THREE.Vector3();
    for (let c = 0; c < cols; c++) centre.add(new THREE.Vector3().fromArray(s.p, (base + c) * 3));
    centre.divideScalar(cols);
    const k = s.p.length / 3;
    s.p.push(centre.x, centre.y, centre.z); s.uv.push(0.5, 0.5); s.shade.push(s.shade[base]);
    for (let c = 0; c < cols; c++) if (row) s.i.push(k, base + c, base + c + 1); else s.i.push(k, base + c + 1, base + c);
  }
  return smoothNormals(s);
}

type Off = (a: number, t: number) => number;
/** A closed tube through a profile. */
function loft(profile: Profile, cols: number, rows: number, opts: { off?: Off; shade?: Off; caps?: string; from?: number; to?: number } = {}): Shape {
  const lo = opts.from ?? profile.lo, hi = opts.to ?? profile.hi;
  return sheet(cols, rows, (u, v) => { const t = lerp(lo, hi, v); return profile.point(u * TAU, t, opts.off?.(u * TAU, t) ?? 0); },
    opts.shade && ((u, v) => opts.shade!(u * TAU, lerp(lo, hi, v))), opts.caps);
}
/** A raised panel (pocket, pouch, plate) hugging a profile between two angles and two heights. */
function panel(profile: Profile, a0: number, a1: number, t0: number, t1: number, base: number, height: number, cols = 4, rows = 4, bevel = 0.16, off?: Off): Shape {
  const edge = (x: number) => (x <= 0 || x >= 1 ? 0 : 1);
  const inset = (x: number, n: number) => (x === 0 ? 0 : x === 1 ? 1 : lerp(bevel, 1 - bevel, n <= 2 ? 0.5 : (x * n - 1) / (n - 2)));
  return sheet(cols, rows, (u, v) => {
    const raise = Math.min(edge(u), edge(v));
    const a = lerp(a0, a1, raise ? inset(u, cols) : u), t = lerp(t0, t1, raise ? inset(v, rows) : v);
    return profile.point(a, t, (off?.(a, t) ?? 0) + (raise ? base + height : base - 0.004));
  }, (u, v) => (edge(u) && edge(v) ? 1 : 0.62));
}
/** A flat band through points, lying on the given outward normals. */
function band(points: readonly THREE.Vector3[], normals: readonly THREE.Vector3[], width: number, thick: number, taper = 0): Shape {
  const n = points.length - 1, side = new THREE.Vector3(), dir = new THREE.Vector3();
  const corners = [[-1, -2.4], [-1, 0.6], [-0.75, 1], [0.75, 1], [1, 0.6], [1, -2.4]];
  return sheet(corners.length - 1, n, (u, v) => {
    const k = Math.round(v * n), c = corners[Math.round(u * (corners.length - 1))];
    dir.copy(points[Math.min(n, k + 1)]).sub(points[Math.max(0, k - 1)]).normalize();
    side.crossVectors(dir, normals[k]).normalize();
    const w = width * 0.5 * (1 - taper * Math.abs(v * 2 - 1) ** 2);
    return points[k].clone().addScaledVector(side, c[0] * w).addScaledVector(normals[k], c[1] * thick * 0.5);
  });
}
function fromGeometry(g: THREE.BufferGeometry): Shape {
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), uv = g.getAttribute('uv');
  const s: Shape = { p: Array.from(p.array), n: Array.from(n.array), uv: Array.from(uv.array), shade: new Array(p.count).fill(1), i: g.index ? Array.from(g.index.array) : Array.from({ length: p.count }, (_, k) => k) };
  for (let k = 0; k < s.uv.length; k++) s.uv[k] *= 0.5;
  g.dispose();
  return s;
}
function moved(s: Shape, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): Shape {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
  const nm = new THREE.Matrix3().getNormalMatrix(m), v = new THREE.Vector3();
  for (let k = 0; k < s.p.length; k += 3) {
    v.fromArray(s.p, k).applyMatrix4(m).toArray(s.p, k);
    v.fromArray(s.n, k).applyMatrix3(nm).normalize().toArray(s.n, k);
  }
  return s;
}
function mirrored(s: Shape): Shape {
  const out: Shape = { p: [...s.p], n: [...s.n], uv: [...s.uv], shade: [...s.shade], i: [...s.i] };
  for (let k = 0; k < out.p.length; k += 3) { out.p[k] *= -1; out.n[k] *= -1; }
  for (let k = 0; k < out.i.length; k += 3) [out.i[k + 1], out.i[k + 2]] = [out.i[k + 2], out.i[k + 1]];
  return out;
}
function reversed(s: Shape): Shape {
  for (let k = 0; k < s.i.length; k += 3) [s.i[k + 1], s.i[k + 2]] = [s.i[k + 2], s.i[k + 1]];
  for (let k = 0; k < s.n.length; k++) s.n[k] *= -1;
  return s;
}
/** A box with softened edges (corner vertices pulled in, smooth normals). */
function block(w: number, h: number, d: number, round = 0.3): Shape {
  const n = 2 / round, e = 2 / Math.min(12, n * 1.4);
  const g = new THREE.SphereGeometry(1, 8, 6);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const q = (x: number) => Math.sign(x) * Math.abs(x) ** e;
  for (let k = 0; k < p.count; k++) {
    // Turn 15 degrees so the sphere's columns land on the box corners.
    const phi = Math.atan2(p.getZ(k), p.getX(k)), r = Math.hypot(p.getX(k), p.getZ(k));
    p.setXYZ(k, q(Math.cos(phi)) * q(r) * w / 2, q(p.getY(k)) * h / 2, q(Math.sin(phi)) * q(r) * d / 2);
  }
  return smoothNormals(fromGeometry(g));
}
const plain = (w: number, h: number, d: number) => fromGeometry(new THREE.BoxGeometry(w, h, d));
const ball = (r: number, cols = 10, rows = 8) => fromGeometry(new THREE.SphereGeometry(r, cols, rows));
const rod = (r0: number, r1: number, h: number, cols = 10) => fromGeometry(new THREE.CylinderGeometry(r1, r0, h, cols));

class Sculpt {
  private readonly p: number[] = [];
  private readonly n: number[] = [];
  private readonly uv: number[] = [];
  private readonly c: number[] = [];
  private readonly si: number[] = [];
  private readonly sw: number[] = [];
  private readonly i: number[] = [];
  add(s: Shape, bind: Bind, tint: THREE.ColorRepresentation | ((x: number, y: number, z: number, out: THREE.Color) => void) = 0xffffff): this {
    const base = this.p.length / 3, colour = new THREE.Color(), flat = typeof tint === 'function' ? undefined : new THREE.Color(tint);
    for (let k = 0; k < s.p.length / 3; k++) {
      const x = s.p[k * 3], y = s.p[k * 3 + 1], z = s.p[k * 3 + 2];
      if (flat) colour.copy(flat); else { colour.setRGB(1, 1, 1); (tint as (x: number, y: number, z: number, out: THREE.Color) => void)(x, y, z, colour); }
      colour.multiplyScalar(s.shade[k]);
      this.c.push(colour.r, colour.g, colour.b);
      const w = bind(x, y, z).filter((e) => e[1] > 0.001).sort((a, b) => b[1] - a[1]).slice(0, 4);
      const total = w.reduce((sum, e) => sum + e[1], 0);
      for (let j = 0; j < 4; j++) { this.si.push(w[j]?.[0] ?? 0); this.sw.push(w[j] ? w[j][1] / total : 0); }
    }
    for (const v of s.p) this.p.push(v);
    for (const v of s.n) this.n.push(v);
    for (const v of s.uv) this.uv.push(v);
    for (const v of s.i) this.i.push(v + base);
    return this;
  }
  /** Adds the shape on the right and its mirror image on the left. */
  both(s: Shape, bind: (side: 0 | 1) => Bind, tint?: Parameters<Sculpt['add']>[2]): this {
    return this.add(s, bind(1), tint).add(mirrored(s), bind(0), tint);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setIndex(this.i);
    return g;
  }
}

// ---- Skin weights ---------------------------------------------------------------------------

const only = (bone: number): Bind => { const w = [[bone, 1]] as const; return () => w; };
const pick = (side: 0 | 1, left: number, right: number) => (side ? right : left);
const bindTorso: Bind = (x, y, z) => {
  const spine = smooth(y, 0.99, 1.12), chest = smooth(y, 1.13, 1.3);
  const arm = 0.4 * smooth(Math.abs(x), 0.11, 0.19) * smooth(y, 1.27, 1.38) * (1 - 0.6 * smooth(y, 1.44, 1.49));
  const thigh = 0.3 * (1 - smooth(y, 0.92, 1.0)) * (z < 0 ? 1 : 0.4), left = smooth(-x, -0.05, 0.05), body = 1 - arm - thigh;
  return [[B.hips, (1 - spine) * body], [B.spine, spine * (1 - chest) * body], [B.chest, spine * chest * body], [x > 0 ? B.armR : B.armL, arm],
    ...(thigh > 0 ? [[B.thighL, thigh * left], [B.thighR, thigh * (1 - left)]] as const : [])];
};
const bindLeg = (side: 0 | 1): Bind => (_x, y) => {
  const thigh = 1 - smooth(y, 0.8, 0.96), shin = 1 - smooth(y, 0.45, 0.55), foot = 1 - smooth(y, 0.08, 0.15);
  return [[B.hips, 1 - thigh], [pick(side, B.thighL, B.thighR), thigh * (1 - shin)], [pick(side, B.shinL, B.shinR), thigh * shin * (1 - foot)], [pick(side, B.footL, B.footR), foot]];
};
const bindPelvis: Bind = (x, y) => {
  const left = smooth(-x, -0.06, 0.06), thigh = (1 - smooth(y, 0.8, 0.93)) * 0.55;
  return [[B.hips, 1 - thigh], [B.thighL, thigh * left], [B.thighR, thigh * (1 - left)]];
};
const bindBoot = (side: 0 | 1): Bind => (_x, y, z) => {
  const shin = smooth(y, 0.09, 0.17), toe = smooth(-z, 0.085, 0.15) * (1 - shin);
  return [[pick(side, B.shinL, B.shinR), shin], [pick(side, B.toeL, B.toeR), toe], [pick(side, B.footL, B.footR), 1 - shin - toe]];
};
const ELBOW = J.shoulderY - J.upperArm, WRIST = ELBOW - J.foreArm, KNUCKLE = WRIST - J.knuckle, MIDDLE = KNUCKLE - J.phalanx;
const bindArm = (side: 0 | 1): Bind => (_x, y) => {
  const fore = 1 - smooth(y, ELBOW - 0.05, ELBOW + 0.05), hand = 0.35 * (1 - smooth(y, WRIST - 0.01, WRIST + 0.03));
  return [[pick(side, B.armL, B.armR), 1 - fore], [pick(side, B.foreL, B.foreR), fore * (1 - hand)], [pick(side, B.handL, B.handR), fore * hand]];
};
const bindHand = (side: 0 | 1): Bind => (_x, y) => {
  const fore = smooth(y, WRIST, WRIST + 0.03), fingers = 1 - smooth(y, KNUCKLE - 0.008, KNUCKLE + 0.008), tips = 1 - smooth(y, MIDDLE - 0.006, MIDDLE + 0.006);
  return [[pick(side, B.foreL, B.foreR), fore], [pick(side, B.handL, B.handR), (1 - fore) * (1 - fingers)], [pick(side, B.fingersL, B.fingersR), fingers * (1 - tips)], [pick(side, B.tipsL, B.tipsR), tips]];
};
const bindNeck: Bind = (_x, y) => {
  const neck = smooth(y, 1.47, 1.52), head = smooth(y, 1.55, 1.61);
  return [[B.chest, 1 - neck], [B.neck, neck * (1 - head)], [B.head, head]];
};
const bindHead = only(B.head);
const bindChest = only(B.chest);

// ---- Head -----------------------------------------------------------------------------------

/** Heights on the head are measured from the chin. */
const CHIN = 1.555;
const HEAD = new Profile([
  [-0.03, 0.036, 0.022, 0.022, 0, -0.008, 2, 0.03],
  [0, 0.028, 0.028, 0.036, 0, -0.046, 2.1, 0],
  [0.018, 0.047, 0.056, 0.052, 0, -0.032, 2.2, 0.016],
  [0.048, 0.06, 0.082, 0.062, 0, -0.006, 2.2],
  [0.076, 0.067, 0.086, 0.082, 0, 0, 2.15],
  [0.105, 0.0725, 0.0845, 0.094, 0, 0, 2.1],
  [0.135, 0.0745, 0.0855, 0.1, 0, 0, 2.1],
  [0.165, 0.0745, 0.0835, 0.102, 0, 0.002, 2.05],
  [0.192, 0.068, 0.071, 0.094, 0, 0.004, 2],
  [0.213, 0.05, 0.05, 0.07, 0, 0.006, 2],
  [0.225, 0.026, 0.026, 0.036, 0, 0.008, 2],
  [0.229, 0.004, 0.004, 0.006, 0, 0.009, 2],
]);
const EYE_X = 0.0315, EYE_Y = 0.116;
/** Forward relief of the face at `x` across and `y` above the chin. */
function relief(x: number, y: number): number {
  const ax = Math.abs(x);
  const bridge = smooth(y, 0.076, 0.084) * (1 - smooth(y, 0.118, 0.138));
  const ridge = lerp(0.021, 0.005, smooth(y, 0.082, 0.122)) * bridge * bell(ax, lerp(0.0095, 0.0072, smooth(y, 0.085, 0.115)));
  const wings = 0.0085 * bell(ax - 0.0125, 0.0055) * bell(y - 0.081, 0.006);
  const sockets = -0.0115 * bell(ax - EYE_X, 0.0145) * bell(y - EYE_Y, 0.0105);
  const brow = 0.0055 * bell(ax - 0.026, 0.02) * bell(y - 0.1345, 0.0065) + 0.002 * bell(ax, 0.012) * bell(y - 0.134, 0.008);
  const cheek = 0.0045 * bell(ax - 0.043, 0.014) * bell(y - 0.094, 0.013) - 0.004 * bell(ax - 0.044, 0.014) * bell(y - 0.058, 0.015);
  const width = 1 - smooth(ax, 0.015, 0.025);
  const lips = width * (0.0036 * bell(y - 0.0565, 0.0042) + 0.0042 * bell(y - 0.0455, 0.0045) - 0.0045 * bell(y - 0.0508, 0.0022)) + 0.0015 * bell(ax, 0.024) * bell(y - 0.052, 0.014);
  const chin = 0.0065 * bell(ax, 0.016) * bell(y - 0.016, 0.01) - 0.0035 * bell(ax, 0.018) * bell(y - 0.034, 0.005);
  return ridge + wings + sockets + brow + cheek + lips + chin;
}
/** Point on the finished face or skull; `phi` is the angle away from straight ahead. */
function headPoint(phi: number, t: number, off = 0): THREE.Vector3 {
  const q = HEAD.point(FRONT + phi, t, off);
  if (Math.abs(phi) < 1.35) q.z -= relief(q.x, q.y) * (1 - smooth(Math.abs(phi), 1, 1.35));
  q.y += CHIN;
  return q;
}
/** Point on the face straight above `x`. */
function faceAt(x: number, y: number, off = 0): THREE.Vector3 {
  let lo = 0, hi = 1.5;
  for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2; if (Math.abs(headPoint(-mid, y).x) < Math.abs(x)) lo = mid; else hi = mid; }
  return headPoint(x > 0 ? -lo : lo, y, off);
}
/** Spreads columns so the face gets most of them. */
const faceward = (u: number) => { const phi = u * TAU - Math.PI; return phi - 0.52 * Math.sin(phi); };

function addHead(skin: Sculpt, detail: Sculpt, hair: Sculpt, beard: number, hairTint = 0xffffff) {
  const rows = 32;
  const t = (v: number) => (v < 0.72 ? lerp(-0.03, 0.148, v / 0.72) : lerp(0.148, 0.229, Math.sin(((v - 0.72) / 0.28) * FRONT)));
  skin.add(sheet(28, rows, (u, v) => headPoint(faceward(u), t(v))), (_x, y) => { const h = smooth(y - CHIN, -0.02, 0.012); return [[B.head, 0.5 + h * 0.5], [B.neck, 0.5 - h * 0.5]]; }, (x, wy, z, out) => {
    const y = wy - CHIN, ax = Math.abs(x);
    if (z > -0.03) { out.multiplyScalar(0.9); return; }
    const lip = (1 - smooth(ax, 0.016, 0.024)) * Math.max(bell(y - 0.0565, 0.0038), bell(y - 0.0455, 0.0042));
    const crease = (1 - smooth(ax, 0.022, 0.028)) * bell(y - 0.0508, 0.0026);
    const socket = bell(ax - EYE_X, 0.017) * bell(y - EYE_Y, 0.012);
    const nostril = bell(ax - 0.007, 0.005) * bell(y - 0.0745, 0.0035);
    const flush = bell(ax - 0.04, 0.016) * bell(y - 0.085, 0.014) + bell(ax, 0.012) * bell(y - 0.083, 0.008);
    const stubble = beard === 1 ? smooth(ax + (0.06 - y) * 0.6, 0.0, 0.03) * (1 - smooth(y, 0.066, 0.085)) : 0;
    const hollow = 0.45 * bell(ax - 0.046, 0.013) * bell(y - 0.06, 0.018) + bell(ax, 0.02) * bell(y - 0.034, 0.005) + bell(ax - 0.019, 0.004) * bell(y - 0.078, 0.012) + bell(ax - 0.066, 0.012) * bell(y - 0.14, 0.015);
    const underJaw = 1 - smooth(y, -0.002, 0.02);
    const shade = (1 - 0.72 * crease) * (1 - 0.42 * socket) * (1 - 0.7 * nostril) * (1 - 0.3 * underJaw) * (1 - 0.2 * hollow) * (1 - 0.34 * stubble);
    out.setRGB(shade * (1 - 0.14 * lip), shade * (1 - 0.3 * lip - 0.08 * flush), shade * (1 - 0.27 * lip - 0.1 * flush));
  });
  const neck = new Profile([[1.43, 0.075, 0.05, 0.085, 0, 0.015], [1.48, 0.058, 0.052, 0.062, 0, 0.012], [1.54, 0.054, 0.052, 0.056, 0, 0.01], [1.61, 0.056, 0.05, 0.06, 0, 0.012]]);
  skin.add(loft(neck, 12, 4, { shade: (_a, y) => lerp(0.72, 0.8, smooth(y, 1.45, 1.55)) }), bindNeck);
  // Ears: a rim around a shallow bowl.
  const ear = (): Shape => {
    const s = sheet(9, 4, (u, v) => {
      const a = u * TAU, r = [1, 1.06, 0.92, 0.62, 0.2][Math.round(v * 4)], out = [-0.012, 0.004, 0.0075, 0.0015, -0.001][Math.round(v * 4)];
      const lobe = 1 - 0.24 * smooth(-Math.sin(a), 0, 1);
      return new THREE.Vector3(out, Math.sin(a) * 0.03 * r, -Math.cos(a) * 0.0175 * r * lobe);
    }, (_u, v) => [0.9, 1, 1, 0.7, 0.55][Math.round(v * 4)], 't');
    return moved(s, 0.0785, CHIN + 0.108, 0.008, 0.16, 0.34, 0);
  };
  const e = ear();
  // Whatever way the bowl was wound, its rim must face outwards.
  let facing = 0;
  for (let k = 0; k < e.n.length; k += 3) facing += e.n[k];
  skin.both(facing < 0 ? reversed(e) : e, () => bindHead, 0xf2d8d0);
  // Eyes: ball, iris, pupil, and lids.
  for (const side of [-1, 1]) {
    const c = faceAt(EYE_X * side, EYE_Y);
    c.x = EYE_X * side; c.z += 0.0072;
    const eye = sheet(9, 7, (u, v) => {
      const a = u * TAU, r = Math.PI * [0, 0.075, 0.08, 0.16, 0.165, 0.27, 0.4, 0.55][Math.round(v * 7)];
      return new THREE.Vector3(Math.cos(a) * Math.sin(r), Math.sin(a) * Math.sin(r), -Math.cos(r)).multiplyScalar(0.0122);
    });
    let dot = 0;
    for (let k = 0; k < eye.p.length; k++) dot += eye.p[k] * eye.n[k];
    if (dot < 0) reversed(eye);
    eye.shade = eye.shade.map((_, k) => { const ring = Math.floor(k / 10); return ring <= 1 ? 0.02 : ring <= 3 ? 0.2 : 0.5; });
    detail.add(moved(eye, c.x, c.y, c.z, 0, side * -0.06, 0), bindHead, (x, y, z, out) => {
      const d = Math.hypot(x - c.x, y - c.y);
      if (z < c.z && d < 0.0062) out.setRGB(1, 0.72, 0.45);
    });
    for (const [upper, tilt] of [[1, -0.18], [-1, 0.5]] as const) {
      const lid = sheet(7, 3, (u, v) => {
        const a = lerp(-1.5, 1.5, u), b = lerp(0, 1.5, v) * upper;
        const r = 0.0135;
        return new THREE.Vector3(Math.sin(a) * Math.cos(b) * r, Math.sin(b) * r, -Math.cos(a) * Math.cos(b) * r);
      }, (_u, v) => (v === 0 ? 0.35 : 0.82));
      let d2 = 0;
      for (let k = 0; k < lid.p.length; k++) d2 += lid.p[k] * lid.n[k];
      if (d2 < 0) reversed(lid);
      skin.add(moved(lid, c.x, c.y, c.z, upper > 0 ? -tilt : -tilt, 0, 0), bindHead);
    }
    const pts: THREE.Vector3[] = [], ns: THREE.Vector3[] = [];
    for (let k = 0; k <= 4; k++) {
      const w = k / 4, x = side * lerp(0.011, 0.05, w);
      pts.push(faceAt(x, 0.1325 + Math.sin(w * 2.4) * 0.0055, 0.0004));
      ns.push(new THREE.Vector3(x * 6, 0.15, -1).normalize());
    }
    hair.add(band(pts, ns, 0.0085, 0.005, 0.55), bindHead, hairTint);
  }
  if (beard === 2) {
    hair.add(sheet(22, 8, (u, v) => {
      const phi = lerp(-1.45, 1.45, u), top = lerp(0.07, 0.1, smooth(Math.abs(phi), 0.75, 1.35)) - 0.006 * bell(phi, 0.2);
      const y = lerp(-0.012, top, v), edge = Math.min(1, v * 6, (1 - v) * 5, u * 8, (1 - u) * 8);
      const mouth = bell(y - 0.051, 0.0085) * (1 - smooth(Math.abs(phi), 0.24, 0.36));
      return headPoint(phi, y, lerp(-0.004, 0.0085 + 0.002 * Math.sin(phi * 31 + y * 300), edge) - mouth * 0.016);
    }, (u, v) => 0.75 + 0.25 * Math.sin(u * 70 + v * 9)), bindHead, hairTint);
  }
}

// ---- Headgear -------------------------------------------------------------------------------

const line = (keys: ReadonlyArray<readonly [number, number]>) => { const xs = keys.map((k) => k[0]), ys = keys.map((k) => k[1]); return (phi: number) => curve(xs, ys, Math.abs(phi)); };
const HAIRLINE = line([[0, 0.182], [0.45, 0.181], [0.8, 0.168], [1.05, 0.125], [1.25, 0.098], [1.45, 0.128], [1.72, 0.138], [1.95, 0.08], [2.4, 0.045], [Math.PI, 0.04]]);
/** A shell over the skull from a hem line up to the crown. */
function shell(hem: (phi: number) => number, thick: (phi: number, v: number, t: number) => number, cols = 28, rows = 8, shade?: (phi: number, v: number) => number, plain = false): Shape {
  return sheet(cols, rows, (u, v) => {
    const phi = u * TAU - Math.PI, from = hem(phi), t = lerp(from, 0.229, Math.sin(v * FRONT));
    const off = v === 0 ? -0.004 : thick(phi, v, t);
    const q = plain ? HEAD.point(FRONT + phi, t, off) : headPoint(phi, t, off).setY(HEAD.value(6, t));
    q.y += CHIN + off * smooth(t, 0.17, 0.229);
    return q;
  }, shade && ((u, v) => shade(u * TAU - Math.PI, v)));
}
const strands = (phi: number, v: number) => 0.72 + 0.28 * Math.abs(Math.sin(phi * 17 + Math.sin(v * 5 + phi * 3) * 1.6));

export const HEADS = 8;
/** 0 cropped, 1 swept, 2 ponytail, 3 beanie, 4 cap, 5 hood up, 6 shaven with a beard, 7 curls. */
function addHeadgear(style: number, jacket: Sculpt, detail: Sculpt, hair: Sculpt) {
  const crop = (thick: number) => shell(HAIRLINE, (phi, v) => thick * Math.min(1, v * 5) * (0.9 + 0.1 * Math.sin(phi * 13 + v * 9)), 26, 7, strands);
  if (style === 0) hair.add(crop(0.007), bindHead);
  if (style === 1) {
    hair.add(shell((phi) => HAIRLINE(phi) - 0.01 * bell(phi - 0.4, 0.3), (phi, v, t) => Math.min(1, v * 4) * (0.012 + 0.014 * smooth(t, 0.17, 0.225) + 0.012 * bell(phi - 0.2, 0.7) * smooth(t, 0.16, 0.2) + 0.0035 * Math.sin(phi * 9 + v * 7) * Math.sin(phi * 4 - v * 5)), 32, 9, strands), bindHead);
  }
  if (style === 2) {
    hair.add(shell(HAIRLINE, (phi, v) => Math.min(1, v * 5) * (0.0085 + 0.004 * smooth(Math.abs(phi), 1.4, 2.6)), 28, 8, strands), bindHead);
    const tail = new Profile([[0, 0.004, 0.004, 0.004, 0, 0.058], [0.05, 0.018, 0.013, 0.013, 0, 0.052], [0.13, 0.027, 0.018, 0.019, 0, 0.04], [0.2, 0.024, 0.02, 0.02, 0, 0.022], [0.235, 0.014, 0.014, 0.014, 0, 0.004], [0.25, 0.013, 0.012, 0.012, 0, -0.012]]);
    hair.add(moved(loft(tail, 8, 8, { off: (a, t) => 0.002 * Math.sin(a * 5 + t * 40), shade: (a, t) => 0.72 + 0.28 * Math.sin(a * 5 + t * 40) }), 0, CHIN - 0.075, 0.112), (_x, y) => { const h = smooth(y, 1.5, 1.68); return [[B.head, h], [B.neck, 1 - h]]; });
    detail.add(moved(fromGeometry(new THREE.TorusGeometry(0.013, 0.005, 5, 10)), 0, CHIN + 0.166, 0.112, 0.4), bindHead, 0x7a2c2c);
  }
  if (style === 7) {
    hair.add(shell((phi) => HAIRLINE(phi) - 0.004, (phi, v) => Math.min(1, v * 3.5) * (0.026 + 0.005 * Math.sin(phi * 11 + v * 6) * Math.sin(v * 17 + phi * 5)), 36, 11, (phi, v) => 0.68 + 0.32 * Math.abs(Math.sin(phi * 11 + v * 6) * Math.sin(v * 17 + phi * 5))), bindHead);
  }
  if (style === 3) {
    hair.add(crop(0.007), bindHead);
    const hem = line([[0, 0.15], [0.9, 0.144], [1.5, 0.128], [2.1, 0.1], [Math.PI, 0.088]]);
    detail.add(shell(hem, (_phi, v, t) => (v < 0.3 ? 0.0165 : 0.0115) + 0.008 * smooth(t, 0.2, 0.229), 32, 9, (phi, v) => (v > 0.29 && v < 0.42 ? 0.55 : 0.8 + 0.2 * Math.cos(phi * 16))), bindHead, 0x5a4038);
  }
  if (style === 4) {
    hair.add(crop(0.009), bindHead);
    const hem = line([[0, 0.158], [1.2, 0.15], [2.2, 0.128], [Math.PI, 0.12]]);
    detail.add(shell(hem, (phi, v, t) => 0.011 + 0.006 * smooth(t, 0.17, 0.2) * bell(phi, 0.9) - 0.002 * bell(v, 0.05), 24, 7, (phi) => (Math.abs(Math.sin(phi * 3)) < 0.08 ? 0.7 : 1), true), bindHead, 0x3c4650);
    const brim = (lift: number) => sheet(12, 3, (u, v) => {
      const x = lerp(1, -1, u), root = HEAD.point(FRONT - x * 1.02, 0.161, 0.009), reach = 0.074 * Math.sqrt(Math.max(0, 1 - x * x * 0.96)) * v;
      return new THREE.Vector3(root.x * (1 + 0.02 * v), CHIN + 0.161 + lift - x * x * 0.013 * (0.4 + v * 0.6) - v * 0.014, root.z - reach);
    });
    const top = brim(0.0025), under = brim(-0.002);
    if (top.n[1 + 3 * 32] < 0) reversed(top);
    if (under.n[1 + 3 * 32] > 0) reversed(under);
    detail.add(top, bindHead, 0x333c45).add(under, bindHead, 0x1c2126);
  }
  if (style === 5) {
    hair.add(crop(0.008), bindHead);
    const hood = new Profile([[1.45, 0.125, 0.085, 0.125, 0, 0.012], [1.5, 0.1, 0.09, 0.115, 0, 0.012], [1.56, 0.094, 0.095, 0.115, 0, 0.012], [1.64, 0.1, 0.1, 0.125, 0, 0.012], [1.72, 0.099, 0.097, 0.13, 0, 0.012], [1.775, 0.078, 0.075, 0.108, 0, 0.014], [1.805, 0.042, 0.04, 0.062, 0, 0.018], [1.815, 0.005, 0.005, 0.01, 0, 0.02]]);
    const open = (y: number) => curve([1.45, 1.5, 1.56, 1.64, 1.71, 1.752, 1.765], [0.12, 0.42, 0.8, 0.9, 0.78, 0.4, 0], y);
    const wall = (inner: boolean) => sheet(20, inner ? 7 : 12, (u, v) => {
      const y = lerp(1.45, 1.815, Math.sin(v * FRONT * 0.999)), gap = open(y), phi = lerp(gap, TAU - gap, u), rim = Math.min(1, Math.min(u, 1 - u) * 9);
      return hood.point(FRONT + phi, y, inner ? -0.007 : 0.003 * Math.sin(phi * 3 + y * 40) * rim + 0.004 * (1 - rim));
    }, (u) => (inner ? 0.35 : 0.84 + 0.16 * Math.min(1, Math.min(u, 1 - u) * 8)));
    const bind: Bind = (_x, y) => { const h = smooth(y, 1.52, 1.62); return [[B.chest, (1 - h) * (1 - smooth(y, 1.48, 1.54))], [B.neck, (1 - h) * smooth(y, 1.48, 1.54)], [B.head, h]]; };
    jacket.add(wall(false), bind).add(reversed(wall(true)), bind);
    const rim: THREE.Vector3[] = [], normals: THREE.Vector3[] = [];
    for (let k = 0; k <= 16; k++) {
      const s = k / 8 - 1, y = lerp(1.765, 1.47, Math.abs(s) ** 1.25), phi = Math.sign(s) * open(y);
      rim.push(hood.point(FRONT + phi, y, 0)); normals.push(new THREE.Vector3(Math.cos(FRONT + phi), 0.1, -Math.sin(FRONT + phi)).normalize());
    }
    jacket.add(band(rim, normals, 0.02, 0.016), bind, 0xd8d8d8);
  }
}

function addHelmet(detail: Sculpt, accent: Sculpt) {
  const hem = line([[0, 0.158], [0.7, 0.155], [1.05, 0.142], [1.3, 0.09], [1.9, 0.082], [2.4, 0.068], [Math.PI, 0.062]]);
  const colour = 0x4a4e42;
  detail.add(shell(hem, (_phi, v) => (v < 0.2 ? 0.0275 : 0.025), 28, 9, (_phi, v) => (v < 0.2 ? 0.6 : 0.95 + 0.05 * Math.sin(v * 40)), true), bindHead, colour);
  detail.add(shell(hem, () => 0.012, 20, 1, () => 0.25, true), bindHead, 0x22241f);
  const at = (phi: number, t: number, off: number) => { const q = HEAD.point(FRONT + phi, t, off); q.y += CHIN + off * smooth(t, 0.17, 0.229); return q; };
  // Night-vision shroud, side rails, goggles pushed up, earcups and a chin strap.
  const shroud = at(0, 0.183, 0.028);
  detail.add(moved(plain(0.034, 0.036, 0.016), 0, shroud.y, shroud.z, -0.32), bindHead, 0x1d1f20);
  const rail = moved(plain(0.012, 0.018, 0.1), 0.1035, CHIN + 0.15, 0.012, 0.08);
  detail.both(rail, () => bindHead, 0x1d1f20);
  detail.both(moved(ball(1, 8, 6), 0.083, CHIN + 0.106, 0.01, 0, 0, 0, 0.021, 0.036, 0.03), () => bindHead, 0x26292a);
  const strap: THREE.Vector3[] = [], ns: THREE.Vector3[] = [];
  for (let k = 0; k <= 10; k++) {
    const s = k / 5 - 1, phi = s * 1.2, q = headPoint(phi, lerp(0.004, 0.11, Math.abs(s) ** 1.7), 0.0025);
    strap.push(q); ns.push(new THREE.Vector3(Math.cos(FRONT + phi), -0.35 * (1 - Math.abs(s)), -Math.sin(FRONT + phi)).normalize());
  }
  detail.add(band(strap, ns, 0.013, 0.004), bindHead, 0x2b2c26);
  const gog: THREE.Vector3[] = [], gn: THREE.Vector3[] = [];
  for (let k = 0; k <= 8; k++) { const phi = lerp(-0.86, 0.86, k / 8); gog.push(at(phi, 0.172, 0.036 - 0.006 * bell(phi, 0.1))); gn.push(new THREE.Vector3(Math.cos(FRONT + phi), 0.3, -Math.sin(FRONT + phi)).normalize()); }
  detail.add(band(gog, gn, 0.044, 0.022), bindHead, 0x17191a);
  detail.add(band(gog.map((q, k) => q.clone().addScaledVector(gn[k], 0.007)).slice(1, 8), gn.slice(1, 8), 0.03, 0.012), bindHead, 0x4d3b22);
  const sash: THREE.Vector3[] = [], sn: THREE.Vector3[] = [];
  for (let k = 0; k <= 14; k++) { const phi = lerp(0.95, TAU - 0.95, k / 14); sash.push(at(phi > Math.PI ? phi - TAU : phi, 0.165, 0.0265)); sn.push(new THREE.Vector3(Math.cos(FRONT + phi), 0.15, -Math.sin(FRONT + phi)).normalize()); }
  accent.add(band(sash, sn, 0.014, 0.004), bindHead);
}

// ---- Clothes --------------------------------------------------------------------------------

/** Cloth creases: slanting ridges that fade in where `amount` says so. */
const crease = (a: number, y: number, k: number, phase: number) =>
  Math.sin(y * k * 0.8 + Math.sin(a + phase * 2) * 2.1 + Math.sin(a * 2 + phase) * 1.1 + Math.sin(y * 21 + phase) * 1.4) * (0.62 + 0.38 * Math.sin(a * 3 + y * 19 + phase));

const TORSO_KEYS: readonly Key[] = [
  [0.935, 0.158, 0.112, 0.118, 0, 0, 2.3], [0.965, 0.162, 0.117, 0.122, 0, 0, 2.3], [0.985, 0.17, 0.125, 0.127, 0, 0, 2.3], [1.03, 0.17, 0.126, 0.122, 0, 0, 2.3], [1.1, 0.164, 0.121, 0.112, 0, 0, 2.3],
  [1.2, 0.17, 0.126, 0.117, 0, 0, 2.35], [1.3, 0.179, 0.132, 0.126, 0, 0, 2.4], [1.37, 0.181, 0.124, 0.128, 0, 0.004, 2.4], [1.42, 0.168, 0.104, 0.118, 0, 0.008, 2.3], [1.455, 0.132, 0.084, 0.1, 0, 0.012, 2.1], [1.485, 0.085, 0.068, 0.078, 0, 0.014], [1.5, 0.06, 0.055, 0.06, 0, 0.014],
];
const GIRTH = [[0.95, 0.94], [1, 1], [0.9, 0.93]] as const;
/** Heavier, average and slight builds. */
function torsoProfile(build: number): Profile {
  return new Profile(TORSO_KEYS.map(([t, w, f, b, cx, cz, n]) => {
    const belly = build === 1 ? 1 + 0.1 * bell(t - 1.06, 0.09) : 1, hip = build === 2 ? 1 + 0.1 * bell(t - 0.96, 0.05) : 1;
    return [t, w * GIRTH[build][0] * hip * lerp(1, belly, 0.5), f * GIRTH[build][1] * belly, b * GIRTH[build][1] * hip, cx, cz, n] as const;
  }));
}
/** Points hugging the torso along a vertical slice, from low on the front over the shoulder to the back. */
function overShoulder(torso: Profile, x: number, frontY: number, backY: number, lift: number, count = 10) {
  const pts: THREE.Vector3[] = [], ns: THREE.Vector3[] = [];
  const side = (y: number, sign: 1 | -1) => {
    let best = torso.point(sign > 0 ? FRONT : -FRONT, y);
    for (let k = 0; k <= 40; k++) { const q = torso.point(sign * lerp(0, FRONT, k / 40), y); if (Math.abs(q.x - x) < Math.abs(best.x - x)) best = q; }
    return best;
  };
  let peak = 1.4;
  while (torso.value(0, peak + 0.002) > x && peak < 1.49) peak += 0.002;
  const path: THREE.Vector3[] = [];
  for (let k = 0; k <= 12; k++) path.push(side(lerp(frontY, peak, Math.sin((k / 12) * FRONT)), 1));
  for (let k = 12; k >= 0; k--) path.push(side(lerp(backY, peak, Math.sin((k / 12) * FRONT)), -1));
  for (const q of path) q.x = x;
  const spline = new THREE.CatmullRomCurve3(path);
  for (let k = 0; k <= count; k++) {
    const q = spline.getPointAt(k / count), d = spline.getTangentAt(k / count), n = new THREE.Vector3(0, -d.z, d.y).normalize();
    // The path climbs the front and falls down the back: outwards is always away from the ribcage.
    if (n.dot(new THREE.Vector3(0, q.y - 1.25, q.z)) < 0) n.negate();
    pts.push(q.addScaledVector(n, lift)); ns.push(n);
  }
  return { pts, ns };
}

function addClothes(jacket: Sculpt, pants: Sculpt, detail: Sculpt, build: number, soldier: boolean, style: number) {
  const torso = torsoProfile(build);
  const torsoOff: Off = (a, y) => {
    const hem = 1 - smooth(y, 0.97, 0.99), calm = Math.sin(a) > 0 ? 1 - 0.85 * bell(Math.cos(a), 0.16) : 1, slack = bell(y - 1.05, 0.06) * 0.009 + bell(y - 1.33, 0.05) * 0.003 * Math.abs(Math.cos(a)) + 0.0016;
    return hem ? 0 : crease(a, y, 78, 0.7) * slack * calm * smooth(y, 0.985, 1.02) * (1 - smooth(y, 1.38, 1.46));
  };
  jacket.add(loft(torso, 22, 20, {
    off: torsoOff,
    shade: (a, y) => (y < 0.972 ? 0.62 + 0.16 * Math.sign(Math.cos(a * 24)) : 1) * (0.86 + 0.14 * crease(a, y, 78, 0.7) * (1 - smooth(y, 1.38, 1.46))) * (1 - 0.4 * bell(y - 1.33, 0.06) * smooth(Math.abs(Math.cos(a)), 0.8, 1)),
  }), bindTorso);
  // Sleeves: a rounded shoulder, creased elbow, gathered cuff.
  const sx = J.shoulderX * SHOULDER[build], g = GIRTH[build][0];
  const sleeve = new Profile([
    [WRIST - 0.004, 0.031, 0.036, 0.034, sx], [WRIST + 0.03, 0.034, 0.038, 0.037, sx], [WRIST + 0.045, 0.043 * g, 0.045 * g, 0.045 * g, sx], [ELBOW - 0.1, 0.047 * g, 0.048 * g, 0.052 * g, sx], [ELBOW, 0.048 * g, 0.05 * g, 0.054 * g, sx],
    [ELBOW + 0.12, 0.055 * g, 0.059 * g, 0.06 * g, sx], [1.35, 0.062 * g, 0.069 * g, 0.071 * g, sx - 0.004], [1.41, 0.064 * g, 0.072 * g, 0.075 * g, sx - 0.008, 0.002], [1.45, 0.054 * g, 0.06 * g, 0.064 * g, sx - 0.016, 0.004], [1.476, 0.03 * g, 0.034 * g, 0.037 * g, sx - 0.028, 0.006], [1.484, 0.004, 0.004, 0.004, sx - 0.034, 0.008],
  ]);
  const sleeveSlack = (y: number) => 0.0018 + 0.0065 * bell(y - ELBOW, 0.055) + 0.005 * bell(y - WRIST - 0.075, 0.03);
  jacket.both(loft(sleeve, 10, 19, {
    off: (a, y) => (y < WRIST + 0.035 ? 0 : crease(a, y, 95, 2.1) * sleeveSlack(y) * (1 - smooth(y, 1.36, 1.44))),
    shade: (a, y) => (y < WRIST + 0.034 ? 0.66 : 1) * (0.86 + 0.14 * crease(a, y, 95, 2.1) * (1 - smooth(y, 1.36, 1.44))) * (1 - 0.3 * bell(y - 1.33, 0.06) * smooth(-Math.cos(a), 0.6, 1)),
  }), bindArm);
  // Trousers.
  const w = build === 2 ? 0.96 : 1;
  const pelvis = new Profile([[0.775, 0.03, 0.03, 0.035], [0.795, 0.07, 0.055, 0.07, 0, 0, 2.2], [0.83, 0.105, 0.06, 0.088, 0, 0, 2.2], [0.88, 0.152, 0.09, 0.116, 0, 0, 2.3], [0.925, 0.158, 0.108, 0.117, 0, 0, 2.3], [0.95, 0.142, 0.096, 0.1, 0, 0, 2.3], [0.99, 0.135, 0.092, 0.092, 0, 0, 2.2]]);
  pants.add(loft(pelvis, 18, 7, { caps: 'b', shade: (a, y) => 0.78 + 0.22 * smooth(y, 0.79, 0.88) - 0.12 * bell(a - FRONT, 0.12) }), bindPelvis);
  // Fills the seat and hip when a leg swings out from under the pelvis.
  const seat = moved(ball(1, 10, 7), 0.08, 0.866, 0.022, 0, 0, 0, 0.066, 0.062, 0.074);
  seat.uv = seat.uv.map((v) => v * 4);
  seat.shade.fill(0.85);
  pants.both(seat, () => only(B.hips));
  const tuck = soldier ? 0.2 : 0.07;
  const leg = new Profile([
    ...(soldier ? [[0.2, 0.05, 0.05, 0.052, J.hipX, 0.006], [0.225, 0.065, 0.066, 0.07, J.hipX, 0.006]] as Key[] : [[0.07, 0.056, 0.067, 0.078, J.hipX, 0.004], [0.115, 0.058, 0.068, 0.075, J.hipX, 0.004], [0.2, 0.053 * w, 0.054, 0.062, J.hipX, 0.006]] as Key[]),
    [0.35, 0.057 * w, 0.055, 0.069, J.hipX, 0.004], [0.45, 0.056 * w, 0.06, 0.059, J.hipX], [0.51, 0.059 * w, 0.067, 0.058, J.hipX], [0.62, 0.068 * w, 0.074, 0.072, J.hipX], [0.76, 0.08 * w, 0.086, 0.09, J.hipX], [0.86, 0.079 * w, 0.092, 0.104, J.hipX - 0.004, 0, 2.1], [0.93, 0.06, 0.08, 0.09, J.hipX - 0.012, 0, 2.1],
  ]);
  const legSlack = (y: number) => 0.002 + 0.007 * bell(y - 0.49, 0.06) + 0.008 * bell(y - (soldier ? 0.26 : 0.14), 0.045) + 0.0035 * bell(y - 0.82, 0.05);
  pants.both(loft(leg, 12, 20, {
    from: tuck,
    off: (a, y) => crease(a, y, 88, 4.2) * legSlack(y) * smooth(y, tuck, tuck + 0.025),
    shade: (a, y) => (0.84 + 0.16 * crease(a, y, 88, 4.2)) * lerp(0.62, 1, smooth(y, 0.08, 0.34)),
  }), bindLeg);

  if (style !== 5) {
    // Stand-up collar, open at the throat, with a lining.
    const collar = new Profile([[0, 0.09, 0.07, 0.085, 0, 0.012, 2, 1.462], [0.5, 0.079, 0.074, 0.078, 0, 0.01, 2, 1.512], [0.9, 0.083, 0.082, 0.082, 0, 0.012, 2, 1.55], [1, 0.079, 0.078, 0.078, 0, 0.012, 2, 1.553], [1.1, 0.074, 0.072, 0.073, 0, 0.012, 2, 1.548], [1.6, 0.066, 0.062, 0.066, 0, 0.012, 2, 1.49]]);
    jacket.add(sheet(16, 6, (u, v) => { const t = v * 1.6, gap = 0.17 * smooth(t, 0.15, 0.9); return collar.point(FRONT + lerp(gap, TAU - gap, u), t).add(new THREE.Vector3(0, -0.02 * bell(u < 0.5 ? u : 1 - u, 0.12) * smooth(t, 0.4, 0.9), 0)); }, (_u, v) => (v > 0.66 ? 0.45 : 0.9)), (_x, y) => { const n = 0.5 * smooth(y, 1.48, 1.55); return [[B.chest, 1 - n], [B.neck, n]]; });
  }

  // Boots.
  const boot = new Profile([
    [0.022, 0.046, 0.172, 0.072, J.hipX + 0.004, 0, 2.5], [0.04, 0.05, 0.178, 0.075, J.hipX + 0.004, 0, 2.5], [0.066, 0.047, 0.165, 0.073, J.hipX + 0.003, 0, 2.4], [0.088, 0.042, 0.128, 0.069, J.hipX + 0.002, 0, 2.2], [0.108, 0.042, 0.088, 0.066, J.hipX], [0.135, 0.044, 0.065, 0.064, J.hipX, 0.004], [0.18, 0.049, 0.055, 0.064, J.hipX, 0.007], [0.235, 0.054, 0.056, 0.066, J.hipX, 0.007], [0.25, 0.05, 0.052, 0.06, J.hipX, 0.007],
  ]);
  const leather = soldier ? 0x4b4335 : style % 2 ? 0x4a3526 : 0x34302c;
  detail.both(loft(boot, 12, soldier ? 9 : 7, { to: soldier ? 0.25 : 0.17, shade: (a, y) => (y > 0.06 && y < 0.19 && Math.abs(a - FRONT) < 0.5 ? 0.6 : 0.92) * (0.9 + 0.1 * Math.sin(y * 140)) }), bindBoot, leather);
  const sole = new Profile([[0, 0.046, 0.182, 0.076, J.hipX + 0.004, 0, 2.6], [0.006, 0.051, 0.187, 0.081, J.hipX + 0.004, 0, 2.6], [0.024, 0.053, 0.187, 0.081, J.hipX + 0.004, 0, 2.6], [0.03, 0.049, 0.18, 0.077, J.hipX + 0.004, 0, 2.6]]);
  detail.both(loft(sole, 14, 3, { caps: 'b', off: (a) => -0.007 * bell(Math.abs(Math.cos(a)) - 1, 0.12) }), bindBoot, 0x17150f);
  for (let k = 0; k < 4; k++) {
    const y = 0.079 + k * 0.016, q = boot.point(FRONT, y, 0.002);
    detail.both(moved(plain(0.044 - k * 0.003, 0.005, 0.006), J.hipX, q.y, q.z, 0.9 - k * 0.12, 0, k % 2 ? 0.1 : -0.1), bindBoot, soldier ? 0x26231c : 0x8a7c62);
  }

  // Belt and buckle.
  const waist = new Profile([[0.9, 0.166, 0.11, 0.126, 0, 0, 2.3], [0.99, 0.166 * GIRTH[build][0] + 0.004, 0.118 * GIRTH[build][1] + 0.004, 0.118, 0, 0, 2.3]]);
  if (soldier) {
    const over = new Profile([[0.985, 0.178, 0.133, 0.133, 0, 0, 2.3], [1.0, 0.184, 0.139, 0.139, 0, 0, 2.3], [1.03, 0.184, 0.139, 0.139, 0, 0, 2.3], [1.045, 0.176, 0.131, 0.131, 0, 0, 2.3]]);
    detail.add(loft(over, 18, 3), bindTorso, 0x35362d);
    for (const a of [0.55, 2.55, 3.35, 5.0, 5.7]) detail.add(panel(over, a - 0.17, a + 0.17, 0.985, 1.045, 0.004, 0.03), bindTorso, 0x44463a);
  } else {
    detail.add(loft(waist, 18, 2, { from: 0.912, to: 0.946, off: (_a, y) => (Math.abs(y - 0.929) < 0.01 ? 0.004 : 0.001) }), bindPelvis, 0x2a1e15);
    detail.add(moved(block(0.04, 0.032, 0.01), 0, 0.929, -0.119), bindPelvis, 0x9a8f74);
  }

  const flap = (a: number, half: number, lo: number, hi: number) => {
    jacket.add(panel(torso, a - half, a + half, lo, hi - 0.014, 0.001, 0.0055, 4, 4, 0.16, torsoOff), bindTorso, 0xe4e4e4);
    jacket.add(panel(torso, a - half * 1.06, a + half * 1.06, hi - 0.03, hi, 0.002, 0.0085, 4, 3, 0.16, torsoOff), bindTorso, 0xf6f6f6);
  };
  if (!soldier) {
    for (const side of [-1, 1]) {
      flap(FRONT + side * 0.62, 0.22, 1.235, 1.335);
      flap(FRONT + side * 0.78, 0.27, 1.02, 1.13);
      // Pack straps run over each shoulder.
      const s = overShoulder(torso, 0.098 * side, 1.12, 1.3, 0.004);
      detail.add(band(s.pts, s.ns, 0.036, 0.011), bindTorso, 0x2e2a22);
      detail.add(moved(plain(0.034, 0.014, 0.012), 0.098 * side, 1.2, s.pts[2].z - 0.004), bindTorso, 0x15130f);
    }
    // Zip: a dark tape with a pale pull.
    detail.add(panel(torso, FRONT - 0.055, FRONT + 0.055, 0.94, 1.45, 0.001, 0.0045, 3, 10, 0.16, torsoOff), bindTorso, 0x14130f);
    detail.add(panel(torso, FRONT - 0.02, FRONT + 0.02, 0.94, 1.425, 0.005, 0.0045, 3, 10, 0.16, torsoOff), bindTorso, 0x827c6e);
    addBackpack(detail, style);
  } else addArmour(detail, torso);
}

function addBackpack(detail: Sculpt, style: number) {
  const cloth = [0x5a4a34, 0x3f4636, 0x3a4048, 0x54352c][style % 4], dark = 0x25211b, z = 0.198;
  const pack = new Profile([[1.055, 0.06, 0.03, 0.03, 0, z, 3], [1.065, 0.11, 0.055, 0.055, 0, z, 3.4], [1.1, 0.134, 0.066, 0.07, 0, z, 3.6], [1.25, 0.138, 0.066, 0.076, 0, z, 3.6], [1.38, 0.128, 0.066, 0.064, 0, z - 0.004, 3.4], [1.43, 0.118, 0.064, 0.056, 0, z - 0.008, 3.2]]);
  detail.add(loft(pack, 16, 7, { caps: 'b', off: (a, y) => 0.004 * crease(a, y, 45, 1.1), shade: (a, y) => 0.82 + 0.18 * crease(a, y, 45, 1.1) }), bindChest, cloth);
  const lid = new Profile([[1.385, 0.13, 0.068, 0.07, 0, z - 0.006, 3.4], [1.4, 0.139, 0.073, 0.08, 0, z - 0.006, 3.4], [1.44, 0.132, 0.07, 0.074, 0, z - 0.008, 3.2], [1.468, 0.1, 0.05, 0.055, 0, z - 0.008, 2.8], [1.476, 0.05, 0.025, 0.03, 0, z - 0.008]]);
  detail.add(loft(lid, 16, 4, { caps: 't', shade: (_a, y) => (y < 1.4 ? 0.6 : 1) }), bindChest, cloth);
  detail.add(moved(block(0.17, 0.13, 0.05, 0.4), 0, 1.155, z + 0.078), bindChest, new THREE.Color(cloth).multiplyScalar(0.86));
  for (const side of [-1, 1]) {
    detail.add(moved(plain(0.018, 0.13, 0.01), 0.07 * side, 1.345, z + 0.074), bindChest, dark);
    detail.add(moved(plain(0.024, 0.018, 0.012), 0.07 * side, 1.31, z + 0.078), bindChest, 0x8d8468);
  }
  if (style % 2 === 0) {
    detail.add(moved(rod(0.047, 0.047, 0.29, 10), 0, 1.04, z + 0.01, 0, 0, FRONT), bindChest, [0x4c5158, 0x6b5b3d][(style / 2) % 2]);
    for (const x of [-0.08, 0.08]) detail.add(moved(rod(0.0495, 0.0495, 0.016, 10), x, 1.04, z + 0.01, 0, 0, FRONT), bindChest, dark);
  } else detail.add(moved(rod(0.03, 0.03, 0.17, 9), 0.158, 1.16, z), bindChest, 0x55636b).add(moved(rod(0.018, 0.018, 0.03, 7), 0.158, 1.26, z), bindChest, 0x1a1a1a);
}

function addArmour(detail: Sculpt, torso: Profile) {
  const tan = 0x5b5a48, dark = 0x3d3e33;
  for (const back of [0, Math.PI]) {
    detail.add(panel(torso, FRONT + back - 1.0, FRONT + back + 1.0, 1.1, 1.425, 0.012, 0.016, 8, 8, 0.07), bindTorso, tan);
    for (let k = 0; k < 3; k++) detail.add(panel(torso, FRONT + back - 0.86, FRONT + back + 0.86, 1.245 + k * 0.04, 1.265 + k * 0.04, 0.026, 0.006, 6, 2, 0.05), bindTorso, dark);
  }
  detail.add(loft(torso, 18, 3, { from: 1.1, to: 1.24, off: (_a, y) => (y < 1.105 || y > 1.235 ? 0.004 : 0.014) }), bindTorso, dark);
  for (let k = -1; k <= 1; k++) {
    const a = FRONT + k * 0.46;
    detail.add(panel(torso, a - 0.2, a + 0.2, 1.09, 1.215, 0.026, 0.03, 4, 5), bindTorso, 0x504f3e);
    detail.add(panel(torso, a - 0.21, a + 0.21, 1.19, 1.235, 0.028, 0.034, 4, 3), bindTorso, tan);
  }
  // Radio with a stub aerial, and a small assault pack with a hydration hose.
  const r = torso.point(FRONT + 0.72, 1.33, 0.045);
  detail.add(moved(block(0.05, 0.085, 0.03), r.x, r.y, r.z, 0, 0.5), bindTorso, 0x1f2222);
  detail.add(moved(rod(0.006, 0.004, 0.13, 5), r.x - 0.012, r.y + 0.1, r.z + 0.004), bindTorso, 0x151616);
  const pack = new Profile([[1.12, 0.07, 0.03, 0.03, 0, 0.2, 3], [1.13, 0.105, 0.045, 0.045, 0, 0.2, 3.4], [1.25, 0.112, 0.05, 0.058, 0, 0.2, 3.6], [1.38, 0.104, 0.048, 0.044, 0, 0.2, 3.4], [1.41, 0.07, 0.03, 0.026, 0, 0.198, 3]]);
  detail.add(loft(pack, 14, 5, { caps: 'bt' }), bindChest, 0x4d4d3d);
  for (const y of [1.18, 1.3]) detail.add(moved(plain(0.2, 0.018, 0.012), 0, y, 0.258), bindChest, dark);
  for (const side of [-1, 1]) {
    const s = overShoulder(torso, 0.1 * side, 1.36, 1.36, 0.007, 10);
    detail.add(band(s.pts, s.ns, 0.056, 0.018), bindTorso, tan);
  }
  // Knee and elbow pads.
  const knee = new Profile([[0.42, 0.06, 0.064, 0.06, J.hipX], [0.51, 0.064, 0.074, 0.06, J.hipX], [0.58, 0.066, 0.076, 0.07, J.hipX]]);
  detail.both(panel(knee, FRONT - 1.05, FRONT + 1.05, 0.425, 0.575, 0.003, 0.016, 6, 6, 0.2), (side) => (_x, y) => { const t = smooth(y, 0.46, 0.54) * 0.6; return [[pick(side, B.shinL, B.shinR), 1 - t], [pick(side, B.thighL, B.thighR), t]]; }, 0x2a2c28);
  for (const y of [0.44, 0.56]) detail.both(loft(knee, 14, 2, { from: y - 0.011, to: y + 0.011, off: () => 0.0045 }), bindLeg, 0x23241f);
  // Holster on the right thigh.
  detail.add(moved(block(0.034, 0.15, 0.085, 0.3), J.hipX + 0.098, 0.79, -0.005, 0.1), bindLeg(1), 0x202220);
  detail.add(moved(block(0.026, 0.07, 0.04, 0.35), J.hipX + 0.1, 0.885, 0.022, 0.3), bindLeg(1), 0x141515);
}

// ---- Hands ----------------------------------------------------------------------------------

/** A right hand hanging down, palm to the thigh (-x), thumb forward. */
function addHands(target: Sculpt, build: number, glove: boolean) {
  const x0 = J.shoulderX * SHOULDER[build], size = build === 2 ? 0.93 : 1, fat = glove ? 0.0022 : 0;
  const tint: THREE.ColorRepresentation = glove ? 0x2b2c29 : 0xffffff;
  const palm = new Profile([
    [KNUCKLE - 0.004, 0.0105, 0.036, 0.036, x0, 0, 2.6], [KNUCKLE + 0.012, 0.0145, 0.0415, 0.0395, x0, 0, 2.6], [KNUCKLE + 0.045, 0.0165, 0.041, 0.037, x0, 0, 2.5], [WRIST - 0.012, 0.0165, 0.031, 0.029, x0, 0, 2.3], [WRIST + 0.02, 0.019, 0.026, 0.025, x0, 0, 2.1], [WRIST + 0.05, 0.022, 0.028, 0.027, x0],
  ]);
  target.both(loft(palm, 9, 5, { caps: 'b', off: () => fat, shade: (a) => (Math.cos(a) < -0.5 ? 1.06 : 0.96) }), bindHand, tint);
  const finger = (z: number, length: number, r: number) => {
    const top = KNUCKLE + 0.008, tip = KNUCKLE - length * size;
    const f = new Profile([[tip, r * 0.35, r * 0.35, r * 0.35, x0 - 0.001, z], [tip + 0.005, r * 0.8, r * 0.8, r * 0.8, x0 - 0.0005, z], [tip + 0.02, r * 0.92, r * 0.92, r * 0.92, x0, z], [MIDDLE, r, r, r, x0, z], [MIDDLE + 0.02, r * 0.96, r * 0.96, r * 0.96, x0, z], [top, r * 1.12, r * 1.12, r * 1.12, x0, z]]);
    target.both(loft(f, 5, 5, { caps: 'b', off: () => fat, shade: (_a, y) => 0.9 + 0.1 * Math.cos((y - MIDDLE) * 160) }), bindHand, tint);
  };
  finger(-0.0295, 0.076, 0.0092); finger(-0.0098, 0.085, 0.0095); finger(0.01, 0.079, 0.0092); finger(0.0285, 0.063, 0.0082);
  const thumb = new Profile([[0, 0.003, 0.003, 0.003], [0.005, 0.0082, 0.0085, 0.0085], [0.03, 0.0098, 0.0102, 0.0102], [0.055, 0.0125, 0.0125, 0.0125], [0.08, 0.013, 0.016, 0.016]]);
  target.both(moved(loft(thumb, 6, 4, { caps: 'b', off: () => fat }), x0 - 0.017, WRIST - 0.097, -0.052, 0.42, 0, 0.18), (side) => only(pick(side, B.handL, B.handR)), tint);
  if (glove) {
    target.both(moved(block(0.012, 0.024, 0.074, 0.4), x0 + 0.016, KNUCKLE + 0.004, 0), (side) => only(pick(side, B.handL, B.handR)), 0x15161a);
    const cuff = new Profile([[WRIST - 0.002, 0.024, 0.033, 0.032, x0], [WRIST + 0.05, 0.03, 0.036, 0.035, x0]]);
    target.both(loft(cuff, 9, 1, { off: () => 0.008 }), (side) => only(pick(side, B.foreL, B.foreR)), 0x1b1c1a);
  }
}

// ---- Assembly -------------------------------------------------------------------------------

export const SLOTS = ['jacket', 'pants', 'skin', 'detail', 'hair', 'lamp'] as const;
export type Slot = (typeof SLOTS)[number];
export interface HumanLook { build: number; style: number; soldier: boolean }

/** Chest lamp position in the bind pose. */
export const LAMP = { x: 0.1, y: 1.38, z: -0.19 } as const;

/** Layers stay on the figure's skinned batches, including in a disguise. */
function fieldKit(detail:Sculpt,build:number,soldier:boolean){
  const torso=torsoProfile(build), webbing=0x302f2b, steel=0x8c968e, canvas=0x515749;
  const tube=(points:number[][],radius:number,c:number,bind:Bind)=>{
    const path=new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p)));
    detail.add(fromGeometry(new THREE.TubeGeometry(path,14,radius,6,false)),bind,c);
  };
  // Chest rig with a rescue harness on the investigators and a quick
  // release over the ballistic plate on the armed team.
  const lift=soldier?.033:.015;
  detail.add(panel(torso,FRONT-.84,FRONT+.84,1.273,1.313,lift,.007,12,3),bindTorso,webbing);
  for(const side of [-1,1]){
    const p=torso.point(FRONT+side*.61,1.293,lift+.01);
    detail.add(moved(block(.054,.058,.018),p.x,p.y,p.z,0,side*.42),bindTorso,0x1c2021);
    detail.add(moved(plain(.036,.014,.019),p.x,p.y,p.z-.004,0,side*.42),bindTorso,steel);
  }
  const at=torso.point(FRONT,1.164,lift);
  if(!soldier){
    detail.add(moved(block(.145,.104,.05),0,at.y,at.z-.009),bindTorso,canvas);
    detail.add(moved(plain(.147,.029,.013),0,at.y+.028,at.z-.031),bindTorso,webbing);
    detail.add(moved(plain(.027,.037,.01),0,at.y+.015,at.z-.042),bindTorso,steel);
  }
  const depth=soldier?.252:.275;
  // An emergency pack with a contrasting sewn patch and pull loops.
  detail.add(moved(block(.174,.099,.046),0,1.161,depth),bindChest,0x343b35);
  detail.add(moved(plain(.062,.069,.009),0,1.16,depth+.024),bindChest,0xa5682f);
  for(const [w,h] of [[.013,.052],[.046,.013]])
    detail.add(moved(plain(w,h,.01),0,1.16,depth+.026),bindChest,0xeee1bb);
  for(const x of [-.065,.065]){
    detail.add(moved(block(.018,.106,.015),x,1.165,depth+.024),bindChest,webbing);
    detail.add(moved(plain(.023,.014,.016),x,1.154,depth+.027),bindChest,steel);
  }
  tube([[.098,1.32,depth-.033],[.156,1.44,.118],[.135,1.501,.013],[.128,1.466,-.091],[.096,1.377,-.163]],.009,webbing,bindTorso);
  if(!soldier)return;

  // Fitted rubber half mask with twin cartridges and a metal exhale valve.
  detail.add(moved(ball(1,14,9),0,CHIN+.047,-.082,.21,0,0,.065,.056,.045),bindHead,0x242929);
  detail.add(moved(rod(.018,.021,.017,12),0,CHIN+.04,-.128,-FRONT),bindHead,steel);
  detail.add(moved(rod(.015,.015,.018,12),0,CHIN+.04,-.13,-FRONT),bindHead,0x111517);
  for(const side of [-1,1]){
    const center=new THREE.Vector3(side*.055,CHIN+.042,-.102);
    const tilt=new THREE.Euler(-1.72,0,-side*.64,'XYZ');
    const axis=new THREE.Vector3(0,1,0).applyEuler(tilt);
    for(const [r,h,d,c] of [[.031,.029,0,webbing],[.032,.008,.012,0x99733b],[.026,.008,.019,0x171a18]]){
      const p=center.clone().addScaledVector(axis,d);
      detail.add(moved(rod(r,r,h,12),p.x,p.y,p.z,-1.72,0,-side*.64),bindHead,c);
    }
    tube([[side*.039,CHIN+.074,-.098],[side*.066,CHIN+.088,-.061],[side*.08,CHIN+.112,-.016]],.006,webbing,bindHead);
    // Headset rails and a lit edge on the raised visor.
    detail.add(moved(plain(.026,.006,.008),side*.033,CHIN+.183,-.113,0,-side*.36),bindHead,0xbba06d);
  }
  tube([[-.097,1.659,0],[-.108,1.619,-.044],[-.079,1.583,-.124],[-.034,1.579,-.137]],.003,steel,bindHead);
  detail.add(moved(block(.025,.016,.017),-.031,1.579,-.138),bindHead,0x17191c);
}

function sculpt(look: HumanLook): Record<Slot, THREE.BufferGeometry> {
  const s = { jacket: new Sculpt(), pants: new Sculpt(), skin: new Sculpt(), detail: new Sculpt(), hair: new Sculpt(), lamp: new Sculpt() };
  addClothes(s.jacket, s.pants, s.detail, look.build, look.soldier, look.soldier ? 0 : look.style);
  addHead(s.skin, s.detail, look.soldier ? s.detail : s.hair, look.style === 6 ? 2 : look.style % 4 === 0 && look.build !== 2 ? 1 : 0, look.soldier ? 0x2a211b : undefined);
  addHands(look.soldier ? s.detail : s.skin, look.build, look.soldier);
  if (look.soldier) {
    addHelmet(s.detail, s.hair);
    // Team colour: shoulder patches and a square on the back plate, in the slot a civilian uses for hair.
    const sx = J.shoulderX * SHOULDER[look.build];
    const arm = new Profile([[1.27, 0.06, 0.066, 0.067, sx], [1.39, 0.064, 0.073, 0.075, sx - 0.005]]);
    s.hair.both(panel(arm, -0.75, 0.75, 1.29, 1.37, 0.002, 0.004, 5, 3), bindArm);
    s.hair.add(moved(block(0.09, 0.05, 0.008), 0, 1.24, 0.262), bindChest);
  } else addHeadgear(look.style, s.jacket, s.detail, s.hair);
  fieldKit(s.detail,look.build,look.soldier);
  // The lamp: a ribbed housing clipped to the chest around a bright lens.
  s.detail.add(moved(block(0.07, 0.07, 0.05, 0.35), LAMP.x, LAMP.y, LAMP.z + 0.018), bindChest, 0x1d1f21);
  s.detail.add(moved(rod(0.03, 0.033, 0.022, 14), LAMP.x, LAMP.y, LAMP.z - 0.012, -FRONT), bindChest, 0x4b5055);
  s.lamp.add(moved(rod(0.025, 0.025, 0.006, 14), LAMP.x, LAMP.y, LAMP.z - 0.022, -FRONT), bindChest);
  return { jacket: s.jacket.build(), pants: s.pants.build(), skin: s.skin.build(), detail: s.detail.build(), hair: s.hair.build(), lamp: s.lamp.build() };
}

const looks = new Map<string, Record<Slot, THREE.BufferGeometry>>();
export function bodyGeometry(look: HumanLook): Record<Slot, THREE.BufferGeometry> {
  const key = `${look.build}:${look.soldier ? 's' : 'c'}:${look.style}`;
  let found = looks.get(key);
  if (!found) {
    const made = sculpt(look);
    found = Object.fromEntries(SLOTS.map((slot) => [slot, geo(`human:${key}:${slot}`, () => made[slot])])) as Record<Slot, THREE.BufferGeometry>;
    looks.set(key, found);
  }
  return found;
}

/** Hand torch along -z, held at the origin: [housing, lens]. Rigid, parented to the hand. */
export function torchGeometry(): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const along = (s: Shape, z: number) => moved(s, 0, 0, z, -FRONT);
  const housing = geo('human:torch', () => {
    const s = new Sculpt();
    s.add(along(rod(0.0165, 0.0165, 0.15), 0), bindHead, 0x303438).add(along(rod(0.017, 0.029, 0.04, 14), -0.093), bindHead, 0x3c4146).add(along(rod(0.031, 0.031, 0.02, 14), -0.122), bindHead, 0x5a6067);
    return s.build();
  });
  return [housing, geo('human:torch-lens', () => new Sculpt().add(along(rod(0.025, 0.025, 0.004, 14), -0.133), bindHead).build())];
}

/** Woven cloth: fine threads over soft stains, used as both tint and bump. */
let cloth: THREE.DataTexture | undefined;
export function clothTexture(): THREE.DataTexture {
  if (cloth) return cloth;
  const size = 128, data = new Uint8Array(size * size * 4);
  const wave = (x: number, y: number) => Math.sin(TAU * (x * 2 + y) / size + 1.3 * Math.sin(TAU * (y * 2 - x) / size)) + 0.6 * Math.sin(TAU * (x * 3 - y * 4) / size + 2);
  let noise = 7;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    noise = (noise * 16807) % 2147483647;
    const thread = ((x >> 1) + (y >> 1)) % 2 ? 1 : 0, value = 214 + thread * 18 + wave(x, y) * 9 + (noise / 2147483647 - 0.5) * 22;
    const k = (y * size + x) * 4;
    data[k] = data[k + 1] = data[k + 2] = Math.max(0, Math.min(255, value));
    data[k + 3] = 255;
  }
  cloth = new THREE.DataTexture(data, size, size);
  cloth.wrapS = cloth.wrapT = THREE.RepeatWrapping;
  cloth.magFilter = THREE.LinearFilter;
  cloth.minFilter = THREE.LinearMipmapLinearFilter;
  cloth.generateMipmaps = true;
  cloth.anisotropy = 4;
  cloth.needsUpdate = true;
  cloth.userData.shared = true;
  return cloth;
}
