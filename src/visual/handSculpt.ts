/**
 * Hands sculpted as one skin. Bones are tapered capsules in a distance field: fingers melt into the
 * palm but stay creased against each other, then the surface is meshed once and cached. Colours are
 * baked per vertex, with the folds darkened.
 */
import * as THREE from 'three';

export type P3 = readonly [number, number, number];
interface Bone { ax: number; ay: number; az: number; bx: number; by: number; bz: number; ra: number; rb: number; color: THREE.Color }

const smin = (a: number, b: number, k: number): number => {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
function boneDistance(b: Bone, x: number, y: number, z: number): number {
  const dx = b.bx - b.ax, dy = b.by - b.ay, dz = b.bz - b.az, px = x - b.ax, py = y - b.ay, pz = z - b.az;
  const l = dx * dx + dy * dy + dz * dz, t = l > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / l)) : 0;
  const ex = px - dx * t, ey = py - dy * t, ez = pz - dz * t;
  // Not Math.hypot: this runs millions of times and hypot is many times slower.
  return Math.sqrt(ex * ex + ey * ey + ez * ez) - (b.ra + (b.rb - b.ra) * t);
}

/** Corners of a cell and its twelve edges, for the surface-net mesher. */
const CORNERS = Array.from({ length: 8 }, (_, i) => [i & 1, (i >> 1) & 1, (i >> 2) & 1] as const);
const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]] as const;

interface Bones { palm: Bone[]; fingers: Bone[][]; ridges: Bone[]; hard: Bone[] }

export class Flesh {
  private readonly palm: Bone[] = [];
  private readonly fingers: Bone[][] = [];
  /** Raised on the skin (tendons, veins, knuckle guards) and hard parts (claws, nails). */
  private readonly ridges: Bone[] = [];
  private readonly hard: Bone[] = [];

  private static chain(points: readonly P3[], radii: readonly number[], color: number): Bone[] {
    const c = new THREE.Color(color);
    return points.slice(1).map((b, i) => { const a = points[i]; return { ax: a[0], ay: a[1], az: a[2], bx: b[0], by: b[1], bz: b[2], ra: radii[i], rb: radii[i + 1], color: c }; });
  }
  /** Mass of the hand: everything here melts together. */
  mass(points: readonly P3[], radii: readonly number[], color: number): this { this.palm.push(...Flesh.chain(points, radii, color)); return this; }
  /** One finger, knuckle to tip. */
  finger(points: readonly P3[], radii: readonly number[], color: number): this { this.fingers.push(Flesh.chain(points, radii, color)); return this; }
  ridge(points: readonly P3[], radii: readonly number[], color: number): this { this.ridges.push(...Flesh.chain(points, radii, color)); return this; }
  claw(points: readonly P3[], radii: readonly number[], color: number): this { this.hard.push(...Flesh.chain(points, radii, color)); return this; }

  /** Only the bones that can matter within `radius` of a point: most of a hand is far from any one spot. */
  private near(x: number, y: number, z: number, radius: number): Bones {
    let top = 1;
    const all = [this.palm, ...this.fingers, this.ridges, this.hard], d = all.map((list) => list.map((b) => { const v = boneDistance(b, x, y, z); top = Math.min(top, v); return v; }));
    const limit = top + radius * 2 + 0.016, keep = (list: Bone[], i: number) => list.filter((_, k) => d[i][k] < limit), n = this.fingers.length;
    return { palm: keep(this.palm, 0), fingers: this.fingers.map((f, i) => keep(f, i + 1)).filter((f) => f.length), ridges: keep(this.ridges, n + 1), hard: keep(this.hard, n + 2) };
  }

  private static at(this: void, bones: Bones, x: number, y: number, z: number): number {
    let palm = 1;
    for (const b of bones.palm) palm = smin(palm, boneDistance(b, x, y, z), 0.014);
    let d = palm;
    for (const f of bones.fingers) {
      let own = 1;
      for (const b of f) own = smin(own, boneDistance(b, x, y, z), 0.0035);
      // Fingers join the palm softly and each other not at all: that is the crease between them.
      d = Math.min(d, smin(own, palm, 0.009));
    }
    for (const b of bones.ridges) d = smin(d, boneDistance(b, x, y, z), 0.004);
    for (const b of bones.hard) d = Math.min(d, boneDistance(b, x, y, z));
    return d;
  }

