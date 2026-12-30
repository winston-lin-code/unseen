import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { facilityMap } from '../shared/maps/facility';
import { hollowLaneMap } from '../shared/maps/hollow-lane';
import { ashgroveManorMap } from '../shared/maps/ashgrove-manor';
import { starfallGalleriaMap } from '../shared/maps/starfall-galleria';
import { grandAspenMap } from '../shared/maps/grand-aspen';
import { merriweatherPierMap } from '../shared/maps/merriweather-pier';
import { sterlingHouseMap } from '../shared/maps/sterling-house';
import { orpheumTheatreMap } from '../shared/maps/orpheum-theatre';
import { halcyonFerryMap } from '../shared/maps/halcyon-ferry';
import { scaleMap } from '../shared/maps/scale';
import type { MapBox } from '../shared/maps/types';
import { facilityDressingBoxes } from '../src/visual/facilityDressing';
import { ceilingAt, ceilingHeight, ceilingPlanes, doorHeaders, isBroadFillCue, planMapLights, themeForMap } from '../src/visual/mapMood';
import { installToneMapping, toneMapGrey } from '../src/visual/toneMap';
import { springStep } from '../src/visual/wave3Math';

const S = 1.6;
const maps = [starfallGalleriaMap, grandAspenMap, merriweatherPierMap, facilityMap, hollowLaneMap, ashgroveManorMap, sterlingHouseMap, orpheumTheatreMap, halcyonFerryMap];
const top = (b: MapBox) => b.position.y + b.size.y / 2;

describe('tone mapping', () => {
  it('replaces the stub in three (an upgrade that renames it must fail here, not turn the game linear)', () => {
    installToneMapping();
    expect(THREE.ShaderChunk.tonemapping_pars_fragment).not.toContain('CustomToneMapping( vec3 color ) { return color; }');
    expect(THREE.ShaderChunk.tonemapping_pars_fragment).toContain('StartCompression');
  });

  it('rises steadily, keeps dark greys alive and never reaches past white', () => {
    let last = -1;
    for (let v = 0; v < 12; v += 0.01) {
      const out = toneMapGrey(v);
      expect(out).toBeGreaterThan(last);
      expect(out).toBeLessThan(1);
      last = out;
    }
    expect(toneMapGrey(0.02)).toBeGreaterThan(0.012);
  });
});

describe('taller rooms', () => {
  it('gives every indoor space at least 4.4 m (sheds 3.4 m) and keeps all of it under the lid', () => {
    expect(ceilingHeight(facilityMap)).toBeCloseTo(5.4);
    for (const map of [starfallGalleriaMap, grandAspenMap, facilityMap, ashgroveManorMap, sterlingHouseMap, orpheumTheatreMap]) {
      const planes = ceilingPlanes(map);
      for (const box of map.geometry) {
        const lid = ceilingAt(planes, box.position.x, box.position.z);
        if (lid !== undefined) expect(top(box), `${map.id} ${box.id}`).toBeLessThanOrEqual(lid + 0.01);
      }
    }
    for (const map of maps) for (const plane of ceilingPlanes(map)) expect(plane.height).toBeGreaterThanOrEqual(3.4);
  });

  it('hangs the facility dressing from the ceiling it is given', () => {
    const map = scaleMap(facilityMap, S);
    const ceiling = ceilingHeight(map);
    const boxes = facilityDressingBoxes(map, ceiling);
    for (const box of boxes) expect(top(box)).toBeLessThanOrEqual(ceiling + 0.02);
    expect(boxes.filter(b => top(b) > ceiling - 0.2).length).toBeGreaterThan(8);
  });

  it('keeps the ballroom chandelier when the layout is spread', () => {
    const map = scaleMap(ashgroveManorMap, S);
    const cue = map.atmosphere.cues.find(c => c.id === 'last-chandelier')!;
    expect(isBroadFillCue(cue, S)).toBe(false);
    expect(planMapLights(map, themeForMap(map)).some(l => l.id === cue.id)).toBe(true);
  });
});

describe('door headers', () => {
  it('close doorways up to the wall top, above every head, without touching shots', () => {
    for (const map of maps) {
      const scaled = scaleMap(map, S);
      const headers = doorHeaders(scaled);
      expect(headers.length, map.id).toBeGreaterThan(0);
      for (const h of headers) {
        expect(h.collisionId).toBeUndefined();
        expect(h.position.y - h.size.y / 2).toBeGreaterThan(2.2);
        // Only ever fills a gap: never overlaps a wall that is already there.
        for (const w of scaled.geometry) {
          if (w.kind !== 'wall') continue;
          const ox = (h.size.x + w.size.x) / 2 - Math.abs(h.position.x - w.position.x);
          const oz = (h.size.z + w.size.z) / 2 - Math.abs(h.position.z - w.position.z);
          expect(ox > 0.4 && oz > 0.4, `${h.id} in ${w.id}`).toBe(false);
        }
      }
      for (const h of headers.filter(b => b.id.endsWith(':header'))) {
        const wall = scaled.geometry.find(w => h.id === `${w.id}:header`)!;
        expect(top(h)).toBeCloseTo(top(wall));
      }
    }
  });
});

describe('recoil spring', () => {
  it('peaks and settles the same at 144, 30 and 10 fps', () => {
    for (const fps of [144, 30, 10]) {
      let x = 0, v = Math.E * 18, peak = 0;
      for (let t = 0; t < 1; t += 1 / fps) { [x, v] = springStep(x, v, 18, 1 / fps); peak = Math.max(peak, x); expect(x).toBeGreaterThanOrEqual(0); }
      expect(peak).toBeLessThanOrEqual(1.001);
      expect(x).toBeLessThan(0.001);
    }
  });
});
