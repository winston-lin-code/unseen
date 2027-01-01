/**
 * The great machine of a place: a switch anyone can find and the flood of light it throws. One point
 * light exists from the start and only changes brightness, so starting it never recompiles a shader.
 * Being wrecked shows from across the street: it stutters while the Unseen is at it, dies in sparks, and
 * until it is mended only a sick red glimmer and a little smoke come out of it.
 */
import * as THREE from 'three';
import type { ChannelState, MachineState } from '../../shared/protocol';
import type { GrayboxMap } from '../../shared/maps/types';
import type { BurstOptions } from './effects';
import type { TextureLibrary } from './textures';
import { rides } from './placeDressing';

type Point = { x: number; y: number; z: number };
interface Fx { burst(p: Point, count: number, color: number, opts: BurstOptions): void; puff(p: Point, count: number, color: number, opts: BurstOptions): void }
const SPARK: BurstOptions = { speed: 2.6, up: 0.8, life: 0.7, size: 0.026, gravity: 8, drag: 1.2, jitter: 0.1 };
const SMOKE: BurstOptions = { speed: 0.12, up: 0.5, life: 2.6, size: 0.34, gravity: -0.05, drag: 0.6, jitter: 0.25, alpha: 0.2, grow: 2.2 };
/** Seconds of dying light after the last wrench. */
const DEATH = 2.2;
/** 0 or near 1, in ragged bursts: a loose wire, never a regular blink. */
export function looseWire(time: number): number {
  return Math.sin(time * 41) * Math.sin(time * 17.3) * Math.sin(time * 2.9) > 0.16 ? 1 : 0;
}

const LAMP = { ready: 0xffb030, running: 0x8dff9a, resting: 0x6a3a20, wrecked: 0xff2a1a } as const;

export class MachineView {
  readonly group = new THREE.Group();
  /** 0..1 how lit it is now. */
  power = 0;
  private readonly light = new THREE.PointLight(0xffffff, 0, 30, 1.5);
  private readonly lamp = new THREE.MeshBasicMaterial({ color: 0xffb030 });
  private readonly halo: THREE.SpriteMaterial;
  private readonly glow: THREE.SpriteMaterial;
  private readonly lever = new THREE.Group();
  private readonly glowSprite: THREE.Sprite;
  private readonly color = new THREE.Color();
  private state?: MachineState;

  /** How dead the lights around it are, 0..1: a place that bakes its own lamplight puts them out by this. */
  darkness = 0;
  get spot() { return { x: this.center.x, z: this.center.z, darkness: this.darkness }; }
  private readonly center = new THREE.Vector3();
  private wreck?: Pick<ChannelState, 'startedAt' | 'endsAt'>;
  private phase?: MachineState['phase'];
  /** Seconds since it was wrecked. */
  private dead = Infinity;
  private nextSpark = 0;
  private nextSmoke = 0;
  private mapColor = 0xffffff;

