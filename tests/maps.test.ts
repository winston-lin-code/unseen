import { AUTHORED_PROPS } from '../shared/maps/props';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { getMap, isMapId, MAP_IDS, type MapId } from '../shared/maps/registry';
import { groundAt, STEP_UP, isSpawnClear, pointBlocked, pointInBounds, pointInsideCollision, roundTransition, safeSpawn } from '../shared/maps/mapRules';
import { scaleMap } from '../shared/maps/scale';
import type { GrayboxMap, MapLabel } from '../shared/maps/types';

const GRAYBOXES = ['starfall-galleria', 'grand-aspen', 'merriweather-pier', 'hollow-lane', 'ashgrove-manor', 'sterling-house', 'orpheum-theatre', 'halcyon-ferry'] as const;
// Deliberately fatter than the 0.38 server radius so narrow slivers do not count as routes.
const TRAVERSAL_RADIUS = 0.8;
const STEP = 0.25;

/** Coarse walkability grid for a traversal radius, with BFS helpers. */
class WalkGrid {
  readonly nx: number;
  readonly nz: number;
  private readonly open: Uint8Array;
  private readonly height: Float32Array;

  constructor(readonly map: GrayboxMap, readonly radius = TRAVERSAL_RADIUS) {
    this.nx = Math.round((map.bounds.maxX - map.bounds.minX) / STEP) + 1;
    this.nz = Math.round((map.bounds.maxZ - map.bounds.minZ) / STEP) + 1;
    this.open = new Uint8Array(this.nx * this.nz);
    this.height = new Float32Array(this.nx * this.nz);
    for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) {
      const x = this.x(i), z = this.z(j);
      this.height[j * this.nx + i] = groundAt(map, x, z);
      this.open[j * this.nx + i] = Number(pointInBounds(map, x, z, radius)
        && !map.collisions.some(c => pointInsideCollision(x, z, c, radius)));
    }
  }

  x(i: number) { return this.map.bounds.minX + i * STEP; }
  z(j: number) { return this.map.bounds.minZ + j * STEP; }

  /** Nearest open cell to a point, searching up to `reach` units away. */
  snap(px: number, pz: number, reach = 1.6): number | undefined {
    let best: number | undefined;
    let bestDistance = Infinity;
    const ci = Math.round((px - this.map.bounds.minX) / STEP), cj = Math.round((pz - this.map.bounds.minZ) / STEP);
    const span = Math.ceil(reach / STEP);
    for (let j = cj - span; j <= cj + span; j++) for (let i = ci - span; i <= ci + span; i++) {
      if (i < 0 || j < 0 || i >= this.nx || j >= this.nz || !this.open[j * this.nx + i]) continue;
      const d = Math.hypot(this.x(i) - px, this.z(j) - pz);
      if (d <= reach && d < bestDistance) { bestDistance = d; best = j * this.nx + i; }
    }
    return best;
  }

  /** BFS from start; returns the parent array (-1 unreached, start points to itself). */
  search(start: number, closed?: Uint8Array): Int32Array {
    const parent = new Int32Array(this.nx * this.nz).fill(-1);
    parent[start] = start;
    const queue = [start];
    for (let head = 0; head < queue.length; head++) {
      const cell = queue[head];
      const i = cell % this.nx, j = (cell - i) / this.nx;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= this.nx || b >= this.nz) continue;
        const next = b * this.nx + a;
        if (parent[next] !== -1 || !this.open[next] || closed?.[next]) continue;
        // A raised floor is entered by its steps or not at all; dropping off it is always allowed.
        if (this.height[next] - this.height[cell] > STEP_UP) continue;
        parent[next] = cell;
        queue.push(next);
      }
    }
    return parent;
  }

  path(parent: Int32Array, end: number): number[] {
    const cells = [end];
    while (parent[cells[cells.length - 1]] !== cells[cells.length - 1]) cells.push(parent[cells[cells.length - 1]]);
    return cells.reverse();
  }

  /** Close a band of `width` units around a path, except near its two endpoints. */
  band(path: number[], width: number, keepNear: number): Uint8Array {
    const closed = new Uint8Array(this.nx * this.nz);
    const [first, last] = [path[0], path[path.length - 1]];
    const point = (cell: number) => ({ x: this.x(cell % this.nx), z: this.z(Math.floor(cell / this.nx)) });
    const a = point(first), b = point(last);
    const span = Math.ceil(width / STEP);
    for (const cell of path) {
      const ci = cell % this.nx, cj = Math.floor(cell / this.nx);
      for (let j = cj - span; j <= cj + span; j++) for (let i = ci - span; i <= ci + span; i++) {
        if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) continue;
        const x = this.x(i), z = this.z(j);
        if (Math.hypot(x - this.x(ci), z - this.z(cj)) > width) continue;
        if (Math.hypot(x - a.x, z - a.z) < keepNear || Math.hypot(x - b.x, z - b.z) < keepNear) continue;
        closed[j * this.nx + i] = 1;
      }
    }
    return closed;
  }
}

