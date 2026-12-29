import { describe, expect, it } from 'vitest';
import { activeMoment, canvasToWorld, decodeSamples, deathsOf, defaultSpeed, fitView, focusView, formatReelTime, humanColour, lerpView, mapExtent, momentLine, nextNearMiss, prepareTracks, reelHeadline, sampleAt, sampleIndexAt, trailBetween, worldToCanvas, ENTITY_COLOUR } from '../src/reel/reelMath';
import { getMap } from '../shared/maps/registry';
import type { ReelMoment } from '../shared/wave3';

// [t, x, z, flags] — flags bit0 alive, bit1 clinging, bit2 lantern
const raw = [0, 0, 0, 1, 1, 10, 0, 1 | 4, 2, 10, 10, 3, 4, 0, 10, 0];

describe('reel track decoding and interpolation', () => {
  it('decodes flags and drops a malformed tail', () => {
    const s = decodeSamples([...raw, 9, 9]);
    expect(s).toHaveLength(4);
    expect(s[1]).toEqual({ t: 1, x: 10, z: 0, alive: true, clinging: false, lantern: true });
    expect(s[2]).toMatchObject({ alive: true, clinging: true, lantern: false });
    expect(s[3].alive).toBe(false);
    expect(decodeSamples(undefined)).toEqual([]);
  });

  it('sorts out-of-order samples', () => {
    expect(decodeSamples([2, 1, 1, 1, 0, 0, 0, 1]).map((s) => s.t)).toEqual([0, 2]);
  });

  it('interpolates position linearly and takes flags from the earlier sample', () => {
    const s = decodeSamples(raw);
    expect(sampleAt(s, 0.5)).toMatchObject({ x: 5, z: 0, lantern: false, t: 0.5 });
    expect(sampleAt(s, 1.5)).toMatchObject({ x: 10, z: 5, lantern: true });
    // 2 s gap = one skipped sample: held at (10,10) until the last second, then moves.
    expect(sampleAt(s, 3)).toMatchObject({ x: 10, z: 10, clinging: true });
    expect(sampleAt(s, 3.5)).toMatchObject({ x: 5, z: 10 });
    expect(sampleAt(s, 1)).toMatchObject({ x: 10, z: 0 });
  });

  it('is absent before the first sample and holds after the last', () => {
    const s = decodeSamples([5, 1, 2, 1, 6, 3, 4, 1]);
    expect(sampleAt(s, 4.9)).toBeUndefined();
    expect(sampleAt(s, 99)).toMatchObject({ x: 3, z: 4 });
    expect(sampleAt([], 1)).toBeUndefined();
    expect(sampleIndexAt(s, 5.5)).toBe(0);
    expect(sampleIndexAt(s, 1)).toBe(-1);
  });

  it('builds trails between two times with an interpolated head and tail', () => {
    const s = decodeSamples(raw);
    const trail = trailBetween(s, 0.5, 2.5);
    expect(trail.map((p) => [p.x, p.z])).toEqual([[5, 0], [10, 0], [10, 10], [10, 10]]);
    expect(trailBetween(s, 3, 2)).toEqual([]);
    expect(trailBetween(s, -10, 0.5).map((p) => p.x)).toEqual([0, 5]);
  });

  it('finds deaths where alive flips off', () => {
    expect(deathsOf(decodeSamples(raw))).toEqual([{ t: 4, x: 0, z: 10 }]);
  });

  it('colours humans distinctly and the Unseen red', () => {
    const tracks = prepareTracks([{ id: 'a', name: 'A', role: 'human', samples: raw }, { id: 'u', name: 'U', role: 'entity', samples: raw }, { id: 'b', name: 'B', role: 'human', samples: [] }]);
    expect(tracks[1].colour).toBe(ENTITY_COLOUR);
    expect(tracks[0].colour).toBe(humanColour(0));
    expect(tracks[2].colour).toBe(humanColour(1));
    expect(tracks[0].colour).not.toBe(tracks[2].colour);
    expect(humanColour(-1)).toBe(humanColour(7));
  });
});

