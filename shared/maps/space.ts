/**
 * The space inside a map: its ceilings, the walls over its doorways, and everything solid in three
 * dimensions. Humans only need footprints (mapRules.ts); the Unseen climbs, so it needs the rest.
 */
import type { GrayboxMap, MapBox } from './types.js';
import { groundAt } from './mapRules.js';

/** Highest top of wall/building geometry, used to place a render-only ceiling indoors. */
export function ceilingHeight(map: GrayboxMap, fallback = 4) {
  let top = 0;
  for (const box of map.geometry) {
    if (box.kind !== 'wall' && box.kind !== 'building') continue;
    top = Math.max(top, box.position.y + box.size.y / 2);
  }
  return top > 1.5 ? top : fallback;
}

/** Clear height of a doorway under a header, and the gap widths that count as a doorway. */
const DOOR_CLEAR = 3;
const DOOR_MIN = 1.4;
const DOOR_MAX = 5.6;

/**
 * Render-only headers over doorways: wherever two pieces of the same straight wall leave a door-sized
 * gap, fill it from the header height to the wall top and trim its lower edge. A room then ends at its
 * door instead of bleeding through a full-height slot. Kept above every body, so shots are unaffected.
 */
export function doorHeaders(map: Pick<GrayboxMap, 'geometry' | 'rises'>): MapBox[] {
  const headers: MapBox[] = [];
  const walls = map.geometry.filter((b) => (b.kind === 'wall' || b.kind === 'building') && b.collisionId && b.position.y - b.size.y / 2 < 0.1 && b.size.y > 2.8);
  for (const along of ['x', 'z'] as const) {
    const across = along === 'x' ? 'z' : 'x';
    const runs = new Map<string, MapBox[]>();
    for (const b of walls) {
      if (b.size[along] <= b.size[across]) continue;
      const key = `${b.position[across].toFixed(2)}|${b.size[across].toFixed(2)}|${b.size.y.toFixed(2)}`;
      runs.set(key, [...(runs.get(key) ?? []), b]);
    }
    for (const run of runs.values()) {
      run.sort((a, b) => a.position[along] - b.position[along]);
      for (let i = 1; i < run.length; i++) {
        const a = run[i - 1], b = run[i];
        const from = a.position[along] + a.size[along] / 2, to = b.position[along] - b.size[along] / 2;
        const gap = to - from;
        if (gap < DOOR_MIN || gap > DOOR_MAX) continue;
        const middle = { x: 0, z: 0 }; middle[along] = (from + to) / 2; middle[across] = a.position[across];
        // A doorway on a raised floor is as tall as any other, measured from that floor.
        const top = a.size.y, base = groundAt(map, middle.x, middle.z), clear = base + Math.min(DOOR_CLEAR, (top - base) * 0.74), thick = a.size[across];
        const piece = (id: string, y0: number, y1: number, length: number, depth: number, color: number, material: MapBox['material']) => {
          const position = { x: 0, y: (y0 + y1) / 2, z: 0 }, size = { x: 0, y: y1 - y0, z: 0 };
          position[along] = (from + to) / 2; position[across] = a.position[across];
          size[along] = length; size[across] = depth;
          headers.push({ id: `${a.id}:${id}`, kind: 'detail', position, size, color, material });
        };
        piece('header', clear, top, gap, thick, a.color, a.material === 'glass' ? 'wood' : a.material);
        piece('trim', clear - 0.14, clear + 0.04, gap, thick + 0.1, 0x2c2119, 'wood');
      }
    }
  }
  return headers;
}

export interface CeilingPlane { x: number; z: number; width: number; depth: number; height: number }

/**
 * One render-only ceiling per floor rectangle, at the tallest wall touching that floor, so a tall
 * foyer and a low parlour each get a sensible lid. Maps without floors get one plane over bounds.
 */
