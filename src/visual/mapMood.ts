/**
 * Per-map lighting mood and data-driven light planning. Pure module (no DOM / WebGL),
 * so the decisions here are unit-testable. Everything is derived from GrayboxMap data;
 * the only per-map knowledge is the mood profile keyed by the stable map id.
 */
import { groundAt } from '../../shared/maps/mapRules';
import type { AtmosphereCue, GrayboxMap, MapBox, MapPoint } from '../../shared/maps/types';

export type MapTheme = 'facility' | 'suburb' | 'manor';

export interface MapMood {
  theme: MapTheme;
  /** Which carpet is laid. */
  carpet?: 'arcade' | 'hotel' | 'office' | 'ferry';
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
    background: 0x10171a, fogColor: 0x182227, fogDensity: 0.0135,
    hemiSky: 0x9fb6bf, hemiGround: 0x5c6260, hemiIntensity: 0.85,
    moonColor: 0xa9c0ca, moonIntensity: 0.32, moonDirection: { x: -0.4, y: 1, z: 0.5 },
    exposure: 1.45, practicalScale: 16, practicalColor: 0xbfe3e0,
    flashlightColor: 0xdfe8ff, dustColor: 0xdfe6e2,
    vignette: 0.3, grain: 0.04, aberration: 0.004,
  },
  suburb: {
    theme: 'suburb', indoor: false,
    background: 0x0e1626, fogColor: 0x16213a, fogDensity: 0.009,
    hemiSky: 0x7f93bb, hemiGround: 0x39413a, hemiIntensity: 1.0,
    moonColor: 0xb0c2ee, moonIntensity: 0.55, moonDirection: { x: 0.45, y: 1, z: -0.35 },
    exposure: 1.4, practicalScale: 18, practicalColor: 0xffa24c,
    flashlightColor: 0xe8eeff, dustColor: 0xc9d3e6,
    vignette: 0.28, grain: 0.035, aberration: 0.003,
  },
  manor: {
    theme: 'manor', indoor: true,
    background: 0x110d0b, fogColor: 0x241b16, fogDensity: 0.0125,
    hemiSky: 0xb39f86, hemiGround: 0x6e5a46, hemiIntensity: 1.15,
    moonColor: 0x9aaccc, moonIntensity: 0.38, moonDirection: { x: 0.3, y: 1, z: 0.6 },
    exposure: 1.5, practicalScale: 22, practicalColor: 0xffc07a,
    flashlightColor: 0xfff1dc, dustColor: 0xe6d8c2,
    vignette: 0.3, grain: 0.04, aberration: 0.004,
  },
};

export function themeForMap(map: Pick<GrayboxMap, 'id' | 'floors' | 'geometry'>): MapTheme {
  if (map.id === 'research-facility') return 'facility';
  if (map.id === 'hollow-lane') return 'suburb';
  if (map.id === 'ashgrove-manor' || map.id === 'grand-aspen') return 'manor';
  if (map.id === 'starfall-galleria' || map.id === 'sterling-house') return 'facility';
  if (map.id === 'merriweather-pier') return 'suburb';
  if (map.id === 'orpheum-theatre') return 'manor';
  if (map.id === 'halcyon-ferry') return 'facility';
  // Unknown future maps: outdoor if a large share of floor area is asphalt/vegetation.
  const outdoor = map.floors.some((floor) => floor.material === 'asphalt' || floor.material === 'vegetation');
  return outdoor ? 'suburb' : 'facility';
}

/** Each real place keeps its family's rendering rules but has its own colour and air. */
const PLACES: Record<string, Partial<MapMood>> = {
  'starfall-galleria': {
    carpet: 'arcade', background: 0x0e0b16, fogColor: 0x1d1830, fogDensity: 0.012, hemiSky: 0xa79ad0, hemiGround: 0x5c4a58, hemiIntensity: 0.72,
    moonColor: 0xb8a8e0, moonIntensity: 0.26, practicalScale: 20, practicalColor: 0xffb9d8, flashlightColor: 0xfff4e4,
  },
  'grand-aspen': {
    carpet: 'hotel', background: 0x0f1420, fogColor: 0x20202c, fogDensity: 0.0105, hemiSky: 0xb8a58c, hemiGround: 0x6a4c38, hemiIntensity: 0.95,
    moonColor: 0xb4cbf4, moonIntensity: 0.6, moonDirection: { x: 0.35, y: 1, z: 0.4 }, dustColor: 0xf2f4fa,
  },
  'merriweather-pier': {
    background: 0x0a1424, fogColor: 0x142338, fogDensity: 0.0088, hemiSky: 0x7a90c4, hemiGround: 0x44382e, hemiIntensity: 0.95,
    moonColor: 0xa8c4f4, moonIntensity: 0.5, practicalColor: 0xffb45c, dustColor: 0xc4d4e4,
  },
  'sterling-house': {
    carpet: 'office', background: 0x0c1218, fogColor: 0x1a242c, fogDensity: 0.0112, hemiSky: 0xaab6be, hemiGround: 0x5a5c56, hemiIntensity: 0.92,
    moonColor: 0xb4c8ec, moonIntensity: 0.5, moonDirection: { x: -0.5, y: 1, z: 0.35 }, practicalScale: 34, practicalColor: 0xd4e6dc, dustColor: 0xe8eef2,
  },
  'orpheum-theatre': {
    carpet: 'hotel', background: 0x120c14, fogColor: 0x25161c, fogDensity: 0.0118, hemiSky: 0xb8938a, hemiGround: 0x6a463e, hemiIntensity: 1,
    moonColor: 0xa4b4dc, moonIntensity: 0.42, moonDirection: { x: -0.35, y: 1, z: 0.45 }, practicalColor: 0xffb468, dustColor: 0xecd8b8,
  },
  'halcyon-ferry': {
    carpet: 'ferry', background: 0x08121c, fogColor: 0x121e28, fogDensity: 0.0125, hemiSky: 0xa4b0b4, hemiGround: 0x5a5044, hemiIntensity: 1,
    moonColor: 0xa4c0e4, moonIntensity: 0.4, moonDirection: { x: 0.8, y: 1, z: -0.35 }, practicalScale: 26, practicalColor: 0xffb870, flashlightColor: 0xfff4e4, dustColor: 0xc8d4d8,
  },
};