const FACING = { north: [0, 1], south: [0, -1], east: [1, 0], west: [-1, 0] } as const;
/** A label's reader position: in front of the sign on the side it faces. */
function labelAnchor(label: MapLabel) {
  const [dx, dz] = FACING[label.facing];
  return { x: label.position.x + dx * 1.6, z: label.position.z + dz * 1.6 };
}

/** Prop placements are server data; read them from the makeProps source without starting a server. */
function propPositions(mapId: string): Array<[number, number, number, string]> {
  return AUTHORED_PROPS[mapId as MapId];
}

describe('iconic map integration',()=>{
  it('selects only known maps and falls back safely',()=>{
    expect(MAP_IDS).toEqual(['starfall-galleria','grand-aspen','merriweather-pier','hollow-lane','ashgrove-manor','sterling-house','orpheum-theatre','halcyon-ferry']);
    expect(isMapId('hollow-lane')).toBe(true);
    expect(isMapId('unknown-map')).toBe(false);
    expect(getMap('unknown-map').id).toBe('starfall-galleria');
    expect(isMapId('toString')).toBe(false);
  });

  it('returns role-aware map spawns that are in bounds and clear',()=>{
    for(const mapId of MAP_IDS){
      const map=getMap(mapId);
      for(const role of ['human','entity'] as const){
        const spawn=safeSpawn(map,role,0);
        expect(isSpawnClear(map,spawn)).toBe(true);
      }
    }
  });

  it('detects authoritative collision footprints for each graybox',()=>{
    for(const mapId of GRAYBOXES){
      const map=getMap(mapId);
      expect(map.collisions.length).toBeGreaterThan(0);
      for(const collision of map.collisions){
        expect(collision.minX).toBeLessThanOrEqual(collision.maxX);
        expect(collision.minZ).toBeLessThanOrEqual(collision.maxZ);
        expect(collision.minX).toBeGreaterThanOrEqual(map.bounds.minX);
        expect(collision.maxX).toBeLessThanOrEqual(map.bounds.maxX);
        expect(collision.minZ).toBeGreaterThanOrEqual(map.bounds.minZ);
        expect(collision.maxZ).toBeLessThanOrEqual(map.bounds.maxZ);
      }
    }
  });

  it('keeps Sandbox active and moves Hunt rounds through win/timeout transitions',()=>{
    expect(roundTransition('sandbox','playing',5000,5000,0,true)).toBe('playing');
    expect(roundTransition('hunt','playing',5001,5000,3,true)).toBe('lobby');
    expect(roundTransition('hunt','playing',1000,5000,0,true)).toBe('lobby');
    expect(roundTransition('hunt','playing',1000,5000,2,false)).toBe('lobby');
    expect(roundTransition('hunt','playing',1000,5000,2,true)).toBe('playing');
  });

  it('does not report open route points as blocked by map footprints',()=>{
    const mansion=getMap('ashgrove-manor');
    expect(pointBlocked(mansion,0,-14)).toBe(true); // balustraded cellar stairwell
    expect(pointBlocked(mansion,0,18)).toBe(false); // long gallery outside the entrance hall
    expect(pointBlocked(mansion,22,-17.8)).toBe(false); // conservatory corridor end
    const lane=getMap('hollow-lane');
    expect(pointBlocked(lane,21,11.4)).toBe(false); // through the culvert
    expect(pointBlocked(lane,19,0)).toBe(true); // streetlight island
    expect(pointBlocked(lane,-21,-8)).toBe(false); // No. 7 front door
  });
});

