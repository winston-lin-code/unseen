import type { GrayboxMap, MapBox, MapCollision } from './types.js';

/**
 * Spread a map's floor plan out horizontally without inflating the things in it.
 *
 * Authored maps are drawn on a compact 60x44 grid. Scaling every x/z position by `s` makes rooms,
 * corridors and doorways proportionally larger. Structure (walls, buildings, floors) stretches
 * along its long sides but keeps its thickness; furniture, cars, crates and other
 * cover keep their real size, so the world reads as bigger rather than zoomed. Heights never change.
 *
 * An object's distance from a wall also grows by `s`, so anything inside a room stays inside it.
 */
const override = Number((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.UNSEEN_LAYOUT_SCALE);
/** 1.6 in play. The test runner sets UNSEEN_LAYOUT_SCALE=1 so rule tests keep authored coordinates. */
export const LAYOUT_SCALE = Number.isFinite(override) && override > 0 ? override : 1.6;
/** Dimensions at or below this are thickness (wall, fence, door jamb) and are kept. */
const THIN = 1.2;

const STRUCTURAL: ReadonlySet<MapBox['kind']> = new Set(['wall', 'building']);

/** Cover longer than this (hedges, berms, long counters) is a boundary, not an object, and stretches. */
const LONG_COVER = 5;

/** Thin and long (fence, partition, rail, wall stub), whatever the box is tagged as. */
export function isWallLike(x: number, z: number) {
  const lo = Math.min(x, z), hi = Math.max(x, z);
  return lo <= THIN && hi >= lo * 2.5;
}

/**
 * Stretch a wall footprint along its long side(s). Thickness is kept, so where two walls met
 * face-to-end the joint would open by thickness*(s-1)/2; each stretched side overlaps a little to
 * keep corners sealed (doorways still end up wider than authored).
 */
function stretchStructural(x: number, z: number, s: number) {
  const pad = (s - 1) * 0.5;
  const longX = x > THIN || (x <= THIN && x >= z * 2.5), longZ = z > THIN || (z <= THIN && z >= x * 2.5);
  return { x: longX ? x * s + pad : x, z: longZ ? z * s + pad : z };
}

function stretchCover(x: number, z: number, s: number) {
  return { x: x > LONG_COVER ? x * s : x, z: z > LONG_COVER ? z * s : z };
}

function footprintFor(kind: MapBox['kind'], x: number, z: number, s: number) {
  return STRUCTURAL.has(kind) || isWallLike(x, z) ? stretchStructural(x, z, s) : stretchCover(x, z, s);
}

/** Scale a free-standing render-only box with the same rules as map geometry. */
export function scaleBox(box: MapBox, s: number): MapBox {
  const footprint = footprintFor(box.kind, box.size.x, box.size.z, s);
  return { ...box, position: { ...box.position, x: box.position.x * s, z: box.position.z * s }, size: { ...box.size, ...footprint } };
}

const originals = new WeakMap<GrayboxMap, GrayboxMap>();
const WALL_REACH = 0.7;

/**
 * Map an authored point into the scaled layout. Points within WALL_REACH of a wall face (signs,
 * plates, wall lamps) keep their exact offset from that face and slide along it; others scale.
 */
export function layoutPoint(map: GrayboxMap, x: number, z: number): { x: number; z: number } {
  const original = originals.get(map);
  const s = map.layoutScale ?? 1;
  if (!original || s === 1) return { x, z };
  let best: { d: number; i: number; face: 'minX' | 'maxX' | 'minZ' | 'maxZ' } | undefined;
  original.collisions.forEach((c, i) => {
    const inX = x >= c.minX - 0.3 && x <= c.maxX + 0.3, inZ = z >= c.minZ - 0.3 && z <= c.maxZ + 0.3;
    const faces = [
      ['minX', inZ ? c.minX - x : -1], ['maxX', inZ ? x - c.maxX : -1],
      ['minZ', inX ? c.minZ - z : -1], ['maxZ', inX ? z - c.maxZ : -1],
    ] as const;
    for (const [face, gap] of faces) if (gap >= -0.05 && gap <= WALL_REACH && (!best || gap < best.d)) best = { d: gap, i, face };
  });
  if (!best) return { x: x * s, z: z * s };
  const from = original.collisions[best.i], to = map.collisions[best.i];
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  if (best.face === 'minX' || best.face === 'maxX') {
    return { x: to[best.face] + (x - from[best.face]), z: clamp(z * s, to.minZ - 0.3, to.maxZ + 0.3) };
  }
  return { x: clamp(x * s, to.minX - 0.3, to.maxX + 0.3), z: to[best.face] + (z - from[best.face]) };
}

export function scaleMap(map: GrayboxMap, s = LAYOUT_SCALE): GrayboxMap {
  if (s === 1) return map;
  const xz = <T extends { x: number; z: number }>(p: T): T => ({ ...p, x: p.x * s, z: p.z * s });

  // Each box's size ratio per axis, so its linked collision is resized identically.
  const ratioById = new Map<string, { rx: number; rz: number }>();
  const geometry = map.geometry.map(box => {
    const footprint = footprintFor(box.kind, box.size.x, box.size.z, s);
    const size = { ...box.size, ...footprint };
    if (box.collisionId) ratioById.set(box.collisionId, { rx: size.x / box.size.x, rz: size.z / box.size.z });
    return { ...box, position: xz(box.position), size };
  });

  const collisions: MapCollision[] = map.collisions.map(c => {
    const cx = (c.minX + c.maxX) / 2, cz = (c.minZ + c.maxZ) / 2;
    const hw = (c.maxX - c.minX) / 2, hd = (c.maxZ - c.minZ) / 2;
    const fallback = isWallLike(hw * 2, hd * 2) ? stretchStructural(hw * 2, hd * 2, s) : stretchCover(hw * 2, hd * 2, s);
    const ratio = ratioById.get(c.id) ?? { rx: fallback.x / (hw * 2 || 1), rz: fallback.z / (hd * 2 || 1) };
    const nx = cx * s, nz = cz * s, nhw = hw * ratio.rx, nhd = hd * ratio.rz;
    return { ...c, minX: nx - nhw, maxX: nx + nhw, minZ: nz - nhd, maxZ: nz + nhd };
  });

  const scaled: GrayboxMap = {
    ...map,
    layoutScale: s,
    bounds: { minX: map.bounds.minX * s, maxX: map.bounds.maxX * s, minZ: map.bounds.minZ * s, maxZ: map.bounds.maxZ * s },
    floors: map.floors.map(f => ({ ...f, x: f.x * s, z: f.z * s, width: f.width * s, depth: f.depth * s })),
    geometry,
    collisions,
    spawns: map.spawns.map(sp => ({ ...sp, position: xz(sp.position) })),
    labels: map.labels,
    ...(map.rises ? { rises: map.rises.map(r => ({ ...r, minX: r.minX * s, maxX: r.maxX * s, minZ: r.minZ * s, maxZ: r.maxZ * s })) } : {}),
    ...(map.machine ? { machine: { ...map.machine, position: xz(map.machine.position), center: xz(map.machine.center) } } : {}),
    wards: map.wards.map(w => ({ ...w, position: xz(w.position) })),
    atmosphere: {
      ...map.atmosphere,
      fogDensity: map.atmosphere.fogDensity / s,
      cues: map.atmosphere.cues.map(c => ({ ...c, position: xz(c.position), radius: c.radius * s })),
    },
  };
  originals.set(scaled, map);
  // Signs hang on walls: keep them on the same wall face.
  scaled.labels = map.labels.map(l => ({ ...l, position: { ...l.position, ...layoutPoint(scaled, l.position.x, l.position.z) } }));
  if (map.signs) scaled.signs = map.signs.map(l => ({ ...l, position: { ...l.position, ...layoutPoint(scaled, l.position.x, l.position.z) } }));
  if (map.decor) scaled.decor = map.decor.map(d => ({ ...d, ...(d.onWall ? layoutPoint(scaled, d.x, d.z) : { x: d.x * s, z: d.z * s }), ...(d.to ? { to: xz(d.to) } : {}) }));
  // Mirrors hang on walls too; their width stretches with the wall they hang on.
  if (map.mirrors) scaled.mirrors = map.mirrors.map(m => ({ ...m, width: m.width * s, position: { ...m.position, ...layoutPoint(scaled, m.position.x, m.position.z) } }));
  return scaled;
}
