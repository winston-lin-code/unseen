/** Set dressing for a ship: engines, boilers, boats, berths and the bridge. Same rules as placeDressing.ts. */
import * as THREE from 'three';
import type { MapDecor, ShipDecorKind } from '../../shared/maps/types';
import type { Kit } from './placeDressing';

const TAU = Math.PI * 2, HALF = Math.PI / 2;
const IRON = 0x3a4448, PALE = 0xd8d8cc, BRASS = 0xb8903c, RED = 0xb8402c, ENGINE = 0x587a68, DARK = 0x14181a;
type Draw = (k: Kit, d: MapDecor, seed: number, group: THREE.Group) => void;
/** Passed in, so that this file and placeDressing.ts do not import each other's values. */
export interface ShipTools { newKit: () => Kit; turning: (group: THREE.Group, axis: 'y' | 'z', radiansPerSecond: number) => THREE.Group; power: () => number }

/** Soft at the rim and gone at the far end, like light in damp air. */
const BEAM_VERTEX = /* glsl */ `varying float vNear; varying vec3 vN; varying vec3 vEye;
void main() { vNear = uv.y; vec4 mv = modelViewMatrix * vec4( position, 1.0 ); vN = normalMatrix * normal; vEye = -mv.xyz; gl_Position = projectionMatrix * mv; }`;
const BEAM_FRAGMENT = /* glsl */ `uniform float uPower; varying float vNear; varying vec3 vN; varying vec3 vEye;
void main() { float a = 0.22 * uPower * pow( abs( dot( normalize( vN ), normalize( vEye ) ) ), 2.0 ) * vNear * vNear; gl_FragColor = vec4( vec3( 0.8, 0.88, 1.0 ) * a, a ); }`;

/** A round dial with a needle, facing +z. */
function gauge(k: Kit, x: number, y: number, z: number, r: number, seed: number) {
  k.tube(r + 0.02, r + 0.02, 0.05, BRASS, x, y, z, 14, HALF); k.add(new THREE.CircleGeometry(r, 16), 0xe8e4d0, x, y, z + 0.03, 0, 0, 0, 0.35); k.box(0.012, r * 0.8, 0.008, RED, x, y, z + 0.036, 0, 0, seed * 5);
}
/** A valve wheel facing +z. */
function wheel(k: Kit, x: number, y: number, z: number, r: number, color: number) {
  k.add(new THREE.TorusGeometry(r, r * 0.13, 6, 18), color, x, y, z); for (let i = 0; i < 3; i++) k.box(r * 1.9, r * 0.12, r * 0.12, color, x, y, z, 0, 0, i * Math.PI / 3); k.tube(0.025, 0.025, 0.16, IRON, x, y, z - 0.08, 6, HALF);
}

/** The two arms a lifeboat hangs from. With the boat gone the ropes run down to the water. */
function hoist(k: Kit, loaded: boolean) {
  for (const z of [-1.9, 1.9]) {
    k.box(0.2, 3.6, 0.2, PALE, -1.45, 0.8, z); k.box(1.7, 0.18, 0.18, PALE, -0.7, 2.9, z, 0, 0, 0.42); k.tube(0.02, 0.02, loaded ? 1.4 : 4.2, 0x2a2620, 0, loaded ? 2.5 : 1.1, z, 5); k.tube(0.1, 0.1, 0.14, IRON, 0, 3.2, z, 10, HALF);
    if (!loaded) k.add(new THREE.TorusGeometry(0.09, 0.03, 6, 12, 5), IRON, 0, -1.05, z);
  }
}

