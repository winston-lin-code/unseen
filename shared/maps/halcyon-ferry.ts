import { area, block, decor, floor, onto, rise, sign, spawn, stairs, trim, wall, type Solid, type WallStyle } from './kit.js';
import type { GrayboxMap, MapBox } from './types.js';

/*
 * MS Halcyon: an overnight ferry, engines stopped, adrift. -z is north (port side); the bow is east.
 *
 *  z=-21    +-----------+--corridor--+-----------------+
 *           | UPPER     +-- door ----+  MESS HALL      +----+ LOOKOUT  +
 *           | ENGINE    | SICK BAY   |                 +neck+--- door -+
 *  z=-6.6 +-+---+-door--+------------+---door----------+    | air |  O | rail, lifeboat
 *         |BOIL.| spine | CAMERAS |     |mid | SHIP'S  |    |plant|  P +----------+
 *         |ROOM |       |         |     |hall| OFFICE  |      ----   E | BRIDGE   |
 *  z=6.6  +-+---+-door--+----+--------+-+door+---------+            N +----------+
 *           | LOWER     |    | SWITCH | CARGO HOLD     |  neck  +- door -+ rail
 *           | ENGINE    |    | ROOM   | (truck, boxes) +--door--+ WINCH  |
 *  z=21     +-----------+-corridor-door                | RADIO  | ROOM   |
 *
 * Two big loops share the mess, the mid hall and the hold. The sick bay and the switch room are traps on
 * purpose: one door each. The other side rooms have two doors onto the same passage.
 */
const H = 4.6;
const paint = (color: number): WallStyle => ({ color, material: 'metal', height: H });
/** Cream where passengers went, green round the engines, grey-blue for the working rooms. */
const STEEL = paint(0xaab4b4), CREAM = paint(0xe2d6b4), GREEN = paint(0xa8bca8), WHITE = paint(0xdfe6dc);
const HULL: WallStyle = { color: 0xb4beb8, material: 'metal', height: H };
const RAIL: WallStyle = { color: 0xd8d8cc, material: 'metal', height: 1.1, thickness: 0.2, kind: 'cover' };

/** Solid, but drawn by something you can see through. */
const clear = (solids: Solid[]): Solid[] => solids.map(s => ({ ...s, box: { ...s.box, hidden: true } }));
/** A solid wall that is drawn as a row of tall windows over the sea. */
const pane = (id: string, axis: 'x' | 'z', fixed: number, start: number, end: number) => clear(wall(id, axis, fixed, start, end, [], { ...STEEL, kind: 'cover', thickness: 0.36 }));
/** Round or open things: solid as a box, drawn only by their decor. */
const shape = (...args: Parameters<typeof block>): Solid => clear([block(...args)])[0];

const MESS_TABLES = [[-3.9, -14.8], [-3.9, -11.2], [1.6, -14.9], [2.2, -11.2], [3.6, -7.4]] as const;
const BERTHS = [[-12.9, -14.4], [-12.9, -10.6], [-8, -12.6], [-8, -8.4]] as const;
const CABINETS = [[-10.4, 10], [-7.2, 9.4], [-9.3, 14.2]] as const;