describe.each(GRAYBOXES)('%s layout data', mapId => {
  const map = getMap(mapId);
  const grid = new WalkGrid(map);

  it('keeps the shared map envelope and every start standing on its floor', () => {
    expect(map.bounds).toEqual({ minX: -30, maxX: 30, minZ: -22, maxZ: 22 });
    expect(map.floors.length).toBeGreaterThan(0);
    for (const spawn of map.spawns) expect(spawn.position.y).toBe(groundAt(map, spawn.position.x, spawn.position.z));
  });

  it('uses unique ids and resolves every collisionId to a rendered footprint', () => {
    for (const list of [map.geometry, map.collisions, map.spawns, map.labels, map.floors, map.atmosphere.cues]) {
      const ids = list.map(item => item.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
    const collisionIds = new Set(map.collisions.map(c => c.id));
    const referenced = new Set<string>();
    for (const box of map.geometry) {
      if (box.collisionId === undefined) continue;
      expect(collisionIds.has(box.collisionId), `${box.id} -> ${box.collisionId}`).toBe(true);
      referenced.add(box.collisionId);
    }
    // No invisible walls: each footprint is drawn by at least one box.
    for (const id of collisionIds) expect(referenced.has(id), id).toBe(true);
  });

  it('places 8+ human starts and dedicated entity starts inside bounds and outside footprints', () => {
    expect(map.spawns.filter(s => s.team !== 'entity').length).toBeGreaterThanOrEqual(8);
    expect(map.spawns.filter(s => s.team === 'entity').length).toBeGreaterThanOrEqual(2);
    for (const spawn of map.spawns) {
      expect(isSpawnClear(map, spawn), spawn.id).toBe(true);
      expect(pointInBounds(map, spawn.position.x, spawn.position.z), spawn.id).toBe(true);
    }
  });

  it('places all 14 props in bounds and clear of collision footprints', () => {
    const props = propPositions(mapId);
    expect(props).toHaveLength(14);
    for (const [x, , z, kind] of props) {
      expect(pointInBounds(map, x, z, 0.6), `${kind} at ${x},${z}`).toBe(true);
      expect(map.collisions.some(c => pointInsideCollision(x, z, c, 0.6)), `${kind} at ${x},${z}`).toBe(false);
    }
  });

  it('labels areas with readable callouts and atmosphere metadata', () => {
    expect(map.labels.length).toBeGreaterThanOrEqual(8);
    expect(map.atmosphere.cues.some(cue => cue.kind === 'light')).toBe(true);
    const text = [map.name, map.inspiration, ...map.labels.map(l => l.text), ...map.geometry.map(b => b.id)].join(' ').toLowerCase();
    for (const borrowed of ['nuketown', 'spencer', 'foyer', 'red house', 'blue house', 'red-house', 'blue-house']) {
      expect(text.includes(borrowed), borrowed).toBe(false);
    }
  });

  it('connects every spawn and every labeled area for a fat player (no sealed rooms)', () => {
    const start = grid.snap(map.spawns[0].position.x, map.spawns[0].position.z);
    expect(start).toBeDefined();
    const reached = grid.search(start!);
    for (const spawn of map.spawns) {
      const cell = grid.snap(spawn.position.x, spawn.position.z);
      expect(cell, `${spawn.id} has open floor`).toBeDefined();
      expect(reached[cell!], `${spawn.id} reachable`).not.toBe(-1);
    }
    for (const label of map.labels) {
      const anchor = labelAnchor(label);
      const cell = grid.snap(anchor.x, anchor.z);
      expect(cell, `${label.id} has open floor in front`).toBeDefined();
      expect(reached[cell!], `${label.id} reachable`).not.toBe(-1);
    }
  });

  const keyPairs: Record<(typeof GRAYBOXES)[number], Array<[string, string]>> = {
    'starfall-galleria': [['harlow-floor', 'food-court'], ['starcade', 'orpheum-aisle'], ['records', 'lanes'], ['photo-lab', 'starcade'], ['food-court', 'pin-room'], ['chemist', 'cinema-lobby']],
    'grand-aspen': [['room-209', 'kitchen'], ['corridor-one', 'ballroom'], ['north-hall', 'south-hall'], ['lounge', 'maze-east'], ['maze-north', 'maze-corner']],
    'merriweather-pier': [['mirror-corner', 'gate'], ['ghost-back', 'ring'], ['midway-west', 'wheel-corner'], ['ring-west', 'dodgem-floor'], ['fortune', 'wagons']],
    'hollow-lane': [
      ['lane-west', 'backyards-east'],
      ['playground', 'cul-de-sac-south'],
      ['frame-inside', 'channel-west'],
      ['tool-shed', 'lane-middle'],
      ['no4-front-room', 'ravine-east'],
    ],
    'ashgrove-manor': [
      ['chapel-aisle', 'conservatory-middle'],
      ['nursery', 'study'],
      ['ballroom-west', 'kitchen'],
      ['cellar-stair-east', 'long-gallery-west'],
      ['music-room', 'billiard-room'],
    ],
    'sterling-house': [['front-path', 'main-hall'], ['garage-door', 'copy-corner'], ['kitchen', 'boardroom'], ['reception', 'party-room'], ['office-west', 'director'], ['yard-south', 'archive']],
    'orpheum-theatre': [['lobby', 'stalls-front'], ['lounge', 'vestibule'], ['tea-room', 'workshop'], ['upper-hall', 'scene-dock'], ['dressing-room', 'yard'], ['behind-screen', 'crush-room']],
    'halcyon-ferry': [['mess-west', 'hold-north'], ['engine-upper', 'engine-lower'], ['mess-east', 'winch'], ['boiler-back', 'port-corridor'], ['bridge', 'hold-south'], ['office', 'deck-south']],
  };

  it('can climb onto every raised floor and find the machine', () => {
    const live = scaleMap(map, 1.6), walk = new WalkGrid(live, 0.5), reached = walk.search(walk.snap(live.spawns[0].position.x, live.spawns[0].position.z)!);
    for (const r of live.rises ?? []) {
      const cell = walk.snap((r.minX + r.maxX) / 2, (r.minZ + r.maxZ) / 2, 3);
      expect(cell !== undefined && reached[cell] !== -1, r.id).toBe(true);
    }
    expect(live.machine).toBeDefined();
    const { position, center, radius } = live.machine!;
    expect(pointBlocked(live, position.x, position.z)).toBe(false);
    expect(reached[walk.snap(position.x, position.z, 1)!]).not.toBe(-1);
    // You work the switch inside its own light, and it never covers most of the place.
    expect(Math.hypot(position.x - center.x, position.z - center.z)).toBeLessThan(radius);
    expect(Math.PI * radius ** 2 / ((live.bounds.maxX - live.bounds.minX) * (live.bounds.maxZ - live.bounds.minZ))).toBeLessThan(0.2);
  });

  // Judged at the size people play it: furniture keeps its real size there, so gaps are wider.
  const live = scaleMap(map, 1.6), liveGrid = new WalkGrid(live);
  it.each(keyPairs[mapId])('offers a second, separate route from %s to %s', (fromId, toId) => {
    const find = (id: string) => {
      const spawn = live.spawns.find(s => s.id === id);
      if (!spawn) throw new Error(`Unknown spawn ${id}`);
      const cell = liveGrid.snap(spawn.position.x, spawn.position.z);
      if (cell === undefined) throw new Error(`${id} has no open floor`);
      return cell;
    };
    const from = find(fromId), to = find(toId);
    const first = liveGrid.search(from);
    expect(first[to]).not.toBe(-1);
    // Seal a band almost 5 m wide along the shortest route; a different doorway or loop must remain.
    const closed = liveGrid.band(liveGrid.path(first, to), 2.4, 4.8);
    expect(liveGrid.search(from, closed)[to]).not.toBe(-1);
  });
});

describe.each([...MAP_IDS])('%s ward anchors', mapId => {
  const map = getMap(mapId);

  it('defines labeled, uniquely identified grounded wards scaled to map size', () => {
    const expected = ({ 'starfall-galleria': 5, 'grand-aspen': 5, 'merriweather-pier': 6, 'research-facility': 5, 'hollow-lane': 6, 'ashgrove-manor': 4, 'sterling-house': 5, 'orpheum-theatre': 5, 'halcyon-ferry': 6 } as Record<string, number>)[mapId];
    expect(map.wards).toHaveLength(expected);
    expect(new Set(map.wards.map(w => w.id)).size).toBe(expected);
    for (const ward of map.wards) {
      expect(ward.label.trim().length).toBeGreaterThan(0);
      expect(ward.position.y).toBe(groundAt(map, ward.position.x, ward.position.z));
    }
  });

  it('keeps every ward in bounds and clear of collision footprints', () => {
    for (const { id, position: { x, z } } of map.wards) {
      expect(pointInBounds(map, x, z, TRAVERSAL_RADIUS), id).toBe(true);
      expect(map.collisions.some(c => pointInsideCollision(x, z, c, TRAVERSAL_RADIUS)), id).toBe(false);
    }
  });

  it('spreads wards across separate regions', () => {
    for (const [i, a] of map.wards.entries()) for (const b of map.wards.slice(i + 1)) {
      expect(Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z), `${a.id}-${b.id}`).toBeGreaterThanOrEqual(12);
    }
    // Every quadrant-ish band of the map has a ward: no point of the floor is far from all of them.
    for (let x = map.bounds.minX + 4; x <= map.bounds.maxX - 4; x += 4) for (let z = map.bounds.minZ + 4; z <= map.bounds.maxZ - 4; z += 4) {
      expect(Math.min(...map.wards.map(w => Math.hypot(w.position.x - x, w.position.z - z))), `${x},${z}`).toBeLessThan(26);
    }
  });

  it('lets a fat player reach every ward from the first spawn', () => {
    const grid = new WalkGrid(map);
    const start = grid.snap(map.spawns[0].position.x, map.spawns[0].position.z);
    expect(start).toBeDefined();
    const reached = grid.search(start!);
    for (const ward of map.wards) {
      const cell = grid.snap(ward.position.x, ward.position.z, 0.5);
      expect(cell, `${ward.id} has open floor`).toBeDefined();
      expect(reached[cell!], `${ward.id} reachable`).not.toBe(-1);
    }
  });
});

describe.each([...MAP_IDS])('%s mirrors', mapId => {
  const map = getMap(mapId);
  const mirrors = map.mirrors ?? [];

  it('hangs 1-3 uniquely identified mirrors on wall faces at a sensible height', async () => {
    const { mirrorWallFace } = await import('../src/visual/wave3Math');
    expect(mirrors.length).toBeGreaterThanOrEqual(1);
    expect(mirrors.length).toBeLessThanOrEqual(3);
    expect(new Set(mirrors.map(m => m.id)).size).toBe(mirrors.length);
    for (const mirror of mirrors) {
      const face = mirrorWallFace(map.collisions, mirror);
      expect(face, mirror.id).toBeDefined();
      const box = map.geometry.find(g => g.collisionId === face!.id)!;
      const top = box.position.y + box.size.y / 2;
      expect(mirror.position.y - mirror.height / 2, mirror.id).toBeGreaterThan(0.4);
      expect(mirror.position.y + mirror.height / 2, mirror.id).toBeLessThan(top - 0.1);
    }
  });

  it('faces open, reachable floor (never into a wall or a sealed space)', async () => {
    const { mirrorNormal } = await import('../src/visual/wave3Math');
    const grid = new WalkGrid(map);
    const start = grid.snap(map.spawns[0].position.x, map.spawns[0].position.z)!;
    const reached = grid.search(start);
    for (const mirror of mirrors) {
      const n = mirrorNormal(mirror.facing);
      const x = mirror.position.x + n.x * 1.2, z = mirror.position.z + n.z * 1.2;
      expect(pointBlocked(map, x, z), mirror.id).toBe(false);
      const cell = grid.snap(x, z, 0.8);
      expect(cell, mirror.id).toBeDefined();
      expect(reached[cell!], mirror.id).not.toBe(-1);
    }
  });
});
