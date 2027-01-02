import { passages } from '../../../shared/maps/passages';
/**
 * Hollow Lane, Halloween night, everyone gone. Draws the street in place of the plain blocks of its map
 * data: same footprints, same heights, its own light. Everything here is render-only, and everything
 * that does not move is one mesh.
 */
import * as THREE from 'three';
import { groundAt } from '../../../shared/maps/mapRules';
import type { GrayboxMap, MapBox } from '../../../shared/maps/types';
import { hash01 } from '../mapMood';
import { buildHorizon, plantWoods, woods } from './horizon';
import { buildHouses, glowInto } from './houses';
import { landmarks, surveyLandmarks } from './landmarks';
import { LaneKit } from './laneKit';
import { laneKitMaterial, useLaneLight } from './laneMaterial';
import { type BakedLamp, bakeLaneLight, type Caster, type LaneLight } from './moonlight';
import { buildStreet } from './street';
import { bank, bareTree, boulder, crownedTree, fallenTree, hedge } from './trees';
import { iceCreamVan, pickup, removalTruck, schoolBus, sedan } from './vehicles';

export { landmarks, surveyLandmarks, type LaneLandmarks, type Spot } from './landmarks';
export { type DeadSpot, laneLamps, laneSurface, updateLane } from './laneMaterial';

export const isHollowLane = (map: Pick<GrayboxMap, 'id'>) => map.id === 'hollow-lane';

/** Blocks of the map data that this folder draws instead. Everything else is still drawn as the data says. */
const REDRAWN = /^(no[479]-(roof|window|sofa|fridge|counter|bed|boxes|piano|armchair|porch-lantern|for-sale)|frame-(lumber|cement|tarp)|fence-|playground-fence|backyard-rear-fence|road-closed-barricade|roadwork-barricade|stalled-sedan|sedan-|parked-pickup|pickup-|school-bus|moving-truck|ice-cream-van|fallen-tree|hedge-|old-lamp|streetlight-pole|dead-end-sign|dumpster|garden-shed|storm-pipes|backyard-pool-hut|swing-|merry-go-round|sandbox-edge|berm-|boulder-|dead-tree|tree-|shed-workbench|edge-woods|ravine-(guardrail|far-bank))/;
export const redrawnHere = (box: Pick<MapBox, 'id'>) => REDRAWN.test(box.id);
/** Decor of the map data drawn here rather than in placeDressing.ts. */
export const decorHere = (kind: string) => kind === 'schoolBus' || kind === 'boxTruck' || kind === 'iceCreamVan' || kind === 'window';

/** What throws the moon's shadow: the blocks themselves, and the woods round about. */
export function laneCasters(map: GrayboxMap): Caster[] {
  const out: Caster[] = [];
  for (const b of map.geometry) {
    const low = b.position.y - b.size.y / 2, top = b.position.y + b.size.y / 2;
    if (/edge-woods|far-bank|guardrail|trickle|sign|tarp|lantern|window/.test(b.id) || top < 0.5) continue;
    const thin = Math.min(b.size.x, b.size.z) < 0.15 ? 0.02 : 0;
    out.push({ minX: b.position.x - b.size.x / 2 - thin, maxX: b.position.x + b.size.x / 2 + thin, minZ: b.position.z - b.size.z / 2 - thin, maxZ: b.position.z + b.size.z / 2 + thin, top, over: low > 1.9, leafy: /canopy|crown|hedge/.test(b.id) });
  }
  for (const w of woods(map).flat()) out.push({ minX: w.x - w.height * 0.2, maxX: w.x + w.height * 0.2, minZ: w.z - w.height * 0.2, maxZ: w.z + w.height * 0.2, top: w.height * 0.85, leafy: true });
  for (const r of map.rises ?? []) if (!r.ramp && r.material === 'wood' && r.y > 1) out.push({ minX: r.minX, maxX: r.maxX, minZ: r.minZ, maxZ: r.maxZ, top: r.y });
  return out;
}

/** The same street every time: worked out once per visit to the page, uploaded again when the map comes round. */
const built = new WeakMap<GrayboxMap, { light: LaneLight; street: THREE.BufferGeometry; horizon: THREE.BufferGeometry }>();
function bake(map: GrayboxMap, lamps: readonly BakedLamp[], moon: { x: number; y: number; z: number }): LaneLight {
  const crowns = map.geometry.filter((b) => /canopy|crown/.test(b.id)), walls = map.collisions;
  return bakeLaneLight({ minX: map.bounds.minX - 6, maxX: map.bounds.maxX + 6, minZ: map.bounds.minZ - 4, maxZ: map.bounds.maxZ + 4 }, laneCasters(map), lamps, moon, (x, z) => {
    // Leaves lie thick under the trees that dropped them and along anything that stopped the wind.
    let drift = 0.16 + 0.2 * Math.sin(x * 0.31 + Math.sin(z * 0.23) * 2) * Math.sin(z * 0.27);
    for (const c of crowns) drift = Math.max(drift, 1.05 - Math.hypot(x - c.position.x, z - c.position.z) / 5.5);
    for (const w of walls) { if (w.minX - x > 1.2 || x - w.maxX > 1.2 || w.minZ - z > 1.2 || z - w.maxZ > 1.2) continue; const d = Math.hypot(Math.max(w.minX - x, 0, x - w.maxX), Math.max(w.minZ - z, 0, z - w.maxZ)); if (d < 1.2) drift = Math.max(drift, 0.72 - d * 0.5); }
    return drift;
  });
}

