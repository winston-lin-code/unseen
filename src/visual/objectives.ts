/**
 * Objective visuals: ward anchors, blackout zones and revive progress rings.
 *
 * Budget: no lights at all (emissive meshes, additive sprites and two small shaders), geometry and
 * base materials shared, per-ward materials allocated only when a new ward id first appears, and a
 * fixed pool for blackouts and revive rings. `update` is allocation free.
 */
import * as THREE from 'three';
import type { BlackoutState, PlayerState, WardState } from '../../shared/protocol';
import type { TextureLibrary } from './textures';
import { createLanternModel } from './avatars';

/** Guttering flame strength for a dropped lantern: full, then dimming over its last 10 s. */
export function lanternGutter(gutterAt: number, serverNow: number, lifeMs = 10_000): number {
  const left = gutterAt - serverNow;
  if (left <= 0) return 0;
  return Math.max(0, Math.min(1, left / lifeMs));
}

// ---------------------------------------------------------------------------------------------
// Pure helpers (unit-tested)

/** 0..1: how strongly a point sits inside an active blackout (soft 1.5 m edge). */
export function blackoutStrengthAt(blackouts: readonly BlackoutState[] | undefined, x: number, z: number, serverNow: number): number {
  if (!blackouts) return 0;
  let strength = 0;
  for (const b of blackouts) {
    if (b.until <= serverNow) continue;
    const d = Math.hypot(b.position.x - x, b.position.z - z);
    if (d >= b.radius) continue;
    const edge = Math.min(1, (b.radius - d) / 1.5);
    // Fade out over the last 0.6 s so lights sputter back instead of snapping.
    const tail = Math.min(1, (b.until - serverNow) / 600);
    strength = Math.max(strength, edge * tail);
  }
  return strength;
}

export interface WardLook {
  /** Floor sigil brightness. */
  sigil: number;
  /** Bowl flame sprite opacity and scale. */
  flame: number;
  flameScale: number;
  /** Fog-free beacon halo + light pillar (reads from a distance) */
  beacon: number;
  /** Warmth 0 (cold, unlit) .. 1 (warm, lit). */
  warmth: number;
}

