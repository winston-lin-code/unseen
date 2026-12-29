import { describe, expect, it } from 'vitest';
import { blackoutStrengthAt, lanternGutter, wardLook } from '../src/visual/objectives';
import { noiseColor } from '../src/visual/effects';
import { blackoutFactor } from '../src/visual/mapBuilder';
import { unseenManifestTarget } from '../src/visual/avatars';
import { displayNoiseKind, proximityStep, wardRegionInfluence } from '../src/world';
import type { PlayerState } from '../shared/protocol';

const entity = (extra: Partial<PlayerState> = {}): PlayerState => ({ id: 'u', name: 'U', role: 'entity', position: { x: 0, y: 0, z: 0 }, rotation: 0, health: 100, alive: true, crouching: false, revealUntil: 0, markedUntil: 0, stunHits: 0, ready: false, lastInputAt: 0, ...extra });

describe('objective visuals', () => {
  it('measures blackout strength with a soft edge and a fade-out tail', () => {
    const zone = [{ id: 'b', position: { x: 0, y: 0, z: 0 }, radius: 10, until: 10_000 }];
    expect(blackoutStrengthAt(zone, 0, 0, 0)).toBe(1);
    expect(blackoutStrengthAt(zone, 11, 0, 0)).toBe(0);
    expect(blackoutStrengthAt(zone, 9.25, 0, 0)).toBeCloseTo(0.5);
    expect(blackoutStrengthAt(zone, 0, 0, 9_700)).toBeCloseTo(0.5);
    expect(blackoutStrengthAt(zone, 0, 0, 10_000)).toBe(0);
    expect(blackoutStrengthAt(undefined, 0, 0, 0)).toBe(0);
    for (let t = 0; t < 20; t += 0.013) {
      const f = blackoutFactor(t, 0.3, 1);
      expect(f).toBeGreaterThanOrEqual(0.03);
      expect(f).toBeLessThan(0.4);
    }
    expect(blackoutFactor(1, 0.3, 0)).toBe(1);
  });

  it('reads unlit, channeling and lit wards differently', () => {
    const dark = wardLook(false, 0, 0.5);
    const half = wardLook(false, 0.5, 0.5);
    const lit = wardLook(true, 0, 0.5);
    expect(dark.beacon).toBe(0);
    expect(half.beacon).toBeGreaterThan(0);
    expect(lit.beacon).toBe(1);
    expect(lit.warmth).toBe(1);
    expect(dark.sigil).toBeLessThan(half.sigil);
    const out = { sigil: 0, flame: 0, flameScale: 0, beacon: 0, warmth: 0 };
    expect(wardLook(true, 0, 0, out)).toBe(out);
  });

  it('weights ward regions smoothly', () => {
    expect(wardRegionInfluence(0, 14)).toBe(1);
    expect(wardRegionInfluence(14, 14)).toBe(0);
    const mid = wardRegionInfluence(9, 14);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });

  it('never gives a decoy away to humans', () => {
    expect(displayNoiseKind('decoy', 'human')).toBe('footsteps');
    expect(displayNoiseKind('decoy', undefined)).toBe('footsteps');
    expect(noiseColor(displayNoiseKind('decoy', 'human'))).toBe(noiseColor('footsteps'));
    expect(displayNoiseKind('decoy', 'entity')).toBe('decoy');
    expect(displayNoiseKind('whisper', 'human')).toBe('whisper');
  });

  it('makes exposed and unveiled entities clearly visible', () => {
    expect(unseenManifestTarget(entity(), 1000)).toBe(0);
    expect(unseenManifestTarget(entity({ exposedUntil: 2000 }), 1000)).toBeGreaterThan(0.8);
    expect(unseenManifestTarget(entity({ unveiledUntil: 2000 }), 1000)).toBe(1);
    expect(unseenManifestTarget(entity({ exposedUntil: 500 }), 1000)).toBe(0);
  });

  it('steps the proximity warning and gutters dropped lanterns', () => {
    expect(proximityStep(13, false)).toBe(0);
    expect(proximityStep(11, false)).toBe(1);
    expect(proximityStep(7, false)).toBe(2);
    expect(proximityStep(3, false)).toBe(3);
    expect(proximityStep(3, true)).toBe(0);
    expect(lanternGutter(10_000, 0)).toBe(1);
    expect(lanternGutter(10_000, 5_000)).toBeCloseTo(0.5);
    expect(lanternGutter(10_000, 10_000)).toBe(0);
  });
});
