/** Grid navigation over a real map: 8-connected Dijkstra fields with the server's own blocking test. */
import type { GrayboxMap } from '../../shared/maps/types.js';
import type { Game } from './hunt-load.js';

export type Flat = { x: number; z: number };
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const FAR = 65535;

export class Nav {
  readonly nx: number;
  readonly nz: number;
  readonly free: Uint8Array;
  private readonly fields = new Map<number, Uint16Array>();
  /** Eight neighbour cells per cell (-1 = blocked): four straight, then four diagonal. */
  private readonly links: Int32Array;
  constructor(readonly game: Game, readonly map: GrayboxMap, readonly cell: number) {
    const b = map.bounds;
    this.nx = Math.floor((b.maxX - b.minX) / cell);
    this.nz = Math.floor((b.maxZ - b.minZ) / cell);
    this.free = new Uint8Array(this.nx * this.nz);
    for (let i = 0; i < this.free.length; i++) {
      const p = this.center(i);
      this.free[i] = game.mapRules.pointInBounds(map, p.x, p.z) && !game.mapRules.pointBlocked(map, p.x, p.z) ? 1 : 0;
    }
    this.links = new Int32Array(this.free.length * 8).fill(-1);
    for (let i = 0; i < this.free.length; i++) if (this.free[i]) DIRS.forEach(([dx, dz], k) => {
      const x = i % this.nx, z = Math.floor(i / this.nx), X = x + dx, Z = z + dz;
      if (X < 0 || Z < 0 || X >= this.nx || Z >= this.nz || !this.free[Z * this.nx + X]) return;
      if (!this.climbable(i, Z * this.nx + X)) return;
      if (dx && dz && (!this.free[z * this.nx + X] || !this.free[Z * this.nx + x])) return; // no corner cutting
      this.links[i * 8 + k] = Z * this.nx + X;
    });
  }
  /** Checked in foot-length steps, as people take them: steep stairs are climbed, ledges are not. */
  private climbable(a: number, b: number): boolean {
    if (!this.map.rises) return true;
    const p = this.center(a), q = this.center(b), n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 0.2));
    let y = this.game.mapRules.groundAt(this.map, p.x, p.z);
    for (let k = 1; k <= n; k++) { const next = this.game.mapRules.groundAt(this.map, p.x + (q.x - p.x) * k / n, p.z + (q.z - p.z) * k / n); if (Math.abs(next - y) > this.game.mapRules.STEP_UP) return false; y = next; }
    return true;
  }
  center(i: number): Flat {
    return { x: this.map.bounds.minX + (i % this.nx + 0.5) * this.cell, z: this.map.bounds.minZ + (Math.floor(i / this.nx) + 0.5) * this.cell };
  }
  /** Nearest free cell to a point. */
  cellAt(p: Flat): number {
    const cx = Math.max(0, Math.min(this.nx - 1, Math.floor((p.x - this.map.bounds.minX) / this.cell)));
    const cz = Math.max(0, Math.min(this.nz - 1, Math.floor((p.z - this.map.bounds.minZ) / this.cell)));
    if (this.free[cz * this.nx + cx]) return cz * this.nx + cx;
    let best = -1, bestD = Infinity;
    for (let r = 1; r < 8 && best < 0; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const x = cx + dx, z = cz + dz, i = z * this.nx + x;
      if (x < 0 || z < 0 || x >= this.nx || z >= this.nz || !this.free[i]) continue;
      const c = this.center(i), d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }
  /** Walking distance from every cell to `target`, in fifths of a cell (diagonal = 7). Cached. */
  private steps(target: number): Uint16Array {
    const cached = this.fields.get(target);
    if (cached) return cached;
    const dist = new Uint16Array(this.free.length).fill(FAR);
    // Dial's algorithm: steps are 5 or 7, so eight rotating buckets are enough.
    const buckets: number[][] = Array.from({ length: 8 }, () => []);
    buckets[0].push(target); dist[target] = 0;
    for (let d = 0, left = 1; left > 0; d++) {
      const bucket = buckets[d & 7];
      left -= bucket.length;
      for (const i of bucket) {
        if (dist[i] !== d) continue;
        for (let k = i * 8; k < i * 8 + 8; k++) {
          const j = this.links[k], n = d + ((k & 7) < 4 ? 5 : 7);
          if (j >= 0 && n < dist[j]) { dist[j] = n; buckets[n & 7].push(j); left++; }
        }
      }
      bucket.length = 0;
    }
    this.fields.set(target, dist);
    return dist;
  }
  /** Walking distance (m) between two cells; Infinity if unreachable. */
  between(from: number, target: number): number {
    const d = this.steps(target)[from];
    return d === FAR ? Infinity : d * this.cell / 5;
  }
  distance(a: Flat, b: Flat): number { return this.between(this.cellAt(a), this.cellAt(b)); }
  /** Next cell on the way to `target` (or the target itself). */
  next(from: number, target: number): number {
    const f = this.steps(target);
    let best = from;
    for (let k = from * 8; k < from * 8 + 8; k++) { const j = this.links[k]; if (j >= 0 && f[j] < f[best]) best = j; }
    return best;
  }
  /** Shortest path length with the grid zig-zag pulled straight wherever a body fits. */
  smoothed(a: Flat, b: Flat): number {
    const target = this.cellAt(b);
    const cells = [this.cellAt(a)];
    if (!Number.isFinite(this.between(cells[0], target))) return Infinity;
    while (cells[cells.length - 1] !== target) cells.push(this.next(cells[cells.length - 1], target));
    const pts = [a, ...cells.slice(1, -1).map(c => this.center(c)), b];
    let total = 0;
    for (let i = 0; i < pts.length - 1;) {
      let j = pts.length - 1;
      while (j > i + 1 && !this.walkable(pts[i], pts[j])) j--;
      total += Math.hypot(pts[j].x - pts[i].x, pts[j].z - pts[i].z);
      i = j;
    }
    return total;
  }
  private walkable(a: Flat, b: Flat): boolean {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.2);
    for (let i = 1; i < n; i++) if (this.game.mapRules.pointBlocked(this.map, a.x + (b.x - a.x) * i / n, a.z + (b.z - a.z) * i / n)) return false;
    return true;
  }
}