  constructor(textures: TextureLibrary, private readonly fx: Fx) {
    const iron = new THREE.MeshStandardMaterial({ color: 0x3f4a4c, roughness: 0.5, metalness: 0.6 }), brass = new THREE.MeshStandardMaterial({ color: 0xb8903c, roughness: 0.4, metalness: 0.7 });
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = this.panel) => { const mesh = new THREE.Mesh(geometry, material); mesh.position.set(x, y, z); parent.add(mesh); return mesh; };
    add(new THREE.CylinderGeometry(0.24, 0.3, 0.08, 14), iron, 0, 0.04, 0);
    add(new THREE.CylinderGeometry(0.07, 0.09, 0.95, 10), iron, 0, 0.5, 0);
    add(new THREE.BoxGeometry(0.5, 0.42, 0.26), iron, 0, 1.12, 0);
    add(new THREE.BoxGeometry(0.42, 0.05, 0.3), brass, 0, 1.35, 0);
    add(new THREE.SphereGeometry(0.09, 12, 10), this.lamp, 0, 1.46, 0);
    this.lever.position.set(0.3, 1.1, 0); this.panel.add(this.lever);
    add(new THREE.CylinderGeometry(0.022, 0.022, 0.42, 8), brass, 0, 0.2, 0, this.lever);
    add(new THREE.SphereGeometry(0.06, 10, 8), new THREE.MeshStandardMaterial({ color: 0xb8262e, roughness: 0.4 }), 0, 0.42, 0, this.lever);
    const soft = (color: number) => new THREE.SpriteMaterial({ map: textures.glow(), color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.halo = soft(0xffb030); this.glow = soft(0xffffff);
    const halo = new THREE.Sprite(this.halo); halo.scale.setScalar(0.9); halo.position.y = 1.46; this.panel.add(halo);
    this.glowSprite = new THREE.Sprite(this.glow); this.glowSprite.scale.setScalar(9);
    this.group.add(this.panel, this.light, this.glowSprite);
    this.group.visible = true; this.panel.visible = false;
  }
  private readonly panel = new THREE.Group();

  setMap(map: GrayboxMap) {
    const m = map.machine;
    this.state = undefined; this.phase = undefined; this.dead = Infinity; this.darkness = 0; this.power = 0; rides.power = 0; this.light.intensity = 0; this.glow.opacity = 0;
    this.panel.visible = !!m;
    if (!m) return;
    this.panel.position.set(m.position.x, m.position.y, m.position.z);
    this.light.position.set(m.center.x, m.center.y, m.center.z); this.glowSprite.position.copy(this.light.position);
    this.center.copy(this.light.position); this.mapColor = m.color;
    this.light.color.setHex(m.color); this.light.distance = m.radius * 1.5; this.glow.color.setHex(m.color);
  }

  /** `wreck`: the Unseen's hands are in it now. */
  setState(state: MachineState | undefined, wreck?: Pick<ChannelState, 'startedAt' | 'endsAt'>) { this.state = state; this.wreck = state ? wreck : undefined; }

  update(dt: number, time: number, reducedMotion: boolean, serverNow = 0) {
    const phase = this.state?.phase ?? 'ready', on = phase === 'running' ? 1 : 0;
    this.power += (on - this.power) * Math.min(1, dt * (on ? 1.6 : 3.5));
    rides.power = this.power;
    const shimmer = reducedMotion ? 1 : 0.94 + 0.06 * Math.sin(time * 5.1);
    this.light.intensity = 150 * this.power * shimmer;
    this.glow.opacity = 0.32 * this.power * shimmer;
    this.glowSprite.scale.setScalar(9);
    this.fail(dt, time, phase, reducedMotion, serverNow);
    const beat = phase === 'ready' ? 0.55 + 0.45 * Math.sin(time * 2.6) : phase === 'wrecked' && !reducedMotion ? Number(Math.sin(time * 31) * Math.sin(time * 7) > 0.3) : 1;
    this.color.setHex(LAMP[phase]).multiplyScalar(0.35 + beat * 0.9);
    this.lamp.color.copy(this.color); this.halo.color.setHex(LAMP[phase]); this.halo.opacity = phase === 'resting' ? 0.08 : 0.2 + beat * 0.35;
    this.lever.rotation.z += ((on ? -2.3 : phase === 'wrecked' ? -1.2 : -0.35) - this.lever.rotation.z) * Math.min(1, dt * 8);
  }

  /** Sabotage: stutter while it happens, sparks as it gives up, a dull red heart for as long as it stays wrecked. */
  private fail(dt: number, time: number, phase: MachineState['phase'], calm: boolean, serverNow: number) {
    if (phase !== this.phase) {
      // A late joiner finds it already dead; everybody else sees it die.
      if (phase === 'wrecked') this.dead = this.phase === undefined ? DEATH : 0;
      this.phase = phase; this.nextSpark = 0;
    }
    const wrecked = phase === 'wrecked', hands = !wrecked && !!this.wreck && serverNow < this.wreck.endsAt + 300;
    this.darkness = 0;
    if (!wrecked && !hands) { this.light.color.setHex(this.mapColor); this.glow.color.setHex(this.mapColor); return; }
    const live = calm ? 0.5 : looseWire(time);
    const { x, y, z } = this.center, at = this.at;
    this.nextSpark -= dt;
    if (hands) {
      // Its lights gasp harder the further the Unseen gets.
      const far = Math.max(0, Math.min(1, (serverNow - this.wreck!.startedAt) / Math.max(1, this.wreck!.endsAt - this.wreck!.startedAt)));
      this.light.color.setHex(this.mapColor); this.glow.color.setHex(this.mapColor);
      this.light.intensity = this.light.intensity * (1 - far * 0.9 * (1 - live)) + (8 + 14 * far) * live;
      this.glow.opacity = this.glow.opacity * (1 - far * 0.9 * (1 - live)) + 0.07 * live;
      this.darkness = far * 0.9 * (1 - live);
      if (this.nextSpark <= 0) { this.nextSpark = 0.5 - 0.3 * far; this.fx.burst(at.set(this.panel.position.x, this.panel.position.y + 1.2, this.panel.position.z), 4, 0xffcf90, SPARK); }
      return;
    }
    this.dead += dt;
    const dying = Math.max(0, 1 - this.dead / DEATH);
    this.darkness = 1 - (dying > 0 ? 0.6 : 0.16) * live;
    this.light.color.setHex(0xff4a22); this.glow.color.setHex(0xff5a30);
    this.light.intensity = (calm ? 7 : 4 + 9 * live) + 30 * dying * live;
    this.glow.opacity = (calm ? 0.07 : 0.03 + 0.08 * live) + 0.2 * dying * live;
    this.glowSprite.scale.setScalar(4);
    if (this.nextSpark <= 0) {
      // A shower as it dies, then a spit now and again, never on a beat.
      this.nextSpark = dying > 0 ? 0.16 : 1.4 + 3.6 * Math.random();
      const side = Math.random() < 0.5 ? -1 : 1;
      this.fx.burst(at.set(x + side * (0.4 + Math.random()), y - 0.4 - Math.random() * 1.3, z + 1.1), dying > 0 ? 9 : 6, 0xffc27a, SPARK);
      if (dying > 0.6) this.fx.burst(at.set(this.panel.position.x, this.panel.position.y + 1.2, this.panel.position.z), 8, 0xffcf90, SPARK);
    }
    this.nextSmoke -= dt;
    if (this.nextSmoke <= 0) { this.nextSmoke = 0.55; this.fx.puff(at.set(x + 0.6, y - 0.3, z + 0.4), 1, 0x2a2624, SMOKE); }
  }
  private readonly at = new THREE.Vector3();
}
