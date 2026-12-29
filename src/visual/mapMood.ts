/**
 * Per-map lighting mood and data-driven light planning. Pure module (no DOM / WebGL),
 * so the decisions here are unit-testable. Everything is derived from GrayboxMap data;
 * the only per-map knowledge is the mood profile keyed by the stable map id.
 */
import type { AtmosphereCue, GrayboxMap, MapBox, MapPoint } from '../../shared/maps/types';

export type MapTheme = 'facility' | 'suburb' | 'manor';

export interface MapMood {
  theme: MapTheme;
  /** Indoor maps get a render-only ceiling and no sky. */
  indoor: boolean;
  background: number;
  fogColor: number;
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  moonColor: number;
  moonIntensity: number;
  moonDirection: MapPoint;
  exposure: number;
  /** Converts the legacy 0..1 cue intensity into a physically based point light intensity. */
  practicalScale: number;
  /** Default practical-light colour when a fixture is derived from geometry (street lamps). */
  practicalColor: number;
  flashlightColor: number;
  dustColor: number;
  vignette: number;
  grain: number;
  aberration: number;
}

const MOODS: Record<MapTheme, MapMood> = {
  facility: {
    theme: 'facility', indoor: true,
    background: 0x0b0f11, fogColor: 0x121a1d, fogDensity: 0.011,
    hemiSky: 0x9fb6bf, hemiGround: 0x3a342c, hemiIntensity: 0.95,
    moonColor: 0xa9c0ca, moonIntensity: 0.32, moonDirection: { x: -0.4, y: 1, z: 0.5 },
    exposure: 1.45, practicalScale: 16, practicalColor: 0xbfe3e0,
    flashlightColor: 0xdfe8ff, dustColor: 0xdfe6e2,
    vignette: 0.3, grain: 0.04, aberration: 0.004,
  },
  suburb: {
    theme: 'suburb', indoor: false,
    background: 0x0e1626, fogColor: 0x16213a, fogDensity: 0.009,
    hemiSky: 0x6f86b4, hemiGround: 0x2a3024, hemiIntensity: 0.9,
    moonColor: 0xb0c2ee, moonIntensity: 0.55, moonDirection: { x: 0.45, y: 1, z: -0.35 },
    exposure: 1.4, practicalScale: 18, practicalColor: 0xffa24c,
    flashlightColor: 0xe8eeff, dustColor: 0xc9d3e6,
    vignette: 0.28, grain: 0.035, aberration: 0.003,
  },
  manor: {
    theme: 'manor', indoor: true,
    background: 0x110d0b, fogColor: 0x1d1714, fogDensity: 0.01,
    hemiSky: 0xa8957c, hemiGround: 0x3a2d22, hemiIntensity: 1.0,
    moonColor: 0x9aaccc, moonIntensity: 0.38, moonDirection: { x: 0.3, y: 1, z: 0.6 },
    exposure: 1.5, practicalScale: 22, practicalColor: 0xffc07a,
    flashlightColor: 0xfff1dc, dustColor: 0xe6d8c2,
    vignette: 0.3, grain: 0.04, aberration: 0.004,
  },
};

export function themeForMap(map: Pick<GrayboxMap, 'id' | 'floors' | 'geometry'>): MapTheme {
  if (map.id === 'research-facility') return 'facility';
  if (map.id === 'hollow-lane') return 'suburb';
  if (map.id === 'ashgrove-manor') return 'manor';
  // Unknown future maps: outdoor if a large share of floor area is asphalt/vegetation.
  const outdoor = map.floors.some((floor) => floor.material === 'asphalt' || floor.material === 'vegetation');
  return outdoor ? 'suburb' : 'facility';
}

export function moodForMap(map: GrayboxMap): MapMood {
  return MOODS[themeForMap(map)];
}

export type LightStyle = 'ceiling' | 'chandelier' | 'sconce' | 'street' | 'porch' | 'emergency';

