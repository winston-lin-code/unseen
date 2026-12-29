/**
 * Short-lived visual effects. Everything is pooled and allocated once:
 *  - 2 effect point lights (always in the scene at intensity 0, so the light count never changes
 *    and no shader recompiles happen when an effect fires),
 *  - additive glow sprites, expanding shockwave shells, one particle system,
 *  - camera-attached overlays for damage and flash (works with or without post-processing).
 * The system also exposes screen-space terms (pulse, desaturate, damage) for the final pass.
 */
import * as THREE from 'three';
import type { TextureLibrary } from './textures';

export type EffectKind = 'flare' | 'attack' | 'hit' | 'incapacitated' | 'reveal' | 'throw' | 'whisper' | 'disturb';

interface PooledLight { light: THREE.PointLight; age: number; duration: number; peak: number; flicker: boolean }
interface PooledSprite { sprite: THREE.Sprite; material: THREE.SpriteMaterial; age: number; duration: number; from: number; to: number; peak: number }
interface PooledShell { mesh: THREE.Mesh; material: THREE.ShaderMaterial; age: number; duration: number; radius: number }

const MAX_PARTICLES = 320;

const shellVertex = /* glsl */ `
varying vec3 vNormalV;
varying vec3 vView;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormalV = normalize(normalMatrix * normal);
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

const shellFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying vec3 vNormalV;
varying vec3 vView;
void main() {
  float rim = pow(1.0 - abs(dot(normalize(vNormalV), normalize(vView))), 2.2);
  gl_FragColor = vec4(uColor * rim * uOpacity, rim * uOpacity);
}`;

