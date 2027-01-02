/**
 * Where a place makes its own small noises. Every one has a fixed spot taken from the map, so a player
 * can learn that the swing creaks over there. Nothing here may ever look at where players are, except
 * the listener's own ears: an ambience that knew about the Unseen would give it away.
 */
import { passages } from '../../shared/maps/passages';
import { getMap, type SoundPlace } from '../../shared/maps/registry';
import type { GrayboxMap, MapPoint } from '../../shared/maps/types';
import type { SampleName } from './samples';
import type { Filter } from './surfaces';

export interface Part { clip: SampleName; gain: number; rate?: number; delay?: number; length?: number; filters?: readonly Filter[] }
export interface Emitter {
  id: string;
  /** What the world may answer (lightning, a sag in the lights). */
  kind: string;
  spots: readonly MapPoint[];
  weight: number;
  parts: readonly Part[];
  /** Beyond the map: direction only, always faint. */
  far?: boolean;
  /** Moved by the wind: may answer a gust in the leaves. */
  wind?: boolean;
}
export interface PlaceSounds { emitters: readonly Emitter[]; /** Lamps and tubes that hum when you stand under them. */ hums: readonly MapPoint[] }

const up = (p: MapPoint, y: number): MapPoint => ({ x: p.x, y, z: p.z });

function hollowLane(map: GrayboxMap): PlaceSounds {
  const at = (id: string, y?: number): MapPoint[] => map.geometry.filter((b) => b.id === id).map((b) => (y === undefined ? b.position : up(b.position, y)));
  const between = (a: string, b: string): MapPoint[] => {
    const p = at(a)[0], q = at(b)[0], pa = map.geometry.find((g) => g.id === a), pb = map.geometry.find((g) => g.id === b);
    return p && q && pa && pb ? [{ x: p.x, y: 1, z: (p.z + pa.size.z / 2 + q.z - pb.size.z / 2) / 2 }] : [];
  };
  const trees = map.geometry.filter((b) => /^tree-(woods|lawn)/.test(b.id)).map((b) => up(b.position, 4.5));
  const { minX, maxX, minZ, maxZ } = map.bounds, cue = (id: string) => map.atmosphere.cues.filter((c) => c.id === id).map((c) => c.position);
  return {
    hums: [...cue('lone-streetlight').map((p) => up(p, 5)), ...cue('no4-porch-glow'), ...cue('frame-work-lamp')],
    emitters: [
      { id: 'leaves', kind: 'leaves', spots: trees, weight: 6, parts: [{ clip: 'leaves', gain: 0.2 }] },
      // One push out, one back, a little lower.
      { id: 'swing', kind: 'swing', spots: at('swing-beam'), weight: 4, wind: true, parts: [
        { clip: 'creakDoor', gain: 0.1, rate: 1.75, length: 0.55, filters: [['highpass', 420]] }, { clip: 'creakDoor', gain: 0.075, rate: 1.55, length: 0.6, delay: 1.25, filters: [['highpass', 420]] }] },
      // The gate nobody latched: a dry hinge, then the post.
      { id: 'gate', kind: 'gate', spots: [...between('fence-no7-frame-north', 'fence-no7-frame-south'), ...between('fence-frame-no9-mid', 'fence-frame-no9-south')], weight: 3, wind: true, parts: [
        { clip: 'creakDoor', gain: 0.1, rate: 1.05, length: 1.1 }, { clip: 'thudWood', gain: 0.1, rate: 1.1, delay: 1.25, filters: [['lowpass', 2600]] }] },
      { id: 'porch-chime', kind: 'windChime', spots: at('no4-porch-lantern-post', 2.5), weight: 2, wind: true, parts: [{ clip: 'windChime', gain: 0.1 }] },
      { id: 'tarp', kind: 'tarp', spots: at('frame-tarp'), weight: 2, wind: true, parts: [{ clip: 'cloth', gain: 0.13, rate: 0.55, filters: [['lowpass', 2400]] }] },
      { id: 'roundabout', kind: 'roundabout', spots: at('merry-go-round', 0.5), weight: 2, wind: true, parts: [{ clip: 'groanMetal', gain: 0.1, rate: 1.5, length: 1.6, filters: [['highpass', 200]] }] },
      { id: 'culvert', kind: 'drip', spots: cue('culvert-drip'), weight: 3, parts: [{ clip: 'drip', gain: 0.24 }, { clip: 'drip', gain: 0.14, delay: 1.7 }] },
      { id: 'twig', kind: 'branch', spots: trees, weight: 1, parts: [{ clip: 'branch', gain: 0.2, filters: [['lowpass', 3800]] }] },
      // Two streets away, always from the same garden.
      { id: 'dog', kind: 'dog', spots: [{ x: maxX + 30, y: 1, z: minZ - 12 }], weight: 2, far: true, parts: [{ clip: 'dog', gain: 0.12 }] },
      { id: 'owl', kind: 'owl', spots: [{ x: maxX + 8, y: 9, z: maxZ + 4 }], weight: 2, far: true, parts: [{ clip: 'owl', gain: 0.08 }] },
      { id: 'thunder', kind: 'thunder', spots: [{ x: minX - 60, y: 30, z: minZ }, { x: 0, y: 30, z: maxZ + 60 }], weight: 1.5, far: true, parts: [{ clip: 'thunder', gain: 0.36 }] },
    ],
  };
}

