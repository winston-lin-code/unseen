import { describe, expect, it } from 'vitest';
import { getMap, MAP_IDS } from '../shared/maps/registry';
import { passages, routes } from '../shared/maps/passages';
import { canStandAt, groundAt } from '../shared/maps/mapRules';
import { placeSounds } from '../src/soundscape/placeSounds';
import { calculateSpatialAudioMix, footstepMix } from '../src/audio';

describe.each(MAP_IDS)('%s passage landmarks', id => {
  const map = getMap(id);
  const frames = passages(map);
  it('keeps each dressed frame aligned with an open wall gap', () => {
    expect(frames.map(f => f.frame)).toEqual(routes[id]!.frames);
    for (const f of frames) {
      const ground = groundAt(map, f.x, f.z);
      expect(f.width).toBeGreaterThan(1.5);
      expect(f.y - ground).toBeGreaterThan(2.4);
      expect(canStandAt(map, f.x, f.z, ground), f.frame).toBe(true);
    }
  });
  it('allows crossing the new shortcut in either direction without jumping', () => {
    const f = frames[0];
    for (const dir of [-1, 1]) {
      let ground = groundAt(map, f.x, f.z);
      for (let n = -13; n <= 13; n++) {
        const d = dir * n * .1;
        const x = f.x + (f.alongX ? 0 : d), z = f.z + (f.alongX ? d : 0);
        expect(canStandAt(map, x, z, ground), f.frame + ' at ' + d).toBe(true);
        ground = groundAt(map, x, z);
      }
    }
  });
  it('locates both mechanical cues at fixed overhead positions', () => {
    for (const name of ['vent', 'pipe-knock']) {
      const source = placeSounds(id).emitters.find(e => e.id === name)!;
      expect(source.spots.length).toBeGreaterThan(0);
      for (const p of source.spots) expect(frames.some(f => f.x === p.x && f.z === p.z && p.y > f.y)).toBe(true);
    }
  });
});

it('turning changes step direction and rear detail without changing range', () => {
  const source = { x: 2, y: 0, z: -5 };
  const pose = { position: { x: 0, y: 0, z: 0 }, yaw: 0 };
  const normal = calculateSpatialAudioMix(source, pose);
  const front = footstepMix(source, pose);
  const rear = footstepMix(source, { ...pose, yaw: Math.PI });
  expect(front.pan).toBeGreaterThan(normal.pan);
  expect(rear.pan).toBeCloseTo(-front.pan);
  expect(rear.lowpass!).toBeLessThan(front.lowpass!);
  expect(rear.attenuation).toBe(normal.attenuation);
  expect(footstepMix({ ...source, z: -50 }, pose).attenuation).toBe(0);
});