const particleVertex = /* glsl */ `
attribute vec4 aColor;
attribute float aSize;
uniform float uScale;
varying vec4 vColor;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / max(0.1, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const particleFragment = /* glsl */ `
varying vec4 vColor;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  if (d > 1.0) discard;
  float a = (1.0 - d) * (1.0 - d) * vColor.a;
  gl_FragColor = vec4(vColor.rgb * a, a);
}`;

export class EffectsSystem {
  readonly root = new THREE.Group();
  private lights: PooledLight[] = [];
  private sprites: PooledSprite[] = [];
  private shells: PooledShell[] = [];
  private readonly shellGeometry = new THREE.SphereGeometry(1, 24, 16);

  // Particles (struct of arrays).
  private readonly pPos = new Float32Array(MAX_PARTICLES * 3);
  private readonly pVel = new Float32Array(MAX_PARTICLES * 3);
  private readonly pCol = new Float32Array(MAX_PARTICLES * 4);
  private readonly pBase = new Float32Array(MAX_PARTICLES * 4);
  private readonly pSize = new Float32Array(MAX_PARTICLES);
  private readonly pLife = new Float32Array(MAX_PARTICLES);
  private readonly pMax = new Float32Array(MAX_PARTICLES);
  private readonly pGravity = new Float32Array(MAX_PARTICLES);
  private readonly pDrag = new Float32Array(MAX_PARTICLES);
  private particleCursor = 0;
  private activeParticles = 0;
  private readonly particleGeometry = new THREE.BufferGeometry();
  readonly particleMaterial: THREE.ShaderMaterial;
  private readonly points: THREE.Points;

  // Overlays.
  private readonly damageOverlay: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly flashOverlay: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private damage = 0;
  private damageHold = 0;
  private flash = 0;

  /** Screen terms for the final post pass. */
  pulse = 0;
  desaturate = 0;
  /** Persistent low-health vignette (0..1), set by the world from local health. */
  lowHealth = 0;

  private readonly scratch = new THREE.Vector3();
  private readonly scratchColor = new THREE.Color();

  constructor(private readonly scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera, private readonly textures: TextureLibrary) {
    scene.add(this.root);
    for (let i = 0; i < 2; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 14, 2);
      light.castShadow = false;
      this.root.add(light);
      this.lights.push({ light, age: 1, duration: 0, peak: 0, flicker: false });
    }
    for (let i = 0; i < 10; i++) {
      const material = new THREE.SpriteMaterial({ map: textures.glow(), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      this.root.add(sprite);
      this.sprites.push({ sprite, material, age: 1, duration: 0, from: 1, to: 1, peak: 1 });
    }
    for (let i = 0; i < 3; i++) {
      const material = new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color(0xff2a48) }, uOpacity: { value: 0 } },
        vertexShader: shellVertex, fragmentShader: shellFragment,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.shellGeometry, material);
      mesh.visible = false;
      this.root.add(mesh);
      this.shells.push({ mesh, material, age: 1, duration: 0, radius: 1 });
    }

    this.particleGeometry.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.particleGeometry.setAttribute('aColor', new THREE.BufferAttribute(this.pCol, 4).setUsage(THREE.DynamicDrawUsage));
    this.particleGeometry.setAttribute('aSize', new THREE.BufferAttribute(this.pSize, 1).setUsage(THREE.DynamicDrawUsage));
    this.particleMaterial = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 500 } },
      vertexShader: particleVertex, fragmentShader: particleFragment,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.particleGeometry, this.particleMaterial);
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.root.add(this.points);

    const overlayGeometry = new THREE.PlaneGeometry(1, 1);
    this.damageOverlay = new THREE.Mesh(overlayGeometry, new THREE.MeshBasicMaterial({
      map: textures.edgeVignette(), color: 0x9a0618, transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false,
    }));
    this.flashOverlay = new THREE.Mesh(overlayGeometry, new THREE.MeshBasicMaterial({
      color: 0xfff0e6, transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
    }));
    for (const overlay of [this.damageOverlay, this.flashOverlay]) {
      overlay.renderOrder = 1000;
      overlay.frustumCulled = false;
      overlay.visible = false;
      overlay.position.set(0, 0, -0.12);
      camera.add(overlay);
    }
  }

  /** Clears world-space effects (map change). Screen overlays keep fading naturally. */
  clear() {
    for (const l of this.lights) { l.age = l.duration; l.light.intensity = 0; }
    for (const s of this.sprites) { s.age = s.duration; s.sprite.visible = false; }
    for (const s of this.shells) { s.age = s.duration; s.mesh.visible = false; }
    this.pLife.fill(0);
    this.activeParticles = 0;
    this.points.visible = false;
  }

  setPixelScale(drawingBufferHeight: number) {
    this.particleMaterial.uniforms.uScale.value = drawingBufferHeight * 0.5;
  }

  private distanceToCamera(position: THREE.Vector3) {
    return this.camera.position.distanceTo(position);
  }

  private flashLight(position: THREE.Vector3, color: number, peak: number, duration: number, distance: number, flicker = false) {
    let slot = this.lights[0];
    for (const l of this.lights) if (l.duration - l.age < slot.duration - slot.age) slot = l;
    slot.light.position.copy(position);
    slot.light.color.set(color);
    slot.light.distance = distance;
    slot.age = 0;
    slot.duration = duration;
    slot.peak = peak;
    slot.flicker = flicker;
  }

  private glow(position: THREE.Vector3, color: number, from: number, to: number, duration: number, peak = 1) {
    let slot = this.sprites[0];
    for (const s of this.sprites) if (s.duration - s.age < slot.duration - slot.age) slot = s;
    slot.sprite.position.copy(position);
    slot.material.color.set(color);
    slot.age = 0;
    slot.duration = duration;
    slot.from = from;
    slot.to = to;
    slot.peak = peak;
    slot.sprite.visible = true;
  }

  private shell(position: THREE.Vector3, color: number, radius: number, duration: number) {
    let slot = this.shells[0];
    for (const s of this.shells) if (s.duration - s.age < slot.duration - slot.age) slot = s;
    slot.mesh.position.copy(position);
    (slot.material.uniforms.uColor.value as THREE.Color).set(color);
    slot.age = 0;
    slot.duration = duration;
    slot.radius = radius;
    slot.mesh.visible = true;
  }

  /** Spawns `count` particles. `spread` = initial velocity magnitude, `up` = upward bias. */
  burst(position: THREE.Vector3, count: number, color: number, opts: { speed: number; up: number; life: number; size: number; gravity: number; drag: number; jitter?: number; alpha?: number }) {
    this.scratchColor.set(color);
    for (let n = 0; n < count; n++) {
      const i = this.particleCursor;
      this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const speed = opts.speed * (0.35 + Math.random() * 0.65);
      const jitter = opts.jitter ?? 0.05;
      this.pPos[i * 3] = position.x + (Math.random() - 0.5) * jitter;
      this.pPos[i * 3 + 1] = position.y + (Math.random() - 0.5) * jitter;
      this.pPos[i * 3 + 2] = position.z + (Math.random() - 0.5) * jitter;
      this.pVel[i * 3] = Math.sin(phi) * Math.cos(theta) * speed;
      this.pVel[i * 3 + 1] = Math.abs(Math.cos(phi)) * speed * 0.6 + opts.up * (0.5 + Math.random() * 0.5);
      this.pVel[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * speed;
      const alpha = opts.alpha ?? 1;
      this.pBase[i * 4] = this.scratchColor.r;
      this.pBase[i * 4 + 1] = this.scratchColor.g;
      this.pBase[i * 4 + 2] = this.scratchColor.b;
      this.pBase[i * 4 + 3] = alpha;
      this.pSize[i] = opts.size * (0.6 + Math.random() * 0.8);
      this.pMax[i] = opts.life * (0.6 + Math.random() * 0.6);
      this.pLife[i] = this.pMax[i];
      this.pGravity[i] = opts.gravity;
      this.pDrag[i] = opts.drag;
    }
    this.activeParticles = MAX_PARTICLES;
    this.points.visible = true;
  }

  play(kind: EffectKind, position?: { x: number; y: number; z: number }) {
    const p = this.scratch;
    if (position) p.set(position.x, position.y, position.z);
    else {
      // In front of the camera, slightly low: where hands would be.
      p.set(0.12, -0.18, -0.9).applyMatrix4(this.camera.matrixWorld);
    }
    const near = this.distanceToCamera(p) < 3.2;
    switch (kind) {
      case 'flare': {
        const at = position ? p.clone().setY(Math.max(p.y, 1.2)) : p;
        this.flashLight(at, 0xffb48c, 60, 1.25, 16, true);
        this.glow(at, 0xffc2a0, 0.4, 3.2, 0.9, 1);
        this.glow(at, 0xff6a50, 1.2, 5.5, 0.6, 0.6);
        this.burst(at, 46, 0xffc89a, { speed: 6.5, up: 1.6, life: 0.9, size: 0.06, gravity: 7, drag: 2.2, jitter: 0.1 });
        if (near) this.flash = Math.max(this.flash, 0.32);
        break;
      }
      case 'attack': {
        const at = position ? p.clone().setY(Math.max(p.y, 1.1)) : p;
        this.glow(at, 0xff2038, 0.3, 1.8, 0.35, 0.8);
        this.burst(at, 20, 0x9a0a1c, { speed: 3.5, up: 0.4, life: 0.5, size: 0.05, gravity: 3, drag: 3 });
        if (near) this.damage = Math.max(this.damage, 0.45);
        break;
      }
      case 'hit': {
        this.damage = 1;
        this.damageHold = 0.12;
        this.pulse = Math.max(this.pulse, 0.6);
        if (position) this.burst(p.clone().setY(Math.max(p.y, 1.1)), 18, 0x7a0614, { speed: 2.4, up: 0.2, life: 0.6, size: 0.05, gravity: 6, drag: 2 });
        break;
      }
      case 'incapacitated': {
        this.damage = 1;
        this.damageHold = 0.8;
        this.desaturate = 1;
        this.pulse = 1;
        if (position) this.shell(p.clone().setY(0.4), 0x7a0614, 2.4, 0.9);
        break;
      }
      case 'reveal': {
        const at = position ? p.clone().setY(Math.max(p.y, 1.2)) : p;
        this.shell(at, 0xff2a48, 9, 1.0);
        this.flashLight(at, 0xff2a48, 26, 0.9, 14);
        this.glow(at, 0xff2a48, 0.6, 4.5, 0.8, 0.7);
        this.burst(at, 34, 0xff3050, { speed: 4, up: 0.4, life: 1.1, size: 0.05, gravity: -0.4, drag: 1.4, jitter: 0.6 });
        this.pulse = Math.max(this.pulse, this.distanceToCamera(at) < 14 ? 1 : 0.4);
        break;
      }
      case 'throw': {
        this.burst(p, 12, 0xbfb6a6, { speed: 1.6, up: 0.3, life: 0.6, size: 0.06, gravity: 0.6, drag: 3, alpha: 0.45 });
        break;
      }
      case 'whisper': {
        const at = position ? p.clone().setY(Math.max(p.y, 1.0)) : p;
        this.burst(at, 22, 0x8a1a3a, { speed: 0.6, up: 0.5, life: 2.4, size: 0.09, gravity: -0.15, drag: 0.6, jitter: 1.4, alpha: 0.7 });
        this.glow(at, 0x6a0a28, 0.8, 2.6, 1.6, 0.35);
        if (this.distanceToCamera(at) < 9) this.pulse = Math.max(this.pulse, 0.45);
        break;
      }
      case 'disturb': {
        const at = position ? p.clone().setY(Math.max(p.y, 0.3)) : p;
        this.burst(at, 26, 0xb8b0a0, { speed: 2.2, up: 0.8, life: 1.4, size: 0.08, gravity: 0.8, drag: 2.2, jitter: 0.8, alpha: 0.4 });
        this.shell(at.clone().setY(0.2), 0x9fb6c4, 2.2, 0.6);
        break;
      }
    }
  }

  update(dt: number, time: number) {
    for (const l of this.lights) {
      if (l.age >= l.duration) { if (l.light.intensity !== 0) l.light.intensity = 0; continue; }
      l.age += dt;
      const t = Math.min(1, l.age / l.duration);
      const env = t < 0.06 ? t / 0.06 : Math.pow(1 - t, 1.6);
      const flick = l.flicker ? 0.8 + 0.2 * Math.sin(time * 61) * Math.sin(time * 23) : 1;
      l.light.intensity = l.peak * env * flick;
    }
    for (const s of this.sprites) {
      if (!s.sprite.visible) continue;
      s.age += dt;
      const t = Math.min(1, s.age / s.duration);
      s.sprite.scale.setScalar(s.from + (s.to - s.from) * (1 - Math.pow(1 - t, 3)));
      s.material.opacity = s.peak * (1 - t) * (1 - t);
      if (t >= 1) s.sprite.visible = false;
    }
    for (const s of this.shells) {
      if (!s.mesh.visible) continue;
      s.age += dt;
      const t = Math.min(1, s.age / s.duration);
      s.mesh.scale.setScalar(0.2 + s.radius * (1 - Math.pow(1 - t, 2.5)));
      s.material.uniforms.uOpacity.value = 1.4 * (1 - t);
      if (t >= 1) s.mesh.visible = false;
    }

    if (this.activeParticles > 0) {
      let alive = 0;
      for (let i = 0; i < MAX_PARTICLES; i++) {
        const life = this.pLife[i];
        if (life <= 0) { this.pCol[i * 4 + 3] = 0; continue; }
        alive++;
        const next = life - dt;
        this.pLife[i] = next;
        const drag = Math.max(0, 1 - this.pDrag[i] * dt);
        this.pVel[i * 3] *= drag;
        this.pVel[i * 3 + 1] = this.pVel[i * 3 + 1] * drag - this.pGravity[i] * dt;
        this.pVel[i * 3 + 2] *= drag;
        this.pPos[i * 3] += this.pVel[i * 3] * dt;
        this.pPos[i * 3 + 1] = Math.max(0.02, this.pPos[i * 3 + 1] + this.pVel[i * 3 + 1] * dt);
        this.pPos[i * 3 + 2] += this.pVel[i * 3 + 2] * dt;
        const fade = Math.max(0, next / this.pMax[i]);
        this.pCol[i * 4] = this.pBase[i * 4];
        this.pCol[i * 4 + 1] = this.pBase[i * 4 + 1];
        this.pCol[i * 4 + 2] = this.pBase[i * 4 + 2];
        this.pCol[i * 4 + 3] = this.pBase[i * 4 + 3] * fade * Math.min(1, (this.pMax[i] - next) * 12);
      }
      (this.particleGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.particleGeometry.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
      (this.particleGeometry.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
      if (alive === 0) { this.activeParticles = 0; this.points.visible = false; }
    }

    // Screen-space terms.
    if (this.damageHold > 0) this.damageHold -= dt;
    else this.damage = Math.max(0, this.damage - dt * 1.6);
    this.flash = Math.max(0, this.flash - dt * 2.8);
    this.pulse = Math.max(0, this.pulse - dt * 1.8);
    this.desaturate = Math.max(0, this.desaturate - dt * 0.35);

    const halfHeight = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 0.12;
    const sx = halfHeight * 2 * this.camera.aspect * 1.04;
    const sy = halfHeight * 2 * 1.04;
    const heartbeat = this.lowHealth > 0 ? this.lowHealth * (0.22 + 0.12 * Math.max(0, Math.sin(time * 5.2))) : 0;
    const damage = Math.min(1, this.damage + heartbeat);
    this.damageOverlay.scale.set(sx, sy, 1);
    this.damageOverlay.material.opacity = damage * 0.85;
    this.damageOverlay.visible = damage > 0.005;
    this.flashOverlay.scale.set(sx, sy, 1);
    this.flashOverlay.material.opacity = this.flash;
    this.flashOverlay.visible = this.flash > 0.005;
  }

  /** Hide the camera-attached overlays (offscreen renders such as polaroids). Returns a restore function. */
  hideOverlays(): () => void {
    const damage = this.damageOverlay.visible, flash = this.flashOverlay.visible;
    this.damageOverlay.visible = false;
    this.flashOverlay.visible = false;
    return () => { this.damageOverlay.visible = damage; this.flashOverlay.visible = flash; };
  }

  /** White screen flash (camera flash, point-blank muzzle). 0..1, fades on its own. */
  screenFlash(amount: number) {
    this.flash = Math.max(this.flash, Math.min(1, amount));
  }

  /** Short screen pulse (shot hit on the local Unseen, pounce landing). */
  addPulse(amount: number) {
    this.pulse = Math.max(this.pulse, Math.min(1, amount));
  }

  /** Damage term for the final pass (red-shifted vignette + aberration). */
  get screenDamage() {
    return Math.min(1, this.damage);
  }
}

// ---------------------------------------------------------------------------------------------
// Noise rings

const ringVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const ringFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uAge;
uniform float uFade;
uniform float uWavy;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float angle = atan(p.y, p.x);
  r += sin(angle * 7.0 + uAge * 4.0) * 0.035 * uWavy;
  float rings = 0.0;
  for (int i = 0; i < 3; i++) {
    float rr = fract(uAge * 0.65 + float(i) / 3.0);
    rings += smoothstep(0.07, 0.0, abs(r - rr)) * (1.0 - rr);
  }
  float core = smoothstep(0.4, 0.0, r) * 0.2;
  float a = (rings + core) * uFade;
  gl_FragColor = vec4(uColor * a, a);
}`;

