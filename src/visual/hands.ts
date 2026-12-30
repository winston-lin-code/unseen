/**
 * First-person hands: a torch hand and a tool hand for the living, claws for the Unseen, and the
 * hands on Purge guns. Each hand is one merged, vertex-coloured mesh (one draw call). Everything
 * hangs from the camera at a reduced scale, which looks the same but keeps it out of nearby walls.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ToolKind, WeaponKind } from '../../shared/wave3';
import type { TextureLibrary } from './textures';

type P3 = readonly [number, number, number];
const SKIN = 0xb98d70, SKIN_DARK = 0x9a7159, SLEEVE = 0x3a4450, CUFF = 0x2a323b;
const HIDE = 0x4a3f45, HIDE_DARK = 0x33292f, CLAW = 0xb9aa98;

/** Collects coloured primitives and merges them into one geometry. */
class Sculpt {
  private readonly parts: THREE.BufferGeometry[] = [];

  add(geometry: THREE.BufferGeometry, color: number, at: P3 = [0, 0, 0], rot: P3 = [0, 0, 0], scale: P3 = [1, 1, 1]): this {
    geometry.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(...scale)));
    const c = new THREE.Color(color), n = geometry.getAttribute('position').count, colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b; }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.parts.push(geometry);
    return this;
  }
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
  build(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts)!;
    for (const p of this.parts) p.dispose();
    merged.userData.shared = true;
    return merged;
  }
}

/** A right hand closed around a bar of radius `r` along local z, turned by `rot` and moved to `at`. `side` -1 makes a left hand. */
function grip(s: Sculpt, opts: { at: P3; rot?: P3; elbow: P3; r: number; side?: 1 | -1; trigger?: boolean }): void {
  const side = opts.side ?? 1;
  const m = new THREE.Matrix4().compose(new THREE.Vector3(...opts.at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(opts.rot ?? [0, 0, 0]))), new THREE.Vector3(1, 1, 1));
  const v = new THREE.Vector3();
  const to = (x: number, y: number, z: number): P3 => { v.set(x * side, y, z).applyMatrix4(m); return [v.x, v.y, v.z]; };
  const R = opts.r + 0.009;
  for (let i = 0; i < 4; i++) {
    const z = -0.04 + i * 0.0225, k = i === 3 ? 0.86 : 1;
    const on = (deg: number, grow = 1): P3 => { const a = deg * Math.PI / 180; return to(Math.cos(a) * R * grow, Math.sin(a) * R * grow, z); };
    // The index finger lies along the receiver, off the trigger, not wrapped round the grip.
    if (opts.trigger && i === 0) { s.chain([on(-15, 1.25), to(R * 0.95, -0.012, z - 0.03), to(R * 0.72, -0.014, z - 0.062)], [0.0112, 0.0098, 0.0078], SKIN); continue; }
    s.chain([on(-15, 1.25), on(-70, 1.12), on(-130, 1.08), on(-190), on(-232, 0.95)], [0.0115 * k, 0.0112 * k, 0.0105 * k, 0.0098 * k, 0.0085 * k], SKIN);
  }
  if (opts.trigger) s.chain([to(R * 0.95, 0.006, 0.05), to(R * 0.3, R * 1.0, 0.022), to(-R * 0.55, R * 0.92, -0.008)], [0.0135, 0.0108, 0.0082], SKIN);
  else s.chain([to(R * 0.95, 0.006, 0.05), to(R * 0.55, R * 0.95, 0.02), to(-0.002, R * 1.08, -0.022)], [0.015, 0.0125, 0.0095], SKIN);
  const wrist = to(R * 1.1, -0.018, 0.085);
  s.chain([to(R * 1.15, -0.004, -0.004), to(R * 1.05, -0.012, 0.052), wrist], [0.02, 0.026, 0.022], SKIN_DARK);
  forearm(s, wrist, opts.elbow);
}

