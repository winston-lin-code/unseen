/**
 * The Unseen's body: one continuous skinned mesh sculpted from a signed distance field (emaciated,
 * hunched, too tall, long clawed arms, digitigrade legs). Built once and shared by every avatar.
 *
 * The field is meshed with surface nets in a handful of oriented boxes, each at the resolution its
 * detail needs; neighbouring boxes overlap and sample the same field, so there are no seams. Normals
 * and ambient occlusion come from the field itself, which keeps ribs and eye sockets crisp at a
 * modest triangle count. Feet at y = 0, facing -z; "right" is +x.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { geo } from './avatarBase';

type V3 = readonly [number, number, number];

/** Rest joints (right side; the left mirrors x). All bones rest unrotated. */
export const REST = {
  hips: [0, 1.04, 0.06], spine: [0, 1.14, 0.075], chest: [0, 1.36, 0.075], neck: [0, 1.66, -0.02], head: [0, 1.82, -0.19], jaw: [0, 1.795, -0.2],
  shoulder: [0.195, 1.63, -0.015], elbow: [0.33, 1.21, 0.0], wrist: [0.42, 0.785, -0.04], knuckles: [0.445, 0.67, -0.05],
  hip: [0.092, 1.02, 0.05], knee: [0.125, 0.6, -0.1], hock: [0.13, 0.27, 0.13], ball: [0.13, 0.035, -0.01],
} as const satisfies Record<string, V3>;

export const BONE = {
  hips: 0, spine: 1, chest: 2, neck: 3, head: 4, jaw: 5,
  /** upper arm, forearm, hand, fingers */ armL: 6, armR: 10,
  /** thigh, shin, foot (metatarsal), toes */ legL: 14, legR: 18,
  count: 22,
} as const;

// ---- Field -------------------------------------------------------------------------------------

interface Prim {
  /** Smooth blend width; `cut` carves instead of adding. */
  k: number; cut: boolean;
  cx: number; cy: number; cz: number; reach: number;
  d(x: number, y: number, z: number): number;
}

/** Math.hypot is several times slower, and this runs millions of times. */
const length = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z);

class Field {
  readonly prims: Prim[] = [];

  /** Tapered capsule a -> b. */
  cap(a: V3, b: V3, ra: number, rb: number, k = 0.02, cut = false) {
    const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], inv = 1 / (bx * bx + by * by + bz * bz || 1);
    this.prims.push({
      k, cut, cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, cz: (a[2] + b[2]) / 2, reach: Math.hypot(bx, by, bz) / 2 + Math.max(ra, rb),
      d(x, y, z) {
        const px = x - a[0], py = y - a[1], pz = z - a[2];
        const h = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) * inv));
        return length(px - bx * h, py - by * h, pz - bz * h) - (ra + (rb - ra) * h);
      },
    });
    return this;
  }

  chain(points: readonly V3[], radii: readonly number[], k = 0.02) {
    for (let i = 1; i < points.length; i++) this.cap(points[i - 1], points[i], radii[i - 1], radii[i], k);
    return this;
  }

  /** Ellipsoid, optionally pitched about x. */
  ball(c: V3, r: V3, k = 0.02, cut = false, pitch = 0) {
    const cs = Math.cos(pitch), sn = Math.sin(pitch);
    this.prims.push({
      k, cut, cx: c[0], cy: c[1], cz: c[2], reach: Math.max(r[0], r[1], r[2]),
      d(x, y, z) {
        const px = x - c[0], qy = y - c[1], qz = z - c[2];
        const py = qy * cs + qz * sn, pz = qz * cs - qy * sn;
        const k0 = length(px / r[0], py / r[1], pz / r[2]);
        const k1 = length(px / (r[0] * r[0]), py / (r[1] * r[1]), pz / (r[2] * r[2]));
        return k1 < 1e-6 ? -Math.min(r[0], r[1], r[2]) : (k0 * (k0 - 1)) / k1;
      },
    });
    return this;
  }

  /** Distance at a point; the field is symmetric in x. */
  at(px: number, y: number, z: number): number {
    const x = Math.abs(px);
    let d = 1e3;
    for (const p of this.prims) {
      // Cheap bound: skip primitives that cannot change the result here.
      const far = length(x - p.cx, y - p.cy, z - p.cz) - p.reach * (p.cut ? 1 : 1.02);
      if (p.cut) {
        if (-far <= d - p.k) continue;
        const c = -p.d(x, y, z), h = Math.max(p.k - Math.abs(d - c), 0) / p.k;
        d = Math.max(d, c) + h * h * p.k * 0.25;
      } else {
        if (far > d + p.k) continue;
        const c = p.d(x, y, z), h = Math.max(p.k - Math.abs(d - c), 0) / p.k;
        d = Math.min(d, c) - h * h * p.k * 0.25;
      }
    }
    return d;
  }
}

