import { expect, it } from 'vitest';
import { getMap, MAP_IDS } from '../shared/maps/registry';
import { pointBlocked, pointInBounds } from '../shared/maps/mapRules';
import { PracticeRoutes } from '../server/sandboxBots';
import type { PlayerState } from '../shared/protocol';

it('finds safe practice positions and routes around map obstacles on every playable map', () => {
  for (const id of MAP_IDS) {
    const map = getMap(id), routes = new PracticeRoutes(map);
    const start = map.spawns.find(p => p.team === 'entity')!;
    const player = { role: 'entity', position: start.position, rotation: start.facing } as PlayerState;
    routes.follow(player.position, 0);
    const spot = routes.nearby(player, [])!;
    expect(spot, id).toBeDefined();
    expect(pointInBounds(map, spot.x, spot.z)).toBe(true);
    expect(pointBlocked(map, spot.x, spot.z)).toBe(false);
    expect(Math.hypot(spot.x - player.position.x, spot.z - player.position.z)).toBeGreaterThanOrEqual(7);
    const waypoint = routes.waypoint(spot, player.position);
    expect(waypoint).not.toEqual(spot);
    expect(pointBlocked(map, waypoint.x, waypoint.z)).toBe(false);
  }
});
