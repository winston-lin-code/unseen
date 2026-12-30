import { describe, expect, it } from 'vitest';
import { lightningEnvelope, powerSagEnvelope } from '../src/visual/atmosphere';

describe('place events', () => {
  it('flashes at most twice, stays in range and ends dark', () => {
    let rises = 0, previous = 0;
    for (let t = 0; t <= 1.2; t += 1 / 120) {
      const v = lightningEnvelope(t);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      if (v > previous + 0.2) rises++;
      previous = v;
    }
    // Two flashes stays under the three-per-second photosensitivity limit.
    expect(rises).toBeLessThanOrEqual(2);
    expect(lightningEnvelope(1.2)).toBe(0);
    expect(lightningEnvelope(Infinity)).toBe(0);
  });

  it('dims the lights without killing them, then restores them exactly', () => {
    for (let t = 0; t < 2.6; t += 0.01) {
      expect(powerSagEnvelope(t, 0.4)).toBeGreaterThan(0.1);
      expect(powerSagEnvelope(t, 0.4)).toBeLessThanOrEqual(1);
    }
    expect(powerSagEnvelope(1, 0.4)).toBeLessThan(0.7);
    expect(powerSagEnvelope(2.7)).toBe(1);
    expect(powerSagEnvelope(Infinity)).toBe(1);
  });
});
