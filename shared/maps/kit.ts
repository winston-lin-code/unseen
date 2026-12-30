/** Small building kit for map files: solid boxes with their footprints, walls with doors, and mazes. */
import type { MapBox, MapCollision, MapDecor, MapFloor, MapLabel, MapMaterial, MapRise, MapSign, MapSpawn } from './types.js';

export type Solid = { box: MapBox; collision: MapCollision };

export function block(
  id: string, kind: MapBox['kind'], x: number, z: number, width: number, depth: number, height: number,
  color: number, material: MapMaterial, y = height / 2,
): Solid {
  return {
    box: { id, kind, position: { x, y, z }, size: { x: width, y: height, z: depth }, color, material, collisionId: id },
    collision: { id, minX: x - width / 2, maxX: x + width / 2, minZ: z - depth / 2, maxZ: z + depth / 2, purpose: id.replaceAll('-', ' ') },
  };
}

/** The same solid, standing on a raised floor. */
export function onto(height: number, ...solids: Solid[]): Solid[] {
  return solids.map(s => ({ ...s, box: { ...s.box, position: { ...s.box.position, y: s.box.position.y + height } } }));
}

/** A platform you can stand on. */
export const rise = (id: string, minX: number, maxX: number, minZ: number, maxZ: number, y: number, color: number, material: MapMaterial): MapRise => ({ id, minX, maxX, minZ, maxZ, y, color, material });
/** Steps climbing toward `up`; `low` is the height at their foot. */
export const stairs = (id: string, minX: number, maxX: number, minZ: number, maxZ: number, up: 'north' | 'south' | 'east' | 'west', y: number, color: number, material: MapMaterial, low = 0, smooth = false): MapRise =>
  ({ id, minX, maxX, minZ, maxZ, y, color, material, ramp: { up, low, ...(smooth ? { smooth } : {}) } });

/** Render-only box. */
export function trim(id: string, x: number, y: number, z: number, width: number, height: number, depth: number, color: number, material: MapMaterial, kind: MapBox['kind'] = 'detail'): MapBox {
  return { id, kind, position: { x, y, z }, size: { x: width, y: height, z: depth }, color, material };
}

export interface WallStyle { color: number; material: MapMaterial; height: number; thickness?: number; kind?: MapBox['kind'] }

const STUB = 0.95;
/** A straight wall along `axis` at `fixed`, from `start` to `end`, with [from, to] door gaps cut out. */
export function wall(id: string, axis: 'x' | 'z', fixed: number, start: number, end: number, doors: ReadonlyArray<readonly [number, number]>, style: WallStyle): Solid[] {
  const { color, material, height, thickness = 0.35, kind = 'wall' } = style;
  const pieces: Solid[] = [];
  let cursor = start;
  // A stub shorter than STUB is a post to scale.ts and would not stretch to meet the next wall.
  const cuts: Array<[number, number]> = [...doors].sort((a, b) => a[0] - b[0]).map(([from, to]) => [
    from - start > 0.05 && from - start < STUB ? start + STUB : from,
    end - to > 0.05 && end - to < STUB ? end - STUB : to,
  ]);
  cuts.push([end, end]);
  cuts.forEach(([from, to], index) => {
    if (from - cursor > 0.05) {
      const middle = (cursor + from) / 2, length = from - cursor;
      pieces.push(axis === 'x'
        ? block(`${id}-${index}`, kind, middle, fixed, length, thickness, height, color, material)
        : block(`${id}-${index}`, kind, fixed, middle, thickness, length, height, color, material));
    }
    cursor = Math.max(cursor, to);
  });
  return pieces;
}

export interface MazeSpec {
  id: string;
  minX: number; minZ: number;
  cols: number; rows: number;
  cellX: number; cellZ: number;
  seed: number;
  /** Cells [col, row] whose inner walls are all removed: a clearing. */
  clear?: ReadonlyArray<readonly [number, number]>;
  /** Openings in the outer edge: side and cell index along it. */
  gates: ReadonlyArray<readonly ['west' | 'east' | 'north' | 'south', number]>;
  style: WallStyle;
}

/**
 * A maze with no dead ends: a seeded depth-first maze, then every dead end is knocked through into a
 * neighbour. Nobody can be cornered by the layout alone, and there is always a second way round.
 */
