/** Purge things in the world: pipe bombs, trip alarms, and the heat of living soldiers the Unseen senses through walls. */
import * as THREE from 'three';
import type { AlarmState, BombState, PlayerState } from '../../shared/protocol';
import type { TextureLibrary } from './textures';

const BEAM_IDLE = 0.28, MAX_AURAS = 8;

/** A beam that crosses your own eye must not fill the view: it fades out over the last metre and a half. */
function fadeNear(material: THREE.MeshBasicMaterial): THREE.MeshBasicMaterial {
  material.onBeforeCompile = function (shader, renderer) {
    THREE.Material.prototype.onBeforeCompile.call(this, shader, renderer);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float vBeamDepth;').replace('#include <project_vertex>', '#include <project_vertex>\nvBeamDepth = -mvPosition.z;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vBeamDepth;').replace('#include <opaque_fragment>', 'diffuseColor.a *= smoothstep( 0.4, 1.9, vBeamDepth );\n#include <opaque_fragment>');
  };
  material.customProgramCacheKey = () => 'alarm-beam';
  return material;
}

interface BombVisual { group: THREE.Group; lamp: THREE.MeshBasicMaterial; spin: number }
interface AlarmVisual { group: THREE.Group; beam: THREE.MeshBasicMaterial; lamp: THREE.MeshBasicMaterial }

/** Green while healthy, through amber, to the dark red of someone one slash from falling. */
export function auraColor(health: number, max: number, out = new THREE.Color()): THREE.Color {
  const f = Math.max(0, Math.min(1, health / Math.max(1, max)));
  return f > 0.9 ? out.set(0x12d45a) : f > 0.6 ? out.set(0xe8a800) : f > 0.3 ? out.set(0xf05a10) : out.set(0xe01010);
}

export class PurgeGear {
  readonly root = new THREE.Group();
  private readonly bombs = new Map<string, BombVisual>();
  private readonly alarms = new Map<string, AlarmVisual>();
  private readonly auras: THREE.Sprite[] = [];
  private readonly pipe = new THREE.CylinderGeometry(0.045, 0.045, 0.26, 10).rotateZ(Math.PI / 2);
  private readonly cap = new THREE.CylinderGeometry(0.056, 0.056, 0.05, 10).rotateZ(Math.PI / 2);
  private readonly bulb = new THREE.SphereGeometry(0.02, 8, 6);
  private readonly box = new THREE.BoxGeometry(0.16, 0.1, 0.07);
  private readonly line = new THREE.CylinderGeometry(0.006, 0.006, 1, 5, 1, true).rotateX(Math.PI / 2);
  private readonly steel = new THREE.MeshStandardMaterial({ color: 0x565a5c, metalness: 0.7, roughness: 0.45 });
  private readonly dark = new THREE.MeshStandardMaterial({ color: 0x1d2022, metalness: 0.3, roughness: 0.6 });

  constructor(textures: TextureLibrary) {
    for (let i = 0; i < MAX_AURAS; i++) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: textures.glow(), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false }));
      sprite.visible = false; sprite.renderOrder = 31; sprite.scale.set(0.95, 2.1, 1);
      this.auras.push(sprite); this.root.add(sprite);
    }
  }

  private makeBomb(): BombVisual {
    const group = new THREE.Group(), lamp = new THREE.MeshBasicMaterial({ color: 0xff3020 });
    const light = new THREE.Mesh(this.bulb, lamp); light.position.y = 0.055;
    const caps = [-0.13, 0.13].map((x) => { const m = new THREE.Mesh(this.cap, this.dark); m.position.x = x; return m; });
    group.add(new THREE.Mesh(this.pipe, this.steel), ...caps, light);
    this.root.add(group);
    return { group, lamp, spin: Math.random() * 6 };
  }

  private makeAlarm(alarm: AlarmState): AlarmVisual {
    const group = new THREE.Group(), beam = fadeNear(new THREE.MeshBasicMaterial({ color: 0xff2a1c, transparent: true, opacity: BEAM_IDLE, blending: THREE.AdditiveBlending, depthWrite: false }));
    const lamp = new THREE.MeshBasicMaterial({ color: 0xff3020 });
    const from = new THREE.Vector3(alarm.from.x, alarm.from.y, alarm.from.z), to = new THREE.Vector3(alarm.to.x, alarm.to.y, alarm.to.z);
    const body = new THREE.Mesh(this.box, this.dark), bulb = new THREE.Mesh(this.bulb, lamp), ray = new THREE.Mesh(this.line, beam);
    bulb.position.set(0, 0.06, 0);
    ray.position.set(0, 0, from.distanceTo(to) / 2); ray.scale.z = from.distanceTo(to);
    group.add(body, bulb, ray); group.position.copy(from); group.lookAt(to);
    this.root.add(group);
    return { group, beam, lamp };
  }

  update(bombs: readonly BombState[], alarms: readonly AlarmState[], now: number, dt: number) {
    for (const bomb of bombs) {
      let v = this.bombs.get(bomb.id);
      if (!v) { this.bombs.set(bomb.id, v = this.makeBomb()); v.group.position.set(bomb.position.x, bomb.position.y, bomb.position.z); }
      const p = v.group.position, before = p.y, k = 1 - Math.exp(-dt * 22);
      p.x += (bomb.position.x - p.x) * k; p.y += (bomb.position.y - p.y) * k; p.z += (bomb.position.z - p.z) * k;
      if (Math.abs(p.y - before) > 0.002) { v.spin += dt * 11; v.group.rotation.set(0, v.spin * 0.4, v.spin); } else v.group.rotation.z = 0;
      // Blinks faster as the fuse runs down.
      const left = Math.max(0, bomb.explodesAt - now), beat = left > 1200 ? 300 : left > 500 ? 150 : 70;
      v.lamp.color.setHex(left % beat < beat / 2 ? 0xff4020 : 0x300500);
    }
    for (const [id, v] of this.bombs) if (!bombs.some((b) => b.id === id)) { this.root.remove(v.group); v.lamp.dispose(); this.bombs.delete(id); }
    for (const alarm of alarms) {
      let v = this.alarms.get(alarm.id);
      if (!v) this.alarms.set(alarm.id, v = this.makeAlarm(alarm));
      const ringing = alarm.trippedUntil > now, on = ringing && now % 240 < 120;
      v.beam.opacity = ringing ? (on ? 0.9 : 0.15) : BEAM_IDLE;
      v.lamp.color.setHex(ringing ? (on ? 0xffffff : 0xff2010) : 0xff3020);
    }
    for (const [id, v] of this.alarms) if (!alarms.some((a) => a.id === id)) { this.root.remove(v.group); v.beam.dispose(); v.lamp.dispose(); this.alarms.delete(id); }
  }

  /** `strength` 0..1 while the Unseen is sensing. */
  sense(players: readonly PlayerState[], strength: number, maxHealth: number, time: number) {
    let i = 0;
    if (strength > 0.01) for (const p of players) {
      if (p.role !== 'human' || !p.alive || i >= MAX_AURAS) continue;
      const sprite = this.auras[i++], material = sprite.material;
      auraColor(p.health, maxHealth, material.color);
      material.opacity = strength * (0.62 + 0.14 * Math.sin(time * 5 + i));
      sprite.position.set(p.position.x, p.position.y + 0.95, p.position.z); sprite.visible = true;
    }
    for (; i < MAX_AURAS; i++) this.auras[i].visible = false;
  }

  clear() { this.update([], [], 0, 0); this.sense([], 0, 100, 0); }
}