type Simple = readonly [kind: 'powerSag' | SampleName | 'thunder', gain: number, weight: number];
const EVENTS: Record<Exclude<SoundPlace, 'hollow-lane'>, readonly Simple[]> = {
  'research-facility': [['groanMetal', 0.3, 4], ['slam', 0.2, 2], ['drip', 0.4, 3], ['tink', 0.24, 3], ['radio', 0.08, 1], ['arc', 0.38, 2], ['powerSag', 0.32, 2]],
  // A shut mall at Christmas: a chime with no announcement after it, tubes, shutters, the building cooling.
  'starfall-galleria': [['paChime', 0.16, 3], ['arc', 0.36, 3], ['shutter', 0.24, 3], ['groanMetal', 0.24, 2], ['powerSag', 0.32, 2], ['drip', 0.34, 2]],
  // Snowed in: wind around the eaves, the lift arriving empty, a party two floors away.
  'grand-aspen': [['gust', 0.34, 4], ['liftBell', 0.14, 2], ['farBand', 0.16, 2], ['creakFloor', 0.24, 3], ['knock', 0.2, 1], ['windMoan', 0.18, 2]],
  // The sea under the boards, a buoy, gulls that should be asleep, iron working loose.
  'merriweather-pier': [['wave', 0.4, 5], ['buoy', 0.16, 3], ['gull', 0.14, 3], ['groanMetal', 0.28, 3], ['creakFloor', 0.22, 2], ['thunder', 0.32, 1]],
  'ashgrove-manor': [['creakFloor', 0.24, 4], ['creakDoor', 0.22, 3], ['knock', 0.22, 2], ['musicBox', 0.12, 1], ['scurry', 0.34, 2], ['windMoan', 0.2, 3], ['thunder', 0.32, 2]],
  // Nobody left to answer: a desk telephone, a tube giving up, the lift, snow leaning on the windows.
  'sterling-house': [['deskPhone', 0.15, 3], ['gust', 0.32, 3], ['arc', 0.34, 2], ['liftBell', 0.12, 1], ['powerSag', 0.3, 2], ['knock', 0.18, 1], ['tink', 0.2, 2]],
  // Rain on a big roof, a house settling round its seats, a band that stopped playing long ago.
  'orpheum-theatre': [['drip', 0.36, 4], ['creakFloor', 0.24, 3], ['farBand', 0.14, 2], ['creakDoor', 0.2, 2], ['thunder', 0.32, 2], ['powerSag', 0.28, 1]],
  // Adrift: the hull works against the swell, something loose below, a radio nobody answers.
  'halcyon-ferry': [['groanMetal', 0.3, 5], ['wave', 0.3, 4], ['slam', 0.18, 1], ['drip', 0.34, 2], ['radio', 0.08, 1], ['powerSag', 0.3, 1], ['tink', 0.22, 2], ['buoy', 0.1, 1]],
};
const OUTSIDE = new Set(['gust', 'windMoan', 'wave', 'buoy', 'gull', 'thunder', 'farBand']);
const ELECTRIC = new Set(['arc', 'tink', 'powerSag']);

