/**
 * Purge combat effects, all pooled and allocated once. Gunfire must never hide what is being shot
 * at, so everything here is small, dim and gone within a few frames:
 *  - tracers: one InstancedMesh of thin, faint streaks travelling from muzzle to impact,
 *  - muzzle flashes: small lopsided flame sprites for remote shooters (a shot reveals its shooter),
 *  - one shared "flash" point light (muzzle, camera flash, death), always in the scene at
 *    intensity 0 so the light count never changes. Rapid fire dims it (muzzleGain),
 *  - bullet-hole decals: one InstancedMesh ring buffer,
 *  - blood stains: two InstancedMesh ring buffers (round pools and splashes for floors, runs for
 *    walls), lit like the surface they lie on, so they never glow in the dark,
 *  - matter: one normally blended particle system for wall dust and the Unseen's blood. Blood is the
 *    one effect meant to stand out: it is how you learn you hit something invisible.
 * Sparks reuse EffectsSystem.burst. No per-frame allocations.
 */
import * as THREE from 'three';
import type { Vec3 } from '../../shared/protocol';
import { MuzzleHeat, SlotPool } from './wave3Math';
import type { TextureLibrary } from './textures';

const MAX_TRACERS = 32;
const MAX_FLASHES = 8;
const MAX_DECALS = 64;
const MAX_STAINS = 96;
const MAX_RUNS = 40;
const MAX_POOLS = 8;
const POOL_SECONDS = 9;
const MAX_MATTER = 288;
const TRACER_SPEED = 240;
const TRACER_LENGTH = 1.8;
/** Peak tracer colour (linear, additive): well under the bloom threshold. */
const TRACER_GLOW = 0.34;
/** Muzzle light: two to three frames, short reach. */
const MUZZLE_LIGHT_SECONDS = 0.045;
const MUZZLE_LIGHT_RANGE = 7;
const MUZZLE_SPRITE_MS = 42;
/** Blood droplets (nearly black, wet red rim) and the soft mist that marks the hit point. */
const BLOOD_DROP = new THREE.Color(0x620809);
const BLOOD_MIST = new THREE.Color(0x4c0507);
const DUST = new THREE.Color(0x4a443a);
/** With reduced motion, gun flashes keep this share of their brightness. */
const CALM_FLASH = 0.4;

const matterVertex = /* glsl */ `
attribute float aAlpha;
attribute float aSize;
attribute vec4 aColor;
uniform float uScale;
varying float vAlpha;
varying vec4 vColor;
void main() {
  vAlpha = aAlpha;
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  // Droplets stay visible across a hall; a puff at arm's length never fills the view.
  gl_PointSize = clamp(aSize * uScale / max(0.1, -mv.z), mix(uScale * 0.007, 1.0, aColor.a), uScale * 0.45);
  gl_Position = projectionMatrix * mv;
}`;

