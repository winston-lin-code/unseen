import { area, block, decor, floor, onto, rise, sign, spawn, stairs, wall, type Solid, type WallStyle } from './kit.js';
import type { GrayboxMap, MapDecor, MapSign } from './types.js';

/*
 * Sterling House: an insurance office cut off by snow on the night of its Christmas party. -z is north.
 *
 *  z=-21 +------+-----------+----------+-----------+--------------+
 *        | snow | GARAGE    | KITCHEN  | PAPER     | COPY ROOM    |
 *        | yard | (dock ->) |          | STORE     |              |
 *  z=-11 |      |           +---- REAR HALL (this whole wing is 0.8 up) --+
 *  z=-8  | cars +-----------+----------+--+--------+  CLAIMS      |
 *        |      | RECEPTION | PROJECTOR|v | BOARD  +--------------+
 *        |   -> | (tree)    | ROOM     |v | ROOM   |  UNDERWRITING|
 *  z=2   |      |           +------ MAIN HALL -----+              |
 *  z=5.4 |      +-----------+----------+--+--------+--------------+
 *        |      | OPEN OFFICE (cubicles,  | PARTY  |  DIRECTOR    |
 *  z=13  |      | supervisor's stand)     | ROOM   +--------------+
 *  z=17  |      +-------------------------+--------+  ARCHIVE     |
 *        |                 side alley (snow)       |              |
 *  z=21  +-----------------------------------------+--------------+
 *
 * Two ways in from the yard: the garage, up the dock into the raised rear hall, and the front doors into
 * the main hall. The two halls run side by side, joined by the projector room, a stair passage and the
 * offices at the far end. Fire doors standing half shut take turns blocking each hall, so neither is one
 * long line of fire, and wired-glass windows with no glass left let you look (and throw) between rooms.
 */
const H = 4.2, UP = 0.8;
const SHELL: WallStyle = { color: 0x7f8686, material: 'concrete', height: H, thickness: 0.4 };
const INNER: WallStyle = { color: 0xccbfa6, material: 'plaster', height: H };
const FIRE: WallStyle = { color: 0x5f3a34, material: 'wood', height: H };
const FENCE: WallStyle = { color: 0x6c4a40, material: 'brick', height: 3, thickness: 0.5, kind: 'cover' };
const HEDGE: WallStyle = { color: 0x35503a, material: 'vegetation', height: 2.4, thickness: 1, kind: 'cover' };
const SCREEN: WallStyle = { color: 0x66737c, material: 'carpet', height: 1.9, thickness: 0.14, kind: 'cover' };

/** The solid part under an interior window; the opening above it is a doorway-sized gap in the wall. */
const sill = (id: string, axis: 'x' | 'z', fixed: number, from: number, to: number, base = 0, color = INNER.color): Solid[] =>
  wall(id, axis, fixed, from, to, [], { color, material: 'plaster', height: base + 1, thickness: 0.35, kind: 'cover' });

/** Cubicle pods: a spine with three bays a side. Letters give each bay: D desk, . cleared out. */
const PODS = [[-13, 8.9, 'DD.', 'D.D'], [-13.6, 13.9, 'D.D', '.DD'], [-5.8, 9.9, '.DD', 'DD.'], [-5.2, 14.4, 'DD.', 'D.D'], [1.6, 8.9, 'D.D', '.DD'], [1.2, 14, '.DD', 'DD.']] as const;
const desks = PODS.flatMap(([x, z, north, south], pod) => [north, south].flatMap((row, side) => [...row].flatMap((c, i) => c === 'D' ? [{ id: `desk-${pod}${side}${i}`, x: x + (i - 1) * 1.6, z: z + (side ? 0.32 : -0.32), turn: side ? 0 : Math.PI }] : [])));
const SHELVES = [[8.6, -17.4], [11.2, -17.4], [13.8, -15.6]] as const;
const CARS = [[-20.6, -10.4, 0x5a2a2c], [-27, -9.6, 0x2f4458], [-27.2, 11.2, 0x5c5a4a], [-20.4, 12.4, 0x31483a]] as const;
const TABLES = [[13.6, 9], [18.6, 10.4], [14.4, 12.6]] as const;
const CABINETS = [[23.6, 16.4], [26.4, 16.4], [25, 19]] as const;

