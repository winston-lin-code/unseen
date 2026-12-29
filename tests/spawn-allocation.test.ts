import { describe, expect, it } from 'vitest';
import type { PlayerState, Role } from '../shared/protocol';
import type { GrayboxMap } from '../shared/maps/types';
import { getMap, MAP_IDS } from '../shared/maps/registry';
import { isSpawnClear, planRoundSpawns, safeSpawn, spawnForArrival } from '../shared/maps/mapRules';

type Player = Pick<PlayerState, 'role' | 'position' | 'alive'>;

function checkSpacing(players: Player[]) {
  for (const [index, player] of players.entries()) {
    for (const other of players.slice(0, index)) {
      const dx = player.position.x - other.position.x;
      const dz = player.position.z - other.position.z;
      expect(Math.hypot(dx, dz)).toBeGreaterThanOrEqual(player.role === other.role ? 1 : 7);
    }
  }
}

describe.each([...MAP_IDS])('spawn allocation on %s', mapId => {
  const map = getMap(mapId);

  it('leaves a safe human recovery slot even with six allies and one entity anywhere', () => {
    const slots = map.spawns.filter(s => s.team !== 'entity' && isSpawnClear(map, s)).map(s => s.position);
    // A 1-unit ally exclusion disk fits inside a 2-unit square, and a 7-unit
    // enemy disk inside a 14-unit square. Slide each square to the leftmost
    // and lowest points it covers to bound the number of slots it can deny.
    function maxCovered(width: number) {
      let max = 0;
      for (const { x } of slots) for (const { z } of slots) {
        const inside = slots.filter(p => p.x >= x && p.x < x + width && p.z >= z && p.z < z + width);
        max = Math.max(max, inside.length);
      }
      return max;
    }
    expect(slots.length).toBeGreaterThan(6 * maxCovered(2) + maxCovered(14));
  });

  it('reserves distinct clear starts for every entity assignment in rooms of 2–8 players', () => {
    for (let size = 2; size <= 8; size++) {
      for (let entity = 0; entity < size; entity++) {
        const roster = Array.from({ length: size }, (_, id) => ({
          id, role: (id === entity ? 'entity' : 'human') as Role,
        }));
        const plan = planRoundSpawns(map, roster);
        if (!plan) throw new Error(`No plan for ${size} players with entity ${entity}`);
        expect(plan).toHaveLength(size);
        expect(new Set(plan.map(entry => entry.player))).toEqual(new Set(roster));
        const placements = plan.map(({ player, spawn }) => {
          expect(isSpawnClear(map, spawn)).toBe(true);
          expect([player.role, 'either']).toContain(spawn.team);
          return { ...player, position: spawn.position, alive: true };
        });
        checkSpacing(placements);
      }
    }
  });

  it('handles sequential joins, a replacement and multiple respawns in the same tick', () => {
    const players: Player[] = [];
    function arrive(role: Role) {
      const spawn = spawnForArrival(map, role, players);
      if (!spawn) throw new Error(`No spawn at arrival ${players.length}`);
      expect(isSpawnClear(map, spawn)).toBe(true);
      players.push({ role, position: { ...spawn.position }, alive: true });
      checkSpacing(players);
    }
    arrive('entity');
    for (let i = 1; i < 8; i++) arrive('human');
    players.splice(2, 1);
    arrive('human');
    players[1].alive = players[3].alive = false;
    for (const player of players.filter(p => !p.alive)) {
      const spawn = spawnForArrival(map, player.role, players);
      if (!spawn) throw new Error('No safe respawn');
      player.position = { ...spawn.position };
      player.alive = true;
    }
    checkSpacing(players);
  });
});

describe('spawn safety under pressure', () => {
  const facility = getMap('research-facility');
  const start = facility.spawns[0];
  const oneStart: GrayboxMap = { ...facility, spawns: [start] };

  it('uses live horizontal positions even when the opponent has moved and jumped', () => {
    // 6.6 units on the ground but over 7 in 3D. Jumping must not open the spawn.
    const enemy: Player = { role: 'entity', alive: true, position: { x: -13.4, y: 2.8, z: 14 } };
    expect(spawnForArrival(oneStart, 'human', [enemy])).toBeUndefined();
    enemy.position.x = -13;
    expect(spawnForArrival(oneStart, 'human', [enemy])).toBe(start);
  });

  it('excludes occupied, blocked and wrong-team starts without returning a partial reset', () => {
    const ally: Player = { role: 'human', alive: true, position: start.position };
    expect(spawnForArrival(oneStart, 'human', [ally])).toBeUndefined();
    ally.alive = false;
    expect(spawnForArrival(oneStart, 'human', [ally])).toBe(start);
    expect(safeSpawn(oneStart, 'entity', 0)).toBeUndefined();
    const blocked = { ...start, position: { x: -18, y: 0, z: 16 } };
    expect(safeSpawn({ ...facility, spawns: [blocked] }, 'human', 0)).toBeUndefined();
    expect(safeSpawn({ ...facility, spawns: [] }, 'human', 0)).toBeUndefined();
    const sharedStart: GrayboxMap = { ...facility, spawns: [{ ...start, team: 'either' }] };
    expect(planRoundSpawns(sharedStart, [{ role: 'human' }, { role: 'entity' }])).toBeUndefined();
  });
});