export function ceilingPlanes(map: GrayboxMap, fallback = 4): CeilingPlane[] {
  const global = ceilingHeight(map, fallback);
  const b = map.bounds;
  if (!map.floors.length) {
    return [{ x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2, width: b.maxX - b.minX + 2, depth: b.maxZ - b.minZ + 2, height: global }];
  }
  const walls = map.geometry.filter((box) => box.kind === 'wall' || box.kind === 'building');
  return map.floors.filter((floor) => !floor.openSky).map((floor, index) => {
    const minX = floor.x - floor.width / 2 - 0.6, maxX = floor.x + floor.width / 2 + 0.6;
    const minZ = floor.z - floor.depth / 2 - 0.6, maxZ = floor.z + floor.depth / 2 + 0.6;
    let top = 0;
    for (const wall of walls) {
      const wx = wall.size.x / 2, wz = wall.size.z / 2;
      if (wall.position.x + wx < minX || wall.position.x - wx > maxX || wall.position.z + wz < minZ || wall.position.z - wz > maxZ) continue;
      top = Math.max(top, wall.position.y + wall.size.y / 2);
    }
    // Tiny per-floor offset avoids z-fighting where floor rectangles overlap.
    return { x: floor.x, z: floor.z, width: floor.width, depth: floor.depth, height: (top > 1.5 ? top : global) + index * 0.0005 };
  });
}

/** Ceiling height above a point, or undefined if no plane covers it. */
export function ceilingAt(planes: CeilingPlane[], x: number, z: number) {
  let best: number | undefined;
  for (const plane of planes) {
    if (Math.abs(x - plane.x) > plane.width / 2 || Math.abs(z - plane.z) > plane.depth / 2) continue;
    best = best === undefined ? plane.height : Math.min(best, plane.height);
  }
  return best;
}


// ---- Raising the walls ----

/** Hung between walls or on them, not from the ceiling. */
const STAYS_LOW: ReadonlySet<string> = new Set(['wallLamp', 'grandChandelier', 'lights', 'streamer']);

/**
 * Make a map taller without touching what stands in it. Walls that reach the ceiling grow by `lift`
 * metres, whatever hangs at the ceiling goes up with it, and lamps stay low on long cords: the
 * floor keeps its light and the top of every room goes dark.
 * `from`: pieces reaching this height count as full height (default: just under the tallest wall).
 */
export function raiseWalls(map: GrayboxMap, lift: number, roofed: boolean, from = ceilingHeight(map) - 0.5): GrayboxMap {
  const shift = (y: number) => (y >= from ? y + lift : y);
  return {
    ...map, roofed,
    geometry: map.geometry.map((box) => {
      const low = box.position.y - box.size.y / 2, high = box.position.y + box.size.y / 2;
      if (high < from) return box;
      if (low >= 2.6) return { ...box, position: { ...box.position, y: box.position.y + lift } };
      if (!roofed && (box.kind === 'cover' || box.kind === 'landmark')) return box;
      return { ...box, position: { ...box.position, y: box.position.y + lift / 2 }, size: { ...box.size, y: box.size.y + lift } };
    }),
    ...(map.decor ? { decor: map.decor.map((d) => (d.y !== undefined && !STAYS_LOW.has(d.kind) ? { ...d, y: shift(d.y) } : d)) } : {}),
  };
}

// ---- Solids ----

export interface Solid { noGrip?: boolean; minX: number; maxX: number; minZ: number; maxZ: number; lo: number; hi: number }
export interface MapSpace {
  map: GrayboxMap;
  ceilings: CeilingPlane[];
  /** Ceiling over indoor spots no plane covers. */
  roof: number | undefined;
  /** Nobody gets higher than this under an open sky. */
  sky: number;
  /** Door headers and roofs: solid, but with no collision footprint of their own. */
  overhead: Solid[];
  near(x: number, z: number): readonly Solid[];
}

const CELL = 4;
const spaces = new WeakMap<object, MapSpace>();

