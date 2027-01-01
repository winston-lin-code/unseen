/**
 * Sound-sight (the Unseen only): soft rings drawn through walls where recent sounds were made.
 * Gentle by design: low alpha, additive, no player outlines, and silent movement leaves nothing.
 * A fixed pool of billboard sprites; new noise ids spawn a ring, the oldest ring is recycled.
 */
import * as THREE from 'three';
import type { NoiseState, PlayerState } from '../../shared/protocol';
import { SOUND_SIGHT, SlotPool, soundSightAlpha, soundSightColor, soundSightEligible, soundSightRadius } from './wave3Math';
import type { TextureLibrary } from './textures';

export class SoundSight {
  readonly root = new THREE.Group();
  private readonly sprites: THREE.Sprite[] = [];
  private readonly materials: THREE.SpriteMaterial[] = [];
  private readonly pool = new SlotPool(SOUND_SIGHT.maxRings);
  private readonly radius = new Float32Array(SOUND_SIGHT.maxRings);
  /** Noise ids already turned into a ring (or rejected), with when they can be forgotten. */
  private readonly seen = new Map<string, number>();
  private enabled = false;
  private level = 0;

  constructor(textures: TextureLibrary) {
    const ring = textures.ring();
    for (let i = 0; i < SOUND_SIGHT.maxRings; i++) {
      const material = new THREE.SpriteMaterial({ map: ring, color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.renderOrder = 30;
      sprite.frustumCulled = false;
      this.materials.push(material);
      this.sprites.push(sprite);
      this.root.add(sprite);
    }
  }

  /** Only the living Unseen sees sound. */
  setEnabled(on: boolean) {
    if (on === this.enabled) return;
    this.enabled = on;
    if (!on) this.clear();
  }

  clear() {
    this.pool.clear();
    for (const s of this.sprites) s.visible = false;
  }

  /**
   * Feed the latest snapshot noises (call per snapshot). Spawns a ring for each new eligible noise.
   * Every id is remembered even when rejected so it never pops in later.
   */
  ingest(noises: readonly NoiseState[] | undefined, viewer: { x: number; z: number }, localId: string, players: readonly PlayerState[], now: number) {
    if (this.seen.size > 256) for (const [id, until] of this.seen) if (until < now) this.seen.delete(id);
    if (!noises) return;
    for (const noise of noises) {
      if (!noise || typeof noise.id !== 'string') continue;
      // The shot event supplies the muzzle location for each round, even at long range.
      // Its snapshot noise is also used by the minimap, but must not draw a second ring.
      if (noise.kind === 'gunfire') continue;
      const key = `${noise.kind}:${noise.id}`;
      if (this.seen.has(key)) continue;
      this.seen.set(key, now + 15_000);
      if (!this.enabled || !soundSightEligible(noise, viewer, localId, players)) continue;
      this.spawn(noise.kind, noise.position, now);
    }
  }

  /** Spawn a ring directly (e.g. a gunshot event before the noise arrives). */
  spawn(kind: string, position: { x: number; y: number; z: number }, now: number) {
    if (!this.enabled) return;
    const i = this.pool.acquire(now, SOUND_SIGHT.lifeMs);
    const sprite = this.sprites[i];
    sprite.position.set(position.x, Math.max(0.6, (position.y || 0) + (kind === 'gunfire' ? 0 : kind === 'bell' ? 2 : 0.9)), position.z);
    this.materials[i].color.setHex(soundSightColor(kind));
    this.radius[i] = soundSightRadius(kind);
    sprite.visible = true;
  }

  update(dt: number, now: number) {
    this.level += ((this.enabled ? 1 : 0) - this.level) * Math.min(1, dt * 4);
    for (let i = 0; i < this.sprites.length; i++) {
      const sprite = this.sprites[i];
      if (!sprite.visible) continue;
      const p = this.pool.progress(i, now);
      if (p < 0 || p >= 1) { sprite.visible = false; continue; }
      const grow = 1 - (1 - p) * (1 - p);
      sprite.scale.setScalar(0.4 + this.radius[i] * 2 * grow);
      this.materials[i].opacity = soundSightAlpha(p) * this.level;
    }
  }

  get activeCount() {
    let n = 0;
    for (const s of this.sprites) if (s.visible) n++;
    return n;
  }
}
