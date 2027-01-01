/**
 * Short-lived visual effects. Everything is pooled and allocated once:
 *  - 2 effect point lights (always in the scene at intensity 0, so the light count never changes
 *    and no shader recompiles happen when an effect fires),
 *  - additive glow sprites, ground ripples, claw slashes, a thrown flare,
 *  - two particle clouds: glowing sparks, and unlit smoke/dust that darkens what is behind it,
 *  - camera-attached overlays for damage and flash (works with or without post-processing).
 * The system also exposes screen-space terms (pulse, desaturate, damage) for the final pass.
 */
import * as THREE from 'three';
import type { TextureLibrary } from './textures';

export type EffectKind = 'flare' | 'attack' | 'hit' | 'incapacitated' | 'reveal' | 'throw' | 'whisper' | 'disturb' | 'blackout' | 'decoy' | 'motion';

interface PooledLight { light: THREE.PointLight; age: number; duration: number; peak: number; flicker: boolean }
interface PooledSprite { sprite: THREE.Sprite; material: THREE.SpriteMaterial; age: number; duration: number; from: number; to: number; peak: number }
interface PooledQuad { mesh: THREE.Mesh; material: THREE.ShaderMaterial; age: number; duration: number; size: number }

const SPARKS = 320;
const SMOKE = 160;
/** A thrown flare: speed (m/s), how long it flies at most and how long it burns where it lands (s). */
const FLARE_SPEED = 15, FLARE_FLIGHT = 0.55, FLARE_BURN = 2.6;

const quadVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** One soft, broken wavefront running out over the floor. */
const rippleFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uT;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float front = 1.0 - pow(1.0 - uT, 2.4);
  float ragged = r + 0.018 * sin(a * 9.0 + 2.0) + 0.012 * sin(a * 23.0);
  float lead = smoothstep(front, front - 0.015, ragged) * smoothstep(front - 0.26, front, ragged);
  float grain = 0.6 + 0.4 * sin(a * 57.0 + r * 31.0) * sin(a * 21.0 - r * 47.0);
  float k = lead * grain * uOpacity * (1.0 - uT) * smoothstep(1.0, 0.8, r);
  gl_FragColor = vec4(uColor * k, k);
}`;

/** Four curved rents opened by a swipe, tapering behind the claw tips. */
const slashFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uT;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float head = mix(-1.1, 1.25, min(1.0, uT * 3.6));
  float k = 0.0;
  for (int i = 0; i < 4; i++) {
    float f = float(i);
    float x = p.x * (1.0 + 0.09 * abs(f - 1.4)) + 0.06 * f;
    float line = (f - 1.5) * (0.27 - 0.05 * x) + 0.24 * (1.0 - x * x) + 0.004 * sin(x * 17.0 + f * 5.0);
    float width = (0.045 + 0.02 * step(0.5, f) * step(f, 2.5)) * max(0.0, 1.0 - x * x) * (1.0 - 0.75 * uT);
    float d = abs(p.y - line);
    k += (smoothstep(width, width * 0.25, d) + 0.18 * smoothstep(width * 4.0, 0.0, d)) * step(0.001, width) * smoothstep(head, head - 0.12, x);
  }
  k *= uOpacity * (1.0 - smoothstep(0.28, 1.0, uT));
  gl_FragColor = vec4(uColor * k, k);
}`;

const particleVertex = /* glsl */ `
attribute vec4 aColor;
attribute float aSize;
uniform float uScale;
varying vec4 vColor;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = min(uScale * 1.2, aSize * uScale / max(0.1, -mv.z));
  // A puff the camera walks into thins out instead of filling the screen.
  vColor.a *= smoothstep(0.25, 1.1, -mv.z + step(aSize, 0.12) * 2.0);
  gl_Position = projectionMatrix * mv;
}`;

const particleFragment = /* glsl */ `
uniform float uSoft;
varying vec4 vColor;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  if (d > 1.0) discard;
  float a = (1.0 - d) * (1.0 - d) * vColor.a;
  gl_FragColor = vec4(vColor.rgb * mix(a, 1.0, uSoft), a);
}`;

export interface BurstOptions { speed: number; up: number; life: number; size: number; gravity: number; drag: number; jitter?: number; alpha?: number; /** Growth in radius over its life (1 = doubles). */ grow?: number }

/** Ring-buffered points, struct of arrays, no allocation after construction. */
class ParticleCloud {
  readonly points: THREE.Points;
  readonly material: THREE.ShaderMaterial;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly col: Float32Array;
  private readonly base: Float32Array;
  private readonly size: Float32Array;
  private readonly sizeBase: Float32Array;
  private readonly grow: Float32Array;
  private readonly life: Float32Array;
  private readonly max: Float32Array;
  private readonly gravity: Float32Array;
  private readonly drag: Float32Array;
  private readonly color = new THREE.Color();
  private cursor = 0;
  private active = false;

