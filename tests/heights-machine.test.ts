import { describe, expect, it } from 'vitest';
import { canStandAt, groundAt } from '../shared/maps/mapRules';
import { getMap } from '../shared/maps/registry';
import { MACHINE_REST_MS, inMachineLight, stepMachine } from '../shared/features';
import { rayWallDistance, sightClear } from '../shared/wave3Rules';
import type { GrayboxMap } from '../shared/maps/types';

const base = getMap('research-facility');
const map = {
  ...base, collisions: [], geometry: [],
  rises: [{ id: 'deck', minX: 0, maxX: 4, minZ: 0, maxZ: 4, y: 1.8, color: 0, material: 'wood' }, { id: 'steps', minX: -3, maxX: 0, minZ: 0, maxZ: 4, y: 1.8, color: 0, material: 'wood', ramp: { up: 'east', low: 0 } }],
  machine: { id: 'm', label: 'lamp', position: { x: -6, y: 0, z: 0 }, center: { x: -5, y: 4, z: 0 }, radius: 6, color: 0 },
} as unknown as GrayboxMap;

describe('raised floors', () => {
  it('are entered by their steps, not by walking into the side', () => {
    expect(groundAt(map, 2, 2)).toBeCloseTo(1.8);
    expect(canStandAt(map, 2, -0.1, 0)).toBe(true);
    expect(canStandAt(map, 2, 0.2, 0)).toBe(false);
    let y = 0;
    for (let x = -3.2; x < 1; x += 0.2) { expect(canStandAt(map, x, 2, y)).toBe(true); y = groundAt(map, x, 2); }
    expect(y).toBeCloseTo(1.8);
  });

  it('stop shots and sight below their edge, and not above it', () => {
    expect(rayWallDistance(map, { x: 2, y: 1, z: -5 }, { x: 0, y: 0, z: 1 }, 20)).toBeCloseTo(5, 0);
    expect(rayWallDistance(map, { x: 2, y: 2.5, z: -5 }, { x: 0, y: 0, z: 1 }, 20)).toBe(20);
    expect(sightClear(map, { x: 2, y: 1.65, z: -3 }, { x: 2, y: 0, z: 8 }, true)).toBe(false);
    expect(sightClear(map, { x: 2, y: 3.45, z: 3 }, { x: 2, y: 0, z: -8 }, false)).toBe(true);
  });
});

describe('great machine', () => {
  const running = { id: 'm', label: 'lamp', phase: 'running' as const, until: 1000 };
  it('runs, cools down, then can be started again', () => {
    expect(stepMachine(running, 999).phase).toBe('running');
    const resting = stepMachine(running, 1001);
    expect(resting.phase).toBe('resting');
    expect(stepMachine(resting, 1001 + MACHINE_REST_MS + 1).phase).toBe('ready');
  });
  it('lights only its own circle, only while it runs', () => {
    expect(inMachineLight(map, running, { x: -8, z: 0 }, [], 500)).toBe(true);
    expect(inMachineLight(map, running, { x: 3, z: 0 }, [], 500)).toBe(false);
    expect(inMachineLight(map, { ...running, phase: 'ready' }, { x: -8, z: 0 }, [], 500)).toBe(false);
  });
});