const solids: Solid[] = [
  // --- The hull and the bulkheads. Every line that two rooms share is one wall.
  ...wall('hull-north', 'x', -21, -25.175, 9.175, [], HULL), ...wall('hull-south', 'x', 21, -25.175, 23.175, [], HULL),
  ...wall('stern-north', 'z', -25, -20.825, -6.775, [], HULL), ...wall('stern-south', 'z', -25, 6.775, 20.825, [], HULL), ...wall('stern-end', 'z', -29, -6.775, 6.775, [], HULL),
  ...wall('aft-north', 'x', -6.6, -28.825, -13.825, [[-24.5, -22.2], [-20.9, -18.3]], GREEN), ...wall('aft-south', 'x', 6.6, -28.825, -13.825, [[-24.5, -22.2], [-20.9, -18.3]], GREEN),
  ...wall('engine-upper-east', 'z', -14, -20.825, -6.775, [[-20, -17.95]], GREEN), ...wall('engine-lower-east', 'z', -14, 6.775, 20.825, [[17.75, 20]], GREEN),
  ...wall('boiler-east', 'z', -21.6, -6.425, 6.425, [[-5.4, -2.8], [2.2, 4.8]], GREEN),
  ...wall('spine-east', 'z', -17.8, -6.425, 6.425, [[-3.6, -1], [1.2, 3.6]], STEEL),
  ...wall('camera-north', 'x', -4.6, -17.625, -11.175, [], STEEL), ...wall('camera-south', 'x', 4.6, -17.625, -11.175, [], STEEL), ...wall('camera-east', 'z', -11, -4.775, 4.775, [], STEEL),
  ...wall('sick-north', 'x', -17.6, -13.825, -7.175, [[-11.6, -9]], WHITE), ...wall('sick-south', 'x', -7, -13.825, -7.175, [], WHITE),
  ...wall('mess-west', 'z', -7, -20.825, -5.175, [[-20, -17.95]], CREAM), ...wall('mess-south', 'x', -5, -7.175, 9.175, [[-4.2, -1.6]], CREAM), ...wall('mess-east', 'z', 9, -20.825, -5.175, [[-13.4, -10.8]], CREAM),
  ...wall('neck-north', 'x', -14, 9.175, 12.225, [], CREAM), ...wall('neck-south', 'x', -10.2, 9.175, 21.575, [[16.6, 19.2]], CREAM),
  ...wall('lookout-west', 'z', 12.4, -19.175, -10.375, [[-13.4, -11.33]], STEEL), ...wall('lookout-north', 'x', -19, 12.575, 21.575, [], HULL), ...pane('lookout-glass', 'z', 21.4, -18.825, -10.375),
  ...wall('plant-west', 'z', 10.2, -10.025, 0.975, [], STEEL), ...wall('plant-south', 'x', 0.8, 10.375, 14.425, [], STEEL), ...wall('casing', 'z', 14.6, -10.025, 9.425, [[-8.8, -6.4], [-2.2, 0.2]], STEEL),
  ...clear(wall('rail-north', 'z', 21.4, -10.025, -6.375, [], RAIL)), ...clear(wall('rail-south', 'z', 21.4, 5.975, 9.425, [], RAIL)),
  ...wall('bridge-west', 'z', 21.4, -6.375, 5.975, [[-4.9, -2.3], [2, 4.6]], CREAM), ...wall('bridge-north', 'x', -6.2, 21.575, 29.175, [], HULL), ...wall('bridge-south', 'x', 5.8, 21.575, 29.175, [], HULL), ...pane('bridge-glass', 'z', 29, -6.025, 5.625),
  ...wall('winch-north', 'x', 9.6, 7.825, 23.175, [[17.4, 20]], STEEL), ...wall('winch-west', 'z', 14, 9.775, 20.825, [[10.9, 13.4]], STEEL), ...wall('winch-east', 'z', 23, 9.775, 20.825, [], HULL),
  ...wall('radio-north', 'x', 14.4, 8.175, 13.825, [[9.6, 12]], CREAM),
  ...wall('mid-west', 'z', -5, -4.825, 4.825, [[0.55, 2.55]], CREAM), ...wall('mid-east', 'z', -1.2, -4.825, 4.825, [[-3.7, -1.3], [1.3, 3.7]], CREAM), ...wall('office-east', 'z', 7.6, -4.825, 4.825, [], CREAM),
  ...wall('hold-north', 'x', 5, -5.175, 8.175, [[-4.2, -1.8]], STEEL), ...wall('hold-west', 'z', -5, 5.175, 20.825, [[17.75, 20]], STEEL), ...wall('hold-east', 'z', 8, 5.175, 20.825, [[10.9, 13.4], [17, 19.4]], STEEL),
  ...wall('switch-north', 'x', 7, -12.575, -5.175, [], STEEL), ...wall('switch-west', 'z', -12.4, 7.175, 17.225, [], STEEL), ...wall('switch-south', 'x', 17.4, -13.825, -5.175, [[-9.8, -7.2]], STEEL),
  // Watertight doors stuck half shut: no passage can be watched from end to end.
  ...wall('spine-baffle-a', 'x', -1.9, -21.4, -19.9, [], STEEL), ...wall('spine-baffle-b', 'x', 1.7, -19.6, -18, [], STEEL),
  ...wall('port-baffle', 'z', -9.4, -19.2, -17.8, [], CREAM), ...wall('starboard-baffle', 'z', -11, 17.6, 19, [], STEEL), ...wall('mid-baffle', 'x', 0, -4.8, -3.3, [], CREAM),

  // --- Mess hall.
  ...MESS_TABLES.map(([x, z], i) => shape(`mess-table-${i}`, 'cover', x, z, 4.4, 1.5, 0.78, 0xb9a88a, 'wood')),
  block('mess-counter', 'cover', -0.6, -18.6, 4.8, 1.1, 1.15, 0x8c9698, 'metal'), block('mess-pillar-a', 'landmark', -0.8, -12.4, 0.8, 0.8, H, 0xc8c2a8, 'metal'), block('mess-pillar-b', 'landmark', 5, -12.6, 0.8, 0.8, H, 0xc8c2a8, 'metal'),
  block('mess-machine', 'cover', 8.3, -5.9, 0.9, 1.2, 2, 0xa03a30, 'metal'), block('mess-trolley', 'cover', -5.8, -6.4, 0.8, 1.4, 1.2, 0x9aa4a6, 'metal'),
  // --- Lookout, air plant and the open deck.
  block('lookout-desk', 'cover', 20.2, -14.4, 1, 3.6, 1.05, 0x4c5a5c, 'metal'), block('lookout-locker', 'cover', 14.6, -17.8, 2.6, 0.9, 2, 0x5c6c66, 'metal'), block('lookout-chart', 'cover', 16.4, -14.2, 1.8, 1.3, 0.95, 0x5a4030, 'wood'),
  ...[-8.8, -5.8, -2.8].map((z, i) => shape(`plant-tank-${i}`, 'landmark', 11.1, z, 1.3, 1.3, 2.7, 0x6f8f8a, 'metal')), block('plant-fan', 'cover', 13.6, -4.4, 1.1, 1.7, 1.9, 0x5c6c66, 'metal'),
  shape('deck-raft-a', 'cover', 20.2, -8.6, 1.1, 2.4, 1.2, 0xd8d8cc, 'metal'), block('deck-locker', 'cover', 15.5, 4.2, 0.9, 2.4, 1.1, 0xb8502c, 'wood'), shape('deck-vent-a', 'landmark', 16.2, -4.6, 1, 1, 1.9, 0xd8d8cc, 'metal'), shape('deck-vent-b', 'landmark', 19.4, 6.4, 1, 1, 1.9, 0xd8d8cc, 'metal'),
  ...onto(1, block('searchlight', 'landmark', 18.1, -0.6, 1, 1, 1.5, 0x4c5a5c, 'metal')),
  // --- Bridge.
  ...onto(0.8, block('helm', 'landmark', 27.9, -0.2, 1, 4.6, 1.1, 0x3c4a50, 'metal')), block('chart-table', 'cover', 23.6, -0.2, 1.5, 2.6, 0.95, 0x5a4030, 'wood'),
  // --- Winch room and radio room.
  shape('windlass', 'landmark', 17.8, 15.4, 2.4, 4.6, 1.7, 0x8a7a34, 'metal'), block('chain-bin', 'cover', 18.4, 20.1, 1.8, 1.4, 1.2, 0x5c4a3c, 'metal'), shape('winch-drum', 'cover', 15.3, 15.4, 1.1, 1.8, 1.1, 0x6a5a3a, 'metal'),
  block('radio-desk', 'landmark', 11, 20.1, 4, 1, 1, 0x4e3a28, 'wood'), block('radio-rack', 'cover', 13.2, 16.2, 0.9, 1.6, 2.1, 0x3c4a50, 'metal'),
  // --- Ship's office.
  block('office-model', 'landmark', 3.4, 0.2, 3.4, 1.6, 0.95, 0x5a4030, 'wood'), block('office-desk-a', 'cover', 6.5, -2.9, 1.1, 2.2, 0.8, 0x5a4030, 'wood'), block('office-files', 'cover', 1.4, -4.2, 3, 0.8, 1.5, 0x5c6c66, 'metal'), block('office-desk-b', 'cover', 5.4, 3.7, 2.4, 1, 0.8, 0x5a4030, 'wood'), block('office-safe', 'cover', 0.3, 0.2, 1, 1.1, 1.4, 0x3a4448, 'metal'),
  // --- Cargo hold: two containers, a truck that never drove off, and a loading dock.
  block('container-a', 'landmark', -0.6, 8.2, 4.9, 2.4, 2.7, 0x9a4a2c, 'metal'), block('container-b', 'landmark', 5.6, 8.7, 2.4, 4.9, 2.7, 0x2f5a7a, 'metal'), block('hold-truck', 'landmark', 1.9, 14, 4.8, 2.3, 2.9, 0x8a8f86, 'metal'),
  block('hold-pallet-a', 'cover', -3.2, 13.8, 1.5, 1.8, 1.5, 0x7a6040, 'wood'), block('hold-pallet-b', 'cover', 6.7, 15.4, 1.5, 1.5, 1.3, 0x7a6040, 'wood'), block('hold-pallet-c', 'cover', -2.6, 16.9, 1.8, 1.3, 1.2, 0x7a6040, 'wood'),
  // --- Switch room: three rows of cabinets, one way in.
  ...CABINETS.map(([x, z], i) => block(`switch-cabinet-${i}`, 'cover', x, z, i === 2 ? 4.4 : 0.9, i === 2 ? 0.9 : 3.6, 2.2, 0x6c7a74, 'metal')),
  // --- Cameras.
  block('camera-desk', 'landmark', -12.9, 0, 1.1, 4.4, 0.95, 0x3c4a50, 'metal'), block('camera-lockers', 'cover', -15.2, -0.1, 0.8, 2.4, 1.9, 0x5c6c66, 'metal'),
  // --- Sick bay: berths and a curtain rail.
  ...BERTHS.map(([x, z], i) => shape(`berth-${i}`, 'cover', x, z, 1.1, 2.2, 0.7, 0xc8ccc4, 'metal')), shape('sick-screen', 'cover', -10.6, -10.8, 2, 0.25, 1.9, 0x9fb8ac, 'plaster'), block('sick-cabinet', 'cover', -10.6, -7.6, 1.8, 0.7, 2, 0xb8c0b8, 'metal'),
  // --- Engines: one great diesel above, two generators below, two boilers right aft.
  block('main-engine', 'landmark', -18.6, -13.4, 3, 6.4, 2.7, 0x4f6a5c, 'metal'), block('engine-bench', 'cover', -15, -10.4, 1, 2.8, 1, 0x5a4a38, 'wood'), block('engine-pump', 'cover', -16, -8.2, 1.2, 1.2, 1.5, 0x8a5a2c, 'metal'),
  block('generator-a', 'landmark', -17.9, 10.6, 4.7, 2.1, 2, 0x4f6a5c, 'metal'), block('generator-b', 'landmark', -18.4, 15.4, 4.7, 2.1, 2, 0x4f6a5c, 'metal'), ...onto(1.4, block('engine-controls', 'cover', -24.1, 15, 0.9, 2.8, 1.2, 0x3c4a50, 'metal')), shape('oil-drums', 'cover', -15.1, 13, 1.1, 1.9, 1.1, 0x7a3a2a, 'metal'),
  shape('boiler-a', 'landmark', -27, -4.3, 2.9, 2.9, 3.6, 0x6a4a3c, 'metal'), shape('boiler-b', 'landmark', -27, 4.3, 2.9, 2.9, 3.6, 0x6a4a3c, 'metal'), block('boiler-pump', 'cover', -22.6, -0.3, 1, 1.8, 1.4, 0x8a5a2c, 'metal'),
];