/** Everything that stands on the street, in one mesh's worth of triangles, and the light it gives. */
function build(map: GrayboxMap, moon: { x: number; y: number; z: number }) {
  const k = new LaneKit(), lamps: BakedLamp[] = [], glow = glowInto(lamps), box = (id: string) => map.geometry.find((b) => b.id === id)!;
  const stand = (id: string, turn: number) => { const { x, z } = box(id).position; k.at(x, 0, z, turn); };

  stand('stalled-sedan', 0); sedan(k); stand('parked-pickup', Math.PI); pickup(k); stand('moving-truck', 0); removalTruck(k); stand('school-bus', -Math.PI / 2); schoolBus(k); stand('ice-cream-van', 0); iceCreamVan(k);
  const { sedan: car } = landmarks.parkedCars, { bus, truck } = landmarks;
  glow(car.x + 0.4, 1.2, car.z - 1.4, 0xffc07a, 1.6, 4.5); glow(car.x + 4.2, 0.7, car.z, 0xffe0a8, 2.2, 7);
  glow(bus.door.x - 0.7, 1.3, bus.door.z, 0xffc27a, 2.6, 6); glow(bus.x, 0.9, bus.z + 6.2, 0xffdca0, 2.2, 7); glow(bus.x, 1.5, bus.z - 5.6, 0xffb060, 1.2, 4.5); glow(bus.x + 2.4, 1.8, bus.z, 0xffc27a, 0.9, 6);
  glow(truck.x - 0.5, 1.7, truck.z + 2.4, 0xffc890, 2.2, 7); glow(truck.x + 3.4, 0.8, truck.z, 0xffdca0, 1.2, 5);

  buildHouses(k, map, glow, hash01);
  buildStreet(k, map);
  k.at(0, 0, 0);
  for (const b of map.geometry) {
    const { x, y, z } = b.position, s = b.size;
    if (b.id.startsWith('hedge-')) hedge(k, x, z, s.x, s.y, s.z);
    else if (b.id.startsWith('berm-')) { const cut = 0.45, side = Math.sign(box('culvert-crown').position.x - x); bank(k, x - side * cut / 2, z, s.x - cut, s.y, s.z); } // stops behind the culvert's headwalls
    else if (b.id.startsWith('boulder-')) boulder(k, x, y, z, s.x, s.y, s.z);
    else if (b.id === 'fallen-tree-trunk') fallenTree(k, x, z, s.x, s.y, s.z);
    else if (b.id === 'dead-tree-ravine') bareTree(k, x, z, s.y, 3.1, 6, 2);
    else if (b.id.startsWith('tree-canopy-')) {
      const foot = map.geometry.find((t) => /^tree-(woods|lawn)/.test(t.id) && Math.hypot(t.position.x - x, t.position.z - z) < 1)!;
      crownedTree(k, x, z, foot.size.y, s.x / 2, y - s.y / 2, y + s.y / 2);
    }
  }

  for (const p of passages(map)) glow(p.x,p.y-.78,p.z,p.plan.light,1.42,5.45);
  for (const p of landmarks.pumpkins) glow(p.x, 0.35 + groundAt(map, p.x, p.z), p.z, 0xff8a2a, 1.25, 3.4);
  for (const d of map.decor ?? []) if (d.kind === 'lights' && d.to) for (let i = 0; i < 6; i++) { const t = (i + 0.5) / 6, out = d.z < 0 ? 0.9 : -0.9; glow(d.x + (d.to.x - d.x) * t, 3, d.z + out, [0xff7a5a, 0xffc24a, 0x7affa0, 0x6ab4ff, 0xff8ad8, 0xffc24a][i], 0.55, 4.5); }

  const far = new LaneKit();
  buildHorizon(far, map);
  const street = k.build('street', PLACEHOLDER)!.geometry, horizon = far.build('horizon', PLACEHOLDER)!.geometry;
  return { light: bake(map, lamps, moon), street, horizon };
}
const PLACEHOLDER = new THREE.MeshBasicMaterial();

/** Call before the surfaces are made: they read the light baked here. */
export function dressHollowLane(group: THREE.Group, map: GrayboxMap, moon: { x: number; y: number; z: number }): void {
  surveyLandmarks(map);
  const lane = built.get(map) ?? build(map, moon), material = laneKitMaterial();
  built.set(map, lane);
  useLaneLight(lane.light, material);
  const street = new THREE.Mesh(lane.street, material), horizon = new THREE.Mesh(lane.horizon, material);
  street.name = 'dressing:lane'; horizon.name = 'horizon';
  street.castShadow = street.receiveShadow = horizon.receiveShadow = true;
  group.add(street, horizon);
  plantWoods(group, map, material);
}
