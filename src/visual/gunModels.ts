/**
 * Purge gun models (forward -z, grip near the origin), shared by the first-person view and remote
 * soldiers' hands. Each gun is sculpted from bevelled side profiles, lathed barrels and cut plates,
 * then merged to one vertex-coloured mesh per material plus the part that moves on reload. Geometry
 * and materials are module-shared (`userData.shared`): never dispose them.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { WeaponKind } from '../../shared/wave3';
import { gunHandGeometry, shellGeometry, skinMatcap, type GunHand } from './hands';

type Surface = 'metal' | 'polymer' | 'wood';
/** Outline corner: [across, up, optional corner radius]. */
type Corner = readonly [number, number, number?];

const STEEL = 0x54585d, STEEL_DARK = 0x3b3e43, STEEL_WORN = 0x83878b, BLACK = 0x0b0c0d;
const POLYMER = 0x34373a, POLYMER_DARK = 0x222426, RUBBER = 0x1b1b1c;
const WALNUT = 0x6d4932, WALNUT_DARK = 0x3a2417, BRASS = 0xb48d45, HULL = 0x7a241c, SIGHT_DOT = 0xd9e2cf;

function outline(corners: readonly Corner[]): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  corners.forEach(([x, y, r], i) => {
    const p = new THREE.Vector2(x, y);
    if (!r) { out.push(p); return; }
    const before = corners[(i + corners.length - 1) % corners.length], after = corners[(i + 1) % corners.length];
    const towards = (c: Corner) => { const v = new THREE.Vector2(c[0] - x, c[1] - y); return p.clone().add(v.setLength(Math.min(r, v.length() * 0.48))); };
    out.push(...new THREE.QuadraticBezierCurve(towards(before), p, towards(after)).getPoints(r > 0.0045 ? 3 : 2));
  });
  return out;
}

/** Rounded slot or circle outline, `w` by `h`, centred on (x, y). */
function slot(x: number, y: number, w: number, h: number): Corner[] {
  const n = 8, r = Math.min(w, h) / 2;
  return Array.from({ length: n }, (_, i): Corner => {
    const a = ((i + 0.5) / n) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    return [x + Math.sign(c) * (w / 2 - r) + c * r, y + Math.sign(s) * (h / 2 - r) + s * r];
  });
}

/**
 * Area-weighted normals, smoothed only across edges softer than the crease: large faces stay flat
 * while bevels roll off, which is what catches light along the edges of a real machined part.
 */