function forearm(s: Sculpt, wrist: P3, elbow: P3): void {
  const mix = (t: number): P3 => [wrist[0] + (elbow[0] - wrist[0]) * t, wrist[1] + (elbow[1] - wrist[1]) * t, wrist[2] + (elbow[2] - wrist[2]) * t];
  s.chain([wrist, mix(0.14)], [0.021, 0.023], SKIN_DARK);
  s.chain([mix(0.1), mix(0.24)], [0.033, 0.036], CUFF);
  s.chain([mix(0.2), mix(0.5), elbow], [0.033, 0.041, 0.048], SLEEVE);
}

/** Relaxed open left hand. */
function openHand(s: Sculpt): void {
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.02, l = [0.86, 1, 0.95, 0.76][i];
    s.chain([[x, 0, -0.035], [x * 1.15, 0.006, -0.035 - 0.04 * l], [x * 1.2, -0.012, -0.035 - 0.066 * l], [x * 1.15, -0.036, -0.035 - 0.078 * l]], [0.0115, 0.0105, 0.0095, 0.008], SKIN);
  }
  s.chain([[0.03, -0.006, 0.02], [0.05, -0.016, -0.014], [0.046, -0.03, -0.044]], [0.015, 0.012, 0.0095], SKIN);
  s.ball(0.04, SKIN_DARK, [0, -0.003, 0], [1, 0.5, 1.15]);
  s.chain([[0, -0.002, 0.03], [0, -0.004, 0.06]], [0.024, 0.021], SKIN_DARK);
  forearm(s, [0, -0.004, 0.06], [-0.06, -0.12, 0.36]);
}

/** The Unseen's right hand: too long, too thin, one joint too many. */
function clawHand(s: Sculpt): void {
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.021, l = [0.88, 1.08, 1, 0.8][i];
    s.chain([[x, 0, -0.035], [x * 1.7, 0.03, -0.035 - 0.06 * l], [x * 2.2, 0.03, -0.035 - 0.115 * l], [x * 2.4, 0.004, -0.035 - 0.155 * l]], [0.0115, 0.0092, 0.0082, 0.0066], i % 2 ? HIDE : HIDE_DARK);
    s.chain([[x * 2.4, 0.004, -0.035 - 0.155 * l], [x * 2.5, -0.026, -0.035 - 0.186 * l], [x * 2.45, -0.064, -0.035 - 0.2 * l]], [0.0072, 0.0046, 0.0004], CLAW);
  }
  s.chain([[-0.03, -0.004, 0.02], [-0.068, 0.004, -0.02], [-0.082, -0.01, -0.066]], [0.013, 0.009, 0.0065], HIDE);
  s.chain([[-0.082, -0.01, -0.066], [-0.08, -0.034, -0.092], [-0.07, -0.062, -0.1]], [0.0068, 0.0042, 0.0004], CLAW);
  s.ball(0.037, HIDE, [0, 0, 0], [1.05, 0.46, 1.3]);
  // Tendons over the back of the hand, then a wasted forearm.
  for (let i = 0; i < 4; i++) s.chain([[(i - 1.5) * 0.02, 0.013, -0.03], [(i - 1.5) * 0.009, 0.014, 0.05]], [0.0046, 0.0034], HIDE_DARK);
  s.chain([[0, 0, 0.035], [0.004, -0.004, 0.08], [0.02, -0.03, 0.2], [0.07, -0.13, 0.46]], [0.023, 0.017, 0.022, 0.03], HIDE);
  s.chain([[0.008, 0.012, 0.075], [0.024, -0.008, 0.2], [0.06, -0.1, 0.42]], [0.005, 0.007, 0.007], HIDE_DARK);
}

function torchModel(s: Sculpt): void {
  s.rod(0.019, 0.019, 0.17, 0x24272b, [0, 0, 0]);
  for (let i = 0; i < 5; i++) s.rod(0.0205, 0.0205, 0.006, 0x121416, [0, 0, 0.05 - i * 0.02]);
  s.rod(0.02, 0.034, 0.045, 0x30343a, [0, 0, -0.107]);
  s.rod(0.036, 0.036, 0.022, 0x454b52, [0, 0, -0.14]);
  s.rod(0.021, 0.021, 0.014, 0x454b52, [0, 0, 0.09]);
  s.box(0.011, 0.006, 0.022, 0xa53a2c, [0, 0.021, -0.066]);
}

