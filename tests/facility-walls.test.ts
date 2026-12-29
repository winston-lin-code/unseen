import { describe, expect, it } from 'vitest';
import { getMap } from '../shared/maps/registry';
import { isSpawnClear, pointBlocked } from '../shared/maps/mapRules';

const facility = getMap('research-facility');

describe('Research Facility walls', () => {
  it('pairs every visible wall with exactly one matching horizontal footprint', () => {
    const walls = facility.geometry.filter(box => box.kind === 'wall');
    expect(walls).toHaveLength(26);
    expect(facility.collisions).toHaveLength(walls.length);
    expect(new Set(walls.map(wall => wall.collisionId)).size).toBe(walls.length);
    for (const { position, size, collisionId } of walls) {
      const footprint = facility.collisions.find(collision => collision.id === collisionId);
      expect(footprint).toMatchObject({
        minX: position.x - size.x / 2, maxX: position.x + size.x / 2,
        minZ: position.z - size.z / 2, maxZ: position.z + size.z / 2,
      });
      expect(pointBlocked(facility, position.x, position.z)).toBe(true);
    }
  });

  it('removes the invisible lab barrier and blocks the reception partition and outer shell', () => {
    expect(pointBlocked(facility, -11, 0)).toBe(false);
    expect(pointBlocked(facility, -18, 16)).toBe(true);
    expect(pointBlocked(facility, -18, 15.5)).toBe(true); // player radius reaches the wall
    expect(pointBlocked(facility, -18, 15.3)).toBe(false);
    expect(pointBlocked(facility, 29, 0)).toBe(true);
    expect(pointBlocked(facility, 0, -21)).toBe(true);
  });

  it('keeps gaps between partitions and every configured spawn clear', () => {
    for (const z of [-2, -1.5, -1, -0.5, 0]) {
      expect(pointBlocked(facility, -6, z)).toBe(false);
    }
    for (const z of [11, 11.5, 12, 12.5, 13]) {
      expect(pointBlocked(facility, 16.5, z)).toBe(false);
    }
    expect(pointBlocked(facility, 20, 12)).toBe(true); // former courtyard spawn
    for (const spawn of facility.spawns) expect(isSpawnClear(facility, spawn), spawn.id).toBe(true);
  });
});
