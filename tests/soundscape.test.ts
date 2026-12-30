import { describe, expect, it } from 'vitest';
import { TUNES } from '../src/soundscape/tunes';
import { getMap, MAP_IDS } from '../shared/maps/registry';
import type { MapId } from '../shared/protocol';
import { surfaceAt, wallsBetween } from '../src/soundscape/mapAcoustics';
import { ROOM_ACOUSTICS, renderBed, renderFireLoop, renderImpulse, renderSample, SAMPLE_NAMES, sampleVariants } from '../src/soundscape/samples';

const RATE = 16000;
const peakOf = (data: Float32Array) => data.reduce((top, v) => Math.max(top, Math.abs(v)), 0);

describe('sound library', () => {
  it('renders every clip finite, near full scale and silent at both ends', () => {
    for (const name of SAMPLE_NAMES) for (let v = 0; v < sampleVariants(name); v++) {
      const clip = renderSample(name, v, RATE);
      expect(clip.every(Number.isFinite), `${name}#${v}`).toBe(true);
      expect(peakOf(clip), `${name}#${v}`).toBeGreaterThan(0.6);
      expect(peakOf(clip), `${name}#${v}`).toBeLessThanOrEqual(1.0001);
      expect(Math.abs(clip[0]), `${name}#${v}`).toBeLessThan(0.02);
      expect(Math.abs(clip[clip.length - 1]), `${name}#${v}`).toBeLessThan(0.02);
    }
  }, 30000);

  it('is deterministic per take and different between takes', () => {
    expect(renderSample('stepWood', 1, RATE)).toEqual(renderSample('stepWood', 1, RATE));
    expect(renderSample('stepWood', 1, RATE)).not.toEqual(renderSample('stepWood', 2, RATE));
  });

  it('loops beds and fire without a seam, at a matched level', () => {
    for (const id of MAP_IDS as readonly MapId[]) {
      const [left, right] = renderBed(id, RATE);
      expect(left).not.toEqual(right);
      const rms = Math.sqrt(left.reduce((sum, v) => sum + v * v, 0) / left.length);
      expect(rms).toBeGreaterThan(0.07);
      expect(rms).toBeLessThan(0.13);
      const steps = left.slice(1).map((v, i) => Math.abs(v - left[i]));
      expect(Math.abs(left[0] - left[left.length - 1])).toBeLessThanOrEqual(peakOf(steps));
      for (const side of renderImpulse(id, RATE)) expect(side.every(Number.isFinite)).toBe(true);
    }
    expect(renderFireLoop(RATE).every(Number.isFinite)).toBe(true);
  }, 30000);
});

describe('map acoustics', () => {
  it('gives every map its own sound character', () => {
    for (const id of MAP_IDS) expect(Object.keys(ROOM_ACOUSTICS)).toContain(id);
    expect(new Set(Object.values(ROOM_ACOUSTICS).map((room) => JSON.stringify(room))).size).toBe(Object.keys(ROOM_ACOUSTICS).length);
    // Notes are repitched clips: anything past the playback range would play the wrong note.
    for (const id of MAP_IDS as readonly MapId[]) for (const [note, beats, low] of TUNES[id].notes) {
      for (const n of low === undefined ? [note] : [note, low]) { expect(n).toBeGreaterThanOrEqual(-15); expect(n).toBeLessThanOrEqual(19); }
      expect(beats).toBeGreaterThan(0);
    }
  });

  it('reads the floor that is drawn on top of the others', () => {
    for (const id of MAP_IDS as readonly MapId[]) for (const floor of getMap(id).floors.slice(-1)) {
      expect(surfaceAt(id, floor.x, floor.z)).toMatch(/^step/);
    }
    const lane = getMap('hollow-lane').floors;
    const at = (floorId: string) => { const f = lane.find((x) => x.id === floorId)!; return surfaceAt('hollow-lane', f.x, f.z); };
    expect(at('lane-asphalt')).toBe('stepConcrete');
    expect(at('shed-floor')).toBe('stepWood');
    expect(surfaceAt('research-facility', 0, 0)).toBe('stepStone');
  });

  it('counts walls in between, not low cover, and never more than the cap', () => {
    for (const id of MAP_IDS as readonly MapId[]) {
      const map = getMap(id), b = map.bounds;
      const a = { x: b.minX + 1, z: b.minZ + 1 }, c = { x: b.maxX - 1, z: b.maxZ - 1 };
      expect(wallsBetween(id, a, c)).toBeGreaterThan(0);
      expect(wallsBetween(id, a, c)).toBeLessThanOrEqual(3);
      const spawn = map.spawns[0].position;
      expect(wallsBetween(id, spawn, { x: spawn.x + 0.1, z: spawn.z })).toBe(0);
    }
  });
});