/** Ring colour per (display) noise kind. Footsteps and anything unknown share one look. */
export function noiseColor(kind: string): number {
  switch (kind) {
    case 'whisper': return 0xff2a55;
    case 'disturb': return 0x9fc4d8;
    case 'ward': return 0xffc27a;
    case 'decoy': return 0xb07cff;
    default: return 0x8fb0c0;
  }
}

export interface NoiseVisual {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  born: number;
  expiresAt: number;
}

export class NoiseVisuals {
  private readonly geometry = new THREE.PlaneGeometry(1, 1);
  private readonly base = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color() }, uAge: { value: 0 }, uFade: { value: 1 }, uWavy: { value: 0 } },
    vertexShader: ringVertex, fragmentShader: ringFragment,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });

  create(kind: string, now: number, expiresAt: number): NoiseVisual {
    const material = this.base.clone();
    const whisper = kind === 'whisper';
    // 'decoy' only reaches here for the Unseen's own view (humans get it as plain 'footsteps').
    (material.uniforms.uColor.value as THREE.Color).set(noiseColor(kind));
    material.uniforms.uWavy.value = whisper || kind === 'decoy' ? 1 : 0;
    const mesh = new THREE.Mesh(this.geometry, material);
    mesh.rotation.x = -Math.PI / 2;
    const size = whisper ? 4.6 : kind === 'disturb' ? 3.2 : kind === 'ward' ? 3.6 : 1.7;
    mesh.scale.set(size, size, 1);
    mesh.renderOrder = 3;
    return { mesh, material, born: now, expiresAt };
  }

  update(visual: NoiseVisual, now: number) {
    const age = (now - visual.born) / 1000;
    visual.material.uniforms.uAge.value = age;
    const remaining = (visual.expiresAt - now) / 1000;
    visual.material.uniforms.uFade.value = Math.max(0, Math.min(1, remaining / 1.2)) * Math.min(1, age * 6) * 0.9;
  }

  dispose(visual: NoiseVisual) {
    visual.mesh.removeFromParent();
    visual.material.dispose();
  }
}

