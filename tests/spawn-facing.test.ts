import { describe, expect, it } from 'vitest';
import { MAP_IDS, getMap } from '../shared/maps/registry';
import { clearDistance } from '../shared/maps/mapRules';

describe('spawn facing', () => {
  it('every spawn looks down at least 4 m of open space', () => {
    for (const id of MAP_IDS) {
      const map = getMap(id);
      for (const spawn of map.spawns) {
        expect(clearDistance(map, spawn.position.x, spawn.position.z, spawn.facing), `${id}/${spawn.id}`).toBeGreaterThanOrEqual(4);
      }
    }
  });
});
