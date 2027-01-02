import { area, block, decor, floor, maze, onto, rise, sign, spawn, stairs, trim, wall, type Solid, type WallStyle } from './kit.js';
import type { GrayboxMap, MapDecor, MapSign } from './types.js';

/*
 * The Grand Aspen: a mountain hotel shut for the winter, with its hedge maze. -z is north.
 *
 *  z=-21 +-----------------------------+------------------+----------+  ~~~~~~~~~~~~~~~~~~~
 *        |A| K1 | rooms | rooms | K2   | KITCHEN          | COLD     |  ~  HEDGE MAZE     ~
 *        |A| the|  back to back | the  |                  | STORE  ->|->~  under open sky,~
 *        |A| cor|               | cor  +---- z=-10 -------+----------+  ~  snow on the    ~
 *        |A| rid+-- cross hall -+ rid  | GREAT LOUNGE (fire, desk)   |->~  ground, a      ~
 *        |A| or |               | or   +---- z=7 --------------------+  ~  frozen fountain~
 *        |A|    | rooms | rooms |      | AMBER BALLROOM (bar, stage) |->~  in the middle  ~
 *  z=21  +-----------------------------+-----------------------------+  ~~~~~~~~~~~~~~~~~~~
 *
 * The guest wing is two long carpeted corridors joined at both ends and in the middle; some rooms have
 * adjoining doors, so a corridor is never the only way. Three doors lead out to the maze.
 *
 * The bandstand at the heart of the maze is the one place that sees over the hedges: hard to reach,
 * worth holding, and a flame lit there shows from the whole garden.
 */
const H = 4.4;
const PAPER: WallStyle = { color: 0x8a6a3e, material: 'plaster', height: H };
const HALL: WallStyle = { color: 0x7a4a34, material: 'wood', height: H };
const TILED: WallStyle = { color: 0x8c9690, material: 'tile', height: H };
const LOG: WallStyle = { color: 0x5a4434, material: 'wood', height: H, thickness: 0.4 };
const HEDGE: WallStyle = { color: 0x35503a, material: 'vegetation', height: 2.9, thickness: 0.9, kind: 'cover' };

/** Guest room doors: [corridor x, side the door faces, z of the doorway start, room number]. */
const DOOR = 2.5;
const westRooms = [-19, -10.4, -1.25, 7.2, 15.6];
const northRooms = [-15.4, -6.2], southRooms = [3.4, 12.6];
const doorsFor = (starts: number[]) => starts.map(z => [z, z + DOOR] as const);

