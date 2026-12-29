/**
 * Purge combat effects, all pooled and allocated once:
 *  - tracers: one InstancedMesh of thin additive streaks travelling from muzzle to impact,
 *  - muzzle flashes: additive star sprites for any shooter (a shot reveals its shooter),
 *  - one shared "flash" point light (muzzle flashes and camera flashes), always in the scene at
 *    intensity 0 so the light count never changes,
 *  - bullet-hole decals: one InstancedMesh ring buffer,
 *  - ichor: a small normally blended particle system (black blood cannot be additive).
 * Spark bursts reuse EffectsSystem.burst. No per-frame allocations.
 */
import * as THREE from 'three';
import type { Vec3 } from '../../shared/protocol';
import { SlotPool } from './wave3Math';
import type { TextureLibrary } from './textures';

const MAX_TRACERS = 32;
const MAX_FLASHES = 8;
const MAX_DECALS = 64;
const MAX_ICHOR = 160;
const TRACER_SPEED = 240;
const TRACER_LENGTH = 3.2;

const ichorVertex = /* glsl */ `
attribute float aAlpha;
attribute float aSize;
uniform float uScale;
varying float vAlpha;
void main() {
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / max(0.1, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const ichorFragment = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  if (d > 1.0 || vAlpha < 0.01) discard;
  gl_FragColor = vec4(uColor * (0.6 + 0.4 * d), vAlpha * (1.0 - d * d));
}`;

export class CombatEffects {
  readonly root = new THREE.Group();
  /** Shared flash light (muzzle + camera flash). */
  readonly flashLight = new THREE.PointLight(0xffc27a, 0, 12, 2);
  private flashAge = 1;
  private flashDuration = 0;
  private flashPeak = 0;

  // Tracers
  private readonly tracerMesh: THREE.InstancedMesh;
  private readonly tracerPool = new SlotPool(MAX_TRACERS);
  private readonly tracerFrom = new Float32Array(MAX_TRACERS * 3);
  private readonly tracerTo = new Float32Array(MAX_TRACERS * 3);
  private readonly tracerWidth = new Float32Array(MAX_TRACERS);
  private tracersLive = false;

  // Muzzle flashes
  private readonly flashSprites: THREE.Sprite[] = [];
  private readonly flashPool = new SlotPool(MAX_FLASHES);
  private readonly flashSize = new Float32Array(MAX_FLASHES);

  // Decals
  private readonly decalMesh: THREE.InstancedMesh;
  private decalCursor = 0;

  // Ichor
  private readonly iPos = new Float32Array(MAX_ICHOR * 3);
  private readonly iVel = new Float32Array(MAX_ICHOR * 3);
  private readonly iAlpha = new Float32Array(MAX_ICHOR);
  private readonly iSize = new Float32Array(MAX_ICHOR);
  private readonly iLife = new Float32Array(MAX_ICHOR);
  private readonly iMax = new Float32Array(MAX_ICHOR);
  private iCursor = 0;
  private iActive = false;
  private readonly ichorGeometry = new THREE.BufferGeometry();
  readonly ichorMaterial: THREE.ShaderMaterial;
  private readonly ichorPoints: THREE.Points;

  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly zAxis = new THREE.Vector3(0, 0, 1);
  private readonly color = new THREE.Color();
  private readonly zero = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(textures: TextureLibrary) {
    this.flashLight.castShadow = false;
    this.root.add(this.flashLight);

    const tracerGeometry = new THREE.CylinderGeometry(1, 1, 1, 4, 1, true).rotateX(Math.PI / 2);
    const tracerMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
    this.tracerMesh = new THREE.InstancedMesh(tracerGeometry, tracerMaterial, MAX_TRACERS);
    this.tracerMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < MAX_TRACERS; i++) { this.tracerMesh.setMatrixAt(i, this.zero); this.tracerMesh.setColorAt(i, this.color.setRGB(0, 0, 0)); }
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.renderOrder = 5;
    this.tracerMesh.visible = false;
    this.root.add(this.tracerMesh);