  constructor(private readonly count: number, additive: boolean) {
    const f = (k: number) => new Float32Array(count * k);
    this.pos = f(3); this.vel = f(3); this.col = f(4); this.base = f(4); this.size = f(1); this.sizeBase = f(1);
    this.grow = f(1); this.life = f(1); this.max = f(1); this.gravity = f(1); this.drag = f(1);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 500 }, uSoft: { value: additive ? 0 : 1 } },
      vertexShader: particleVertex, fragmentShader: particleFragment,
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.visible = false;
  }

  clear() { this.life.fill(0); this.active = false; this.points.visible = false; }

  burst(position: { x: number; y: number; z: number }, count: number, color: number, opts: BurstOptions) {
    this.color.set(color);
    const jitter = opts.jitter ?? 0.05;
    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.count;
      const theta = Math.random() * Math.PI * 2, phi = Math.acos(2 * Math.random() - 1);
      const speed = opts.speed * (0.35 + Math.random() * 0.65);
      this.pos[i * 3] = position.x + (Math.random() - 0.5) * jitter;
      this.pos[i * 3 + 1] = position.y + (Math.random() - 0.5) * jitter;
      this.pos[i * 3 + 2] = position.z + (Math.random() - 0.5) * jitter;
      this.vel[i * 3] = Math.sin(phi) * Math.cos(theta) * speed;
      this.vel[i * 3 + 1] = Math.abs(Math.cos(phi)) * speed * 0.6 + opts.up * (0.5 + Math.random() * 0.5);
      this.vel[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * speed;
      this.base[i * 4] = this.color.r; this.base[i * 4 + 1] = this.color.g; this.base[i * 4 + 2] = this.color.b;
      this.base[i * 4 + 3] = opts.alpha ?? 1;
      this.sizeBase[i] = this.size[i] = opts.size * (0.6 + Math.random() * 0.8);
      this.grow[i] = opts.grow ?? 0;
      this.life[i] = this.max[i] = opts.life * (0.6 + Math.random() * 0.6);
      this.gravity[i] = opts.gravity;
      this.drag[i] = opts.drag;
    }
    this.active = this.points.visible = true;
  }

  update(dt: number) {
    if (!this.active) return;
    let alive = 0;
    for (let i = 0; i < this.count; i++) {
      const life = this.life[i];
      if (life <= 0) { this.col[i * 4 + 3] = 0; continue; }
      alive++;
      const next = this.life[i] = life - dt, drag = Math.max(0, 1 - this.drag[i] * dt), a = i * 3, c = i * 4;
      this.vel[a] *= drag;
      this.vel[a + 1] = this.vel[a + 1] * drag - this.gravity[i] * dt;
      this.vel[a + 2] *= drag;
      this.pos[a] += this.vel[a] * dt;
      this.pos[a + 1] = Math.max(0.02, this.pos[a + 1] + this.vel[a + 1] * dt);
      this.pos[a + 2] += this.vel[a + 2] * dt;
      const fade = Math.max(0, next / this.max[i]);
      this.size[i] = this.sizeBase[i] * (1 + this.grow[i] * (1 - fade));
      this.col[c] = this.base[c]; this.col[c + 1] = this.base[c + 1]; this.col[c + 2] = this.base[c + 2];
      this.col[c + 3] = this.base[c + 3] * fade * Math.min(1, (this.max[i] - next) * 12);
    }
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
    if (alive === 0) this.active = this.points.visible = false;
  }
}

