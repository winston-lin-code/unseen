import { describe, expect, it } from 'vitest';
import { evaluateProximity } from '../src/feel/proximity';

const moving = { entitySpeed: 3, entityCrouching: false };

describe('coarse flicker proximity', () => {
  it('is off beyond 12 m and quantized to three steps (12/8/4 m) inside', () => {
    expect(evaluateProximity({ distance: Infinity }).step).toBe(0);
    expect(evaluateProximity({ distance: 12.5, ...moving }).step).toBe(0);
    expect(evaluateProximity({ distance: 11.9, ...moving }).step).toBe(1);
    expect(evaluateProximity({ distance: 7.5, ...moving }).step).toBe(2);
    expect(evaluateProximity({ distance: 1, ...moving }).step).toBe(3);
    // Within a step the output does not vary with distance (no continuous leak).
    expect(evaluateProximity({ distance: 8.1, ...moving }).step).toBe(evaluateProximity({ distance: 11.8, ...moving }).step);
  });

  it('applies hysteresis so a step only drops after clearing the boundary', () => {
    const near = evaluateProximity({ distance: 3.9, ...moving });
    expect(near.distanceStep).toBe(3);
    expect(evaluateProximity({ distance: 4.3, ...moving, previousDistanceStep: 3 }).step).toBe(3);
    expect(evaluateProximity({ distance: 4.7, ...moving, previousDistanceStep: 3 }).step).toBe(2);
    expect(evaluateProximity({ distance: 12.4, ...moving, previousDistanceStep: 1 }).step).toBe(1);
    expect(evaluateProximity({ distance: 12.7, ...moving, previousDistanceStep: 1 }).step).toBe(0);
  });

  it('is suppressed while the Unseen is crouched and stationary (ambush stalking)', () => {
    const stalking = evaluateProximity({ distance: 2, entityCrouching: true, entitySpeed: 0.1 });
    expect(stalking.step).toBe(0);
    expect(stalking.suppressed).toBe(true);
    expect(stalking.distanceStep).toBe(3);
    expect(evaluateProximity({ distance: 2, entityCrouching: true, entitySpeed: 1.5 }).step).toBe(3);
    expect(evaluateProximity({ distance: 2, entityCrouching: false, entitySpeed: 0 }).step).toBe(3);
  });

  it('is raised one step by high hunger without extending the range', () => {
    expect(evaluateProximity({ distance: 11, ...moving, entityHunger: 0.9 }).step).toBe(2);
    expect(evaluateProximity({ distance: 3, ...moving, entityHunger: 0.9 }).step).toBe(3);
    expect(evaluateProximity({ distance: 14, ...moving, entityHunger: 1 }).step).toBe(0);
    expect(evaluateProximity({ distance: 11, ...moving, entityHunger: 0.5 }).step).toBe(1);
  });
});
