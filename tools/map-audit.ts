/**
 * Measures how a map plays, at the real in-game scale: npx tsx tools/map-audit.ts [mapId ...]
 *  sight    longest and typical clear view at eye height (m)
 *  exposed  share of the floor further than 5 m from anything to break line of sight behind
 *  pinch    share of the floor on a single-width bottleneck (removing it cuts the map in two)
 *  detour   for each pair of neighbouring wards, second route length / shortest (1 = equally good)
 *  spawn    path from each Unseen start to the nearest human start (m), and to the nearest ward
 *  hidden   share of the floor that no single spot can watch: what the best lookout still misses
 */
import { getMap, MAP_IDS } from '../shared/maps/registry';
import { groundAt, STEP_UP } from '../shared/maps/mapRules';
import { collisionSpans } from '../shared/wave3Rules';

const STEP = 0.8, BODY = 0.45, EYE = 1.5;
for (const id of process.argv.length > 2 ? process.argv.slice(2) : MAP_IDS) {
  const map = getMap(id), b = map.bounds, spans = collisionSpans(map);
  const nx = Math.floor((b.maxX - b.minX) / STEP), nz = Math.floor((b.maxZ - b.minZ) / STEP);
  const X = (i: number) => b.minX + (i + 0.5) * STEP, Z = (j: number) => b.minZ + (j + 0.5) * STEP;
  const solid = new Uint8Array(nx * nz), opaque = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) for (const c of map.collisions) {
    const x = X(i), z = Z(j);
    if (x + BODY > c.minX && x - BODY < c.maxX && z + BODY > c.minZ && z - BODY < c.maxZ) solid[j * nx + i] = 1;
    if ((spans.get(c.id)?.[1] ?? 9) > EYE && x + STEP / 2 > c.minX && x - STEP / 2 < c.maxX && z + STEP / 2 > c.minZ && z - STEP / 2 < c.maxZ) opaque[j * nx + i] = 1;
  }
  const lift = new Float32Array(nx * nz).map((_, k) => groundAt(map, X(k % nx), Z(Math.floor(k / nx))));
  const near = [1, -1, nx, -nx];
  const cell = (p: { x: number; z: number }) => Math.max(0, Math.min(nz - 1, Math.floor((p.z - b.minZ) / STEP))) * nx + Math.max(0, Math.min(nx - 1, Math.floor((p.x - b.minX) / STEP)));
  const bfs = (from: number, cost?: Float32Array) => {
    const d = new Float32Array(nx * nz).fill(Infinity), prev = new Int32Array(nx * nz).fill(-1), buckets: number[][] = [[from]]; d[from] = 0;
    for (let k = 0; k < buckets.length; k++) for (const a of buckets[k] ?? []) {
      if (d[a] !== k) continue;
      for (const n of near) { const t = a + n; if (t < 0 || t >= nx * nz || solid[t] || Math.abs(t % nx - a % nx) > 1 || lift[t] - lift[a] > STEP_UP) continue; const c = k + 1 + (cost?.[t] ?? 0); if (c < d[t]) { d[t] = c; prev[t] = a; (buckets[c] ??= []).push(t); } }
    }
    return { d, prev };
  };
  const home = cell(map.spawns.find(s => s.team === 'human')!.position), reach = bfs(home).d;
  const floor = [...solid.keys()].filter(k => reach[k] < Infinity);
  // Rays from a sample of cells: view lengths and what each can watch.
  const rays = 48, lengths: number[] = []; let exposed = 0, best = 0, longest = 0;
  const sample = floor.filter((_, i) => i % 5 === 0);
  for (const k of sample) {
    let closest = Infinity; const seen = new Set<number>();
    for (let r = 0; r < rays; r++) {
      const a = r / rays * Math.PI * 2, dx = Math.cos(a) * 0.5, dz = Math.sin(a) * 0.5;
      let x = k % nx + 0.5, z = Math.floor(k / nx) + 0.5, n = 0;
      for (;;) { x += dx; z += dz; n++; const i = Math.floor(x), j = Math.floor(z); if (i < 0 || j < 0 || i >= nx || j >= nz || opaque[j * nx + i]) break; seen.add(j * nx + i); }
      const len = n * 0.5 * STEP; lengths.push(len); closest = Math.min(closest, len); longest = Math.max(longest, len);
    }
    if (closest > 5) exposed++;
    best = Math.max(best, seen.size);
  }
  lengths.sort((p, q) => p - q);
  // Bottlenecks: articulation cells of the walkable grid (iterative Tarjan), ignoring ones that cut off crumbs.
  const order = new Int32Array(nx * nz).fill(-1), low = new Int32Array(nx * nz), size = new Int32Array(nx * nz), par = new Int32Array(nx * nz).fill(-1), it = new Uint8Array(nx * nz); let t = 0, pinch = 0;
  const pinched: string[] = [], stack = [home]; order[home] = low[home] = t++; size[home] = 1;
  while (stack.length) {
    const a = stack[stack.length - 1];
    if (it[a] < 4) { const n = a + near[it[a]++]; if (n < 0 || n >= nx * nz || solid[n] || Math.abs(n % nx - a % nx) > 1 || n === par[a]) continue; if (order[n] >= 0) low[a] = Math.min(low[a], order[n]); else { par[n] = a; order[n] = low[n] = t++; size[n] = 1; stack.push(n); } }
    else { stack.pop(); const p = par[a]; if (p >= 0) { low[p] = Math.min(low[p], low[a]); size[p] += size[a]; if (low[a] >= order[p] && size[a] > 25 && size[a] < floor.length - 25) { pinch++; pinched.push(`${(X(p % nx) / (map.layoutScale ?? 1)).toFixed(0)},${(Z(Math.floor(p / nx)) / (map.layoutScale ?? 1)).toFixed(0)}(${Math.round(size[a] * STEP * STEP)}m2)`); } } }
  }
  const detours = map.wards.flatMap((w, i) => {
    const from = cell(w.position), { d } = bfs(from);
    const other = map.wards.map((o, j) => ({ j, d: d[cell(o.position)] })).filter(o => o.j !== i).sort((p, q) => p.d - q.d)[0];
    const goal = cell(map.wards[other.j].position), first = bfs(from), cost = new Float32Array(nx * nz);
    const start = X(from % nx), startZ = Z(Math.floor(from / nx)), gx = X(goal % nx), gz = Z(Math.floor(goal / nx));
    for (let k = goal; k >= 0; k = first.prev[k]) for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) { const q = k + dz * nx + dx, qx = X(q % nx), qz = Z(Math.floor(q / nx)); if (q >= 0 && q < nx * nz && Math.hypot(qx - start, qz - startZ) > 5 && Math.hypot(qx - gx, qz - gz) > 5) cost[q] = 60; }
    const { d: weighed, prev } = bfs(from, cost); let steps = 0, blocked = 0;
    if (weighed[goal] < Infinity) for (let k = goal; k >= 0; k = prev[k]) { steps++; if (cost[k]) blocked++; }
    return [blocked > 2 ? `${w.id.replace('ward-', '')}>${map.wards[other.j].id.replace('ward-', '')} NONE` : (steps / Math.max(1, first.d[goal])).toFixed(1)];
  });
  const humans = map.spawns.filter(s => s.team !== 'entity');
  const spawn = map.spawns.filter(s => s.team === 'entity').map(s => { const { d } = bfs(cell(s.position)); const m = (l: Array<{ position: { x: number; z: number } }>) => Math.round(Math.min(...l.map(h => d[cell(h.position)])) * STEP); return `${s.id} ${m(humans)}/${m(map.wards)}`; });
  const q = (p: number) => lengths[Math.floor(lengths.length * p)].toFixed(1);
  console.log(`${id}: walkable ${Math.round(floor.length * STEP * STEP)} m2 | sight median ${q(0.5)} p95 ${q(0.95)} max ${longest.toFixed(0)} | exposed ${(exposed / sample.length * 100).toFixed(0)}% | hidden ${(100 - best / floor.length * 100).toFixed(0)}% | pinch ${pinch} ${pinched.slice(0, 8).join(' ')} | detour ${detours.join(' ')} | spawn ${spawn.join(', ')}`);
}