/** Below the decks: the ship's side down to the water, seen from the rail. */
const hull = (id: string, minX: number, maxX: number, minZ: number, maxZ: number): MapBox => trim(id, (minX + maxX) / 2, -3.3, (minZ + maxZ) / 2, maxX - minX, 6, maxZ - minZ, 0x2a3a44, 'metal');
/** Steel sill, head and mullions of a run of windows. */
function windows(id: string, x: number, minZ: number, maxZ: number): MapBox[] {
  const long = maxZ - minZ, middle = (minZ + maxZ) / 2, n = Math.round(long / 1.9);
  return [trim(`${id}-sill`, x, 0.55, middle, 0.34, 1.1, long, 0x7d8a88, 'metal', 'wall'), trim(`${id}-head`, x, 4, middle, 0.34, 1.2, long, 0x7d8a88, 'metal', 'wall'),
    ...Array.from({ length: n + 1 }, (_, i) => trim(`${id}-post-${i}`, x, 2.25, minZ + 0.1 + (long - 0.2) * i / n, 0.2, 2.3, 0.21, 0x5c686a, 'metal'))];
}

/** A ship's rail: posts and three bars, with the sea between them. */
const railing = (id: string, x: number, minZ: number, maxZ: number): MapBox[] => [
  ...[1.08, 0.74, 0.4].map((y, i) => trim(`${id}-bar-${i}`, x, y, (minZ + maxZ) / 2, i ? 0.05 : 0.1, i ? 0.05 : 0.08, maxZ - minZ, 0xe4e0d0, 'wood')), trim(`${id}-toe`, x, 0.07, (minZ + maxZ) / 2, 0.12, 0.14, maxZ - minZ, 0x5a4a3a, 'wood'),
  ...Array.from({ length: 4 }, (_, i) => trim(`${id}-post-${i}`, x, 0.54, minZ + 0.1 + (maxZ - minZ - 0.2) * i / 3, 0.08, 1.08, 0.09, 0xe4e0d0, 'wood')),
];
/** Deck beams under every ceiling: what makes a room read as the inside of a ship. */
const beams = (id: string, along: 'x' | 'z', minX: number, maxX: number, minZ: number, maxZ: number, n: number): MapBox[] => Array.from({ length: n }, (_, i) => {
  const t = (i + 0.5) / n;
  return along === 'x' ? trim(`beam-${id}-${i}`, (minX + maxX) / 2, 4.45, minZ + (maxZ - minZ) * t, maxX - minX, 0.3, 0.2, 0x7d8a88, 'metal') : trim(`beam-${id}-${i}`, minX + (maxX - minX) * t, 4.45, (minZ + maxZ) / 2, 0.2, 0.3, maxZ - minZ, 0x7d8a88, 'metal');
});