export function shipKinds({ newKit, turning, power }: ShipTools): Record<ShipDecorKind, Draw> {
  return {
    porthole(k, _d, seed) {
      k.add(new THREE.TorusGeometry(0.36, 0.07, 5, 16), BRASS, 0, 1.85, 0.04); k.add(new THREE.CircleGeometry(0.34, 24), 0x16283c, 0, 1.85, 0.03, 0, 0, 0, 0.9);
      // A line of moonlit water, never quite level.
      k.box(0.6, 0.025, 0.006, 0x5a7a98, 0, 1.75 + seed * 0.06, 0.036, 0, 0, (seed - 0.5) * 0.18, 0.8); for (let i = 0; i < 6; i++) k.box(0.04, 0.04, 0.03, 0x6a5428, Math.cos(i / 6 * TAU) * 0.37, 1.85 + Math.sin(i / 6 * TAU) * 0.37, 0.11);
    },
    messTable(k, d, seed) {
      // Bolted down: the benches are part of the table.
      const [w, h, z] = d.size ?? [3.4, 0.78, 1.5];
      k.box(w + 0.06, 0.06, z * 0.62, 0xc89a5c, 0, h + 0.03, 0); k.box(w + 0.1, 0.05, z * 0.62 + 0.06, 0x8a9296, 0, h, 0);
      for (const s of [-1, 1]) { k.box(w, 0.09, 0.42, 0x9a3f2c, 0, 0.52, s * (z / 2 + 0.06)); k.box(w, 0.42, 0.07, 0x8a3626, 0, 0.98, s * (z / 2 + 0.28), s * 0.12); k.box(w, 0.46, 0.05, 0x6a7276, 0, 0.26, s * (z / 2 + 0.2)); }
      for (let i = 0; i < 4; i++) { const t = (seed * 9 + i * 0.37) % 1, x = (i / 3 - 0.5) * w * 0.8; if (t < 0.45) { k.tube(0.13, 0.09, 0.025, 0xe4e0d4, x, h + 0.075, (t - 0.2) * 0.7, 14); k.tube(0.04, 0.035, 0.1, 0xd8d4c8, x + 0.24, h + 0.11, (t - 0.2) * 0.5, 9); } else if (t < 0.6) k.tube(0.04, 0.035, 0.1, 0xd8d4c8, x, h + 0.1, 0.1, 9, HALF, t); }
    },
    vending(k) {
      k.box(0.98, 1.6, 0.04, RED, 0, 1.15, 0.47, 0, 0, 0, 0.35); k.box(0.62, 1.1, 0.03, 0xffe2b4, -0.12, 1.3, 0.5, 0, 0, 0, 0.6);
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if ((r * 5 + c * 3) % 7) k.tube(0.05, 0.05, 0.16, [0xc83a2c, 0x2f6a9a, 0xd8b23a][(r + c) % 3], -0.34 + c * 0.15, 0.92 + r * 0.26, 0.53, 8); k.box(0.7, 0.18, 0.03, DARK, -0.05, 0.5, 0.5);
    },
    radarDesk(k, d, seed) {
      // Sloping panels and one screen still sweeping.
      const [w, h, z] = d.size ?? [3, 1, 1], n = Math.max(2, Math.round(w / 1.1));
      k.box(w, 0.06, z + 0.08, 0x6a7678, 0, h + 0.03, 0); k.box(w, 0.5, 0.14, 0x4c585c, 0, h + 0.3, -z / 2 + 0.12, -0.3);
      for (let i = 0; i < n; i++) { const x = -w / 2 + (i + 0.5) * w / n; if (i % 2 === 0) { k.add(new THREE.CircleGeometry(0.19, 20), 0x0f3a2a, x, h + 0.33, -z / 2 + 0.215, -0.3, 0, 0, 1); k.add(new THREE.CircleGeometry(0.18, 8, seed * 5, 0.7), 0x3fe08a, x, h + 0.33, -z / 2 + 0.225, -0.3, 0, 0, 0.8); } else k.box(0.5, 0.32, 0.02, 0x2a5a8a, x, h + 0.33, -z / 2 + 0.215, -0.3, 0, 0, 0.7);
        for (let b = 0; b < 6; b++) k.box(0.05, 0.03, 0.05, [0xffb43a, 0x8fd8a0, 0xff4a32][(b + i) % 3], x - 0.3 + b * 0.12, h + 0.075, 0.12, 0, 0, 0, (b * 3 + i) % 4 ? 0.12 : 1); }
      k.box(0.44, 0.08, 0.44, 0x3a3430, 0, 0.5, z / 2 + 0.55); k.box(0.42, 0.5, 0.07, 0x3a3430, 0, 0.8, z / 2 + 0.76, 0.12); k.tube(0.04, 0.2, 0.48, IRON, 0, 0.24, z / 2 + 0.55, 8);
    },
    chart(k, _d, seed) {
      k.box(1.5, 0.012, 1, 0xd8d0b0, 0, 0.012, 0, 0, seed * 0.1); for (let i = 0; i < 5; i++) k.box(0.5 + seed * 0.3, 0.004, 0.012, i ? 0x5a7a9a : RED, -0.4 + i * 0.2, 0.022, -0.3 + i * 0.13, 0, 0.6 + i * 0.35);
      k.box(0.5, 0.02, 0.05, BRASS, 0.3, 0.03, 0.25, 0, 0.7); k.tube(0.05, 0.05, 0.12, 0xd8d4c8, -0.55, 0.07, 0.3, 9);
    },
    lockers(k, d, seed) {
      const [w, h, z] = d.size ?? [2, 2, 0.8], n = Math.max(2, Math.round(w / 0.5)), c = d.color ?? 0x7a8a82;
      for (let i = 0; i < n; i++) { const x = -w / 2 + (i + 0.5) * w / n, ajar = (seed * 13 + i * 0.43) % 1 > 0.84; if (ajar) { k.box(w / n - 0.05, h - 0.16, 0.02, DARK, x, h / 2, z / 2 + 0.012); k.box(0.03, h - 0.16, w / n - 0.05, c, x - w / n / 2 + 0.03, h / 2, z / 2 + w / n / 2); } else { k.box(w / n - 0.05, h - 0.16, 0.03, c, x, h / 2, z / 2 + 0.015); for (let v = 0; v < 3; v++) k.box(w / n * 0.5, 0.02, 0.012, DARK, x, h - 0.28 - v * 0.06, z / 2 + 0.036); k.box(0.03, 0.14, 0.03, PALE, x + w / n * 0.3, h * 0.52, z / 2 + 0.045); } }
      k.box(0.5, 0.26, z * 0.6, 0x8a7356, (seed - 0.5) * w * 0.5, h + 0.13, 0, 0, seed);
    },
    gasTank(k, _d, seed) {
      k.tube(0.62, 0.62, 2.6, 0x86a8a0, 0, 1.4, 0, 18); k.ball(0.62, 0x86a8a0, 0, 2.7, 0, 0, 1, 0.5, 1); for (const y of [0.5, 2.3]) k.tube(0.66, 0.66, 0.1, IRON, 0, y, 0, 18); k.box(1.2, 0.12, 1.2, IRON, 0, 0.06, 0); k.tube(0.07, 0.07, 1.5, 0x9a5a34, 0, 3.7, 0, 8); gauge(k, 0, 1.85, 0.62, 0.13, seed);
      k.frame.multiply(new THREE.Matrix4().makeRotationY(HALF)); gauge(k, 0, 1.85, 0.7, 0.13, seed); wheel(k, 0, 1.15, 0.78, 0.17, RED); k.box(0.7, 0.3, 0.01, 0xe8d060, 0, 0.82, 0.66);
    },
    fanBox(k, d, seed) {
      const [w, h, z] = d.size ?? [1.7, 1.9, 1.1];
      k.add(new THREE.CircleGeometry(0.62, 24), DARK, 0, h * 0.56, z / 2 + 0.012); k.add(new THREE.TorusGeometry(0.64, 0.05, 6, 26), PALE, 0, h * 0.56, z / 2 + 0.03); for (let i = 0; i < 5; i++) k.box(0.2, 0.56, 0.02, 0x7a8684, Math.sin(i / 5 * TAU + seed) * 0.3, h * 0.56 + Math.cos(i / 5 * TAU + seed) * 0.3, z / 2 + 0.03, 0, 0.4, -(i / 5 * TAU + seed));
      for (let i = -2; i < 3; i++) k.box(1.26, 0.02, 0.02, PALE, 0, h * 0.56 + i * 0.2, z / 2 + 0.07); k.box(w * 0.5, 4.5 - h, z * 0.6, 0x8a9492, 0, (4.5 + h) / 2, -0.05);
    },
    lifeboat(k) {
      // Hanging outside the rail, covered, one corner of the canvas untied.
      const L = 5.2;
      k.add(new THREE.SphereGeometry(1, 16, 8, 0, TAU, HALF, HALF).scale(1.05, 1.15, L / 2), 0xd8662a, 0, 1.3, 0); k.add(new THREE.SphereGeometry(1, 16, 6, 0, TAU, 0, HALF).scale(1.06, 0.6, L / 2 + 0.02), PALE, 0, 1.32, 0); k.box(0.1, 0.1, L * 0.8, 0x7a3a1a, 0, 0.18, 0);
      for (let i = 0; i < 7; i++) { const z = (i / 6 - 0.5) * L * 0.8, r = 1.07 * Math.sqrt(1 - (z / (L / 2)) ** 2); for (const s of [-1, 1]) k.box(0.03, 0.34, 0.03, 0x4a4438, s * r, 1.18, z); }
      k.box(0.03, 0.7, 0.8, PALE, -1.12, 1.0, L * 0.26, 0, 0, 0.25); hoist(k, true);
    },
    davits: (k) => hoist(k, false),
    raft(k) { for (const z of [-0.6, 0.6]) { k.tube(0.46, 0.46, 1.05, 0xe8e4d8, 0, 0.82, z, 16, HALF); for (const o of [-0.35, 0.35]) k.tube(0.475, 0.475, 0.06, 0x2f5a7a, 0, 0.82, z + o, 16, HALF); } k.box(1.15, 0.3, 2.44, IRON, 0, 0.2, 0); },
    cowl(k) { k.tube(0.4, 0.48, 1.9, PALE, 0, 0.95, 0, 14); k.tube(0.6, 0.62, 0.1, IRON, 0, 0.05, 0, 14); k.ball(0.56, PALE, 0, 2.1, 0); k.add(new THREE.CylinderGeometry(0.62, 0.44, 0.42, 18, 1, true), PALE, 0, 2.18, 0.42, HALF - 0.15); k.add(new THREE.CircleGeometry(0.56, 18), 0x5a1c14, 0, 2.2, 0.56, -0.15); },
    searchlight(k, _d, _s, group) {
      k.tube(0.3, 0.5, 0.5, IRON, 0, 1.7, 0, 14);
      const head = newKit(); head.add(new THREE.CylinderGeometry(0.62, 0.42, 0.95, 20), PALE, 0, 2.45, 0, HALF); head.add(new THREE.CircleGeometry(0.56, 22), 0xeaf2ff, 0, 2.45, 0.49, 0, 0, 0, 0.8); head.add(new THREE.TorusGeometry(0.6, 0.05, 6, 24), BRASS, 0, 2.45, 0.48);
      for (const s of [-1, 1]) head.box(0.09, 0.9, 0.16, IRON, s * 0.68, 2.25, 0); head.box(1.4, 0.1, 0.2, IRON, 0, 1.85, 0);
      const lamp = turning(head.build('searchlight'), 'y', 0.05);
      // The beam only exists while it is switched on, and climbs away over everybody's heads.
      const material = new THREE.ShaderMaterial({ uniforms: { uPower: { value: 0 } }, vertexShader: BEAM_VERTEX, fragmentShader: BEAM_FRAGMENT, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 5, 55, 28, 1, true).translate(0, -27.5, 0).rotateX(-HALF - 0.34), material);
      beam.position.set(0, 2.45, 0.5); beam.renderOrder = 6; beam.name = 'searchlight:beam'; beam.onBeforeRender = () => { material.uniforms.uPower.value = power(); material.uniformsNeedUpdate = true; };
      lamp.add(beam); group.add(lamp);
    },
    funnel(k) {
      k.tube(2.3, 2.7, 8.6, 0xd8d0b8, 0, 4.3, 0, 22); k.tube(2.36, 2.44, 1.6, 0x2f5a7a, 0, 5.6, 0, 22); k.tube(2.3, 2.38, 0.7, RED, 0, 7, 0, 22); k.tube(2.36, 2.32, 1, DARK, 0, 8.3, 0, 22); k.tube(0.14, 0.14, 1.5, BRASS, 0, 8.6, 1.9, 8);
    },
    deckLamp(k) { k.box(0.24, 0.24, 0.1, PALE, 0, 3.7, 0.05); k.tube(0.03, 0.03, 0.6, PALE, 0, 3.75, 0.35, 7, HALF); k.tube(0.08, 0.24, 0.2, PALE, 0, 3.68, 0.68, 12); k.ball(0.11, 0xffd29a, 0, 3.56, 0.68, 1.7); },
    lifeRing(k) { for (let i = 0; i < 8; i++) k.add(new THREE.TorusGeometry(0.34, 0.085, 7, 6, TAU / 8 + 0.02), i % 2 ? 0xe8e4d8 : 0xc84a24, 0, 1.7, 0.1, 0, 0, i / 8 * TAU); k.box(0.1, 0.14, 0.1, IRON, 0, 2.02, 0.05); },
    helm(k) {
      // The wheel stands behind the console; the levers are where somebody left them.
      k.box(4.7, 0.06, 1.1, 0x6a7678, 0, 1.13, 0); k.box(4.6, 0.42, 0.16, 0x4c585c, 0, 1.36, 0.36, -0.4);
      for (let i = 0; i < 7; i++) { const x = -1.95 + i * 0.65; if (i === 3) continue; if (i % 3 === 0) { k.add(new THREE.CircleGeometry(0.17, 18), 0x0f3a2a, x, 1.4, 0.25, -0.4 + Math.PI, 0, 0, 1.2); k.add(new THREE.CircleGeometry(0.16, 6, i, 0.8), 0x3fe08a, x, 1.405, 0.24, -0.4 + Math.PI, 0, 0, 0.9); } else k.box(0.46, 0.26, 0.02, 0x3a7ab0, x, 1.4, 0.25, -0.4, 0, 0, 0.75); for (let b = 0; b < 4; b++) k.box(0.05, 0.03, 0.05, [0xffb43a, 0xff4a32, 0x8fd8a0][(b + i) % 3], x - 0.18 + b * 0.12, 1.17, -0.2, 0, 0, 0, (b + i) % 3 ? 0.15 : 1.1); }
      k.add(new THREE.TorusGeometry(0.46, 0.04, 8, 26), 0x7a4a28, 0, 1.35, -0.72); for (let i = 0; i < 4; i++) k.box(1.22, 0.05, 0.05, 0x7a4a28, 0, 1.35, -0.72, 0, 0, i * Math.PI / 4); k.tube(0.08, 0.08, 0.3, BRASS, 0, 1.35, -0.66, 10, HALF);
      for (const x of [-1.3, 1.3]) { k.tube(0.16, 0.2, 1.1, BRASS, x, 0.55, -0.75, 12); k.add(new THREE.CylinderGeometry(0.24, 0.24, 0.16, 18), BRASS, x, 1.24, -0.75, HALF); k.box(0.04, 0.5, 0.04, RED, x + 0.08, 1.46, -0.75, 0, 0, -0.5); }
    },
    windlass(k) {
      // Two chain wheels on one shaft, and the anchor chain gone tight over the deck.
      k.box(2.5, 0.12, 4.7, IRON, 0, 0.06, 0); for (const z of [-1.3, 1.3]) { k.tube(1.02, 1.02, 0.5, 0x9a8a3c, 0, 1.15, z, 20, HALF); k.tube(1.18, 1.18, 0.1, 0x6a5e2c, 0, 1.15, z - 0.3, 20, HALF); k.tube(1.18, 1.18, 0.1, 0x6a5e2c, 0, 1.15, z + 0.3, 20, HALF); }
      k.tube(0.16, 0.16, 5.1, 0x9aa2a6, 0, 1.15, 0, 12, HALF); k.box(1.5, 1.5, 0.9, 0x5c6c66, 0, 0.8, 0); for (const z of [-2.5, 2.5]) k.tube(0.5, 0.36, 0.34, 0x9a8a3c, 0, 1.15, z, 16, HALF);
      for (let i = 0; i < 9; i++) for (const z of [-1.3, 1.3]) k.add(new THREE.TorusGeometry(0.15, 0.045, 6, 10).scale(1.45, 1, 1), 0x4a3c34, 1.2 + i * 0.26, Math.max(0.1, 1.1 - i * 0.16), z, i % 2 ? HALF : 0, 0, -0.45);
    },
    radioSet(k, _d, seed) {
      for (const [x, w, h] of [[-1.3, 1, 0.7], [-0.15, 1.1, 0.9], [1, 0.9, 0.6]] as const) { k.box(w, h, 0.5, 0x4c585c, x, h / 2, -0.15); k.box(w * 0.5, 0.14, 0.02, 0xffb45a, x - w * 0.1, h - 0.16, 0.11, 0, 0, 0, 0.9); for (let i = 0; i < 4; i++) k.tube(0.05, 0.05, 0.05, i % 2 ? BRASS : DARK, x - w * 0.35 + i * w * 0.23, h * 0.35, 0.12, 10, HALF); gauge(k, x + w * 0.32, h - 0.17, 0.1, 0.08, seed); }
      k.box(0.12, 0.1, 0.24, DARK, 0.3, 0.05, 0.3, 0, 0.5); k.box(0.3, 0.012, 0.4, 0xe6e0d0, -0.7, 0.01, 0.3, 0, 0.2); k.tube(0.012, 0.012, 1.6, 0x9aa2a6, 1.3, 1.4, -0.3, 5);
    },
    rack(k, d, seed) {
      const [w, h, z] = d.size ?? [1.6, 2.1, 0.9], n = Math.max(2, Math.round(h / 0.42)), m = Math.max(4, Math.round(w / 0.2));
      for (let r = 0; r < n; r++) { const y = (r + 0.5) * h / n; k.box(w - 0.1, h / n - 0.06, 0.03, r % 2 ? 0x5c686a : 0x4a5658, 0, y, z / 2 + 0.015); for (let i = 0; i < m; i++) { const t = (seed * 31 + i * 0.37 + r * 0.61) % 1; k.box(0.045, 0.045, 0.02, t > 0.7 ? 0xff5a32 : 0x8fd8a0, -w / 2 + (i + 0.5) * w / m, y, z / 2 + 0.035, 0, 0, 0, t > 0.55 ? 1 : 0.1); } }
    },
    shipModel(k) {
      // The ship herself in a glass-less case: hull, decks, one funnel.
      k.box(3.1, 0.06, 1.3, 0x3a2618, 0, 0.03, 0); k.box(1.9, 0.22, 0.42, 0x2a3a52, -0.1, 0.2, 0); k.add(new THREE.CylinderGeometry(0.21, 0.21, 0.22, 3).scale(1.6, 1, 1), 0x2a3a52, 1.0, 0.2, 0, 0, HALF); k.box(1.7, 0.12, 0.36, 0xe8e4d8, -0.15, 0.37, 0); k.box(1.2, 0.1, 0.3, 0xe8e4d8, -0.05, 0.48, 0); k.tube(0.08, 0.1, 0.26, RED, -0.3, 0.65, 0, 10); k.box(0.2, 0.1, 0.36, 0xe8e4d8, 0.5, 0.58, 0);
      for (let i = 0; i < 12; i++) k.box(0.03, 0.03, 0.37, i % 5 ? 0xffc87a : DARK, -0.85 + i * 0.13, 0.38, 0, 0, 0, 0, i % 5 ? 0.9 : 0.1);
    },
    container(k, d) {
      const [w, h, z] = d.size ?? [4.9, 2.7, 2.4], c = d.color ?? 0x9a4a2c, n = Math.round(w / 0.3);
      for (const s of [-1, 1]) { for (let i = 0; i < n; i++) k.box(w / n * 0.5, h - 0.36, 0.05, c, -w / 2 + (i + 0.5) * w / n, h / 2, s * (z / 2 + 0.025)); for (const y of [0.09, h - 0.09]) k.box(w + 0.06, 0.18, 0.09, c, 0, y, s * (z / 2 + 0.03)); for (const e of [-1, 1]) k.box(0.14, h, 0.14, c, e * (w / 2), h / 2, s * (z / 2)); }
      for (const s of [-1, 1]) { k.box(0.05, h - 0.3, z / 2 - 0.08, c, w / 2 + 0.03, h / 2, s * z / 4); for (const o of [0.25, 0.75]) k.tube(0.025, 0.025, h - 0.2, PALE, w / 2 + 0.09, h / 2, s * z / 2 * o, 6); } k.box(0.012, 0.3, 0.7, PALE, w / 2 + 0.062, h * 0.74, -z / 4);
    },
    switchgear(k, d, seed) {
      const [w, h, z] = d.size ?? [3.6, 2.2, 0.9], n = Math.round(w / 0.9);
      for (const s of [-1, 1]) for (let i = 0; i < n; i++) { const x = -w / 2 + (i + 0.5) * w / n, t = (seed * 17 + i * 0.47 + s * 0.21 + 1) % 1; k.box(w / n - 0.06, h - 0.2, 0.03, 0x86948c, x, h / 2, s * (z / 2 + 0.015)); k.box(0.3, 0.2, 0.04, 0xf0c040, x, h * 0.72, s * (z / 2 + 0.04)); k.box(0.1, 0.34, 0.09, t > 0.5 ? RED : DARK, x, h * 0.45, s * (z / 2 + 0.07), s * (t > 0.5 ? 0.5 : -0.5)); for (let b = 0; b < 3; b++) k.box(0.05, 0.05, 0.03, [0xff4a32, 0xffb43a, 0x8fd8a0][b], x - 0.14 + b * 0.14, h - 0.24, s * (z / 2 + 0.04), (t * 10 + b) % 3 < 1 ? 1.5 : 0.12); }
      for (let i = 0; i < n; i++) k.tube(0.05, 0.05, 4.5 - h, 0x2a2e30, -w / 2 + (i + 0.5) * w / n, (4.5 + h) / 2, 0, 7);
    },
    screens(k, _d, seed) {
      // Nine monitors; one of them is showing somewhere that is not on this ship.
      k.box(4.6, 2.5, 0.08, 0x2a3034, 0, 2.1, 0.04);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) { const x = -1.65 + c * 1.1, y = 1.35 + r * 0.76, on = (r * 4 + c * 7) % 5 !== 2; k.box(1, 0.68, 0.14, 0x3c4448, x, y, 0.14); k.box(0.86, 0.54, 0.012, on ? 0x8ab4bc : 0x0c1012, x, y, 0.215, 0, 0, 0, on ? 0.4 : 0.1); if (on) { k.box(0.86, 0.16, 0.006, 0x34484e, x, y - 0.18, 0.224); k.box(0.1 + seed * 0.1, 0.3, 0.006, 0x26343a, x - 0.24, y + 0.02, 0.224); k.box(0.3, 0.02, 0.006, 0xd8f0f0, x + 0.2, y + 0.2, 0.226, 0, 0, 0, 0.6); } }
    },
    curtain(k) { for (const x of [-1, 1]) { k.tube(0.025, 0.025, 2, 0x9aa4a4, x, 1, 0, 7); k.box(0.05, 0.05, 0.5, 0x9aa4a4, x, 0.04, 0); } k.tube(0.02, 0.02, 2, 0x9aa4a4, 0, 1.95, 0, 6, 0, HALF); for (let i = 0; i < 14; i++) k.box(0.15, 1.6, 0.03, i % 2 ? 0x9ab4a8 : 0x86a298, -0.92 + i * 0.141, 1.12, (i % 2) * 0.05 - 0.025, 0, i % 2 ? 0.3 : -0.3); },
    ropeDrum(k) { for (const z of [-0.85, 0.85]) k.tube(0.6, 0.6, 0.08, 0x9a8a3c, 0, 0.62, z, 18, HALF); for (let i = 0; i < 9; i++) k.tube(0.42, 0.42, 0.15, i % 2 ? 0xa8946a : 0x8a7850, 0, 0.62, -0.7 + i * 0.175, 14, HALF); for (const z of [-0.98, 0.98]) k.box(0.9, 0.62, 0.08, IRON, 0, 0.31, z); },
    drums(k, _d, seed) { for (let i = 0; i < 6; i++) { const x = i % 2 ? 0.29 : -0.29, z = -0.62 + (i >> 1) * 0.62, c = [0x8a3a2a, 0x2f5a7a, 0x8a7a34][(i * 5 + Math.floor(seed * 9)) % 3]; k.tube(0.28, 0.28, 0.9, c, x, 0.46, z, 14); for (const y of [0.32, 0.62, 0.92]) k.tube(0.295, 0.295, 0.04, c, x, y, z, 14); } },
    berth(k, _d, seed) {
      // Two bunks on a steel frame, one above the other.
      k.box(0.9, 0.36, 1.9, 0x5c6c66, 0, 0.3, 0); for (const y of [0.62, 1.66]) { k.box(1.02, 0.14, 2.1, 0xd8d4c4, 0, y + 0.1, 0); k.box(1.05, 0.12, 1.3, [0x8a9a8c, 0x5a7080][Math.floor(seed * 2)], 0.03 * seed, y + 0.17, 0.35, 0, seed * 0.12); k.box(0.7, 0.12, 0.34, 0xece8dc, 0, y + 0.21, -0.82, 0.12); k.box(1.12, 0.07, 2.22, 0x9aa4a4, 0, y, 0); }
      for (const x of [-0.53, 0.53]) for (const z of [-1.08, 1.08]) k.tube(0.035, 0.035, 2.1, 0x9aa4a4, x, 1.05, z, 7); for (const z of [-0.35, 0.1]) k.tube(0.02, 0.02, 1.1, 0x9aa4a4, 0.58, 1.1, z, 6); for (const y of [0.9, 1.2, 1.5]) k.tube(0.02, 0.02, 0.45, 0x9aa4a4, 0.58, y, -0.12, 6, HALF);
    },
    marineEngine(k, d, seed) {
      // A row of cylinder heads taller than a person, with a rail of pipes down each side.
      const [w, h, z] = d.size ?? [3, 2.7, 10], n = Math.round(z / 1.45);
      k.box(w + 0.3, 0.3, z + 0.3, IRON, 0, 0.15, 0); k.box(w * 0.62, 0.34, z - 0.3, 0x46604f, 0, h + 0.16, 0);
      for (let i = 0; i < n; i++) { const v = -z / 2 + (i + 0.5) * z / n; k.tube(0.42, 0.46, 0.55, 0x6c8f7c, 0, h + 0.5, v, 16); k.tube(0.16, 0.16, 0.3, BRASS, 0, h + 0.88, v, 10); for (let b = 0; b < 4; b++) k.box(0.08, 0.08, 0.08, PALE, Math.sin(b / 4 * TAU + 0.78) * 0.34, h + 0.8, Math.cos(b / 4 * TAU + 0.78) * 0.34 + v);
        for (const s of [-1, 1]) { k.box(0.06, 1.0, z / n * 0.72, ENGINE, s * (w / 2 + 0.03), 1.0, v); k.box(0.09, 0.07, z / n * 0.3, PALE, s * (w / 2 + 0.07), 1.3, v); k.tube(0.07, 0.07, 0.9, 0xa8623a, s * (w / 2 + 0.1), h - 0.42, v, 8); k.tube(0.05, 0.05, w * 0.36, 0xa8623a, s * w * 0.32, h + 0.36, v, 8, 0, HALF); } }
      for (const s of [-1, 1]) { k.tube(0.13, 0.13, z - 0.2, 0xa8623a, s * (w / 2 + 0.12), h - 0.9, 0, 10, HALF); k.tube(0.08, 0.08, z - 0.2, PALE, s * (w / 2 + 0.16), h - 0.1, 0, 8, HALF); }
      k.tube(1.05, 1.05, 0.3, 0x6a7276, 0, 1.25, z / 2 + 0.17, 26, HALF); for (let i = 0; i < 3; i++) gauge(k, -0.8 + i * 0.8, h - 0.35, z / 2 + 0.03, 0.17, seed + i * 0.3); k.box(0.7, 4.5 - h, 0.7, 0x5a605c, 0, (4.5 + h) / 2, -z / 2 + 0.7);
    },
    generator(k, d, seed) {
      const [w, h, z] = d.size ?? [4.7, 2, 2.1];
      k.box(w + 0.2, 0.24, z + 0.2, IRON, 0, 0.12, 0); k.tube(0.86, 0.86, 1.5, 0x8a9a90, w / 2 - 0.85, h * 0.55, 0, 20, 0, HALF); for (let i = 0; i < 4; i++) { const x = -w / 2 + 0.5 + i * 0.66; k.box(0.5, 0.36, 0.8, 0x6c8f7c, x, h + 0.18, 0); k.tube(0.09, 0.09, 0.34, 0xa8623a, x, h + 0.2, 0.55, 8); for (const s of [-1, 1]) k.box(0.52, 0.7, 0.05, ENGINE, x, h * 0.5, s * (z / 2 + 0.025)); }
      k.tube(0.13, 0.13, 2.7, 0xa8623a, -w / 2 + 1.5, h + 0.42, 0.55, 10, 0, HALF); k.tube(0.13, 0.13, 4.5 - h - 0.4, 0xa8623a, -w / 2 + 0.25, (4.5 + h + 0.4) / 2, 0.55, 10); for (const s of [-1, 1]) { k.box(1.3, 0.8, 0.05, 0x4a5658, w / 2 - 0.9, h * 0.6, s * (z / 2 + 0.03)); k.box(0.9, 0.09, 0.03, 0xf0c040, w / 2 - 0.9, h * 0.6 + 0.24, s * (z / 2 + 0.06)); }
      gauge(k, w / 2 - 1.2, h * 0.55, z / 2 + 0.07, 0.13, seed); gauge(k, w / 2 - 0.8, h * 0.55, z / 2 + 0.07, 0.13, seed + 0.4);
    },
    boiler(k, _d, seed) {
      // A drum with a fire door; the fire is out except for what is behind the glass.
      k.box(2.9, 0.2, 2.9, IRON, 0, 0.1, 0); k.tube(1.42, 1.42, 3.3, 0x8a5a48, 0, 1.85, 0, 26); k.ball(1.42, 0x8a5a48, 0, 3.5, 0, 0, 1, 0.3, 1); for (const y of [0.4, 1.95, 3.3]) k.tube(1.46, 1.46, 0.12, 0x4a342a, 0, y, 0, 26); k.box(1.7, 1.9, 0.5, 0x6a463a, 0, 1.15, 1.2);
      k.tube(0.62, 0.62, 0.16, 0x3a2a24, 0, 1.25, 1.5, 22, HALF); k.add(new THREE.TorusGeometry(0.62, 0.06, 6, 24), 0x7a5a48, 0, 1.25, 1.57); k.add(new THREE.CircleGeometry(0.2, 16), 0xff7a2a, 0, 1.25, 1.6, 0, 0, 0, 1.8); for (let i = 0; i < 6; i++) k.box(0.05, 0.3, 0.03, 0xff6a22, -0.5 + i * 0.2, 0.42, 1.48, 0, 0, 0, 1.3); k.box(1.4, 0.05, 0.1, IRON, 0, 0.6, 1.52);
      for (let i = 0; i < 2; i++) gauge(k, -0.4 + i * 0.8, 2.42, 1.42, 0.19, seed + i * 0.35); wheel(k, 0.98, 1.9, 1.35, 0.2, RED); k.tube(0.4, 0.4, 1, 0x5a4a40, 0, 4.1, 0, 14); k.tube(0.1, 0.1, 4.4, 0xb0704a, -1.2, 2.2, 1.1, 9);
    },
    valves(k, d, seed) {
      const [w, h, z] = d.size ?? [1, 1.4, 1.8];
      for (const s of [-1, 1]) { k.tube(0.11, 0.11, 4.4 - h, 0xb0704a, 0, (4.4 + h) / 2, s * z * 0.28, 9); wheel(k, 0, h * 0.62, s * (z / 2 + 0.14), 0.22, RED); }
      k.tube(0.3, 0.36, 0.3, 0xb0704a, 0, h + 0.15, 0, 14); gauge(k, w * 0.28, h * 0.85, z / 2 + 0.03, 0.12, seed); k.frame.multiply(new THREE.Matrix4().makeRotationY(HALF)); for (const s of [-1, 1]) { k.box(z * 0.8, h * 0.5, 0.05, 0xa86a34, 0, h * 0.42, s * (w / 2 + 0.025)); wheel(k, 0, h * 0.75, s * (w / 2 + 0.14), 0.18, 0xf0c040); }
    },
    hatch(k) {
      // A watertight door swung back flat against the bulkhead.
      k.add(new THREE.BoxGeometry(1.3, 2.5, 0.1), 0x8a9a92, 0, 1.4, 0.1); k.box(1.1, 2.3, 0.03, 0x6c7c74, 0, 1.4, 0.16); wheel(k, 0, 1.45, 0.3, 0.27, RED); for (const y of [0.45, 1.4, 2.35]) for (const s of [-1, 1]) k.box(0.22, 0.09, 0.07, PALE, s * 0.6, y, 0.18);
    },
    cageLamp(k, d) { const c = d.color ?? 0xffc27a; k.box(0.34, 0.2, 0.05, IRON, 0, 0, 0.025); k.add(new THREE.CapsuleGeometry(0.075, 0.14, 4, 8), c, 0, 0, 0.12, 0, 0, HALF, 1.5); for (const x of [-0.09, 0, 0.09]) k.box(0.014, 0.19, 0.2, IRON, x, 0, 0.13); },
  };
}
