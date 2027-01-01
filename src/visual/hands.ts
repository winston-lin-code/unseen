/**
 * First-person hands: a torch hand and a tool hand for the living, claws for the Unseen, and the
 * hands on Purge guns. Each hand is one merged, vertex-coloured mesh (one draw call). Everything
 * hangs from the camera at a reduced scale, which looks the same but keeps it out of nearby walls.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ToolKind, WeaponKind } from '../../shared/wave3';
import type { TextureLibrary } from './textures';
import { ClawHands, clawMesh, isClawGesture, type ClawGesture, type CreatureMoment, type CreatureMotion } from './clawHands';
import { Flesh, wrapHand, type GripOptions, type HandColors, type P3 } from './handSculpt';

const SKIN = 0xb98d70, SKIN_DARK = 0x9a7159, SLEEVE = 0x3a4450, CUFF = 0x2a323b;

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
  flesh(flesh: Flesh): this { this.parts.push(flesh.steps()); return this; }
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
    for (const p of this.parts) made.push('next' in p ? yield* p : p);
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

function torchModel(s: Sculpt): void {
  s.rod(0.019, 0.019, 0.17, 0x24272b, [0, 0, 0]);
  for (let i = 0; i < 5; i++) s.rod(0.0205, 0.0205, 0.006, 0x121416, [0, 0, 0.05 - i * 0.02]);
  s.rod(0.02, 0.034, 0.045, 0x30343a, [0, 0, -0.107]);
  s.rod(0.036, 0.036, 0.022, 0x454b52, [0, 0, -0.14]);
  s.rod(0.021, 0.021, 0.014, 0x454b52, [0, 0, 0.09]);
  s.box(0.011, 0.006, 0.022, 0xa53a2c, [0, 0.021, -0.066]);
}

/** The camera and hand share a frame. The index rests on the shutter, the thumb on
 * the rear pad and the other fingers curl around the front of the left grip. */
function instantCamera(s: Sculpt): void {
  const rubber = 0x1d2124, chrome = 0xb8afa0;
  const body = (w:number,h:number,d:number,r:number,color:number,at:P3) =>
    s.add(new RoundedBoxGeometry(w,h,d,2,r), color, at);
  body(.142,.088,.055,.007,0x383c3c,[0,0,0]);
  body(.144,.023,.056,.004,chrome,[0,.034,0]);
  body(.143,.014,.057,.004,rubber,[0,-.038,0]);
  body(.037,.079,.068,.009,rubber,[-.055,-.003,-.003]);
  s.rod(.031,.03,.031,rubber,[.011,0,-.04]).rod(.026,.026,.008,chrome,[.011,0,-.058]);
  // Film door with a recessed label and a window for the cartridge.
  body(.098,.054,.006,.003,0x16191a,[.015,-.005,.029]);
  body(.093,.05,.005,.002,0x3e4345,[.015,-.005,.032]);
  s.box(.045,.019,.002,0x17191b,[.014,-.005,.035]).box(.039,.014,.002,0xd2c5a6,[.014,-.005,.036]);
  for (let i=0;i<4;i++) s.box(.004,.014,.001,[0xbf513a,0xd49032,0xe5bd66,0x38888a][i],[-.003+i*.004,-.005,.0375]);
  for (const y of [-.002,-.007]) s.box(.015,.0016,.001,rubber,[.021,y,.0375]);
  // Raised optical finder, flash housing, ready light, winding wheel and shutter.
  body(.038,.024,.022,.005,rubber,[.009,.035,.032]);
  s.box(.027,.013,.003,0x698389,[.009,.035,.043]).box(.023,.01,.003,0x142434,[.009,.035,.045]);
  body(.036,.025,.031,.004,0x4c5257,[.046,.051,-.006]);
  s.box(.031,.018,.003,0xf6edd5,[.046,.051,-.022]);
  s.rod(.003,.003,.003,0x88eead,[.034,.035,.029]);
  s.post(.012,.007,rubber,[.044,.046,.017]).post(.0105,.002,chrome,[.044,.05,.017]);
  s.post(.009,.004,rubber,[-.048,.046,-.006]).post(.007,.004,0xbf3926,[-.048,.05,-.006]);
  const f = new Flesh(), wrist:P3 = [-.085,-.039,.05];
  f.mass([[-.082,.028,.009],[-.085,-.012,.013],wrist],[.014,.017,.019],SKIN);
  f.mass([[-.077,.015,.033],wrist],[.014,.018],SKIN_DARK);
  f.finger([[-.083,.028,.007],[-.078,.052,.002],[-.062,.062,-.004],[-.048,.059,-.006]],[.011,.01,.009,.008],SKIN);
  for(let i=0;i<3;i++){
    const y=.015-i*.019, r=.0095-i*.0006;
    f.finger([[-.084,y,.004],[-.082,y,-.028],[-.068,y,-.045],[-.044-i*.004,y+.002,-.044]],[r*1.15,r,r*.94,r*.85],SKIN);
  }
  f.finger([[-.083,-.018,.039],[-.069,.001,.047],[-.06,.019,.044],[-.047,.025,.041]],[.014,.012,.011,.009],SKIN);
  f.claw([[-.056,.021,.053],[-.048,.025,.05]],[.005,.004],BARE.nail!);
  s.flesh(f);
  forearm(s,wrist,[-.16,-.225,.33],BARE);
}

