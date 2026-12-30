import { canStandAt, groundAt, pointBlocked } from '../../shared/maps/mapRules';
import type { GrayboxMap } from '../../shared/maps/types';

const CELL = 0.5, MARGIN = 0.25;

/** Way round the furniture: turning points of the shortest walk between two places, ledges respected. */
export function pathBetween(map: GrayboxMap, from: { x: number; z: number }, to: { x: number; z: number }): Array<[number, number]> {
  const b = map.bounds, nx = Math.round((b.maxX - b.minX) / CELL) + 1, nz = Math.round((b.maxZ - b.minZ) / CELL) + 1;
  const X = (k: number) => b.minX + (k % nx) * CELL, Z = (k: number) => b.minZ + Math.floor(k / nx) * CELL;
  const cellOf = (p: { x: number; z: number }) => Math.round((p.z - b.minZ) / CELL) * nx + Math.round((p.x - b.minX) / CELL);
  const step = (a: { x: number; z: number }, c: { x: number; z: number }) => {
    const y = groundAt(map, a.x, a.z);
    return canStandAt(map, c.x, c.z, y) && [[MARGIN, 0], [-MARGIN, 0], [0, MARGIN], [0, -MARGIN]].every(([dx, dz]) => !pointBlocked(map, c.x + dx, c.z + dz) && Math.abs(groundAt(map, c.x + dx, c.z + dz) - y) < 0.85); // off the sides of stairs
  };
  const start = cellOf(from), goal = cellOf(to), parent = new Int32Array(nx * nz).fill(-1), queue = [start];
  parent[start] = start;
  for (let head = 0; head < queue.length && parent[goal] < 0; head++) {
    const k = queue[head];
    for (const [d, dx] of [[1, 1], [-1, -1], [nx, 0], [-nx, 0]]) {
      const n = k + d;
      if (n < 0 || n >= nx * nz || (k % nx) + dx < 0 || (k % nx) + dx >= nx || parent[n] >= 0) continue;
      if (n !== goal && !step({ x: X(k), z: Z(k) }, { x: X(n), z: Z(n) })) continue;
      parent[n] = k; queue.push(n);
    }
  }
  if (parent[goal] < 0) throw new Error(`No way from ${JSON.stringify(from)} to ${JSON.stringify(to)}`);
  const cells = [goal];
  while (cells[cells.length - 1] !== start) cells.push(parent[cells[cells.length - 1]]);
  cells.reverse();
  // Cut corners wherever a straight walk is free.
  const clear = (a: { x: number; z: number }, c: { x: number; z: number }) => {
    const n = Math.ceil(Math.hypot(c.x - a.x, c.z - a.z) / 0.2), at = (i: number) => ({ x: a.x + (c.x - a.x) * i / n, z: a.z + (c.z - a.z) * i / n });
    for (let i = 1; i <= n; i++) if (!step(at(i - 1), at(i))) return false;
    return true;
  };
  const points: Array<[number, number]> = [];
  let at: { x: number; z: number } = from, i = 0;
  while (i < cells.length - 1) {
    let j = cells.length - 1;
    while (j > i + 1 && !clear(at, { x: X(cells[j]), z: Z(cells[j]) })) j--;
    i = j; at = { x: X(cells[i]), z: Z(cells[i]) };
    points.push(i === cells.length - 1 ? [to.x, to.z] : [at.x, at.z]);
  }
  return points.length ? points : [[to.x, to.z]];
}