type Held = ToolKind | 'flare';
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
  flare: (s) => { s.post(0.012, 0.2, 0xb8352a, [0, 0.07, 0]).post(0.0125, 0.03, 0xe8dcc8, [0, 0.175, 0]); },
};
const HELD = Object.keys(TOOL_SCULPTS) as Held[];

const cache = new Map<string, THREE.BufferGeometry>();
function sculpted(key: string, make: (s: Sculpt) => void): THREE.BufferGeometry {
  let g = cache.get(key);
  if (!g) { const s = new Sculpt(); make(s); g = s.build(); cache.set(key, g); }
  return g;
}

/** Both hands holding a Purge gun, in the gun's own space. */
export function gunHandsGeometry(kind: WeaponKind): THREE.BufferGeometry {
  return sculpted(`gun-${kind}`, (s) => {
    if (kind === 'shotgun') grip(s, { at: [0, -0.026, 0.07], rot: [Math.PI / 2 - 0.75, 0, 0.5], elbow: [0.12, -0.24, 0.4], r: 0.024, trigger: true });
    else grip(s, { at: kind === 'pistol' ? [0, -0.04, 0.01] : [0, -0.07, 0.012], rot: [Math.PI / 2 - 0.3, 0, 0.6], elbow: [0.1, -0.24, 0.36], r: 0.022, trigger: true });
    if (kind === 'pistol') grip(s, { at: [-0.004, -0.058, -0.002], rot: [Math.PI / 2 - 0.3, 0, 1.15], elbow: [-0.24, -0.26, 0.24], r: 0.031, side: -1 });
    else grip(s, { at: kind === 'rifle' ? [0, 0.024, -0.36] : [0, 0.011, -0.385], rot: [0, 0, 0.5], elbow: [-0.2, -0.27, -0.02], r: kind === 'rifle' ? 0.03 : 0.028, side: -1 });
  });
}

let softMatcap: THREE.Texture | null | undefined;
/** Flat, soft shading: a hard one draws an outline round every knuckle and the hand turns into a mannequin's. */
function skinMatcap(): THREE.Texture | null {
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
}

const SCALE = 0.42;
/** Eases 0 to 1 to 0 with a fast start: every gesture answers the key press at once. */
export function gestureArc(t: number, peak = 0.3): number {
  if (!(t > 0) || t >= 1) return 0;
  const k = t < peak ? t / peak : 1 - (t - peak) / (1 - peak);
  return k * k * (3 - 2 * k);
}

export class HandsView {
  readonly root = new THREE.Group();
  private readonly right = new THREE.Group();
  private readonly left = new THREE.Group();
  private readonly material: THREE.MeshMatcapMaterial;
  private readonly glow: THREE.Sprite;
  private readonly flareGlow: THREE.Sprite;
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
    this.torchHand = mesh(this.right, sculpted('torch-hand', (s) => { torchModel(s); grip(s, { at: [0, 0, 0.012], elbow: [0.12, -0.16, 0.42], r: 0.02 }); }));
    this.bareRight = mesh(this.right, sculpted('bare-right', (s) => grip(s, { at: [0, 0, 0], rot: [0, 0.5, 0], elbow: [0.14, -0.1, 0.4], r: 0.008 })));
    this.toolLeft = mesh(this.left, sculpted('tool-hand', (s) => grip(s, { at: [0, 0, 0], rot: [Math.PI / 2, 0, 0], elbow: [-0.1, -0.2, 0.3], r: 0.026, side: -1 })));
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
    const held: Held | undefined = claws || carry ? undefined : g === 'throw' ? (t < 0.42 ? 'flare' : undefined) : g === 'scan' ? 'scanner' : state.tool;
    this.torchHand.visible = this.mode === 'torch';
    this.bareRight.visible = this.mode === 'lantern';
    this.openRight.visible = carry;
    this.toolLeft.visible = !!held;
    this.openLeft.visible = !claws && !held;
    for (const c of this.claws) c.visible = claws;
    for (const [kind, mesh] of this.tools) mesh.visible = kind === held;
    this.flareGlow.visible = held === 'flare';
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
    if (g) this.pose(g, t, calm);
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
    this.material.dispose(); this.glow.material.dispose(); this.flareGlow.material.dispose();
  }
}