function anywhere(id: Exclude<SoundPlace, 'hollow-lane'>, map: GrayboxMap): PlaceSounds {
  const lamps = map.atmosphere.cues.filter((c) => c.kind === 'light');
  const { minX, maxX, minZ, maxZ } = map.bounds, edges: MapPoint[] = [{ x: minX - 10, y: 4, z: 0 }, { x: maxX + 10, y: 4, z: 0 }, { x: 0, y: 4, z: minZ - 10 }, { x: 0, y: 4, z: maxZ + 10 }];
  const rooms = (wanted: RegExp) => map.floors.filter((f) => wanted.test(f.material));
  const spotsFor = (kind: string, index: number): MapPoint[] => {
    if (ELECTRIC.has(kind) && lamps.length) return lamps.map((c) => c.position);
    if (OUTSIDE.has(kind)) return [edges[index % 4], edges[(index + 1) % 4]];
    const fit = kind === 'creakFloor' || kind === 'scurry' ? rooms(/wood/) : kind === 'drip' ? rooms(/tile|concrete|metal|brick/) : [];
    const from = fit.length ? fit : map.floors.length ? map.floors : [{ x: 0, z: 0 }];
    // Three steady spots for a kind, spread over the plan.
    return [0, 1, 2].map((i) => from[(index * 5 + i * 3) % from.length]).map((f) => ({ x: f.x, y: kind === 'drip' ? 0.1 : 1.4, z: f.z }));
  };
  return {
    hums: lamps.filter((c) => /tube|lamp|neon|bulb/.test(c.id)).map((c) => c.position),
    emitters: EVENTS[id].map(([kind, gain, weight], i): Emitter => ({
      id: kind, kind, weight, spots: spotsFor(kind, i), far: OUTSIDE.has(kind),
      parts: kind === 'powerSag' ? [{ clip: 'groanMetal', gain, rate: 0.8 }, { clip: 'arc', gain: gain * 0.4, delay: 0.1 }] : [{ clip: kind, gain }],
    })),
  };
}

const cache = new Map<SoundPlace, PlaceSounds>();
export function placeSounds(id: SoundPlace): PlaceSounds {
  let sounds = cache.get(id);
  if (!sounds) {
    const map = getMap(id);
    const base = id === 'hollow-lane' ? hollowLane(map) : anywhere(id, map);
    const vents = passages(map).map(({ x, y, z }) => ({ x, y: y + .18, z }));
    const rate = id === 'halcyon-ferry' ? .78 : id === 'sterling-house' ? .9 : 1;
    sounds = vents.length === 0 ? base : { hums: base.hums, emitters: [...base.emitters,
      { id: 'vent', kind: 'vent', spots: vents.filter((_, i) => i % 2 === 0), weight: 3,
        parts: [{ clip: 'ductAir', gain: .21, rate }] },
      { id: 'pipe-knock', kind: 'pipeKnock', spots: vents.filter((_, i) => vents.length === 1 || i % 2 === 1), weight: 2,
        parts: [
          { clip: 'clang', gain: .23, rate: .68 * rate, filters: [['lowpass', 2100]] },
          { clip: 'groanMetal', gain: .12, rate, delay: .08 },
          { clip: 'tink', gain: .075, rate: .76, delay: .42, filters: [['lowpass', 2900]] },
        ] },
    ] };
    cache.set(id, sounds);
  }
  return sounds;
}

/** Nothing of the place starts right in your ear: that would be a jump scare. */
export const KEEP_OFF = 4;

/**
 * Which noise comes next: weighted, near ones more often than faint ones, never one of the last few again.
 * `audible` is 0..1 from the listener's own ears to a spot.
 */
export function nextPlaceSound(sounds: PlaceSounds, recent: readonly string[], listener: MapPoint, audible: (p: MapPoint) => number, random: () => number, windOnly = false): { emitter: Emitter; spot: MapPoint } | undefined {
  const choices: Array<{ emitter: Emitter; spot: MapPoint; weight: number }> = [];
  for (const emitter of sounds.emitters) {
    if (recent.includes(emitter.id) || (windOnly && !emitter.wind)) continue;
    for (const spot of emitter.spots) {
      const level = emitter.far ? 0.1 : Math.hypot(spot.x - listener.x, spot.y - listener.y, spot.z - listener.z) < KEEP_OFF ? 0 : audible(spot);
      if (level > 0.06) choices.push({ emitter, spot, weight: emitter.weight / emitter.spots.length * Math.sqrt(level) });
    }
  }
  let draw = random() * choices.reduce((sum, c) => sum + c.weight, 0);
  return choices.find((c) => (draw -= c.weight) < 0) ?? choices[choices.length - 1];
}