export class EffectsSystem {
  readonly root = new THREE.Group();
  private lights: PooledLight[] = [];
  private sprites: PooledSprite[] = [];
  private ripples: PooledQuad[] = [];
  private slashes: PooledQuad[] = [];
  /** The swipe seen by whoever makes it or takes it: fixed to the view. */
  private readonly viewSlash: PooledQuad;
  /** Hand of our next swipe: +1 cuts from the right, -1 from the left. */
  slashSide: 1 | -1 | 0 = 0;
  private readonly quad = new THREE.PlaneGeometry(1, 1);
  private readonly sparks = new ParticleCloud(SPARKS, true);
  private readonly smoke = new ParticleCloud(SMOKE, false);
  readonly particleMaterial = this.sparks.material;
  private readonly flareAt = new THREE.Vector3();
  private readonly flareVel = new THREE.Vector3();
  private readonly flareSprite: THREE.Sprite;
  private flareFlight = 0;
  private flareBurn = 0;
  private flareEmit = 0;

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
  private readonly scratch2 = new THREE.Vector3();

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
    const pooledQuad = (fragmentShader: string, parent: THREE.Object3D): PooledQuad => {
      const material = new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color() }, uT: { value: 0 }, uOpacity: { value: 1 } },
        vertexShader: quadVertex, fragmentShader, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.quad, material);
      mesh.visible = false;
      parent.add(mesh);
      return { mesh, material, age: 1, duration: 0, size: 1 };
    };
    for (let i = 0; i < 3; i++) { const r = pooledQuad(rippleFragment, this.root); r.mesh.rotation.x = -Math.PI / 2; r.mesh.renderOrder = 3; this.ripples.push(r); }
    for (let i = 0; i < 2; i++) this.slashes.push(pooledQuad(slashFragment, this.root));
    this.viewSlash = pooledQuad(slashFragment, camera);
    this.viewSlash.material.depthTest = false;
    this.viewSlash.mesh.renderOrder = 23;
    this.viewSlash.mesh.frustumCulled = false;
    this.viewSlash.mesh.position.set(0, 0, -0.6);
    this.flareSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: textures.glow(), color: 0xff8a58, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.flareSprite.visible = false;
    this.smoke.points.renderOrder = 4;
    this.root.add(this.sparks.points, this.smoke.points, this.flareSprite);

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
    for (const q of [...this.ripples, ...this.slashes, this.viewSlash]) { q.age = q.duration; q.mesh.visible = false; }
    this.sparks.clear();
    this.smoke.clear();
    this.flareFlight = this.flareBurn = 0;
    this.flareSprite.visible = false;
  }

  setPixelScale(drawingBufferHeight: number) {
    this.sparks.material.uniforms.uScale.value = this.smoke.material.uniforms.uScale.value = drawingBufferHeight * 0.5;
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

  private start(slot: PooledQuad, color: number, size: number, duration: number, opacity: number) {
    (slot.material.uniforms.uColor.value as THREE.Color).set(color);
    slot.material.uniforms.uOpacity.value = opacity;
    slot.material.uniforms.uT.value = 0;
    slot.age = 0; slot.duration = duration; slot.size = size;
    slot.mesh.visible = true;
  }

  /** A wavefront over the floor reaching `radius`. */
  ripple(position: { x: number; z: number }, color: number, radius: number, duration: number, opacity = 0.5) {
    let slot = this.ripples[0];
    for (const r of this.ripples) if (r.duration - r.age < slot.duration - slot.age) slot = r;
    slot.mesh.position.set(position.x, 0.05, position.z);
    slot.mesh.scale.setScalar(radius * 2);
    this.start(slot, color, radius, duration, opacity);
  }

  /** Claw marks torn across the whole view. */
  private slashView(color: number, opacity: number, duration: number) {
    const s = this.viewSlash;
    const side = this.slashSide;
    // The scratches follow the hand that makes them: down and across.
    if (side) { s.mesh.rotation.z = side * 0.52 + (Math.random() - 0.5) * 0.14; s.mesh.scale.set(-side * 0.95, 0.56, 1); this.slashSide = 0; }
    else { s.mesh.rotation.z = (Math.random() < 0.5 ? 1 : Math.PI - 1) + (Math.random() - 0.5) * 0.3 - 1.6; s.mesh.scale.set(1.05, 0.62, 1); }
    this.start(s, color, 1, duration, opacity);
  }

  private slashAt(position: THREE.Vector3, color: number) {
    const slot = this.slashes[0].age >= this.slashes[1].age ? this.slashes[0] : this.slashes[1];
    slot.mesh.position.copy(position);
    slot.mesh.quaternion.copy(this.camera.quaternion);
    slot.mesh.rotateZ(-0.7 + Math.random() * 0.4);
    slot.mesh.scale.set(1.3, 0.8, 1);
    this.start(slot, color, 1, 0.5, 1);
  }

  /** Glowing sparks. `speed` = initial velocity magnitude, `up` = upward bias. */
  burst(position: { x: number; y: number; z: number }, count: number, color: number, opts: BurstOptions) { this.sparks.burst(position, count, color, opts); }
  /** Unlit smoke or dust: keep colours dark, it does not take the room's light. */
  puff(position: { x: number; y: number; z: number }, count: number, color: number, opts: BurstOptions) { this.smoke.burst(position, count, color, opts); }

  /** Throw a flare along the view; `travel` is the free distance before it hits something. */
  throwFlare(travel: number) {
    this.flareAt.set(-0.06, -0.04, -0.4).applyMatrix4(this.camera.matrixWorld);
    this.flareVel.set(0, 0.1, -1).applyQuaternion(this.camera.quaternion).normalize().multiplyScalar(FLARE_SPEED);
    this.flareFlight = Math.min(FLARE_FLIGHT, Math.max(0.03, (travel - 0.5) / FLARE_SPEED));
    this.flareBurn = FLARE_BURN;
    this.flareEmit = 0;
    this.flareSprite.visible = true;
    this.flashLight(this.flareAt, 0xff9468, 15, this.flareFlight + FLARE_BURN, 13, true);
  }

  private updateFlare(dt: number, time: number) {
    if (this.flareBurn <= 0) return;
    const at = this.flareAt;
    if (this.flareFlight > 0) {
      this.flareFlight -= dt;
      this.flareVel.y -= 7 * dt;
      at.addScaledVector(this.flareVel, dt);
      if (at.y < 0.12) { at.y = 0.12; this.flareFlight = 0; }
      if (this.flareFlight <= 0) this.sparks.burst(at, 14, 0xffb080, { speed: 3, up: 1.4, life: 0.5, size: 0.03, gravity: 8, drag: 1.6 });
    } else {
      // Landed: drops to the floor and burns out there.
      this.flareBurn -= dt;
      at.y = Math.max(0.12, at.y - dt * 5);
    }
    const left = Math.max(0, Math.min(1, this.flareBurn / 0.8));
    for (const l of this.lights) if (l.flicker && l.age < l.duration) l.light.position.set(at.x, at.y + 0.25, at.z);
    this.flareSprite.position.copy(at);
    this.flareSprite.scale.setScalar((0.55 + 0.1 * Math.sin(time * 57)) * (0.4 + 0.6 * left));
    this.flareSprite.material.opacity = left;
    this.flareEmit -= dt;
    if (this.flareEmit <= 0) {
      this.flareEmit = this.flareFlight > 0 ? 0.03 : 0.09;
      this.sparks.burst(at, 1, 0xffb488, { speed: 1.3, up: 1.2, life: 0.45, size: 0.022, gravity: 5, drag: 1.5 });
      this.smoke.burst(at, 1, 0x4a3029, { speed: 0.15, up: 0.75, life: 1.7, size: 0.22, gravity: -0.1, drag: 0.7, alpha: 0.2 * left, grow: 2.4 });
    }
    if (this.flareBurn <= 0) this.flareSprite.visible = false;
  }

  play(kind: EffectKind, position?: { x: number; y: number; z: number }) {
    const p = this.scratch;
    if (position) p.set(position.x, position.y, position.z);
    // In front of the camera, slightly low: where hands would be.
    else p.set(0.12, -0.18, -0.9).applyMatrix4(this.camera.matrixWorld);
    const distance = this.distanceToCamera(p);
    switch (kind) {
      case 'flare': {
        // Burning light on something: a caught Unseen, a ward taking flame.
        if (position) p.y = Math.max(p.y, 1.2);
        this.flashLight(p, 0xffb48c, 22, 0.9, 12, true);
        this.glow(p, 0xffa878, 0.3, 1.7, 0.55, 0.8);
        this.burst(p, 18, 0xffc89a, { speed: 4, up: 1.4, life: 0.7, size: 0.035, gravity: 7, drag: 2.2, jitter: 0.2 });
        this.puff(p, 5, 0x3a2822, { speed: 0.5, up: 0.7, life: 1.5, size: 0.3, gravity: -0.1, drag: 1, jitter: 0.4, alpha: 0.28, grow: 1.6 });
        break;
      }
      case 'attack':
        // Your own swipe: pale scratches in the air, no flash of light.
        this.slashView(0x8a6a64, 0.5, 0.36);
        break;
      case 'hit': {
        this.damageHold = 0.12;
        this.pulse = Math.max(this.pulse, 0.6);
        if (!position) { this.damage = 1; this.slashView(0xc4142a, 1, 0.75); break; }
        p.y = Math.max(p.y, 1.2);
        if (distance < 2) this.damage = Math.max(this.damage, 0.4);
        this.slashAt(p, 0xb01226);
        this.puff(p, 9, 0x2a0306, { speed: 1.9, up: 0.3, life: 0.55, size: 0.09, gravity: 5, drag: 2, jitter: 0.25, alpha: 0.85 });
        break;
      }
      case 'incapacitated':
        this.damage = 1;
        this.damageHold = 0.8;
        this.desaturate = 1;
        this.pulse = 1;
        if (position) this.ripple(p, 0x5a0610, 2.2, 0.9, 0.7);
        break;
      case 'reveal':
        // The dark comes off it like smoke, and there it stands.
        this.puff(p.setY(p.y + 1.1), 40, 0x050305, { speed: 2.6, up: 0.3, life: 1.5, size: 0.75, gravity: -0.2, drag: 2.6, jitter: 0.9, alpha: 0.7, grow: 1.5 });
        this.ripple(p, 0x5c1420, 8, 0.9, 0.55);
        this.flashLight(p, 0xb02030, 6, 0.7, 9);
        this.pulse = Math.max(this.pulse, distance < 14 ? 1 : 0.4);
        break;
      case 'blackout':
        // Darkness rolls out over the floor from where it stood.
        this.puff(p.setY(p.y + 0.5), 48, 0x030204, { speed: 6, up: 0.25, life: 1.6, size: 1.1, gravity: -0.05, drag: 1.7, jitter: 0.8, alpha: 0.6, grow: 1.7 });
        this.ripple(p, 0x4a3a66, 9, 0.8, 0.5);
        if (distance < 9) this.pulse = Math.max(this.pulse, 0.5);
        break;
      case 'decoy': {
        // The Unseen's own view only: the lie walks off ahead of you, step by step.
        const f = this.scratch2.set(0, 0, -1).applyQuaternion(this.camera.quaternion).setY(0).normalize();
        for (let i = 0; i < 5; i++) {
          const side = i % 2 ? 0.14 : -0.14, d = 1 + i * 0.75;
          p.set(this.camera.position.x + f.x * d - f.z * side, 0.08, this.camera.position.z + f.z * d + f.x * side);
          this.burst(p, 5, 0x5e4a86, { speed: 0.1, up: 0.16, life: 0.7 + i * 0.22, size: 0.05, gravity: 0, drag: 1.5, jitter: 0.16, alpha: 0.6 });
        }
        break;
      }
      case 'motion':
        this.ripple(p, 0x6fae9c, 9, 1.1, 0.45);
        break;
      case 'throw':
        this.puff(p, 5, 0x3c3831, { speed: 0.9, up: 0.2, life: 0.6, size: 0.12, gravity: 0.4, drag: 3, alpha: 0.3, grow: 1 });
        break;
      case 'whisper':
        // Breath with nobody behind it: dark wisps at head height.
        if (position) p.y = Math.max(p.y, 1.35);
        this.puff(p, 22, 0x050407, { speed: 0.35, up: 0.1, life: 3, size: 0.42, gravity: -0.05, drag: 0.5, jitter: 1, alpha: 0.75, grow: 1.4 });
        this.puff(p, 6, 0x4c4650, { speed: 0.3, up: 0.15, life: 2.2, size: 0.2, gravity: -0.05, drag: 0.5, jitter: 0.7, alpha: 0.22, grow: 1.8 });
        if (distance < 9) this.pulse = Math.max(this.pulse, 0.45);
        break;
      case 'disturb':
        // Something heavy is flung: dust jumps off the floor.
        if (position) p.y = Math.max(p.y, 0.3);
        this.puff(p, 24, 0x6e6556, { speed: 2.6, up: 1, life: 1.5, size: 0.32, gravity: 0.6, drag: 2.4, jitter: 0.7, alpha: 0.42, grow: 1.5 });
        this.ripple(p, 0x8a9498, 2.8, 0.6, 0.9);
        break;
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
    this.updateFlare(dt, time);
    for (const list of [this.ripples, this.slashes]) for (const q of list) this.updateQuad(q, dt);
    this.updateQuad(this.viewSlash, dt);
    this.sparks.update(dt);
    this.smoke.update(dt);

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

  private updateQuad(q: PooledQuad, dt: number) {
    if (!q.mesh.visible) return;
    q.age += dt;
    const t = Math.min(1, q.age / q.duration);
    q.material.uniforms.uT.value = t;
    if (t >= 1) q.mesh.visible = false;
  }

  /** Hide the camera-attached overlays (offscreen renders such as polaroids). Returns a restore function. */
  hideOverlays(): () => void {
    const damage = this.damageOverlay.visible, flash = this.flashOverlay.visible, slash = this.viewSlash.mesh.visible;
    this.viewSlash.mesh.visible = false;
    this.damageOverlay.visible = false;
    this.flashOverlay.visible = false;
    return () => { this.damageOverlay.visible = damage; this.flashOverlay.visible = flash; this.viewSlash.mesh.visible = slash; };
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
  rings *= 0.55 + 0.45 * sin(angle * 41.0) * sin(angle * 17.0 + 1.3);
  float a = rings * 0.6 * uFade;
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