const off = (p: V3, x: number, y: number, z: number): V3 => [p[0] + x, p[1] + y, p[2] + z];
const mix = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function sculptBody(): Field {
  const f = new Field();
  const R = REST;
  // Pelvis: a bare basin with the hip bones pushing through.
  f.ball([0, 1.045, 0.055], [0.094, 0.07, 0.07], 0.05);
  f.cap([0.03, 1.075, 0.11], [0.1, 1.105, 0.05], 0.016, 0.016, 0.03);
  f.cap([0.1, 1.105, 0.05], [0.08, 1.05, -0.008], 0.016, 0.011, 0.03);
  // Waist: little more than the spine and the skin over it.
  f.chain([[0, 1.05, 0.07], [0, 1.2, 0.085], [0, 1.36, 0.075]], [0.056, 0.047, 0.09], 0.05);
  // Rib cage, tipped forward by the hunch.
  f.ball([0, 1.475, 0.03], [0.128, 0.2, 0.108], 0.05, false, -0.2);
  f.ball([0, 1.6, -0.005], [0.12, 0.085, 0.092], 0.05);
  f.cap([0.06, 1.38, 0.05], [0.05, 1.12, 0.06], 0.045, 0.022, 0.05);
  // Belly drawn up under the ribs.
  f.ball([0, 1.25, -0.085], [0.1, 0.12, 0.08], 0.05, true);
  // Ribs: arcs from the spine, round the side, down to the front.
  for (let i = 0; i < 7; i++) {
    const y0 = 1.635 - i * 0.052;
    const t = (y0 - 1.475) / 0.215;
    const swell = Math.sqrt(Math.max(0.2, 1 - t * t * 0.55));
    const a = 0.123 * swell, b = 0.1 * swell, cz = 0.03 - (y0 - 1.475) * 0.2;
    const end = i < 5 ? 2.5 : 2.2 - (i - 5) * 0.25;
    let prev: V3 | undefined;
    for (let s = 0; s <= 6; s++) {
      const th = 0.32 + (end - 0.32) * (s / 6);
      // Ends sink back under the skin.
      const sink = s === 6 ? 0.86 : 1;
      const p: V3 = [Math.sin(th) * a * sink, y0 - 0.1 * Math.pow(s / 6, 1.4) + 0.012, cz + Math.cos(th) * b * sink];
      if (prev) f.cap(prev, p, 0.0115, s === 6 ? 0.007 : 0.0115, 0.016);
      prev = p;
    }
  }
  f.cap([0, 1.62, -0.105], [0, 1.45, -0.085], 0.013, 0.008, 0.02);
  // Collar bones and shoulder blades standing proud of the back.
  f.cap([0.012, 1.652, -0.098], [0.18, 1.672, -0.03], 0.0105, 0.012, 0.012);
  f.ball([0.088, 1.565, 0.1], [0.052, 0.09, 0.03], 0.035, false, 0.16);
  f.cap([0.035, 1.595, 0.118], [0.185, 1.655, 0.03], 0.013, 0.018, 0.026);
  f.cap([0.05, 1.63, 0.112], [0.086, 1.478, 0.118], 0.011, 0.012, 0.022);
  f.cap([0, 1.42, 0.08], [0, 1.64, 0.055], 0.055, 0.05, 0.05);
  // Spine ridge: vertebrae as raised, backswept knuckles.
  for (let i = 0; i < 14; i++) {
    const y = 1.02 + i * 0.049;
    const z = 0.122 + 0.012 * Math.sin((y - 1.02) * 4.2) - Math.max(0, y - 1.52) * 0.34;
    const big = 0.6 + 0.4 * Math.sin(((i + 1) / 16) * Math.PI);
    f.cap([0, y, z - 0.02], [0, y + 0.013, z + 0.026 * big], 0.017 * big, 0.0075, 0.014);
  }
  // Neck: thin, craned forward, roped with tendon.
  f.chain([[0, 1.62, 0.02], [0, 1.72, -0.05], [0, 1.815, -0.13]], [0.05, 0.034, 0.036], 0.03);
  f.cap([0.022, 1.645, -0.08], [0.028, 1.785, -0.125], 0.008, 0.01, 0.02);
  f.cap([0.016, 1.74, -0.03], [0.175, 1.64, 0.0], 0.026, 0.026, 0.05);
  f.ball([0, 1.63, -0.01], [0.105, 0.05, 0.07], 0.05);

  // Arms: wire-thin, knotted at the joints.
  f.ball(off(R.shoulder, 0.006, 0, 0), [0.041, 0.044, 0.042], 0.03);
  f.cap(R.shoulder, R.elbow, 0.031, 0.0215, 0.02);
  f.cap(mix(R.shoulder, R.elbow, 0.25), mix(R.shoulder, R.elbow, 0.62), 0.03, 0.022, 0.02);
  f.ball(off(R.elbow, 0, 0, 0.006), [0.028, 0.032, 0.032], 0.014);
  f.cap(off(R.elbow, 0, -0.02, 0.004), off(mix(R.elbow, R.wrist, 0.42), 0.004, 0, 0.004), 0.0285, 0.022, 0.018);
  f.cap(off(R.elbow, 0.01, 0, 0.008), off(R.wrist, 0.012, 0, 0.004), 0.013, 0.012, 0.012);
  f.cap(off(R.elbow, -0.01, 0, -0.008), off(R.wrist, -0.01, 0, -0.004), 0.013, 0.0125, 0.012);
  f.ball(off(R.wrist, 0, 0, -0.004), [0.023, 0.022, 0.018], 0.012);
  // Palm: a narrow fan of bones.
  for (const s of [-1, 0, 1]) f.cap(off(R.wrist, s * 0.008, -0.01, 0), off(R.knuckles, s * 0.026, 0, 0), 0.012, 0.0125, 0.012);

  // Legs: high hock, knees that never straighten.
  f.cap(R.hip, R.knee, 0.057, 0.029, 0.04);
  f.cap(off(R.hip, 0.008, -0.06, -0.022), off(mix(R.hip, R.knee, 0.72), 0.006, 0, -0.018), 0.038, 0.024, 0.02);
  f.cap(off(R.hip, -0.012, -0.05, 0.03), off(mix(R.hip, R.knee, 0.8), 0, 0, 0.022), 0.034, 0.014, 0.02);
  f.ball(off(R.knee, 0, 0, -0.01), [0.034, 0.04, 0.036], 0.015);
  f.cap(R.knee, R.hock, 0.029, 0.017, 0.02);
  f.cap(off(mix(R.knee, R.hock, 0.12), 0, 0, 0.022), off(mix(R.knee, R.hock, 0.5), 0, -0.004, 0.016), 0.026, 0.013, 0.022);
  f.cap(off(R.knee, 0, -0.03, 0.05), off(R.hock, 0, 0.012, 0.014), 0.007, 0.008, 0.02);
  f.ball(off(R.hock, 0, 0.004, 0.012), [0.023, 0.028, 0.03], 0.014);
  f.cap(R.hock, R.ball, 0.02, 0.022, 0.016);
  for (const s of [-1, 1]) f.cap(off(R.hock, s * 0.006, -0.04, -0.01), off(R.ball, s * 0.022, 0.0, -0.008), 0.0115, 0.0145, 0.012);
  return f;
}