export function maze(spec: MazeSpec): Solid[] {
  const { cols, rows, cellX, cellZ, minX, minZ, id, style } = spec;
  let state = spec.seed >>> 0 || 1;
  const rand = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x100000000; };
  // open.has('c,r,E') = no wall on the east side of the cell; same for S.
  const open = new Set<string>();
  const key = (c: number, r: number, dc: number, dr: number) => dc === 1 ? `${c},${r},E` : dc === -1 ? `${c - 1},${r},E` : dr === 1 ? `${c},${r},S` : `${c},${r - 1},S`;
  const steps = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
  const inside = (c: number, r: number) => c >= 0 && r >= 0 && c < cols && r < rows;
  const seen = new Set<string>(['0,0']);
  const stack: Array<[number, number]> = [[0, 0]];
  while (stack.length) {
    const [c, r] = stack[stack.length - 1];
    const next = steps.filter(([dc, dr]) => inside(c + dc, r + dr) && !seen.has(`${c + dc},${r + dr}`));
    if (!next.length) { stack.pop(); continue; }
    const [dc, dr] = next[Math.floor(rand() * next.length)];
    open.add(key(c, r, dc, dr));
    seen.add(`${c + dc},${r + dr}`);
    stack.push([c + dc, r + dr]);
  }
  const clearing = new Set((spec.clear ?? []).map(([c, r]) => `${c},${r}`));
  for (const [c, r] of spec.clear ?? []) for (const [dc, dr] of steps) if (clearing.has(`${c + dc},${r + dr}`)) open.add(key(c, r, dc, dr));
  const gates = new Set(spec.gates.map(([side, i]) => `${side},${i}`));
  const gatesAt = (c: number, r: number) => Number(c === 0 && gates.has(`west,${r}`)) + Number(c === cols - 1 && gates.has(`east,${r}`)) + Number(r === 0 && gates.has(`north,${c}`)) + Number(r === rows - 1 && gates.has(`south,${c}`));
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const shut = steps.filter(([dc, dr]) => inside(c + dc, r + dr) && !open.has(key(c, r, dc, dr)));
    const exits = steps.filter(([dc, dr]) => inside(c + dc, r + dr) && open.has(key(c, r, dc, dr))).length + gatesAt(c, r);
    if (exits < 2 && shut.length) { const [dc, dr] = shut[Math.floor(rand() * shut.length)]; open.add(key(c, r, dc, dr)); }
  }
  // Emit each grid line as one wall with the open cells cut out of it.
  const solids: Solid[] = [];
  const line = (axis: 'x' | 'z', index: number, fixed: number, start: number, cell: number, count: number, isOpen: (i: number) => boolean) => {
    const cuts: Array<[number, number]> = [];
    for (let i = 0; i < count; i++) if (isOpen(i)) cuts.push([start + i * cell, start + (i + 1) * cell]);
    // Stubs keep every junction closed where two lines meet end to end.
    solids.push(...wall(`${id}-${axis}${index}`, axis, fixed, start, start + count * cell, cuts, style));
  };
  for (let r = 0; r <= rows; r++) line('x', r, minZ + r * cellZ, minX, cellX, cols, c => r === 0 ? gates.has(`north,${c}`) : r === rows ? gates.has(`south,${c}`) : open.has(`${c},${r - 1},S`));
  for (let c = 0; c <= cols; c++) line('z', c, minX + c * cellX, minZ, cellZ, rows, r => c === 0 ? gates.has(`west,${r}`) : c === cols ? gates.has(`east,${r}`) : open.has(`${c - 1},${r},E`));
  return solids;
}

export const floor = (id: string, minX: number, maxX: number, minZ: number, maxZ: number, color: number, material: MapMaterial, extra: Partial<MapFloor> = {}): MapFloor =>
  ({ id, x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, width: maxX - minX, depth: maxZ - minZ, color, material, ...extra });
export const spawn = (id: string, team: MapSpawn['team'], x: number, z: number, facing = 0): MapSpawn => ({ id, team, position: { x, y: 0, z }, facing });
/** Area callouts: names for the data and tools. They are never drawn in the world. */
export const area = (id: string, text: string, x: number, z: number, facing: MapLabel['facing']): MapLabel => ({ id, text, position: { x, y: 3, z }, facing });
export const sign = (id: string, text: string, x: number, y: number, z: number, facing: MapSign['facing'], width: number, style: MapSign['style'], color: number): MapSign =>
  ({ id, text, position: { x, y, z }, facing, width, style, color });
export const decor = (kind: MapDecor['kind'], x: number, z: number, extra: Partial<Omit<MapDecor, 'kind' | 'x' | 'z'>> = {}): MapDecor => ({ kind, x, z, ...extra });
