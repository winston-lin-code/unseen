import { dressPassages } from './passages';
import { dressSterling } from './sterling';
import { dressLandmarks } from './landmarks';
/**
 * Set dressing for real places: draws `map.decor` and `map.signs`. Render-only; collision is always the
 * map's own boxes. Everything static merges into two meshes (lit and glowing), signs into two atlases,
 * so a whole fairground costs a handful of draw calls. The carousel and the big wheel turn on their own.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { DecorKind, GrayboxMap, MapBox, MapDecor, ShipDecorKind } from '../../shared/maps/types';
import { groundAt } from '../../shared/maps/mapRules';
import { FACING, mountSign, mountingSurfaces, wallProp, type SignMount } from './mounts';
import { ceilingAt, ceilingPlanes, hash01 } from './mapMood';
import { shipKinds } from './shipDressing';
import { decorHere, isHollowLane } from './hollowLane';

const TAU = Math.PI * 2;
const BULBS = [0xff5a4a, 0xffc24a, 0x5aff8a, 0x5ab4ff, 0xff6ad8];
const scratch = new THREE.Color();

/** Collects coloured primitives and bakes them into one lit and one glowing geometry. */
export class Kit {
  private readonly lit: THREE.BufferGeometry[] = [];
  private readonly glow: THREE.BufferGeometry[] = [];
  readonly frame = new THREE.Matrix4();

  add(geometry: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, glow = 0) {
    geometry.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z)).applyMatrix4(this.frame);
    geometry.deleteAttribute('uv');
    const count = geometry.getAttribute('position').count;
    if (!geometry.index) geometry.setIndex(Array.from({ length: count }, (_, i) => i));
    // Sculpted details come with their own baked shading.
    if (!geometry.hasAttribute('color')) {
      scratch.setHex(color);
      if (glow) scratch.multiplyScalar(glow);
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) colors.set([scratch.r, scratch.g, scratch.b], i * 3);
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    (glow ? this.glow : this.lit).push(geometry);
  }
  box(w: number, h: number, d: number, color: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, glow = 0) { this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz, glow); }
  tube(top: number, bottom: number, h: number, color: number, x: number, y: number, z: number, sides = 10, rx = 0, rz = 0, glow = 0) { this.add(new THREE.CylinderGeometry(top, bottom, h, sides), color, x, y, z, rx, 0, rz, glow); }
  ball(r: number, color: number, x: number, y: number, z: number, glow = 0, sx = 1, sy = 1, sz = 1) { this.add(new THREE.SphereGeometry(r, 10, 8).scale(sx, sy, sz), color, x, y, z, 0, 0, 0, glow); }

  build(name: string): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const [list, glowing] of [[this.lit, false], [this.glow, true]] as const) {
      if (!list.length) continue;
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, glowing ? new THREE.MeshBasicMaterial({ vertexColors: true }) : new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.75, metalness: 0.05 }));
      mesh.name = `${name}:${glowing ? 'glow' : 'lit'}`;
      mesh.castShadow = mesh.receiveShadow = !glowing;
      group.add(mesh);
    }
    return group;
  }
}

/** A shop dummy: featureless, jointed, a little taller than you. */
function figure(k: Kit, seed: number, skin: number, cloth: number) {
  const lean = (seed - 0.5) * 0.1, arm = 0.15 + seed * 0.9;
  k.tube(0.3, 0.3, 0.04, 0x55585a, 0, 0.02, 0, 14);
  for (const s of [-1, 1]) { k.tube(0.075, 0.055, 0.86, skin, s * 0.1, 0.46, 0, 8); }
  k.tube(0.2, 0.15, 0.34, cloth, 0, 1.02, 0, 10); k.tube(0.21, 0.17, 0.42, cloth, 0, 1.34, 0, 10, lean);
  k.tube(0.05, 0.06, 0.14, skin, 0, 1.6, 0, 8); k.ball(0.115, skin, lean, 1.76, 0.01, 0, 0.85, 1.2, 1);
  for (const s of [-1, 1]) { k.tube(0.045, 0.045, 0.34, cloth, s * (0.25 + arm * 0.05), 1.36, 0, 7, 0, s * 0.22); k.tube(0.04, 0.03, 0.36, skin, s * 0.31, 1.06 + (s > 0 ? arm * 0.12 : 0), s > 0 ? arm * 0.17 : 0.02, 7, s > 0 ? -arm : 0); }
}

function horse(k: Kit, x: number, y: number, z: number, turn: number, color: number) {
  const c = Math.cos(turn), s = Math.sin(turn);
  const at = (f: number, h: number, side = 0): [number, number, number] => [x + f * s + side * c, y + h, z + f * c - side * s];
  const part = (w: number, h: number, d: number, tint: number, f: number, up: number, side = 0, tilt = 0) => { const p = at(f, up, side); k.add(new THREE.BoxGeometry(w, h, d).rotateX(tilt), tint, p[0], p[1], p[2], 0, turn); };
  part(0.26, 0.32, 0.82, color, 0, 0); part(0.17, 0.52, 0.2, color, 0.43, 0.28, 0, 0.4); part(0.15, 0.17, 0.36, color, 0.62, 0.48, 0, 0.35);
  part(0.05, 0.42, 0.16, 0x3a2018, 0.32, 0.36, 0, 0.4); part(0.3, 0.08, 0.34, 0xb8262e, -0.02, 0.19); part(0.07, 0.4, 0.07, 0x3a2018, -0.46, -0.04, 0, 0.35);
  for (const [f, side, tilt] of [[0.32, 0.09, -0.8], [0.32, -0.09, -0.4], [-0.32, 0.09, 0.7], [-0.32, -0.09, 0.3]]) part(0.075, 0.46, 0.085, color, f - Math.sin(tilt) * 0.14, -0.32, side, tilt);
  k.tube(0.022, 0.022, 2.5, 0xd8b24a, x, y + 0.35, z, 6);
}

/** 0 = rides idle round, 1 = the place's machine is running and they turn in earnest. */
export const rides = { power: 0 };
/** Spins `group` slowly about an axis while it is on screen. */
function turning(group: THREE.Group, axis: 'y' | 'z', radiansPerSecond: number) {
  let last = performance.now();
  for (const child of group.children) child.onBeforeRender = () => {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    group.rotation[axis] = (group.rotation[axis] + dt * radiansPerSecond * (1 + rides.power * 7 + (group.userData.hauntedSpin ?? 0))) % TAU;
  };
  return group;
}