/** Skull without the lower jaw. */
function sculptHead(): Field {
  const f = new Field();
  // Long, narrow cranium swept up and back, pinched at the temples.
  f.ball([0, 1.915, -0.165], [0.066, 0.076, 0.118], 0.03, false, -0.5);
  f.ball([0, 1.9, -0.125], [0.054, 0.055, 0.085], 0.05, false, -0.5);
  f.ball([0, 1.935, -0.2], [0.058, 0.05, 0.08], 0.05);
  // Long flat face, drawn out toward the teeth.
  f.ball([0, 1.848, -0.25], [0.049, 0.085, 0.053], 0.035);
  f.cap([0, 1.778, -0.283], [0.036, 1.79, -0.246], 0.0175, 0.014, 0.022);
  // Heavy brow falling outward, cheekbones, temples.
  f.cap([0.004, 1.888, -0.3], [0.056, 1.904, -0.262], 0.0135, 0.011, 0.018);
  f.cap([0.024, 1.826, -0.288], [0.062, 1.85, -0.222], 0.0115, 0.0095, 0.016);
  f.cap([0.062, 1.85, -0.222], [0.058, 1.868, -0.16], 0.0095, 0.007, 0.018);
  // Nose: only the stub is left.
  f.cap([0, 1.882, -0.302], [0, 1.852, -0.307], 0.0085, 0.006, 0.014);
  // Hollows: slanted sockets, nose, cheeks, temples.
  f.cap([0.02, 1.859, -0.311], [0.042, 1.869, -0.292], 0.0195, 0.0185, 0.009, true);
  f.ball([0.006, 1.829, -0.311], [0.0058, 0.0165, 0.02], 0.006, true);
  f.ball([0.069, 1.806, -0.25], [0.028, 0.036, 0.042], 0.018, true);
  f.ball([0.086, 1.905, -0.232], [0.026, 0.034, 0.04], 0.026, true);
  // Roof of the mouth.
  f.ball([0, 1.76, -0.25], [0.031, 0.016, 0.05], 0.008, true);
  // Neck root, so the skull sits on something.
  f.cap([0, 1.815, -0.13], [0, 1.86, -0.16], 0.034, 0.04, 0.03);
  return f;
}

function sculptJaw(): Field {
  const f = new Field();
  f.cap([0.053, 1.835, -0.185], [0.048, 1.752, -0.205], 0.0115, 0.0115, 0.014);
  f.cap([0.048, 1.752, -0.205], [0.023, 1.724, -0.283], 0.0115, 0.0115, 0.014);
  f.cap([0.023, 1.724, -0.283], [0, 1.716, -0.296], 0.0115, 0.0125, 0.014);
  // Skin stretched between the bones.
  f.cap([0, 1.738, -0.195], [0, 1.722, -0.28], 0.022, 0.012, 0.035);
  f.ball([0, 1.76, -0.24], [0.03, 0.021, 0.047], 0.008, true);
  return f;
}