// ---------------------------------------------------------------------------------------------
// Dust motes that only glow inside the flashlight beam

const dustVertex = /* glsl */ `
attribute float aSeed;
uniform float uTime;
uniform vec3 uOrigin;
uniform vec3 uDir;
uniform float uCos;
uniform float uBeam;
uniform float uScale;
uniform float uAmbient;
varying float vLit;
const float BOX = 9.0;
void main() {
  vec3 p = position * BOX;
  p += vec3(sin(uTime * 0.13 + aSeed * 6.3), sin(uTime * 0.09 + aSeed * 3.1) * 0.6, cos(uTime * 0.11 + aSeed * 5.7)) * 0.7;
  p.y -= uTime * 0.025 * (0.5 + aSeed);
  p = mod(p - uOrigin + BOX * 0.5, BOX) - BOX * 0.5 + uOrigin;
  vec3 toP = p - uOrigin;
  float d = length(toP);
  float cone = smoothstep(uCos, uCos + 0.05, dot(toP / max(d, 0.001), uDir));
  vLit = uBeam * cone * smoothstep(8.5, 1.2, d) * smoothstep(0.25, 0.8, d) + uAmbient * smoothstep(4.5, 1.0, d);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_PointSize = uScale * (0.6 + aSeed * 0.8) * 0.014 / max(0.15, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const dustFragment = /* glsl */ `