const solids: Solid[] = [
  ...wall('shell-north', 'x', -21, -29.2, 10.2, [], LOG), ...wall('shell-south', 'x', 21, -29.2, 10.2, [], LOG),
  ...wall('shell-west', 'z', -29, -20.8, 20.8, [], LOG),
  ...wall('maze-front', 'z', 10, -20.8, 20.8, [[-15, -12.2], [-1.6, 1.4], [15.4, 18.2]], LOG),

  // West rooms, five in a row off the first corridor.
  ...wall('west-rooms', 'z', -23.4, -20.8, 20.8, doorsFor(westRooms), PAPER),
  ...wall('west-1', 'x', -12.8, -28.8, -23.575, [[-28.2, -25.8]], PAPER), ...wall('west-2', 'x', -4.6, -28.8, -23.575, [], PAPER),
  ...wall('west-3', 'x', 4.6, -28.8, -23.575, [[-28.2, -25.8]], PAPER), ...wall('west-4', 'x', 12.8, -28.8, -23.575, [[-26.6, -24.2]], PAPER),
  // Two blocks of back-to-back rooms between the corridors.
  ...(['north', 'south'] as const).flatMap((side, i) => {
    const [z0, z1] = i ? [1.8, 17.6] : [-17.6, -1.8], mid = i ? 9.7 : -9.7, starts = i ? southRooms : northRooms;
    return [
      ...wall(`${side}-inner-west`, 'z', -20, z0 - 0.175, z1 + 0.175, doorsFor(starts), PAPER),
      ...wall(`${side}-inner-east`, 'z', -11.4, z0 - 0.175, z1 + 0.175, doorsFor(starts.map(z => z + 0.4)), PAPER),
      ...wall(`${side}-end-a`, 'x', z0, -19.825, -11.575, [], PAPER), ...wall(`${side}-end-b`, 'x', z1, -19.825, -11.575, [], PAPER),
      ...wall(`${side}-spine`, 'z', -15.7, z0 + 0.175, z1 - 0.175, i ? [[3.95, 6.05], [13.6, 16]] : [[-8.4, -6]], PAPER),
      ...wall(`${side}-split`, 'x', mid, -19.825, -11.575, [i ? [-19.3, -16.9] : [-14.6, -12.2]], PAPER),
    ];
  }),
  // The second corridor meets the public rooms.
  ...wall('public-west', 'z', -8, -20.8, 20.8, [[-16.4, -13.8], [-1.6, 1.4], [11.2, 13.8]], HALL),
  ...wall('kitchen-south', 'x', -10, -7.825, 9.8, [[-5.4, -2.8], [5.4, 8]], HALL),
  ...wall('cold-store', 'z', 3.4, -20.8, -10.175, [[-19.4, -16.8]], TILED),
  ...wall('ballroom-north', 'x', 7, -7.825, 9.8, [[-6, -3.4], [4.6, 7.2]], HALL),

  // --- Hedge maze: outer hedge, then four by eleven cells with a clearing.
  ...wall('hedge-north', 'x', -21, 10.2, 29.45, [], HEDGE), ...wall('hedge-south', 'x', 21, 10.2, 29.45, [], HEDGE), ...wall('hedge-east', 'z', 29, -21.2, 21.2, [], HEDGE),
  ...maze({
    id: 'hedge', minX: 13.6, minZ: -17.4, cols: 4, rows: 9, cellX: 3.86, cellZ: 3.866, seed: 217, style: HEDGE,
    clear: [[1, 4], [2, 4], [1, 5], [2, 5]], gates: [['west', 1], ['west', 4], ['west', 7], ['north', 2], ['south', 1], ['south', 3]],
  }).filter(s => !s.box.id.startsWith('hedge-z4')),
  block('maze-statue', 'landmark', 21.3, 5, 1.2, 1.2, 0.7, 0x8d979c, 'concrete'),
  // Fire doors propped half open: the corridors keep their length but lose the end-to-end shot.
  ...wall('fire-door-a', 'x', -13.6, -23.2, -21.9, [], HALL), ...wall('fire-door-b', 'x', 5.6, -21.6, -20.2, [], HALL), ...wall('fire-door-c', 'x', -4.4, -11.2, -9.9, [], HALL), ...wall('fire-door-d', 'x', 9.6, -9.6, -8.2, [], HALL),

  // --- Guest rooms: a bed in each; one bathroom.
  ...([[-27.4, -16.6], [-27.4, 0.6], [-27.4, 9.6], [-27.4, 18.4]] as const).map(([x, z], i) => block(`bed-west-${i}`, 'cover', x, z, 2.2, 1.7, 0.6, 0x7a5a48, 'wood')),
  ...([[-17, -12], [-14.2, -16], [-17.2, -3.6], [-13.2, -3.4], [-17, 8], [-14.2, 7.8], [-17.9, 11.4], [-13.2, 16.1]] as const).map(([x, z], i) => block(`bed-inner-${i}`, 'cover', x, z, 1.7, 2.2, 0.6, 0x7a5a48, 'wood')),
  block('bathtub', 'landmark', -27.4, -6.2, 1, 2, 0.7, 0xc9d0c8, 'tile'), block('bath-screen', 'cover', -25.6, -10.8, 0.3, 2.2, 2, 0x9fae98, 'plaster'),
  // --- Corridor clutter that breaks the long view.
  block('linen-cart', 'cover', -22.6, 3.2, 0.9, 1.5, 1.2, 0xa8a294, 'wood'), block('ice-machine', 'cover', -9, -10.6, 0.9, 1.3, 1.8, 0x9aa4a6, 'metal'),
  block('hall-table', 'cover', -9, 6.4, 0.7, 1.6, 0.9, 0x4e3324, 'wood'),
  // --- Kitchen and cold store.
  block('kitchen-range', 'cover', -3.6, -16.4, 4.4, 1.6, 1, 0x8b9294, 'metal'), block('kitchen-block', 'cover', -2, -12.6, 3.2, 1.4, 0.95, 0xa89878, 'wood'),
  block('cold-shelf-a', 'cover', 5.6, -13.4, 0.8, 3.4, 2.2, 0x8a9498, 'metal'), block('cold-shelf-b', 'cover', 8, -18.2, 2.4, 0.8, 2.2, 0x8a9498, 'metal'),
  // --- Great lounge.
  block('fireplace', 'landmark', -2.6, 5.6, 4.2, 1.6, 3.4, 0x6d675e, 'brick'), ...onto(1, block('writing-desk', 'cover', 8.6, -7.4, 1.4, 2.4, 0.85, 0x4e3324, 'wood')),
  block('lounge-clock', 'landmark', 3.8, -1.6, 1.2, 1.2, 3, 0x3e2618, 'wood'),
  block('lounge-sofa-a', 'cover', -3, 1.2, 3, 1.1, 0.95, 0x7c3a2c, 'wood'), block('lounge-sofa-b', 'cover', 0.4, -6.8, 1.1, 3, 0.95, 0x7c3a2c, 'wood'),
  block('reception-desk', 'cover', -5.2, -6.6, 1.2, 3.4, 1.15, 0x4e3324, 'wood'), block('totem-column', 'cover', 5.6, 3.6, 1.2, 1.2, H, 0x5f3b2a, 'wood'),
  // --- Amber ballroom.
  block('amber-bar', 'cover', 6.4, 11.4, 1.2, 4.6, 1.15, 0x5a3018, 'wood'), ...onto(0.8, block('band-piano', 'landmark', -4.2, 19.8, 2.2, 1.3, 1.1, 0x1d1714, 'wood')),
  ...([[-4.6, 9.8], [0.6, 10.4], [-1.6, 14.4], [3.6, 16.6]] as const).map(([x, z], i) => block(`ball-table-${i}`, 'cover', x, z, 1.5, 1.5, 0.8, 0xb9a88a, 'wood')),
];