// ---- Meshing -----------------------------------------------------------------------------------

interface Box { from: V3; to: V3; /** half width across x and z of the box's own frame */ hx: number; hz: number; pad: number; cell: V3 }
interface Raw { p: number[]; n: number[]; ao: number[]; index: number[] }

const gradient = new THREE.Vector3();
function fieldNormal(f: Field, x: number, y: number, z: number, e = 0.0022) {
  // Four samples on a tetrahedron.
  const a = f.at(x + e, y - e, z - e), b = f.at(x - e, y - e, z + e), c = f.at(x - e, y + e, z - e), d = f.at(x + e, y + e, z + e);
  return gradient.set(a - b - c + d, -a - b + c + d, -a + b - c + d).normalize();
}

/** Naive surface nets inside an oriented box whose y axis runs from -> to. */
function surfaceNets(f: Field, box: Box, out: Raw) {
  const from = new THREE.Vector3(...box.from), to = new THREE.Vector3(...box.to);
  const ay = to.clone().sub(from);
  const len = ay.length() + box.pad * 2;
  ay.normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), ay);
  const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(q), az = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  const origin = from.clone().addScaledVector(ay, -box.pad).addScaledVector(ax, -box.hx).addScaledVector(az, -box.hz);
  const nx = Math.ceil((box.hx * 2) / box.cell[0]), ny = Math.ceil(len / box.cell[1]), nz = Math.ceil((box.hz * 2) / box.cell[2]);
  const sx = (box.hx * 2) / nx, sy = len / ny, sz = (box.hz * 2) / nz;
  const X = nx + 1, Y = ny + 1, Z = nz + 1;
  const values = new Float32Array(X * Y * Z);
  const point = (i: number, j: number, k: number, v: THREE.Vector3) => v.copy(origin).addScaledVector(ax, i * sx).addScaledVector(ay, j * sy).addScaledVector(az, k * sz);
  const v = new THREE.Vector3();
  for (let k = 0; k < Z; k++) for (let j = 0; j < Y; j++) for (let i = 0; i < X; i++) {
    point(i, j, k, v);
    values[i + X * (j + Y * k)] = f.at(v.x, v.y, v.z);
  }
  const cells = new Int32Array(nx * ny * nz).fill(-1);
  const at = (i: number, j: number, k: number) => values[i + X * (j + Y * k)];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let count = 0, ox = 0, oy = 0, oz = 0;
    for (let axis = 0; axis < 3; axis++) for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      const i0 = axis === 0 ? 0 : a, j0 = axis === 1 ? 0 : axis === 0 ? a : b, k0 = axis === 2 ? 0 : b;
      const v0 = at(i + i0, j + j0, k + k0);
      const v1 = at(i + (axis === 0 ? 1 : i0), j + (axis === 1 ? 1 : j0), k + (axis === 2 ? 1 : k0));
      if (v0 < 0 === v1 < 0) continue;
      const t = v0 / (v0 - v1);
      ox += axis === 0 ? t : i0; oy += axis === 1 ? t : j0; oz += axis === 2 ? t : k0;
      count++;
    }
    if (!count) continue;
    point(i + ox / count, j + oy / count, k + oz / count, v);
    // Pull the vertex onto the true surface.
    const toward = fieldNormal(f, v.x, v.y, v.z);
    for (let s = 0; s < 2; s++) v.addScaledVector(toward, -0.85 * Math.max(-0.008, Math.min(0.008, f.at(v.x, v.y, v.z))));
    const n = fieldNormal(f, v.x, v.y, v.z);
    let occlusion = 0;
    for (let s = 1; s <= 4; s++) {
      const h = 0.011 * s;
      occlusion += Math.max(0, h - f.at(v.x + n.x * h, v.y + n.y * h, v.z + n.z * h)) / h * (1.15 - s * 0.17);
    }
    cells[i + nx * (j + ny * k)] = out.p.length / 3;
    out.p.push(v.x, v.y, v.z);
    out.n.push(n.x, n.y, n.z);
    out.ao.push(Math.max(0, 1 - occlusion * 0.5));
  }
  const cell = (i: number, j: number, k: number) => cells[i + nx * (j + ny * k)];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) out.index.push(a, c, b, a, d, c); else out.index.push(a, b, c, a, c, d);
  };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v0 = at(i, j, k) < 0;
    if (j > 0 && k > 0 && v0 !== at(i + 1, j, k) < 0) quad(cell(i, j - 1, k - 1), cell(i, j, k - 1), cell(i, j, k), cell(i, j - 1, k), !v0);
    if (i > 0 && k > 0 && v0 !== at(i, j + 1, k) < 0) quad(cell(i - 1, j, k - 1), cell(i - 1, j, k), cell(i, j, k), cell(i, j, k - 1), !v0);
    if (i > 0 && j > 0 && v0 !== at(i, j, k + 1) < 0) quad(cell(i - 1, j - 1, k), cell(i, j - 1, k), cell(i, j, k), cell(i - 1, j, k), !v0);
  }
}