  private static paint(this: void, bones: Bones, x: number, y: number, z: number, out: THREE.Color): void {
    let sum = 0, first = 1, second = 1;
    out.setRGB(0, 0, 0);
    const mix = (b: Bone, sharp: number) => {
      const w = Math.exp(-Math.max(0, boneDistance(b, x, y, z)) * sharp);
      out.r += b.color.r * w; out.g += b.color.g * w; out.b += b.color.b * w; sum += w;
    };
    for (const b of bones.palm) mix(b, 900);
    for (const f of bones.fingers) {
      let own = 1;
      for (const b of f) { own = Math.min(own, boneDistance(b, x, y, z)); mix(b, 900); }
      if (own < first) { second = first; first = own; } else second = Math.min(second, own);
    }
    for (const b of bones.ridges) mix(b, 1500);
    for (const b of bones.hard) if (boneDistance(b, x, y, z) < 0.0006) { out.copy(b.color); return; }
    out.multiplyScalar(1 / (sum || 1));
    // Where two fingers meet, no light gets in.
    out.multiplyScalar(1 - 0.5 * Math.max(0, 1 - (second - first) / 0.0032) * (first < 0.002 ? 1 : 0));
  }

  /** Meshes the hand a little at a time (0.1 to 0.4 s in all): whoever steps it decides when to pause. `indexed` keeps shared points shared (a sixth of the vertices), for a mesh that is not merged with others. */
  *steps(cell = 0.0034, indexed = false): Generator<void, THREE.BufferGeometry> {
    const all = [...this.palm, ...this.fingers.flat(), ...this.ridges, ...this.hard];
    const lo = [1, 1, 1], hi = [-1, -1, -1];
    for (const b of all) for (const [p, r] of [[[b.ax, b.ay, b.az], b.ra], [[b.bx, b.by, b.bz], b.rb]] as [number[], number][]) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i] - r); hi[i] = Math.max(hi[i], p[i] + r); }
    // Whole blocks of four cells; a block far from the skin is skipped after one look.
    const N = 4, n = lo.map((v, i) => Math.ceil((hi[i] - v + cell * 6) / (cell * N)) * N + 1), o = lo.map((v) => v - cell * 3);
    const [nx, ny, nz] = n, field = new Float32Array(nx * ny * nz), id = (i: number, j: number, k: number) => i + nx * (j + ny * k);
    const whole: Bones = { palm: this.palm, fingers: this.fingers, ridges: this.ridges, hard: this.hard };
    const reach = cell * N * 0.87 + cell, blocks = new Map<number, Bones>(), bx = Math.ceil(nx / N), by = Math.ceil(ny / N), block = (i: number, j: number, k: number) => Math.floor(i / N) + bx * (Math.floor(j / N) + by * Math.floor(k / N));
    for (let k = 0; k < nz; k += N) for (let j = 0; j < ny; j += N) for (let i = 0; i < nx; i += N) {
      if (i === 0) yield;
      const mx = o[0] + (i + N / 2) * cell, my = o[1] + (j + N / 2) * cell, mz = o[2] + (k + N / 2) * cell;
      const bones = this.near(mx, my, mz, reach), mid = Flesh.at(bones, mx, my, mz), skip = Math.abs(mid) > reach + 0.006;
      if (!skip) blocks.set(block(i, j, k), bones);
      for (let c = k; c < Math.min(nz, k + N); c++) for (let b = j; b < Math.min(ny, j + N); b++) for (let a = i; a < Math.min(nx, i + N); a++) {
        field[id(a, b, c)] = skip ? mid : Flesh.at(bones, o[0] + a * cell, o[1] + b * cell, o[2] + c * cell);
      }
    }
    const vertexAt = new Int32Array(nx * ny * nz).fill(-1), position: number[] = [], index: number[] = [], owner: Bones[] = [];
    for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      if (i === 0 && j === 0) yield;
      let inside = 0;
      for (let c = 0; c < 8; c++) if (field[id(i + CORNERS[c][0], j + CORNERS[c][1], k + CORNERS[c][2])] < 0) inside |= 1 << c;
      if (inside === 0 || inside === 255) continue;
      let x = 0, y = 0, z = 0, cuts = 0;
      for (const [p, q] of EDGES) {
        if (((inside >> p) & 1) === ((inside >> q) & 1)) continue;
        const P = CORNERS[p], Q = CORNERS[q], fp = field[id(i + P[0], j + P[1], k + P[2])], fq = field[id(i + Q[0], j + Q[1], k + Q[2])], t = fp / (fp - fq);
        x += P[0] + (Q[0] - P[0]) * t; y += P[1] + (Q[1] - P[1]) * t; z += P[2] + (Q[2] - P[2]) * t; cuts++;
      }
      vertexAt[id(i, j, k)] = position.length / 3;
      owner.push(blocks.get(block(i, j, k)) ?? whole);
      position.push(o[0] + (i + x / cuts) * cell, o[1] + (j + y / cuts) * cell, o[2] + (k + z / cuts) * cell);
    }
    const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
      if (a < 0 || b < 0 || c < 0 || d < 0) return;
      if (flip) index.push(a, c, b, a, d, c); else index.push(a, b, c, a, c, d);
    };
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      if (i === 1 && j === 1) yield;
      const here = field[id(i, j, k)] < 0, v = (a: number, b: number, c: number) => vertexAt[id(a, b, c)];
      if (here !== field[id(i + 1, j, k)] < 0) quad(v(i, j - 1, k - 1), v(i, j, k - 1), v(i, j, k), v(i, j - 1, k), !here);
      if (here !== field[id(i, j + 1, k)] < 0) quad(v(i - 1, j, k - 1), v(i - 1, j, k), v(i, j, k), v(i, j, k - 1), !here);
      if (here !== field[id(i, j, k + 1)] < 0) quad(v(i - 1, j - 1, k), v(i, j - 1, k), v(i, j, k), v(i - 1, j, k), !here);
    }
    const count = position.length / 3, normal = new Float32Array(count * 3), color = new Float32Array(count * 3), c = new THREE.Color(), e = cell * 0.35;
    for (let i = 0; i < count; i++) {
      if (i % 64 === 0) yield;
      const bones = owner[i];
      let x = position[i * 3], y = position[i * 3 + 1], z = position[i * 3 + 2];
      let gx = 0, gy = 0, gz = 0;
      for (let pass = 0; pass < 2; pass++) {
        const d = Flesh.at(bones, x, y, z);
        gx = Flesh.at(bones, x + e, y, z) - d; gy = Flesh.at(bones, x, y + e, z) - d; gz = Flesh.at(bones, x, y, z + e) - d;
        const l = Math.hypot(gx, gy, gz) || 1;
        gx /= l; gy /= l; gz /= l;
        // One step onto the true surface smooths the grid out of the silhouette.
        if (pass === 0) { const step = Math.max(-cell, Math.min(cell, d)); x -= gx * step; y -= gy * step; z -= gz * step; }
      }
      position[i * 3] = x; position[i * 3 + 1] = y; position[i * 3 + 2] = z;
      normal[i * 3] = gx; normal[i * 3 + 1] = gy; normal[i * 3 + 2] = gz;
      Flesh.paint(bones, x, y, z, c);
      color[i * 3] = c.r; color[i * 3 + 1] = c.g; color[i * 3 + 2] = c.b;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
    geometry.setIndex(index);
    if (indexed) return geometry;
    // Non-indexed with the flat fields three's own shapes carry, so it merges with them.
    const flat = geometry.toNonIndexed();
    flat.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(flat.getAttribute('position').count * 2), 2));
    geometry.dispose();
    return flat;
  }
}

