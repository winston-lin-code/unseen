/**
 * The great machine of a place: a switch anyone can find and the flood of light it throws. One point
 * light exists from the start and only changes brightness, so starting it never recompiles a shader.
 */
import * as THREE from 'three';
import type { MachineState } from '../../shared/protocol';
import type { GrayboxMap } from '../../shared/maps/types';
import type { TextureLibrary } from './textures';
import { rides } from './placeDressing';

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

  constructor(textures: TextureLibrary) {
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
    this.state = undefined; this.power = 0; rides.power = 0; this.light.intensity = 0; this.glow.opacity = 0;
    this.panel.visible = !!m;
    if (!m) return;
    this.panel.position.set(m.position.x, m.position.y, m.position.z);
    this.light.position.set(m.center.x, m.center.y, m.center.z); this.glowSprite.position.copy(this.light.position);
    this.light.color.setHex(m.color); this.light.distance = m.radius * 1.5; this.glow.color.setHex(m.color);
  }

  setState(state: MachineState | undefined) { this.state = state; }

  update(dt: number, time: number, reducedMotion: boolean) {
    const phase = this.state?.phase ?? 'ready', on = phase === 'running' ? 1 : 0;
    this.power += (on - this.power) * Math.min(1, dt * (on ? 1.6 : 3.5));
    rides.power = this.power;
    const shimmer = reducedMotion ? 1 : 0.94 + 0.06 * Math.sin(time * 5.1);
    this.light.intensity = 150 * this.power * shimmer;
    this.glow.opacity = 0.32 * this.power * shimmer;
    const beat = phase === 'ready' ? 0.55 + 0.45 * Math.sin(time * 2.6) : phase === 'wrecked' && !reducedMotion ? Number(Math.sin(time * 31) * Math.sin(time * 7) > 0.3) : 1;
    this.color.setHex(LAMP[phase]).multiplyScalar(0.35 + beat * 0.9);
    this.lamp.color.copy(this.color); this.halo.color.setHex(LAMP[phase]); this.halo.opacity = phase === 'resting' ? 0.08 : 0.2 + beat * 0.35;
    this.lever.rotation.z += ((on ? -2.3 : phase === 'wrecked' ? -1.2 : -0.35) - this.lever.rotation.z) * Math.min(1, dt * 8);
  }
}