export interface PlannedLight {
  id: string;
  position: MapPoint;
  color: number;
  /** Physically based intensity for a decay-2 point light. */
  intensity: number;
  distance: number;
  style: LightStyle;
  /** 0 = steady, 1 = faulty (stutters and drops out). */
  faulty: boolean;
  seed: number;
  /** Height of the floor beneath the fixture for fake volumetric cones. */
  coneHeight: number;
}

export function hashString(text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Deterministic [0,1) value for an id. */
export function hash01(text: string) {
  return hashString(text) / 0x100000000;
}

/** Broad "sun/key/fill" cues are folded into the mood's ambient; they are not practicals. */
export function isBroadFillCue(cue: AtmosphereCue) {
  return cue.radius >= 20 || cue.position.y >= 8;
}

/** Thin, tall, render-only verticals are treated as lamp posts (street lights) in outdoor maps. */
export function isLampPost(box: MapBox) {
  const top = box.position.y + box.size.y / 2;
  return box.size.x <= 0.35 && box.size.z <= 0.35 && box.size.y >= 4 && top >= 4.5;
}

function styleForCue(theme: MapTheme, cue: AtmosphereCue): LightStyle {
  if (theme === 'manor') return cue.position.y >= 4 ? 'chandelier' : 'sconce';
  if (theme === 'suburb') return cue.position.y >= 4 ? 'street' : 'porch';
  return 'ceiling';
}

/**
 * Plans practical (visible fixture) lights from map data. Ordered by importance so a caller
 * can give the first N real point lights and render the rest as emissive fixtures only.
 */
export function planMapLights(map: GrayboxMap, theme: MapTheme, mood: MapMood = MOODS[theme]): PlannedLight[] {
  const planned: PlannedLight[] = [];
  for (const cue of map.atmosphere.cues) {
    if (cue.kind !== 'light' || isBroadFillCue(cue)) continue;
    const seed = hash01(cue.id);
    planned.push({
      id: cue.id,
      position: { ...cue.position },
      color: cue.color,
      intensity: Math.min(1.2, Math.max(0.15, cue.intensity)) * mood.practicalScale,
      distance: Math.min(26, Math.max(7, cue.radius * 1.35)),
      style: styleForCue(theme, cue),
      faulty: seed < 0.3,
      seed,
      coneHeight: Math.max(0, cue.position.y),
    });
  }
  if (theme === 'manor') {
    // The manor's few authored cues leave whole rooms black: every room sign gets a candle sconce
    // just below it (emissive + halo; only the brightest lights get real point lights).
    for (const label of map.labels) {
      const position = { x: label.position.x, y: Math.max(1.6, label.position.y - 0.8), z: label.position.z };
      const duplicate = planned.some((light) => Math.hypot(light.position.x - position.x, light.position.z - position.z) < 2.5);
      if (duplicate) continue;
      const seed = hash01(label.id);
      planned.push({ id: `${label.id}-candle`, position, color: mood.practicalColor, intensity: 0.5 * mood.practicalScale, distance: 10, style: 'sconce', faulty: seed < 0.2, seed, coneHeight: 0 });
    }
  }
  if (theme === 'suburb') {
    for (const box of map.geometry) {
      if (!isLampPost(box)) continue;
      const top = box.position.y + box.size.y / 2;
      const position = { x: box.position.x, y: top - 0.15, z: box.position.z };
      const duplicate = planned.some((light) => Math.hypot(light.position.x - position.x, light.position.z - position.z) < 3);
      if (duplicate) continue;
      const seed = hash01(box.id);
      planned.push({
        id: `${box.id}-lamp`,
        position,
        color: mood.practicalColor,
        intensity: 0.85 * mood.practicalScale,
        distance: 16,
        style: 'street',
        faulty: seed < 0.35,
        seed,
        coneHeight: position.y,
      });
    }
  }
  // Brightest first, then deterministic by id.
  return planned.sort((a, b) => b.intensity - a.intensity || a.id.localeCompare(b.id));
}

/** Highest top of wall/building geometry, used to place a render-only ceiling indoors. */
export function ceilingHeight(map: GrayboxMap, fallback = 4) {
  let top = 0;
  for (const box of map.geometry) {
    if (box.kind !== 'wall' && box.kind !== 'building') continue;
    top = Math.max(top, box.position.y + box.size.y / 2);
  }
  return top > 1.5 ? top : fallback;
}

export interface CeilingPlane { x: number; z: number; width: number; depth: number; height: number }

/**
 * One render-only ceiling per floor rectangle, at the tallest wall touching that floor, so a tall
 * foyer and a low parlour each get a sensible lid. Maps without floors get one plane over bounds.
 */
export function ceilingPlanes(map: GrayboxMap, fallback = 4): CeilingPlane[] {
  const global = ceilingHeight(map, fallback);
  const b = map.bounds;
  if (!map.floors.length) {
    return [{ x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2, width: b.maxX - b.minX + 2, depth: b.maxZ - b.minZ + 2, height: global }];
  }
  const walls = map.geometry.filter((box) => box.kind === 'wall' || box.kind === 'building');
  return map.floors.map((floor, index) => {
    const minX = floor.x - floor.width / 2 - 0.6, maxX = floor.x + floor.width / 2 + 0.6;
    const minZ = floor.z - floor.depth / 2 - 0.6, maxZ = floor.z + floor.depth / 2 + 0.6;
    let top = 0;
    for (const wall of walls) {
      const wx = wall.size.x / 2, wz = wall.size.z / 2;
      if (wall.position.x + wx < minX || wall.position.x - wx > maxX || wall.position.z + wz < minZ || wall.position.z - wz > maxZ) continue;
      top = Math.max(top, wall.position.y + wall.size.y / 2);
    }
    // Tiny per-floor offset avoids z-fighting where floor rectangles overlap.
    return { x: floor.x, z: floor.z, width: floor.width, depth: floor.depth, height: (top > 1.5 ? top : global) + index * 0.0005 };
  });
}

/** Ceiling height above a point, or undefined if no plane covers it. */
export function ceilingAt(planes: CeilingPlane[], x: number, z: number) {
  let best: number | undefined;
  for (const plane of planes) {
    if (Math.abs(x - plane.x) > plane.width / 2 || Math.abs(z - plane.z) > plane.depth / 2) continue;
    best = best === undefined ? plane.height : Math.min(best, plane.height);
  }
  return best;
}

/**
 * Face-by-face UV scale for a THREE.BoxGeometry (face order +x,-x,+y,-y,+z,-z) so textures keep a
 * constant world-space density instead of stretching across long walls.
 */
export function boxFaceUvScale(size: MapPoint, tile: number): Array<[number, number]> {
  const t = tile > 0 ? tile : 1;
  const side: [number, number] = [size.z / t, size.y / t];
  const cap: [number, number] = [size.x / t, size.z / t];
  const front: [number, number] = [size.x / t, size.y / t];
  return [side, side, cap, cap, front, front];
}

/** Light flicker multiplier. Steady lights breathe; faulty ones occasionally stutter out. */
export function flickerValue(time: number, seed: number, faulty: boolean) {
  const breathe = 0.94 + 0.04 * Math.sin(time * 2.3 + seed * 17) + 0.02 * Math.sin(time * 7.1 + seed * 5);
  if (!faulty) return breathe;
  const cycle = (time * 0.09 + seed * 3.7) % 1;
  if (cycle > 0.075) return breathe;
  const step = Math.floor(time * 22 + seed * 100);
  const noise = Math.abs(Math.sin(step * 12.9898 + seed * 78.233) * 43758.5453) % 1;
  return noise > 0.45 ? breathe : 0.08 + noise * 0.3;
}
