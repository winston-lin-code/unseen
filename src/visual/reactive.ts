/**
 * What the reactive things of a place look like (shared/reactive.ts): indicators that blink, a television
 * that hisses, a window with somebody in it. Drawn from the snapshot and the server clock alone, so every
 * player, late ones too, sees the same moment. Four draw calls at rest for any number of them; two small
 * lights without shadows go to whatever is brightest and nearest. Nothing here changes what is solid.
 */
import * as THREE from 'three';
import { REACTIVE, findEntry, reactiveObjects, type ReactiveEntry, type ReactiveKind, type ReactiveObject } from '../../shared/reactive';
import type { MapId } from '../../shared/protocol';
import type { BurstOptions } from './effects';
import { hash01 } from './mapMood';
import { Kit } from './placeDressing';
import type { TextureLibrary } from './textures';

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const step = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Power coming back: a few false starts, then steady. */
const BACK_SECONDS = 1.7;
export function powerBack(since: number, seed: number): number {
  if (since >= BACK_SECONDS) return 1;
  return Math.sin(since * 31 + seed * 20) * Math.sin(since * 13 + seed * 9) > 0.25 - since * 0.5 ? 0.35 + 0.4 * since : 0.04;
}

/** 0..1: how bright or how far along a thing is, `t` seconds after it began and `left` seconds before it ends. */
export function reactiveLevel(kind: ReactiveKind, t: number, left: number, seed = 0): number {
  if (t < 0 || left <= 0) return 0;
  switch (kind) {
    case 'carAlarm': return t % 0.9 < 0.45 ? 1 : 0;
    case 'busHorn': return step(0, 0.08, t) * step(0, 0.25, left);
    // Down with a crash and a bounce, a pause, then hauled back up. 1 = shut.
    case 'garageDoor': return t < 0.38 ? (t / 0.38) ** 2 : Math.min(1, 1 - 0.14 * Math.abs(Math.sin((t - 0.38) * 11)) * Math.exp(-(t - 0.38) * 6)) * step(0, 2.4, left);
    case 'television': return step(0, 0.15, t) * step(0, 0.3, left) * (0.82 + 0.18 * Math.sin(t * 23 + Math.sin(t * 7.1) * 3));
    case 'mailbox': return Math.abs(Math.sin(t * 15)) * Math.exp(-t * 2.1);
    case 'pumpkin': return (1.15 * Math.exp(-((t - 0.35) ** 2) * 9) + step(0.5, 1, t) * (0.34 + 0.24 * Math.sin(t * 19 + seed * 9) * Math.sin(t * 6.3))) * step(0, 0.9, left);
    case 'streetlight': return step(0, 0.25, t) * step(0, 1.2, left);
    case 'window': return (t < 0.5 ? Number(Math.sin(t * 47) > 0.2) * 0.7 : 1) * step(0, 0.12, left);
    case 'doorbell': return 0.45 + 0.55 * Number(t % 0.9 < 0.5);
  }
}

