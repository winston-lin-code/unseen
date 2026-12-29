// DEV ONLY: a hand-made RoundReel for previewing the reel (src/reel/dev.html). Not imported by the game.
import { getMap } from '../../shared/maps/registry';
import type { ReelMoment, ReelTrack, RoundReel } from '../../shared/wave3';

function rng(seed: number) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296); }

export function makeFixtureReel(mapId = 'research-facility', durationSec = 300, seed = 7): RoundReel {
  const map = getMap(mapId);
  const r = rng(seed);
  const big = map.floors.filter((f) => f.width * f.depth > 20);
  const b = map.bounds;
  const floors = big.length ? big : map.floors.length ? map.floors : [{ x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2, width: b.maxX - b.minX, depth: b.maxZ - b.minZ }];
  const pick = () => { const f = floors[Math.floor(r() * floors.length)]; return { x: f.x + (r() - 0.5) * f.width * 0.6, z: f.z + (r() - 0.5) * f.depth * 0.6 }; };
  const names = ['Mara', 'Ilya', 'Jun', 'Priya', 'Tomás'];
  const walk = (id: string, name: string, role: 'human' | 'entity', dieAt?: number): ReelTrack => {
    const samples: number[] = [];
    let p = pick(), goal = pick();
    for (let t = 0; t <= durationSec; t++) {
      const dx = goal.x - p.x, dz = goal.z - p.z, d = Math.hypot(dx, dz);
      const step = role === 'entity' ? 3.2 : 2.4;
      if (d < step) goal = pick(); else p = { x: p.x + (dx / d) * step, z: p.z + (dz / d) * step };
      const alive = dieAt === undefined || t < dieAt;
      const clinging = role === 'entity' && t % 40 > 30;
      const lantern = role === 'human' && t % 70 < 25;
      samples.push(t, Math.round(p.x * 10) / 10, Math.round(p.z * 10) / 10, (alive ? 1 : 0) | (clinging ? 2 : 0) | (lantern ? 4 : 0));
    }
    return { id, name, role, samples };
  };
  const tracks = [walk('e', 'Rook', 'entity'), ...names.map((n, i) => walk(`h${i}`, n, 'human', i === 1 ? 190 : i === 3 ? 260 : undefined))];
  const at = (tr: ReelTrack, t: number) => { const i = Math.round(t) * 4; return { x: tr.samples[i + 1], z: tr.samples[i + 2] }; };
  const moments: ReelMoment[] = [
    { t: 42, kind: 'nearMiss', text: 'Mara walked past the Unseen at 2 m', position: at(tracks[0], 42), playerId: 'h0' },
    { t: 88, kind: 'photo', text: 'Jun caught it on camera', position: at(tracks[3], 88), playerId: 'h2' },
    { t: 131, kind: 'nearMiss', text: 'Priya stood under it for 6 s', position: at(tracks[0], 131), playerId: 'h3' },
    { t: 165, kind: 'pounce', text: 'The Unseen pounced on Ilya', position: at(tracks[2], 165), playerId: 'h1' },
    { t: 190, kind: 'down', text: 'Ilya went down', position: at(tracks[2], 190), playerId: 'h1' },
    { t: 212, kind: 'ward', text: 'Tomás lit the Chapel ward', position: at(tracks[5], 212), playerId: 'h4' },
    { t: 244, kind: 'nearMiss', text: 'Tomás walked past the Unseen at 1.4 m', position: at(tracks[0], 244), playerId: 'h4' },
    { t: 260, kind: 'down', text: 'Priya went down', position: at(tracks[4], 260), playerId: 'h3' },
  ];
  return { mapId, durationSec, winner: 'entity', tracks, moments };
}