const numbers: MapSign[] = [], doors: MapDecor[] = [];
/** Every guest room gets a number beside its door and a door standing open. */
function room(n: number, x: number, z: number, faces: 'east' | 'west') {
  const out = faces === 'east' ? 1 : -1;
  numbers.push(sign(`room-${n}`, String(n), x + out * 0.2, 1.75, z - 0.42, faces, 0.42, 'plate', 0xd9b45c));
  doors.push(decor('door', x, z + DOOR + 0.12, { turn: out > 0 ? -Math.PI / 2 - 0.9 : Math.PI / 2 + 0.9, color: 0x5a3322 }));
}
westRooms.forEach((z, i) => room(201 + i * 2, -23.4, z, 'east'));
[...northRooms, ...southRooms].forEach((z, i) => { room(202 + i * 4, -20, z, 'west'); room(204 + i * 4, -11.4, z + 0.4, 'east'); });

export const grandAspenMap: GrayboxMap = {
  id: 'grand-aspen',
  name: 'Grand Aspen Hotel',
  inspiration: 'Snowbound mountain hotels such as Colorado\'s Stanley Hotel, and the horror stories they inspired.',
  fidelityNote: 'An original floor plan. It recreates no real hotel and no film set; the carpet, rooms and maze are our own.',
  bounds: { minX: -30, maxX: 30, minZ: -22, maxZ: 22 },
  floors: [
    floor('guest-carpet', -28.8, -8, -20.8, 20.8, 0xb4552e, 'carpet'),
    floor('bath-tiles', -28.8, -23.5, -12.7, -4.7, 0x9cb8a4, 'tile'),
    floor('kitchen-tiles', -8, 9.8, -20.8, -10, 0xa8aca6, 'tile'),
    floor('lounge-boards', -8, 9.8, -10, 7, 0x6e4a30, 'wood'),
    floor('ballroom-boards', -8, 9.8, 7, 20.8, 0x9a6a34, 'wood'),
    floor('snow', 10.2, 29.5, -21.4, 21.4, 0xc4d0de, 'vegetation', { openSky: true }),
  ],
  geometry: [
    ...solids.map(s => s.box),
    ...[-7.4, -4.4, 4, 6.6].map((z, i) => trim(`lounge-window-${i}`, 9.78, 2.2, z, 0.06, 2.8, 1.7, 0x7f97b4, 'glass')),
    trim('lounge-rug', 0.6, 0.05, -1.6, 5.6, 0.04, 3.6, 0x7a2a22, 'carpet'), trim('bar-shelf', 9.5, 1.9, 11.4, 0.4, 2, 4.4, 0x4a2a18, 'wood'),
  ],
  collisions: solids.map(s => s.collision),
  rises: [
    rise('maze-bandstand', 19.3, 23.3, 0, 3.9, 1.9, 0x8a7a68, 'wood'), stairs('bandstand-steps-west', 17.8, 19.3, 1.2, 2.8, 'east', 1.9, 0x7a6a58, 'wood'), stairs('bandstand-steps-east', 23.3, 24.8, 1.2, 2.8, 'west', 1.9, 0x7a6a58, 'wood'),
    rise('window-gallery', 7.4, 9.8, -9.7, -2.6, 1, 0x7a2a22, 'carpet'), stairs('gallery-steps-west', 6, 7.4, -6.4, -4.2, 'east', 1, 0x5a3a26, 'wood'), stairs('gallery-steps-south', 7.4, 9.8, -2.6, -1.4, 'north', 1, 0x5a3a26, 'wood'),
    rise('band-stage', -5.4, 0.6, 17.7, 20.8, 0.8, 0x6e4a2c, 'wood'), stairs('stage-steps', 0.6, 1.8, 18.7, 20.6, 'west', 0.8, 0x5e4028, 'wood'), stairs('stage-front', -3.6, -1.2, 16.6, 17.7, 'south', 0.8, 0x5e4028, 'wood'),
  ],
  machine: { id: 'ballroom-lights', label: 'ballroom lights', position: { x: -0.2, y: 0, z: 18.3 }, center: { x: 0.6, y: 4, z: 13.2 }, radius: 17, color: 0xffb24a },
  spawns: [
    spawn('maze-east', 'entity', 27.2, 0), spawn('cold-store', 'entity', 8.2, -11.8), spawn('maze-north', 'entity', 12, -19.2),
    spawn('corridor-one', 'human', -21.7, -7.4), spawn('corridor-two', 'human', -9.7, 3), spawn('cross-hall', 'human', -15.6, 0), spawn('kitchen', 'human', -6.4, -18.6),
    spawn('lounge', 'human', 2.4, 1.6), spawn('reception', 'human', -6.6, -3.4), spawn('ballroom', 'human', 1.4, 13), spawn('ballroom-door', 'human', -6.2, 16.6),
    spawn('south-hall', 'human', -17.4, 19.2), spawn('room-209', 'human', -25.4, 15), spawn('lounge-east', 'human', 7.9, 0.4),
    spawn('north-hall', 'either', -14.8, -19.2), spawn('room-201', 'either', -25, -19.4), spawn('maze-south', 'either', 11.9, 12.4), spawn('ballroom-east', 'either', 8.6, 18.9), spawn('maze-corner', 'either', 25, 19.1),
  ],
  labels: [
    area('area-corridor-one', 'Corridor one', -20.2, -10, 'west'), area('area-corridor-two', 'Corridor two', -8.2, 9, 'west'), area('area-kitchen', 'Kitchen', -1, -20.8, 'north'),
    area('area-cold', 'Cold store', 3.6, -15, 'east'), area('area-lounge', 'Great lounge', 1, -9.8, 'north'), area('area-ballroom', 'Amber ballroom', 0, 7.2, 'north'),
    area('area-205', 'Room 205', -28.8, -2.6, 'east'), area('area-bath', 'Room 203', -28.8, -9, 'east'), area('area-maze', 'Maze walk', 10.2, 6, 'east'), area('area-maze-south', 'Maze south', 18, 20.6, 'south'),
  ],
  signs: [
    ...numbers,
    sign('sign-reception', 'Closed for the season', -7.8, 2.5, -6.6, 'east', 2.6, 'painted', 0xe8d9a8),
    sign('sign-amber', 'the Amber Room', -8.2, 3.5, 12.5, 'west', 2.4, 'neon', 0xffa63a),
  ],
  decor: [
    ...([[-23.2, -5.6, Math.PI / 2], [-23.2, 14, Math.PI / 2], [-8.2, 4.4, -Math.PI / 2], [-8.2, -7.6, -Math.PI / 2], [-15.6, -17.8, Math.PI], [-15.6, 17.8, 0]] as const).map(([x, z, turn]) => decor('poster', x, z, { turn, onWall: true, color: 0x4a3420 })),
    decor('stock', 5.6, -13.4, { size: [0.8, 2.2, 5.7], color: 0xc8b48a }), decor('stock', 8, -18.2, { size: [4.1, 2.2, 0.8], color: 0xc8b48a }),
    ...([[-4.6, 9.8], [0.6, 10.4], [-1.6, 14.4], [3.6, 16.6]] as const).map(([x, z]) => decor('tableSet', x, z, { size: [1.5, 0.8, 1.5], color: 0xe4dcc8 })),
    decor('cans', -3.6, -16.4, { size: [4.4, 1, 1.6], color: 0xb8bcbc }), decor('cans', -2, -12.6, { size: [3.2, 0.95, 1.4] }),
    ...doors,
    ...([[-27.4, -16.6], [-27.4, 0.6], [-27.4, 9.6], [-27.4, 18.4]] as const).map(([x, z]) => decor('bed', x, z, { turn: Math.PI / 2 })),
    ...([[-17, -12], [-14.2, -16], [-17.2, -3.6], [-13.2, -3.4], [-17, 8], [-14.2, 7.8], [-17.9, 11.4], [-13.2, 16.1]] as const).map(([x, z]) => decor('bed', x, z)),
    decor('bathtub', -27.4, -6.2), decor('tricycle', -21.4, -2.2, { turn: 0.5 }), decor('fireplace', -2.6, 5.6, { turn: Math.PI }), decor('typewriter', 8.6, -7.4, { y: 0.85, turn: 1.57 }),
    decor('bottles', 9.45, 11.4, { y: 1, turn: -Math.PI / 2 }), decor('bottles', 6.4, 11.4, { y: 1.15, turn: Math.PI / 2, scale: 0.7 }), decor('statue', 21.3, 5, { y: 0.7, scale: 0.8 }), decor('gazebo', 21.3, 1.95),
    decor('mannequin', -2.4, 19.6, { turn: Math.PI }), decor('mannequin', -0.9, 19.9, { turn: Math.PI }), decor('mannequin', -5, 18.4, { turn: 2.6 }), decor('mannequin', 1.4, 12.2, { turn: 0.6 }), decor('mannequin', 2, 12.5, { turn: 3.6 }),
    decor('grandfatherClock', 3.8, -1.6),
    ...[-16.4, -11.8, -3.4, 1.8, 6, 11, 18.9].flatMap(z => [decor('wallLamp', -23.2, z, { y: 2.4, turn: Math.PI / 2, onWall: true }), decor('wallLamp', -8.2, z + 0.2, { y: 2.4, turn: -Math.PI / 2, onWall: true })]),
  ],
  wards: [
    { id: 'ward-cross-hall', label: 'Cross Hall', position: { x: -15.6, y: 0, z: 0 } },
    { id: 'ward-south-corridor', label: 'South Corridor', position: { x: -9.6, y: 0, z: 10.8 } },
    { id: 'ward-kitchen', label: 'Kitchen', position: { x: 1.2, y: 0, z: -14.6 } },
    { id: 'ward-amber-room', label: 'Amber Room', position: { x: 1, y: 0, z: 17.6 } },
    { id: 'ward-maze-heart', label: 'Maze Heart', position: { x: 21.3, y: 0, z: 1.95 } },
  ],
  mirrors: [
    { id: 'mirror-bath', position: { x: -26, y: 1.7, z: -4.805 }, facing: 'south', width: 1.4, height: 2 },
    { id: 'mirror-bar', position: { x: 9.77, y: 2.1, z: 8.6 }, facing: 'west', width: 1.8, height: 1.8 },
    { id: 'mirror-hall', position: { x: -20.6, y: 1.7, z: -20.77 }, facing: 'north', width: 1.4, height: 2.2 },
  ],
  atmosphere: {
    mood: 'Warm lamps on a loud carpet, a dead ballroom, and moonlit snow between the hedges.',
    fogColor: 0x241b17, fogDensity: 0.0115,
    cues: [
      { id: 'lounge-chandelier', kind: 'light', position: { x: 1, y: 4.2, z: -2.6 }, color: 0xffc27a, intensity: 0.8, radius: 13, description: 'The lounge chandelier.' },
      { id: 'amber-chandelier', kind: 'light', position: { x: 0.6, y: 4.2, z: 13.6 }, color: 0xffa848, intensity: 0.8, radius: 12, description: 'Amber light over an empty dance floor.' },
      { id: 'hearth', kind: 'light', position: { x: -2.6, y: 1, z: 4.3 }, color: 0xff7a2e, intensity: 0.6, radius: 9, description: 'The fire is still lit.' },
      { id: 'corridor-one-lamp', kind: 'light', position: { x: -21.7, y: 4.1, z: -10 }, color: 0xffb765, intensity: 0.5, radius: 10, description: 'Corridor lamps.' },
      { id: 'corridor-one-south', kind: 'light', position: { x: -21.7, y: 4.1, z: 9.6 }, color: 0xffb765, intensity: 0.45, radius: 10, description: 'Corridor lamps.' },
      { id: 'corridor-two-lamp', kind: 'light', position: { x: -9.7, y: 4.1, z: -6 }, color: 0xffb765, intensity: 0.5, radius: 10, description: 'Corridor lamps.' },
      { id: 'kitchen-tubes', kind: 'light', position: { x: -2, y: 4, z: -15 }, color: 0xcfe6d8, intensity: 0.5, radius: 10, description: 'A cold tube over the range.' },
      { id: 'maze-lantern', kind: 'light', position: { x: 21.3, y: 4.6, z: 1.95 }, color: 0x9fc4ff, intensity: 0.7, radius: 14, description: 'Cold bulbs under the bandstand roof.' },
      { id: 'hotel-ambience', kind: 'ambient', position: { x: 0, y: 2, z: 0 }, color: 0x9b8c76, intensity: 0.22, radius: 30, description: 'Pipes, wind and a far door.' },
    ],
  },
};