/** An old black-and-white picture: grain, dust, a gate that slips. Brightness moves gently, never strobes. */
const MOVIE = /* glsl */ `
uniform float uTime; uniform float uPower; varying vec2 vUv;
float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
float box(vec2 p, vec2 c, vec2 s){ vec2 d=abs(p-c)-s; return 1.0-smoothstep(-0.006,0.006,max(d.x,d.y)); }
void main(){
  float f=floor(uTime*16.0), slow=floor(uTime/9.0); vec2 p=vec2((vUv.x-0.5)*3.33,vUv.y);
  p.y+=(h(vec2(f,2.0))-0.5)*0.006; p.x+=(h(vec2(f,5.0))-0.5)*0.004;
  float light=0.16+0.75*smoothstep(0.62,0.1,length((p-vec2(0.0,0.24))*vec2(0.8,1.6)))+0.22*smoothstep(0.34+0.3*(1.0-p.y),0.0,abs(p.x))*p.y;
  light-=0.12*step(p.y,0.24)*step(0.5,fract(p.x*3.0/(0.7-p.y)));
  float chair=max(max(box(p,vec2(0.0,0.45),vec2(0.085,0.12)),box(p,vec2(0.0,0.31),vec2(0.1,0.018))),max(box(p,vec2(-0.085,0.22),vec2(0.012,0.09)),box(p,vec2(0.085,0.22),vec2(0.012,0.09))));
  float beat=fract(uTime/9.0)*9.0, there=step(0.55,h(vec2(slow,3.0)))*step(6.0,beat)*step(beat,6.35);
  float who=max(1.0-smoothstep(0.05,0.06,length((p-vec2(0.0,0.69))*vec2(1.15,0.85))),box(p,vec2(0.0,0.47),vec2(0.12,0.16)));
  light*=1.0-0.93*max(chair,who*there);
  float line=step(0.9965,h(vec2(floor(vUv.x*260.0),floor(uTime*3.0)))), speck=step(0.9988,h(vec2(floor(vUv.x*150.0)+f,floor(vUv.y*45.0))));
  light=light*(0.93+0.07*sin(uTime*7.0))+(h(vUv*vec2(420.0,130.0)+f)-0.5)*0.09+0.16*line-0.5*speck;
  light*=smoothstep(0.0,0.03,vUv.x)*smoothstep(1.0,0.97,vUv.x)*smoothstep(0.0,0.06,vUv.y)*smoothstep(1.0,0.94,vUv.y);
  gl_FragColor=vec4(vec3(0.78,0.86,1.0)*max(light,0.0)*(0.42+0.75*uPower),1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

type Draw = (k: Kit, d: MapDecor, seed: number, group: THREE.Group) => void;

const DRAW: Record<DecorKind | ShipDecorKind, Draw> = {
  ...shipKinds({ newKit: () => new Kit(), turning, power: () => rides.power }),
  // A display window in a shopfront: a lit back panel with shapes standing in front of it.
  shopWindow(k, d, seed) {
    const [w, h] = d.size ?? [3, 2.1, 0], c = d.color ?? 0xffd9a0, y = 0.55 + h / 2;
    k.box(w, h, 0.02, c, 0, y, 0.02, 0, 0, 0, 0.3); k.box(w, h * 0.3, 0.02, c, 0, 0.55 + h * 0.86, 0.025, 0, 0, 0, 0.55);
    for (const s of [-1, 1]) k.box(0.1, h + 0.2, 0.16, 0x2a2c30, s * (w / 2 + 0.05), y, 0.08);
    k.box(w + 0.3, 0.1, 0.18, 0x2a2c30, 0, 0.5, 0.09); k.box(w + 0.3, 0.12, 0.18, 0x2a2c30, 0, 0.6 + h, 0.09); k.box(0.05, h, 0.12, 0x2a2c30, 0, y, 0.08); k.box(w + 0.1, 0.5, 0.1, 0x54463e, 0, 0.25, 0.05);
    const n = Math.max(2, Math.round(w / 0.8));
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + (i + 0.5) * w / n, pick = (seed * 11 + i * 0.61) % 1, dark = 0x0b0910;
      if (d.scale === undefined && pick > 0.45) { k.box(0.26, 0.55, 0.03, dark, x, 1.3, 0.045); k.ball(0.09, dark, x, 1.72, 0.05, 0, 1, 1.25, 0.3); k.box(0.08, 0.5, 0.03, dark, x - 0.08, 0.8, 0.045); k.box(0.08, 0.5, 0.03, dark, x + 0.08, 0.8, 0.045); }
      else { const t = 0.3 + pick * 0.6; k.box(0.42, t, 0.03, dark, x, 0.56 + t / 2, 0.045); k.box(0.24, 0.2, 0.03, dark, x + 0.06, 0.66 + t, 0.045); }
    }
  },
  stripes(k, d) {
    const [w, h] = d.size ?? [6, 4, 0], n = Math.max(2, Math.round(w / 0.75)), step = w / n;
    for (let i = 0; i < n; i++) k.box(step, h, 0.03, i % 2 ? 0xd8c8a0 : d.color ?? 0xa83430, -w / 2 + (i + 0.5) * step, h / 2, 0.02);
    for (let i = 0; i < n; i++) k.add(new THREE.CircleGeometry(step / 2, 10, Math.PI, Math.PI), i % 2 ? 0xa88a4a : 0xd8b85a, -w / 2 + (i + 0.5) * step, h - 0.02, 0.05);
  },
  poster(k, d, seed) {
    const c = d.color ?? [0x9a3a34, 0x2f5a7a, 0x7a6a2a, 0x4a3a72][Math.floor(seed * 4)];
    k.box(0.96, 1.4, 0.04, 0x1c1c1e, 0, 1.75, 0.02); k.box(0.86, 1.3, 0.02, c, 0, 1.75, 0.045); k.add(new THREE.CircleGeometry(0.26 + seed * 0.08, 20), 0xe8dcb8, 0, 1.95, 0.058);
    k.box(0.1, 0.42, 0.01, 0x120c10, 0, 1.82, 0.066); k.ball(0.07, 0x120c10, 0, 2.08, 0.064, 0, 1, 1.3, 0.1); k.box(0.66, 0.09, 0.01, 0xe8dcb8, 0, 1.38, 0.06); k.box(0.44, 0.05, 0.01, 0xe8dcb8, 0, 1.24, 0.06);
  },
  garments(k, d, seed) {
    const [w, h, z] = d.size ?? [2.2, 1.5, 1.1], n = Math.round(w / 0.13);
    k.tube(0.025, 0.025, w + 0.2, 0x9a9ea2, 0, h + 0.12, 0, 7, 0, Math.PI / 2);
    for (let i = 0; i < n; i++) { const t = (seed * 13 + i * 0.37) % 1, long = h * (0.6 + t * 0.3); k.box(0.07, long, z + 0.12 + t * 0.12, [0x7a2a34, 0x2f4a5e, 0x8a7a52, 0x4a3a56, 0xa89a88, 0x31483a][Math.floor(t * 6)], -w / 2 + (i + 0.5) * w / n, h + 0.06 - long / 2, 0, 0, (t - 0.5) * 0.14); }
  },
  stock(k, d, seed) {
    // Goods on both long faces and along the top of a plain block.
    const [w, h, z] = d.size ?? [1, 1, 1], alongX = w >= z, long = alongX ? w : z, half = (alongX ? z : w) / 2, n = Math.max(3, Math.round(long / 0.27)), shelves = Math.max(1, Math.floor(h / 0.55));
    const put = (u: number, y: number, v: number, a: number, b: number, c: number, tint: number) => alongX ? k.box(a, b, c, tint, u, y, v) : k.box(c, b, a, tint, v, y, u);
    const tints = d.color === undefined ? [0xc04a3a, 0x3a6aa0, 0xd0a840, 0x4a8a5a, 0xc8c0b0, 0x8a4a90] : [d.color, 0xc8c0b0, 0x5a5048];
    for (let shelf = 0; shelf < shelves; shelf++) for (const side of [-1, 1]) {
      const y = h - 0.5 - shelf * 0.55;
      put(0, y - 0.03, side * (half + 0.1), long, 0.04, 0.22, 0x4a4442);
      for (let i = 0; i < n; i++) { const t = (seed * 17 + i * 0.41 + shelf * 0.23 + side * 0.13 + 1) % 1; if (t < 0.18) continue; const b = 0.16 + t * 0.26; put(-long / 2 + (i + 0.5) * long / n, y + b / 2, side * (half + 0.1), 0.2, b, 0.17, tints[Math.floor(t * 97) % tints.length]); }
    }
    for (let i = 0; i < n; i++) { const t = (seed * 23 + i * 0.53) % 1; if (t < 0.4) continue; put(-long / 2 + (i + 0.5) * long / n, h + 0.1 + t * 0.06, (t - 0.7) * half, 0.21, 0.2 + t * 0.12, 0.22, tints[i % tints.length]); }
  },
  tableSet(k, d, seed) {
    const h = d.size?.[1] ?? 0.8;
    k.tube(0.98, 0.98, 0.06, d.color ?? 0xd8cfb8, 0, h + 0.03, 0, 20); k.tube(0.1, 0.13, 0.3, 0xb0aca0, seed * 0.5 - 0.2, h + 0.2, 0.1, 9);
    for (let i = 0; i < 3; i++) { const a = i / 3 * TAU + seed * 3, x = Math.sin(a) * 1.02, z = Math.cos(a) * 1.02; k.tube(0.22, 0.22, 0.06, 0xa8382c, x, 0.5, z, 12); k.tube(0.03, 0.05, 0.48, 0x7a7e82, x, 0.25, z, 6); }
  },
  seats(k, d) {
    const [w, , z] = d.size ?? [0.9, 1.05, 4], n = Math.round(z / 0.62);
    for (let i = 0; i < n; i++) { const v = -z / 2 + (i + 0.5) * z / n; k.box(0.14, 0.72, 0.5, 0x8a2430, w / 2 - 0.04, 1.02, v, 0, 0, -0.12); k.box(0.5, 0.12, 0.48, 0x6a1a26, -w / 2 + 0.1, 0.62, v); k.box(0.6, 0.06, 0.06, 0x2a1a18, 0, 1.09, v + z / n / 2); }
  },
  cans(k, d) { const [w, h, z] = d.size ?? [1, 1, 1]; k.box(w + 0.12, 0.07, z + 0.12, d.color ?? 0x2c1c14, 0, h + 0.03, 0); for (let i = 0; i < 4; i++) k.tube(0.06, 0.06, 0.18, [0xc04a3a, 0xc8ccd0][i % 2], (i / 3 - 0.5) * w * 0.7, h + 0.16, (i % 2 - 0.5) * z * 0.4, 8); },
  mannequin: (k, _d, seed) => figure(k, seed, 0xd8cfc4, [0x7a2a34, 0x2f4a5e, 0x6a5a30, 0x3f3a44][Math.floor(seed * 4)]),
  christmasTree(k) {
    k.tube(0.14, 0.18, 0.7, 0x4a3224, 0, 0.35, 0);
    for (let i = 0; i < 5; i++) k.add(new THREE.ConeGeometry(1.7 - i * 0.29, 1.05, 14), 0x1f4a30, 0, 0.95 + i * 0.52, 0);
    for (let i = 0; i < 90; i++) { const t = i / 90, r = 1.62 * (1 - t) + 0.08, a = i * 0.86; k.ball(0.045, BULBS[i % 5], Math.cos(a) * r, 0.62 + t * 2.75, Math.sin(a) * r, 1.6); }
    k.add(new THREE.OctahedronGeometry(0.2), 0xffe08a, 0, 3.66, 0, 0, 0, 0, 2);
  },
  santaThrone(k) {
    // Empty, and turned to face whoever climbs the steps.
    k.box(1.1, 0.5, 1.0, 0x6a4a1e, 0, 0.25, 0); k.box(0.86, 0.16, 0.8, 0xa82632, 0, 0.56, 0.06); k.box(1.1, 1.5, 0.18, 0x8a1c26, 0, 1.2, -0.44); k.box(0.8, 1.1, 0.1, 0xb8303c, 0, 1.2, -0.32);
    for (const s of [-1, 1]) { k.box(0.16, 0.42, 0.9, 0xb8923e, s * 0.52, 0.72, 0); k.ball(0.12, 0xd8b24a, s * 0.52, 0.96, 0.42); k.tube(0.07, 0.08, 1.95, 0xb8923e, s * 0.54, 0.98, -0.46); k.ball(0.13, 0xffd27a, s * 0.54, 2.02, -0.46, 0.8); for (let i = 0; i < 3; i++) k.ball(0.025, 0xe8c878, s * 0.2, 0.86 + i * 0.32, -0.26, 0.3); }
    k.tube(0.02, 0.36, 0.42, 0xb8923e, 0, 2.1, -0.44, 5); k.ball(0.1, 0xffe08a, 0, 2.36, -0.44, 1.4);
    // Somebody's red hat, left on the seat.
    k.add(new THREE.ConeGeometry(0.17, 0.36, 12), 0xc02030, 0.12, 0.84, 0.12, 0.5, 0, 0.6); k.tube(0.19, 0.19, 0.08, 0xe8e4da, 0.12, 0.68, 0.12, 14); k.ball(0.06, 0xe8e4da, -0.06, 0.96, 0.24);
  },
  grottoHut(k) {
    for (let i = 0; i < 9; i++) for (const s of [-1, 1]) { k.tube(0.1, 0.1, 1.66, i % 2 ? 0x6a4630 : 0x5a3a26, 0, 0.1 + i * 0.19, s * 0.72, 8, 0, Math.PI / 2); k.tube(0.1, 0.1, 1.5, i % 2 ? 0x5a3a26 : 0x6a4630, s * 0.72, 0.12 + i * 0.19, 0, 8, Math.PI / 2); }
    for (const s of [-1, 1]) { k.box(1.2, 0.12, 2.0, 0xe4ecf4, s * 0.46, 2.06, 0, 0, 0, -s * 0.72); k.box(0.42, 0.42, 0.06, 0xffc46a, s * 0.44, 1.12, 0.8, 0, 0, 0, 1.1); k.box(0.42, 0.42, 0.06, 0xffc46a, -s * 0.82, 1.12, 0, 0, Math.PI / 2, 0, 1.1); }
    k.box(1.3, 0.75, 1.3, 0x5a3a26, 0, 1.95, 0, 0, 0, Math.PI / 4 * 0); k.box(0.46, 1.25, 0.08, 0xa82632, 0, 0.64, 0.81); k.tube(0.16, 0.16, 0.05, 0x2f6a4a, 0, 1.0, 0.87, 12, Math.PI / 2); k.ball(0.04, 0xd8b24a, 0.15, 0.62, 0.88);
    for (let i = 0; i < 10; i++) { const t = (i - 4.5) / 4.5; k.ball(0.05, BULBS[i % 5], t * 0.88, 2.42 - Math.abs(t) * 0.72, 1.02, 1.6); k.add(new THREE.ConeGeometry(0.035, 0.14 + (i % 3) * 0.09, 5), 0xd8ecff, t * 0.88, 2.24 - Math.abs(t) * 0.72, 1.0, Math.PI, 0, 0, 0.3); }
    k.box(0.3, 0.7, 0.3, 0x7a4a3a, 0.4, 2.5, -0.4); k.box(0.38, 0.08, 0.38, 0xe4ecf4, 0.4, 2.88, -0.4);
  },
  giftPile(k, _d, seed) {
    for (let i = 0; i < 5; i++) { const s = 0.28 + ((seed * 7 + i * 0.37) % 1) * 0.3, x = Math.cos(i * 1.9) * 0.42, z = Math.sin(i * 1.9) * 0.42, c = [0xb0323a, 0x2f6a4a, 0xc9b46a, 0x34589a, 0xd8d4cc][i]; k.box(s, s * 0.8, s, c, x, s * 0.4, z, 0, i * 0.7); k.box(s * 1.02, s * 0.82, 0.05, 0xe8dcae, x, s * 0.4, z, 0, i * 0.7); }
  },
  escalator(k) {
    for (let i = 0; i < 11; i++) k.box(0.42, 0.1, 1.9, 0x3a3f42, 2.2 - i * 0.42, 0.25 + i * 0.24 + 2.4 * 0.02, 0, 0, 0, 0);
    for (const z of [-1.15, 1.15]) { k.box(5.3, 0.9, 0.08, 0x7f9298, 0, 2.15, z, 0, 0, -0.5); k.box(5.4, 0.1, 0.16, 0x1b1d1f, 0, 2.64, z, 0, 0, -0.5); }
    k.box(0.1, 0.6, 2.2, 0xd8a832, 2.55, 0.6, 0);
  },
  arcadeCabinet(k, d) {
    const c = d.color ?? 0xff4fd8;
    k.box(0.86, 0.34, 0.06, c, 0, 1.72, 0.88, -0.12, 0, 0, 1.1); k.box(0.7, 0.52, 0.04, c, 0, 1.28, 0.875, -0.18, 0, 0, 0.55);
    k.box(0.86, 0.1, 0.3, 0x15131c, 0, 0.94, 0.96, 0.2); k.ball(0.045, 0xd8262e, -0.2, 1.05, 0.98); for (let i = 0; i < 3; i++) k.tube(0.03, 0.03, 0.03, BULBS[i], 0.05 + i * 0.1, 1.0, 1, 8, 0.2, 0, 0.8);
    k.box(0.05, 1.8, 0.3, c, -0.46, 0.95, 0.86, 0, 0, 0, 0.12); k.box(0.24, 0.3, 0.03, 0x5a5e62, 0, 0.45, 0.88);
  },
  palm(k, _d, seed) {
    k.tube(0.06, 0.1, 1.7, 0x5a4630, 0, 0.85, 0, 7, 0.05);
    for (let i = 0; i < 9; i++) { const a = i / 9 * TAU + seed; k.box(0.14, 0.02, 1.15, [0x5a5a34, 0x3f5232][i % 2], Math.sin(a) * 0.48, 1.62, Math.cos(a) * 0.48, 0.5, a); }
  },
  lights(k, d) {
    if (!d.to) return;
    const dx = d.to.x - d.x, dz = d.to.z - d.z, n = Math.max(4, Math.round(Math.hypot(dx, dz) / 0.75));
    let px = 0, py = 0, pz = 0;
    for (let i = 1; i <= n; i++) {
      const t = i / n, x = dx * t, z = dz * t, y = -Math.sin(t * Math.PI) * 0.75, len = Math.hypot(x - px, y - py, z - pz);
      k.add(new THREE.BoxGeometry(0.02, 0.02, len).applyMatrix4(new THREE.Matrix4().lookAt(new THREE.Vector3(x, y, z), new THREE.Vector3(px, py, pz), new THREE.Vector3(0, 1, 0))), 0x14161a, (x + px) / 2, (y + py) / 2, (z + pz) / 2);
      // A dead bulb now and then: the string is as old as the place.
      if (hash01(`${d.x}:${i}`) > 0.16) k.ball(0.06, BULBS[i % 5], x, y - 0.08, z, 1.5);
      [px, py, pz] = [x, y, z];
    }
  },
  screen(k) { k.box(13, 3.6, 0.05, 0x12100f, 0, 2.6, 0.03); k.box(12.2, 3, 0.03, 0x9fb0d0, 0, 2.6, 0.07, 0, 0, 0, 0.34); for (const s of [-1, 1]) k.box(1, 4.2, 0.3, 0x6a1620, s * 6.9, 2.5, 0.16); },
  pins(k) { for (let row = 0; row < 4; row++) for (let i = 0; i <= row; i++) { if (row === 2 && i === 1) continue; const z = (i - row / 2) * 0.32, x = row * 0.27 - 0.4; k.tube(0.03, 0.06, 0.26, 0xe8e2d4, x, 0.2, z, 8); k.ball(0.045, 0xe8e2d4, x, 0.36, z); k.tube(0.036, 0.036, 0.03, 0xb0262e, x, 0.29, z, 8); } },
  bed(k, _d, seed) {
    k.box(1.6, 0.26, 2.1, 0xd8d0c0, 0, 0.7, 0); k.box(1.64, 0.28, 1.35, [0x7c3a2c, 0x54684a, 0x8a6a30][Math.floor(seed * 3)], 0, 0.72, 0.38, 0, seed * 0.08);
    for (const s of [-1, 1]) k.box(0.62, 0.16, 0.36, 0xeae4d8, s * 0.38, 0.9, -0.78, 0.15, s * 0.1);
    k.box(1.7, 1.25, 0.1, 0x4a2c1c, 0, 0.75, -1.1);
  },
  bathtub(k) {
    k.box(1.02, 0.1, 2.02, 0xe4e8e0, 0, 0.72, 0); k.box(0.76, 0.03, 1.7, 0x233028, 0, 0.775, 0);
    // The curtain is drawn most of the way round.
    k.tube(0.02, 0.02, 2.2, 0xb8bcb8, 0.55, 2.1, 0, 6, Math.PI / 2); for (let i = 0; i < 12; i++) k.box(0.05, 1.7, 0.14, 0xb8c4a8, 0.55 + (i % 2) * 0.07, 1.25, -0.95 + i * 0.12);
  },
  door(k, d) { k.box(1.15, 2.5, 0.07, d.color ?? 0x5a3322, 0.58, 1.25, 0); k.box(0.8, 0.9, 0.09, 0x6e4430, 0.58, 1.75, 0); k.box(0.8, 0.8, 0.09, 0x6e4430, 0.58, 0.65, 0); k.ball(0.05, 0xd0a848, 1.03, 1.15, 0.08); k.ball(0.05, 0xd0a848, 1.03, 1.15, -0.08); },
  tricycle(k) {
    k.add(new THREE.TorusGeometry(0.24, 0.045, 6, 18), 0x17181a, 0, 0.28, 0.36, 0, Math.PI / 2); for (const s of [-1, 1]) k.add(new THREE.TorusGeometry(0.13, 0.04, 6, 14), 0x17181a, s * 0.22, 0.17, -0.3, 0, Math.PI / 2);
    k.box(0.1, 0.07, 0.72, 0xb8302a, 0, 0.36, 0.02, -0.3); k.box(0.26, 0.06, 0.28, 0xd8b23a, 0, 0.42, -0.24); k.tube(0.02, 0.02, 0.44, 0xc8ccd0, 0, 0.62, 0.32, 6, -0.2); k.tube(0.02, 0.02, 0.44, 0xc8ccd0, 0, 0.82, 0.28, 6, 0, Math.PI / 2);
    for (const s of [-1, 1]) k.box(0.02, 0.2, 0.02, 0xe8d8e0, s * 0.23, 0.72, 0.28);
  },
  fireplace(k) { k.box(1.9, 1.3, 0.06, 0x0a0706, 0, 0.75, 0.82); k.box(3.2, 0.2, 0.6, 0x4a2c1c, 0, 1.75, 0.85); for (let i = 0; i < 7; i++) k.add(new THREE.ConeGeometry(0.14, 0.4 + (i % 3) * 0.18, 6), i % 2 ? 0xffb23a : 0xff5a1e, -0.6 + i * 0.2, 0.42, 0.92, 0, 0, 0, 1.4); for (let i = 0; i < 3; i++) k.tube(0.09, 0.09, 1.3, 0x2a1a12, 0, 0.2 + i * 0.06, 0.9 + (i % 2) * 0.12, 7, 0, Math.PI / 2); },
  typewriter(k) { k.box(0.42, 0.16, 0.38, 0x23262a, 0, 0.08, 0); k.tube(0.05, 0.05, 0.48, 0x101214, 0, 0.22, -0.08, 8, 0, Math.PI / 2); k.box(0.28, 0.34, 0.01, 0xe6e0d0, 0, 0.36, -0.1, -0.2); for (let i = 0; i < 4; i++) k.box(0.24, 0.012, 0.32, 0xdcd6c6, 0.62, 0.01 + i * 0.013, 0.02 * i, 0, i * 0.09); k.box(0.08, 0.5, 0.08, 0xb08a3a, -0.85, 0.25, -0.2); k.add(new THREE.ConeGeometry(0.24, 0.24, 12, 1, true), 0xffc070, -0.85, 0.58, -0.2, 0, 0, 0, 1); },
  bottles(k, _d, seed) { for (let i = 0; i < 18; i++) { const h = 0.22 + ((seed * 9 + i * 0.31) % 1) * 0.12, x = -1.8 + i * 0.21; k.tube(0.045, 0.045, h, [0x6a3a14, 0x2c5a34, 0x9a6a1c, 0x6a7a80][i % 4], x, h / 2, 0.05 * (i % 2), 7); k.tube(0.016, 0.02, 0.12, 0x2a2018, x, h + 0.05, 0.05 * (i % 2), 6); } },
  statue(k) { k.tube(0.42, 0.6, 0.5, 0x9aa6ac, 0, 0.25, 0, 12); k.add(new THREE.ConeGeometry(0.42, 1.3, 12), 0xaab6bc, 0, 1.1, 0); k.ball(0.15, 0xb8c4ca, 0, 1.86, 0, 0, 0.9, 1.15, 1); for (const s of [-1, 1]) k.box(0.1, 0.1, 0.5, 0xaab6bc, s * 0.18, 1.5, 0.24, -0.3, -s * 0.3); for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; k.add(new THREE.ConeGeometry(0.05, 0.4 + (i % 3) * 0.14, 5), 0xcfe4f4, Math.cos(a) * 0.62, 0.3, Math.sin(a) * 0.62, Math.PI); } },
  wallLamp(k) { k.box(0.1, 0.24, 0.05, 0x8a6a34, 0, 0, 0.03); k.add(new THREE.CylinderGeometry(0.09, 0.15, 0.22, 10, 1, true), 0xffc27a, 0, 0.14, 0.16, 0, 0, 0, 1.15); },
  kiosk(k, d, seed) {
    const c = d.color ?? 0xb8862c;
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2, s = Math.sin(a), o = Math.cos(a), w = i % 2 ? 0 : 1; k.box(1.7, 0.42, 0.05, c, s * 1, 2.2, o * 1, 0, a, 0, i === 0 ? 0.9 : 0.25); k.box(1.6, 0.9, 0.03, 0x1a2026, s * 0.975, 1.45, o * 0.975, 0, a); k.box(1.9, 0.08, 0.3, 0xd8cfb8, s * 1.05, 0.98, o * 1.05, 0, a); k.box(1.5, 0.05, 0.05, 0x9aa0a0, s * 1, 1.45 + w * 0.2, o * 1, 0, a); }
    k.box(2.2, 0.14, 2.2, 0x2a2c30, 0, 2.52, 0); k.box(1.1, 0.7, 0.12, c, 0, 2.95, 0, 0, seed, 0, 0.7);
    for (let i = 0; i < 7; i++) k.box(0.13, 0.24, 0.05, BULBS[(i * 3) % 5], -0.6 + i * 0.2, 1.7, 1.0);
  },
  gazebo(k) {
    // An eight-sided bandstand roof on posts, strung with cold bulbs, snow on top.
    for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * TAU, b = (i + 1.5) / 8 * TAU, r = 2.75; k.box(0.14, 2.7, 0.14, 0xd8d4cc, Math.sin(a) * r, 1.35, Math.cos(a) * r); k.ball(0.09, 0xbfdcff, Math.sin(a) * r, 2.5, Math.cos(a) * r, 1.7);
      const mx = (Math.sin(a) + Math.sin(b)) * r / 2, mz = (Math.cos(a) + Math.cos(b)) * r / 2, turn = (a + b) / 2; k.box(2.1, 0.28, 0.08, 0xd8d4cc, mx, 2.62, mz, 0, turn); for (const t of [-0.6, 0, 0.6]) k.ball(0.055, 0xe8f4ff, mx + Math.cos(turn) * t, 2.42, mz - Math.sin(turn) * t, 1.8); }
    k.add(new THREE.ConeGeometry(3.3, 1.5, 8), 0xdfe8f2, 0, 3.5, 0, 0, Math.PI / 8); k.tube(0.06, 0.1, 0.9, 0x8a6a34, 0, 4.6, 0, 6); k.ball(0.2, 0xffe2a0, 0, 5.1, 0, 1.3);
  },
  grandfatherClock(k) { k.box(1.35, 0.3, 1.35, 0x2a180e, 0, 3.1, 0); for (const s of [-1, 1]) { k.add(new THREE.CircleGeometry(0.44, 24), 0xe8dcb8, 0, 2.45, s * 0.61, 0, s < 0 ? Math.PI : 0, 0, 0.8); k.box(0.03, 0.34, 0.02, 0x101010, 0, 2.58, s * 0.63); k.box(0.22, 0.03, 0.02, 0x101010, 0.09, 2.45, s * 0.63); k.box(0.7, 1.3, 0.03, 0x120a06, 0, 1.15, s * 0.61); k.tube(0.13, 0.13, 0.04, 0xd8b24a, 0.12, 0.85, s * 0.64, 14, Math.PI / 2, 0, 0.3); k.box(0.02, 0.7, 0.02, 0xd8b24a, 0.06, 1.25, s * 0.64, 0, 0, 0.1); } },
  helterSkelter(k) {
    // A striped lighthouse of a slide, bulbs all the way up: the pier's compass point.
    const H = 11.5, r = (y: number) => 2.15 - y * 0.085;
    for (let i = 0; i < 10; i++) { const y = i * H / 10; k.tube(r(y + H / 10), r(y), H / 10, i % 2 ? 0xe4d8bc : 0xb8262e, 0, y + H / 20, 0, 18); }
    for (let i = 0; i < 64; i++) { const t = i / 64, a = t * TAU * 3, y = 0.7 + t * (H - 1.6), R = r(y) + 0.42; k.box(0.95, 0.08, 1.25, 0xd8b24a, Math.sin(a) * R, y, Math.cos(a) * R, 0, a + Math.PI / 2, 0.1); k.box(0.06, 0.34, 1.25, 0x34589a, Math.sin(a) * (R + 0.46), y + 0.16, Math.cos(a) * (R + 0.46), 0, a); if (i % 2) k.ball(0.075, BULBS[i % 5], Math.sin(a) * (R + 0.5), y + 0.38, Math.cos(a) * (R + 0.5), 1.7); }
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; k.box(0.1, 1.2, 0.1, 0xe4d8bc, Math.sin(a) * 1.35, H + 0.6, Math.cos(a) * 1.35); k.ball(0.09, 0xffd27a, Math.sin(a) * 1.45, H + 1.1, Math.cos(a) * 1.45, 1.8); }
    k.add(new THREE.ConeGeometry(1.9, 1.7, 16), 0xb8262e, 0, H + 2, 0); k.ball(0.22, 0xffe2a0, 0, H + 3, 0, 1.8);
  },
  beachHut(k, d) {
    const c = d.color ?? 0x3f7c8a;
    for (let i = 0; i < 8; i++) k.box(0.21, 2.3, 0.03, i % 2 ? 0xe8e0cc : c, -0.84 + i * 0.24, 1.2, 0.87); for (const s of [-1, 1]) { k.box(1.35, 0.09, 2.1, 0x4a3a30, s * 0.54, 2.72, 0, 0, 0, -s * 0.62); for (let i = 0; i < 7; i++) k.box(0.03, 2.3, 0.21, i % 2 ? 0xe8e0cc : c, s * 0.965, 1.2, -0.72 + i * 0.24); }
    k.add(new THREE.CylinderGeometry(1.06, 1.06, 1.6, 3).rotateX(Math.PI / 2).rotateZ(Math.PI).scale(1, 0.5, 1), c, 0, 2.55, 0); k.box(0.8, 1.8, 0.04, 0x2a2420, 0, 0.95, 0.9); k.ball(0.05, 0xd8b24a, 0.28, 0.95, 0.95); k.box(1.2, 0.12, 0.5, 0x5a4632, 0, 0.06, 1.1);
  },
  /** Drawn by hollowLane/houses.ts. */
  window() {},
  schoolBus(k) {
    const L = 9.28, Y = 0xd89a1e;
    for (const s of [-1, 1]) { for (let i = 0; i < 9; i++) k.box(0.05, 0.7, 0.78, i === 6 ? 0xffd9a0 : 0x10161c, s * 1.27, 2.15, -L / 2 + 1.1 + i * 0.9, 0, 0, 0, i === 6 ? 0.35 : 0); for (const y of [0.95, 1.3, 1.62]) k.box(0.04, 0.05, L, 0x151515, s * 1.27, y, 0); for (const z of [-3.1, 2.9]) { k.tube(0.52, 0.52, 0.34, 0x101214, s * 1.14, 0.52, z, 16, 0, Math.PI / 2); k.tube(0.24, 0.24, 0.36, 0x8a8e90, s * 1.15, 0.52, z, 10, 0, Math.PI / 2); } }
    k.box(2.56, 0.2, L + 0.1, 0x151515, 0, 0.42, 0); k.box(2.3, 0.22, L - 0.2, 0xe8e0d0, 0, 2.98, 0); k.box(2.0, 0.8, 1.5, Y, 0, 0.95, L / 2 + 0.7); k.box(1.9, 0.3, 0.1, 0x1a1a1a, 0, 0.8, L / 2 + 1.46);
    for (const e of [-1, 1]) { const z = e * (L / 2 + 0.03); k.box(2.1, 0.8, 0.05, 0x10161c, 0, 2.05, z); k.box(1.5, 0.24, 0.06, 0x1a1a1a, 0, 2.68, z); for (const s of [-1, 1]) k.ball(0.11, 0xff3a26, s * 0.95, 2.68, z + e * 0.02, e < 0 ? 1.9 : 0.8, 1, 1, 0.5); }
    for (const s of [-1, 1]) k.ball(0.14, 0xffe8b0, s * 0.72, 0.98, L / 2 + 1.46, 1.6, 1, 1, 0.5);
    // The stop arm is still out and the emergency door hangs open.
    k.tube(0.32, 0.32, 0.05, 0xc0202c, -1.75, 1.7, 2.6, 8, Math.PI / 2, 0, 0.7); k.box(0.5, 0.05, 0.05, 0x9a9ea2, -1.48, 1.7, 2.6); k.box(0.9, 1.7, 0.06, Y, 1.0, 1.5, -L / 2 - 0.42, 0, 1.1);
  },
  boxTruck(k) {
    for (const x of [-1.6, 1.5]) for (const s of [-1, 1]) k.tube(0.46, 0.46, 0.3, 0x101214, x, 0.46, s * 1.02, 14, Math.PI / 2);
    k.box(1.5, 1.9, 2.1, 0x7a2f2a, 3.05, 1.25, 0); k.box(0.06, 0.8, 1.8, 0x10161c, 3.82, 1.75, 0); for (const s of [-1, 1]) { k.box(0.9, 0.7, 0.04, 0x10161c, 3.1, 1.75, s * 1.06); k.box(3.2, 0.5, 0.03, 0x7a2f2a, -0.2, 2.0, s * 1.17); k.ball(0.12, 0xffe8b0, 3.8, 0.85, s * 0.75, 0.9); }
    k.box(0.05, 2.3, 2, 0x0c0c0e, -2.42, 1.6, 0); k.box(2.2, 0.06, 1.3, 0x9a9ea2, -3.4, 0.42, 0, 0, 0, 0.36); k.box(0.7, 0.6, 0.6, 0x8a7356, -4.9, 0.3, 0.7); k.box(0.9, 0.7, 0.5, 0x6a4a36, -5.1, 0.35, -0.8, 0, 0.4);
  },
  iceCreamVan(k) {
    for (const x of [-1.4, 1.4]) for (const s of [-1, 1]) k.tube(0.42, 0.42, 0.28, 0x101214, x, 0.42, s * 0.95, 14, Math.PI / 2);
    for (const s of [-1, 1]) { k.box(4.4, 0.5, 0.03, 0xe48aa8, 0, 0.75, s * 1.07); k.box(2, 1, 0.04, 0xfff0d0, -0.3, 1.75, s * 1.07, 0, 0, 0, s > 0 ? 0.9 : 0.12); for (let i = 0; i < 6; i++) k.box(0.4, 0.05, 0.8, i % 2 ? 0xf4ece0 : 0xe05a7a, -1.3 + i * 0.4, 2.36, s * 1.42, s * 0.35); for (let i = 0; i < 5; i++) k.box(0.22, 0.3, 0.02, BULBS[i], 1.1 + (i % 3) * 0.3, 1.3 + Math.floor(i / 3) * 0.4, s * 1.075); }
    k.box(0.05, 0.9, 1.8, 0x10161c, 2.22, 1.7, 0);
    k.add(new THREE.ConeGeometry(0.42, 1.2, 12), 0xc8924a, -0.4, 3.2, 0, Math.PI); for (const [x, y, z, c] of [[-0.6, 3.95, 0, 0xf4c4d4], [-0.2, 3.95, 0.05, 0xf4ece0], [-0.4, 4.3, 0, 0x8a5a3a]] as const) k.ball(0.38, c, x, y, z, 0.6); k.ball(0.1, 0xe0202c, -0.4, 4.72, 0, 1.2);
  },
  pumpkin(k, _d, seed) {
    for (let i = 0; i < 7; i++) { const a = i / 7 * TAU; k.ball(0.17, [0xd0691c, 0xc05a14][i % 2], Math.sin(a) * 0.11, 0.19, Math.cos(a) * 0.11, 0, 1, 1.08, 1); } k.tube(0.025, 0.04, 0.12, 0x4a5a2a, 0, 0.42, 0, 6, 0.2);
    for (const s of [-1, 1]) k.add(new THREE.CircleGeometry(0.05, 3), 0xffc24a, s * 0.09, 0.25, 0.285, 0, s * 0.25, Math.PI / 2, 2); for (let i = 0; i < 5; i++) k.box(0.045, 0.035 + (i % 2) * 0.03, 0.01, 0xffb030, (i - 2) * 0.05, 0.13 + Math.abs(i - 2) * 0.014 * (seed > 0.5 ? 1 : -1), 0.29, 0, 0, 0, 2);
  },
  scarecrow(k, _d, seed) {
    k.box(0.08, 1.9, 0.08, 0x4a3826, 0, 0.95, 0); k.box(1.5, 0.07, 0.07, 0x4a3826, 0, 1.42, 0, 0, 0, 0.05); k.box(0.46, 0.7, 0.24, [0x5a3a34, 0x34465a][Math.floor(seed * 2)], 0, 1.2, 0.03); for (const s of [-1, 1]) { k.box(0.5, 0.17, 0.17, 0x5a4a34, s * 0.44, 1.42, 0.02); for (let i = 0; i < 3; i++) k.box(0.2, 0.015, 0.02, 0xb89a4a, s * 0.78, 1.36 + i * 0.05, 0.02, 0, 0, s * (i - 1) * 0.4); }
    k.ball(0.17, 0xa88a5a, 0, 1.8, 0.03, 0, 1, 1.15, 1); for (const s of [-1, 1]) k.box(0.05, 0.05, 0.02, 0x14100c, s * 0.06, 1.84, 0.19, 0, 0, 0.78); k.box(0.14, 0.015, 0.02, 0x14100c, 0, 1.73, 0.19); k.tube(0.3, 0.32, 0.03, 0x2a2018, 0, 1.96, 0.02, 14); k.add(new THREE.ConeGeometry(0.17, 0.36, 12), 0x2a2018, 0.02, 2.14, 0, 0, 0, 0.18);
  },
  organPipes(k) { for (let i = 0; i < 15; i++) { const t = Math.abs(i - 7) / 7, h = 2 + (1 - t) * 0.9; k.tube(0.09, 0.09, h * 0.8, 0xb89a5a, -1.4 + i * 0.2, 0.9 + h * 0.4, 0.46, 9); k.tube(0.09, 0.03, 0.2, 0xa8884a, -1.4 + i * 0.2, 0.82, 0.46, 9); } k.box(3.1, 0.18, 0.2, 0x3a2618, 0, 0.72, 0.46); for (let i = 0; i < 20; i++) k.box(0.075, 0.03, 0.26, i % 3 === 1 ? 0x14100c : 0xe8dcc0, -0.8 + i * 0.084, 0.62, 0.55); },
  grandChandelier(k) {
    k.tube(0.03, 0.03, 0.8, 0x6a5228, 0, 0.45, 0, 6);
    for (const [r, y, n] of [[1.7, -0.35, 18], [1.1, 0, 12], [0.5, 0.3, 6]] as const) { k.add(new THREE.TorusGeometry(r, 0.045, 6, 36), 0xc09a4a, 0, y, 0, Math.PI / 2); for (let i = 0; i < n; i++) { const a = i / n * TAU, x = Math.sin(a) * r, z = Math.cos(a) * r; k.tube(0.035, 0.035, 0.16, 0xf0e4c8, x, y + 0.12, z, 6); if ((i * 5) % 7) k.ball(0.05, 0xffc878, x, y + 0.25, z, 1.6, 0.8, 1.5, 0.8); k.add(new THREE.OctahedronGeometry(0.07), 0xc8dce8, x, y - 0.16, z, 0, 0, 0, 0.5); } }
  },
  candles(k, _d, seed) { for (let i = 0; i < 5; i++) { const h = 0.12 + ((seed * 7 + i * 0.37) % 1) * 0.3, a = i * 1.3 + seed * 5, r = i ? 0.2 : 0; const x = Math.sin(a) * r, z = Math.cos(a) * r; k.tube(0.04, 0.05, h, 0xe0d4b4, x, h / 2, z, 8); if (i !== 3) k.ball(0.03, 0xffb84a, x, h + 0.05, z, 2.2, 0.8, 1.8, 0.8); } k.tube(0.3, 0.34, 0.025, 0xc8bc9c, 0, 0.012, 0, 12); },
  dustSheet(k, _d, seed) { k.add(new THREE.ConeGeometry(0.55, 1.3, 9, 1, true), 0xb8b2a4, 0, 0.65, 0, 0, seed * 3); k.ball(0.24, 0xc4beb0, 0, 1.28, 0.02, 0, 1, 1.25, 1); k.ball(0.34, 0xb8b2a4, 0, 1.0, 0, 0, 1.2, 0.6, 0.8); },
  carousel(k, _d, _s, group) {
    k.tube(0.35, 0.42, 2.9, 0xe0c890, 0, 1.45, 0, 12); for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; k.box(0.2, 1.9, 0.03, 0xa8c4d8, Math.sin(a) * 0.4, 1.5, Math.cos(a) * 0.4, 0, a, 0, 0.35); }
    const ride = new Kit(); ride.frame.copy(new THREE.Matrix4());
    for (let i = 0; i < 16; i++) { const a = i / 16 * TAU; ride.add(new THREE.ConeGeometry(2.75, 0.95, 1, 1, true, a, TAU / 16), i % 2 ? 0xb82a34 : 0xe8d8b0, 0, 3.35, 0); ride.box(1.08, 0.34, 0.05, i % 2 ? 0xe8c050 : 0x34589a, Math.sin(a + TAU / 32) * 2.68, 2.8, Math.cos(a + TAU / 32) * 2.68, 0, a + TAU / 32); ride.ball(0.055, BULBS[i % 5], Math.sin(a) * 2.74, 2.62, Math.cos(a) * 2.74, 1.7); }
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; horse(ride, Math.sin(a) * 1.85, 0.95 + (i % 2) * 0.3, Math.cos(a) * 1.85, a + Math.PI / 2, [0xe6dcc8, 0x3a3430, 0xb89a6a, 0x9a9490][i % 4]); }
    group.add(turning(ride.build('carousel'), 'y', 0.16));
  },
  ferrisWheel(k, _d, _s, group) {
    const R = 7.4, hub = 8.6;
    // Legs lean in from the solid feet either side of the loading deck.
    for (const x of [-1, 1]) for (const z of [-1.1, 1.1]) k.box(0.28, 9.6, 0.28, 0x8a9296, x * 2.9, hub / 2, z, 0, 0, x * 0.66);
    k.tube(0.3, 0.3, 2.8, 0x6a7276, 0, hub, 0, 12, Math.PI / 2);
    const wheel = new Kit();
    for (const z of [-0.75, 0.75]) { wheel.add(new THREE.TorusGeometry(R, 0.09, 6, 56), 0xb8c0c4, 0, 0, z); for (let i = 0; i < 12; i++) wheel.box(0.07, R, 0.07, 0x9aa2a6, Math.sin(i / 12 * TAU) * R / 2, Math.cos(i / 12 * TAU) * R / 2, z, 0, 0, -i / 12 * TAU); }
    for (let i = 0; i < 48; i++) if (i % 7) wheel.ball(0.09, BULBS[i % 5], Math.sin(i / 48 * TAU) * R, Math.cos(i / 48 * TAU) * R, 0.88, 1.7);
    for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; wheel.ball(0.62, [0xb03a34, 0x34589a, 0xc09a34, 0x4c7a5c][i % 4], Math.sin(a) * R, Math.cos(a) * R, 0, 0, 1, 0.75, 1); }
    const built = turning(wheel.build('ferris-wheel'), 'z', 0.035); built.position.y = hub; group.add(built);
  },
  clownMouth(k) {
    // A face as tall as the building; you walk in between the teeth.
    // Leave an actual opening behind the lip trim, including its lower vertical legs.
    const face = new THREE.Shape(), angle = Math.acos(2.82 / 4.3);
    face.absarc(0, 4.1, 4.3, -angle, Math.PI + angle, false);
    face.lineTo(-2.82, 1.35);
    face.absarc(0, 1.35, 2.82, Math.PI, 0, true);
    face.closePath();
    k.add(new THREE.ShapeGeometry(face, 24), 0xe8ded0, 0, 0, 0.03);
    k.add(new THREE.RingGeometry(2.5, 3.15, 36, 1, 0, Math.PI), 0xc0202c, 0, 1.35, 0.08); for (const s of [-1, 1]) k.box(0.65, 1.4, 0.05, 0xc0202c, s * 2.82, 0.7, 0.08);
    for (let i = 0; i < 7; i++) { const a = (i + 0.5) / 7 * Math.PI; k.add(new THREE.ConeGeometry(0.24, 0.62, 4), 0xefe8d4, Math.cos(a) * 2.35, 1.35 + Math.sin(a) * 2.35, 0.14, 0, 0, a + Math.PI / 2); }
    for (const s of [-1, 1]) { k.add(new THREE.CircleGeometry(0.85, 24).scale(0.8, 1.15, 1), 0x2f4a9a, s * 1.55, 5.9, 0.06); k.ball(0.5, 0xfff2c0, s * 1.5, 5.75, 0.08, 1.1, 1, 1, 0.3); k.ball(0.17, 0x100808, s * 1.42, 5.62, 0.28, 0, 1, 1.4, 0.4); k.box(1.2, 0.16, 0.06, 0x3a1410, s * 1.6, 7.05, 0.1, 0, 0, s * 0.35); k.ball(1.25, 0xd05a1e, s * 4.2, 6, -0.3, 0, 1, 1.1, 0.5); k.ball(1, 0xd05a1e, s * 4.7, 4.6, -0.3, 0, 1, 1, 0.5); }
    k.ball(0.62, 0xd8202a, 0, 4.85, 0.3, 0.9);
    for (let i = 0; i <= 22; i++) { const a = i / 22 * Math.PI; k.ball(0.075, i % 2 ? 0xffd27a : 0xff5a6a, Math.cos(a) * 3.35, 1.35 + Math.sin(a) * 3.35, 0.14, i % 6 === 5 ? 0.15 : 1.7); }
  },
  tentRoof(k) { for (let i = 0; i < 20; i++) k.add(new THREE.ConeGeometry(21.5, 7, 1, 1, true, i / 20 * TAU, TAU / 20).scale(0.86, 1, 0.68), i % 2 ? 0xa83430 : 0xd8c8a0, 0, 3.4, 0); for (const s of [-1, 1]) k.tube(0.16, 0.18, 8, 0x8a7a5a, s * 6.2, 0.2, 0, 8); k.tube(0.04, 0.05, 1.6, 0x8a7a5a, 0, 7.5, 0, 6); k.box(1.4, 0.7, 0.04, 0xc09a34, 0.72, 7.9, 0); },
  bumperCar(k, _d, seed) { const c = [0xb03a34, 0x3a6ab0, 0xc09a34, 0x4c9a5c][Math.floor(seed * 4)]; k.tube(0.78, 0.86, 0.2, 0x17181a, 0, 0.2, 0, 18); k.ball(0.68, c, 0, 0.5, 0.12, 0, 0.95, 0.55, 1.05); k.box(0.86, 0.6, 0.12, c, 0, 0.82, -0.5, -0.2); k.add(new THREE.TorusGeometry(0.15, 0.025, 6, 14), 0x101214, 0, 0.92, 0.16, -0.7); k.tube(0.02, 0.02, 3.6, 0x9aa2a6, 0, 2.6, -0.62, 6); for (const s of [-1, 1]) k.ball(0.08, 0xfff0c0, s * 0.32, 0.6, 0.78, seed > 0.5 ? 1.3 : 0.2); },
  awning(k, d) { for (let i = 0; i < 8; i++) k.box(0.45, 0.05, 1, i % 2 ? 0xe4d8bc : d.color ?? 0xb03a34, -1.58 + i * 0.45, 0.16, 0.42, 0.42); },
  animatronic(k, d, seed) {
    const c = d.color ?? 0x7a4a2a, lean = (seed - 0.5) * 0.2;
    k.tube(0.34, 0.4, 0.85, c, 0, 1.1, 0, 12, 0, lean * 0.4); k.ball(0.36, c, lean, 1.82, 0, 0, 1.05, 0.92, 0.95); k.box(0.36, 0.13, 0.24, 0xcbb896, lean, 1.66, 0.3, 0.25);
    for (const s of [-1, 1]) { k.tube(0.12, 0.14, 0.7, c, s * 0.18, 0.36, 0, 8); k.tube(0.09, 0.11, 0.75, c, s * 0.47, 1.12, 0.1, 8, -0.3, s * 0.3); k.ball(0.13, c, lean + s * 0.27, 2.14, 0); k.ball(0.055, 0x0c0808, lean + s * 0.13, 1.88, 0.31); k.ball(0.022, 0xffe0a0, lean + s * 0.13, 1.88, 0.36, 2); }
    k.box(0.26, 0.12, 0.06, 0xb0262e, lean, 1.46, 0.36); k.tube(0.16, 0.18, 0.2, 0x15151a, lean, 2.24, 0, 12);
  },
  fortuneTeller(k) { k.box(1.56, 0.5, 1.56, 0xc09a34, 0, 2.55, 0); k.box(1.2, 1.1, 0.04, 0x2a1838, 0, 1.55, 0.77); figureBust(k); k.ball(0.17, 0xa0d8ff, 0, 1.18, 0.86, 1.2); k.box(1.5, 0.1, 0.4, 0x7a5a2a, 0, 1, 0.9); },
  prizes(k, _d, seed) { for (let i = 0; i < 6; i++) { const c = [0xc4679a, 0x7aa0c4, 0xc4a04a, 0x6a9a6a][Math.floor((seed * 5 + i * 0.7) % 4)], x = -1.2 + i * 0.48; k.ball(0.14, c, x, 0.14, 0.06); k.ball(0.1, c, x, 0.34, 0.08); for (const s of [-1, 1]) k.ball(0.04, c, x + s * 0.08, 0.44, 0.07); } k.box(3.1, 0.08, 0.36, 0x5a4030, 0, -0.04, 0.08); },
  // --- Offices. Everything faces +z: the side a person would sit or stand on.
  officeDesk(k, d, seed, group) {
    const wood = d.color ?? 0xa89c84, on = seed < 0.16, t = (n: number) => (seed * n) % 1;
    k.box(1.56, 0.05, 0.8, wood, 0, 0.785, 0); k.box(0.42, 0.5, 0.03, 0x6c6a62, 0.5, 0.46, 0.38); for (const y of [0.34, 0.58]) k.box(0.16, 0.025, 0.03, 0x24282a, 0.5, y, 0.4);
    const x = -0.12 + t(5) * 0.24;
    k.box(0.44, 0.38, 0.4, 0xb4ac98, x, 1.03, -0.14); k.box(0.3, 0.06, 0.28, 0xa49c88, x, 0.83, -0.14); k.box(0.35, 0.28, 0.02, on ? 0x7fc8a4 : 0x141a1c, x, 1.04, 0.065, 0, 0, 0, on ? 0.6 : 0);
    if (on) for (let i = 0; i < 4; i++) k.box(0.1 + t(7 + i) * 0.16, 0.015, 0.01, 0xd8ffe8, x - 0.06, 1.13 - i * 0.05, 0.08, 0, 0, 0, 0.9);
    k.box(0.44, 0.03, 0.17, 0xb4ac98, x, 0.825, 0.24, 0, t(3) * 0.2 - 0.1); for (let i = 0; i < 3; i++) k.box(0.21, 0.012 + t(11 + i) * 0.05, 0.29, [0xd8d4c8, 0xc8b88a, 0x9ab0b8][i], (i ? 0.56 : -0.58) + i * 0.02, 0.83 + i * 0.03, i === 2 ? 0.05 : -0.1, 0, t(13 + i) * 0.8);
    k.box(0.2, 0.07, 0.22, 0x33383c, -0.56, 0.85, 0.22); k.box(0.24, 0.05, 0.07, 0x3e4448, -0.56, 0.91, 0.2); k.tube(0.04, 0.035, 0.09, [0xb03a34, 0x34589a, 0xd8d0b8][Math.floor(t(17) * 3)], 0.36, 0.86, 0.24, 8);
    // The chair, pushed back however its owner left it.
    const a = (t(19) - 0.5) * 2.2, cx = (t(23) - 0.5) * 0.5, cz = 0.8 + t(29) * 0.2, c = [0x34465a, 0x5a3438, 0x3a4a40][Math.floor(t(31) * 3)];
    // Keep just a few swivel chairs articulated. Other seats still batch with the desk.
    const chair = seed < 0.33 ? new Kit() : k;
    const xSeat = chair === k ? cx : 0, zSeat = chair === k ? cz : 0;
    chair.tube(0.03, 0.03, 0.4, 0x2a2e30, xSeat, 0.26, zSeat, 6);
    for (let i = 0; i < 4; i++) chair.box(0.05, 0.05, 0.52, 0x2a2e30, xSeat, 0.06, zSeat, 0, a + i * Math.PI / 4);
    chair.box(0.46, 0.09, 0.46, c, xSeat, 0.49, zSeat, 0, a);
    chair.box(0.42, 0.46, 0.07, c, xSeat + Math.sin(a) * 0.23, 0.84, zSeat + Math.cos(a) * 0.23, 0, a);
    if (chair !== k) {
      const pivot = chair.build('legend:chair');
      const turn = d.turn ?? 0;
      pivot.position.set(cx, 0, cz).applyAxisAngle(new THREE.Vector3(0,1,0), turn);
      pivot.rotation.y = turn;
      pivot.userData.back = a;
      group.add(pivot);
    }
    if (t(37) > 0.66) k.add(new THREE.ConeGeometry(0.09, 0.2, 10), [0xc03a3a, 0xd0a83a, 0x3a8a5a][Math.floor(t(41) * 3)], x, 1.32, -0.12, 0, 0, 0.12);
  },
  copier(k, _d, seed) {
    k.box(1.56, 0.12, 0.94, 0xc4c4b8, 0, 1.12, 0); k.box(0.9, 0.09, 0.6, 0x3a4044, -0.2, 1.22, -0.05, -0.05); k.box(0.36, 0.03, 0.5, 0x2a3034, 0.52, 1.19, 0.1, 0.12); k.box(0.12, 0.012, 0.07, 0x8dffa0, 0.5, 1.215, 0.02, 0.12, 0, 0, seed > 0.4 ? 1 : 0.1);
    for (const y of [0.24, 0.5]) { k.box(0.96, 0.22, 0.02, 0xb0b0a4, -0.18, y, 0.46); k.box(0.3, 0.03, 0.03, 0x3a4044, -0.18, y + 0.05, 0.48); } k.box(0.5, 0.04, 0.42, 0xa8a89c, -0.98, 0.86, 0, 0, 0, 0.2); for (let i = 0; i < 4; i++) k.box(0.3, 0.008, 0.21, 0xe0dccf, -0.95 + i * 0.03, 0.9 + i * 0.012, i * 0.02, 0, i * 0.3, 0.2);
    for (let i = 0; i < 5; i++) k.box(0.21, 0.006, 0.29, 0xd8d4c6, -0.7 + ((seed * 9 + i * 0.37) % 1) * 1.4, 0.04 + i * 0.002, 0.6 + ((seed * 5 + i * 0.53) % 1) * 0.6, 0, i * 1.1);
  },
  fileCabinets(k, d, seed) {
    const [w, h, z] = d.size ?? [1.7, 1.4, 0.7], n = Math.round(w / 0.5), rows = Math.round(h / 0.46), u = w / n, r = h / rows;
    for (let i = 0; i < n; i++) for (let j = 0; j < rows; j++) { const open = (seed * 13 + i * 0.37 + j * 0.61) % 1 > 0.88 ? 0.28 : 0; k.box(u - 0.04, r - 0.04, 0.03 + open, open ? 0x7c8884 : 0x66726e, -w / 2 + (i + 0.5) * u, (j + 0.5) * r, z / 2 + 0.015 + open / 2); k.box(0.16, 0.025, 0.03, 0xb0b4ae, -w / 2 + (i + 0.5) * u, (j + 0.6) * r, z / 2 + 0.045 + open); k.box(0.12, 0.05, 0.012, 0xd8d4c4, -w / 2 + (i + 0.5) * u, (j + 0.78) * r, z / 2 + 0.038 + open); }
    k.box(0.44, 0.3, 0.32, 0xa08458, -w * 0.22, h + 0.15, 0, 0, seed); k.box(0.3, 0.2, 0.24, 0xd8d2be, w * 0.24, h + 0.1, 0, 0, -seed);
  },
  projector(k) {
    // A carousel slide projector on its stand, pointed over the chairs.
    k.box(0.5, 0.2, 0.62, 0x24282c, 0, 1.16, 0); k.tube(0.22, 0.22, 0.09, 0x3a4044, 0, 1.31, -0.04, 20); k.tube(0.09, 0.1, 0.24, 0x14171a, 0, 1.17, 0.4, 14, Math.PI / 2); k.tube(0.078, 0.078, 0.02, 0xdce8ff, 0, 1.17, 0.53, 14, Math.PI / 2, 0, 1.8);
    for (let i = 0; i < 20; i++) { const a = i / 20 * TAU; k.box(0.012, 0.05, 0.05, 0xd8d4c8, Math.sin(a) * 0.17, 1.37, -0.04 + Math.cos(a) * 0.17, 0, a); } k.box(0.4, 0.12, 0.2, 0xa08458, -0.3, 1.11, -0.34, 0, 0.3); k.box(0.03, 1.0, 0.03, 0x14171a, 0.3, 0.52, -0.56);
  },
  projectorScreen(k) {
    // The last slide of the evening: the staff photograph, and one more at the back than there were staff.
    k.box(5.5, 0.16, 0.16, 0x2a2e30, 0, 3.72, 0.1); k.box(5.3, 2.72, 0.03, 0x14181c, 0, 2.3, 0.05); k.box(5.1, 2.5, 0.02, 0x8ea6c4, 0, 2.3, 0.07, 0, 0, 0, 0.42); k.box(5.1, 0.7, 0.01, 0x5c6c84, 0, 1.4, 0.083, 0, 0, 0, 0.42); k.box(0.7, 0.05, 0.1, 0x2a2e30, 0, 0.92, 0.08);
    for (let i = 0; i < 9; i++) { const x = -2 + i * 0.5, y = 1.95 + (i % 2) * 0.22 + (i % 3) * 0.05; k.box(0.36, 0.95, 0.008, 0x141a26, x, y - 0.42, 0.095); k.ball(0.12, i % 2 ? 0x1a2230 : 0x141a26, x, y + 0.18, 0.09, 0, 1, 1.2, 0.08); if (i !== 6) k.add(new THREE.ConeGeometry(0.08, 0.17, 3), 0xc8d4ea, x, y + 0.4, 0.1, 0, 0, 0, 0.5); }
    k.box(0.3, 1.7, 0.008, 0x0a0d14, 1.24, 2.35, 0.088); k.ball(0.12, 0x0a0d14, 1.24, 3.24, 0.088, 0, 0.9, 1.5, 0.08); for (const s of [-1, 1]) k.box(0.06, 1.5, 0.008, 0x0a0d14, 1.24 + s * 0.24, 2.3, 0.086, 0, 0, s * 0.06);
  },
  chairRow(k, d, seed) {
    const [w] = d.size ?? [3, 0.95, 0.8], n = Math.max(2, Math.round(w / 0.62));
    for (let i = 0; i < n; i++) { const x = -w / 2 + (i + 0.5) * w / n, a = ((seed * 7 + i * 0.43) % 1 - 0.5) * 0.24; k.box(0.5, 0.07, 0.46, 0x34589a, x, 0.47, -0.04, 0, a); k.box(0.48, 0.4, 0.05, 0x34589a, x, 0.82, -0.3, -0.12, a); for (const s of [-1, 1]) { k.box(0.03, 0.46, 0.03, 0x9aa0a2, x + s * 0.21, 0.23, 0.16); k.box(0.03, 0.98, 0.03, 0x9aa0a2, x + s * 0.21, 0.49, -0.27); } }
  },
  boardTable(k, d, seed) {
    const [w, h, z] = d.size ?? [8.6, 0.8, 1.7], n = Math.floor(w / 1.3);
    k.box(w + 0.16, 0.06, z + 0.16, 0x6a4028, 0, h + 0.03, 0); k.box(0.36, 0.05, 0.3, 0x24282c, 0, h + 0.09, 0);
    for (let i = 0; i < n; i++) for (const s of [-1, 1]) { const x = -w / 2 + (i + 0.5) * w / n, t = (seed * 11 + i * 0.37 + s * 0.21 + 1) % 1, out = z / 2 + 0.32 + t * 0.35, a = (t - 0.5) * 0.9; k.box(0.21, 0.01, 0.29, 0xe0dccf, x, h + 0.07, s * z * 0.28, 0, a); if (t < 0.2) continue; k.box(0.5, 0.08, 0.48, 0x2c3034, x, 0.5, s * out, 0, a); k.box(0.48, 0.62, 0.07, 0x2c3034, x, 0.92, s * (out + 0.24), 0, a); k.tube(0.04, 0.22, 0.44, 0x50565a, x, 0.24, s * out, 7); }
  },
  whiteboard(k, _d, seed) {
    k.box(2.5, 1.34, 0.04, 0x8a9094, 0, 1.8, 0.02); k.box(2.38, 1.22, 0.02, 0xc8ccc8, 0, 1.8, 0.045); k.box(1.6, 0.04, 0.09, 0x8a9094, 0, 1.12, 0.06);
    // Claims by month, climbing; the last bar runs off the top.
    for (let i = 0; i < 7; i++) { const h = 0.12 + i * i * 0.017 + ((seed * 7 + i * 0.3) % 1) * 0.06; k.box(0.13, h, 0.008, i > 5 ? 0xa8282c : 0x34589a, -0.9 + i * 0.2, 1.3 + h / 2, 0.06); } k.box(1.5, 0.014, 0.008, 0x1a1e24, -0.3, 1.29, 0.06); for (let i = 0; i < 4; i++) k.box(0.34 + ((seed * 5 + i * 0.4) % 1) * 0.24, 0.022, 0.008, 0x1a1e24, 0.86, 2.2 - i * 0.13, 0.06);
  },
  waterCooler(k) { k.tube(0.17, 0.19, 0.44, 0x7ab0cc, 0, 1.62, 0, 14, 0, 0, 0.35); k.tube(0.07, 0.17, 0.1, 0x7ab0cc, 0, 1.36, 0, 14, 0, 0, 0.35); k.box(0.42, 0.3, 0.02, 0x3a4448, 0, 1.12, 0.31); for (const s of [-1, 1]) k.box(0.06, 0.07, 0.08, s > 0 ? 0xb03a34 : 0x34589a, s * 0.09, 1.16, 0.34); k.tube(0.05, 0.05, 0.4, 0xd8dcd8, 0.35, 1.16, 0.1, 8); for (let i = 0; i < 3; i++) k.tube(0.035, 0.028, 0.09, 0xd8dcd8, 0.2 + i * 0.16, 0.05, 0.5 + (i % 2) * 0.2, 7, Math.PI / 2, i); },
  vending(k) {
    k.box(1.1, 1.95, 0.8, 0x7a2430, 0, 0.975, 0); k.box(0.72, 1.3, 0.02, 0xe8f0e0, -0.12, 1.2, 0.41, 0, 0, 0, 0.32); k.box(1, 0.2, 0.02, 0xffe0b0, 0, 1.84, 0.41, 0, 0, 0, 0.6); k.box(0.18, 0.5, 0.03, 0x1a1e22, 0.4, 1.25, 0.41); k.box(0.7, 0.2, 0.03, 0x14171a, -0.1, 0.32, 0.41);
    for (let r = 0; r < 4; r++) for (let i = 0; i < 5; i++) if ((r * 5 + i) % 7 !== 3) k.box(0.09, 0.2, 0.03, BULBS[(r + i * 2) % 5], -0.4 + i * 0.14, 0.7 + r * 0.31, 0.425, 0, 0, 0, 0.25);
  },
  buffet(k, d, seed) {
    const [w, h, z] = d.size ?? [4.6, 0.9, 1.1];
    k.box(w + 0.1, 0.04, z + 0.1, 0xe0dcd2, 0, h + 0.02, 0); for (const s of [-1, 1]) for (let i = 0; i < 12; i++) k.box(w / 12, 0.5 + (i % 2) * 0.05, 0.03, i % 2 ? 0xd4cfc4 : 0xc6c1b6, -w / 2 + (i + 0.5) * w / 12, h - 0.26, s * (z / 2 + 0.05));
    k.ball(0.26, 0x8a2838, -w * 0.32, h + 0.16, 0, 0, 1, 0.7, 1); k.tube(0.34, 0.34, 0.03, 0xb8bcb8, w * 0.1, h + 0.05, 0, 16); k.tube(0.26, 0.26, 0.16, 0xe8e0d4, w * 0.1, h + 0.14, 0, 16); k.box(0.2, 0.18, 0.2, 0x6a3a24, w * 0.1 + 0.14, h + 0.15, 0.14, 0, 0.8);
    for (let i = 0; i < 9; i++) { const x = -w / 2 + 0.3 + ((seed * 7 + i * 0.29) % 1) * (w - 0.6), zz = (((seed * 5 + i * 0.47) % 1) - 0.5) * z * 0.8; if (i % 3) k.tube(0.04, 0.03, 0.1, 0xc03a3a, x, h + 0.09, zz, 7, i % 4 ? 0 : Math.PI / 2); else k.tube(0.13, 0.1, 0.02, 0xd8d8d0, x, h + 0.05, zz, 12); }
  },
  streamer(k, d, seed) {
    if (!d.to) return;
    // Twisted crepe paper, sagging; one in three has let go and hangs from one end.
    const dx = d.to.x - d.x, dz = d.to.z - d.z, long = Math.hypot(dx, dz), n = Math.max(8, Math.round(long / 0.4)), turn = Math.atan2(dx, dz), fallen = seed > 0.66, tint = [[0xa82632, 0x2f6a4a], [0xc09a34, 0xa82632], [0x2f6a4a, 0xd8d0b8]][Math.floor(seed * 3)];
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n; if (fallen && t > 0.62) break; const sag = Math.cos(t * Math.PI) * (fallen ? -0.1 : 0.6) * Math.PI / long; k.box(0.13, 0.012, long / n + 0.03, tint[i % 2], dx * t, -Math.sin(t * Math.PI) * 0.6, dz * t, sag, turn, i * 0.55); }
    if (fallen) for (let i = 0; i < 5; i++) k.box(0.13, 0.36, 0.012, tint[i % 2], dx * 0.62, -0.72 - i * 0.34, dz * 0.62, 0, turn + i * 0.6);
  },
  deadTubes(k, d) { const [cols, , rows] = d.size ?? [3, 0, 2]; for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) { const x = (i - (cols - 1) / 2) * 4.4, z = (j - (rows - 1) / 2) * 4.4; k.box(1.3, 0.05, 0.62, 0x5a6062, x, -0.02, z); for (const s of [-1, 1]) k.box(1.2, 0.04, 0.05, 0xa8b0ae, x, -0.06, z + s * 0.15); } },
  brokenWindow(k, d, seed) {
    // A steel frame, teeth of glass left in the edges, and a blind hanging by one cord.
    const [w, h] = d.size ?? [3.84, 2, 0], tilt = (seed - 0.5) * 0.1;
    k.box(w, 0.06, 0.42, 0x3a4246, 0, 0.03, 0); for (const x of [-w / 2 + 0.03, 0, w / 2 - 0.03]) k.box(0.06, h, 0.1, 0x3a4246, x, h / 2, 0); k.box(w, 0.08, 0.12, 0x3a4246, 0, h - 0.18, 0);
    for (let i = 0; i < 16; i++) { const t = (seed * 9 + i * 0.37) % 1, x = -w / 2 + 0.1 + (i + 0.5) * (w - 0.2) / 16; if (t > 0.3) k.add(new THREE.ConeGeometry(0.05 + t * 0.07, 0.1 + t * 0.2, 3).scale(1, 1, 0.12), 0x9cc0c8, x, 0.1 + t * 0.09, 0, 0, 0, (t - 0.5) * 0.5, 0.3); }
    if (h > 1.5) for (let i = 0; i < 6; i++) k.box(w / 2 - 0.12, 0.012, 0.1, 0xb8b4a4, seed > 0.5 ? -w / 4 : w / 4, h - 0.26 - i * 0.065, 0.07, 0.5, 0, tilt * (i + 1) * 0.4);
  },
  // --- The snowed-in yard.
  snowCar(k, d, seed) {
    const c = d.color ?? 0x2f4458, white = 0xdfe8f2;
    k.box(1.84, 0.56, 4.36, c, 0, 0.62, 0); k.box(1.56, 0.5, 2.1, 0x10161c, 0, 1.13, -0.15); for (const z of [-1.18, -0.15, 0.86]) k.box(1.62, 0.52, 0.09, c, 0, 1.13, z);
    k.box(1.66, 0.16, 2.2, white, 0, 1.45, -0.15); k.box(1.7, 0.12, 1.1, white, 0, 0.95, 1.62, 0.05); k.box(1.7, 0.12, 0.86, white, 0, 0.95, -1.74); k.box(1.4, 0.5, 0.06, white, 0, 1.16, 0.98, -0.35);
    for (const s of [-1, 1]) for (const z of [-1.35, 1.35]) k.tube(0.32, 0.32, 0.22, 0x101214, s * 0.86, 0.32, z, 14, 0, Math.PI / 2);
    for (const s of [-1, 1]) { k.box(0.3, 0.14, 0.03, 0x8a2420, s * 0.68, 0.72, -2.19); k.box(0.32, 0.16, 0.03, 0xc8d0d0, s * 0.64, 0.72, 2.19); k.ball(0.5, white, s * 0.95, 0.02, 1.7 - seed * 3, 0, 0.8, 0.5, 2.2); } k.box(0.5, 0.12, 0.03, 0xd8d8c8, 0, 0.52, 2.2);
  },
  snowman(k, _d, seed) {
    const white = 0xd4dfec; k.ball(0.46, white, 0, 0.38, 0); k.ball(0.33, white, 0.02, 0.98, 0); k.ball(0.23, white, 0.05, 1.42, 0.03);
    k.add(new THREE.ConeGeometry(0.035, 0.26, 7), 0xd0691c, 0.05, 1.42, 0.34, Math.PI / 2); for (const s of [-1, 1]) { k.ball(0.03, 0x101214, 0.05 + s * 0.08, 1.49, 0.23); k.box(0.62, 0.03, 0.03, 0x3a2a1e, s * 0.55, 1.1 + s * 0.06, 0, 0, 0, s * 0.45); }
    k.box(0.09, 0.5, 0.02, 0x7a2430, 0.02, 0.98, 0.33, -0.12); k.tube(0.24, 0.24, 0.07, 0x7a2430, 0.04, 1.23, 0.02, 14); if (seed > 0.3) { k.tube(0.26, 0.26, 0.02, 0x17181a, 0.05, 1.6, 0.02, 14); k.tube(0.16, 0.16, 0.24, 0x17181a, 0.05, 1.72, 0.02, 14); }
  },
  yardLamp(k) { k.tube(0.06, 0.09, 5.1, 0x3a4246, 0, 2.55, 0, 8); k.tube(0.16, 0.2, 0.4, 0x3a4246, 0, 0.2, 0, 10); k.box(0.07, 0.07, 1.3, 0x3a4246, 0, 5.02, 0.6); k.ball(0.42, 0xdfe8f2, 0, 0, 0, 0, 1.2, 0.5, 1.2); },
  gateHut(k) {
    k.box(2, 1.1, 2, 0x55626a, 0, 0.55, 0); k.box(1.9, 1.2, 1.9, 0x0e1418, 0, 1.65, 0); for (const x of [-1, 1]) for (const z of [-1, 1]) k.box(0.12, 2.5, 0.12, 0x46525a, x * 0.95, 1.25, z * 0.95); for (const s of [-1, 1]) { k.box(2, 0.08, 0.1, 0x46525a, 0, 1.12, s * 0.97); k.box(0.1, 0.08, 2, 0x46525a, s * 0.97, 1.12, 0); }
    k.box(2, 0.2, 2, 0x46525a, 0, 2.35, 0); k.box(2.4, 0.1, 2.4, 0x3a444a, 0, 2.5, 0); k.box(2.3, 0.2, 2.3, 0xdfe8f2, 0, 2.63, 0); k.box(0.5, 0.36, 0.02, 0xffc070, 0.4, 1.7, 0.96, 0, 0, 0, 0.35);
    k.box(0.16, 1, 0.16, 0x8a2a2c, 0.2, 0.5, 1.5); for (let i = 0; i < 6; i++) k.box(0.1, 0.1, 0.5, i % 2 ? 0xd8d4c8 : 0xa82a2c, 0.2, 1.05 + i * 0.36, 1.6 + i * 0.2, -1.07);
  },
  ticketBooth(k) {
    // A gilt sentry box with glass on all sides; the blind is down on one.
    k.box(1.9, 1.05, 1.9, 0x6a2028, 0, 0.525, 0); k.box(2.06, 0.09, 2.06, 0xc09a4a, 0, 1.09, 0); k.box(2.04, 0.14, 2.04, 0x3a1a14, 0, 0.07, 0);
    for (const x of [-1, 1]) for (const z of [-1, 1]) { k.tube(0.07, 0.07, 1.3, 0xc09a4a, x * 0.88, 1.75, z * 0.88, 8); k.box(0.3, 0.7, 0.03, 0xb8923e, x * 0.5, 0.55, z * 0.96); k.box(0.03, 0.7, 0.3, 0xb8923e, x * 0.96, 0.55, z * 0.5); }
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2, s = Math.sin(a), c = Math.cos(a); k.box(1.6, 1.12, 0.03, i === 2 ? 0x8a7a58 : 0xffc878, s * 0.84, 1.72, c * 0.84, 0, a, 0, i === 2 ? 0 : 0.24); k.box(0.05, 1.2, 0.05, 0xc09a4a, s * 0.87, 1.72, c * 0.87); k.tube(0.19, 0.19, 0.04, 0x2a1a14, s * 0.89, 1.42, c * 0.89, 14, i % 2 ? 0 : Math.PI / 2, i % 2 ? Math.PI / 2 : 0); }
    // Someone is in there, or their coat is.
    k.box(0.5, 0.62, 0.02, 0x140a08, 0.26, 1.42, 0.862); k.ball(0.14, 0x140a08, 0.26, 1.86, 0.862, 0, 1, 1.2, 0.08);
    k.box(2.1, 0.3, 2.1, 0x6a2028, 0, 2.5, 0); k.box(2.2, 0.07, 2.2, 0xc09a4a, 0, 2.67, 0); k.add(new THREE.SphereGeometry(0.85, 12, 6, 0, TAU, 0, Math.PI / 2).scale(1, 0.6, 1), 0x9a7838, 0, 2.7, 0); k.ball(0.09, 0xffd890, 0, 3.27, 0, 1.4);
    for (let i = 0; i < 28; i++) { const side = Math.floor(i / 7), t = ((i % 7) - 3) * 0.31, a = side * Math.PI / 2; if (i % 9 !== 4) k.ball(0.035, 0xffd27a, Math.sin(a) * 1.08 + Math.cos(a) * t, 2.5, Math.cos(a) * 1.08 - Math.sin(a) * t, 1.5); }
  },
  vanity(k, _d, seed) {
    // Three-sided mirror in a frame of bulbs, half of them gone; a stool pushed back from it.
    k.box(1.36, 1.12, 0.05, 0x4a3324, 0, 1.44, -0.36); k.box(1.1, 0.88, 0.02, 0x9ab0bc, 0, 1.44, -0.325, 0, 0, 0, 0.16);
    for (const s of [-1, 1]) { k.box(0.5, 1, 0.04, 0x4a3324, s * 0.9, 1.4, -0.24, 0, -s * 0.5); k.box(0.38, 0.86, 0.02, 0x9ab0bc, s * 0.89, 1.4, -0.21, 0, -s * 0.5, 0, 0.12); for (let i = 0; i < 4; i++) k.ball(0.042, 0xffdca0, s * 0.62, 1.03 + i * 0.27, -0.3, (seed * 10 + i * 3 + s) % 5 > 2.4 ? 1.7 : 0.12); }
    for (let i = 0; i < 4; i++) k.ball(0.042, 0xffdca0, -0.42 + i * 0.28, 1.95, -0.3, (seed * 7 + i * 2) % 3 > 1 ? 1.7 : 0.12);
    for (let i = 0; i < 6; i++) { const t = (seed * 9 + i * 0.37) % 1; k.tube(0.04, 0.045, 0.07 + t * 0.12, [0xc8a0a0, 0x8a2430, 0xd8cfb8][i % 3], -0.95 + i * 0.36, 0.9 + t * 0.05, 0.12 + t * 0.2, 8); }
    k.box(0.34, 0.012, 0.24, 0x2a1a14, 0.5, 0.86, 0.12, 0, 0.4); k.ball(0.14, 0xa88448, -0.72, 0.98, -0.06, 0, 1, 0.8, 1); // a wig on its block
    k.tube(0.2, 0.2, 0.07, 0x7a2430, seed * 0.5, 0.52, 1.0, 12); k.tube(0.03, 0.12, 0.5, 0x6a6e70, seed * 0.5, 0.25, 1.0, 7);
  },
  filmProjector(k) {
    // Faces +z: lamp house at the back, film path in the middle, a reel above and one below.
    k.tube(0.1, 0.26, 0.9, 0x2a2f30, 0, 0.45, 0, 10); k.box(0.42, 0.62, 0.62, 0x39423f, 0, 1.2, -0.36); k.box(0.3, 0.5, 0.42, 0x4a5450, 0, 1.24, 0.16); k.tube(0.09, 0.11, 0.42, 0x15181a, 0, 1.3, 0.55, 12, Math.PI / 2); k.tube(0.085, 0.085, 0.02, 0xdfe8ff, 0, 1.3, 0.77, 12, Math.PI / 2, 0, 1.6);
    for (const [y, z] of [[1.92, 0.08], [0.72, 0.34]] as const) for (const x of [-0.05, 0.05]) { k.tube(0.36, 0.36, 0.015, 0x9aa0a0, x + 0.16, y, z, 20, 0, Math.PI / 2); k.tube(0.26, 0.26, 0.05, 0x16100e, 0.16, y, z, 16, 0, Math.PI / 2); }
    k.box(0.02, 0.62, 0.03, 0x1c1410, 0.16, 1.5, 0.3, 0.12); k.tube(0.09, 0.09, 2, 0x5a5e5c, 0, 2.5, -0.42, 10); for (let i = 0; i < 3; i++) k.box(0.02, 0.05, 0.36, 0xffb060, 0.215, 1.04 + i * 0.13, -0.36, 0, 0, 0, 0.9); k.box(0.7, 0.05, 1.3, 0x23282a, 0, 0.03, 0);
  },
  movieScreen(k, d, _seed, group) {
    // The film never stopped: a chair in a pool of light. Now and then, for a frame or two, somebody is in it.
    const w = 13, h = 3.9, y = 2.45;
    k.box(w + 0.7, h + 0.6, 0.06, 0x100c0c, 0, y, 0.04);
    const picture = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uPower: { value: 0 } }, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: MOVIE }));
    picture.name = 'movie-picture'; picture.rotation.y = d.turn ?? 0; picture.position.set(Math.sin(d.turn ?? 0) * 0.09, y, Math.cos(d.turn ?? 0) * 0.09);
    const uniforms = (picture.material as THREE.ShaderMaterial).uniforms;
    picture.onBeforeRender = () => { uniforms.uTime.value = (performance.now() / 1000) % 600; uniforms.uPower.value = rides.power; };
    group.add(picture);
    if (!d.to) return;
    // The beam overhead, faint until the projector runs in earnest.
    const from = new THREE.Vector3(d.to.x - d.x, 1.95, d.to.z - d.z), to = new THREE.Vector3(Math.sin(d.turn ?? 0) * 0.3, y, 0), length = from.distanceTo(to);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 1.8, length, 24, 1, true).translate(0, -length / 2, 0).scale(1.9, 1, 1), new THREE.ShaderMaterial({ uniforms: { uPower: uniforms.uPower }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: 'varying float vT; varying vec3 vN; varying vec3 vV; void main(){ vT=uv.y; vec4 p=modelViewMatrix*vec4(position,1.0); vN=normalMatrix*normal; vV=-p.xyz; gl_Position=projectionMatrix*p; }',
      fragmentShader: 'uniform float uPower; varying float vT; varying vec3 vN; varying vec3 vV; void main(){ float a=(0.018+0.05*uPower)*pow(abs(dot(normalize(vN),normalize(vV))),1.5)*(0.35+0.65*vT*vT)*smoothstep(0.5,4.0,length(vV)); gl_FragColor=vec4(vec3(0.72,0.8,1.0)*a,a); }' }));
    beam.name = 'movie-beam'; beam.position.copy(from); beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), to.clone().sub(from).normalize()); beam.renderOrder = 5;
    group.add(beam);
  },
  curtain(k, d) {
    const [w, h] = d.size ?? [3, 4, 0], n = Math.max(4, Math.round(w / 0.17)), c = d.color ?? 0x7a1a26, dark = new THREE.Color(c).multiplyScalar(0.62).getHex();
    for (let i = 0; i < n; i++) k.box(w / n + 0.03, h - (i % 3) * 0.02, 0.1, i % 2 ? dark : c, -w / 2 + (i + 0.5) * w / n, h / 2 + 0.04, i % 2 ? 0.05 : -0.05);
    k.box(w, 0.12, 0.26, 0xb8923e, 0, 0.2, 0); k.box(w + 0.1, 0.34, 0.34, c, 0, h - 0.05, 0); k.box(w + 0.12, 0.07, 0.36, 0xb8923e, 0, h - 0.24, 0);
  },
  filmCans(k, d, seed) {
    // Flat round tins stacked along both long faces of a shelf.
    const [w, h, z] = d.size ?? [1, 2, 1], alongX = w >= z, long = alongX ? w : z, half = (alongX ? z : w) / 2, n = Math.max(2, Math.floor(long / 0.48));
    for (let shelf = 0; shelf * 0.6 + 0.45 < h; shelf++) for (const side of [-1, 1]) {
      const y = 0.25 + shelf * 0.6; if (alongX) k.box(long, 0.04, 0.3, 0x2c2a28, 0, y, side * (half + 0.12)); else k.box(0.3, 0.04, long, 0x2c2a28, side * (half + 0.12), y, 0);
      for (let i = 0; i < n; i++) { const t = (seed * 19 + i * 0.43 + shelf * 0.29 + side * 0.17 + 1) % 1, u = -long / 2 + (i + 0.5) * long / n, v = side * (half + 0.13), tins = Math.floor(t * 5); for (let j = 0; j < tins; j++) k.tube(0.19, 0.19, 0.055, [0x9aa0a0, 0x7a8286, 0xa8925a][(i + j) % 3], alongX ? u + j * 0.01 : v, y + 0.055 + j * 0.065, alongX ? v : u, 12); }
    }
  },
  settee(k, d) {
    // Buttoned plush, back towards -z; a square one is the round island seat of a grand lounge.
    const [w, h, z] = d.size ?? [2.4, 0.95, 1], c = d.color ?? 0x7a1f2a, dark = new THREE.Color(c).multiplyScalar(0.7).getHex();
    if (w === z) {
      k.tube(w / 2, w / 2 - 0.08, 0.34, c, 0, 0.32, 0, 24); k.tube(w / 2 - 0.05, w / 2 - 0.05, 0.16, 0x2a1710, 0, 0.09, 0, 24); k.tube(0.42, 0.68, h - 0.46, dark, 0, h / 2 + 0.23, 0, 20); k.tube(0.5, 0.5, 0.08, 0xb8923e, 0, h, 0, 20);
      for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; k.box(0.03, 0.36, 0.03, dark, Math.sin(a) * (w / 2), 0.32, Math.cos(a) * (w / 2)); k.ball(0.03, 0xb8923e, Math.sin(a) * 0.58, 0.72, Math.cos(a) * 0.58); }
      return;
    }
    const n = Math.max(2, Math.round(w / 0.72)), step = (w - 0.36) / n;
    k.box(w, 0.14, z - 0.1, 0x2a1710, 0, 0.14, 0); k.box(w - 0.1, h - 0.24, 0.24, dark, 0, h / 2 + 0.1, -z / 2 + 0.13); k.box(w, 0.07, 0.3, 0x5a3420, 0, h, -z / 2 + 0.14);
    for (let i = 0; i < n; i++) { const x = -w / 2 + 0.18 + (i + 0.5) * step; k.box(step - 0.03, 0.22, z - 0.34, c, x, 0.36, 0.1, -0.03); k.box(step - 0.04, h - 0.52, 0.1, c, x, h / 2 + 0.2, -z / 2 + 0.28, -0.1); k.ball(0.022, 0xb8923e, x, h / 2 + 0.22, -z / 2 + 0.34); }
    for (const s of [-1, 1]) { k.box(0.17, 0.46, z, dark, s * (w / 2 - 0.085), 0.42, 0); k.tube(0.11, 0.11, z, 0x5a3420, s * (w / 2 - 0.085), 0.68, 0, 10, Math.PI / 2); for (const v of [-1, 1]) k.tube(0.04, 0.03, 0.1, 0x1c100a, s * (w / 2 - 0.12), 0.05, v * (z / 2 - 0.12), 7); }
  },
  backdrop(k, d, seed) {
    // A painted flat: night hills on one side, a drawing-room wall on the other, bare battens showing at the edge.
    const [w, h, z] = d.size ?? [4, 3.4, 0.2], front = z / 2 + 0.012, sky = [0x2c4258, 0x4a3a58, 0x5a4634][Math.floor(seed * 3)];
    k.box(w - 0.12, h - 0.14, 0.012, sky, 0, h / 2, front); k.add(new THREE.CircleGeometry(0.34, 22), 0xd8cfae, w * 0.22, h * 0.72, front + 0.012);
    for (let i = 0; i < 5; i++) { const t = (seed * 7 + i * 0.37) % 1, r = 0.7 + t * 0.5; k.add(new THREE.CircleGeometry(r, 18, 0, Math.PI), [0x24382e, 0x31483a, 0x1c2c28][i % 3], Math.max(-w / 2 + r + 0.08, Math.min(w / 2 - r - 0.08, -w / 2 + (i + 0.5) * w / 5)), 0.1, front + 0.014 + i * 0.004); }
    for (let i = 0; i < 9; i++) k.box(0.05, 0.05, 0.006, 0xd8cfae, -w * 0.42 + i * w * 0.1, h * (0.62 + ((seed * 13 + i * 0.41) % 1) * 0.3), front + 0.012, 0, 0, 0.78);
    k.box(w - 0.12, h - 0.14, 0.012, 0x8a7858, 0, h / 2, -front); for (let i = 0; i < Math.round(w / 0.6); i++) k.box(0.16, h - 1.2, 0.008, 0x74603e, -w / 2 + 0.36 + i * 0.6, h / 2 + 0.45, -front - 0.01);
    k.box(w - 0.12, 0.08, 0.03, 0x4a3420, 0, 1.02, -front - 0.012); k.box(0.92, 1.3, 0.02, 0x3a2818, 0, h * 0.62, -front - 0.014); k.box(0.74, 1.12, 0.02, 0x9ab0c0, 0, h * 0.62, -front - 0.022);
    for (const s of [-1, 1]) k.box(0.07, 0.07, 0.9, 0x6a5236, s * w * 0.3, 0.05, -front - 0.4);
  },
  rain(_k, d, _seed, group) {
    // Thin streaks over an open yard, all in one draw; the shader does the falling.
    const [w, h, z] = d.size ?? [10, 9, 10], n = Math.min(260, Math.round(w * z * 0.8)), at = new Float32Array(n * 6), phase = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { const x = (hash01(`rain-x:${d.x}:${i}`) - 0.5) * w, y = hash01(`rain-y:${i}`), v = (hash01(`rain-z:${d.z}:${i}`) - 0.5) * z; at.set([x, 0, v, x + 0.02, 0, v], i * 6); phase.set([y, 0, y, 1], i * 4); }
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(at, 3)); geometry.setAttribute('fall', new THREE.BufferAttribute(phase, 2)); geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, h / 2, 0), Math.hypot(w, h, z) / 2);
    const rain = new THREE.LineSegments(geometry, new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uHeight: { value: h } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'uniform float uTime; uniform float uHeight; attribute vec2 fall; varying float vA; void main(){ vec3 p=position; float y=fract(fall.x-uTime*(1.0+fall.x*0.25)); p.y=y*uHeight+fall.y*0.42; vec4 m=modelViewMatrix*vec4(p,1.0); vA=(0.3+0.7*fall.y)*smoothstep(26.0,5.0,-m.z); gl_Position=projectionMatrix*m; }',
      fragmentShader: 'varying float vA; void main(){ gl_FragColor=vec4(vec3(0.5,0.6,0.75)*0.2*vA,vA); }' }));
    const time = (rain.material as THREE.ShaderMaterial).uniforms.uTime;
    rain.name = 'rain'; rain.renderOrder = 6; rain.onBeforeRender = () => { time.value = (performance.now() / 1000) % 1000; };
    group.add(rain);
  },
  dustbins(k, _d, seed) {
    for (const s of [-1, 1]) { const x = s * 0.47, lid = s > 0 ? 0.12 : 0; k.tube(0.4, 0.34, 0.95, 0x6a7274, x, 0.48, 0, 14); for (const y of [0.3, 0.7]) k.tube(0.41, 0.4, 0.04, 0x83898a, x, y, 0, 14); k.tube(0.1, 0.44, 0.1, 0x787f80, x + lid, 1.02, 0, 14, 0, lid * 2.4); }
    k.ball(0.32, 0x15171a, 0.1, 0.24, 0.62, 0, 1.2, 0.8, 1); k.ball(0.24, 0x1b1d20, -0.55, 0.18, 0.6 + seed * 0.1, 0, 1, 0.8, 1); k.box(0.5, 0.02, 0.36, 0x8a7a58, 0.75, 0.02, 0.66, 0, seed * 4);
  },
  boiler(k) {
    // Faces +z. The door is ajar and there is a fire behind it.
    k.tube(1.02, 1.02, 2.1, 0x5a4a42, 0, 1.45, 0, 20, Math.PI / 2); for (const z of [-0.8, 0, 0.8]) k.add(new THREE.TorusGeometry(1.03, 0.04, 6, 24), 0x2c2624, 0, 1.45, z); k.box(1.9, 0.5, 2.1, 0x3a3432, 0, 0.25, 0);
    k.tube(0.52, 0.52, 0.06, 0xff6a1e, 0, 1.2, 1.07, 18, Math.PI / 2, 0, 1.1); for (let i = 0; i < 5; i++) k.box(0.05, 0.9, 0.05, 0x1c1614, -0.34 + i * 0.17, 1.2, 1.11); k.tube(0.56, 0.56, 0.07, 0x2c2624, 0.68, 1.2, 1.36, 18, Math.PI / 2, 0.0);
    k.tube(0.16, 0.16, 0.05, 0xe8dcc0, -0.5, 2.0, 1.08, 14, Math.PI / 2); k.tube(0.2, 0.2, 3.2, 0x4a403a, 0, 4, -0.6, 12); for (const s of [-1, 1]) k.tube(0.08, 0.08, 3.4, 0x7a5236, s * 0.75, 3.9, 0.4, 8);
  },
};
function figureBust(k: Kit) { k.tube(0.24, 0.32, 0.5, 0x7a2a5a, 0, 1.38, 0.84, 10); k.ball(0.15, 0xd8b898, 0, 1.76, 0.86, 0, 0.9, 1.15, 0.9); k.ball(0.18, 0xb8862c, 0, 1.86, 0.83, 0, 1.05, 0.7, 1); for (const s of [-1, 1]) k.ball(0.02, 0xfff0d0, s * 0.055, 1.78, 1, 2); }

/** Signs share the static dressing mesh. The lettering is a decal on a solid,
 * edged backboard, with the supporting structure visible from behind as well. */
function signBoard(kit: Kit, mount: SignMount, height: number) {
  const {sign,rail,postY} = mount, {x,y,z} = sign.position;
  kit.frame.makeRotationY(FACING[sign.facing]).setPosition(x,y,z);
  const neon = sign.style === 'neon', small = sign.width < 1;
  const lip = small ? .015 : .045, w = sign.width + 2*lip, h = height + 2*lip;
  const depth = small ? .045 : neon ? .16 : .1;
  const trim = neon ? 0x646068 : sign.style === 'plate' ? 0x967343 : 0x5a4231;
  if (rail) {
    const span = rail[1]-rail[0], mid = (rail[0]+rail[1])/2;
    kit.box(span,h*.72,.19,0x35373b,mid,0,-.065);
    for (const side of [-1,1]) {
      kit.box(span,.055,.22,trim,mid,side*h*.35,-.065);
      kit.box(.14,h+.17,.09,0x24272d,mid+side*(span/2-.08),0,.039);
    }
  }
  if (sign.id === 'sign-gate') {
    for (const side of [-1,1]) {
      kit.box(.24,y,.28,0x8f3634,side*(w/2+.22),-y/2,-.13);
      kit.box(.38,.5,.4,0x423735,side*(w/2+.22),.25-y,-.13);
    }
  }
  if (postY !== undefined) {
    for (const side of [-1,1]) {
      const u = side*w*.35;
      kit.box(.085,Math.abs(y-postY)+.06,.095,0x3c4243,u,(postY-y)/2,0);
      kit.box(.22,.12,.18,trim,u,postY-y,0);
    }
  }
  kit.box(w,h,depth+.012,neon ? 0x161e25 : 0x382b24,0,0,depth/2-.006);
  for (const side of [-1,1]) {
    kit.box(w,lip,depth+.01,trim,0,side*(h-lip)/2,depth/2);
    kit.box(lip,h-2*lip,depth+.01,trim,side*(w-lip)/2,0,depth/2);
    if(neon) kit.box(w-.14,.012,.014,sign.color,0,side*(h/2-lip*.6),depth+.01,0,0,0,.65);
  }
  return depth + .006;
}


const ROWS = 16;

/** All signs of one kind share an atlas: one texture, one draw call. */
function signAtlas(kit: Kit, signs: SignMount[], neon: boolean): THREE.Mesh | undefined {
  if (!signs.length) return undefined;
  const width = 1024, row = 64, columns = Math.ceil(signs.length / ROWS), cell = width / columns;
  const rows = Math.ceil(signs.length / columns);
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = row * rows;
  const ctx = canvas.getContext('2d')!;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const planes: THREE.BufferGeometry[] = [];
  signs.forEach((mount, i) => {
    const s = mount.sign;
    const cx = (i % columns) * cell, cy = Math.floor(i / columns) * row, css = `#${s.color.toString(16).padStart(6, '0')}`;
    const font = s.style === 'neon' ? 'italic 700 44px "Brush Script MT","Segoe Script",cursive' : s.style === 'plate' ? '700 46px Georgia,serif' : '700 38px "Rockwell","Courier New",serif';
    ctx.font = font;
    const used = Math.min(cell - 8, ctx.measureText(s.text).width + 44);
    const left = cx + (cell - used) / 2;
    if (s.style !== 'neon') { ctx.fillStyle = s.style === 'plate' ? '#2a1a10' : '#4a2620'; ctx.fillRect(left, cy + 1, used, row - 2); ctx.strokeStyle = css; ctx.lineWidth = 3; ctx.strokeRect(left + 4, cy + 5, used - 8, row - 10); }
    ctx.fillStyle = css;
    if (s.style === 'neon') { ctx.shadowColor = css; ctx.shadowBlur = 12; ctx.fillText(s.text, cx + cell / 2, cy + row / 2 + 2, used - 30); ctx.shadowBlur = 3; ctx.fillStyle = '#fff6ec'; ctx.globalAlpha = 0.3; }
    ctx.fillText(s.text, cx + cell / 2, cy + row / 2 + 2, used - 30);
    ctx.globalAlpha = 1; ctx.shadowBlur = 0;
    // Keep short names inside their fascia, especially above a second marquee.
    const height = Math.min(s.width * row / used, s.id === 'sign-orpheum' ? .79 : 1.15);
    const plane = new THREE.PlaneGeometry(s.width, height), uv = plane.getAttribute('uv') as THREE.BufferAttribute;
    for (let v = 0; v < uv.count; v++) uv.setXY(v, (left + uv.getX(v) * used) / width, 1 - (cy + (1 - uv.getY(v)) * row) / canvas.height);
    const offset = signBoard(kit,mount,height);
    plane.translate(0,0,offset).rotateY(FACING[s.facing]).translate(s.position.x, s.position.y, s.position.z);
    planes.push(plane);
  });
  const geometry = mergeGeometries(planes, false);
  for (const p of planes) p.dispose();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const material = neon
    ? new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffffff })
    : new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.12, roughness: 0.8 });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = neon ? 'signs:neon' : 'signs:painted';
  if (neon) mesh.renderOrder = 3;
  return mesh;
}