export function moodForMap(map: GrayboxMap): MapMood {
  const base = MOODS[themeForMap(map)];
  return PLACES[map.id] ? { ...base, ...PLACES[map.id] } : base;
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
export function isBroadFillCue(cue: AtmosphereCue, layoutScale = 1) {
  // Radii grow with the layout, so compare the authored one (the ballroom chandelier vanished at 1.6x).
  return cue.radius / layoutScale >= 20 || cue.position.y >= 8;
}

/** Thin, tall, render-only verticals are treated as lamp posts (street lights) in outdoor maps. */
export function isLampPost(box: MapBox) {
  const top = box.position.y + box.size.y / 2;
  return box.size.x <= 0.35 && box.size.z <= 0.35 && box.size.y >= 4 && top >= 4.5;
}

function styleForCue(theme: MapTheme, cue: AtmosphereCue, outdoors = false): LightStyle {
  if (outdoors && theme === 'facility') return 'street';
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
  const spread = map.layoutScale ?? 1;
  for (const cue of map.atmosphere.cues) {
    if (cue.kind !== 'light' || isBroadFillCue(cue, spread)) continue;
    const seed = hash01(cue.id);
    planned.push({
      id: cue.id,
      position: { ...cue.position },
      color: cue.color,
      intensity: Math.min(1.2, Math.max(0.15, cue.intensity)) * mood.practicalScale,
      distance: Math.min(26, Math.max(7, cue.radius * 1.35)),
      style: styleForCue(theme, cue, map.floors.some(f => f.openSky && Math.abs(f.x - cue.position.x) < f.width / 2 && Math.abs(f.z - cue.position.z) < f.depth / 2)),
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
      planned.push({ id: `${label.id}-candle`, position, color: mood.practicalColor, intensity: 0.5 * mood.practicalScale, distance: 10 * spread, style: 'sconce', faulty: seed < 0.2, seed, coneHeight: 0 });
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

/** Clear height of a doorway under a header, and the gap widths that count as a doorway. */
const DOOR_CLEAR = 3;
const DOOR_MIN = 1.4;
const DOOR_MAX = 5.6;

/**
 * Render-only headers over doorways: wherever two pieces of the same straight wall leave a door-sized
 * gap, fill it from the header height to the wall top and trim its lower edge. A room then ends at its
 * door instead of bleeding through a full-height slot. Kept above every body, so shots are unaffected.
 */
export function doorHeaders(map: Pick<GrayboxMap, 'geometry' | 'rises'>): MapBox[] {
  const headers: MapBox[] = [];
  const walls = map.geometry.filter((b) => (b.kind === 'wall' || b.kind === 'building') && b.collisionId && b.position.y - b.size.y / 2 < 0.1 && b.size.y > 2.8);
  for (const along of ['x', 'z'] as const) {
    const across = along === 'x' ? 'z' : 'x';
    const runs = new Map<string, MapBox[]>();
    for (const b of walls) {
      if (b.size[along] <= b.size[across]) continue;
      const key = `${b.position[across].toFixed(2)}|${b.size[across].toFixed(2)}|${b.size.y.toFixed(2)}`;
      runs.set(key, [...(runs.get(key) ?? []), b]);
    }
    for (const run of runs.values()) {
      run.sort((a, b) => a.position[along] - b.position[along]);
      for (let i = 1; i < run.length; i++) {
        const a = run[i - 1], b = run[i];
        const from = a.position[along] + a.size[along] / 2, to = b.position[along] - b.size[along] / 2;
        const gap = to - from;
        if (gap < DOOR_MIN || gap > DOOR_MAX) continue;
        const middle = { x: 0, z: 0 }; middle[along] = (from + to) / 2; middle[across] = a.position[across];
        // A doorway on a raised floor is as tall as any other, measured from that floor.
        const top = a.size.y, base = groundAt(map, middle.x, middle.z), clear = base + Math.min(DOOR_CLEAR, (top - base) * 0.74), thick = a.size[across];
        const piece = (id: string, y0: number, y1: number, length: number, depth: number, color: number, material: MapBox['material']) => {
          const position = { x: 0, y: (y0 + y1) / 2, z: 0 }, size = { x: 0, y: y1 - y0, z: 0 };
          position[along] = (from + to) / 2; position[across] = a.position[across];
          size[along] = length; size[across] = depth;
          headers.push({ id: `${a.id}:${id}`, kind: 'detail', position, size, color, material });
        };
        piece('header', clear, top, gap, thick, a.color, a.material === 'glass' ? 'wood' : a.material);
        piece('trim', clear - 0.14, clear + 0.04, gap, thick + 0.1, 0x2c2119, 'wood');
      }
    }
  }
  return headers;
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
  return map.floors.filter((floor) => !floor.openSky).map((floor, index) => {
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
