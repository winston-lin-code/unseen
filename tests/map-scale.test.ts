import * as THREE from 'three';
import { installLandmarks, scenery } from '../shared/maps/landmarks';
import { dressLandmarks } from '../src/visual/landmarks';
import { Kit } from '../src/visual/placeDressing';
import type { SignMount } from '../src/visual/mounts';
import { describe, expect, it } from 'vitest';
import { facilityMap } from '../shared/maps/facility';
import { hollowLaneMap } from '../shared/maps/hollow-lane';
import { ashgroveManorMap } from '../shared/maps/ashgrove-manor';
import { starfallGalleriaMap } from '../shared/maps/starfall-galleria';
import { grandAspenMap } from '../shared/maps/grand-aspen';
import { merriweatherPierMap } from '../shared/maps/merriweather-pier';
import { sterlingHouseMap } from '../shared/maps/sterling-house';
import { orpheumTheatreMap } from '../shared/maps/orpheum-theatre';
import { halcyonFerryMap } from '../shared/maps/halcyon-ferry';
import { isWallLike, layoutPoint, scaleMap } from '../shared/maps/scale';
import { groundAt, STEP_UP } from '../shared/maps/mapRules';
import { mirrorWallFace } from '../src/visual/wave3Math';
import { AUTHORED_PROPS } from '../shared/maps/props';
import type { GrayboxMap, MapCollision } from '../shared/maps/types';
import type { MapId } from '../shared/maps/registry';

const S = 1.6;
const RADIUS = 0.38;
const STEP = 0.5;

function clear(map: GrayboxMap, x: number, z: number) {
  const b = map.bounds;
  if (x < b.minX + RADIUS || x > b.maxX - RADIUS || z < b.minZ + RADIUS || z > b.maxZ - RADIUS) return false;
  return !map.collisions.some(c => x > c.minX - RADIUS && x < c.maxX + RADIUS && z > c.minZ - RADIUS && z < c.maxZ + RADIUS);
}

/** Grid flood fill of walkable cells (player radius) from a start point. */
function reachable(map: GrayboxMap, sx: number, sz: number) {
  const b = map.bounds;
  const cols = Math.ceil((b.maxX - b.minX) / STEP), rows = Math.ceil((b.maxZ - b.minZ) / STEP);
  const cell = (x: number, z: number) => [Math.round((x - b.minX) / STEP), Math.round((z - b.minZ) / STEP)] as const;
  const seen = new Uint8Array(cols * rows);
  const [c0, r0] = cell(sx, sz);
  const queue: number[] = [r0 * cols + c0];
  seen[queue[0]] = 1;
  while (queue.length) {
    const i = queue.pop()!; const c = i % cols, r = (i / cols) | 0;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nc = c + dc, nr = r + dr; if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const j = nr * cols + nc; if (seen[j]) continue;
      if (!clear(map, b.minX + nc * STEP, b.minZ + nr * STEP)) continue;
      if (groundAt(map, b.minX + nc * STEP, b.minZ + nr * STEP) - groundAt(map, b.minX + c * STEP, b.minZ + r * STEP) > (map.layoutScale ? STEP_UP : STEP_UP * S)) continue;
      seen[j] = 1; queue.push(j);
    }
  }
  return { has: (x: number, z: number) => { const [c, r] = cell(x, z); return c >= 0 && r >= 0 && c < cols && r < rows && seen[r * cols + c] === 1; }, count: seen.reduce((a, v) => a + v, 0) };
}

function touching(a: MapCollision, b: MapCollision, eps = 0.02) {
  return a.minX <= b.maxX + eps && b.minX <= a.maxX + eps && a.minZ <= b.maxZ + eps && b.minZ <= a.maxZ + eps;
}

const authored: Array<[MapId, GrayboxMap]> = [['starfall-galleria', starfallGalleriaMap], ['grand-aspen', grandAspenMap], ['merriweather-pier', merriweatherPierMap], ['research-facility', facilityMap], ['hollow-lane', hollowLaneMap], ['ashgrove-manor', ashgroveManorMap], ['sterling-house', sterlingHouseMap], ['orpheum-theatre', orpheumTheatreMap], ['halcyon-ferry', halcyonFerryMap]];

