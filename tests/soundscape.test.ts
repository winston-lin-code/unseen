import { describe, expect, it } from 'vitest';
import { TUNES } from '../src/soundscape/tunes';
import { getMap, MAP_IDS } from '../shared/maps/registry';
import type { MapId } from '../shared/protocol';
import { footingAt, gripAt, wallsBetween } from '../src/soundscape/mapAcoustics';
import { DERIVED, distinct, mainHit, ring } from '../src/soundscape/derive';
import { KEEP_OFF, nextPlaceSound, placeSounds } from '../src/soundscape/placeSounds';
import { CLAWS, PADS, SHOES } from '../src/soundscape/surfaces';
import { lidAt, spaceOf } from '../shared/maps/space';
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

  it('hits within 10 ms and fades before the mask disappears', () => {
    for (let v = 0; v < sampleVariants('lunge'); v++) {
      const clip = renderSample('lunge', v, RATE);
      expect(peakOf(clip.subarray(0, RATE * 0.01))).toBeGreaterThan(0.65);
      expect(peakOf(clip.subarray(-RATE * 0.04))).toBeLessThan(0.05);
      expect(clip.length / RATE).toBeLessThan(0.7);
    }
  });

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
      expect(SHOES[footingAt(id, floor.x, floor.z)].clip).toMatch(/^step/);
    }
    const lane = getMap('hollow-lane').floors;
    const at = (floorId: string) => { const f = lane.find((x) => x.id === floorId)!; return footingAt('hollow-lane', f.x, f.z); };
    expect(at('lane-asphalt')).toBe('asphalt');
    expect(at('shed-floor')).toBe('wood');
    // Drawn as asphalt and plaster, but the names know better.
    expect(at('backyard-gravel')).toBe('gravel');
    expect(at('playground-woodchips')).toBe('chips');
    expect(footingAt('hollow-lane', -13, 13)).toBe('grass');
    expect(footingAt('hollow-lane', -21, -7)).toBe('wood'); // the stoop, not the lawn under it
    expect(footingAt('grand-aspen', 21, 1.9)).not.toBe('grass');
    expect(footingAt('research-facility', 0, 0)).toBe('tile');
  });

  it('feels what a climber holds: the wall beside it, the ceiling above it, the roof under it', () => {
    expect(gripAt('hollow-lane', { x: -26, y: 1.5, z: -10 })).toEqual({ footing: 'stone', ceiling: false });
    expect(gripAt('hollow-lane', { x: -29.2, y: 1, z: -18 }).ceiling).toBe(false);
    expect(gripAt('hollow-lane', { x: 0.5, y: 2, z: 13 }).footing).toBe('stone');
    expect(gripAt('hollow-lane', { x: 24.5, y: 1.2, z: -21 }).footing).toBe('wood');
    const hall = getMap('ashgrove-manor'), lid = lidAt(spaceOf(hall), 2, 2)!;
    expect(gripAt('ashgrove-manor', { x: 2, y: lid - 1.1, z: 2 })).toEqual({ footing: 'stone', ceiling: true });
    expect(footingAt('hollow-lane', 6.4, -0.3, 2.9)).toBe('metal'); // on the roof of the school bus
  });

  it('does not put a low wall between two people when one of them hangs above it', () => {
    const map = getMap('hollow-lane'), garden = map.geometry.find((b) => b.id === 'garden-shed')!;
    const a = { x: garden.position.x - 4, y: 1.6, z: garden.position.z }, b = { x: garden.position.x + 2, z: garden.position.z };
    expect(wallsBetween('hollow-lane', a, { ...b, y: 1 })).toBe(1);
    expect(wallsBetween('hollow-lane', a, { ...b, y: 9 })).toBe(0);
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

describe('takes cut from recordings', () => {
  const click = Float32Array.from({ length: 1600 }, (_, i) => Math.exp(-i / 60) * Math.sin(i * 0.9));
  const loudest = (x: Float32Array) => x.reduce((best, v, i) => (Math.abs(v) > Math.abs(x[best]) ? i : best), 0);

  it('rings a step as one strike: loudest at once, always falling away', () => {
    const out = ring(click, RATE, [[300, 0.05, 1], [1200, 0.04, 0.6]], 0.7, 0.16);
    expect(out.length).toBeGreaterThan(click.length);
    expect(loudest(out) / RATE).toBeLessThan(0.03);
    const level = (from: number) => Math.sqrt(out.slice(from * RATE, (from + 0.02) * RATE).reduce((s, v) => s + v * v, 0));
    for (let t = 0.04; t < 0.2; t += 0.02) expect(level(t + 0.02)).toBeLessThan(level(t));
  });

  it('keeps only the strongest scrape of a take', () => {
    const take = new Float32Array(8000);
    take.set(click.map((v) => v * 0.4), 500); take.set(click, 4800);
    const out = mainHit(take, RATE, 0.035, 0.15);
    expect(out.length / RATE).toBeLessThan(0.2);
    expect(Math.abs(loudest(out) / RATE - 0.035)).toBeLessThan(0.012);
    expect(Math.abs(out[0]) + Math.abs(out[out.length - 1])).toBeLessThan(0.001);
  });

  it('drops a take that was imported twice', () => {
    const buffer = (data: Float32Array) => ({ length: data.length, getChannelData: () => data });
    const a = buffer(click), b = buffer(Float32Array.from(click)), c = buffer(click.map((v, i) => v * Math.cos(i)));
    expect(distinct([a, b, c])).toEqual([a, c]);
    for (const made of DERIVED) expect(SAMPLE_NAMES).toContain(made.name);
  });
});

describe('surfaces', () => {
  it('gives every surface its own single voice', () => {
    for (const table of [SHOES, PADS, CLAWS]) {
      expect(new Set(Object.values(table).map((v) => JSON.stringify(v))).size).toBeGreaterThan(10);
      for (const v of Object.values(table)) { expect(v.rate).toBeGreaterThan(0.5); expect(v.rate).toBeLessThan(1.5); expect(v.gain).toBeLessThanOrEqual(1.5); }
    }
  });
});

describe('what a place says by itself', () => {
  it('has fixed spots for everything, on every map', () => {
    for (const id of MAP_IDS as readonly MapId[]) {
      const { emitters } = placeSounds(id), b = getMap(id).bounds;
      expect(emitters.length).toBeGreaterThan(4);
      for (const e of emitters) {
        expect(e.spots.length, `${id} ${e.id}`).toBeGreaterThan(0);
        for (const s of e.spots) { expect([s.x, s.y, s.z].every(Number.isFinite)).toBe(true); if (!e.far) { expect(s.x).toBeGreaterThanOrEqual(b.minX); expect(s.x).toBeLessThanOrEqual(b.maxX); } }
      }
      expect(placeSounds(id)).toBe(placeSounds(id));
    }
  });

  it('hangs the gate in the gap of its fence and the chime on the porch', () => {
    const gate = placeSounds('hollow-lane').emitters.find((e) => e.id === 'gate')!;
    expect(gate.spots[0].x).toBeCloseTo(-12.5); expect(gate.spots[0].z).toBeCloseTo(-19.4);
    expect(gate.spots).toHaveLength(2);
  });

  it('never repeats itself, never starts in the ear, and prefers what is near', () => {
    const sounds = placeSounds('hollow-lane'), me = { x: -23.5, y: 1.6, z: 12.5 };
    const hear = (p: { x: number; z: number }) => Math.max(0, 1 - Math.hypot(p.x - me.x, p.z - me.z) / 38);
    const counts = new Map<string, number>();
    let last: string | undefined;
    for (let i = 0; i < 400; i++) {
      const pick = nextPlaceSound(sounds, last ? [last] : [], me, hear, () => (i * 0.618034) % 1)!;
      expect(pick.emitter.id).not.toBe(last);
      if (!pick.emitter.far) expect(Math.hypot(pick.spot.x - me.x, pick.spot.y - me.y, pick.spot.z - me.z)).toBeGreaterThanOrEqual(KEEP_OFF);
      last = pick.emitter.id; counts.set(last, (counts.get(last) ?? 0) + 1);
    }
    expect(counts.has('swing')).toBe(false); // standing under it
    for (let i = 0; i < 50; i++) expect(nextPlaceSound(sounds, [], me, hear, () => i / 50, true)!.emitter.wind).toBe(true);
  });
});
