import { describe, expect, it } from 'vitest';
import { getMap } from '../shared/maps/registry';
import { createMoveClock, MOVE_BANK_MS, runMoveCommand, speedFactor, spendMoveTime, walk } from '../shared/movement';
import { random, simulate, type Link } from './support/movement-sim';
import { measure, SCENARIOS } from './support/movement-scenarios';

describe('movement time', () => {
  it('never grants more time than has passed, however commands are cut, flooded or overstated', () => {
    const rnd = random(3), clock = createMoveClock(), start = 10_000;
    clock.movedAt = start;
    let now = start, granted = 0;
    for (let i = 0; i < 5000; i++) {
      now += rnd() < 0.7 ? 0 : Math.floor(rnd() * 90);
      granted += spendMoveTime(clock, now, [100, 1e9, -50, NaN, 'x', undefined, 3][Math.floor(rnd() * 7)]) * 1000;
      expect(granted).toBeLessThanOrEqual(now - start + 1e-6);
      expect(clock.movedAt).toBeLessThanOrEqual(now);
    }
  });

  it('pays bunched-up commands in full but caps what silence can save up', () => {
    const clock = createMoveClock(); clock.movedAt = 1000;
    let sum = 0;
    for (let i = 0; i < 4; i++) sum += spendMoveTime(clock, 1200, 50);
    expect(sum).toBeCloseTo(0.2);
    sum = 0;
    for (let i = 0; i < 50; i++) sum += spendMoveTime(clock, 9000, 100);
    expect(sum * 1000).toBeCloseTo(MOVE_BANK_MS);
  });

  it('gives a command without a duration the time since the last one, 100 ms at most', () => {
    const clock = createMoveClock();
    expect(spendMoveTime(clock, 5000)).toBeCloseTo(0.05);
    expect(spendMoveTime(clock, 5040)).toBeCloseTo(0.04);
    expect(spendMoveTime(clock, 7000)).toBeCloseTo(0.1);
    expect(spendMoveTime(clock, 7000)).toBe(0);
  });

  it('spends time but does not move a frozen or staggered player', () => {
    const map = getMap('research-facility'), player = { role: 'entity' as const, position: { x: 0, y: 0, z: -19 }, lastInputAt: 0, ack: undefined as number | undefined };
    const intent = { forward: 1, strafe: 0, sprint: true, crouch: false, jump: false, yaw: 0 }, clock = createMoveClock();
    runMoveCommand(map, player, clock, { seq: 4, dt: 50 }, intent, { role: 'entity' }, 1000, true);
    runMoveCommand(map, player, clock, { seq: 5, dt: 50 }, intent, { role: 'entity', staggerUntil: 5000 }, 1050);
    expect(player).toMatchObject({ position: { x: 0, y: 0, z: -19 }, ack: 5 });
    expect(speedFactor({ role: 'human', lantern: true }, 0)).toBe(0.9);
  });
});

describe('walk', () => {
  it('reaches the same place in one stride or many, against a wall too', () => {
    const map = getMap('research-facility');
    for (const [dx, dz] of [[0.6, 0], [0.4, -0.5], [-0.3, -0.6]]) {
      const from = { x: 0, y: 0, z: -21.3 };
      const once = walk(map, from, dx, dz);
      let many = from;
      for (let i = 0; i < 12; i++) many = walk(map, many, dx / 12, dz / 12);
      expect(Math.hypot(once.x - many.x, once.z - many.z)).toBeLessThan(0.01);
    }
  });
});

/** What the live server is like from near and far. */
const LINKS: Record<string, Link> = {
  localhost: { delay: 1, jitter: 1, loss: 0 }, near: { delay: 20, jitter: 20, loss: 0 },
  far: { delay: 50, jitter: 40, loss: 0.01 }, 'very far': { delay: 100, jitter: 60, loss: 0.01 },
};

describe.each(Object.entries(LINKS))('smooth movement, %s', (_, link) => {
  it.each(Object.entries(SCENARIOS))('%s', (name, m) => {
    for (const fps of [60, 144]) {
      const r = measure(m, simulate(m.scenario, fps, link));
      // Own view (m/s, m): steady speed, the server's speed, no pull-back, ends where the server has us.
      expect(r.speedError).toBeLessThan(0.01);
      expect(r.back).toBeLessThan(0.01);
      expect(r.settle).toBeLessThan(0.02);
      if (name !== 'burst') expect(r.worst).toBeLessThan(name === 'caught' ? 2 : name === 'strafe' ? 1 : 0.4);
      expect(r.jitter).toBeLessThan(name === 'strafe' || name === 'caught' ? 0.6 : 0.35);
      if (name === 'stairs' || name === 'kerb') expect(r.jolt).toBeLessThan(3);
      // How the others see us.
      expect(r.remoteJitter).toBeLessThan(1);
      expect(r.remoteJolt).toBeLessThan(15);
    }
  });
});