const PANE = { idle: 1, loud: 2, voice: 3, window: 4, crack: 5, dead: 6 } as const;
const paneVertex = /* glsl */ `
attribute vec4 aLook; varying vec2 vUv; varying vec4 vLook; varying float vFar;
void main(){ vUv=uv; vLook=aLook; vec4 mv=modelViewMatrix*instanceMatrix*vec4(position,1.0); vFar=-mv.z; gl_Position=projectionMatrix*mv; }`;
/** One shader for every screen and pane. vLook: what it shows, how strongly, seed, width / height. */
const paneFragment = /* glsl */ `
uniform float uTime; uniform float uCalm; varying vec2 vUv; varying vec4 vLook; varying float vFar;
float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
float oval(vec2 p, vec2 c, vec2 r){ return 1.0-smoothstep(0.86,1.06,length((p-c)/r)); }
void main(){
  float mode=vLook.x, level=vLook.y, seed=vLook.z; vec2 p=vec2((vUv.x-0.5)*vLook.w,vUv.y-0.5);
  vec3 col=vec3(0.0); float a=1.0;
  if(mode<3.5){
    float f=uCalm>0.5?seed:floor(uTime*18.0)+seed*7.0;
    float snow=h(floor(vUv*vec2(96.0,68.0))+f), roll=smoothstep(0.16,0.0,abs(fract(vUv.y+uTime*0.13*(1.0-uCalm)+seed)-0.5));
    float v=mode<1.5 ? 0.10+0.07*snow+0.05*roll : 0.16+0.6*snow*snow+0.2*roll;
    if(mode>2.5){
      float talk=uCalm>0.5?0.5:0.35+0.65*abs(sin(uTime*9.0)*sin(uTime*3.7+1.0));
      float face=oval(p,vec2(0.0,0.03),vec2(0.25,0.37));
      float holes=max(oval(p,vec2(-0.1,0.11),vec2(0.05,0.045)),max(oval(p,vec2(0.1,0.11),vec2(0.05,0.045)),oval(p,vec2(0.0,-0.14),vec2(0.085,0.02+0.085*talk))));
      v=0.07+0.17*snow+face*(0.34+0.3*snow)*(0.7+0.3*talk); v*=1.0-0.94*holes;
    }
    v*=0.85+0.15*sin(vUv.y*210.0);
    vec2 e=smoothstep(vec2(0.0),vec2(0.07),vUv)*smoothstep(vec2(0.0),vec2(0.07),1.0-vUv);
    col=vec3(0.62,0.78,1.0)*v*level*(0.25+0.75*e.x*e.y);
  } else if(mode<4.5){
    float fold=0.5+0.5*sin(p.x*34.0+sin(p.x*9.0)*2.0), side=smoothstep(0.2,0.42,abs(vUv.x-0.5));
    vec3 room=mix(vec3(0.34,0.17,0.06),vec3(1.0,0.62,0.27),smoothstep(0.95,0.05,length(p-vec2(0.25,0.32))));
    col=room*mix(0.8,0.42+0.2*fold,side);
    // Somebody is standing in there, quite still.
    float x=(0.3+0.45*seed)*(seed>0.5?0.5:-0.5)*vLook.w*0.5, who=max(oval(p,vec2(x,0.16),vec2(0.13,0.185)),max(oval(p,vec2(x,-0.02),vec2(0.06,0.12)),oval(p,vec2(x,-0.56),vec2(0.34,0.56))));
    col*=1.0-0.95*who;
    float bar=max(smoothstep(0.022,0.014,abs(p.x)),smoothstep(0.022,0.014,abs(abs(p.x)-vLook.w*0.49))); col*=1.0-0.9*bar;
    a=level;
  } else if(mode<5.5){
    vec2 q=p-vec2((seed-0.5)*0.5*vLook.w,0.05); float r=length(q), ang=atan(q.y,q.x), n=13.0, k=floor((ang+3.14159)/6.28318*n), w=fract((ang+3.14159)/6.28318*n);
    float bend=0.35*(h(vec2(k,seed*9.0))-0.5), edge=min(abs(w-0.5+bend),1.0);
    float ray=smoothstep(0.016,0.002,edge*6.28318/n*r)*smoothstep(0.35+0.6*h(vec2(k,3.0)),0.0,r-0.2);
    float ring=smoothstep(0.011,0.0,abs(r-(0.19+0.07*h(vec2(k,1.0))))) + smoothstep(0.009,0.0,abs(r-(0.34+0.08*h(vec2(k,2.0)))))*0.6;
    float hole=1.0-smoothstep(0.0,0.012,r-(0.1+0.13*abs(w-0.5)*2.0*h(vec2(k,5.0))-0.03));
    float line=clamp(ray+ring*0.7,0.0,1.0)*(1.0-hole);
    float rim=max(smoothstep(0.035,0.027,0.5-abs(p.y)),smoothstep(0.035,0.027,vLook.w*0.5-abs(p.x)));
    // The map's glass is clear: a dark room and a frame, or the hole would sit on bare siding.
    col=mix(vec3(0.02,0.03,0.045),vec3(0.62,0.72,0.8)*0.5,line)*(1.0-hole); col=mix(col,vec3(0.05,0.055,0.06),rim*(1.0-line)); a=max(max(0.86,hole),max(rim,line));
  } else { float r=length(p*vec2(1.0,1.2)); col=vec3(0.05)*smoothstep(0.03,0.0,abs(fract(atan(p.y,p.x)*2.2)-0.5)*r)*step(0.06,r); a=1.0; }
  col*=exp(-0.00009*vFar*vFar);
  gl_FragColor=vec4(col,a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

interface Fx { burst(p: { x: number; y: number; z: number }, count: number, color: number, opts: BurstOptions): void; puff(p: { x: number; y: number; z: number }, count: number, color: number, opts: BurstOptions): void }
interface Lamp { owner: number; slot: number; halo: THREE.Vector3; rest: THREE.Color; lit: THREE.Color }
interface View { object: ReactiveObject; seed: number; entry?: ReactiveEntry; out: boolean; backAt: number; pane: number; movers: number[]; lamps: Lamp[]; halos: THREE.Vector3[]; landed: number; level: number }

const SPARK: BurstOptions = { speed: 2.4, up: 0.9, life: 0.6, size: 0.022, gravity: 8, drag: 1.4, jitter: 0.06 };
const HALOS = 8, LIGHTS = 2, SLATS = 7;
const GLOW: Partial<Record<ReactiveKind, { color: number; light: number; reach: number; halo: number; alpha: number }>> = {
  carAlarm: { color: 0xff8a20, light: 13, reach: 9, halo: 1.5, alpha: 0.5 },
  busHorn: { color: 0xffe2b0, light: 15, reach: 12, halo: 1.8, alpha: 0.5 },
  television: { color: 0x9cc4ff, light: 5, reach: 7, halo: 1.5, alpha: 0.12 },
  window: { color: 0xffa04a, light: 5, reach: 7, halo: 3.4, alpha: 0.1 },
  pumpkin: { color: 0xff8422, light: 2.6, reach: 6, halo: 1.1, alpha: 0.26 },
  doorbell: { color: 0xffb45a, light: 1.2, reach: 3, halo: 0.5, alpha: 0.55 },
};

export class ReactiveVisuals {
  readonly root = new THREE.Group();
  private statics?: THREE.Group;
  private views: View[] = [];
  private readonly lamps: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>;
  private readonly movers: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>;
  private readonly panes: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly looks = new THREE.InstancedBufferAttribute(new Float32Array(24 * 4), 4);
  private readonly halos: THREE.Sprite[] = [];
  private readonly lights: THREE.PointLight[] = [];
  private readonly wanting: View[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly tilt = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly c = new THREE.Color();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly right = new THREE.Vector3(1, 0, 0);

  constructor(textures: TextureLibrary, private readonly fx: Fx) {
    this.root.name = 'reactive';
    this.lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 32);
    this.movers = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.35 }), 24);
    this.panes = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uCalm: { value: 0 } }, vertexShader: paneVertex, fragmentShader: paneFragment,
      transparent: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }), 24);
    this.looks.setUsage(THREE.DynamicDrawUsage);
    this.panes.geometry.setAttribute('aLook', this.looks);
    for (const mesh of [this.lamps, this.movers, this.panes]) {
      mesh.count = 0; mesh.frustumCulled = false;
      mesh.setColorAt(0, this.c.setHex(0xffffff));
      this.root.add(mesh);
    }
    for (let i = 0; i < HALOS; i++) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: textures.glow(), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      sprite.visible = false; this.halos.push(sprite); this.root.add(sprite);
    }
    for (let i = 0; i < LIGHTS; i++) { const light = new THREE.PointLight(0xffffff, 0, 8, 1.8); this.lights.push(light); this.root.add(light); }
  }

  setMap(mapId: MapId) {
    this.statics?.removeFromParent();
    this.statics?.traverse((o) => { const mesh = o as THREE.Mesh; if (mesh.isMesh) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); } });
    const kit = new Kit();
    let lamps = 0, movers = 0, panes = 0;
    this.views = reactiveObjects(mapId).map((object, owner) => {
      const { kind, position, size, facing } = object, seed = hash01(object.id);
      const view: View = { object, seed, out: false, backAt: -9, pane: -1, movers: [], lamps: [], halos: [], landed: 0, level: 0 };
      const frame = kit.frame.makeRotationY(facing).setPosition(position.x, position.y, position.z);
      const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(frame);
      const lamp = (x: number, y: number, z: number, w: number, h: number, d: number, rest: number, lit: number, out = 0.1) => {
        const slot = lamps++;
        this.lamps.setMatrixAt(slot, this.m.compose(at(x, y, z), this.q.setFromAxisAngle(this.up, facing), this.s.set(w, h, d)));
        const l = { owner, slot, halo: at(x, y, z + Math.sign(z) * out), rest: new THREE.Color(rest), lit: new THREE.Color(lit).multiplyScalar(1.6) };
        this.lamps.setColorAt(slot, l.rest);
        view.lamps.push(l); view.halos.push(l.halo);
      };
      if (kind === 'carAlarm') {
        // Its length runs along the way it faces, whichever axis that is.
        const long = Math.max(size.x, size.z) / 2, wide = Math.min(size.x, size.z) / 2;
        for (const e of [1, -1]) for (const side of [-1, 1]) lamp(side * (wide - 0.17), 0.02, e * (long + 0.02), 0.26, 0.13, 0.06, 0x4a2008, 0xff9a30);
        view.halos = [view.lamps[0].halo, view.lamps[1].halo, view.lamps[2].halo, view.lamps[3].halo];
      } else if (kind === 'busHorn') view.halos = [-1, 1].map((s) => at(s * 0.72, 0.98 - position.y, 1.62));
      else if (kind === 'television') {
        const [w, h, d] = [size.x, size.y, size.z];
        kit.box(w, h, d * 0.62, 0x2c2622, 0, 0, 0.06); kit.box(w * 0.72, h * 0.72, d * 0.4, 0x1c1917, 0, -0.02, -0.16); kit.box(w * 0.78, h * 0.86, 0.02, 0x0c0d0e, -0.06, 0, 0.215);
        for (const y of [0.13, 0.03]) kit.tube(0.028, 0.028, 0.03, 0x8a8478, w / 2 - 0.07, y, 0.222, 10, Math.PI / 2); kit.box(0.07, 0.13, 0.01, 0x15130f, w / 2 - 0.07, -0.13, 0.217);
        for (const s of [-1, 1]) kit.tube(0.006, 0.006, 0.5, 0x9a9ea2, s * 0.13, h / 2 + 0.22, 0, 5, 0, -s * 0.5);
        view.pane = panes++; view.halos = [at(-0.06, 0, 0.3)];
      } else if (kind === 'window') { view.pane = panes++; view.halos = [at(0, 0, 0.3)]; }
      else if (kind === 'doorbell') { kit.box(0.1, 0.19, 0.035, 0x8a6f3a, 0, 0, 0); lamp(0, 0, 0.022, 0.045, 0.045, 0.02, 0x9a5a1c, 0xffc070, 0.04); }
      else if (kind === 'mailbox') {
        kit.box(0.4, 0.26, 0.15, 0x3c4a54, 0, 0, 0); kit.box(0.3, 0.2, 0.012, 0x2c363e, 0, -0.015, 0.078); kit.box(0.34, 0.012, 0.03, 0x9a9ea2, 0, -0.145, 0.05); kit.box(0.2, 0.13, 0.01, 0xd8cfb4, 0.05, 0.13, 0.03, 0.2, 0, 0.12);
        view.movers.push(movers++);
      } else if (kind === 'garageDoor') for (let i = 0; i < SLATS; i++) view.movers.push(movers++);
      else if (kind === 'pumpkin') view.halos = [at(0, 0.02, 0.24)];
      return view;
    });
    this.statics = kit.build('reactive-things');
    this.root.add(this.statics);
    this.lamps.count = lamps; this.movers.count = movers; this.panes.count = panes;
    for (const mesh of [this.lamps, this.movers, this.panes]) mesh.visible = mesh.count > 0;
    for (const view of this.views) { this.pose(view, 0); this.look(view, 0, 0); }
    this.flush();
  }

  /** `entries` of the latest snapshot, or nothing between rounds. */
  sync(entries: readonly ReactiveEntry[] | undefined, serverNow: number) {
    for (const view of this.views) {
      const entry = findEntry(entries, view.object.id), out = entry?.state === 'out';
      if (view.out && !out) view.backAt = serverNow;
      if (entry?.state === 'broken' && view.entry?.state !== 'broken' && serverNow - entry.startedAt < 1500 && view.object.kind === 'television') this.fx.burst(view.object.position, 14, 0xffd9a0, SPARK);
      view.out = out; view.entry = entry;
    }
  }

  /** How far the map light at this point is knocked out (0 = untouched): a streetlight rules the lamp it carries. */
  lightDim(at: { x: number; z: number }): number {
    let dim = 0;
    for (const v of this.views) if (v.object.kind === 'streetlight' && Math.hypot(v.object.position.x - at.x, v.object.position.z - at.z) < 2) dim = Math.max(dim, v.level);
    return dim;
  }

  update(time: number, serverNow: number, camera: THREE.Vector3, reducedMotion: boolean) {
    if (!this.views.length) return;
    this.panes.material.uniforms.uTime.value = time % 1000;
    this.panes.material.uniforms.uCalm.value = reducedMotion ? 1 : 0;
    this.wanting.length = 0;
    for (const view of this.views) {
      const { entry, object } = view, kind = object.kind;
      const t = entry ? (serverNow - entry.startedAt) / 1000 : 0, left = entry ? (entry.endsAt - serverNow) / 1000 : 0;
      const acting = entry?.state === 'on' || entry?.state === 'voice';
      view.level = acting ? reactiveLevel(kind, t, left, view.seed) : 0;
      // Nothing here may strobe for somebody who asked for calm.
      if (reducedMotion && view.level > 0 && (kind === 'carAlarm' || kind === 'television' || kind === 'pumpkin')) view.level = kind === 'pumpkin' ? 0.5 : 0.8;
      const power = view.out ? 0 : powerBack((serverNow - view.backAt) / 1000, view.seed);
      if (kind === 'streetlight' && acting && view.landed !== entry!.startedAt) {
        view.landed = entry!.startedAt;
        if (t < 1.5) this.fx.burst(object.position, 9, 0xffc890, SPARK);
      }
      if (kind === 'garageDoor' && acting && view.landed !== entry!.startedAt && t > 0.38) {
        view.landed = entry!.startedAt;
        if (t < 1.5) this.fx.puff({ x: object.position.x, y: object.position.y - 1, z: object.position.z }, 7, 0x4a463e, { speed: 0.9, up: 0.25, life: 1.2, size: 0.28, gravity: 0.1, drag: 2, jitter: 0.7, alpha: 0.25, grow: 1.6 });
      }
      this.pose(view, view.level);
      this.look(view, view.level, power);
      if (view.level > 0.03 && GLOW[kind]) this.wanting.push(view);
    }
    this.flush();
    this.shine(camera);
  }

  private pose(view: View, level: number) {
    const { kind, position, size, facing } = view.object;
    if (!view.movers.length) return;
    this.q.setFromAxisAngle(this.up, facing);
    const sin = Math.sin(facing), cos = Math.cos(facing);
    if (kind === 'mailbox') {
      // The lid is hinged at the top back edge.
      const a = -0.1 - level * 1.05, reach = 0.085, y = 0.135 - Math.sin(a) * reach, z = -0.075 + Math.cos(a) * reach;
      this.q.multiply(this.tilt.setFromAxisAngle(this.right, a));
      this.movers.setMatrixAt(view.movers[0], this.m.compose(this.p.set(position.x + sin * z, position.y + y, position.z + cos * z), this.q, this.s.set(0.43, 0.022, 0.19)));
      this.movers.setColorAt(view.movers[0], this.c.setHex(0x4c5c68));
      return;
    }
    const slat = size.y / SLATS, width = Math.max(size.x, size.z);
    view.movers.forEach((slot, i) => {
      // Slats come out of the roof one after another; the lowest leads.
      const drop = level * size.y - (SLATS - 1 - i) * slat, shown = clamp01(drop / slat);
      const y = position.y + size.y / 2 - Math.max(0, drop) + slat / 2 * shown;
      this.movers.setMatrixAt(slot, this.m.compose(this.p.set(position.x, y, position.z), this.q, this.s.set(width * Number(shown > 0), slat * 0.94 * shown, 0.05 * Number(shown > 0))));
      this.movers.setColorAt(slot, this.c.setHex(i % 2 ? 0x8b8578 : 0x7c776b));
    });
  }

  private look(view: View, level: number, power: number) {
    const { object, entry, seed } = view;
    for (const lamp of view.lamps) this.lamps.setColorAt(lamp.slot, this.c.copy(lamp.rest).multiplyScalar(REACTIVE[object.kind].powered && view.out ? 0.15 : 0.4 + 0.6 * power).lerp(lamp.lit, level));
    if (view.pane < 0) return;
    const tv = object.kind === 'television', broken = entry?.state === 'broken', speaking = entry?.state === 'voice' && level > 0;
    const mode = broken ? (tv ? PANE.dead : PANE.crack) : tv ? (speaking ? PANE.voice : level > 0 ? PANE.loud : PANE.idle) : PANE.window;
    const shown = tv || broken || level > 0;
    const w = tv ? object.size.x * 0.72 : Math.max(object.size.x, object.size.z), h = tv ? object.size.y * 0.78 : object.size.y, out = tv ? 0.228 : 0.045, dx = tv ? -0.06 : 0;
    const sin = Math.sin(object.facing), cos = Math.cos(object.facing);
    this.panes.setMatrixAt(view.pane, this.m.compose(this.p.set(object.position.x + sin * out + cos * dx, object.position.y, object.position.z + cos * out - sin * dx), this.q.setFromAxisAngle(this.up, object.facing), this.s.set(shown ? w : 0, shown ? h : 0, 1)));
    this.looks.setXYZW(view.pane, mode, tv ? (level > 0 ? level : power) : level, seed, w / h);
  }

  private flush() {
    for (const mesh of [this.lamps, this.movers, this.panes]) { mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; }
    this.looks.needsUpdate = true;
  }

  /** Halos and the few real lights go to what matters most from here. */
  private shine(camera: THREE.Vector3) {
    const far = (v: View) => Math.hypot(v.object.position.x - camera.x, v.object.position.z - camera.z);
    if (this.wanting.length > 1) this.wanting.sort((a, b) => far(a) - far(b));
    let halo = 0, light = 0;
    for (const view of this.wanting) {
      const glow = GLOW[view.object.kind]!, level = Math.min(1.2, view.level);
      for (const at of view.halos) {
        if (halo >= HALOS) break;
        const sprite = this.halos[halo++];
        sprite.visible = true; sprite.position.copy(at); sprite.scale.setScalar(glow.halo * (0.8 + 0.2 * level));
        sprite.material.color.setHex(glow.color); sprite.material.opacity = glow.alpha * level;
      }
      if (light < LIGHTS) {
        const l = this.lights[light++], { position: p, facing, size } = view.object, out = view.object.kind === 'carAlarm' ? 0 : 0.5;
        l.position.set(p.x + Math.sin(facing) * out, p.y + (view.object.kind === 'carAlarm' ? size.y / 2 + 0.9 : 0.1), p.z + Math.cos(facing) * out);
        if (view.object.kind === 'busHorn') l.position.set(p.x, p.y - 0.2, p.z + 2.2);
        l.color.setHex(glow.color); l.distance = glow.reach; l.intensity = glow.light * level;
      }
    }
    for (; halo < HALOS; halo++) this.halos[halo].visible = false;
    for (; light < LIGHTS; light++) this.lights[light].intensity = 0;
  }
}