describe.each(authored.map(([id, original]) => ({ id, original })))('$id spread layout', ({ id, original }) => {
  const map = scaleMap(original, S);
  const spawn = map.spawns.find(sp => sp.team !== 'entity')!;
  const walk = reachable(map, spawn.position.x, spawn.position.z);
  const walkBefore = reachable(original, original.spawns.find(sp => sp.team !== 'entity')!.position.x, original.spawns.find(sp => sp.team !== 'entity')!.position.z);

  it('is about 2.5x the floor area', () => {
    const w = map.bounds.maxX - map.bounds.minX, d = map.bounds.maxZ - map.bounds.minZ;
    expect(w * d).toBeCloseTo(60 * 44 * S * S, 0);
    expect(walk.count / walkBefore.count).toBeGreaterThan(S * S * 0.9);
  });

  it('keeps every wall joint closed (no new gaps between wall pieces that touched)', () => {
    const gaps: string[] = [];
    const kindOf = new Map(original.geometry.map(g => [g.collisionId, g.kind]));
    const wall = (c: MapCollision) => ['wall', 'building'].includes(kindOf.get(c.id) ?? '') || isWallLike(c.maxX - c.minX, c.maxZ - c.minZ);
    for (let i = 0; i < original.collisions.length; i++) for (let j = i + 1; j < original.collisions.length; j++) {
      if (!wall(original.collisions[i]) || !wall(original.collisions[j])) continue;
      if (touching(original.collisions[i], original.collisions[j]) && !touching(map.collisions[i], map.collisions[j], 0.05)) gaps.push(`${original.collisions[i].id}|${original.collisions[j].id}`);
    }
    expect(gaps).toEqual([]);
  });

  it('can still reach everywhere that was reachable before', () => {
    let lost = 0, total = 0;
    const b = original.bounds;
    for (let x = b.minX; x <= b.maxX; x += 1) for (let z = b.minZ; z <= b.maxZ; z += 1) {
      if (!walkBefore.has(x, z)) continue;
      total++;
      if (!walk.has(x * S, z * S)) lost++;
    }
    expect(lost / total).toBeLessThan(0.02);
  });

  it('keeps every spawn, ward and prop on reachable floor', () => {
    for (const sp of map.spawns) expect(clear(map, sp.position.x, sp.position.z), sp.id).toBe(true);
    for (const w of map.wards) expect(walk.has(w.position.x, w.position.z), w.id).toBe(true);
    for (const [x, , z, kind] of AUTHORED_PROPS[id]) {
      const inside = map.collisions.some(c => x * S > c.minX && x * S < c.maxX && z * S > c.minZ && z * S < c.maxZ);
      expect(inside, `${kind} at ${x},${z}`).toBe(false);
    }
  });

  it('keeps every mirror on a wall face of the spread layout', () => {
    expect(map.mirrors?.length ?? 0).toBe(original.mirrors?.length ?? 0);
    for (const mirror of map.mirrors ?? []) {
      expect(mirrorWallFace(map.collisions, mirror), mirror.id).toBeDefined();
      const authored = original.mirrors!.find(m => m.id === mirror.id)!;
      expect(mirror.width).toBeCloseTo(authored.width * S, 6);
      expect(mirror.position.y).toBe(authored.position.y);
      expect(mirror.height).toBe(authored.height);
    }
  });

  it('keeps wall signs on their wall instead of floating or buried', () => {
    for (const label of original.labels) {
      const p = layoutPoint(map, label.position.x, label.position.z);
      const scaledLabel = map.labels.find(l => l.id === label.id)!;
      expect(scaledLabel.position.x).toBeCloseTo(p.x, 5);
      expect(scaledLabel.position.z).toBeCloseTo(p.z, 5);
    }
  });
});

describe.each(authored.filter(([id])=>scenery[id]))('landmarks in %s', (id, original) => {
  it('leaves the spawns, objectives and all four sides of each exhibit accessible at live scale',()=>{
    const map=scaleMap(original,S);
    installLandmarks(map);
    const spawn=map.spawns[0].position;
    const walk=reachable(map,spawn.x,spawn.z);
    for(const {position:p} of [...map.spawns,...map.wards,...(map.machine?[map.machine]:[])])
      expect(walk.has(p.x,p.z),JSON.stringify(p)).toBe(true);
    for(const [name] of scenery[id]!){
      const b=map.geometry.find(b=>b.id===name)!;
      const {x,y,z}=b.position;
      expect(y-b.size.y/2).toBeCloseTo(groundAt(map,x,z));
      expect(clear(map,x,z)).toBe(false);
      for(const s of [-1,1]){
        expect(walk.has(x+s*(b.size.x/2+1),z),name+' side').toBe(true);
        expect(walk.has(x,z+s*(b.size.z/2+1)),name+' end').toBe(true);
      }
    }
    const kit=new Kit(), signs:SignMount[]=[];
    dressLandmarks(kit,map,signs,new THREE.Group());
    for(const {sign,anchors} of signs){
      const body=map.geometry.find(b=>b.id===anchors[0])!;
      const side=sign.facing==='west'||sign.facing==='east';
      const normal=side?'x':'z', along=side?'z':'x';
      expect(Math.abs(body.position[normal]-sign.position[normal])).toBeCloseTo(body.size[normal]/2);
      expect(sign.width).toBeLessThan(body.size[along]);
    }
    const group=kit.build('landmarks');
    expect(group.children.length).toBe(2);
    for(const mesh of group.children as THREE.Mesh[]){
      expect(mesh.geometry.attributes.position.array.every(Number.isFinite)).toBe(true);
      mesh.geometry.dispose();
      if(!Array.isArray(mesh.material))mesh.material.dispose();
    }
  });
});