    const flashTexture = textures.muzzleFlash();
    for (let i = 0; i < MAX_FLASHES; i++) {
      const material = new THREE.SpriteMaterial({ map: flashTexture, color: 0xffc98a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.renderOrder = 6;
      this.flashSprites.push(sprite);
      this.root.add(sprite);
    }

    const decalMaterial = new THREE.MeshStandardMaterial({ map: textures.bulletHole(), transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.decalMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), decalMaterial, MAX_DECALS);
    for (let i = 0; i < MAX_DECALS; i++) this.decalMesh.setMatrixAt(i, this.zero);
    this.decalMesh.frustumCulled = false;
    this.decalMesh.renderOrder = 2;
    this.root.add(this.decalMesh);

    this.ichorGeometry.setAttribute('position', new THREE.BufferAttribute(this.iPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.ichorGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.iAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.ichorGeometry.setAttribute('aSize', new THREE.BufferAttribute(this.iSize, 1).setUsage(THREE.DynamicDrawUsage));
    this.ichorMaterial = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 500 }, uColor: { value: new THREE.Color(0x07040a) } },
      vertexShader: ichorVertex, fragmentShader: ichorFragment,
      transparent: true, depthWrite: false,
    });
    this.ichorPoints = new THREE.Points(this.ichorGeometry, this.ichorMaterial);
    this.ichorPoints.frustumCulled = false;
    this.ichorPoints.visible = false;
    this.ichorPoints.renderOrder = 4;
    this.root.add(this.ichorPoints);
  }

  setPixelScale(drawingBufferHeight: number) {
    this.ichorMaterial.uniforms.uScale.value = drawingBufferHeight * 0.5;
  }

  /** Map change / round restart: drop every pooled effect and decal. */
  clear() {
    this.tracerPool.clear();
    this.flashPool.clear();
    for (let i = 0; i < MAX_TRACERS; i++) this.tracerMesh.setMatrixAt(i, this.zero);
    this.tracerMesh.instanceMatrix.needsUpdate = true;
    this.tracerMesh.visible = false;
    for (const s of this.flashSprites) s.visible = false;
    for (let i = 0; i < MAX_DECALS; i++) this.decalMesh.setMatrixAt(i, this.zero);
    this.decalMesh.instanceMatrix.needsUpdate = true;
    this.decalCursor = 0;
    this.iLife.fill(0);
    this.iAlpha.fill(0);
    this.iActive = false;
    this.ichorPoints.visible = false;
    this.flashAge = this.flashDuration;
    this.flashLight.intensity = 0;
  }

  /** Light the shared flash light (latest flash wins). */
  lightFlash(position: Vec3, color: number, peak: number, durationSeconds: number, distance: number) {
    this.flashLight.position.set(position.x, position.y, position.z);
    this.flashLight.color.set(color);
    this.flashLight.distance = distance;
    this.flashAge = 0;
    this.flashDuration = durationSeconds;
    this.flashPeak = peak;
  }

  /** Muzzle flash sprite + light at a world position (any shooter). */
  muzzleFlash(position: Vec3, size: number, lightPeak: number, now: number) {
    const i = this.flashPool.acquire(now, 60);
    const sprite = this.flashSprites[i];
    sprite.position.set(position.x, position.y, position.z);
    sprite.material.rotation = Math.random() * Math.PI * 2;
    sprite.visible = true;
    this.flashSize[i] = size;
    this.lightFlash(position, 0xffb870, lightPeak, 0.07, 10);
  }

  /** A travelling tracer streak from `from` to `to`. */
  tracer(from: Vec3, to: Vec3, now: number, width = 0.012) {
    const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    if (!(length > 0.3)) return;
    const life = ((length + TRACER_LENGTH) / TRACER_SPEED) * 1000 + 30;
    const i = this.tracerPool.acquire(now, life);
    this.tracerFrom[i * 3] = from.x; this.tracerFrom[i * 3 + 1] = from.y; this.tracerFrom[i * 3 + 2] = from.z;
    this.tracerTo[i * 3] = to.x; this.tracerTo[i * 3 + 1] = to.y; this.tracerTo[i * 3 + 2] = to.z;
    this.tracerWidth[i] = width;
    this.tracersLive = true;
    this.tracerMesh.visible = true;
  }

  /** Bullet hole on a surface with a known outward normal. */
  decal(position: Vec3, normal: Vec3, size = 0.13) {
    const i = this.decalCursor;
    this.decalCursor = (this.decalCursor + 1) % MAX_DECALS;
    this.v.set(normal.x, normal.y, normal.z).normalize();
    this.q.setFromUnitVectors(this.zAxis, this.v);
    // Random spin about the normal.
    this.q2.setFromAxisAngle(this.zAxis, Math.random() * Math.PI * 2);
    this.q.multiply(this.q2);
    this.s.setScalar(size * (0.8 + Math.random() * 0.45));
    this.v2.set(position.x + this.v.x * 0.01, position.y + this.v.y * 0.01, position.z + this.v.z * 0.01);
    this.m.compose(this.v2, this.q, this.s);
    this.decalMesh.setMatrixAt(i, this.m);
    this.decalMesh.instanceMatrix.needsUpdate = true;
  }

  /** Blood-black ichor spray from a hit on the Unseen, thrown along `dir` (shot direction). */
  ichor(position: Vec3, dir: Vec3 | undefined, count = 26, force = 1) {
    for (let n = 0; n < count; n++) {
      const i = this.iCursor;
      this.iCursor = (this.iCursor + 1) % MAX_ICHOR;
      const theta = Math.random() * Math.PI * 2, phi = Math.acos(2 * Math.random() - 1);
      const sp = (0.8 + Math.random() * 2.6) * force;
      let vx = Math.sin(phi) * Math.cos(theta) * sp, vy = Math.abs(Math.cos(phi)) * sp * 0.7 + 0.6, vz = Math.sin(phi) * Math.sin(theta) * sp;
      if (dir) { vx += dir.x * 2.2 * force; vy += dir.y * 1.2; vz += dir.z * 2.2 * force; }
      this.iPos[i * 3] = position.x + (Math.random() - 0.5) * 0.15;
      this.iPos[i * 3 + 1] = position.y + (Math.random() - 0.5) * 0.15;
      this.iPos[i * 3 + 2] = position.z + (Math.random() - 0.5) * 0.15;
      this.iVel[i * 3] = vx; this.iVel[i * 3 + 1] = vy; this.iVel[i * 3 + 2] = vz;
      this.iSize[i] = 0.035 + Math.random() * 0.05;
      this.iMax[i] = 0.7 + Math.random() * 0.8;
      this.iLife[i] = this.iMax[i];
    }
    this.iActive = true;
    this.ichorPoints.visible = true;
  }

  /** Count of live pooled effects (diagnostics). */
  liveCount(now: number) { return this.tracerPool.activeCount(now) + this.flashPool.activeCount(now); }

  update(dt: number, now: number) {
    // Flash light
    if (this.flashAge < this.flashDuration) {
      this.flashAge += dt;
      const t = Math.min(1, this.flashAge / this.flashDuration);
      this.flashLight.intensity = this.flashPeak * (t < 0.1 ? t / 0.1 : Math.pow(1 - t, 1.5));
    } else if (this.flashLight.intensity !== 0) this.flashLight.intensity = 0;

    // Muzzle sprites
    for (let i = 0; i < MAX_FLASHES; i++) {
      const sprite = this.flashSprites[i];
      if (!sprite.visible) continue;
      const p = this.flashPool.progress(i, now);
      if (p >= 1 || p < 0) { sprite.visible = false; continue; }
      sprite.scale.setScalar(this.flashSize[i] * (0.7 + 0.5 * p));
      sprite.material.opacity = (1 - p) * (1 - p);
    }

    // Tracers
    if (this.tracersLive) {
      let any = false;
      for (let i = 0; i < MAX_TRACERS; i++) {
        if (!this.tracerPool.active(i, now)) { this.tracerMesh.setMatrixAt(i, this.zero); continue; }
        any = true;
        const fx = this.tracerFrom[i * 3], fy = this.tracerFrom[i * 3 + 1], fz = this.tracerFrom[i * 3 + 2];
        const dx = this.tracerTo[i * 3] - fx, dy = this.tracerTo[i * 3 + 1] - fy, dz = this.tracerTo[i * 3 + 2] - fz;
        const length = Math.hypot(dx, dy, dz);
        const age = (now - this.tracerPool.bornAt[i]) / 1000;
        const head = Math.min(length, age * TRACER_SPEED);
        const tail = Math.max(0, head - TRACER_LENGTH);
        const seg = head - tail;
        if (seg <= 0.01) { this.tracerMesh.setMatrixAt(i, this.zero); continue; }
        const mid = (head + tail) / 2 / length;
        this.v.set(dx / length, dy / length, dz / length);
        this.q.setFromUnitVectors(this.zAxis, this.v);
        this.v2.set(fx + dx * mid, fy + dy * mid, fz + dz * mid);
        const w = this.tracerWidth[i];
        this.s.set(w, w, seg);
        this.m.compose(this.v2, this.q, this.s);
        this.tracerMesh.setMatrixAt(i, this.m);
        const fade = head >= length ? Math.max(0, 1 - (age * TRACER_SPEED - length) / TRACER_LENGTH) : 1;
        this.tracerMesh.setColorAt(i, this.color.setRGB(1.6 * fade, 1.1 * fade, 0.55 * fade));
      }
      this.tracerMesh.instanceMatrix.needsUpdate = true;
      if (this.tracerMesh.instanceColor) this.tracerMesh.instanceColor.needsUpdate = true;
      if (!any) { this.tracersLive = false; this.tracerMesh.visible = false; }
    }

    // Ichor
    if (this.iActive) {
      let alive = 0;
      for (let i = 0; i < MAX_ICHOR; i++) {
        const life = this.iLife[i];
        if (life <= 0) { this.iAlpha[i] = 0; continue; }
        alive++;
        const next = life - dt;
        this.iLife[i] = next;
        const drag = Math.max(0, 1 - 1.6 * dt);
        this.iVel[i * 3] *= drag;
        this.iVel[i * 3 + 1] = this.iVel[i * 3 + 1] * drag - 9.5 * dt;
        this.iVel[i * 3 + 2] *= drag;
        this.iPos[i * 3] += this.iVel[i * 3] * dt;
        const y = this.iPos[i * 3 + 1] + this.iVel[i * 3 + 1] * dt;
        if (y <= 0.015) { this.iPos[i * 3 + 1] = 0.015; this.iVel[i * 3] = 0; this.iVel[i * 3 + 1] = 0; this.iVel[i * 3 + 2] = 0; }
        else this.iPos[i * 3 + 1] = y;
        this.iPos[i * 3 + 2] += this.iVel[i * 3 + 2] * dt;
        this.iAlpha[i] = 0.95 * Math.min(1, next / (this.iMax[i] * 0.4));
      }
      (this.ichorGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.ichorGeometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
      (this.ichorGeometry.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
      if (alive === 0) { this.iActive = false; this.ichorPoints.visible = false; }
    }
  }
}
