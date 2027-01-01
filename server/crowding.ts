import type { GrayboxMap } from '../shared/maps/types.js';
import type { Mode, PlayerState } from '../shared/protocol.js';
import { CROWD_GRACE_MS, CROWD_RADIUS } from '../shared/features.js';
import { sightClear } from '../shared/wave3Rules.js';

/** Only a tight triangle counts. A line of players or two rooms sharing a wall is not a group. */
export function updateCrowding(map: GrayboxMap, mode: Mode, players: PlayerState[], now: number) {
  const standing = mode === 'hunt' ? players.filter(p => p.alive && !p.echo && p.role === 'human') : [];
  const grouped = new Set<PlayerState>();
  if (standing.length >= 3) {
    // Each pair needs at most one visibility check per tick.
    const links = standing.map((a, i) => standing.map((b, j) => {
      if (j <= i) return false;
      const { x, y, z } = a.position;
      return Math.hypot(x - b.position.x, y - b.position.y, z - b.position.z) <= CROWD_RADIUS &&
        sightClear(map, { x, y: y + (a.crouching ? 0.95 : 1.7), z }, b.position, b.crouching);
    }));
    for (let i = 0; i < standing.length; i++) for (let j = i + 1; j < standing.length; j++) {
      if (!links[i][j]) continue;
      for (let k = j + 1; k < standing.length; k++) {
        if (links[i][k] && links[j][k]) grouped.add(standing[i]).add(standing[j]).add(standing[k]);
      }
    }
  }
  for (const p of players) {
    if (grouped.has(p)) p.interferenceAt ??= now + CROWD_GRACE_MS;
    else p.interferenceAt = undefined;
  }
}