const matterFragment = /* glsl */ `
varying float vAlpha;
varying vec4 vColor;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  if (d > 1.0 || vAlpha < 0.01) discard;
  // vColor.a: 0 = a wet droplet (dark heart, crisp edge), 1 = a soft puff.
  float drop = 1.0 - d * d;
  float puff = (1.0 - d) * (1.0 - d);
  gl_FragColor = vec4(vColor.rgb * mix(0.35 + 0.65 * d, 1.0, vColor.a), vAlpha * mix(drop, puff, vColor.a));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const FLASH_SHAPES = 4;
let flashShapes: THREE.CanvasTexture[] | undefined;
/** Lopsided little flames: a few uneven tongues and no solid white disc in the middle. Built once. */
export function muzzleFlashShapes(): readonly THREE.CanvasTexture[] {
  if (flashShapes) return flashShapes;
  flashShapes = [];
  for (let shape = 0; shape < FLASH_SHAPES; shape++) {
    const element = document.createElement('canvas');
    element.width = element.height = 64;
    const ctx = element.getContext('2d')!;
    ctx.translate(32, 32);
    ctx.globalCompositeOperation = 'lighter';
    const tongues = 2 + (shape % 3);
    for (let i = 0; i < tongues; i++) {
      const angle = (i / tongues) * Math.PI * 2 + Math.sin(shape * 5.1 + i * 2.7) * 0.7;
      const length = 15 + 14 * Math.abs(Math.sin(shape * 3.3 + i * 4.9));
      const width = 4 + 3 * Math.abs(Math.sin(shape * 1.7 + i * 2.1));
      ctx.save();
      ctx.rotate(angle);
      const g = ctx.createLinearGradient(0, 0, length, 0);
      g.addColorStop(0, 'rgba(255,196,120,.85)');
      g.addColorStop(0.45, 'rgba(255,128,48,.5)');
      g.addColorStop(1, 'rgba(200,50,10,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(-2, 0);
      ctx.quadraticCurveTo(length * 0.35, -width, length, 0);
      ctx.quadraticCurveTo(length * 0.35, width, -2, 0);
      ctx.fill();
      ctx.restore();
    }
    const core = ctx.createRadialGradient(0, 0, 0, 0, 0, 10);
    core.addColorStop(0, 'rgba(255,190,120,.6)');
    core.addColorStop(1, 'rgba(255,120,40,0)');
    ctx.fillStyle = core;
    ctx.fillRect(-32, -32, 64, 64);
    const texture = new THREE.CanvasTexture(element);
    texture.colorSpace = THREE.SRGBColorSpace;
    flashShapes.push(texture);
  }
  return flashShapes;
}

export class CombatEffects {
  readonly root = new THREE.Group();
  /** Shared flash light (muzzle + camera flash). */
  readonly flashLight = new THREE.PointLight(0xffc27a, 0, 12, 2);
  private flashAge = 1;
  private flashDuration = 0;
  private flashPeak = 0;
  /** The flash now fading came from a gun (a gun never cuts a brighter camera flash short). */
  private flashFromGun = false;
  private readonly heat = new MuzzleHeat();
  private ownShots = 0;
  private otherShots = 0;
  private readonly calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? CALM_FLASH : 1;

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
  private readonly flashMaps = muzzleFlashShapes();

  // Decals
  private readonly decalMesh: THREE.InstancedMesh;
  private decalCursor = 0;

  // Blood that stays
  private readonly stainMesh: THREE.InstancedMesh;
  private readonly runMesh: THREE.InstancedMesh;
  private stainCursor = 0;
  private runCursor = 0;
  private readonly pools: Array<{ slot: number; x: number; y: number; z: number; size: number; turn: number; age: number }> = [];

  // Matter (blood and dust)
  private readonly iPos = new Float32Array(MAX_MATTER * 3);
  private readonly iVel = new Float32Array(MAX_MATTER * 3);
  private readonly iAlpha = new Float32Array(MAX_MATTER);
  private readonly iSize = new Float32Array(MAX_MATTER);
  private readonly iLife = new Float32Array(MAX_MATTER);
  private readonly iMax = new Float32Array(MAX_MATTER);
  /** Fall speed, air drag and growth (1/s) per particle. */
  private readonly iFall = new Float32Array(MAX_MATTER);
  private readonly iDrag = new Float32Array(MAX_MATTER);
  private readonly iGrow = new Float32Array(MAX_MATTER);
  /** Height of the floor it lands on. */
  private readonly iFloor = new Float32Array(MAX_MATTER);
  private readonly iPeak = new Float32Array(MAX_MATTER);
  /** Colour, and softness in w. */
  private readonly iColor = new Float32Array(MAX_MATTER * 4);
  private iCursor = 0;
  private iActive = false;
  private readonly matterGeometry = new THREE.BufferGeometry();
  readonly matterMaterial: THREE.ShaderMaterial;
  private readonly matterPoints: THREE.Points;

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

    for (let i = 0; i < MAX_FLASHES; i++) {
      const material = new THREE.SpriteMaterial({ map: this.flashMaps[0], color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.renderOrder = 6;
      this.flashSprites.push(sprite);
      this.root.add(sprite);
    }

    const decalMaterial = new THREE.MeshStandardMaterial({ map: textures.bulletHole(), color: 0x7a7268, transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.decalMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), decalMaterial, MAX_DECALS);
    for (let i = 0; i < MAX_DECALS; i++) this.decalMesh.setMatrixAt(i, this.zero);
    this.decalMesh.frustumCulled = false;
    this.decalMesh.renderOrder = 2;
    this.root.add(this.decalMesh);

    const stains = (map: THREE.Texture, count: number) => {
      const material = new THREE.MeshStandardMaterial({ map, color: 0xffffff, transparent: true, depthWrite: false, roughness: 0.32, metalness: 0, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
      const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, count);
      for (let i = 0; i < count; i++) mesh.setMatrixAt(i, this.zero);
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      this.root.add(mesh);
      return mesh;
    };
    this.stainMesh = stains(textures.bloodSplash(), MAX_STAINS);
    this.runMesh = stains(textures.bloodRuns(), MAX_RUNS);

    this.matterGeometry.setAttribute('position', new THREE.BufferAttribute(this.iPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.matterGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.iAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.matterGeometry.setAttribute('aSize', new THREE.BufferAttribute(this.iSize, 1).setUsage(THREE.DynamicDrawUsage));
    this.matterGeometry.setAttribute('aColor', new THREE.BufferAttribute(this.iColor, 4).setUsage(THREE.DynamicDrawUsage));
    this.matterMaterial = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 500 } },
      vertexShader: matterVertex, fragmentShader: matterFragment,
      transparent: true, depthWrite: false,
    });
    this.matterPoints = new THREE.Points(this.matterGeometry, this.matterMaterial);
    this.matterPoints.frustumCulled = false;
    this.matterPoints.visible = false;
    this.matterPoints.renderOrder = 4;
    this.root.add(this.matterPoints);
  }

  setPixelScale(drawingBufferHeight: number) {
    this.matterMaterial.uniforms.uScale.value = drawingBufferHeight * 0.5;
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
    for (let i = 0; i < MAX_STAINS; i++) this.stainMesh.setMatrixAt(i, this.zero);
    for (let i = 0; i < MAX_RUNS; i++) this.runMesh.setMatrixAt(i, this.zero);
    this.stainMesh.instanceMatrix.needsUpdate = this.runMesh.instanceMatrix.needsUpdate = true;
    this.stainCursor = this.runCursor = 0;
    this.pools.length = 0;
    this.iLife.fill(0);
    this.iAlpha.fill(0);
    this.iActive = false;
    this.matterPoints.visible = false;
    this.flashAge = this.flashDuration;
    this.flashLight.intensity = 0;
    this.heat.reset();
  }

  /** Light the shared flash light for a camera flash or a death (latest flash wins). */
  lightFlash(position: Vec3, color: number, peak: number, durationSeconds: number, distance: number) {
    this.flashLight.position.set(position.x, position.y, position.z);
    this.flashLight.color.set(color);
    this.flashLight.distance = distance;
    this.flashAge = 0;
    this.flashDuration = durationSeconds;
    this.flashPeak = peak;
    this.flashFromGun = false;
  }

  /**
   * Gun light at a point. The peak drops as shots follow each other, so holding the trigger gives a
   * low flutter instead of strobing the room.
   */
  muzzleLight(position: Vec3, peak: number, now: number) {
    const level = peak * this.heat.fire(now) * this.calm;
    if (!this.flashFromGun && this.flashAge < this.flashDuration && this.flashLight.intensity > level) return;
    this.lightFlash(position, 0xffa860, level, MUZZLE_LIGHT_SECONDS, MUZZLE_LIGHT_RANGE);
    this.flashFromGun = true;
  }

  /** Muzzle flash sprite + light at a world position (remote shooters). */
  muzzleFlash(position: Vec3, size: number, lightPeak: number, now: number) {
    const i = this.flashPool.acquire(now, MUZZLE_SPRITE_MS);
    const sprite = this.flashSprites[i];
    sprite.position.set(position.x, position.y, position.z);
    sprite.material.map = this.flashMaps[(Math.random() * FLASH_SHAPES) | 0];
    sprite.material.rotation = Math.random() * Math.PI * 2;
    sprite.visible = true;
    this.flashSize[i] = size * (0.8 + Math.random() * 0.4);
    this.muzzleLight(position, lightPeak, now);
  }

  /** A travelling tracer streak from `from` to `to`, starting `skip` metres out (clear of the shooter's own sights). */
  tracer(from: Vec3, to: Vec3, now: number, width = 0.004, skip = 0) {
    const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    if (!(length > skip + 0.3)) return;
    const life = ((length - skip + TRACER_LENGTH) / TRACER_SPEED) * 1000;
    const i = this.tracerPool.acquire(now, life);
    const s = skip / length;
    this.tracerFrom[i * 3] = from.x + (to.x - from.x) * s; this.tracerFrom[i * 3 + 1] = from.y + (to.y - from.y) * s; this.tracerFrom[i * 3 + 2] = from.z + (to.z - from.z) * s;
    this.tracerTo[i * 3] = to.x; this.tracerTo[i * 3 + 1] = to.y; this.tracerTo[i * 3 + 2] = to.z;
    this.tracerWidth[i] = width;
    this.tracersLive = true;
    this.tracerMesh.visible = true;
  }

  /** Running count of the local player's shots, or of everyone else's (spaces the tracers out). */
  countShot(own: boolean): number { return own ? this.ownShots++ : this.otherShots++; }

  /** Bullet hole on a surface with a known outward normal. */
  decal(position: Vec3, normal: Vec3, size = 0.09) {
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

  private placeStain(slot: number, x: number, y: number, z: number, size: number, turn: number) {
    this.q.setFromAxisAngle(this.v.set(1, 0, 0), -Math.PI / 2);
    this.q.multiply(this.q2.setFromAxisAngle(this.zAxis, turn));
    // Each a hair higher than the last: overlapping stains never flicker.
    this.m.compose(this.v2.set(x, y + 0.006 + (slot % 16) * 0.0006, z), this.q, this.s.setScalar(size));
    this.stainMesh.setMatrixAt(slot, this.m);
    this.stainMesh.instanceMatrix.needsUpdate = true;
  }

  /** Blood on the floor at a point (`y` = floor height). It stays until the round ends or newer blood needs the room. */
  stain(x: number, y: number, z: number, size: number): number {
    const slot = this.stainCursor;
    this.stainCursor = (this.stainCursor + 1) % MAX_STAINS;
    const old = this.pools.findIndex((p) => p.slot === slot);
    if (old >= 0) this.pools.splice(old, 1);
    this.placeStain(slot, x, y, z, size, Math.random() * Math.PI * 2);
    return slot;
  }

  /** Blood spreading slowly under someone who is down. */
  pool(x: number, y: number, z: number, size: number) {
    const turn = Math.random() * Math.PI * 2, slot = this.stain(x, y, z, size * 0.2);
    if (this.pools.length >= MAX_POOLS) this.pools.shift();
    this.pools.push({ slot, x, y, z, size, turn, age: 0 });
  }

  /** Blood thrown on a wall, running down it. `normal` is horizontal. */
  wallStain(position: Vec3, normal: Vec3, size: number) {
    const slot = this.runCursor;
    this.runCursor = (this.runCursor + 1) % MAX_RUNS;
    this.v.set(normal.x, 0, normal.z).normalize();
    this.q.setFromUnitVectors(this.zAxis, this.v);
    // Facing straight back is a half turn with no defined axis: always turn about the upright.
    if (this.v.z < -0.999) this.q.setFromAxisAngle(this.v2.set(0, 1, 0), Math.PI);
    const lift = 0.008 + (slot % 8) * 0.0008;
    this.m.compose(this.v2.set(position.x + this.v.x * lift, position.y - size * 0.22, position.z + this.v.z * lift), this.q, this.s.set(size * (Math.random() < 0.5 ? -1 : 1), size, 1));
    this.runMesh.setMatrixAt(slot, this.m);
    this.runMesh.instanceMatrix.needsUpdate = true;
  }

  private spawnMatter(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: THREE.Color, soft: number, size: number, life: number, alpha: number, fall: number, drag: number, grow: number, floor = 0) {
    const i = this.iCursor;
    this.iCursor = (this.iCursor + 1) % MAX_MATTER;
    this.iPos[i * 3] = x; this.iPos[i * 3 + 1] = y; this.iPos[i * 3 + 2] = z;
    this.iVel[i * 3] = vx; this.iVel[i * 3 + 1] = vy; this.iVel[i * 3 + 2] = vz;
    this.iColor[i * 4] = color.r; this.iColor[i * 4 + 1] = color.g; this.iColor[i * 4 + 2] = color.b; this.iColor[i * 4 + 3] = soft;
    this.iSize[i] = size; this.iMax[i] = life; this.iLife[i] = life; this.iPeak[i] = alpha;
    this.iFall[i] = fall; this.iDrag[i] = drag; this.iGrow[i] = grow; this.iFloor[i] = floor;
    this.iActive = true;
    this.matterPoints.visible = true;
  }

  /** Dark blood from a hit: droplets thrown along `dir` (shot direction) and a short-lived mist at the wound. */
  ichor(position: Vec3, dir: Vec3 | undefined, count = 26, force = 1, floor = 0) {
    const mist = Math.max(2, Math.min(6, Math.round(count / 7)));
    for (let n = 0; n < count + mist; n++) {
      const soft = n >= count;
      const theta = Math.random() * Math.PI * 2, phi = Math.acos(2 * Math.random() - 1);
      const sp = (soft ? 0.5 : 0.8 + Math.random() * 2.6) * force;
      let vx = Math.sin(phi) * Math.cos(theta) * sp, vy = Math.abs(Math.cos(phi)) * sp * 0.7 + (soft ? 0.1 : 0.6), vz = Math.sin(phi) * Math.sin(theta) * sp;
      if (dir) { const push = (soft ? 0.5 : 2.2) * force; vx += dir.x * push; vy += dir.y * push * 0.55; vz += dir.z * push; }
      const x = position.x + (Math.random() - 0.5) * 0.15, y = position.y + (Math.random() - 0.5) * 0.15, z = position.z + (Math.random() - 0.5) * 0.15;
      if (soft) this.spawnMatter(x, y, z, vx, vy, vz, BLOOD_MIST, 1, 0.34 + Math.random() * 0.2, 0.5 + Math.random() * 0.25, 0.85, 0.8, 3, 1.4, floor);
      else this.spawnMatter(x, y, z, vx, vy, vz, BLOOD_DROP, 0, 0.05 + Math.random() * 0.08, 0.8 + Math.random() * 0.8, 0.95, 9.5, 1.6, 0, floor);
    }
  }

  /** One small dust puff off a surface (unlit, so kept dark: it must not glow in an unlit room). */
  dust(position: Vec3, normal: Vec3 | undefined, size = 0.1) {
    const nx = normal?.x ?? 0, ny = normal?.y ?? 0, nz = normal?.z ?? 0;
    this.spawnMatter(position.x + nx * 0.03, position.y + ny * 0.03, position.z + nz * 0.03, nx * 0.7, ny * 0.7 + 0.15, nz * 0.7, DUST, 1, size, 0.32, 0.3, 0.2, 4, 3);
  }

  /** Count of live pooled effects (diagnostics). */
  liveCount(now: number) { return this.tracerPool.activeCount(now) + this.flashPool.activeCount(now); }

  update(dt: number, now: number) {
    // Flash light
    if (this.flashAge < this.flashDuration) {
      this.flashAge += dt;
      const t = Math.min(1, this.flashAge / this.flashDuration);
      this.flashLight.intensity = this.flashPeak * (this.flashFromGun ? 1 - t : t < 0.1 ? t / 0.1 : Math.pow(1 - t, 1.5));
    } else if (this.flashLight.intensity !== 0) this.flashLight.intensity = 0;

    // Spreading pools: quick at first, then barely moving.
    for (let i = this.pools.length - 1; i >= 0; i--) {
      const p = this.pools[i];
      p.age += dt;
      const t = Math.min(1, p.age / POOL_SECONDS);
      this.placeStain(p.slot, p.x, p.y, p.z, p.size * (0.2 + 0.8 * (1 - (1 - t) ** 3)), p.turn);
      if (t >= 1) this.pools.splice(i, 1);
    }

    // Muzzle sprites
    for (let i = 0; i < MAX_FLASHES; i++) {
      const sprite = this.flashSprites[i];
      if (!sprite.visible) continue;
      const p = this.flashPool.progress(i, now);
      if (p >= 1 || p < 0) { sprite.visible = false; continue; }
      sprite.scale.setScalar(this.flashSize[i] * (0.8 + 0.3 * p));
      sprite.material.opacity = 0.75 * this.calm * (1 - p);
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
        this.tracerMesh.setColorAt(i, this.color.setRGB(TRACER_GLOW * fade, TRACER_GLOW * 0.66 * fade, TRACER_GLOW * 0.32 * fade));
      }
      this.tracerMesh.instanceMatrix.needsUpdate = true;
      if (this.tracerMesh.instanceColor) this.tracerMesh.instanceColor.needsUpdate = true;
      if (!any) { this.tracersLive = false; this.tracerMesh.visible = false; }
    }

    // Matter
    if (this.iActive) {
      let alive = 0;
      for (let i = 0; i < MAX_MATTER; i++) {
        const life = this.iLife[i];
        if (life <= 0) { this.iAlpha[i] = 0; continue; }
        alive++;
        const next = life - dt;
        this.iLife[i] = next;
        const drag = Math.max(0, 1 - this.iDrag[i] * dt);
        this.iVel[i * 3] *= drag;
        this.iVel[i * 3 + 1] = this.iVel[i * 3 + 1] * drag - this.iFall[i] * dt;
        this.iSize[i] *= 1 + this.iGrow[i] * dt;
        this.iVel[i * 3 + 2] *= drag;
        this.iPos[i * 3] += this.iVel[i * 3] * dt;
        const y = this.iPos[i * 3 + 1] + this.iVel[i * 3 + 1] * dt;
        const floor = this.iFloor[i] + 0.015;
        if (y <= floor) { this.iPos[i * 3 + 1] = floor; this.iVel[i * 3] = 0; this.iVel[i * 3 + 1] = 0; this.iVel[i * 3 + 2] = 0; }
        else this.iPos[i * 3 + 1] = y;
        this.iPos[i * 3 + 2] += this.iVel[i * 3 + 2] * dt;
        this.iAlpha[i] = this.iPeak[i] * Math.max(0, Math.min(1, next / (this.iMax[i] * (this.iColor[i * 4 + 3] > 0 ? 1 : 0.4))));
      }
      (this.matterGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.matterGeometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
      (this.matterGeometry.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
      (this.matterGeometry.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
      if (alive === 0) { this.iActive = false; this.matterPoints.visible = false; }
    }
  }
}