const asSolid = (b: MapBox): Solid => ({
  minX: b.position.x - b.size.x / 2, maxX: b.position.x + b.size.x / 2, minZ: b.position.z - b.size.z / 2, maxZ: b.position.z + b.size.z / 2,
  lo: b.position.y - b.size.y / 2, hi: b.position.y + b.size.y / 2,
});

export function spaceOf(map: GrayboxMap): MapSpace {
  const known = spaces.get(map);
  if (known) return known;
  const spans = new Map<string, [number, number]>();
  for (const box of map.geometry) {
    if (!box.collisionId) continue;
    const { lo, hi } = asSolid(box), had = spans.get(box.collisionId);
    spans.set(box.collisionId, had ? [Math.min(had[0], lo), Math.max(had[1], hi)] : [lo, hi]);
  }
  const overhead = [
    ...doorHeaders(map).filter((b) => b.id.endsWith(':header')),
    ...map.geometry.filter((b) => !b.collisionId && !b.hidden && b.position.y - b.size.y / 2 >= 2.4 && Math.min(b.size.x, b.size.z) >= 0.8),
  ].map(asSolid);
  const solids: Solid[] = [...map.collisions.map((c) => {
    const [lo, hi] = spans.get(c.id) ?? [0, Infinity];
    return { noGrip: c.noGrip, minX: c.minX, maxX: c.maxX, minZ: c.minZ, maxZ: c.maxZ, lo: lo < 0.3 ? -1 : lo, hi };
  }), ...overhead];
  const cells = new Map<string, Solid[]>();
  const reach = 0.8;
  for (const s of solids) {
    for (let i = Math.floor((s.minX - reach) / CELL); i <= Math.floor((s.maxX + reach) / CELL); i++)
      for (let j = Math.floor((s.minZ - reach) / CELL); j <= Math.floor((s.maxZ + reach) / CELL); j++) {
        const key = `${i},${j}`, list = cells.get(key);
        if (list) list.push(s); else cells.set(key, [s]);
      }
  }
  const none: Solid[] = [], top = ceilingHeight(map);
  const space: MapSpace = {
    map, overhead, sky: top + 5,
    ceilings: map.roofed ? ceilingPlanes(map) : [], roof: map.roofed ? top : undefined,
    near: (x, z) => cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? none,
  };
  spaces.set(map, space);
  return space;
}

/** Ceiling above a point, or undefined under the open sky. */
export function lidAt(space: MapSpace, x: number, z: number): number | undefined {
  const lid = ceilingAt(space.ceilings, x, z);
  if (lid !== undefined || space.roof === undefined) return lid;
  return space.map.floors.some((f) => f.openSky && Math.abs(x - f.x) <= f.width / 2 && Math.abs(z - f.z) <= f.depth / 2) ? undefined : space.roof;
}

/** Is a small ball at this point inside something solid, or under the floor? */
export function solidAt(space: MapSpace, x: number, y: number, z: number, r: number): boolean {
  const { bounds } = space.map;
  if (x - r < bounds.minX || x + r > bounds.maxX || z - r < bounds.minZ || z + r > bounds.maxZ || y - r < groundAt(space.map, x, z)) return true;
  const lid = lidAt(space, x, z);
  return (lid !== undefined && y + r > lid)
    || space.near(x, z).some((s) => x + r > s.minX && x - r < s.maxX && z + r > s.minZ && z - r < s.maxZ && y + r > s.lo && y - r < s.hi);
}

/** Lowest thing overhead from height `y` up (ceiling, door header, roof), or undefined. */
export function overheadAt(space: MapSpace, x: number, z: number, y: number, radius = 0.3): number | undefined {
  let best = lidAt(space, x, z);
  for (const s of space.near(x, z)) {
    if (s.lo < y || x + radius <= s.minX || x - radius >= s.maxX || z + radius <= s.minZ || z - radius >= s.maxZ) continue;
    if (best === undefined || s.lo < best) best = s.lo;
  }
  return best;
}