function softenNormals(g: THREE.BufferGeometry, crease = 0.95): void {
  const pos = g.getAttribute('position'), count = pos.count, faces: THREE.Vector3[] = [], units: THREE.Vector3[] = [];
  const at = new Map<string, number[]>(), keys: string[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    const n = b.sub(a).cross(c.sub(a)).clone(), f = faces.push(n) - 1;
    units.push(n.clone().normalize());
    for (let k = i; k < i + 3; k++) {
      const key = `${Math.round(pos.getX(k) * 2e4)},${Math.round(pos.getY(k) * 2e4)},${Math.round(pos.getZ(k) * 2e4)}`;
      keys.push(key);
      const list = at.get(key);
      if (list) list.push(f); else at.set(key, [f]);
    }
  }
  const normals = new Float32Array(count * 3), limit = Math.cos(crease), sum = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const own = units[Math.floor(i / 3)];
    sum.set(0, 0, 0);
    for (const f of at.get(keys[i])!) if (units[f].dot(own) > limit) sum.add(faces[f]);
    if (sum.lengthSq() < 1e-24) sum.copy(own);
    sum.normalize().toArray(normals, i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
}

interface CutOptions { bevel?: number; steps?: number; holes?: Corner[][]; wear?: number }

/** Collects parts per surface. `f` is the distance forward of the grip (world -z), `y` is up, `x` is right. */
class Gunsmith {
  private readonly parts: Record<Surface, THREE.BufferGeometry[]> = { metal: [], polymer: [], wood: [] };

  private add(surface: Surface, color: number, source: THREE.BufferGeometry, edgeAxis: 'x' | 'z' | null, wear: number): void {
    const g = source.index ? source.toNonIndexed() : source;
    g.deleteAttribute('uv');
    softenNormals(g);
    const pos = g.getAttribute('position'), colors = new Float32Array(pos.count * 3);
    const base = new THREE.Color(color), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
      const n = b.sub(a).cross(c.sub(a)).normalize(), slope = edgeAxis ? Math.abs(n[edgeAxis]) : 0;
      const edge = slope > 0.12 && slope < 0.97 ? wear : 0;
      for (let k = i; k < i + 3; k++) {
        // Worn bevels, uneven along their length, over a faint drift in the finish.
        const z = pos.getZ(k), y = pos.getY(k), drift = Math.sin(z * 61 + y * 47) * 0.5 + Math.sin(z * 173 - y * 129) * 0.5;
        const level = 1 + drift * 0.05 + edge * (0.65 + drift * 0.35);
        colors[k * 3] = base.r * level; colors[k * 3 + 1] = base.g * level; colors[k * 3 + 2] = base.b * level;
      }
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.parts[surface].push(g);
  }

  private static extrude(corners: readonly Corner[], depth: number, o: CutOptions): THREE.BufferGeometry {
    const shape = new THREE.Shape(outline(corners));
    for (const hole of o.holes ?? []) shape.holes.push(new THREE.Path(outline(hole)));
    const bevel = Math.min(o.bevel ?? 0.0015, depth * 0.49);
    return new THREE.ExtrudeGeometry(shape, {
      depth: depth - bevel * 2, steps: 1, curveSegments: 4, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: o.steps ?? 1,
    }).translate(0, 0, bevel - depth / 2);
  }

  /** Side profile [f, y], `w` wide, centred on `x`. */
  side(surface: Surface, color: number, corners: readonly Corner[], w: number, x = 0, o: CutOptions = {}): this {
    this.add(surface, color, Gunsmith.extrude(corners, w, o).rotateY(Math.PI / 2).translate(x, 0, 0), 'x', o.wear ?? (surface === 'metal' ? 0.45 : 0.22));
    return this;
  }
  /** Cross-section [x, y] run from `f0` forward to `f1`, turned by `roll` about (0, axisY). */
  along(surface: Surface, color: number, corners: readonly Corner[], f0: number, f1: number, o: CutOptions & { roll?: number; axisY?: number } = {}): this {
    const g = Gunsmith.extrude(corners, f1 - f0, o).translate(0, 0, -(f0 + f1) / 2);
    if (o.roll) g.translate(0, -(o.axisY ?? 0), 0).rotateZ(o.roll).translate(0, o.axisY ?? 0, 0);
    this.add(surface, color, g, 'z', o.wear ?? (surface === 'metal' ? 0.45 : 0.22));
    return this;
  }
  /** Flat plate in the f/x' plane, facing `roll` around the bore: handguard faces with real cut-outs. */
  plate(surface: Surface, color: number, corners: readonly Corner[], thickness: number, radius: number, roll: number, axisY: number, holes: Corner[][] = []): this {
    const g = Gunsmith.extrude(corners, thickness, { bevel: 0, holes }).rotateY(Math.PI / 2).translate(radius, 0, 0).rotateZ(roll).translate(0, axisY, 0);
    this.add(surface, color, g, null, 0);
    return this;
  }
  box(surface: Surface, color: number, size: readonly [number, number, number], at: readonly [number, number, number], o: CutOptions & { tilt?: number } = {}): this {
    const [w, h, d] = size, [x, y, f] = at, t = o.tilt ?? 0, c = Math.cos(t), s = Math.sin(t);
    const turn = (a: number, b: number): Corner => [f + a * c - b * s, y + a * s + b * c];
    return this.side(surface, color, [turn(-d / 2, -h / 2), turn(d / 2, -h / 2), turn(d / 2, h / 2), turn(-d / 2, h / 2)], w, x, { bevel: Math.min(w, h, d) * 0.2, ...o });
  }
  /** Turned part along the bore: [f, radius] from back to front. */
  lathe(surface: Surface, color: number, profile: readonly (readonly [number, number])[], y: number, x = 0, segments = 14): this {
    const g = new THREE.LatheGeometry(profile.map(([f, r]) => new THREE.Vector2(Math.max(r, 1e-5), f)), segments).rotateX(-Math.PI / 2).translate(x, y, 0);
    this.add(surface, color, g, null, 0);
    return this;
  }
  /** Pin or screw head across the gun. */
  pin(surface: Surface, color: number, r: number, width: number, y: number, f: number, x = 0): this {
    this.add(surface, color, new THREE.CylinderGeometry(r, r, width, 8).rotateZ(Math.PI / 2).translate(x, y, -f), null, 0);
    return this;
  }
  /** Upright cylinder (shotgun shells). */
  post(surface: Surface, color: number, r: number, h: number, x: number, y: number, f: number): this {
    this.add(surface, color, new THREE.CylinderGeometry(r, r, h, 10).translate(x, y, -f), null, 0);
    return this;
  }
  /** Slotted accessory rail on a flat top at height `y`. */
  rail(surface: Surface, color: number, f0: number, f1: number, y: number, up = 1, w = 0.021): this {
    const h = w / 2, tooth: Corner[] = [[-h, y + up * 0.004], [h, y + up * 0.004], [h * 0.82, y + up * 0.0092], [-h * 0.82, y + up * 0.0092]];
    this.box(surface, STEEL_DARK, [w * 0.7, 0.0055, f1 - f0], [0, y + up * 0.002, (f0 + f1) / 2], { bevel: 0 });
    const pitch = 0.0118, n = Math.floor((f1 - f0) / pitch), start = (f0 + f1 - n * pitch) / 2;
    for (let i = 0; i < n; i++) this.along(surface, color, tooth, start + i * pitch + 0.002, start + (i + 1) * pitch - 0.002, { bevel: 0 });
    return this;
  }

  build(): Partial<Record<Surface, THREE.BufferGeometry>> {
    const out: Partial<Record<Surface, THREE.BufferGeometry>> = {};
    for (const [surface, list] of Object.entries(this.parts) as [Surface, THREE.BufferGeometry[]][]) {
      if (!list.length) continue;
      const merged = mergeGeometries(list)!;
      for (const g of list) g.dispose();
      merged.userData.shared = true;
      out[surface] = merged;
    }
    return out;
  }
}

function sculptRifle(g: Gunsmith, mag: Gunsmith, action: Gunsmith): void {
  const bore = 0.03;
  // Receivers.
  g.along('metal', STEEL, [[-0.022, 0.0045, 0.003], [0.022, 0.0045, 0.003], [0.023, 0.034, 0.008], [0.0125, 0.0575, 0.006], [-0.0125, 0.0575, 0.006], [-0.023, 0.034, 0.008]], -0.06, 0.172, { bevel: 0.0025 });
  // Forged step along the upper, a pivot boss and engraved lines on the side the shooter sees.
  g.side('metal', STEEL, [[-0.05, 0.0065, 0.004], [0.168, 0.0065, 0.004], [0.168, 0.0155, 0.004], [0.06, 0.0155, 0.006], [0.044, 0.024, 0.006], [-0.05, 0.024, 0.004]], 0.004, -0.0225, { bevel: 0.0015 });
  for (const f of [0.1, 0.122, 0.144]) g.box('metal', BLACK, [0.0012, 0.0026, 0.015], [-0.0228, 0.026, f], { bevel: 0 });
  g.box('metal', BLACK, [0.0008, 0.0014, 0.036], [-0.0201, -0.0065, 0.128], { bevel: 0 }).box('metal', BLACK, [0.0008, 0.0014, 0.026], [-0.0201, -0.0105, 0.133], { bevel: 0 });
  g.box('metal', SIGHT_DOT, [0.0008, 0.003, 0.003], [-0.0202, -0.0035, -0.026], { bevel: 0 }).box('metal', 0xb03226, [0.0008, 0.003, 0.003], [-0.0202, -0.0035, -0.01], { bevel: 0 });
  g.side('metal', STEEL, [[-0.064, 0.0045], [0.172, 0.0045], [0.172, -0.05, 0.004], [0.09, -0.056, 0.004], [0.085, -0.03, 0.008], [-0.03, -0.03, 0.006], [-0.064, -0.01, 0.012]], 0.04, 0, { bevel: 0.0035, steps: 2 });
  g.side('metal', STEEL_DARK, [[0.176, -0.043, 0.003], [0.176, -0.055], [0.087, -0.062], [0.087, -0.05, 0.003]], 0.047, 0, { bevel: 0.003 });
  g.box('metal', BLACK, [0.0412, 0.0012, 0.23], [0, 0.0047, 0.054], { bevel: 0 });
  // Magwell relief lines.
  for (const x of [-1, 1]) for (const f of [0.104, 0.118, 0.132, 0.146]) g.box('metal', STEEL_DARK, [0.002, 0.026, 0.005], [x * 0.0203, -0.026, f], { tilt: -0.1 });
  // Ejection port, bolt, dust cover, brass deflector, forward assist.
  g.side('metal', STEEL_WORN, [[0.048, 0.018], [0.122, 0.018], [0.122, 0.041], [0.048, 0.041]], 0.003, 0.0235, { bevel: 0.001, holes: [[[0.052, 0.0215], [0.052, 0.0375], [0.118, 0.0375], [0.118, 0.0215]]] });
  g.box('metal', BLACK, [0.001, 0.0165, 0.067], [0.0232, 0.0295, 0.085], { bevel: 0 });
  g.box('metal', 0x9a9ea2, [0.0016, 0.011, 0.043], [0.0236, 0.03, 0.074]);
  g.box('metal', STEEL_DARK, [0.0035, 0.017, 0.07], [0.0262, 0.0085, 0.085], { tilt: 0 });
  g.side('metal', STEEL, [[0.02, 0.018], [0.045, 0.018], [0.045, 0.042], [0.032, 0.038, 0.006]], 0.012, 0.024, { bevel: 0.004 });
  g.lathe('metal', STEEL_DARK, [[-0.045, 0.0001], [-0.045, 0.006], [-0.036, 0.0068], [0.004, 0.0068], [0.012, 0.0001]], 0.036, 0.0245, 12);
  // Controls: selector, magazine release, bolt catch, pins.
  for (const x of [-1, 1]) {
    g.pin('metal', STEEL_DARK, 0.0062, 0.003, -0.012, -0.018, x * 0.021).box('metal', STEEL_WORN, [0.004, 0.0055, 0.022], [x * 0.0235, -0.0105, -0.009], { tilt: 0.12 });
    for (const [y, f] of [[-0.01, 0.022], [-0.016, 0.052], [-0.012, 0.16], [-0.008, -0.05]] as const) g.pin('metal', STEEL_WORN, 0.0032, 0.0018, y, f, x * 0.0203);
  }
  g.box('metal', STEEL_WORN, [0.004, 0.009, 0.011], [0.0215, -0.017, 0.088]).side('metal', STEEL_WORN, [[0.074, -0.018], [0.082, -0.018], [0.085, 0.0, 0.003], [0.079, 0.004], [0.071, -0.003, 0.003]], 0.005, -0.0225);
  // Trigger guard and trigger.
  g.side('metal', STEEL_DARK, [[0.092, -0.026], [0.092, -0.056, 0.008], [0.076, -0.067, 0.01], [0.032, -0.067, 0.012], [0.01, -0.047, 0.008], [0.01, -0.026]], 0.013, 0, {
    bevel: 0.0015, holes: [[[0.086, -0.03], [0.018, -0.03], [0.018, -0.046, 0.006], [0.035, -0.0625, 0.01], [0.074, -0.0625, 0.008], [0.086, -0.053, 0.006]]],
  });
  g.side('metal', STEEL_WORN, [[0.053, -0.028], [0.045, -0.028], [0.041, -0.043, 0.008], [0.049, -0.058, 0.002], [0.053, -0.057, 0.002], [0.0475, -0.043, 0.008]], 0.0075, 0, { bevel: 0.0018 });
  // Grip.
  g.side('polymer', POLYMER, [[0.024, -0.024], [0.019, -0.046, 0.012], [0.007, -0.066, 0.008], [0.004, -0.088, 0.012], [-0.012, -0.13, 0.006], [-0.06, -0.122, 0.008], [-0.046, -0.082, 0.02], [-0.031, -0.05, 0.014], [-0.05, -0.03, 0.006], [-0.044, -0.022]], 0.036, 0, { bevel: 0.0115, steps: 3 });
  for (const x of [-1, 1]) for (let i = 0; i < 7; i++) g.box('polymer', POLYMER_DARK, [0.0016, 0.0032, 0.026], [x * 0.0178, -0.06 - i * 0.0072, -0.016 - i * 0.0028], { tilt: 0.24, bevel: 0 });
  // Receiver extension and collapsible stock.
  g.lathe('metal', STEEL_DARK, [[-0.24, 0.0001], [-0.24, 0.0145], [-0.078, 0.0145], [-0.078, 0.0205], [-0.069, 0.0205], [-0.069, 0.0175], [-0.066, 0.0175], [-0.066, 0.0215], [-0.06, 0.0215], [-0.058, 0.0001]], bore);
  for (let i = 0; i < 4; i++) g.box('metal', BLACK, [0.004, 0.0015, 0.006], [0, 0.0155, -0.088 - i * 0.011], { bevel: 0 });
  g.side('metal', STEEL_DARK, [[-0.068, 0.016], [-0.062, 0.016], [-0.062, -0.016], [-0.068, -0.016]], 0.01, -0.0225, { holes: [slot(-0.065, 0, 0.003, 0.016)] });
  g.side('polymer', POLYMER, [[-0.122, 0.05, 0.008], [-0.112, 0.03, 0.006], [-0.118, 0.008, 0.006], [-0.17, 0.0, 0.012], [-0.206, -0.014, 0.014], [-0.262, -0.066, 0.012], [-0.292, -0.066], [-0.292, 0.056, 0.004], [-0.2, 0.054, 0.02]], 0.042, 0, {
    bevel: 0.009, steps: 2, holes: [[[-0.212, 0.002, 0.005], [-0.274, 0.002, 0.005], [-0.274, -0.05, 0.005], [-0.262, -0.048, 0.006]]],
  });
  for (const x of [-1, 1]) {
    g.side('polymer', POLYMER_DARK, [[-0.135, 0.02, 0.003], [-0.275, 0.02, 0.003], [-0.275, 0.012, 0.003], [-0.135, 0.012, 0.003]], 0.003, x * 0.0212);
    g.pin('metal', STEEL_WORN, 0.0055, 0.002, 0.034, -0.262, x * 0.0212).pin('metal', BLACK, 0.0036, 0.0026, 0.034, -0.262, x * 0.0212);
  }
  g.side('metal', STEEL_DARK, [[-0.128, 0.006], [-0.17, 0.0, 0.003], [-0.17, -0.007, 0.003], [-0.128, -0.001, 0.003]], 0.012);
  g.side('polymer', RUBBER, [[-0.29, 0.058, 0.004], [-0.29, -0.07, 0.004], [-0.304, -0.071, 0.005], [-0.306, 0.0, 0.02], [-0.302, 0.058, 0.005]], 0.043, 0, { bevel: 0.004, steps: 2 });
  for (let i = 0; i < 9; i++) g.box('polymer', BLACK, [0.032, 0.0022, 0.0022], [0, 0.044 - i * 0.0125, -0.3045], { bevel: 0 });
  for (let i = 0; i < 5; i++) g.box('polymer', BLACK, [0.02, 0.0016, 0.004], [0, 0.0545, -0.21 - i * 0.012], { bevel: 0 });
  // Charging handle.
  action.box('metal', STEEL_DARK, [0.012, 0.007, 0.03], [0, 0.0525, -0.062]).box('metal', STEEL_DARK, [0.05, 0.0085, 0.011], [0, 0.0525, -0.073]);
  action.side('metal', STEEL_WORN, [[-0.08, 0.049], [-0.066, 0.049], [-0.06, 0.0565], [-0.08, 0.0565]], 0.012, -0.0245);
  // Handguard: eight faces around a dark liner, the slots are real holes.
  const f0 = 0.174, f1 = 0.462, R = 0.0285, face = R * Math.tan(Math.PI / 8);
  g.lathe('metal', BLACK, [[f0, 0.0215], [f1 - 0.006, 0.0215], [f1 - 0.006, 0.008]], bore, 0, 12);
  g.lathe('metal', STEEL_DARK, [[f0 - 0.004, 0.02], [f0 - 0.004, 0.0285], [f0 + 0.004, 0.0285], [f0 + 0.004, 0.02]], bore, 0, 16);
  for (let i = 0; i < 8; i++) {
    const plain = i === 2 || i === 6, holes = plain ? [] : Array.from({ length: 6 }, (_, k) => slot(f0 + 0.032 + k * 0.045 + (i % 2 ? 0.0225 : 0), 0, 0.033, 0.0082)).filter((_, k) => k < 5 || i % 2 === 0);
    g.plate('polymer', i % 2 ? POLYMER : 0x393c3f, [[f0, -face], [f1, -face], [f1, face], [f0, face]], 0.0042, R - 0.0021, i * Math.PI / 4, bore, holes);
  }
  // Continuous top rail.
  g.rail('metal', STEEL, -0.05, 0.458, 0.0565);
  // Hooded open sight with an adjustable base, protected aperture and two witness marks.
  const line = 0.1;
  g.box('metal', STEEL_DARK, [.054,.012,.065], [0,.068,.032], {bevel:.003});
  g.box('metal', POLYMER_DARK, [.047,.014,.048], [0,.08,.032], {bevel:.003});
  g.along('metal', 0x30373a, [[-.026,.079],[.026,.079],[.026,.116,.009],[-.026,.116,.009]], .018,.042,
    {bevel:.0012, holes:[[[-.02,.087],[-.02,.11,.005],[.02,.11,.005],[.02,.087]]]});
  for (const side of [-1,1]) {
    g.box('metal',0xefe6b6,[.006,.002,.001],[side*.014,.083,.0175],{bevel:0});
    g.pin('metal',STEEL_WORN,.004,.003,.069,.022,side*.027);
  }
  g.pin('metal', BLACK,.008,.007,.092,.03,-.027).pin('metal', STEEL_WORN,.005,.001,.092,.03,-.031);
  g.box('metal', STEEL_DARK, [0.026, 0.012, 0.028], [0, 0.0665, 0.43], { bevel: 0.003 });
  for (const x of [-1, 1]) g.side('metal', STEEL_DARK, [[0.418, 0.068], [0.443, 0.068], [0.437, 0.106, 0.003], [0.426, 0.109, 0.003]], 0.0028, x * 0.0105, { bevel: 0.0008 });
  g.box('metal', STEEL_WORN, [0.0028, 0.032, 0.0035], [0, line - 0.016, 0.431], { bevel: 0.0006 });
  g.box('metal',0xff9440,[.0035,.006,.004],[0,line-.002,.43],{bevel:.0004});
  // Barrel, gas block and slotted flash hider.
  g.lathe('metal', STEEL_DARK, [[0.45, 0.0105], [0.53, 0.0105], [0.533, 0.0088], [0.652, 0.0088]], bore);
  g.lathe('metal', STEEL, [[0.482, 0.009], [0.482, 0.0145], [0.516, 0.0145], [0.516, 0.009]], bore).box('metal', STEEL, [0.012, 0.012, 0.03], [0, bore + 0.015, 0.499]);
  g.lathe('metal', STEEL_WORN, [[0.648, 0.0088], [0.648, 0.0118], [0.654, 0.0118]], bore);
  g.lathe('metal', STEEL_DARK, [[0.654, 0.0088], [0.654, 0.0126], [0.668, 0.0134], [0.72, 0.0134], [0.725, 0.0122], [0.725, 0.0066], [0.69, 0.006], [0.689, 0.0001]], bore, 0, 20);
  for (let i = 0; i < 5; i++) { const a = Math.PI / 2 + (i - 2) * Math.PI / 3; g.along('metal', BLACK, slot(0.0133, bore, 0.0012, 0.0036), 0.676, 0.713, { bevel: 0, roll: a, axisY: bore }); }
  // Sling loop under the handguard.
  g.side('metal', STEEL_WORN, [[0.405, 0.004], [0.437, 0.004], [0.43, -0.012, 0.005], [0.412, -0.012, 0.005]], 0.005, 0, { bevel: 0.001, holes: [[[0.412, 0.0], [0.416, -0.008, 0.002], [0.426, -0.008, 0.002], [0.43, 0.0]]] });

  // Curved magazine.
  const arc = (r: number, y0: number, y1: number, steps: number, lead: number): Corner[] => Array.from({ length: steps + 1 }, (_, i) => { const y = y0 + (y1 - y0) * (i / steps), d = -0.04 - y; return [lead + d * 0.06 + d * d * r, y]; });
  mag.side('polymer', POLYMER, [...arc(1.35, -0.03, -0.196, 6, 0.1), ...arc(1.2, -0.184, -0.03, 6, 0.163)], 0.027, 0, { bevel: 0.004, steps: 2 });
  for (const x of [-1, 1]) for (let i = 0; i < 4; i++) {
    const y0 = -0.076, y1 = -0.172, lead = 0.111 + i * 0.0125, w = 0.0034;
    mag.side('polymer', POLYMER_DARK, [...arc(1.33, y0, y1, 4, lead), ...arc(1.33, y1, y0, 4, lead + w)], 0.0018, x * 0.0134, { bevel: 0 });
  }
  mag.side('polymer', POLYMER_DARK, [[0.136, -0.188, 0.002], [0.202, -0.176, 0.003], [0.205, -0.188, 0.004], [0.138, -0.203, 0.003]], 0.032, 0, { bevel: 0.003 });
}

function sculptShotgun(g: Gunsmith, _mag: Gunsmith, action: Gunsmith): void {
  const bore = 0.046, tube = 0.011;
  g.side('metal', 0x464a50, [[-0.008, -0.026, 0.004], [-0.02, 0.014, 0.012], [-0.01, 0.046, 0.016], [0.034, 0.066, 0.03], [0.206, 0.066, 0.003], [0.206, -0.018, 0.004], [0.192, -0.028, 0.008]], 0.046, 0, { bevel: 0.0105, steps: 3, wear: 0.2 });
  for (const x of [-1, 1]) {
    g.box('metal', BLACK, [0.0008, 0.0012, 0.17], [x * 0.0229, 0.0545, 0.112], { bevel: 0 });
    g.side('metal', STEEL_DARK, [[0.004, -0.012, 0.004], [0.06, -0.012, 0.004], [0.052, 0.036, 0.01], [0.02, 0.03, 0.01]], 0.0016, x * 0.0229, { bevel: 0.0006, holes: [[[0.009, -0.0095, 0.003], [0.056, -0.0095, 0.003], [0.049, 0.032, 0.008], [0.023, 0.0275, 0.008]]] });
  }
  // Ejection port with the bolt showing, loading gate below, trigger group pins.
  g.side('metal', STEEL_WORN, [[0.082, 0.021, 0.003], [0.176, 0.021, 0.003], [0.176, 0.05, 0.003], [0.082, 0.05, 0.003]], 0.0022, 0.0229, { bevel: 0.0007, holes: [[[0.0845, 0.0235], [0.0845, 0.0475], [0.1735, 0.0475], [0.1735, 0.0235]]] });
  g.box('metal', BLACK, [0.001, 0.0245, 0.09], [0.0232, 0.0355, 0.129], { bevel: 0 }).box('metal', 0xa0a4a8, [0.0016, 0.019, 0.058], [0.0236, 0.036, 0.115]);
  g.box('metal', BLACK, [0.026, 0.002, 0.075], [0, -0.0278, 0.142], { bevel: 0 }).box('metal', STEEL_WORN, [0.02, 0.0022, 0.05], [0, -0.0284, 0.135]);
  for (const x of [-1, 1]) for (const f of [0.018, 0.088]) g.pin('metal', STEEL_WORN, 0.0036, 0.0016, -0.012, f, x * 0.0232);
  for (let i = 0; i < 8; i++) g.box('metal', STEEL_DARK, [0.012, 0.0012, 0.003], [0, 0.0662, 0.06 + i * 0.018], { bevel: 0 });
  // Trigger group.
  g.box('metal', STEEL_DARK, [0.017, 0.007, 0.1], [0, -0.03, 0.045]);
  g.side('metal', STEEL_DARK, [[0.083, -0.029], [0.08, -0.056, 0.008], [0.064, -0.0715, 0.008], [0.022, -0.0715, 0.01], [0.001, -0.051, 0.006], [-0.006, -0.029]], 0.014, 0, {
    bevel: 0.0022, holes: [[[0.0755, -0.034], [0.003, -0.034], [0.0095, -0.0475, 0.008], [0.026, -0.0645, 0.01], [0.0595, -0.0645, 0.01], [0.0735, -0.053, 0.008]]],
  });
  g.side('metal', STEEL_WORN, [[0.047, -0.031], [0.038, -0.031], [0.033, -0.045, 0.008], [0.04, -0.06, 0.002], [0.0445, -0.059, 0.002], [0.0405, -0.045, 0.008]], 0.0075, 0, { bevel: 0.0018 });
  g.pin('metal', STEEL_WORN, 0.0035, 0.024, -0.034, 0.008);
  // Barrel with a ventilated rib, magazine tube, clamp and caps.
  g.lathe('metal', STEEL_DARK, [[0.2, 0.0162], [0.226, 0.0162], [0.238, 0.0135], [0.6, 0.0125], [0.818, 0.0125], [0.82, 0.0118], [0.82, 0.0095], [0.77, 0.0092], [0.769, 0.0001]], bore, 0, 22);
  g.box('metal', STEEL_DARK, [0.0085, 0.0024, 0.6], [0, 0.0645, 0.507], { bevel: 0.0006 });
  for (let i = 0; i < 13; i++) g.box('metal', STEEL_DARK, [0.005, 0.0075, 0.011], [0, 0.0605, 0.222 + i * 0.0475], { bevel: 0 });
  g.lathe('metal', STEEL, [[0.2, 0.0135], [0.634, 0.0135], [0.634, 0.0158], [0.638, 0.0165], [0.662, 0.0165], [0.668, 0.013], [0.67, 0.0001]], tube, 0, 20);
  for (let i = 0; i < 4; i++) g.lathe('metal', BLACK, [[0.6415 + i * 0.005, 0.0164], [0.6415 + i * 0.005, 0.01685], [0.643 + i * 0.005, 0.01685], [0.643 + i * 0.005, 0.0164]], tube, 0, 16);
  g.side('metal', STEEL, [[0.612, -0.004, 0.003], [0.632, -0.004, 0.003], [0.632, 0.052, 0.003], [0.612, 0.052, 0.003]], 0.013, 0, { bevel: 0.003 });
  g.lathe('metal', STEEL, [[0.612, 0.013], [0.612, 0.0165], [0.632, 0.0165], [0.632, 0.013]], tube).lathe('metal', STEEL, [[0.612, 0.012], [0.612, 0.0152], [0.632, 0.0152], [0.632, 0.012]], bore);
  g.side('metal', STEEL_WORN, [[0.61, -0.004], [0.634, -0.004], [0.63, -0.018, 0.005], [0.614, -0.018, 0.005]], 0.005, 0, { holes: [[[0.6145, -0.0075], [0.617, -0.0145, 0.002], [0.627, -0.0145, 0.002], [0.6295, -0.0075]]] });
  // Twin action bars, brass bead.
  for (const x of [-1, 1]) g.box('metal', STEEL_WORN, [0.0022, 0.009, 0.16], [x * 0.0165, tube - 0.001, 0.265], { bevel: 0.0005 });
  g.box('metal', STEEL_DARK, [0.005, 0.004, 0.012], [0, 0.0665, 0.802]).lathe('metal', BRASS, [[0.797, 0.0001], [0.798, 0.0025], [0.802, 0.0034], [0.806, 0.0025], [0.807, 0.0001]], 0.0705, 0, 10);
  // Ventilated rib, twin rear guides and a fibre bead over the barrel.
  for(let i=0;i<9;i++) g.box('metal', STEEL_DARK,[.008,.009,.019],[0,.063,.223+i*.069]);
  g.box('metal', STEEL_DARK,[.01,.003,.579],[0,.068,.497]);
  for(const x of [-1,1]){
    g.box('metal', BLACK,[.008,.009,.023],[x*.009,.07,.053],{bevel:.001});
    g.box('metal', BRASS,[.004,.003,.001],[x*.009,.071,.041]);
  }
  g.box('metal',0xf0b555,[.005,.005,.018],[0,.072,.79],{bevel:.001});
  // Shell carrier on the left, where the shooter can count them.
  g.side('metal', STEEL_DARK, [[0.05, 0.0, 0.004], [0.192, 0.0, 0.004], [0.192, 0.044, 0.004], [0.05, 0.044, 0.004]], 0.004, -0.0245, { bevel: 0.001 });
  for (let i = 0; i < 5; i++) {
    const f = 0.067 + i * 0.0268, x = -0.0355;
    g.post('metal', HULL, 0.0098, 0.05, x, 0.03, f).post('metal', BRASS, 0.0102, 0.014, x, 0.0, f).post('metal', BRASS, 0.0113, 0.0024, x, -0.0078, f).post('metal', 0x70201a, 0.0078, 0.0012, x, 0.0552, f);
    g.post('metal', RUBBER, 0.0118, 0.013, x, 0.027, f);
  }
  // One-piece walnut stock with a pistol wrist, checkered panels and a rubber pad.
  g.side('wood', WALNUT, [[-0.004, 0.044], [-0.032, 0.032, 0.02], [-0.074, 0.008, 0.03], [-0.118, 0.012, 0.03], [-0.15, 0.022, 0.02], [-0.342, 0.002], [-0.342, -0.122, 0.004], [-0.2, -0.072, 0.05], [-0.13, -0.05, 0.02], [-0.108, -0.082, 0.014], [-0.076, -0.086, 0.012], [-0.05, -0.05, 0.03], [-0.004, -0.024]], 0.043, 0, { bevel: 0.0165, steps: 5, wear: 0.06 });
  for (const x of [-1, 1]) for (let i = 0; i < 9; i++) g.box('wood', WALNUT_DARK, [0.0014, 0.0022, 0.03], [x * 0.0213, -0.018 - i * 0.0052, -0.052 - i * 0.0045], { tilt: 0.95, bevel: 0.0004 });
  g.side('wood', 0xcfc8b8, [[-0.341, 0.0035, 0.002], [-0.341, -0.1235, 0.002], [-0.345, -0.1245], [-0.345, 0.0035]], 0.0425, 0, { bevel: 0.0055, steps: 2 });
  g.side('wood', RUBBER, [[-0.344, 0.004, 0.002], [-0.344, -0.125, 0.002], [-0.364, -0.128, 0.006], [-0.36, -0.06, 0.03], [-0.366, 0.003, 0.006]], 0.0435, 0, { bevel: 0.006, steps: 2 });
  g.side('metal', STEEL_WORN, [[-0.29, -0.1], [-0.262, -0.09], [-0.266, -0.108, 0.005], [-0.282, -0.114, 0.005]], 0.005, 0, { holes: [[[-0.284, -0.1015], [-0.28, -0.1095, 0.002], [-0.27, -0.1055, 0.002], [-0.267, -0.0965]]] });

  // Ribbed fore-end.
  const grooves: [number, number][] = [[0.29, 0.0135], [0.29, 0.0235], [0.295, 0.0265], [0.316, 0.0285]];
  for (let i = 0; i < 9; i++) { const f = 0.321 + i * 0.0133; grooves.push([f, 0.0288], [f + 0.0025, 0.0255], [f + 0.0055, 0.0255], [f + 0.008, 0.0288]); }
  grooves.push([0.446, 0.0285], [0.466, 0.0262], [0.471, 0.0225], [0.471, 0.0135]);
  action.lathe('wood', WALNUT, grooves, tube, 0, 16);
}

function sculptPistol(frame: Gunsmith, mag: Gunsmith, slide: Gunsmith): void {
  let g = slide;
  const bore = 0.0375, back = -0.04, front = 0.15;
  // Slide.
  g.along('metal', STEEL, [[-0.0145, 0.0185], [0.0145, 0.0185], [0.0145, 0.045, 0.002], [0.0098, 0.0545, 0.002], [-0.0098, 0.0545, 0.002], [-0.0145, 0.045, 0.002]], back, front, { bevel: 0.0022, steps: 2 });
  for (const x of [-1, 1]) {
    for (let i = 0; i < 7; i++) g.box('metal', 0x1d1f21, [0.0008, 0.0235, 0.0021], [x * 0.0146, 0.0318, back + 0.009 + i * 0.0048], { tilt: -0.16, bevel: 0 });
    for (let i = 0; i < 4; i++) g.box('metal', 0x1d1f21, [0.0008, 0.0235, 0.0021], [x * 0.0146, 0.0318, front - 0.026 + i * 0.0048], { tilt: -0.16, bevel: 0 });
    g.box('metal', STEEL_DARK, [0.0008, 0.0016, front - back - 0.01], [x * 0.0146, 0.0455, (front + back) / 2], { bevel: 0 });
  }
  // Barrel hood in the ejection port, extractor, muzzle, guide rod.
  g.box('metal', BLACK, [0.0135, 0.0155, 0.043], [0.0083, 0.0473, 0.043], { bevel: 0.0005 }).box('metal', STEEL_WORN, [0.0142, 0.0152, 0.037], [0.0083, 0.0481, 0.0445], { bevel: 0.0015 });
  g.box('metal', STEEL_WORN, [0.001, 0.0045, 0.019], [0.0148, 0.041, 0.009], { bevel: 0.0003 });
  g.lathe('metal', BLACK, [[front - 0.001, 0.0095], [front + 0.0004, 0.0095], [front + 0.0004, 0.006]], bore, 0, 20);
  g.lathe('metal', STEEL_WORN, [[front - 0.004, 0.0078], [front + 0.0065, 0.0078], [front + 0.008, 0.007], [front + 0.008, 0.0054], [front - 0.02, 0.005], [front - 0.021, 0.0001]], bore, 0, 20);
  g.lathe('metal', STEEL_WORN, [[front - 0.004, 0.0038], [front + 0.0018, 0.0038], [front + 0.0025, 0.003], [front + 0.0025, 0.0001]], 0.0243, 0, 12);
  // Stepped rear plate, cut lines and a high-contrast front blade.
  for (const x of [-1,1]) {
    g.box('metal',0x343e48,[.005,.022,.002],[x*.009,.031,back-.0003]);
    for(let i=0;i<4;i++)g.box('metal',STEEL_WORN,[.004,.001,.001],[x*.009,.026+i*.003,back-.0016],{bevel:0});
    g.box('metal',STEEL_WORN,[.001,.0014,.138],[x*.011,.053,.052],{bevel:0});
  }
  const line = 0.0625;
  g.side('metal', STEEL_DARK, [[front - 0.016, 0.054], [front - 0.006, 0.054], [front - 0.008, line, 0.001], [front - 0.015, line]], 0.0038, 0, { bevel: 0.0005 });
  g.along('metal', STEEL_DARK, [[-0.0105, 0.054], [0.0105, 0.054], [0.0095, line], [0.0026, line], [0.0026, 0.0572], [-0.0026, 0.0572], [-0.0026, line], [-0.0095, line]], back + 0.004, back + 0.014, { bevel: 0.0006 });
  g.lathe('metal', 0xff983c, [[front - 0.0164, 0.0001], [front - 0.0163, 0.0018], [front - 0.0155, 0.0018]], 0.0597, 0, 8);
  for (const x of [-1, 1]) g.lathe('metal', SIGHT_DOT, [[back + 0.0036, 0.0001], [back + 0.0037, 0.0013], [back + 0.0045, 0.0013]], 0.0595, x * 0.0061, 8);
  g = frame;
  // What shows when the slide is back: the barrel and its block.
  g.lathe('metal', STEEL_WORN, [[-0.012, 0.0001], [-0.012, 0.0085], [0.02, 0.0085], [0.02, 0.0072], [front - 0.004, 0.0072], [front - 0.004, 0.0001]], bore, 0, 14);
  // Hammer.
  g.side('metal', STEEL_DARK, [[back + 0.006, 0.028], [back - 0.004, 0.028], [back - 0.0115, 0.044, 0.004], [back - 0.0155, 0.05, 0.002], [back - 0.009, 0.0535, 0.003], [back - 0.002, 0.048, 0.003]], 0.006, 0, { bevel: 0.0015, holes: [slot(back - 0.0064, 0.0452, 0.0042, 0.0042)] });
  g.box('metal', BLACK, [0.02, 0.0225, 0.0008], [0, 0.034, back - 0.0002], { bevel: 0 });
  // Frame and grip in one moulding.
  g.side('polymer', POLYMER, [[0.142, 0.0182], [0.142, 0.004, 0.003], [0.084, 0.001, 0.004], [0.03, -0.004, 0.004], [0.019, -0.012, 0.007], [0.0135, -0.03, 0.01], [0.011, -0.052, 0.012], [-0.006, -0.1, 0.003], [-0.05, -0.0965, 0.004], [-0.0385, -0.052, 0.02], [-0.0245, -0.016, 0.012], [-0.034, -0.001, 0.008], [-0.058, 0.0075, 0.004], [-0.055, 0.0135, 0.003], [-0.041, 0.0182]], 0.0305, 0, { bevel: 0.0055, steps: 3 });
  g.side('polymer', POLYMER, [[0.028, 0.0], [0.09, 0.004], [0.088, -0.022, 0.008], [0.079, -0.0345, 0.006], [0.036, -0.0345, 0.012], [0.012, -0.022]], 0.0125, 0, {
    bevel: 0.0016, holes: [[[0.0815, -0.001], [0.0275, -0.004], [0.022, -0.017, 0.006], [0.039, -0.03, 0.01], [0.075, -0.03, 0.005], [0.0825, -0.021, 0.005]]],
  });
  for (let i = 0; i < 4; i++) g.box('polymer', BLACK, [0.022, 0.0022, 0.0042], [0, 0.003, 0.099 + i * 0.0095], { bevel: 0 });
  g.side('metal', STEEL_WORN, [[0.053, 0.0], [0.045, 0.0], [0.041, -0.013, 0.006], [0.0465, -0.0265, 0.002], [0.0505, -0.026, 0.002], [0.047, -0.013, 0.006]], 0.0065, 0, { bevel: 0.0015 });
  // Grip panels, slide stop, decocker, magazine release, pins.
  for (const x of [-1, 1]) {
    g.side('polymer', POLYMER_DARK, [[0.006, -0.024, 0.004], [0.004, -0.05, 0.008], [-0.012, -0.092, 0.004], [-0.043, -0.09, 0.004], [-0.0325, -0.05, 0.01], [-0.019, -0.021, 0.005]], 0.0022, x * 0.0151, { bevel: 0.0008 });
    for (let i = 0; i < 9; i++) g.box('polymer', POLYMER, [0.0012, 0.0016, 0.028], [x * 0.0162, -0.031 - i * 0.0066, -0.0085 - i * 0.0021], { bevel: 0.0004, tilt: 0.12 });
    g.pin('metal', STEEL_WORN, 0.0022, 0.0014, 0.0075, 0.012, x * 0.0151).pin('metal', STEEL_WORN, 0.0022, 0.0014, 0.0085, 0.062, x * 0.0151);
  }
  g.side('metal', STEEL_WORN, [[0.066, 0.0105, 0.002], [0.026, 0.0118], [0.012, 0.0165, 0.002], [0.012, 0.0115, 0.002], [0.026, 0.0068], [0.066, 0.0062, 0.002]], 0.003, -0.0165, { bevel: 0.0008 });
  g.side('metal', STEEL_WORN, [[0.0, 0.0125, 0.002], [-0.021, 0.0165, 0.002], [-0.022, 0.012, 0.002], [0.0, 0.0065, 0.002]], 0.003, -0.0165, { bevel: 0.0008 });
  g.pin('metal', STEEL_WORN, 0.0038, 0.0035, -0.015, 0.012, -0.0158);

  mag.side('metal', STEEL_WORN, [[0.004, -0.02], [-0.021, -0.017], [-0.046, -0.098], [-0.01, -0.101]], 0.0195, 0, { bevel: 0.002 });
  mag.side('metal', STEEL_DARK, [[0.0, -0.0995, 0.002], [-0.052, -0.096, 0.002], [-0.055, -0.1045, 0.003], [0.0, -0.1095, 0.004]], 0.0275, 0, { bevel: 0.0025 });
}

export interface WeaponModel {
  group: THREE.Group;
  kind: WeaponKind;
  /** Muzzle tip in the model's local space (forward is -z). */
  muzzle: THREE.Vector3;
  /** Magazine: comes out and goes back in on a reload (the shotgun has none). */
  mag: THREE.Object3D;
  /** What cycles: the pistol's slide, the rifle's charging handle, the shotgun's fore-end. */
  action: THREE.Object3D;
}

type PartSet = Partial<Record<Surface, THREE.BufferGeometry>>;
const SCULPTORS: Record<WeaponKind, (body: Gunsmith, mag: Gunsmith, action: Gunsmith) => void> = { rifle: sculptRifle, shotgun: sculptShotgun, pistol: sculptPistol };
export const MUZZLES: Record<WeaponKind, readonly [number, number, number]> = { rifle: [0, 0.03, -0.725], shotgun: [0, 0.046, -0.82], pistol: [0, 0.0375, -0.158] };
const sculpted = new Map<WeaponKind, { body: PartSet; mag: PartSet; action: PartSet }>();
function sculpt(kind: WeaponKind) {
  let s = sculpted.get(kind);
  if (!s) {
    const body = new Gunsmith(), mag = new Gunsmith(), action = new Gunsmith();
    SCULPTORS[kind](body, mag, action);
    sculpted.set(kind, s = { body: body.build(), mag: mag.build(), action: action.build() });
  }
  return s;
}

/** Fine surface grain in the shader (no textures or UVs): brushed steel, moulded polymer, long wood figure. */
const GRAIN: Record<Surface, string> = {
  metal: 'float g = gunNoise(p * vec3(900.0, 900.0, 70.0)); float s = gunNoise(p * vec3(160.0, 160.0, 45.0)); grain = 0.86 + 0.2 * mix(0.5, g, fine) + 0.1 * s;',
  polymer: 'float g = gunNoise(p * 1300.0); float s = gunNoise(p * 90.0); grain = 0.84 + 0.26 * mix(0.5, g, fine) + 0.06 * s;',
  wood: 'vec3 q = p + 0.006 * gunNoise(p * 40.0); float ring = 0.5 + 0.5 * sin((q.y * 1.0 + q.x * 0.6 + 0.05 * gunNoise(q * vec3(50.0, 50.0, 9.0))) * 900.0); float g = gunNoise(p * vec3(1500.0, 1500.0, 60.0)); grain = 0.7 + 0.24 * ring * (0.5 + 0.5 * gunNoise(q * vec3(90.0, 90.0, 14.0))) + 0.26 * mix(0.5, g, fine);',
};
function addGrain<M extends THREE.Material>(material: M, surface: Surface): M {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGunPos;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGunPos = position;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vGunPos;
float gunHash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float gunNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(gunHash(i), gunHash(i + vec3(1, 0, 0)), f.x), mix(gunHash(i + vec3(0, 1, 0)), gunHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(gunHash(i + vec3(0, 0, 1)), gunHash(i + vec3(1, 0, 1)), f.x), mix(gunHash(i + vec3(0, 1, 1)), gunHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`).replace('#include <color_fragment>', `#include <color_fragment>
{ vec3 p = vGunPos + 3.0; float grain; float fine = 1.0 - smoothstep(0.0004, 0.0016, length(fwidth(vGunPos)));
${GRAIN[surface]}
diffuseColor.rgb *= grain; }`);
  };
  material.customProgramCacheKey = () => `gun-grain-${surface}`;
  material.userData.shared = true;
  return material;
}

let worldMaterials: Record<Surface, THREE.Material> | undefined;
function sceneMaterials() {
  // No environment map in the scene, so strongly metallic surfaces would render black. Keep them
  // mostly diffuse (they pick up the flashlight and ambient light) with a faint self-glow floor.
  const make = (surface: Surface, roughness: number, metalness: number, emissive: number, tint = 0xffffff) => addGrain(new THREE.MeshStandardMaterial({ vertexColors: true, color: tint, roughness, metalness, emissive }), surface);
  return worldMaterials ??= { metal: make('metal', 0.42, 0.3, 0x090a0b), polymer: make('polymer', 0.75, 0, 0x060707, 0xbcbcbc), wood: make('wood', 0.5, 0, 0x0b0603) };
}

function assemble(kind: WeaponKind, materials: Record<Surface, THREE.Material>): WeaponModel {
  const parts = sculpt(kind), group = new THREE.Group(), mag = new THREE.Group(), action = new THREE.Group();
  group.name = `weapon-${kind}`;
  const fill = (parent: THREE.Group, set: PartSet) => {
    for (const [surface, geometry] of Object.entries(set) as [Surface, THREE.BufferGeometry][]) parent.add(new THREE.Mesh(geometry, materials[surface]));
  };
  fill(group, parts.body);
  fill(mag, parts.mag);
  fill(action, parts.action);
  group.add(mag, action);
  return { group, kind, muzzle: new THREE.Vector3(...MUZZLES[kind]), mag, action };
}

/** Builds a weapon (forward -z, grip near the origin). Cheap: shared geometry and materials. */
export function createWeaponModel(kind: WeaponKind): WeaponModel { return assemble(kind, sceneMaterials()); }

/**
 * First-person guns use matcap shading (lighting baked into a tiny texture). The flashlight sits at
 * the camera, 30 cm from the gun, which blew top faces out to white and left the sides black; a
 * matcap reads the same in every room, dimmed to sit in the dark. Remote guns keep scene lighting.
 */
let matcap: THREE.Texture | null | undefined;
export function matcapTexture(): THREE.Texture | null {
  if (matcap !== undefined) return matcap;
  return (matcap = paintMatcap((g) => {
    // Box faces seen side-on sample the outer ring, so the edge must stay mid-grey, not black.
    g.fillStyle = '#2a2f33'; g.fillRect(0, 0, 128, 128);
    const body = g.createRadialGradient(50, 40, 4, 64, 64, 66);
    body.addColorStop(0, '#c9d0d6'); body.addColorStop(0.5, '#7d868e'); body.addColorStop(0.85, '#4b535a'); body.addColorStop(1, '#353b40');
    g.fillStyle = body; g.beginPath(); g.arc(64, 64, 64, 0, Math.PI * 2); g.fill();
    // Cool rim from the left, faint warm bounce from below: reads as metal without a light rig.
    const rim = g.createLinearGradient(0, 0, 128, 0);
    rim.addColorStop(0, 'rgba(150,190,215,0.35)'); rim.addColorStop(0.18, 'rgba(150,190,215,0)');
    g.fillStyle = rim; g.beginPath(); g.arc(64, 64, 64, 0, Math.PI * 2); g.fill();
  }));
}
function paintMatcap(paint: (g: CanvasRenderingContext2D) => void): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  if (!g) return null;
  paint(g);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
/** Vertical falloff (light from above) with soft highlights: [x, y, radius, css rgb, alpha]. */
function gunMatcap(stops: readonly string[], lights: readonly (readonly [number, number, number, string, number])[]): THREE.Texture | null {
  return paintMatcap((g) => {
    const fall = g.createLinearGradient(20, 0, 44, 128);
    stops.forEach((c, i) => fall.addColorStop(i / (stops.length - 1), c));
    g.fillStyle = fall; g.fillRect(0, 0, 128, 128);
    for (const [x, y, r, rgb, alpha] of lights) {
      const spot = g.createRadialGradient(x, y, 0, x, y, r);
      spot.addColorStop(0, `rgba(${rgb},${alpha})`); spot.addColorStop(0.4, `rgba(${rgb},${alpha * 0.45})`); spot.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = spot; g.fillRect(0, 0, 128, 128);
    }
  });
}

let firstPersonMaterials: (Record<Surface, THREE.Material> & { hands: THREE.Material }) | undefined;
function viewMaterials() {
  if (firstPersonMaterials) return firstPersonMaterials;
  const make = (surface: Surface, brightness: number, map: THREE.Texture | null) => addGrain(new THREE.MeshMatcapMaterial({ vertexColors: true, color: new THREE.Color().setScalar(brightness), matcap: map, fog: false }), surface);
  // Gloves: cloth, not metal, so the soft shading of the bare hands and a fine weave.
  const hands = addGrain(new THREE.MeshMatcapMaterial({ vertexColors: true, color: new THREE.Color().setScalar(0.85), matcap: skinMatcap(), fog: false }), 'polymer');
  return firstPersonMaterials = {
    metal: make('metal', 1.48, gunMatcap(['#d8dbdd', '#a0a4a7', '#777b7e', '#4e5255', '#414345'], [[40, 22, 30, '255,255,255', 0.75], [6, 70, 34, '170,195,215', 0.3], [104, 112, 40, '190,150,110', 0.22]])),
    polymer: make('polymer', 1.55, gunMatcap(['#b4b7b9', '#93979a', '#74787b', '#54575a', '#424446'], [[42, 30, 46, '235,240,245', 0.35], [4, 70, 30, '160,185,205', 0.2]])),
    wood: make('wood', 1.33, gunMatcap(['#c9c0b4', '#a0968a', '#756c62', '#4c4640', '#3a3531'], [[44, 26, 26, '255,240,220', 0.5], [4, 70, 30, '140,165,190', 0.2]])),
    hands,
  };
}

export interface ViewWeaponModel extends WeaponModel { hands: Record<Exclude<GunHand, 'fire'>, THREE.Object3D>; shell?: THREE.Object3D }
/** A weapon model for the first-person view: same shapes, matcap materials, and the hands that work it. */
export function createViewWeaponModel(kind: WeaponKind): ViewWeaponModel {
  const materials = viewMaterials(), model = assemble(kind, materials);
  const hand = (pose: GunHand) => { const m = new THREE.Mesh(gunHandGeometry(kind, pose), materials.hands); model.group.add(m); return m; };
  hand('fire');
  const hands = { support: hand('support'), mag: hand('mag'), action: hand('action') };
  hands.mag.visible = hands.action.visible = false;
  let shell: THREE.Mesh | undefined;
  if (kind === 'shotgun') { shell = new THREE.Mesh(shellGeometry(), materials.hands); hands.mag.add(shell); }
  model.group.traverse((o) => { o.frustumCulled = false; });
  return { ...model, hands, shell };
}

/** First-person pose per weapon: where it rests relative to the camera. */
export const HOLD: Record<WeaponKind, { x: number; y: number; z: number; scale: number; yaw: number; cant: number }> = {
  rifle: { x: 0.183, y: -0.19, z: -0.385, scale: 0.93, yaw: 0.115, cant: 0.035 },
  shotgun: { x: 0.195, y: -0.193, z: -0.382, scale: 0.94, yaw: 0.108, cant: 0.045 },
  pistol: { x: 0.141, y: -0.151, z: -0.366, scale: 1.24, yaw: 0.138, cant: 0.04 },
};
