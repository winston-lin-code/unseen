import { describe, expect, it } from 'vitest';
import { MAP_IDS, getMap } from '../shared/maps/registry';
import { boxFaceUvScale, ceilingAt, ceilingPlanes, flickerValue, isBroadFillCue, isLampPost, moodForMap, planMapLights, themeForMap } from '../src/visual/mapMood';
import { FrameTimeMonitor, lowerQuality, QUALITY_PROFILES, qualityPixelRatio } from '../src/visual/quality';

describe('map mood', () => {
  it('assigns a distinct theme and a dark-but-readable mood to every registered map', () => {
    const looks = new Set(MAP_IDS.map((id) => { const { theme, background, fogColor } = moodForMap(getMap(id)); return `${theme}:${background}:${fogColor}`; }));
    expect(looks.size).toBe(MAP_IDS.length);
    for (const id of MAP_IDS) {
      const mood = moodForMap(getMap(id));
      expect(mood.hemiIntensity).toBeGreaterThan(0.25);
      expect(mood.fogDensity).toBeGreaterThan(0);
      expect(mood.fogDensity).toBeLessThan(0.05);
      expect(mood.exposure).toBeGreaterThanOrEqual(1);
    }
  });

  it('plans practical lights from map data without broad fill cues', () => {
    for (const id of MAP_IDS) {
      const map = getMap(id);
      const lights = planMapLights(map, themeForMap(map));
      for (const light of lights) {
        expect(Number.isFinite(light.intensity)).toBe(true);
        expect(light.distance).toBeGreaterThan(0);
        const cue = map.atmosphere.cues.find((c) => c.id === light.id);
        if (cue) expect(isBroadFillCue(cue)).toBe(false);
      }
      for (let i = 1; i < lights.length; i++) expect(lights[i - 1].intensity).toBeGreaterThanOrEqual(lights[i].intensity);
    }
  });

  it('detects thin tall verticals as lamp posts only', () => {
    expect(isLampPost({ id: 'pole', kind: 'detail', position: { x: 0, y: 3.1, z: 0 }, size: { x: 0.18, y: 6.2, z: 0.18 }, color: 0 })).toBe(true);
    expect(isLampPost({ id: 'wall', kind: 'wall', position: { x: 0, y: 2, z: 0 }, size: { x: 0.4, y: 4, z: 10 }, color: 0 })).toBe(false);
    expect(isLampPost({ id: 'post', kind: 'detail', position: { x: 0, y: 0.6, z: 0 }, size: { x: 0.2, y: 1.2, z: 0.2 }, color: 0 })).toBe(false);
  });

  it('puts a ceiling above every indoor floor and above the facility', () => {
    for (const id of MAP_IDS) {
      const map = getMap(id);
      if (!moodForMap(map).indoor) continue;
      const planes = ceilingPlanes(map);
      expect(planes.length).toBeGreaterThan(0);
      for (const plane of planes) expect(plane.height).toBeGreaterThan(1.5);
      const outdoors = (x: number, z: number) => map.floors.some((f) => f.openSky && Math.abs(x - f.x) <= f.width / 2 && Math.abs(z - f.z) <= f.depth / 2);
      for (const plane of planes) expect(outdoors(plane.x, plane.z)).toBe(false);
      const spawn = map.spawns.find((s) => !outdoors(s.position.x, s.position.z))!.position;
      const lid = ceilingAt(planes, spawn.x, spawn.z);
      expect(lid).toBeDefined();
      expect(lid!).toBeGreaterThan(2);
    }
  });

  it('keeps world-space UV density constant per box face', () => {
    const faces = boxFaceUvScale({ x: 10, y: 4, z: 0.5 }, 2);
    expect(faces).toHaveLength(6);
    expect(faces[4]).toEqual([5, 2]);
    expect(faces[0]).toEqual([0.25, 2]);
    expect(faces[2]).toEqual([5, 0.25]);
  });

  it('flickers within a bounded range and stays near full for steady lights', () => {
    for (let t = 0; t < 60; t += 0.037) {
      const steady = flickerValue(t, 0.4, false);
      const faulty = flickerValue(t, 0.2, true);
      expect(steady).toBeGreaterThan(0.85);
      expect(steady).toBeLessThanOrEqual(1.01);
      expect(faulty).toBeGreaterThanOrEqual(0.05);
      expect(faulty).toBeLessThanOrEqual(1.01);
    }
  });
});

describe('render quality', () => {
  it('orders profiles from cheap to expensive', () => {
    expect(QUALITY_PROFILES.low.postProcessing).toBe(false);
    expect(QUALITY_PROFILES.low.shadowMapSize).toBe(0);
    expect(QUALITY_PROFILES.medium.shadowMapSize).toBeLessThan(QUALITY_PROFILES.high.shadowMapSize);
    expect(lowerQuality('high')).toBe('medium');
    expect(lowerQuality('medium')).toBe('low');
    expect(lowerQuality('low')).toBe('low');
  });

  it('caps pixel ratio per level', () => {
    expect(qualityPixelRatio('low', 1.5)).toBe(1);
    expect(qualityPixelRatio('medium', 1.5)).toBe(1.25);
    expect(qualityPixelRatio('high', 1.5)).toBe(1.5);
    expect(qualityPixelRatio('high', Number.NaN)).toBe(1);
  });

  it('degrades only after sustained slow windows and ignores stalls', () => {
    const monitor = new FrameTimeMonitor(1000, 21, 15.5, 2, 4);
    let t = 0;
    const run = (ms: number, frameMs: number) => {
      const verdicts: Array<string | null> = [];
      for (let elapsed = 0; elapsed < ms; elapsed += frameMs) { t += frameMs; verdicts.push(monitor.sample(t)); }
      return verdicts.filter(Boolean);
    };
    expect(run(3000, 16.6)).toEqual([]);
    expect(run(1100, 33)).toEqual([]);
    expect(run(1100, 33)).toEqual(['degrade']);
    t += 5000; // a long stall (tab switch) must not count as a slow frame
    expect(run(900, 16)).toEqual([]);
    expect(run(4500, 10)).toContain('improve');
  });
});