uniform vec3 uColor;
varying float vLit;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  if (d > 1.0 || vLit < 0.01) discard;
  float a = (1.0 - d) * vLit * 0.55;
  gl_FragColor = vec4(uColor * a, a);
}`;

export class BeamDust {
  readonly points: THREE.Points;
  readonly material: THREE.ShaderMaterial;
  private readonly geometry = new THREE.BufferGeometry();

  constructor(maxCount = 640) {
    const positions = new Float32Array(maxCount * 3);
    const seeds = new Float32Array(maxCount);
    let state = 0x9e3779b9;
    const rand = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x100000000; };
    for (let i = 0; i < maxCount; i++) {
      positions[i * 3] = rand();
      positions[i * 3 + 1] = rand();
      positions[i * 3 + 2] = rand();
      seeds[i] = rand();
    }
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 }, uOrigin: { value: new THREE.Vector3() }, uDir: { value: new THREE.Vector3(0, 0, -1) },
        uCos: { value: Math.cos(0.4) }, uBeam: { value: 1 }, uScale: { value: 500 }, uAmbient: { value: 0.05 },
        uColor: { value: new THREE.Color(0xdfe6e2) },
      },
      vertexShader: dustVertex, fragmentShader: dustFragment,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }

  setCount(count: number) {
    this.geometry.setDrawRange(0, count);
    this.points.visible = count > 0;
  }
}