export interface HandColors { skin: number; dark: number; guard?: number; nail?: number }
export interface GripOptions {
  /** Middle of the thing held, level with the middle finger. */
  at: P3;
  /** Out through the back of the hand's knuckles; from index finger to little finger; and the way the fingers reach before curling. */
  out: P3; along: P3; ahead: P3;
  /** Half thickness of the thing across the palm and along the reach. */
  hw: number; hd: number;
  elbow: P3;
  colors: HandColors;
  /** Replace the curl of the index finger (a trigger finger) or the thumb: points in model space. */
  index?: readonly P3[]; thumb?: readonly P3[];
  /** Where the wrist is, along `out`, `along` and `ahead` from the middle finger. */
  wrist?: P3;
  /** How far the finger tips come round (1 = to the far side). */
  close?: number;
}

/** A hand wrapped round something. Returns where the wrist is, for the sleeve. */
export function wrapHand(f: Flesh, g: GripOptions): P3 {
  const { hw, hd, colors: c } = g, close = g.close ?? 1;
  const p = (out: number, along: number, ahead: number): P3 => [0, 1, 2].map((i) => g.at[i] + g.out[i] * out + g.along[i] * along + g.ahead[i] * ahead) as unknown as P3;
  const w = g.wrist ?? [hw * 0.5 + 0.02, 0.034, -(hd + 0.046)], wrist = p(w[0], w[1], w[2]);
  const R = [0.0092, 0.0098, 0.0094, 0.0083];
  for (let i = 0; i < 4; i++) {
    const r = R[i], s = (i - 1) * 0.0186, knuckle = p(hw + r + 0.004, s, -hd * 0.3 - 0.004 * Math.abs(i - 1));
    const points = i === 0 && g.index ? [knuckle, ...g.index] : [knuckle, p(hw * 0.8 + r * 0.75, s, hd + r * 0.6), p(-hw * 0.55, s, hd + r + 0.0005), p(-(hw + r * 0.92), s, hd - (hd * 0.9 + 0.004) * close)];
    f.finger(points, [r * 1.12, r * 1.02, r * 0.93, r * 0.8], c.skin);
    f.mass([knuckle, wrist], [r * 1.12, 0.0165], i === 3 ? c.dark : c.skin);
    if (c.guard !== undefined) f.ridge([p(hw + r * 1.9 + 0.0045, s, -hd * 0.3 - 0.006), p(hw + r * 1.75 + 0.003, s, -hd * 0.3 + 0.009)], [0.0058, 0.0046], c.guard);
    else f.ridge([p(hw + r * 1.9 + 0.003, s, -hd * 0.3 - 0.004), wrist], [0.0024, 0.001], c.dark);
    if (c.nail !== undefined && !(i === 0 && g.index)) {
      const a = points[2], b = points[3];
      f.claw([[a[0] * 0.25 + b[0] * 0.75 + (g.ahead[0] - g.out[0] * 0.5) * r * 0.5, a[1] * 0.25 + b[1] * 0.75 + (g.ahead[1] - g.out[1] * 0.5) * r * 0.5, a[2] * 0.25 + b[2] * 0.75 + (g.ahead[2] - g.out[2] * 0.5) * r * 0.5], [b[0] - g.out[0] * r * 0.42, b[1] - g.out[1] * r * 0.42, b[2] - g.out[2] * r * 0.42]], [0.0045, 0.0042], c.nail);
    }
  }
  // Web of the thumb, ball of the thumb, heel.
  const web = g.wrist ? p(hw * 0.75 + 0.006, -0.012, -(hd * 0.8 + 0.008)) : p(hw * 0.55, -0.022, -(hd + 0.012));
  const ball: P3 = [0, 1, 2].map((i) => web[i] * 0.55 + wrist[i] * 0.45 + g.out[i] * 0.002) as unknown as P3;
  f.mass([web, ball, wrist], [0.0105, g.wrist ? 0.0145 : 0.0165, 0.019], c.skin);
  f.mass([p(hw + 0.008, 0.036, -hd * 0.5), wrist], [0.012, 0.0185], c.dark);
  const thumb = g.thumb ?? [p(-(hw + 0.004), -0.021, -hd * 0.75), p(-(hw + 0.0095), -0.023, hd * 0.2), p(-(hw + 0.0085), -0.022, hd * 0.2 + 0.024)];
  f.finger([web, ...thumb], [0.0118, 0.0112, 0.0102, 0.0086], c.skin);
  return wrist;
}