const solids: Solid[] = [
  // --- The plot: a brick wall round a snowed-in yard.
  ...wall('yard-north', 'x', -21.2, -29.6, -17.1, [], FENCE), ...wall('yard-south', 'x', 21.2, -29.6, 21.5, [], FENCE), ...wall('yard-west', 'z', -29.4, -21.4, 21.4, [], FENCE),
  // --- The building.
  ...wall('shell-north', 'x', -21, -17.2, 29.2, [], SHELL), ...wall('shell-east', 'z', 29, -21, 21, [], SHELL), ...wall('shell-southeast', 'x', 21, 21.4, 29.2, [], SHELL),
  ...wall('shell-west', 'z', -17, -21, 17, [[-19, -15.6], [-2.6, 0.4], [9.4, 12]], SHELL), ...wall('shell-south', 'x', 17, -17.2, 21.4, [[-14.4, -11.8], [-9.4, -6.8], [1.6, 4.2], [15.4, 18]], SHELL),
  ...sill('window-front', 'z', -17, 9.4, 12, 0, SHELL.color), ...sill('window-alley-a', 'x', 17, -14.4, -11.8, 0, SHELL.color), ...sill('window-alley-b', 'x', 17, 1.6, 4.2, 0, SHELL.color),
  // --- Rear wing.
  ...wall('garage-east', 'z', -5, -21, -7.8, [[-19.4, -16.8], [-10.9, -8.2]], INNER), ...wall('rear-south', 'x', -7.8, -17, 21.4, [[-15.6, -13], [-3, -0.4], [3.6, 6.2], [8.35, 11.05], [14.6, 17.2]], INNER),
  ...sill('window-projector', 'x', -7.8, -3, -0.4, UP), ...sill('window-board', 'x', -7.8, 14.6, 17.2, UP),
  ...wall('rear-north', 'x', -11.2, -5, 29, [[-3.4, -0.8], [10, 12.6], [17.6, 20.2], [25, 27.6]], INNER),
  ...wall('kitchen-store', 'z', 6.4, -21, -11.2, [[-15, -12.4]], INNER), ...wall('store-copy', 'z', 16, -21, -11.2, [[-19.6, -17]], INNER),
  // --- Middle rooms between the halls.
  ...wall('reception-east', 'z', -5, -7.8, 2, [[-6.9, -4.3]], INNER), ...sill('window-reception', 'z', -5, -6.9, -4.3, UP),
  ...wall('main-north', 'x', 2, -5, 21.4, [[-3.8, -1.2], [0.45, 2.55], [8.35, 11.05], [12.8, 15.4], [17.6, 20.2]], INNER), ...sill('window-hall', 'x', 2, 12.8, 15.4),
  ...wall('projector-east', 'z', 8, -7.8, 2, [[-3, -0.4]], INNER), ...wall('board-west', 'z', 11.4, -7.8, 2, [[-5.6, -3]], INNER),
  // --- Front rooms.
  ...wall('main-south', 'x', 5.4, -17, 29, [[-15.6, -13], [-3.6, -1], [0.6, 3.2], [6, 8.6], [12.8, 15.4], [17.4, 20], [25.4, 28]], INNER), ...sill('window-office', 'x', 5.4, 0.6, 3.2), ...sill('window-party', 'x', 5.4, 17.4, 20),
  ...wall('office-party', 'z', 11, 5.4, 17, [[13.6, 16.2]], INNER),
  // --- The managers' end.
  ...wall('far-west', 'z', 21.4, -11.2, 21, [[-11, -8.2], [-2.6, 0], [2.4, 5], [9, 11.6], [17.8, 20.4]], INNER),
  ...wall('claims-south', 'x', -4, 21.4, 29, [[23, 25.6]], INNER), ...wall('archive-north', 'x', 13, 21.4, 29, [[22.6, 25.2]], INNER),
  // Fire doors standing half shut: one side of the hall, then the other.
  ...wall('fire-main-a', 'z', -4.8, 2, 3.5, [], FIRE), ...wall('fire-main-b', 'z', 0, 3.9, 5.4, [], FIRE), ...wall('fire-main-c', 'z', 5, 2, 3.5, [], FIRE), ...wall('fire-main-d', 'z', 11.8, 3.9, 5.4, [], FIRE), ...wall('fire-main-e', 'z', 16.4, 2, 3.5, [], FIRE),
  ...wall('fire-rear-a', 'z', 0.6, -9.3, -7.8, [], FIRE), ...wall('fire-rear-b', 'z', 7.4, -11.2, -9.7, [], FIRE), ...wall('fire-rear-c', 'z', 13.4, -9.3, -7.8, [], FIRE),

  // --- Yard and alley.
  ...wall('yard-hedge-a', 'x', -14, -29.2, -24.6, [], HEDGE), ...wall('yard-hedge-b', 'x', -6, -25.4, -20.4, [], HEDGE), ...wall('yard-hedge-c', 'x', 6.4, -29.2, -25, [], HEDGE), ...wall('yard-hedge-d', 'x', 7, -21.8, -17.3, [], HEDGE), ...wall('yard-hedge-e', 'x', 15.8, -26.4, -21.6, [], HEDGE),
  ...CARS.map(([x, z, c], i) => block(`parked-car-${i}`, 'landmark', x, z, 1.9, 4.4, 1.5, c, 'metal')), block('gate-hut', 'landmark', -24.6, 1.8, 2, 2, 2.6, 0x55626a, 'wood'),
  ...wall('alley-baffle-a', 'z', -10.6, 17, 19, [], FENCE), ...wall('alley-baffle-b', 'z', -2.6, 19.3, 21.2, [], FENCE), ...wall('alley-baffle-c', 'z', 6, 17, 19, [], FENCE), ...wall('alley-baffle-d', 'z', 13.6, 19.3, 21.2, [], FENCE),
  block('alley-skip', 'cover', 1.4, 20, 2.8, 1.5, 1.3, 0x3d5a46, 'metal'), block('alley-bins', 'cover', -5, 17.9, 1.8, 0.9, 1.2, 0x33383a, 'metal'), block('alley-crates', 'cover', 18.9, 20.1, 1.6, 1.4, 1.5, 0x7a6040, 'wood'),
  // --- Garage: the delivery van that never left, racking, and the dock.
  block('delivery-van', 'landmark', -13.4, -17.8, 4.8, 2.3, 2.9, 0x8a8578, 'metal'), block('garage-rack', 'cover', -13.6, -11.6, 3.4, 0.9, 2.4, 0x4e6272, 'metal'), block('garage-drums', 'cover', -16, -13.6, 1.2, 1.2, 1.1, 0x9a6a24, 'metal'),
  ...onto(UP, block('dock-pallets', 'cover', -6.2, -14.4, 1.5, 1.7, 1.7, 0x7a6040, 'wood')),
  // --- Kitchen, paper store, copy room.
  ...onto(UP, block('kitchen-counter', 'cover', 0.6, -20.2, 4.8, 0.9, 0.95, 0x8f9a94, 'wood'), block('kitchen-island', 'cover', 0.2, -15.6, 3, 1.4, 0.95, 0xa89878, 'wood'), block('kitchen-fridge', 'cover', 5.4, -18.8, 1, 1.2, 2, 0xb8bcb4, 'metal'), block('kitchen-table', 'cover', -2.8, -17.4, 1.5, 1.5, 0.8, 0xb9a88a, 'wood'),
    ...SHELVES.map(([x, z], i) => block(`paper-shelf-${i}`, 'cover', x, z, 0.9, 4, 2.3, 0x5c5a52, 'wood')), block('paper-pallet', 'cover', 14.4, -12.6, 1.5, 1.3, 1.1, 0xb8b2a0, 'wood'),
    block('copier-a', 'cover', 18.4, -16, 1.5, 0.9, 1.1, 0x9a9e98, 'metal'), block('copier-b', 'cover', 21.4, -16, 1.5, 0.9, 1.1, 0x9a9e98, 'metal'), block('post-rack', 'cover', 24, -14.6, 0.9, 3.4, 2.2, 0x6e5a44, 'wood'), block('sorting-table', 'cover', 20.8, -19.4, 3, 1.3, 0.95, 0x8a7a5c, 'wood'), block('server-rack', 'cover', 27.8, -16.6, 1.1, 1.8, 2.1, 0x23282c, 'metal'),
    block('hall-cabinets', 'cover', 3, -10.6, 1.7, 0.7, 1.4, 0x6a7470, 'metal'), block('hall-copier', 'cover', 16.4, -10.5, 1.5, 0.9, 1.1, 0x9a9e98, 'metal')),
  // --- Reception: desk, a wall behind it, the tree.
  ...wall('reception-screen', 'z', -9.2, -4, 0.9, [], { ...FIRE, color: 0x4a3426 }), block('reception-desk', 'cover', -11, -1.5, 1.2, 3.4, 1.15, 0x4e3324, 'wood'),
  { ...block('reception-tree', 'landmark', -14.9, 3, 1.5, 1.5, 3.2, 0x2c4a34, 'vegetation') }, block('reception-sofa-a', 'cover', -15.6, -5.6, 1.1, 2.7, 0.9, 0x39505c, 'wood'), block('reception-sofa-b', 'cover', -7, -2.4, 1.1, 2.7, 0.9, 0x39505c, 'wood'), block('reception-planter', 'cover', -8.6, 3.2, 1.6, 1.6, 0.8, 0x6a6a62, 'concrete'),
  // --- Projector room: a raised back row and chairs facing the screen.
  ...onto(UP, block('projector-stand', 'landmark', 2, -5.8, 1.1, 1.1, 1.05, 0x3e4448, 'metal')), block('chairs-a', 'cover', 1.6, -2.4, 3, 0.8, 0.95, 0x3f5566, 'wood'), block('chairs-b', 'cover', 5, -0.4, 2.6, 0.8, 0.95, 0x3f5566, 'wood'), block('chairs-c', 'cover', -1.8, -0.7, 1.6, 0.8, 0.95, 0x3f5566, 'wood'),
  // --- Boardroom: a long table and a coat stand's worth of screens.
  block('board-table', 'cover', 16.6, -3, 5.4, 1.7, 0.8, 0x5a3626, 'wood'), block('board-cabinet', 'cover', 13.2, 0.2, 1.2, 1.8, 2, 0x4e3324, 'wood'),
  // --- Main hall.
  block('hall-cooler', 'cover', -2.6, 4.9, 0.6, 0.6, 1.4, 0xb8c4c8, 'plaster'), block('hall-lockers', 'cover', 9.8, 4.8, 1.7, 0.7, 1.9, 0x5f7078, 'metal'), block('hall-bench', 'cover', 18.6, 4.8, 1.8, 0.7, 0.8, 0x5a4632, 'wood'),
  // --- Open office.
  ...PODS.flatMap(([x, z], pod) => [...wall(`pod-${pod}-spine`, 'x', z, x - 2.4, x + 2.4, [], SCREEN), ...[-2.4, -0.8, 0.8, 2.4].flatMap((o, i) => wall(`pod-${pod}-rib-${i}`, 'z', x + o, z - 1.35, z + 1.35, [], { ...SCREEN, height: i % 3 ? 1.45 : 1.9 }))]),
  ...desks.map(d => block(d.id, 'cover', d.x, d.z, 1.5, 0.75, 0.76, 0x9a8f78, 'wood')),
  block('office-column-a', 'cover', -9.4, 11.8, 0.9, 0.9, H, 0x8a8c84, 'concrete'), block('office-column-b', 'cover', -1.9, 11.9, 0.9, 0.9, H, 0x8a8c84, 'concrete'), block('office-files-a', 'cover', -16.2, 7, 0.7, 1.6, 1.4, 0x6a7470, 'metal'), block('office-files-b', 'cover', -9.3, 6.4, 1.6, 0.7, 1.9, 0x6a7470, 'metal'), block('office-copier', 'cover', 5.6, 16.1, 1.5, 0.9, 1.1, 0x9a9e98, 'metal'),
  ...onto(1, block('supervisor-desk', 'cover', 8.6, 10.6, 1, 2, 0.8, 0x5a3626, 'wood'), ...wall('supervisor-rail', 'z', 6.3, 8.4, 13, [[10, 11.8]], { color: 0x6a6f70, material: 'metal', height: 0.95, thickness: 0.2, kind: 'cover' })),
  // --- Party room: what is left of the evening.
  block('party-buffet', 'cover', 12, 9.6, 1.1, 2.7, 0.9, 0xd8d4cc, 'wood'), block('party-backdrop', 'cover', 17, 14.2, 2.8, 0.4, 2.4, 0x7a2430, 'wood'), block('party-bar', 'cover', 20.3, 14.6, 1.1, 2.7, 1.1, 0x5a3626, 'wood'),
  ...TABLES.map(([x, z], i) => block(`party-table-${i}`, 'cover', x, z, 1.5, 1.5, 0.8, 0xb9a88a, 'wood')),
  // --- Managers.
  ...onto(UP, block('claims-desk', 'cover', 26.4, -7.4, 1, 2.2, 0.78, 0x5a3626, 'wood'), block('claims-files', 'cover', 22.4, -5, 1.6, 0.7, 1.9, 0x6a7470, 'metal'), ...wall('claims-screen', 'x', -7, 22.3, 24.7, [], SCREEN), block('claims-desk-b', 'cover', 23.5, -6.68, 1.5, 0.75, 0.76, 0x9a8f78, 'wood')),
  block('underwriting-desk', 'cover', 26, 0.6, 2.2, 1, 0.78, 0x5a3626, 'wood'), block('underwriting-files', 'cover', 23.2, 3.6, 0.7, 1.7, 1.9, 0x6a7470, 'metal'),
  block('director-desk', 'cover', 25.6, 9.4, 1.2, 2.8, 0.8, 0x4a2c1c, 'wood'), block('director-safe', 'landmark', 28, 11.8, 1.2, 1.2, 1.5, 0x2c3434, 'metal'), block('director-bookcase', 'cover', 23, 6.8, 2, 0.8, 2.3, 0x4a2c1c, 'wood'),
  ...CABINETS.map(([x, z], i) => block(`archive-rack-${i}`, 'cover', x, z, i === 2 ? 3 : 0.9, i === 2 ? 0.9 : 3, 2.2, 0x6a7470, 'metal')),
];
for (const id of ['parked-car-0', 'parked-car-1', 'parked-car-2', 'parked-car-3', 'gate-hut', 'chairs-a', 'chairs-b', 'chairs-c', 'delivery-van', 'reception-tree']) solids.find(s => s.box.id === id)!.box.hidden = true;

