/**
 * Broken glass: shards thrown from where a bottle burst, bouncing once and then lying on the floor
 * for a while. One instanced draw call, whatever is broken.
 */
import * as THREE from 'three';

interface P { x: number; y: number; z: number }
interface Shard { x: number; y: number; z: number; vx: number; vy: number; vz: number; axis: THREE.Vector3; angle: number; spin: number; size: number; floor: number; age: number; live: boolean; resting: boolean }

const SHARDS = 240;
const PER_BOTTLE = 34;
const LIE_SECONDS = 25;
const SHRINK_SECONDS = 1.5;
/** Lying pieces sit this far up, clear of floor boards, rugs and stains. */
const LIFT = 0.03;

export class GlassShards {
  readonly mesh: THREE.InstancedMesh;
  private readonly shards: Shard[] = [];
  private cursor = 0;
  private active = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly at = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly none = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor() {
    // A thin crooked triangle.
    const shape = new THREE.Shape([new THREE.Vector2(-0.5, -0.35), new THREE.Vector2(0.55, -0.2), new THREE.Vector2(-0.1, 0.6)]);
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.07, bevelEnabled: false }).rotateX(-Math.PI / 2);
    const material = new THREE.MeshStandardMaterial({ color: 0x5fae8c, emissive: 0x143a2a, emissiveIntensity: 0.6, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
    this.mesh = new THREE.InstancedMesh(geometry, material, SHARDS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    for (let i = 0; i < SHARDS; i++) {
      this.shards.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, axis: new THREE.Vector3(1, 0, 0), angle: 0, spin: 0, size: 0, floor: 0, age: 0, live: false, resting: false });
      this.mesh.setMatrixAt(i, this.none);
    }
  }

  /** `velocity` is how the bottle was travelling; `floorAt` gives the floor under each shard. */
  burst(p: P, velocity: P, floorAt: (p: P) => number) {
    for (let n = 0; n < PER_BOTTLE; n++) {
      const s = this.shards[this.cursor];
      this.cursor = (this.cursor + 1) % SHARDS;
      const turn = Math.random() * Math.PI * 2, out = 0.6 + Math.random() * 2.4;
      s.x = p.x + Math.cos(turn) * 0.06; s.y = p.y + 0.05 + Math.random() * 0.2; s.z = p.z + Math.sin(turn) * 0.06;
      s.vx = Math.cos(turn) * out + velocity.x * 0.22; s.vy = 0.6 + Math.random() * 2.4; s.vz = Math.sin(turn) * out + velocity.z * 0.22;
      s.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      s.angle = Math.random() * 6; s.spin = (Math.random() - 0.5) * 30;
      s.size = 0.025 + Math.random() ** 2 * 0.075;
      s.floor = floorAt(p); s.age = 0; s.live = true; s.resting = false;
    }
    this.active = 1;
    this.mesh.visible = true;
  }

  update(dt: number) {
    if (!this.active) return;
    this.active = 0;
    this.shards.forEach((s, i) => {
      if (!s.live) return;
      s.age += dt;
      if (s.age > LIE_SECONDS) { s.live = false; this.mesh.setMatrixAt(i, this.none); this.active++; return; }
      this.active++;
      if (s.resting && s.age < LIE_SECONDS - SHRINK_SECONDS) return;
      if (!s.resting) {
        s.vy -= 9.8 * dt;
        s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt; s.angle += s.spin * dt;
        if (s.y <= s.floor + LIFT && s.vy < 0) {
          s.y = s.floor + LIFT;
          if (s.vy < -1.4) { s.vy *= -0.3; s.vx *= 0.5; s.vz *= 0.5; s.spin *= 0.5; }
          else { s.resting = true; s.axis.set((Math.random() - 0.5) * 0.35, 1, (Math.random() - 0.5) * 0.35).normalize(); }
        }
      }
      const size = s.size * Math.min(1, (LIE_SECONDS - s.age) / SHRINK_SECONDS);
      this.m.compose(this.at.set(s.x, s.y, s.z), this.q.setFromAxisAngle(s.axis, s.angle), this.s.setScalar(size));
      this.mesh.setMatrixAt(i, this.m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = this.active > 0;
  }

  /** How many shards are in the air or on the floor (diagnostics). */
  get count() { return this.shards.filter((s) => s.live).length; }

  clear() {
    this.shards.forEach((s, i) => { s.live = false; this.mesh.setMatrixAt(i, this.none); });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = false;
    this.active = 0;
  }
}
