import { describe, expect, it } from 'vitest';
import { getMap } from '../shared/maps/registry';
import type { PropState } from '../shared/protocol';
import {
  clampPhysicsDt,
  stepFreeProp,
  requestJump,
  stepVertical,
  throwVelocity,
  carriedPropOffset,
  type VerticalState,
} from '../shared/physics';

function groundedState(): VerticalState {
  return { velocityY: 0, grounded: true, jumpHeld: false, lastStepAt: 0 };
}

describe('authoritative server physics', () => {
  it('integrates vertical-only flight across uneven ticks and settles without drift', () => {
    const map = getMap('research-facility');
    const prop: PropState = {
      id: 'test', kind: 'case', rotation: 0,
      position: { x: 0, y: 0, z: 4 }, velocity: { x: 0, y: 3, z: 0 },
    };
    for (const dt of [0.03, 0.07, 0.1]) stepFreeProp(prop, map, dt);
    expect(prop.position.y).toBeCloseTo(3 * 0.2 - 9 * 0.2 ** 2);
    expect(prop.velocity.y).toBeCloseTo(-0.6);
    stepFreeProp(prop, map, 0.05);
    expect(prop.position.y).toBeLessThan(0.24);
    for (let i = 0; i < 20; i++) stepFreeProp(prop, map, 0.05);
    expect(prop.position).toEqual({ x: 0, y: 0, z: 4 });
    expect(prop.velocity).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('caps delayed ticks, respects the reception wall and falls from rest after release', () => {
    const map = getMap('research-facility');
    const prop: PropState = {
      id: 'test', kind: 'chair', rotation: 0, carrierId: 'player',
      position: { x: -18, y: 1.1, z: 15.3 }, velocity: { x: 0, y: 0, z: 0 },
    };
    stepFreeProp(prop, map, 1);
    expect(prop.position.y).toBe(1.1);
    prop.carrierId = undefined;
    stepFreeProp(prop, map, 1);
    expect(prop.position.y).toBeCloseTo(1.01);
    prop.velocity.z = 10;
    stepFreeProp(prop, map, 0.1);
    expect(prop.position.z).toBeLessThan(15.4);
    expect(prop.velocity.z).toBeLessThan(0);
    for (let i = 0; i < 10; i++) stepFreeProp(prop, map, 0.05);
    expect(prop.position.y).toBe(0);
    expect(prop.velocity.y).toBe(0);
  });

  it('starts a human jump once and does not repeat while held', () => {
    const state = groundedState();
    requestJump(state, true, 'human', 0);
    expect(state.velocityY).toBe(7.2);

    requestJump(state, true, 'human', 0);
    expect(state.velocityY).toBe(7.2);

    requestJump(state, false, 'human', 0);
    expect(state.jumpHeld).toBe(false);
  });

  it('lands on y=0 and resets vertical velocity', () => {
    const state = groundedState();
    requestJump(state, true, 'human', 0);

    let y = 0;
    let result;
    for (let i = 0; i < 120; i++) {
      result = stepVertical(state, y, 0.05);
      y = result.y;
    }

    expect(y).toBe(0);
    expect(result?.velocityY).toBe(0);
    expect(result?.grounded).toBe(true);
  });

  it('bounds jump height and clamps finite dt', () => {
    const state = groundedState();
    requestJump(state, true, 'entity', 0);

    let y = 0;
    let highest = 0;
    for (let i = 0; i < 300; i++) {
      const result = stepVertical(state, y, clampPhysicsDt(1000, 5000));
      y = result.y;
      highest = Math.max(highest, y);
    }

    expect(highest).toBeLessThanOrEqual(2.8);
    expect(clampPhysicsDt(1000, 10000)).toBe(0.1);
    expect(clampPhysicsDt(Number.NaN, 1000)).toBe(0.05);
  });

  it('throws forward using the tested Three camera basis', () => {
    expect(throwVelocity(0, 7)).toEqual({ x: -0, y: 5, z: -7 });
    expect(throwVelocity(Math.PI / 2, 7).x).toBeCloseTo(-7);
    expect(throwVelocity(Math.PI / 2, 7).z).toBeCloseTo(0);

    const offset = carriedPropOffset(Math.PI);
    expect(offset.x).toBeCloseTo(0);
    expect(offset.z).toBeCloseTo(1.2);
  });

  it('returns finite throw components for invalid yaw and speed', () => {
    const velocity = throwVelocity(Number.NaN, Number.POSITIVE_INFINITY);
    expect(Object.values(velocity).every(Number.isFinite)).toBe(true);
  });
});