/** Every interior window: [x, z, turn, height of the opening]. */
const WINDOWS = [[-17, 10.7, Math.PI / 2, 2], [-13.1, 17, 0, 2], [2.9, 17, 0, 2], [-1.7, -7.8, 0, 1.2], [15.9, -7.8, 0, 1.2], [-5, -5.6, Math.PI / 2, 1.2], [14.1, 2, 0, 2], [1.9, 5.4, 0, 2], [18.7, 5.4, 0, 2]] as const;
/** Door leaves standing open: [x, z of the hinge, turn]. */
const leaf = (x: number, z: number, turn: number): MapDecor => decor('door', x, z, { turn, color: 0x6a6450 });
const plates: MapSign[] = ([['101', -15.8, 5.6, 'north'], ['104', 8.8, 5.2, 'south'], ['106', 12.6, 5.2, 'south'], ['107', 8.2, -0.2, 'east'], ['108', 17.4, 2.2, 'north'], ['112', 21.2, 2.2, 'west'], ['114', 21.2, 8.8, 'west']] as const)
  .map(([n, x, z, facing]) => sign(`plate-${n}`, n, x, 1.75, z, facing, 0.42, 'plate', 0xd8d8cc));

export const sterlingHouseMap: GrayboxMap = {
  id: 'sterling-house',
  name: 'Sterling House',
  inspiration: 'Provincial insurance offices of the early 1990s on the night of the Christmas party, with the snow already over the doorstep.',
  fidelityNote: 'The floor flow (snowy yard, garage and front way in, two parallel halls, open office, projector room, offices at the far end) is modelled on the classic Counter-Strike map Office. Sizes, cover, heights, art, props, names and wording are original; nothing is copied from that game\'s files.',
  bounds: { minX: -30, maxX: 30, minZ: -22, maxZ: 22 },
  floors: [
    floor('snow-yard', -29.4, -17, -21.2, 21.2, 0xc4d0de, 'vegetation', { openSky: true }), floor('snow-alley', -17, 21.4, 17, 21.2, 0xc4d0de, 'vegetation', { openSky: true }),
    floor('garage-floor', -17, -5, -21, -7.8, 0x70746f, 'concrete'),
    floor('kitchen-tiles', -5, 6.4, -21, -11.2, 0xa8b0a4, 'tile'), floor('paper-floor', 6.4, 16, -21, -11.2, 0x8a8a80, 'concrete'), floor('copy-floor', 16, 29, -21, -11.2, 0x8c9490, 'tile'),
    floor('rear-hall', -5, 21.4, -11.2, -7.8, 0x7a5a5c, 'carpet'), floor('claims-carpet', 21.4, 29, -11.2, -4, 0x7a6a50, 'carpet'),
    floor('reception-tiles', -17, -5, -7.8, 5.4, 0xa09a8c, 'tile'), floor('projector-carpet', -5, 8, -7.8, 2, 0x46586c, 'carpet'), floor('stair-passage', 8, 11.4, -7.8, 2, 0x8c9490, 'tile'), floor('board-carpet', 11.4, 21.4, -7.8, 2, 0x4f6a5c, 'carpet'),
    floor('main-hall', -5, 21.4, 2, 5.4, 0x8c9490, 'tile'), floor('office-carpet', -17, 11, 5.4, 17, 0x647480, 'carpet'), floor('party-boards', 11, 21.4, 5.4, 17, 0x9a7a50, 'wood'),
    floor('underwriting-carpet', 21.4, 29, -4, 5.4, 0x7a6a50, 'carpet'), floor('director-boards', 21.4, 29, 5.4, 13, 0x6e4a30, 'wood'), floor('archive-floor', 21.4, 29, 13, 21, 0x7a7c74, 'concrete'),
  ],
  geometry: solids.map(s => s.box),
  collisions: solids.map(s => s.collision),
  rises: [
    rise('dock', -9.4, -5, -21, -7.8, UP, 0x8a8c86, 'concrete'), stairs('dock-steps', -10.8, -9.4, -11.6, -9, 'east', UP, 0x7a7c78, 'concrete'), stairs('dock-steps-north', -10.8, -9.4, -20.8, -19.6, 'east', UP, 0x7a7c78, 'concrete'),
    rise('rear-hall-floor', -5, 21.4, -11.2, -7.8, UP, 0x7a5a5c, 'carpet'), rise('kitchen-floor', -5, 6.4, -21, -11.2, UP, 0xa8b0a4, 'tile'), rise('paper-store-floor', 6.4, 16, -21, -11.2, UP, 0x8a8a80, 'concrete'), rise('copy-room-floor', 16, 29, -21, -11.2, UP, 0x8c9490, 'tile'), rise('claims-floor', 21.4, 29, -11.2, -4, UP, 0x7a6a50, 'carpet'),
    stairs('claims-steps', 22.9, 25.7, -4, -2.6, 'north', UP, 0x6a5a48, 'wood'), stairs('passage-steps', 8, 11.4, -7.8, -6.3, 'north', UP, 0x7a7c78, 'concrete'),
    rise('projector-stage', -5, 8, -7.8, -4.4, UP, 0x46586c, 'carpet'), stairs('projector-steps-west', -4.6, -2, -4.4, -3, 'north', UP, 0x3a4654, 'wood'), stairs('projector-steps-east', 5, 7.6, -4.4, -3, 'north', UP, 0x3a4654, 'wood'),
    rise('supervisor-stand', 6.2, 10.8, 8.3, 13, 1, 0x5a4a3c, 'wood'), stairs('supervisor-steps-west', 4.9, 6.2, 10, 11.8, 'east', 1, 0x4e4034, 'wood'), stairs('supervisor-steps-south', 7.4, 10, 13, 14.4, 'north', 1, 0x4e4034, 'wood'),
  ],
  machine: { id: 'slide-projector', label: 'slide projector', position: { x: 3.6, y: 0, z: -5.7 }, center: { x: 2.6, y: 3.6, z: -1.6 }, radius: 17, color: 0xcfe0ff },
  spawns: [
    spawn('archive', 'entity', 27.7, 19.4), spawn('yard-north', 'entity', -26.6, -18.4), spawn('copy-corner', 'entity', 27.4, -19.4),
    spawn('front-path', 'human', -21.6, -1), spawn('garage-door', 'human', -11.4, -13.6), spawn('kitchen', 'human', -2.6, -13.2), spawn('paper-store', 'human', 12.6, -13.4),
    spawn('reception', 'human', -12.6, 3.4), spawn('main-hall', 'human', 7, 3.6), spawn('boardroom', 'human', 19.6, 0.2), spawn('office-west', 'human', -9.4, 9.8), spawn('office-east', 'human', 4.9, 7), spawn('party-room', 'human', 16.4, 7),
    spawn('director', 'human', 23.6, 9.6), spawn('underwriting', 'human', 27.4, -2.4), spawn('yard-south', 'either', -24, 19), spawn('alley-east', 'either', 15.6, 18.6), spawn('rear-hall-east', 'either', 19, -8.8), spawn('alley-west', 'either', -14.6, 19.4), spawn('projector-floor', 'either', -3.2, -2.2),
  ],
  labels: [
    area('area-garage', 'Garage', -12, -8, 'south'), area('area-kitchen', 'Kitchen', 1.6, -11.4, 'south'), area('area-paper', 'Paper store', 11.4, -11.4, 'south'), area('area-copy', 'Copy room', 22.6, -11.4, 'south'),
    area('area-rear-hall', 'Rear hall', 9.2, -11, 'north'), area('area-reception', 'Reception', -10.6, -7.6, 'north'), area('area-projector', 'Projector room', 0.2, 1.8, 'south'), area('area-board', 'Boardroom', 16.4, 1.8, 'south'),
    area('area-main-hall', 'Main hall', 3, 2.2, 'north'), area('area-office', 'Open office', -8, 5.6, 'north'), area('area-party', 'Party room', 12.4, 16.8, 'south'), area('area-claims', 'Claims', 28.8, -9.6, 'west'), area('area-underwriting', 'Underwriting', 28.8, 3.6, 'west'), area('area-director', 'Director', 28.8, 7, 'west'), area('area-archive', 'Archive', 21.6, 15, 'east'), area('area-yard', 'Yard', -17.2, 3, 'west'),
  ],
  signs: [
    ...plates,
    sign('sign-front', 'Sterling House Assurance', -17.23, 3.6, -1.1, 'west', 4.6, 'painted', 0xe8dcb0),
    sign('sign-motto', 'You are covered.', -9.4, 2.5, -1.5, 'west', 2.8, 'painted', 0xd8c890),

  ],
  decor: [
    ...CARS.map(([x, z, color], i) => decor('snowCar', x, z, { color, turn: i % 2 ? Math.PI : 0 })), decor('gateHut', -24.6, 1.8, { turn: Math.PI / 2 }), decor('boxTruck', -13.4, -17.8, { turn: Math.PI }), decor('christmasTree', -14.9, 3), decor('giftPile', -13.4, 4.4), decor('giftPile', -16.1, 1.8, { turn: 2 }),
    decor('yardLamp', -18.6, 4.4, { turn: -Math.PI / 2 }), decor('yardLamp', -28.4, -16.6, { turn: Math.PI / 2 }), decor('yardLamp', -9.6, 20.6, { turn: Math.PI }), decor('snowman', -22.6, 8.6, { turn: 2.2 }), decor('snowman', 9.4, 20, { turn: -2.4, scale: 0.85 }),
    ...desks.map(d => decor('officeDesk', d.x, d.z, { turn: d.turn })),
    decor('officeDesk', 8.6, 10.6, { turn: Math.PI / 2 }), decor('officeDesk', 26.4, -7.4, { turn: -Math.PI / 2 }), decor('officeDesk', 23.5, -6.68), decor('officeDesk', 26, 0.6), decor('officeDesk', 25.6, 9.4, { turn: Math.PI / 2, color: 0x4a2c1c }),
    ...([[18.4, -16, 0], [21.4, -16, 0], [16.4, -10.5, 0], [5.6, 16.1, Math.PI]] as const).map(([x, z, turn]) => decor('copier', x, z, { turn })),
    ...([[3, -10.6, 0, 1.7, 1.4], [-16.2, 7, Math.PI / 2, 1.6, 1.4], [-9.3, 6.4, 0, 1.6, 1.9], [22.4, -5, Math.PI, 1.6, 1.9], [23.2, 3.6, Math.PI / 2, 1.7, 1.9], [9.8, 4.8, Math.PI, 1.7, 1.9]] as const).map(([x, z, turn, w, h]) => decor('fileCabinets', x, z, { turn, size: [w, h, 0.7] })),
    ...SHELVES.map(([x, z]) => decor('stock', x, z, { size: [0.9, 2.3, 4 * 1.6 + 0.3], color: 0xd8d2be })), ...CABINETS.map(([x, z], i) => decor('stock', x, z, { size: i === 2 ? [5.1, 2.2, 0.9] : [0.9, 2.2, 5.1], color: 0x9a7a4a })), decor('stock', 24, -14.6, { size: [0.9, 2.2, 5.74], color: 0xd8d2be }), decor('stock', -13.6, -11.6, { size: [5.74, 2.4, 0.9], color: 0x8a7a5a }), decor('stock', 23, 6.8, { size: [3.5, 2.3, 0.8], color: 0x5a3a2a }),
    decor('projector', 2, -5.8), decor('projectorScreen', 3.6, 1.8, { turn: Math.PI, onWall: true }), decor('chairRow', 1.6, -2.4, { size: [5.1, 0.95, 0.8] }), decor('chairRow', 5, -0.4, { size: [4.46, 0.95, 0.8] }), decor('chairRow', -1.8, -0.7, { size: [1.6, 0.95, 0.8] }),
    decor('boardTable', 16.6, -3, { size: [8.64, 0.8, 1.7] }), decor('whiteboard', 21.2, -5.6, { turn: -Math.PI / 2, onWall: true }), decor('whiteboard', -16.8, 14.6, { turn: Math.PI / 2, onWall: true }), decor('waterCooler', -2.6, 4.9, { turn: Math.PI }),
    decor('vending', 5.4, -12, { turn: Math.PI }), decor('cans', 0.6, -20.2, { size: [4.8, 0.95, 0.9], color: 0xc8c4b4 }), decor('cans', 0.2, -15.6, { size: [3, 0.95, 1.4], color: 0xc8c4b4 }), decor('tableSet', -2.8, -17.4, { size: [1.5, 0.8, 1.5] }),
    ...TABLES.map(([x, z], i) => decor('tableSet', x, z, { size: [1.5, 0.8, 1.5], color: [0xa8382c, 0x2f6a4a, 0xd8cfb8][i] })), decor('buffet', 12, 9.6, { turn: Math.PI / 2, size: [4.62, 0.9, 1.1] }), decor('bottles', 20.3, 14.6, { y: 1.1, turn: -Math.PI / 2, scale: 0.8 }), decor('santaThrone', 17, 13.4, { turn: Math.PI }),
    ...([[11.2, 5.6, 21.2, 16.8], [21.2, 5.6, 11.2, 16.8], [16.2, 5.6, 16.2, 16.8], [-4.6, 2.2, 0, 5.2], [5, 2.2, 11.4, 5.2], [-12, 5.6, -6, 16.8], [2, 5.6, -4, 16.8]] as const).map(([x, z, tx, tz]) => decor('streamer', x, z, { y: 3.95, to: { x: tx, z: tz } })),
    decor('lights', -16.8, -7.6, { y: 3.9, to: { x: -5.2, z: 1.8 } }), decor('lights', -29, -1, { y: 3, to: { x: -17.2, z: -1 } }),
    ...([[-9.2, 9.2, 5], [-9.2, 14, 5], [1, 11.8, 6]] as const).map(([x, z, n]) => decor('deadTubes', x, z, { y: H - 0.03, size: [n, 0, 3] })), decor('deadTubes', 8.2, 3.7, { y: H - 0.03, size: [9, 0, 1] }), decor('deadTubes', 8.2, -9.5, { y: H - 0.03 - UP, size: [9, 0, 1] }), decor('deadTubes', 16.4, -2.9, { y: H - 0.03, size: [3, 0, 2] }),
    decor('palm', -8.6, 3.2, { y: 0.8 }), decor('palm', 20.6, 6.2), decor('palm', 28.2, 6.2),
    ...WINDOWS.map(([x, z, turn, h]) => decor('brokenWindow', x, z, { y: 1, turn, size: [3.84, h, 0] })),
    leaf(-15.6, 5.4, -0.9), leaf(-3.6, 5.4, -1), leaf(6, 5.4, -0.8), leaf(12.8, 5.4, -1.2), leaf(17.6, 2, 1), leaf(-3.8, 2, 0.9), leaf(21.4, 9, -Math.PI / 2 + 0.9), leaf(22.6, 13, -1), leaf(25.4, 5.4, -0.9), leaf(-3.4, -11.2, 1), leaf(10, -11.2, 1.1), leaf(17.6, -11.2, 0.9), leaf(3.6, -7.8, -1),
    ...([[-5.2, -1, -Math.PI / 2, 0], [-16.8, -6.6, Math.PI / 2, 0], [6.4, 2.2, 0, 0], [16.4, 5.2, Math.PI, 0], [11.2, 15.9, Math.PI / 2, 0], [21.6, -7, Math.PI / 2, UP], [6.6, -11, 0, UP], [28.8, 1.4, -Math.PI / 2, 0], [10.8, 7, -Math.PI / 2, 0]] as const).map(([x, z, turn, y]) => decor('poster', x, z, { turn, y, onWall: true })),
  ],
  wards: [
    { id: 'ward-car-park', label: 'Car Park', position: { x: -24, y: 0, z: 11 } },
    { id: 'ward-loading-dock', label: 'Loading Dock', position: { x: -7.3, y: 0, z: -17.6 } },
    { id: 'ward-cubicles', label: 'Cubicles', position: { x: -1.8, y: 0, z: 9.4 } },
    { id: 'ward-copy-room', label: 'Copy Room', position: { x: 21.4, y: 0, z: -13.6 } },
    { id: 'ward-party-room', label: 'Party Room', position: { x: 16.6, y: 0, z: 11.4 } },
  ],
  mirrors: [
    { id: 'mirror-reception', position: { x: -16.795, y: 2.1, z: -3.6 }, facing: 'east', width: 1.2, height: 1.9 },
    { id: 'mirror-party', position: { x: 21.205, y: 2, z: 7.4 }, facing: 'west', width: 1.4, height: 1.9 },
    { id: 'mirror-kitchen', position: { x: -4.785, y: 2.4, z: -13.8 }, facing: 'east', width: 1, height: 1.6 },
  ],
  atmosphere: {
    mood: 'Dead tubes over empty desks, one slide still on the screen, and paper streamers nobody took down.',
    fogColor: 0x182026, fogDensity: 0.0118,
    cues: [
      { id: 'projector-tube', kind: 'light', position: { x: 1.4, y: 4.1, z: -3.6 }, color: 0xa9c4ff, intensity: 0.8, radius: 10, description: 'One cold tube over the chairs; the last slide does the rest.' },
      { id: 'reception-tree-glow', kind: 'light', position: { x: -13.6, y: 4, z: 1.6 }, color: 0xffb26a, intensity: 1, radius: 12, description: 'The office tree, still plugged in.' },
      { id: 'yard-lamp-front', kind: 'light', position: { x: -19.4, y: 4.9, z: 4.4 }, color: 0xffc27e, intensity: 0.85, radius: 14, description: 'A sodium lamp over the parked cars.' },
      { id: 'party-bulbs', kind: 'light', position: { x: 16.4, y: 4, z: 10.6 }, color: 0xff9a5a, intensity: 0.92, radius: 11, description: 'Party lights over cold food.' },
      { id: 'office-tube', kind: 'light', position: { x: -9.2, y: 4.1, z: 11.6 }, color: 0xcfe6dc, intensity: 0.95, radius: 12, description: 'The one tube still working over the desks.' },
      { id: 'copy-room-tube', kind: 'light', position: { x: 20.6, y: 4.1, z: -14 }, color: 0xbfe8c8, intensity: 0.5, radius: 10, description: 'A greenish tube over the copiers.' },
      { id: 'dock-lamp', kind: 'light', position: { x: -8.8, y: 4.1, z: -13 }, color: 0xffb060, intensity: 0.48, radius: 10, description: 'A caged lamp over the dock.' },
      { id: 'rear-hall-tube', kind: 'light', position: { x: 9.7, y: 4.1, z: -8.6 }, color: 0xc4dcd8, intensity: 0.42, radius: 9, description: 'A hall tube.' },
      { id: 'yard-lamp-north', kind: 'light', position: { x: -27.6, y: 4.9, z: -16.6 }, color: 0xffc27e, intensity: 0.45, radius: 12, description: 'The far yard lamp.' },
      { id: 'office-ambience', kind: 'ambient', position: { x: 0, y: 2, z: 0 }, color: 0x8a9a9c, intensity: 0.2, radius: 30, description: 'Ventilation, wind at the windows, a telephone two rooms away.' },
    ],
  },
};