/** One pivot per movable furnishing. The bulk of the set stays merged. */
export function movableProp(kind: 'door' | 'mannequin' | 'tricycle' | 'carousel', seed = 0.5, color?: number) {
  const kit = new Kit(), moving = new THREE.Group();
  DRAW[kind](kit, { kind, x: 0, z: 0, color }, seed, moving);
  const prop = kit.build('legend:' + kind);
  if (moving.children.length) prop.add(...moving.children.slice());
  return prop;
}

export function dressPlace(group: THREE.Group, map: GrayboxMap, headers?: MapBox[]) {
  const kit = new Kit();
  const surfaces = mountingSurfaces(map,headers);
  const mallCeilings = map.id === 'starfall-galleria' ? ceilingPlanes(map) : [];
  for (const [index, authored] of (map.decor ?? []).entries()) {
    let item = wallProp(authored, surfaces);
    if (!item) continue;
    if (map.id === 'sterling-house' && item.kind === 'streamer' && item.x < 11 * (map.layoutScale ?? 1)) continue;
    if (isHollowLane(map) && decorHere(item.kind)) continue;
    // Keep the sagging strings clear of storefront lettering. Suspend each end from the roof.
    if (mallCeilings.length && item.kind === 'lights' && item.to) {
      const ends = [item, item.to];
      const heights = ends.map(p => ceilingAt(mallCeilings, p.x, p.z) ?? 9);
      const height = Math.min(5.9, ...heights);
      item = { ...item, y: height };
      kit.frame.identity();
      for (const [i, end] of ends.entries()) {
        const drop = heights[i] - height;
        if (drop > 0) kit.box(0.024, drop, 0.024, 0x24262a, end.x, height + drop / 2, end.z);
      }
    }
    const y = (item.y ?? 0) + (item.onWall || item.kind === 'lights' || item.kind === 'streamer' ? 0 : groundAt(map, item.x, item.z)), scale = item.scale ?? 1;
    const frame = new THREE.Matrix4().compose(new THREE.Vector3(item.x, y, item.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), item.turn ?? 0), new THREE.Vector3(scale, scale, scale));
    if (item.kind === 'mannequin' || item.kind === 'door' || item.kind === 'tricycle') {
      const prop = movableProp(item.kind, hash01(`${map.id}:${item.kind}:${index}`), item.color);
      prop.applyMatrix4(frame);
      group.add(prop);
      continue;
    }
    const moving = new THREE.Group();
    kit.frame.copy(frame);
    DRAW[item.kind](kit, item, hash01(`${map.id}:${item.kind}:${index}`), moving);
    if (moving.children.length) { moving.position.set(item.x, y, item.z); group.add(moving); }
  }
  // Snow lies along the top of every hedge and garden wall.
  kit.frame.identity();
  for (const box of map.geometry) if ((map.id === 'grand-aspen' && box.id.startsWith('hedge')) || (map.id === 'sterling-house' && /^(yard|alley-baffle)-/.test(box.id))) kit.box(box.size.x + 0.12, 0.16, box.size.z + 0.12, 0xdfe8f2, box.position.x, box.position.y + box.size.y / 2 + 0.05, box.position.z);
  // Funhouse glass: every panel is framed in tube light, so the maze is corridors of glowing frames.
  let pane = 0;
  for (const box of map.geometry) {
    if (!box.id.startsWith('glass-')) continue;
    const { x, y, z } = box.position, along = box.size.x > box.size.z, long = along ? box.size.x : box.size.z, thick = along ? box.size.z : box.size.x;
    const tint = [0xff5ad0, 0x5ad8ff, 0xb88cff][pane++ % 3], panes = Math.max(1, Math.round(long / 1.7)), base = y - box.size.y / 2;
    for (const side of [-1, 1]) for (let i = 0; i <= panes; i++) {
      const u = -long / 2 + 0.05 + (long - 0.1) * i / panes, v = side * (thick / 2 + 0.02);
      kit.box(0.05, 2.7, 0.05, tint, x + (along ? u : v), base + 1.4, z + (along ? v : u), 0, 0, 0, 0.7);
      if (i < panes) for (const h of [0.08, 2.75]) { const m = u + (long - 0.1) / panes / 2; kit.box(along ? (long - 0.1) / panes : 0.05, 0.05, along ? 0.05 : (long - 0.1) / panes, tint, x + (along ? m : v), base + h, z + (along ? v : m), 0, 0, 0, 0.7); }
    }
  }
  const signs = (map.signs ?? []).map(s=>mountSign(s,surfaces)).filter((m): m is SignMount => !!m);
  dressLandmarks(kit,map,signs,group);
  dressPassages(kit,map,group,headers);
  if (map.id === 'sterling-house') dressSterling(kit,map,group);
  for (const neon of [true,false]) {
    const mesh = signAtlas(kit, signs.filter(m => (m.sign.style === 'neon') === neon), neon);
    if (mesh) group.add(mesh);
  }
  if (map.decor?.length || signs.length) group.add(kit.build('dressing'));
}