type Held = ToolKind | 'flare' | 'radio';
const TILT: P3 = [-0.35, 0, 0];
/** Tools stand on the origin and face the player's back. */
const TOOL_SCULPTS: Record<Held, (s: Sculpt) => void> = {
  camera: instantCamera,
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
const sculpted = (key: string, make: (s: Sculpt) => void) => built(key, function* () { const s = new Sculpt(); make(s); return yield* s.steps(); });
function built(key: string, make: () => Generator<void, THREE.BufferGeometry>): THREE.BufferGeometry {
  const made = cache.get(key);
  if (made) return made;
  const g = new THREE.BufferGeometry();
  cache.set(key, g);
  waiting.push((function* () { const done = yield* make(); g.copy(done); done.dispose(); })());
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

const GESTURE_SECONDS = { throw: 0.5, scan: 1.3, tool: 0.8, toggle: 0.18 } as const;
export type HandGesture = keyof typeof GESTURE_SECONDS | ClawGesture;

export interface HandsState {
  mode: 'none' | 'torch' | 'lantern' | 'carry' | 'claws';
  tool?: ToolKind;
  /** Torch output 0..1, and how far it is pushed into a focused beam. */
  light: number;
  focus: number;
  /** The Unseen's body, and how visible it is (1 = anyone can see it). */
  creature?: CreatureMotion;
  solid?: number;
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
  private readonly claws: ClawHands;
  private readonly clawSkin: THREE.MeshMatcapMaterial;
  private readonly tools = new Map<Held, THREE.Mesh>();
  private mode: HandsState['mode'] = 'none';
  private raise = 0;
  private gesture?: keyof typeof GESTURE_SECONDS;
  private gestureAt = 0;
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
    this.clawSkin = new THREE.MeshMatcapMaterial({ matcap: skinMatcap(), vertexColors: true, fog: false });
    this.claws = new ClawHands(built('claw', clawMesh), this.clawSkin);
    this.claws.root.visible = false;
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
    this.root.add(this.right, this.left, this.claws.root);
    this.root.scale.setScalar(SCALE);
    this.root.visible = false;
  }

  play(gesture: HandGesture): void {
    if (isClawGesture(gesture)) { this.claws.play(gesture); return; }
    this.gesture = gesture;
    this.gestureAt = 0;
  }
  /** The creature's body took off, caught hold, came down, or its claws met flesh. */
  creatureMoment(moment: CreatureMoment, strength?: number): void { this.claws.moment(moment, strength); }
  /** The hand of the last slash: +1 right, -1 left. */
  get cutting(): 1 | -1 { return this.claws.cutting; }

  update(dt: number, time: number, camera: { position: THREE.Vector3; quaternion: THREE.Quaternion; rotation: THREE.Euler }, speed: number, state: HandsState, reducedMotion: boolean): void {
    const yaw = camera.rotation.y, pitch = camera.rotation.x;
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
    this.talk += ((state.radio ? 1 : 0) - this.talk) * Math.min(1, dt * 14);
    const held: Held | undefined = carry ? undefined : state.radio ? 'radio' : g === 'throw' ? (t < 0.42 ? 'flare' : undefined) : g === 'scan' ? 'scanner' : state.tool;
    this.torchHand.visible = this.mode === 'torch';
    this.bareRight.visible = this.mode === 'lantern';
    this.openRight.visible = carry;
    this.toolLeft.visible = !!held && held !== 'camera';
    this.openLeft.visible = !held;
    this.claws.root.visible = claws;
    this.right.visible = this.left.visible = !claws;
    if (claws) {
      const loose = 1 - this.claws.holding;
      this.claws.root.position.set(this.swayX * loose, this.swayY * loose - drop, 0);
      this.claws.update(dt, time, camera.position, camera.quaternion, state.creature, state.solid ?? 0, calm);
      return;
    }
    for (const [kind, mesh] of this.tools) mesh.visible = kind === held;
    this.flareGlow.visible = held === 'flare';
    this.radioLamp.visible = held === 'radio' && state.radio === 'live';
    this.glow.visible = this.torchHand.visible && state.light > 0.02;
    this.glow.material.opacity = 0.3 * Math.min(1, state.light);

    const R = this.right, L = this.left;
    if (carry) {
      R.position.set(0.25 + bx, -0.24 + by, -0.5); R.rotation.set(0.35, 0.35, 1);
      L.position.set(-0.25 + bx, -0.24 + by, -0.5); L.rotation.set(0.35, -0.35, -1);
    } else {
      const f = state.focus;
      if (this.mode === 'lantern') { R.position.set(0.235 + bx, -0.155 + by, -0.43); R.rotation.set(0.1, 0, 0); }
      else { R.position.set(0.235 - 0.05 * f + bx, -0.215 + 0.035 * f + by, -0.42 - 0.07 * f); R.rotation.set(0.06, 0.1, 0); }
      L.position.set(-0.27 + bx, (held ? -0.32 : -0.33) - by * 0.7, -0.5); L.rotation.set(held ? 0.08 : 0.3, held ? 0.22 : -0.25, held ? 0.06 : 0.2);
    }
    if (held === 'camera') {
      const raise = g === 'tool' ? gestureArc(t) * (0.5 + 0.5 * calm) : 0;
      L.position.set(-0.227 + bx + 0.15 * raise, -0.243 - by * 0.7 + 0.137 * raise, -0.429 + 0.025 * raise);
      L.rotation.set(-0.24 + 0.2 * raise, 0.28 - 0.24 * raise, -0.105 + 0.095 * raise);
    } else if (held === 'radio') { L.position.x += 0.1 * this.talk; L.position.y += 0.13 * this.talk; L.position.z += 0.05 * this.talk; L.rotation.z -= 0.22 * this.talk; L.rotation.y += 0.12 * this.talk; }
    else if (g) this.pose(g, t, calm);
    R.position.x += this.swayX; L.position.x += this.swayX;
    R.position.y += this.swayY - drop; L.position.y += this.swayY - drop;
    // With the torch out the hands are barely there, like everything else.
    this.material.color.setScalar(this.mode === 'lantern' ? 0.9 : 0.3 + 0.55 * Math.min(1, state.light));
  }

  private pose(g: keyof typeof GESTURE_SECONDS, t: number, calm: number): void {
    const R = this.right, L = this.left, k = gestureArc(t) * (0.5 + 0.5 * calm);
    switch (g) {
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
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    this.claws.dispose(); this.clawSkin.dispose(); this.material.dispose(); this.glow.material.dispose(); this.radioLamp.material.dispose(); this.flareGlow.material.dispose();
  }
}