// ---- Skinning ----------------------------------------------------------------------------------

interface Bone { id: number; a: V3; b: V3; r: number }
const RIGHT: Bone[] = [
  { id: 0, a: [0, 1.02, 0.06], b: [0, 1.1, 0.07], r: 0.085 },
  { id: 1, a: [0, 1.15, 0.075], b: [0, 1.32, 0.08], r: 0.06 },
  { id: 2, a: [0, 1.4, 0.06], b: [0, 1.6, 0.0], r: 0.125 },
  { id: 3, a: [0, 1.7, -0.04], b: [0, 1.785, -0.11], r: 0.035 },
  { id: 4, a: [0, 1.835, -0.15], b: [0, 1.87, -0.18], r: 0.036 },
  { id: BONE.armR, a: REST.shoulder, b: REST.elbow, r: 0.032 },
  { id: BONE.armR + 1, a: REST.elbow, b: REST.wrist, r: 0.026 },
  { id: BONE.armR + 2, a: REST.wrist, b: REST.knuckles, r: 0.024 },
  { id: BONE.legR, a: off(REST.hip, 0, -0.05, 0), b: REST.knee, r: 0.045 },
  { id: BONE.legR + 1, a: REST.knee, b: REST.hock, r: 0.028 },
  { id: BONE.legR + 2, a: REST.hock, b: REST.ball, r: 0.024 },
];

function segmentDistance(b: Bone, x: number, y: number, z: number) {
  const bx = b.b[0] - b.a[0], by = b.b[1] - b.a[1], bz = b.b[2] - b.a[2];
  const px = x - b.a[0], py = y - b.a[1], pz = z - b.a[2];
  const h = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
  return Math.hypot(px - bx * h, py - by * h, pz - bz * h) - b.r;
}

/** Four strongest bones for a point, as [index, weight] pairs written into the arrays. */
function skinPoint(x: number, y: number, z: number, indices: number[], weights: number[]) {
  const ax = Math.abs(x);
  const ranked = RIGHT.map((b) => ({ id: x < 0 && b.id >= BONE.armR ? b.id - 4 : b.id, d: segmentDistance(b, ax, y, z) })).sort((p, q) => p.d - q.d);
  let sum = 0;
  // The trunk bends as one long curve; limbs hinge.
  const soft = 0.015 + 0.03 * Math.max(0, Math.min(1, (0.2 - ax) / 0.06)) * Math.max(0, Math.min(1, (y - 1.0) / 0.1));
  const w = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) { w[i] = Math.exp(-(ranked[i].d - ranked[0].d) / soft); sum += w[i]; }
  for (let i = 0; i < 4; i++) { indices.push(ranked[i].id); weights.push(w[i] / sum); }
}

// ---- Assembly ----------------------------------------------------------------------------------

type Skin = number | ((x: number, y: number, z: number, i: number[], w: number[]) => void);
interface Tint { r: number; g: number; b: number }
const FLESH: Tint = { r: 0.118, g: 0.108, b: 0.1 };
const ROT: Tint = { r: 0.026, g: 0.022, b: 0.022 };

function finish(raw: Raw, skin: Skin, tint: (x: number, y: number, z: number) => Tint): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const count = raw.p.length / 3;
  const indices: number[] = [], weights: number[] = [];
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const x = raw.p[i * 3], y = raw.p[i * 3 + 1], z = raw.p[i * 3 + 2];
    if (typeof skin === 'number') { indices.push(skin, 0, 0, 0); weights.push(1, 0, 0, 0); } else skin(x, y, z, indices, weights);
    const t = tint(x, y, z), ao = raw.ao[i];
    // Shadowed folds go dark and slightly red, as if raw underneath.
    colors[i * 3] = t.r * ao * (0.5 + 0.5 * ao); colors[i * 3 + 1] = t.g * ao * (0.32 + 0.68 * ao); colors[i * 3 + 2] = t.b * ao * (0.32 + 0.68 * ao);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(raw.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(raw.n, 3));
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(count), 1));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  g.setIndex(raw.index);
  return g;
}

/** Mirror a finished right-side part to the left. */
function mirrored(g: THREE.BufferGeometry, bones: (id: number) => number): THREE.BufferGeometry {
  const m = g.clone();
  const p = m.getAttribute('position'), n = m.getAttribute('normal'), s = m.getAttribute('skinIndex');
  for (let i = 0; i < p.count; i++) {
    p.setX(i, -p.getX(i)); n.setX(i, -n.getX(i));
    for (let c = 0; c < 4; c++) s.setComponent(i, c, bones(s.getComponent(i, c)));
  }
  const index = m.getIndex()!;
  for (let i = 0; i < index.count; i += 3) { const a = index.getX(i); index.setX(i, index.getX(i + 1)); index.setX(i + 1, a); }
  return m;
}