/** Target look for a ward; `progress` is the channel progress 0..1. Writes into `out` (no allocation). */
export function wardLook(lit: boolean, progress: number, pulse: number, out: WardLook = { sigil: 0, flame: 0, flameScale: 0, beacon: 0, warmth: 0 }): WardLook {
  const p = Math.max(0, Math.min(1, progress));
  if (lit) { out.sigil = 1; out.flame = 0.95; out.flameScale = 1.6; out.beacon = 1; out.warmth = 1; }
  else if (p > 0) { out.sigil = 0.45 + p * 0.5; out.flame = 0.35 + p * 0.55; out.flameScale = 0.7 + p * 0.8; out.beacon = p * 0.55; out.warmth = p; }
  else { out.sigil = 0.22 + pulse * 0.12; out.flame = 0.18 + pulse * 0.1; out.flameScale = 0.55; out.beacon = 0; out.warmth = 0; }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Shaders

const planeVertex = /* glsl */ `
varying vec2 vUv;
varying float vDist;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDist = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

/** Floor sigil: two rings, rune ticks, a rotating inner star and a progress arc. */
const sigilFragment = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uArcColor;
uniform float uIntensity;
uniform float uProgress;
uniform float uTime;
uniform float uRunes;
uniform float uFogged;
varying vec2 vUv;
varying float vDist;
const float PI = 3.14159265;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float band = smoothstep(0.035, 0.0, abs(r - 0.92)) + smoothstep(0.025, 0.0, abs(r - 0.62)) * uRunes;
  float ticks = uRunes * step(0.66, r) * step(r, 0.86) * smoothstep(0.08, 0.0, abs(fract((a + uTime * 0.05) * 9.0 / PI) - 0.5) - 0.38);
  float star = uRunes * smoothstep(0.03, 0.0, abs(r - 0.5 * (0.75 + 0.25 * cos(5.0 * (a - uTime * 0.12))))) * step(r, 0.6);
  float glow = smoothstep(0.7, 0.0, r) * 0.18 * uRunes;
  float sigil = (band + ticks * 0.8 + star * 0.7 + glow) * uIntensity;
  // Progress arc runs clockwise from the top.
  float t = fract((PI * 0.5 - a) / (2.0 * PI));
  float arc = step(t, uProgress) * step(0.0001, uProgress) * smoothstep(0.06, 0.0, abs(r - 0.78));
  vec3 col = uColor * sigil + uArcColor * arc * 1.6;
  float alpha = sigil + arc;
  // Unlit wards fade with distance like fog would; lit wards stay visible as beacons.
  float fade = mix(1.0, smoothstep(26.0, 6.0, vDist), uFogged);
  gl_FragColor = vec4(col * fade, alpha * fade);
}`;

/** Vertical beam (lit ward) and blackout boundary wall share this vertex shader. */
const wallVertex = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalV;
varying vec3 vView;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormalV = normalize(normalMatrix * normal);
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

const pillarFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
uniform float uTime;
varying vec2 vUv;
varying vec3 vNormalV;
varying vec3 vView;
void main() {
  float facing = abs(dot(normalize(vNormalV), normalize(vView)));
  float core = pow(facing, 1.6);
  float rise = smoothstep(1.0, 0.0, vUv.y) * smoothstep(0.0, 0.06, vUv.y);
  float motes = 0.75 + 0.25 * sin(vUv.y * 40.0 - uTime * 3.0 + vUv.x * 18.0);
  float a = core * rise * motes * uIntensity * 0.42;
  gl_FragColor = vec4(uColor * a, a);
}`;

const blackoutFragment = /* glsl */ `
uniform float uFade;
uniform float uTime;
varying vec2 vUv;
varying vec3 vNormalV;
uniform float uFront;
varying vec3 vView;
void main() {
  float rim = pow(1.0 - abs(dot(normalize(vNormalV), normalize(vView))), 1.5);
  float fall = pow(1.0 - vUv.y, 1.6);
  float swirl = 0.55 + 0.45 * sin(vUv.x * 75.0 + uTime * 2.2 + vUv.y * 9.0) * sin(vUv.x * 31.0 - uTime * 1.3);
  float a = min(0.95, (0.18 + rim * 0.5 + uFront * 0.55) * fall * swirl) * uFade;
  gl_FragColor = vec4(vec3(0.03, 0.0, 0.05), a);
}`;

const blackoutFloorFragment = /* glsl */ `
uniform float uFade;
uniform float uTime;
varying vec2 vUv;
varying float vDist;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float edge = smoothstep(0.84, 0.97, r) * smoothstep(1.0, 0.97, r);
  float inner = smoothstep(1.0, 0.3, r) * 0.35;
  float wobble = 0.8 + 0.2 * sin(atan(p.y, p.x) * 11.0 + uTime * 1.7);
  float a = (edge * 0.6 * wobble + inner) * uFade;
  gl_FragColor = vec4(vec3(0.02, 0.0, 0.04), a);
}`;

// ---------------------------------------------------------------------------------------------

/** Seconds for a blackout to reach its full radius. */
const BLACKOUT_SPREAD = 0.55;
const WARM = new THREE.Color(0xffb15e);
const COLD = new THREE.Color(0x63b3a8);
const ARC = new THREE.Color(0xffd79a);
const REVIVE = new THREE.Color(0x9fe8c6);

interface WardVisual {
  id: string;
  group: THREE.Group;
  sigil: THREE.ShaderMaterial;
  flame: THREE.SpriteMaterial;
  flameSprite: THREE.Sprite;
  beacon: THREE.SpriteMaterial;
  beaconSprite: THREE.Sprite;
  pillar: THREE.ShaderMaterial;
  pillarMesh: THREE.Mesh;
  bowl: THREE.MeshStandardMaterial;
  look: WardLook;
  lit: boolean;
  progress: number;
  stamp: number;
  seed: number;
  /** Seconds left of the snuff "flicker-death" and the kindle flare. */
  dying: number;
  flaring: number;
}

interface DroppedLanternVisual { group: THREE.Group; model: ReturnType<typeof createLanternModel>; glow: THREE.Sprite; glowMat: THREE.SpriteMaterial; gutterAt: number; seed: number; active: boolean }
const LANTERN_POOL = 6;

interface PingPillar { mesh: THREE.Mesh; material: THREE.ShaderMaterial; halo: THREE.Sprite; haloMat: THREE.SpriteMaterial; age: number }
const PING_SECONDS = 4;

interface BlackoutVisual { wall: THREE.Mesh; floor: THREE.Mesh; wallMat: THREE.ShaderMaterial; floorMat: THREE.ShaderMaterial; fade: number; target: number; id: string; radius: number; age: number }
interface ReviveRing { mesh: THREE.Mesh; material: THREE.ShaderMaterial }

const BLACKOUT_POOL = 3;
const REVIVE_POOL = 4;

export class ObjectiveVisuals {
  readonly root = new THREE.Group();
  private readonly wards = new Map<string, WardVisual>();
  private wardStamp = 0;
  private readonly blackouts: BlackoutVisual[] = [];
  private readonly revives: ReviveRing[] = [];
  private readonly pings: PingPillar[] = [];
  private readonly lanterns: DroppedLanternVisual[] = [];
  private readonly lanternOwned: Array<{ dispose(): void }> = [];
  private readonly scratchLook: WardLook = { sigil: 0, flame: 0, flameScale: 0, beacon: 0, warmth: 0 };

  private readonly floorPlane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private readonly pedestalGeo = new THREE.CylinderGeometry(0.2, 0.32, 0.9, 10);
  private readonly bowlGeo = new THREE.CylinderGeometry(0.4, 0.2, 0.2, 14, 1, true);
  private readonly pillarGeo = new THREE.CylinderGeometry(0.42, 0.55, 1, 16, 1, true).translate(0, 0.5, 0);
  private readonly wallGeo = new THREE.CylinderGeometry(1, 1, 1, 48, 1, true).translate(0, 0.5, 0);
  private readonly stone = new THREE.MeshStandardMaterial({ color: 0x3b3833, roughness: 0.92, metalness: 0.02 });
  private readonly sigilBase: THREE.ShaderMaterial;

  constructor(private readonly textures: TextureLibrary) {
    this.root.name = 'objectives';
    this.sigilBase = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color() }, uArcColor: { value: ARC.clone() }, uIntensity: { value: 0.3 },
        uProgress: { value: 0 }, uTime: { value: 0 }, uRunes: { value: 1 }, uFogged: { value: 1 },
      },
      vertexShader: planeVertex, fragmentShader: sigilFragment,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      polygonOffset: true, polygonOffsetFactor: -4,
    });
    for (let i = 0; i < BLACKOUT_POOL; i++) {
      const wallMat = new THREE.ShaderMaterial({
        uniforms: { uFade: { value: 0 }, uTime: { value: 0 }, uFront: { value: 0 } },
        vertexShader: wallVertex, fragmentShader: blackoutFragment,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
      });
      const floorMat = new THREE.ShaderMaterial({
        uniforms: { uFade: { value: 0 }, uTime: { value: 0 } },
        vertexShader: planeVertex, fragmentShader: blackoutFloorFragment,
        transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3,
      });
      const wall = new THREE.Mesh(this.wallGeo, wallMat);
      const floor = new THREE.Mesh(this.floorPlane, floorMat);
      wall.visible = floor.visible = false;
      wall.renderOrder = floor.renderOrder = 6;
      this.root.add(wall, floor);
      this.blackouts.push({ wall, floor, wallMat, floorMat, fade: 0, target: 0, id: '', radius: 1, age: 0 });
    }
    for (let i = 0; i < 2; i++) {
      const material = new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color(0xbfe4ff) }, uIntensity: { value: 0 }, uTime: { value: 0 } },
        vertexShader: wallVertex, fragmentShader: pillarFragment,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.pillarGeo, material);
      mesh.scale.set(1.3, 14, 1.3);
      mesh.visible = false;
      mesh.renderOrder = 7;
      const haloMat = new THREE.SpriteMaterial({ map: textures.glow(), color: 0xbfe4ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      const halo = new THREE.Sprite(haloMat);
      halo.scale.setScalar(4);
      halo.visible = false;
      this.root.add(mesh, halo);
      this.pings.push({ mesh, material, halo, haloMat, age: PING_SECONDS });
    }
    for (let i = 0; i < LANTERN_POOL; i++) {
      const model = createLanternModel(textures, this.lanternOwned);
      const group = new THREE.Group();
      model.group.rotation.z = 1.35; // lying on its side
      model.group.position.y = 0.07;
      const glowMat = new THREE.SpriteMaterial({ map: textures.glow(), color: 0xff9040, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      this.lanternOwned.push(glowMat);
      const glow = new THREE.Sprite(glowMat);
      glow.position.y = 0.25;
      glow.scale.setScalar(2.6);
      group.add(model.group, glow);
      group.visible = false;
      this.root.add(group);
      this.lanterns.push({ group, model, glow, glowMat, gutterAt: 0, seed: i * 0.37, active: false });
    }
    for (let i = 0; i < REVIVE_POOL; i++) {
      const material = this.sigilBase.clone();
      (material.uniforms.uColor.value as THREE.Color).copy(REVIVE);
      (material.uniforms.uArcColor.value as THREE.Color).copy(REVIVE);
      material.uniforms.uRunes.value = 0;
      material.uniforms.uFogged.value = 0;
      material.uniforms.uIntensity.value = 0.55;
      const mesh = new THREE.Mesh(this.floorPlane, material);
      mesh.scale.set(2.2, 1, 2.2);
      mesh.visible = false;
      mesh.renderOrder = 4;
      this.root.add(mesh);
      this.revives.push({ mesh, material });
    }
  }

  /** Drops every ward (map change); pools stay. */
  clear() {
    for (const ward of this.wards.values()) this.disposeWard(ward);
    this.wards.clear();
    for (const b of this.blackouts) { b.fade = 0; b.target = 0; b.id = ''; b.wall.visible = b.floor.visible = false; }
    for (const r of this.revives) r.mesh.visible = false;
    for (const p of this.pings) { p.age = PING_SECONDS; p.mesh.visible = p.halo.visible = false; }
    for (const v of this.lanterns) { v.active = false; v.group.visible = false; }
  }

  /** Syncs wards to the snapshot. Allocates only for ward ids not seen before. */
  syncWards(wards: readonly WardState[] | undefined, players: readonly PlayerState[], serverNow: number) {
    const stamp = ++this.wardStamp;
    if (wards) {
      for (const ward of wards) {
        let visual = this.wards.get(ward.id);
        if (!visual) { visual = this.createWard(ward); this.wards.set(ward.id, visual); }
        visual.group.position.set(ward.position.x, ward.position.y, ward.position.z);
        if (visual.stamp > 0 && visual.lit !== ward.lit) {
          if (ward.lit) visual.flaring = 1.1;
          else { visual.dying = 1.3; visual.look.beacon = 1.2; }
        }
        visual.lit = ward.lit;
        let progress = Number.isFinite(ward.progress) ? Math.max(0, Math.min(1, ward.progress)) : 0;
        for (const p of players) {
          const c = p.channel;
          if (c && c.kind === 'ward' && c.targetId === ward.id && c.endsAt > c.startedAt) {
            progress = Math.max(progress, Math.min(1, (serverNow - c.startedAt) / (c.endsAt - c.startedAt)));
          }
        }
        visual.progress = ward.lit ? 1 : progress;
        visual.stamp = stamp;
      }
    }
    for (const [id, visual] of this.wards) {
      if (visual.stamp === stamp) continue;
      this.disposeWard(visual);
      this.wards.delete(id);
    }
  }

  /** Blackout zones (pooled; extra zones beyond the pool are not drawn but still dim lights). */
  syncBlackouts(blackouts: readonly BlackoutState[] | undefined, serverNow: number) {
    for (const b of this.blackouts) b.target = 0;
    if (!blackouts) return;
    let slot = 0;
    for (const zone of blackouts) {
      if (zone.until <= serverNow || slot >= this.blackouts.length) continue;
      const visual = this.blackouts[slot++];
      if (visual.id !== zone.id) { visual.id = zone.id; visual.fade = 0; visual.age = 0; }
      visual.target = Math.min(1, (zone.until - serverNow) / 600);
      visual.wall.position.set(zone.position.x, 0, zone.position.z);
      visual.radius = zone.radius;
      visual.floor.position.set(zone.position.x, 0.035, zone.position.z);
    }
  }

  /** Dropped lanterns (pooled). */
  syncLanterns(list: ReadonlyArray<{ id: string; position: { x: number; y: number; z: number }; gutterAt: number }> | undefined) {
    let slot = 0;
    if (list) for (const l of list) {
      if (slot >= this.lanterns.length) break;
      const v = this.lanterns[slot++];
      v.group.position.set(l.position.x, l.position.y, l.position.z);
      v.gutterAt = l.gutterAt;
      v.active = true;
    }
    for (; slot < this.lanterns.length; slot++) { this.lanterns[slot].active = false; this.lanterns[slot].group.visible = false; }
  }

  /** Echo ping: a cold pillar of light at the Unseen's pinged position for 4 s. */
  showPing(position: { x: number; y: number; z: number }) {
    let slot = this.pings[0];
    for (const p of this.pings) if (p.age > slot.age) slot = p;
    slot.age = 0;
    slot.mesh.position.set(position.x, 0, position.z);
    slot.halo.position.set(position.x, 1.4, position.z);
    slot.mesh.visible = slot.halo.visible = true;
  }

  /** Revive rings under downed humans being revived. */
  syncRevives(players: readonly PlayerState[], serverNow: number) {
    let slot = 0;
    for (const p of players) {
      const c = p.channel;
      if (!c || c.kind !== 'revive' || slot >= this.revives.length) continue;
      let target: PlayerState | undefined;
      for (const q of players) if (q.id === c.targetId) { target = q; break; }
      if (!target) continue;
      const ring = this.revives[slot++];
      ring.mesh.position.set(target.position.x, target.position.y + 0.04, target.position.z);
      ring.material.uniforms.uProgress.value = c.endsAt > c.startedAt ? Math.max(0, Math.min(1, (serverNow - c.startedAt) / (c.endsAt - c.startedAt))) : 1;
      ring.mesh.visible = true;
    }
    for (; slot < this.revives.length; slot++) this.revives[slot].mesh.visible = false;
  }

  update(dt: number, time: number, reducedMotion: boolean, serverNow = Date.now()) {
    for (const v of this.lanterns) {
      if (!v.active) continue;
      const life = lanternGutter(v.gutterAt, serverNow);
      v.group.visible = life > 0;
      if (!v.group.visible) continue;
      // Sputter harder as it gutters; reduced motion just dims.
      const sputter = reducedMotion ? 1 : (life < 0.35 && Math.sin(time * 29 + v.seed * 50) > 0.4 ? 0.25 : 0.85 + 0.15 * Math.sin(time * 17 + v.seed * 9));
      const strength = (0.25 + 0.75 * life) * sputter;
      v.model.flame.opacity = 0.9 * strength;
      v.model.sprite.scale.setScalar(0.35 + 0.45 * life);
      v.model.glass.emissiveIntensity = 2.4 * strength;
      v.glowMat.opacity = 0.35 * strength;
    }
    const k = Math.min(1, dt * 5);
    for (const ward of this.wards.values()) {
      const pulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(time * 1.6 + ward.seed * 12);
      const target = wardLook(ward.lit, ward.progress, pulse, this.scratchLook);
      ward.dying = Math.max(0, ward.dying - dt);
      ward.flaring = Math.max(0, ward.flaring - dt);
      if (ward.flaring > 0) { target.beacon = 1 + ward.flaring * 1.2; target.flameScale += ward.flaring * 1.5; }
      const look = ward.look;
      look.sigil += (target.sigil - look.sigil) * k;
      look.flame += (target.flame - look.flame) * k;
      look.flameScale += (target.flameScale - look.flameScale) * k;
      look.beacon += (target.beacon - look.beacon) * Math.min(1, dt * 2.5);
      look.warmth += (target.warmth - look.warmth) * Math.min(1, dt * 3);

      let flicker = reducedMotion ? 1 : 0.88 + 0.12 * Math.sin(time * 17 + ward.seed * 40) * Math.sin(time * 7.3 + ward.seed * 9);
      // Snuffed: a violent stutter as the flame dies.
      if (ward.dying > 0) flicker *= reducedMotion ? ward.dying / 1.3 : (Math.sin(time * 53 + ward.seed * 7) > 0.1 ? 1.4 : 0.08) * (ward.dying / 1.3);
      const u = ward.sigil.uniforms;
      (u.uColor.value as THREE.Color).copy(COLD).lerp(WARM, look.warmth);
      u.uIntensity.value = look.sigil;
      u.uProgress.value = ward.lit ? 0 : ward.progress;
      u.uTime.value = reducedMotion ? 0 : time;
      u.uFogged.value = 1 - look.warmth;

      ward.flame.color.copy(COLD).lerp(WARM, look.warmth);
      ward.flame.opacity = look.flame * flicker;
      ward.flameSprite.scale.set(0.7 * look.flameScale, 0.95 * look.flameScale, 1);
      ward.bowl.emissive.copy(ward.flame.color);
      ward.bowl.emissiveIntensity = 0.25 + look.flame * 1.6 * flicker;

      ward.beacon.opacity = look.beacon * 0.55 * flicker;
      ward.beaconSprite.visible = look.beacon > 0.01;
      const beaconScale = 3.2 + look.beacon * 2.2;
      ward.beaconSprite.scale.set(beaconScale, beaconScale, 1);
      ward.pillar.uniforms.uIntensity.value = look.beacon;
      ward.pillar.uniforms.uTime.value = reducedMotion ? 0 : time;
      (ward.pillar.uniforms.uColor.value as THREE.Color).copy(ward.flame.color);
      ward.pillarMesh.visible = look.beacon > 0.01;
      // While channeling the beam rises with progress; lit wards reach full height.
      ward.pillarMesh.scale.set(1, 1.5 + 6.5 * (ward.lit ? 1 : ward.progress), 1);
    }
    for (const b of this.blackouts) {
      b.fade += (b.target - b.fade) * Math.min(1, dt * (b.target > b.fade ? 9 : 2));
      const visible = b.fade > 0.01;
      b.wall.visible = b.floor.visible = visible;
      if (!visible) continue;
      // The dark rolls outward from the Unseen rather than appearing everywhere at once.
      b.age += dt;
      const spread = reducedMotion ? 1 : 1 - (1 - Math.min(1, b.age / BLACKOUT_SPREAD)) ** 3;
      b.wall.scale.set(b.radius * spread, 3.4, b.radius * spread);
      b.floor.scale.set(b.radius * 2 * spread, 1, b.radius * 2 * spread);
      b.wallMat.uniforms.uFront.value = 1 - spread;
      b.wallMat.uniforms.uFade.value = b.fade;
      b.floorMat.uniforms.uFade.value = b.fade;
      b.wallMat.uniforms.uTime.value = reducedMotion ? 0 : time;
      b.floorMat.uniforms.uTime.value = reducedMotion ? 0 : time;
    }
    for (const r of this.revives) if (r.mesh.visible) r.material.uniforms.uTime.value = time;
    for (const p of this.pings) {
      if (!p.mesh.visible) continue;
      p.age += dt;
      const t = p.age / PING_SECONDS;
      const env = Math.min(1, p.age * 6) * (t > 0.75 ? (1 - t) / 0.25 : 1);
      p.material.uniforms.uIntensity.value = Math.max(0, env) * 1.6;
      p.material.uniforms.uTime.value = time;
      p.haloMat.opacity = Math.max(0, env) * (reducedMotion ? 0.5 : 0.4 + 0.15 * Math.sin(time * 6));
      if (t >= 1) p.mesh.visible = p.halo.visible = false;
    }
  }

  private createWard(ward: WardState): WardVisual {
    const group = new THREE.Group();
    group.name = `ward-${ward.id}`;
    const pedestal = new THREE.Mesh(this.pedestalGeo, this.stone);
    pedestal.position.y = 0.45;
    const bowl = new THREE.MeshStandardMaterial({ color: 0x4a3a28, roughness: 0.5, metalness: 0.6, emissive: COLD.clone(), emissiveIntensity: 0.3, side: THREE.DoubleSide });
    const bowlMesh = new THREE.Mesh(this.bowlGeo, bowl);
    bowlMesh.position.y = 1.0;
    const sigil = this.sigilBase.clone();
    const sigilMesh = new THREE.Mesh(this.floorPlane, sigil);
    sigilMesh.scale.set(3.4, 1, 3.4);
    sigilMesh.position.y = 0.03;
    sigilMesh.renderOrder = 4;
    const flame = new THREE.SpriteMaterial({ map: this.textures.glow(), color: COLD.clone(), transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false });
    const flameSprite = new THREE.Sprite(flame);
    flameSprite.position.y = 1.32;
    const beacon = new THREE.SpriteMaterial({ map: this.textures.glow(), color: WARM.clone(), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const beaconSprite = new THREE.Sprite(beacon);
    beaconSprite.position.y = 1.5;
    beaconSprite.visible = false;
    beaconSprite.renderOrder = 7;
    const pillar = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: WARM.clone() }, uIntensity: { value: 0 }, uTime: { value: 0 } },
      vertexShader: wallVertex, fragmentShader: pillarFragment,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const pillarMesh = new THREE.Mesh(this.pillarGeo, pillar);
    pillarMesh.position.y = 1.05;
    pillarMesh.visible = false;
    pillarMesh.renderOrder = 7;
    group.add(pedestal, bowlMesh, sigilMesh, flameSprite, beaconSprite, pillarMesh);
    this.root.add(group);
    let seed = 0;
    for (let i = 0; i < ward.id.length; i++) seed = (seed * 31 + ward.id.charCodeAt(i)) % 1000;
    return {
      id: ward.id, group, sigil, flame, flameSprite, beacon, beaconSprite, pillar, pillarMesh, bowl,
      look: { sigil: 0.2, flame: 0.2, flameScale: 0.55, beacon: ward.lit ? 1 : 0, warmth: ward.lit ? 1 : 0 },
      lit: ward.lit, progress: 0, stamp: 0, seed: seed / 1000, dying: 0, flaring: 0,
    };
  }

  private disposeWard(ward: WardVisual) {
    ward.group.removeFromParent();
    ward.sigil.dispose();
    ward.flame.dispose();
    ward.beacon.dispose();
    ward.pillar.dispose();
    ward.bowl.dispose();
  }
}