export const halcyonFerryMap: GrayboxMap = {
  id: 'halcyon-ferry',
  name: 'MS Halcyon',
  inspiration: 'Overnight car ferries on cold northern crossings, and ships found drifting with the lamps still on.',
  fidelityNote: 'The floor flow is modelled on The Skeld from Among Us: the same arrangement of rooms, loops and dead ends, with widths and cover reworked for first person. The ship, its rooms, art, props and wording are our own; nothing else is taken from that game.',
  bounds: { minX: -30, maxX: 30, minZ: -22, maxZ: 22 },
  floors: [
    floor('mess-lino', -7, 9, -21, -5, 0x9a6a4a, 'carpet'), floor('corridor-port', -14, -7, -21, -17.6, 0x3f5a72, 'carpet'), floor('corridor-neck', 9, 12.4, -14, -10.2, 0x3f5a72, 'carpet'),
    floor('corridor-mid', -5, -1.2, -5, 5, 0x3f5a72, 'carpet'), floor('corridor-spine', -21.6, -17.8, -6.6, 6.6, 0x6c7672, 'metal'), floor('corridor-starboard', -14, -5, 17.4, 21, 0x6c7672, 'metal'), floor('corridor-fore', 8, 14, 9.6, 14.4, 0x6c7672, 'metal'),
    floor('sick-tiles', -14, -7, -17.6, -7, 0xb4c4bc, 'tile'), floor('lookout-floor', 12.4, 21.4, -19, -10.2, 0x4f6a62, 'tile'), floor('plant-floor', 10.2, 14.6, -10.2, 0.8, 0x6a7a76, 'metal'),
    floor('deck-planks', 14.6, 21.4, -10.2, 9.6, 0x8a6f52, 'wood', { openSky: true }), floor('bridge-floor', 21.4, 29, -6.2, 5.8, 0x4a5a66, 'carpet'),
    floor('winch-floor', 14, 23, 9.6, 21, 0x7a7a60, 'metal'), floor('radio-boards', 8, 14, 14.4, 21, 0x7a5a3c, 'wood'), floor('office-boards', -1.2, 7.6, -5, 5, 0x7a5a3c, 'wood'),
    floor('hold-plate', -5, 8, 5, 21, 0x5c6c72, 'metal'), floor('switch-floor', -12.4, -5, 7, 17.4, 0x6a6a5c, 'tile'), floor('camera-floor', -17.8, -11, -4.6, 4.6, 0x4a4f62, 'carpet'),
    floor('engine-upper-plate', -25, -14, -21, -6.6, 0x66706a, 'metal'), floor('engine-lower-plate', -25, -14, 6.6, 21, 0x66706a, 'metal'), floor('boiler-plate', -29, -21.6, -6.6, 6.6, 0x7a5a4a, 'metal'),
  ],
  geometry: [
    ...solids.map(s => s.box),
    hull('hull-main', -25.1, 21.5, -21.1, 21.1), hull('hull-stern', -29.1, -25.1, -6.7, 6.7), hull('hull-bridge', 21.5, 29.1, -6.3, 5.9), hull('hull-winch', 21.5, 23.1, 9.5, 21.1),
    ...windows('lookout-window', 21.4, -18.8, -10.4), ...windows('bridge-window', 29, -6, 5.6),
    ...railing('rail-n', 21.4, -10, -6.4), ...railing('rail-s', 21.4, 6, 9.4),
    ...beams('mess', 'z', -6.8, 8.8, -20.8, -5.2, 6), ...beams('port', 'z', -13.8, -7.2, -20.8, -17.8, 3), ...beams('sick', 'x', -13.8, -7.2, -17.4, -7.2, 4), ...beams('upper', 'x', -24.8, -14.2, -20.8, -6.8, 5), ...beams('lower', 'x', -24.8, -14.2, 6.8, 20.8, 5),
    ...beams('boiler', 'x', -28.8, -21.8, -6.4, 6.4, 5), ...beams('spine', 'x', -21.4, -18, -6.4, 6.4, 5), ...beams('camera', 'z', -17.6, -11.2, -4.4, 4.4, 3), ...beams('starboard', 'z', -13.8, -5.2, 17.6, 20.8, 4), ...beams('switch', 'x', -12.2, -5.2, 7.2, 17.2, 4),
    ...beams('hold', 'z', -4.8, 7.8, 5.2, 20.8, 5), ...beams('mid', 'x', -4.8, -1.4, -4.8, 4.8, 4), ...beams('office', 'z', -1, 7.4, -4.8, 4.8, 3), ...beams('fore', 'z', 8.2, 13.8, 9.8, 14.2, 2), ...beams('radio', 'x', 8.2, 13.8, 14.6, 20.8, 3), ...beams('winch', 'z', 14.2, 22.8, 9.8, 20.8, 4),
    ...beams('bridge', 'z', 21.6, 28.8, -6, 5.6, 3), ...beams('lookout', 'z', 12.6, 21.2, -18.8, -10.4, 3), ...beams('plant', 'x', 10.4, 14.4, -10, 0.6, 4),
  ],
  collisions: solids.map(s => s.collision),
  rises: [
    rise('engine-catwalk', -24.8, -22.3, -18.2, -9.4, 1.7, 0x7a8480, 'metal'), stairs('catwalk-steps-north', -24.8, -22.8, -20.6, -18.2, 'south', 1.7, 0x5c6662, 'metal'), stairs('catwalk-steps-south', -24.8, -22.8, -9.4, -7, 'north', 1.7, 0x5c6662, 'metal'),
    rise('control-platform', -24.8, -22.1, 11.2, 20.8, 1.4, 0x7a8480, 'metal'), stairs('control-steps-north', -24.8, -22.8, 8.8, 11.2, 'south', 1.4, 0x5c6662, 'metal'), stairs('control-steps-east', -22.1, -20, 18.4, 20.6, 'west', 1.4, 0x5c6662, 'metal'),
    rise('firing-platform', -28.7, -25.2, -1.6, 1.6, 0.9, 0x8a6a58, 'metal'), stairs('firing-steps', -25.2, -23.8, -1.4, 1.4, 'west', 0.9, 0x6a5044, 'metal'),
    rise('mess-dais', 4.6, 8.8, -20.8, -16.2, 0.7, 0x7a4a34, 'wood'), stairs('dais-steps-south', 5.4, 8, -16.2, -15.2, 'north', 0.7, 0x5e3a28, 'wood'), stairs('dais-steps-west', 3.6, 4.6, -20.4, -18.2, 'east', 0.7, 0x5e3a28, 'wood'),
    rise('searchlight-stand', 16.7, 19.5, -2, 0.8, 1, 0xa8a898, 'metal'), stairs('searchlight-steps-north', 17, 19.2, -3.5, -2, 'south', 1, 0x8a8a7c, 'metal'), stairs('searchlight-steps-south', 17, 19.2, 0.8, 2.3, 'north', 1, 0x8a8a7c, 'metal'),
    rise('helm-deck', 25.6, 28.8, -6, 5.6, 0.8, 0x5a4636, 'wood'), stairs('helm-steps-north', 24.4, 25.6, -5.4, -3, 'east', 0.8, 0x4a3a2c, 'wood'), stairs('helm-steps-south', 24.4, 25.6, 2.6, 5, 'east', 0.8, 0x4a3a2c, 'wood'),
    rise('anchor-deck', 20.2, 22.8, 12.4, 18.4, 1.1, 0x8a8468, 'metal'), stairs('anchor-steps-north', 20.4, 22.8, 10.4, 12.4, 'south', 1.1, 0x6c6852, 'metal'), stairs('anchor-steps-south', 20.4, 22.8, 18.4, 20.4, 'north', 1.1, 0x6c6852, 'metal'),
    rise('loading-dock', 0, 5.2, 18.4, 20.8, 1, 0x7a8480, 'metal'), stairs('dock-steps-west', -1.6, 0, 18.6, 20.6, 'east', 1, 0x5c6662, 'metal'), stairs('dock-steps-east', 5.2, 6.8, 18.6, 20.6, 'west', 1, 0x5c6662, 'metal'),
  ],
  machine: { id: 'searchlight', label: 'searchlight', position: { x: 20.3, y: 0, z: -0.8 }, center: { x: 18.1, y: 4.8, z: -0.6 }, radius: 17, color: 0xe4ecff },
  spawns: [
    spawn('boiler-back', 'entity', -23.4, 5.6), spawn('switch-back', 'entity', -8.9, 11.6), spawn('lookout-corner', 'entity', 13.8, -15.9),
    spawn('mess-west', 'human', -4.8, -8.2), spawn('mess-middle', 'human', -0.6, -9.6), spawn('mess-east', 'human', 7.4, -7.2), spawn('hold-north', 'human', 2.6, 11.4), spawn('hold-south', 'human', 3, 17),
    spawn('office', 'human', 3.2, 2.4), spawn('mid-hall', 'human', -2.4, 1.6), spawn('winch', 'human', 18.4, 11.2), spawn('deck-south', 'human', 17.6, 7.6), spawn('radio', 'human', 10.8, 17), spawn('port-corridor', 'human', -10.2, -19.8),
    spawn('engine-upper', 'either', -15.6, -19.2), spawn('engine-lower', 'either', -16, 19), spawn('spine', 'either', -19.6, 0), spawn('bridge', 'either', 23, 3.4), spawn('cameras', 'either', -14.2, 3.4), spawn('sick-bay', 'either', -10.4, -13.4),
  ],
  labels: [
    area('area-mess', 'Mess hall', 1, -5.2, 'south'), area('area-sick', 'Sick bay', -10.4, -17.4, 'north'), area('area-engine-upper', 'Upper engine room', -14.2, -14, 'west'), area('area-boiler', 'Boiler room', -21.8, 0.6, 'west'),
    area('area-cameras', 'Camera room', -17.6, 0, 'east'), area('area-engine-lower', 'Lower engine room', -18, 20.8, 'south'), area('area-switch', 'Switch room', -7, 17.2, 'south'), area('area-hold', 'Cargo hold', 2.6, 5.2, 'north'),
    area('area-office', "Ship's office", 5, -4.8, 'north'), area('area-radio', 'Radio room', 8.2, 15.8, 'east'), area('area-winch', 'Winch room', 14.2, 17.6, 'east'), area('area-bridge', 'Bridge', 21.6, 2.6, 'east'), area('area-deck', 'Open deck', 14.8, 2.4, 'east'),
    area('area-plant', 'Air plant', 14.4, -7.4, 'west'), area('area-lookout', 'Lookout', 14.6, -10.4, 'south'),
  ],
  signs: [
    sign('sign-bar', 'Last orders 23:00', -0.8, 3.5, -20.8, 'north', 3.4, 'neon', 0xffb45a), sign('sign-name', 'HALCYON', 14.78, 3.6, 4.6, 'east', 4.6, 'painted', 0xe8e4d4), sign('sign-boots', 'WIPE YOUR BOOTS', -7.18, 2.6, -16.9, 'west', 1.6, 'plate', 0xd8c890),
    sign('sign-ears', 'EAR DEFENDERS ON', -19.6, 3.5, -6.42, 'north', 2.2, 'plate', 0xf0c040), sign('sign-brake', 'HANDBRAKE ON?', 3.4, 3.6, 5.18, 'north', 3, 'painted', 0xf0d878), sign('sign-crossing', 'ARRIVES 06:40', -4.82, 2.7, -2.2, 'east', 1.8, 'plate', 0xe8d9a8),
  ],
  decor: [
    // Portholes along both sides of the hull: round pieces of a black sea.
    ...[-12.6, -10.8, -8.2, -5.6, 2.8, 6.4].map(x => decor('porthole', x, -20.8, { onWall: true })), ...[-12.4, -9, -6.4, 9.2, 12.8, 16.8, 20].map(x => decor('porthole', x, 20.8, { onWall: true, turn: Math.PI })),
    ...[-3.6, 3.4].map(z => decor('porthole', 22.8, z + 14.8, { onWall: true, turn: -Math.PI / 2 })), decor('porthole', 15.4, -18.8, { onWall: true }), decor('porthole', 18.8, -18.8, { onWall: true }),
    ...MESS_TABLES.map(([x, z]) => decor('messTable', x, z, { size: [4.4, 0.78, 1.5] })), decor('cans', -0.6, -18.6, { size: [4.8, 1.15, 1.1], color: 0xb8bcbc }), decor('bottles', -0.6, -20.6, { y: 1.5 }), decor('vending', 8.3, -5.9, { turn: -Math.PI / 2 }), decor('tableSet', 6.7, -18.8, { size: [1.5, 0.8, 1.5], color: 0xe4dcc8 }),
    decor('radarDesk', 20.2, -14.4, { turn: -Math.PI / 2, size: [3.6, 1.05, 1] }), decor('chart', 16.4, -14.2, { y: 0.95 }), decor('lockers', 14.6, -17.8, { size: [2.6, 2, 0.9] }),
    ...[-8.8, -5.8, -2.8].map(z => decor('gasTank', 11.1, z)), decor('fanBox', 13.6, -4.4, { turn: -Math.PI / 2, size: [1.7, 1.9, 1.1] }),
    decor('lifeboat', 23.4, -8.1), decor('davits', 23.4, 7.7), decor('raft', 20.2, -8.6), decor('cowl', 16.2, -4.6, { turn: 0.7 }), decor('cowl', 19.4, 6.4, { turn: 2.4 }), decor('searchlight', 18.1, -0.6), decor('funnel', 11.6, 5.2, { y: 4.4 }), decor('deckLamp', 14.8, 7.4, { onWall: true, turn: Math.PI / 2 }), decor('deckLamp', 14.8, -9.4, { onWall: true, turn: Math.PI / 2 }),
    ...([[21.2, -5.6, -Math.PI / 2], [21.2, 1, -Math.PI / 2], [-1.4, 0, -Math.PI / 2], [8.2, 14.9, Math.PI / 2], [-13.8, -15.4, Math.PI / 2]] as const).map(([x, z, turn]) => decor('lifeRing', x, z, { onWall: true, turn })),
    decor('helm', 27.9, -0.2, { turn: Math.PI / 2 }), decor('chart', 23.6, -0.2, { y: 0.95, turn: Math.PI / 2 }), decor('windlass', 17.8, 15.4), decor('radioSet', 11, 20.1, { y: 1, turn: Math.PI }), decor('rack', 13.2, 16.2, { turn: -Math.PI / 2, size: [1.6, 2.1, 0.9] }),
    decor('shipModel', 3.4, 0.2, { y: 0.95 }), decor('typewriter', 5.4, 3.7, { y: 0.8, turn: Math.PI }), decor('lockers', 1.4, -4.2, { size: [3, 1.5, 0.8] }), decor('poster', 7.4, 0.6, { onWall: true, turn: -Math.PI / 2, color: 0x2f5a7a }),
    decor('container', -0.6, 8.2, { size: [4.9, 2.7, 2.4], color: 0x9a4a2c }), decor('container', 5.6, 8.7, { size: [4.9, 2.7, 2.4], turn: Math.PI / 2, color: 0x2f5a7a }), decor('boxTruck', 1.9, 14), decor('stock', -3.2, 13.8, { size: [1.5, 1.5, 1.8], color: 0xa88a5a }), decor('stock', 6.7, 15.4, { size: [1.5, 1.3, 1.5], color: 0xa88a5a }),
    ...CABINETS.map(([x, z], i) => decor('switchgear', x, z, i === 2 ? { size: [4.4, 2.2, 0.9] } : { size: [3.6, 2.2, 0.9], turn: Math.PI / 2 })),
    decor('screens', -11.2, 0, { onWall: true, turn: -Math.PI / 2 }), decor('radarDesk', -12.9, 0, { turn: -Math.PI / 2, size: [4.4, 0.95, 1.1] }), decor('lockers', -15.2, -0.1, { size: [2.4, 1.9, 0.8], turn: -Math.PI / 2 }),
    ...BERTHS.map(([x, z]) => decor('berth', x, z)), decor('curtain', -10.6, -10.8), decor('lockers', -10.6, -7.6, { size: [1.8, 2, 0.7], turn: Math.PI, color: 0xc84a3a }),
    decor('marineEngine', -18.6, -13.4, { size: [3, 2.7, 10.24] }), decor('generator', -17.9, 10.6, { size: [4.7, 2, 2.1] }), decor('generator', -18.4, 15.4, { size: [4.7, 2, 2.1] }), decor('rack', -24.1, 15, { turn: Math.PI / 2, size: [2.8, 1.2, 0.9] }),
    decor('boiler', -27, -4.3, { turn: Math.PI / 2 }), decor('boiler', -27, 4.3, { turn: Math.PI / 2 }), decor('valves', -22.6, -0.3, { size: [1, 1.4, 1.8] }), decor('valves', -16, -8.2, { size: [1.2, 1.5, 1.2] }),
    ...([[-14.2, -16.6, -Math.PI / 2], [-14.2, 16.6, -Math.PI / 2], [-6.8, -16.6, Math.PI / 2], [9.2, -9.8, Math.PI / 2], [-4.8, 16.6, Math.PI / 2]] as const).map(([x, z, turn]) => decor('hatch', x, z, { onWall: true, turn })),
    decor('ropeDrum', 15.3, 15.4), decor('drums', -15.1, 13), decor('stock', -2.6, 16.9, { size: [1.8, 1.2, 1.3], color: 0xa88a5a }), decor('stock', 18.4, 20.1, { size: [1.8, 1.2, 1.4], color: 0x8a7a5a }), decor('cans', -15, -10.4, { size: [1, 1, 2.8], color: 0x6a5a46 }), decor('cans', -5.8, -6.4, { size: [0.8, 1.2, 1.4], color: 0xb8bcbc }), decor('cans', 15.5, 4.2, { size: [0.9, 1.1, 2.4], color: 0x7a3420 }),
    // Caged lamps: amber where passengers went, red below.
    ...([[-13.4, -17.8, Math.PI], [-6.8, -8, Math.PI / 2], [8.8, -15, -Math.PI / 2], [-4.8, -3, Math.PI / 2], [7.4, -1.4, -Math.PI / 2], [8.2, 16.2, Math.PI / 2], [11.6, 9.8, 0], [21.6, 0.2, Math.PI / 2], [12.6, -17.6, Math.PI / 2]] as const).map(([x, z, turn]) => decor('cageLamp', x, z, { y: 2.5, scale: 1.9, onWall: true, turn, color: 0xffc27a })),
    ...([[-21.4, 0.4, Math.PI / 2], [-18, -5.4, -Math.PI / 2], [-14.2, -8, -Math.PI / 2], [-24.8, 8, Math.PI / 2], [-28.8, 0, Math.PI / 2], [-12.2, 12.4, Math.PI / 2], [-7, 17.6, 0], [14.2, 15, Math.PI / 2], [-17.6, 4, Math.PI / 2], [10.4, 0, Math.PI / 2]] as const).map(([x, z, turn]) => decor('cageLamp', x, z, { y: 2.5, scale: 1.9, onWall: true, turn, color: 0xff4a32 })),
  ],
  wards: [
    { id: 'ward-mess', label: 'Mess Hall', position: { x: -0.6, y: 0, z: -7.2 } }, { id: 'ward-boiler', label: 'Boiler Room', position: { x: -26.8, y: 0, z: 0 } }, { id: 'ward-engine', label: 'Lower Engine', position: { x: -21.2, y: 0, z: 13 } },
    { id: 'ward-hold', label: 'Cargo Hold', position: { x: 5, y: 0, z: 17 } }, { id: 'ward-bridge', label: 'Bridge', position: { x: 26.4, y: 0, z: 3.9 } }, { id: 'ward-winch', label: 'Winch Room', position: { x: 21.4, y: 0, z: 17 } },
  ],
  mirrors: [
    { id: 'mirror-sick', position: { x: -7.205, y: 1.7, z: -15.6 }, facing: 'west', width: 1.3, height: 1.9 }, { id: 'mirror-mess', position: { x: 8.795, y: 2.1, z: -7.2 }, facing: 'west', width: 1.8, height: 1.8 }, { id: 'mirror-cameras', position: { x: -14, y: 1.7, z: 4.395 }, facing: 'south', width: 1.4, height: 1.9 },
  ],
  atmosphere: {
    mood: 'Sodium lamps on wet steel, a carpet nobody has crossed since midnight, and the whole ship leaning a little and coming back.',
    fogColor: 0x121b22, fogDensity: 0.0125,
    cues: [
      { id: 'mess-lamps', kind: 'light', position: { x: 1, y: 4.5, z: -12.4 }, color: 0xffcf94, intensity: 0.85, radius: 13, description: 'Mess lamps on the night setting.' },
      { id: 'hold-lamp', kind: 'light', position: { x: 2, y: 4.5, z: 11.4 }, color: 0xffb060, intensity: 0.75, radius: 12, description: 'One sodium lamp over the hold.' },
      { id: 'boiler-glow', kind: 'light', position: { x: -24.4, y: 4, z: 0 }, color: 0xff6a32, intensity: 0.7, radius: 10, description: 'The burners never quite went out.' },
      { id: 'engine-upper-lamp', kind: 'light', position: { x: -20.8, y: 4.5, z: -12 }, color: 0xb8e0c0, intensity: 0.6, radius: 11, description: 'A green tube over the great engine.' },
      { id: 'engine-lower-lamp', kind: 'light', position: { x: -19, y: 4.5, z: 13 }, color: 0xb8e0c0, intensity: 0.55, radius: 11, description: 'A green tube over the generators.' },
      { id: 'bridge-screens', kind: 'light', position: { x: 25, y: 4, z: -0.4 }, color: 0x6fb4ff, intensity: 0.55, radius: 9, description: 'Instruments with nobody reading them.' },
      { id: 'winch-lamp', kind: 'light', position: { x: 18.6, y: 4.5, z: 14.6 }, color: 0xffb060, intensity: 0.55, radius: 11, description: 'A work lamp over the windlass.' },
      { id: 'port-tube', kind: 'light', position: { x: -10.4, y: 4.5, z: -15.4 }, color: 0xc8e4dc, intensity: 0.5, radius: 10, description: 'The sick bay light, left on.' },
      { id: 'sea-ambience', kind: 'ambient', position: { x: 0, y: 2, z: 0 }, color: 0x6e8290, intensity: 0.2, radius: 30, description: 'Swell along the hull and a slow creak.' },
    ],
  },
};