/** Tapered tube through points, closed to a tip. */
function tube(points: readonly V3[], radii: readonly number[], sides: number, squash = 1): Raw {
  const raw: Raw = { p: [], n: [], ao: [], index: [] };
  const at = points.map((p) => new THREE.Vector3(...p));
  const dir = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3(), ref = new THREE.Vector3(1, 0, 0);
  for (let i = 0; i < at.length; i++) {
    dir.copy(at[Math.min(at.length - 1, i + 1)]).sub(at[Math.max(0, i - 1)]).normalize();
    v.crossVectors(dir, ref).normalize(); u.crossVectors(v, dir).normalize();
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2, c = Math.cos(a), n = Math.sin(a);
      raw.p.push(at[i].x + (u.x * c * squash + v.x * n) * radii[i], at[i].y + (u.y * c * squash + v.y * n) * radii[i], at[i].z + (u.z * c * squash + v.z * n) * radii[i]);
      raw.n.push(u.x * c + v.x * n, u.y * c + v.y * n, u.z * c + v.z * n);
      raw.ao.push(0.9);
    }
    if (i > 0) for (let s = 0; s < sides; s++) {
      const a = (i - 1) * sides + s, b = (i - 1) * sides + (s + 1) % sides;
      raw.index.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  return raw;
}

/** Joint radii along a finger or toe: knuckles swell, bones waste. */
function digit(root: V3, dir: V3, length: number, curl: number, r: number, claw: number, sides = 5) {
  // Bends toward `curl` (z) as it goes; returns bone and claw tubes.
  const d = new THREE.Vector3(...dir).normalize();
  const p = new THREE.Vector3(...root);
  const points: V3[] = [], radii: number[] = [];
  const push = (rad: number) => { points.push([p.x, p.y, p.z]); radii.push(rad); };
  const bend = new THREE.Vector3(1, 0, 0);
  push(r * 1.1);
  for (const [part, k] of [[0.4, 1], [0.33, 0.92], [0.27, 0.8]] as const) {
    p.addScaledVector(d, length * part * 0.5); push(r * 0.72 * k);
    p.addScaledVector(d, length * part * 0.5); push(r * 1.08 * k);
    d.applyAxisAngle(bend, curl);
  }
  const clawPoints: V3[] = [[p.x, p.y, p.z]], clawRadii = [r * 0.86];
  for (const [part, k] of [[0.35, 0.72], [0.35, 0.45], [0.3, 0.02]] as const) {
    p.addScaledVector(d, claw * part); clawPoints.push([p.x, p.y, p.z]); clawRadii.push(r * k);
    d.applyAxisAngle(bend, curl * 0.7);
  }
  return { bone: tube(points, radii, sides), claw: tube(clawPoints, clawRadii, 4, 0.75) };
}

const CLAW: Tint = { r: 0.045, g: 0.04, b: 0.038 };
const TOOTH: Tint = { r: 0.24, g: 0.195, b: 0.12 };

function buildBody(): THREE.BufferGeometry {
  const body = sculptBody(), head = sculptHead(), jaw = sculptJaw();
  const parts: THREE.BufferGeometry[] = [];
  const R = REST;
  // Extremities look dipped in soot; pallor returns toward the chest and face.
  const flesh = (x: number, y: number, z: number): Tint => {
    const arm = Math.max(0, Math.min(1, (1.3 - y) / 0.6)) * (Math.abs(x) > 0.2 ? 1 : 0);
    const leg = y < 0.95 ? Math.max(0, Math.min(1, (0.75 - y) / 0.55)) : 0;
    const t = Math.max(arm, leg) * 0.92;
    // The face is the palest thing on it: that is what the torch should find.
    let face = 1 + 0.75 * Math.max(0, Math.min(1, (y - 1.7) / 0.1)) * Math.max(0, Math.min(1, (-0.12 - z) / 0.1));
    // Soot-black sockets and gums.
    const eye = Math.hypot((Math.abs(x) - 0.031) * 0.85, y - 1.863, (z + 0.285) * 0.7);
    const gum = Math.hypot(x * 0.7, (y - 1.758) * 0.8, z + 0.245);
    const stain = z < -0.2 ? Math.min(1, 0.1 + 0.9 * Math.min(Math.max(0, eye - 0.012) / 0.02, Math.max(0, gum - 0.024) / 0.018)) : 1;
    face *= stain;
    return { r: (FLESH.r + (ROT.r - FLESH.r) * t) * face, g: (FLESH.g + (ROT.g - FLESH.g) * t) * face, b: (FLESH.b + (ROT.b - FLESH.b) * t) * face };
  };
  const mesh = (f: Field, skin: Skin, ...boxes: Box[]) => {
    const raw: Raw = { p: [], n: [], ao: [], index: [] };
    for (const b of boxes) surfaceNets(f, b, raw);
    return finish(raw, skin, flesh);
  };
  const add = (g: THREE.BufferGeometry, bothSides = false) => {
    parts.push(g);
    if (bothSides) parts.push(mirrored(g, (id) => (id >= BONE.armR && id < BONE.armR + 4) || id >= BONE.legR ? id - 4 : id));
  };
  // Trunk and neck (torso box stops short of the arms' own boxes, overlapping them slightly).
  add(mesh(body, skinPoint,
    { from: [0, 0.985, 0.045], to: [0, 1.76, 0.045], hx: 0.215, hz: 0.165, pad: 0, cell: [0.028, 0.0198, 0.0265] },
    { from: [0, 1.7, -0.035], to: [0, 1.83, -0.15], hx: 0.08, hz: 0.085, pad: 0.035, cell: [0.02, 0.026, 0.02] }));
  // Limbs, each in a box aligned with the bone.
  add(mesh(body, skinPoint,
    { from: R.shoulder, to: R.elbow, hx: 0.062, hz: 0.062, pad: 0.052, cell: [0.0205, 0.038, 0.0205] },
    { from: R.elbow, to: R.wrist, hx: 0.046, hz: 0.05, pad: 0.03, cell: [0.018, 0.038, 0.018] },
    { from: R.wrist, to: R.knuckles, hx: 0.05, hz: 0.026, pad: 0.018, cell: [0.0125, 0.026, 0.0145] },
    { from: off(R.hip, 0, 0, 0), to: R.knee, hx: 0.075, hz: 0.08, pad: 0.03, cell: [0.027, 0.04, 0.027] },
    { from: R.knee, to: R.hock, hx: 0.048, hz: 0.062, pad: 0.03, cell: [0.0185, 0.034, 0.0185] },
    { from: R.hock, to: R.ball, hx: 0.046, hz: 0.046, pad: 0.028, cell: [0.0175, 0.03, 0.0175] }), true);
  add(mesh(head, BONE.head, { from: [0, 1.75, -0.185], to: [0, 2.03, -0.185], hx: 0.085, hz: 0.165, pad: 0, cell: [0.0128, 0.0128, 0.014] }));
  add(mesh(jaw, BONE.jaw, { from: [0, 1.69, -0.24], to: [0, 1.86, -0.24], hx: 0.075, hz: 0.082, pad: 0, cell: [0.0135, 0.0135, 0.0135] }));

  const dark = () => ROT, claw = () => CLAW, tooth = () => TOOTH;
  // Paired scapular spurs with hooked, uneven tips. Skin weights keep
  // their bases against the curved thorax through a wall hang or leap.
  for(let j=0;j<5;j++){
    const y=1.61-j*.073, x=.121-.01*j, reach=.115-j*.013;
    const spine=tube([[x*.44,y-.043,.076],[x,y,.096],[x+.044,y+.054,.123],
      [x+reach,y+.104,.14],[x+reach+.009,y+.158-.014*j,.107]],
      [.018,.029,.019,.011,.001],8,.73);
    add(finish(spine,BONE.chest,(_x,h)=>h>y+.08?CLAW:FLESH),true);
  }
  // Drawn tendons flank the jaw and split into two hooked mandibles.
  for(let i=0;i<2;i++){
    const x=.043+i*.011;
    add(finish(tube([[x,1.766,-.234],[x+.014,1.744,-.27],
      [x+.023,1.758,-.303-i*.012],[x+.017,1.789+i*.014,-.329],[x+.006,1.804+i*.013,-.321]],
      [.013,.012,.008,.004,.0008],7),BONE.jaw,(_x,_y,z)=>z<-.29?TOOTH:ROT),true);
  }
  // Four too-long fingers and a thumb, fanned across x, palm facing back.
  const down: V3 = [0.12, -1, -0.1];
  for (let i = 0; i < 4; i++) {
    const s = i - 1.5;
    const length = [0.165, 0.2, 0.205, 0.17][i];
    const d = digit(off(R.knuckles, s * 0.0185, -0.004, 0), [down[0] + s * 0.13, down[1], down[2]], length, -0.2, 0.0088, 0.075);
    add(finish(d.bone, BONE.armR + 3, dark), true);
    add(finish(d.claw, BONE.armR + 3, claw), true);
  }
  const thumb = digit(off(R.wrist, -0.016, -0.035, 0.002), [-0.55, -0.8, 0.12], 0.115, -0.22, 0.0092, 0.055);
  add(finish(thumb.bone, BONE.armR + 2, dark), true);
  add(finish(thumb.claw, BONE.armR + 2, claw), true);
  // Three splayed toes and hooked claws.
  for (let i = 0; i < 3; i++) {
    const s = i - 1;
    const d = digit(off(R.ball, s * 0.02, -0.008, -0.01), [s * 0.34, -0.03, -1], s === 0 ? 0.13 : 0.11, -0.05, 0.0135, 0.05);
    add(finish(d.bone, BONE.legR + 3, dark), true);
    add(finish(d.claw, BONE.legR + 3, claw), true);
  }
  // Teeth: long, uneven, crowded. No lips to hide them.
  for (let i = 0; i < 7; i++) {
    const a = 0.07 + i * 0.205;
    const x = Math.sin(a) * 0.037, z = -0.2585 - Math.cos(a) * 0.036;
    const long = [0.021, 0.018, 0.029, 0.019, 0.017, 0.015, 0.012][i];
    add(finish(tube([[x, 1.783, z], [x * 1.01, 1.783 - long * 0.55, z - 0.002], [x * 0.97, 1.783 - long, z + 0.001]], [0.0044, 0.0037, 0.0004], 4), BONE.head, tooth), true);
    if (i < 6) add(finish(tube([[x * 0.9, 1.726, z - 0.001], [x * 0.92, 1.726 + long * 0.6, z - 0.002], [x * 0.88, 1.726 + long * 1.15, z + 0.002]], [0.0042, 0.0034, 0.0004], 4), BONE.jaw, tooth), true);
  }
  // Cheeks: torn strips of skin between skull and jaw. They stretch as the mouth opens.
  const strip: Skin = (_x, y, _z, i, w) => { const t = Math.max(0, Math.min(1, (y - 1.75) / 0.08)); i.push(BONE.head, BONE.jaw, 0, 0); w.push(t, 1 - t, 0, 0); };
  for (const [ax, ay, az, bx, by, bz, rad] of [[0.05, 1.836, -0.238, 0.043, 1.742, -0.222, 0.008], [0.054, 1.842, -0.215, 0.047, 1.75, -0.204, 0.01], [0.044, 1.828, -0.258, 0.037, 1.734, -0.243, 0.0045]] as const) {
    const points: V3[] = [], radii: number[] = [];
    for (let i = 0; i <= 5; i++) { const t = i / 5; points.push([ax + (bx - ax) * t - 0.007 * Math.sin(t * Math.PI), ay + (by - ay) * t, az + (bz - az) * t]); radii.push(rad * (1 - 0.6 * Math.sin(t * Math.PI))); }
    const raw = tube(points, radii, 5, 0.45);
    raw.ao.fill(0.62);
    add(finish(raw, strip, flesh), true);
  }
  const merged = mergeGeometries([...parts, eyePart()], false)!;
  for (const p of parts) p.dispose();
  merged.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2);
  return merged;
}

