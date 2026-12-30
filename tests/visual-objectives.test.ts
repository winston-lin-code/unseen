import { type Material, type Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { blackoutStrengthAt, lanternGutter, wardLook } from '../src/visual/objectives';
import { noiseColor } from '../src/visual/effects';
import { blackoutFactor } from '../src/visual/mapBuilder';
import { UnseenAvatar, unseenManifestTarget } from '../src/visual/avatars';
import { unseenWarp } from '../src/visual/unseenAvatar';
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

  it('shows the whole Unseen only when its veil is down or it reveals itself', () => {
    expect(unseenManifestTarget(entity(), 1000)).toBe(0);
    // An ordinary torch beam only draws a glint; it opens nothing.
    expect(unseenManifestTarget(entity({ exposedUntil: 2000 }), 1000)).toBe(0);
    expect(unseenManifestTarget(entity({ unveiledUntil: 2000 }), 1000)).toBe(1);
    expect(unseenManifestTarget(entity({ revealUntil: 2000, markedUntil: 2000 }), 1000)).toBe(1);
    // A mark leaves clear but broken-up patches.
    expect(unseenManifestTarget(entity({ markedUntil: 2000 }), 1000)).toBeGreaterThan(0.3);
    expect(unseenManifestTarget(entity({ markedUntil: 2000 }), 1000)).toBeLessThan(0.6);
    expect(unseenManifestTarget(entity({ markedUntil: 500, unveiledUntil: 500 }), 1000)).toBe(0);
  });

  it('keeps the still Unseen invisible beyond arm\'s reach', () => {
    expect(unseenWarp(0, 2.5, 0)).toBe(0);
    expect(unseenWarp(0, 10, 0)).toBe(0);
    expect(unseenWarp(0, 1, 0)).toBeGreaterThan(0);
    // Movement gives it away, more so when fast and close.
    expect(unseenWarp(4, 5, 0)).toBeGreaterThan(unseenWarp(1.5, 5, 0));
    expect(unseenWarp(4, 2, 0)).toBeGreaterThan(unseenWarp(4, 8, 0));
    expect(unseenWarp(0, 1, 1)).toBeLessThan(0.0015);
  });

  it('draws nothing at all for a still, hidden Unseen, and a solid one when unveiled', () => {
    const ctx = { textures: {} as never, cameraPosition: new Vector3(0, 1.6, 6), serverNow: 1000 };
    const drawn = (state: PlayerState, refraction = true) => {
      const avatar = new UnseenAvatar(state, { ...ctx, refraction });
      for (let i = 0; i < 90; i++) avatar.update(state, 1000, i / 60, 1 / 60, true);
      const meshes: Mesh[] = [];
      avatar.group.traverseVisible((o) => {
        expect((o as { isSprite?: boolean }).isSprite).toBeFalsy();
        if ((o as Mesh).isMesh) meshes.push(o as Mesh);
      });
      avatar.dispose();
      return meshes;
    };
    for (const refraction of [true, false]) {
      expect(drawn(entity(), refraction)).toHaveLength(0);
      const torchlit = drawn(entity({ exposedUntil: 2000 }), refraction);
      expect(torchlit).toHaveLength(1);
      expect(torchlit[0].castShadow).toBe(false);
      // Must not hide mist, beams or sprites behind it.
      expect((torchlit[0].material as Material).depthWrite).toBe(false);
    }
    const shown = drawn(entity({ unveiledUntil: 2000 }));
    expect(shown).toHaveLength(1);
    expect(shown[0].castShadow).toBe(true);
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
