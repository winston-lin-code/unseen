import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { groundAt } from '../shared/maps/mapRules';
import { getMap, MAPS } from '../shared/maps/registry';
import { scaleMap } from '../shared/maps/scale';
import { dressHollowLane, isHollowLane, laneCasters, landmarks, redrawnHere, surveyLandmarks } from '../src/visual/hollowLane';
import { laneLamps, laneSurface, updateLane } from '../src/visual/hollowLane/laneMaterial';
import { bakeLaneLight, SPAN } from '../src/visual/hollowLane/moonlight';
import { planMapLights } from '../src/visual/mapMood';

// Unit tests see authored coordinates; the game plays in the spread layout.
const map = scaleMap(getMap('hollow-lane'), 1.6), moon = { x: 0.68, y: 0.72, z: -0.42 };
const group = new THREE.Group();
dressHollowLane(group, map, moon);
const street = group.getObjectByName('dressing:lane') as THREE.Mesh;

describe('Hollow Lane', () => {
  it('is the only map drawn this way', () => {
    expect(Object.values(MAPS).filter((m) => isHollowLane(m)).map((m) => m.id)).toEqual(['hollow-lane']);
  });

  it('draws something in place of every block it takes over', () => {
    const p = street.geometry.getAttribute('position');
    for (const box of map.geometry.filter((b) => redrawnHere(b) && (b.collisionId || b.id.startsWith('tree-canopy-')))) {
      const around = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3().copy(box.position as THREE.Vector3), new THREE.Vector3(box.size.x + 0.5, box.size.y + 0.5, box.size.z + 0.5)), drawn = new THREE.Box3(), v = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); if (around.containsPoint(v)) drawn.expandByPoint(v); }
      const size = drawn.getSize(new THREE.Vector3());
      expect.soft(drawn.isEmpty() ? 0 : size.x / box.size.x, `${box.id} x`).toBeGreaterThan(0.6);
      expect.soft(drawn.isEmpty() ? 0 : size.z / box.size.z, `${box.id} z`).toBeGreaterThan(0.6);
    }
  });

  it('builds with few meshes and keeps the same geometry when the map comes round again', () => {
    expect(group.children.length).toBeLessThanOrEqual(5);
    const again = new THREE.Group();
    dressHollowLane(again, map, moon);
    expect((again.getObjectByName('dressing:lane') as THREE.Mesh).geometry).toBe(street.geometry);
  });

  it('names its landmarks where the objects stand', () => {
    surveyLandmarks(map);
    const at = (id: string) => map.geometry.find((b) => b.id === id)!.position;
    for (const [spot, id] of [[landmarks.truck, 'ice-cream-van'], [landmarks.bus, 'school-bus'], [landmarks.van, 'moving-truck'], [landmarks.parkedCars.sedan, 'stalled-sedan'], [landmarks.parkedCars.pickup, 'parked-pickup'], [landmarks.streetlights[0], 'streetlight-pole']] as const) expect(Math.hypot(spot.x - at(id).x, spot.z - at(id).z), id).toBeLessThan(0.05);
    expect(landmarks.tvWindows).toHaveLength(1);
    expect(landmarks.litWindows[0]).toEqual(landmarks.tvWindows[0]);
    expect(landmarks.pumpkins.length).toBeGreaterThan(8);
    // Each mailbox leans on something solid, and its front is in reach.
    for (const m of landmarks.mailboxes) { expect(map.collisions.some((c) => Math.hypot(Math.max(c.minX - m.x, 0, m.x - c.maxX), Math.max(c.minZ - m.z, 0, m.z - c.maxZ)) < 0.35)).toBe(true); expect(groundAt(map, m.x, m.z)).toBeLessThan(0.3); }
  });

  it('hangs the old lamp at the end of its arm', () => {
    const lamp = planMapLights(map, 'suburb').find((l) => l.id === 'old-lamp-pole-lamp')!;
    expect(lamp.position.z - map.geometry.find((b) => b.id === 'old-lamp-pole')!.position.z).toBeGreaterThan(8);
  });

  it('bakes shadow away from the moon and lamplight up to the nearest wall', () => {
    const wall = { minX: -0.5, maxX: 0.5, minZ: -10, maxZ: 10, top: 4 };
    const light = bakeLaneLight({ minX: -12, maxX: 12, minZ: -12, maxZ: 12 }, [wall], [{ x: 3, y: 2, z: 0, color: [1, 1, 1], power: 2, reach: 8 }], { x: 1, y: 1, z: 0 });
    const texel = (x: number, z: number) => (Math.floor((z - light.minZ) * 4) * light.width + Math.floor((x - light.minX) * 4)) * 4, reach = (x: number) => light.shade[texel(x, 0)] / 255 * SPAN - 1;
    expect(reach(-2)).toBeGreaterThan(1.5); expect(reach(2)).toBeLessThan(0);
    expect(light.lamps[texel(2, 0)]).toBeGreaterThan(60); expect(light.lamps[texel(-2, 0)]).toBe(0);
    expect(laneCasters(map).length).toBeGreaterThan(100);
  });

  it('lets lamps fail and takes blackouts', () => {
    laneLamps.truck = 0;
    const material = laneSurface(new THREE.MeshStandardMaterial(), 'kit'), shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    material.onBeforeCompile(shader as never, undefined as never);
    updateLane(5, undefined, 0);
    expect((shader.uniforms.uLaneLevel.value as number[]).filter((v) => v === 0)).toHaveLength(1);
    expect(shader.fragmentShader).toContain('directLight.color *= laneMoon');
    laneLamps.truck = 1;
  });
});