describe('reel world → canvas mapping', () => {
  const bounds = { minX: -30, maxX: 30, minZ: -20, maxZ: 20 };

  it('fits the map inside the canvas, centred, preserving aspect', () => {
    const v = fitView(bounds, 640, 400, 20);
    expect(v.scale).toBeCloseTo(Math.min(600 / 60, 360 / 40));
    const c = worldToCanvas(v, 0, 0);
    expect(c.x).toBeCloseTo(320); expect(c.y).toBeCloseTo(200);
    for (const [x, z] of [[-30, -20], [30, 20], [-30, 20], [30, -20]]) {
      const p = worldToCanvas(v, x, z);
      expect(p.x).toBeGreaterThanOrEqual(20 - 1e-9); expect(p.x).toBeLessThanOrEqual(620 + 1e-9);
      expect(p.y).toBeGreaterThanOrEqual(20 - 1e-9); expect(p.y).toBeLessThanOrEqual(380 + 1e-9);
    }
    const tall = fitView(bounds, 360, 640, 10);
    expect(worldToCanvas(tall, 30, 0).x - worldToCanvas(tall, -30, 0).x).toBeCloseTo(340);
  });

  it('round-trips canvas ↔ world', () => {
    const v = fitView(bounds, 500, 300, 12);
    const p = worldToCanvas(v, 7.5, -3.25);
    const w = canvasToWorld(v, p.x, p.y);
    expect(w.x).toBeCloseTo(7.5); expect(w.z).toBeCloseTo(-3.25);
  });

  it('zooms on a focus point, which lands in the canvas centre', () => {
    const base = fitView(bounds, 640, 400);
    const z = focusView(base, 640, 400, { x: 12, z: -6 }, 3);
    expect(z.scale).toBeCloseTo(base.scale * 3);
    const c = worldToCanvas(z, 12, -6);
    expect(c.x).toBeCloseTo(320); expect(c.y).toBeCloseTo(200);
    expect(focusView(base, 640, 400, { x: 0, z: 0 }, 0.2).scale).toBeCloseTo(base.scale);
    const half = lerpView(base, z, 0.5);
    expect(half.scale).toBeCloseTo(base.scale * 2);
    expect(lerpView(base, z, 2)).toEqual(z);
  });

  it('measures a real map from bounds, floors and collisions', () => {
    const map = getMap('research-facility');
    const e = mapExtent(map);
    expect(e.maxX).toBeGreaterThan(e.minX);
    for (const f of map.floors) { expect(f.x - f.width / 2).toBeGreaterThanOrEqual(e.minX - 1e-9); expect(f.z + f.depth / 2).toBeLessThanOrEqual(e.maxZ + 1e-9); }
    expect(mapExtent({})).toEqual({ minX: -30, maxX: 30, minZ: -22, maxZ: 22 });
  });
});

describe('reel timeline text and autoplay', () => {
  const m = (t: number, kind: ReelMoment['kind'], text = 'x'): ReelMoment => ({ t, kind, text, position: { x: 0, z: 0 } });
  const moments = [m(10, 'down'), m(42, 'nearMiss', 'Mara walked past the Unseen at 2 m'), m(80, 'nearMiss')];

  it('formats times and highlight lines', () => {
    expect(formatReelTime(252.9)).toBe('4:12');
    expect(formatReelTime(5)).toBe('0:05');
    expect(formatReelTime(-3)).toBe('0:00');
    expect(formatReelTime(NaN)).toBe('0:00');
    expect(momentLine(moments[1])).toBe('0:42 — Mara walked past the Unseen at 2 m');
  });

  it('finds the next near-miss crossed in a frame', () => {
    expect(nextNearMiss(moments, 0, 41.9)).toBeUndefined();
    expect(nextNearMiss(moments, 30, 100)?.t).toBe(42);
    expect(nextNearMiss(moments, 42, 100)?.t).toBe(80);
    expect(nextNearMiss(moments, 0, 20)).toBeUndefined();
  });

  it('picks the latest moment inside the caption window', () => {
    expect(activeMoment(moments, 43, 3)?.t).toBe(42);
    expect(activeMoment(moments, 50, 3)).toBeUndefined();
    expect(activeMoment(moments, 9, 3)).toBeUndefined();
  });

  it('chooses speeds and headlines', () => {
    expect(defaultSpeed(30)).toBe(1);
    expect(defaultSpeed(120)).toBe(4);
    expect(defaultSpeed(480)).toBe(16);
    expect(reelHeadline('humans')).toBe('THE HUMANS WIN');
    expect(reelHeadline('humans', 'purge')).toBe('THE SOLDIERS WIN');
    expect(reelHeadline('entity')).toBe('THE UNSEEN WINS');
    expect(reelHeadline('none')).toBe('ROUND OVER');
  });
});

describe('sparse reel samples (server skips unchanged ones)', () => {
  it('holds a standing player instead of gliding across the gap', async () => {
    const { decodeSamples, sampleAt } = await import('../src/reel/reelMath');
    const s = decodeSamples([0, 0, 0, 1, 30, 10, 0, 1]);
    expect(sampleAt(s, 15)!.x).toBe(0);
    expect(sampleAt(s, 29)!.x).toBe(0);
    expect(sampleAt(s, 29.5)!.x).toBeCloseTo(5, 5);
    expect(sampleAt(s, 30)!.x).toBe(10);
  });
});