/** Small, pale, dead eyes far back in the sockets. */
function eyePart(): THREE.BufferGeometry {
  const eye = new THREE.SphereGeometry(0.0048, 8, 6).translate(0.029, 1.8615, -0.2845);
  const raw: Raw = { p: [...eye.getAttribute('position').array], n: [...eye.getAttribute('normal').array], ao: [], index: [...eye.getIndex()!.array] };
  raw.ao = new Array(raw.p.length / 3).fill(1);
  eye.dispose();
  const right = finish(raw, BONE.head, () => ({ r: 0.075, g: 0.075, b: 0.06 }));
  (right.getAttribute('aGlow').array as Float32Array).fill(1);
  const left = mirrored(right, (id) => id);
  const both = mergeGeometries([right, left], false)!;
  right.dispose(); left.dispose();
  return both;
}

/** Shared, never dispose. Attributes: position, normal, color (with baked occlusion), aGlow, skin. */
export function unseenBodyGeometry(): THREE.BufferGeometry {
  return geo('u-creature', buildBody);
}

// ---- Skeleton ----------------------------------------------------------------------------------

/** A fresh skeleton for one avatar; bones[0] is the root to parent under the body group. */
export function createUnseenSkeleton(): THREE.Skeleton {
  const bones = Array.from({ length: BONE.count }, () => new THREE.Bone());
  const link = (child: number, parent: number, at: V3, parentAt: V3) => {
    bones[child].position.set(at[0] - parentAt[0], at[1] - parentAt[1], at[2] - parentAt[2]);
    bones[parent].add(bones[child]);
  };
  const flip = (p: V3): V3 => [-p[0], p[1], p[2]];
  bones[0].position.set(...REST.hips);
  link(1, 0, REST.spine, REST.hips);
  link(2, 1, REST.chest, REST.spine);
  link(3, 2, REST.neck, REST.chest);
  link(4, 3, REST.head, REST.neck);
  link(5, 4, REST.jaw, REST.head);
  for (const right of [false, true]) {
    const s = right ? (p: V3) => p : flip;
    const arm = right ? BONE.armR : BONE.armL, leg = right ? BONE.legR : BONE.legL;
    link(arm, 2, s(REST.shoulder), REST.chest);
    link(arm + 1, arm, s(REST.elbow), s(REST.shoulder));
    link(arm + 2, arm + 1, s(REST.wrist), s(REST.elbow));
    link(arm + 3, arm + 2, s(REST.knuckles), s(REST.wrist));
    link(leg, 0, s(REST.hip), REST.hips);
    link(leg + 1, leg, s(REST.knee), s(REST.hip));
    link(leg + 2, leg + 1, s(REST.hock), s(REST.knee));
    link(leg + 3, leg + 2, s(REST.ball), s(REST.hock));
  }
  bones[0].updateMatrixWorld(true);
  return new THREE.Skeleton(bones);
}
