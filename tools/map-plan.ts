/** Prints a map's floor plan as text, to check a layout without starting the game: npx tsx tools/map-plan.ts <mapId> [fromSpawn toSpawn] */
process.env.UNSEEN_LAYOUT_SCALE = '1';
const { getMap } = await import('../shared/maps/registry');
const [, , id, from, to] = process.argv;
const map = getMap(id), R = 0.8, STEP = 0.5;
const nx = 121, nz = 89, X = (i: number) => -30 + i * STEP, Z = (j: number) => -22 + j * STEP;
const hit = (x: number, z: number, r: number) => map.collisions.find(c => x + r > c.minX && x - r < c.maxX && z + r > c.minZ && z - r < c.maxZ);
const tall = new Map(map.geometry.filter(g => g.collisionId).map(g => [g.collisionId!, g.position.y + g.size.y / 2]));
const grid = Array.from({ length: nz }, (_, j) => Array.from({ length: nx }, (_, i) => { const c = hit(X(i), Z(j), 0.2); return c ? (tall.get(c.id)! > 1.6 ? '#' : 'o') : hit(X(i), Z(j), R) ? ' ' : '.'; }));
const put = (x: number, z: number, ch: string) => { grid[Math.round((z + 22) / STEP)][Math.round((x + 30) / STEP)] = ch; };
map.spawns.forEach(s => put(s.position.x, s.position.z, s.team === 'entity' ? 'U' : s.team === 'human' ? 'h' : 'e'));
map.wards.forEach(w => put(w.position.x, w.position.z, 'W'));
if (from && to) {
  const at = (n: string) => { const p = map.spawns.find(s => s.id === n)!.position; return [Math.round((p.x + 30) / STEP), Math.round((p.z + 22) / STEP)]; };
  const [a, b] = [at(from), at(to)], prev = new Map<number, number>([[a[1] * nx + a[0], -1]]), queue = [a];
  while (queue.length) { const [i, j] = queue.shift()!; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = (j + dj) * nx + i + di; if (i + di < 0 || j + dj < 0 || i + di >= nx || j + dj >= nz || prev.has(k) || hit(X(i + di), Z(j + dj), R)) continue; prev.set(k, j * nx + i); queue.push([i + di, j + dj]); } }
  for (let k = b[1] * nx + b[0]; k !== undefined && k !== -1; k = prev.get(k)!) grid[Math.floor(k / nx)][k % nx] = '*';
}
console.log(grid.map(r => r.join('')).join('\n'));
