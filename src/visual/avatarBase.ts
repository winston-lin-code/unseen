/** Shared pieces of the player avatars: cached geometry, the lantern model and the base class. */
import * as THREE from 'three';
import type { PlayerState } from '../../shared/protocol';
import { hash01 } from './mapMood';
import type { TextureLibrary } from './textures';

const sharedGeometry = new Map<string, THREE.BufferGeometry>();
export function geo(key: string, make: () => THREE.BufferGeometry) {
  let geometry = sharedGeometry.get(key);
  if (!geometry) {
    geometry = make();
    geometry.userData.shared = true;
    sharedGeometry.set(key, geometry);
  }
  return geometry;
}

export function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

export interface AvatarContext {
  textures: TextureLibrary;
  refraction: boolean;
  cameraPosition: THREE.Vector3;
  /** Server-clock now for exposure / unveil timers (set by the world each frame). */
  serverNow?: number;
  /** 0..1 while the local player is the Unseen: humans glow warm ("predator sense"). */
  entityVision?: number;
  /** 0..1 while the local player is an Echo: the Unseen shows as a faint outline within 18 m. */
  echoVision?: number;
  /** 0..1 Cold Wind omen: carried flames lean and gutter. */
  wind?: number;
}

/** Fields the server is adding for "light is the weapon"; read defensively until they ship. */
export interface VeilFields { veil?: number; unveiledUntil?: number; focusing?: boolean; lantern?: boolean }
export function veilOf(player: PlayerState): VeilFields { return player as PlayerState & VeilFields; }

/** Shared lantern model (held by remote carriers, dropped on the ground, first-person). */
export function createLanternModel(textures: TextureLibrary, owned: Array<{ dispose(): void }>) {
  const group = new THREE.Group();
  const frame = new THREE.MeshStandardMaterial({ color: 0x2c2620, roughness: 0.6, metalness: 0.7 });
  const glass = new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffa24a, emissiveIntensity: 2.4, roughness: 0.2 });
  const flame = new THREE.SpriteMaterial({ map: textures.glow(), color: 0xffb066, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  owned.push(frame, glass, flame);
  const cap = new THREE.Mesh(geo('l-cap', () => new THREE.ConeGeometry(0.09, 0.07, 6).translate(0, 0.16, 0)), frame);
  const base = new THREE.Mesh(geo('l-base', () => new THREE.CylinderGeometry(0.08, 0.09, 0.03, 6)), frame);
  const body = new THREE.Mesh(geo('l-body', () => new THREE.CylinderGeometry(0.065, 0.065, 0.2, 6).translate(0, 0.1, 0)), glass);
  const handle = new THREE.Mesh(geo('l-handle', () => new THREE.TorusGeometry(0.05, 0.008, 4, 10, Math.PI).translate(0, 0.2, 0)), frame);
  const sprite = new THREE.Sprite(flame);
  sprite.position.y = 0.1;
  sprite.scale.setScalar(0.7);
  for (const m of [cap, base, body, handle]) m.castShadow = false;
  group.add(cap, base, body, handle, sprite);
  return { group, glass, flame, sprite };
}

export abstract class Avatar {
  readonly group = new THREE.Group();
  readonly role: PlayerState['role'];
  readonly alive: boolean;
  readonly name: string;
  protected readonly owned: Array<{ dispose(): void }> = [];
  protected lastX = 0;
  protected lastZ = 0;
  protected hasLast = false;
  protected stride = 0;
  protected speed = 0;
  protected readonly seed: number;

  constructor(player: PlayerState) {
    this.role = player.role;
    this.alive = player.alive;
    this.name = player.name;
    this.seed = hash01(player.id);
  }

  matches(player: PlayerState, source?: PlayerState) {
    return !source && player.role === this.role && player.alive === this.alive && player.name === this.name;
  }

  protected own<T extends { dispose(): void }>(resource: T) {
    this.owned.push(resource);
    return resource;
  }

  protected track(player: PlayerState, dt: number) {
    const { x, z } = player.position;
    if (!this.hasLast) {
      this.lastX = x;
      this.lastZ = z;
      this.hasLast = true;
    }
    const moved = Math.hypot(x - this.lastX, z - this.lastZ);
    this.lastX = x;
    this.lastZ = z;
    // Teleports (respawns) should not spin the legs.
    const step = moved > 2 ? 0 : moved;
    this.stride += step * 5.4;
    const instant = dt > 0 ? step / dt : 0;
    this.speed += (Math.min(8, instant) - this.speed) * Math.min(1, dt * 10);
  }

  abstract update(player: PlayerState, now: number, time: number, dt: number, visible: boolean): void;

  /** Transform-only placement (no animation state change); cheap enough for every call. */
  place(player: PlayerState, visible: boolean) {
    this.group.position.set(player.position.x, player.position.y, player.position.z);
    this.group.rotation.y = player.rotation;
    this.group.visible = visible;
  }

  dispose() {
    this.group.removeFromParent();
    for (const resource of this.owned) resource.dispose();
    this.owned.length = 0;
  }
}

