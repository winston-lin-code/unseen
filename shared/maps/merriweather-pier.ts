import { area, block, decor, floor, maze, onto, rise, sign, spawn, stairs, trim, wall, type Solid, type WallStyle } from './kit.js';
import type { GrayboxMap } from './types.js';

/*
 * Merriweather Pier: a seaside fairground that shut in one night. -z is north.
 *
 *  z=-21 +--------------------+------------------------------+-----------------------+
 *        | HOUSE OF MIRRORS   |  MIDWAY: two alleys of       |   FERRIS WHEEL        |
 *        | (a real maze)      |  shuttered stalls            |   (queue rails)       |
 *  z=-5  +--- clown mouth ----+                              |                       |
 *        | gate   ticket booths        CAROUSEL                  show wagons         |
 *  z=6   +--------------------+-----------------------+------------------------------+
 *        | GHOST TRAIN        |  BIG TOP (ring, stands)|   DODGEMS pavilion          |
 *        | (looped tunnel)    |                       |   (cars, low barrier)        |
 *  z=21  +--------------------+-----------------------+------------------------------+
 *
 * The helter-skelter by the gate and the wheel at the far end stand over everything: whichever you can
 * see tells you where you are. You can climb the bleachers, the wheel's deck and the carousel.
 */
const PLANK: WallStyle = { color: 0x5d4f44, material: 'wood', height: 3.2 };
const MIRROR: WallStyle = { color: 0x7f93a6, material: 'metal', height: 3.8, thickness: 0.3, kind: 'building' };
const FUN: WallStyle = { color: 0xa8443c, material: 'wood', height: 4.2, kind: 'building' };
const GHOST: WallStyle = { color: 0x4a4068, material: 'wood', height: 4.2, kind: 'building' };
const CANVAS: WallStyle = { color: 0xb84a40, material: 'plaster', height: 4.4, kind: 'building' };
const BUMPER: WallStyle = { color: 0xc09a34, material: 'metal', height: 0.9, thickness: 0.4, kind: 'cover' };
const QUEUE: WallStyle = { color: 0x8a9296, material: 'metal', height: 1.05, thickness: 0.2, kind: 'cover' };

const STALLS: Array<[string, number, number, number]> = [
  ['ducks', -7.4, -17, 0x3f7c8a], ['rings', -2.4, -17, 0xb8862c], ['darts', 2.6, -17, 0x9a3c50], ['rifles', 7.6, -17, 0x4c7a46],
  ['floss', -5.2, -10.6, 0xc4679a], ['coconuts', 0.4, -10.6, 0x7a5aa8], ['cans', 6, -10.6, 0x2f6f9c],
];

const solids: Solid[] = [
  ...wall('fence-north', 'x', -21, -29.175, 29.175, [], PLANK), ...wall('fence-south', 'x', 21, -29.175, 29.175, [], PLANK),
  ...wall('fence-west', 'z', -29, -20.825, 20.825, [], PLANK), ...wall('fence-east', 'z', 29, -20.825, 20.825, [], PLANK),

  // --- House of Mirrors: a shell with the maze inside; the clown's mouth is the south door.
  ...wall('mirrors-east', 'z', -11.4, -20.825, -5.4, [[-18.6, -15.8]], FUN), ...wall('mirrors-south', 'x', -5.4, -28.825, -11.225, [[-21.6, -18.4], [-14.4, -11.8]], FUN),
  ...maze({
    id: 'glass', minX: -28.6, minZ: -20.6, cols: 6, rows: 5, cellX: 2.86, cellZ: 3, seed: 88, style: MIRROR, gates: [['south', 2], ['south', 3], ['south', 5], ['east', 1]],
  }).filter(s => !/^glass-(x0|z0|x5|z6)-/.test(s.box.id)),

  // --- Midway stalls: solid booths that make two alleys.
  ...STALLS.map(([id, x, z, color]) => block(`stall-${id}`, 'building', x, z, 3.4, 2.4, 2.7, color, 'wood')),
  block('midway-generator', 'cover', 10.9, -13.6, 1.4, 2.2, 1.5, 0x4c5a4c, 'metal'),

  // --- Ferris wheel: two legs, a loading deck and a zigzag queue.
  block('wheel-leg-a', 'landmark', 18, -14.4, 1.1, 1.1, 3, 0x7c8488, 'metal'), block('wheel-leg-b', 'landmark', 25.2, -14.4, 1.1, 1.1, 3, 0x7c8488, 'metal'),
  block('fair-truck-a', 'landmark', 14.8, -17.8, 4.6, 2.3, 2.9, 0x3a5c86, 'metal'), block('fair-truck-b', 'landmark', 27, -13.2, 2.3, 4.6, 2.9, 0x9a3c50, 'metal'), block('wheel-generator', 'cover', 17.4, -5.6, 2.6, 1.5, 1.9, 0x4c5a4c, 'metal'), block('wheel-hut', 'building', 26.8, -8.8, 2, 2, 2.6, 0x3f7c8a, 'wood'),
  ...wall('queue-a', 'x', -10.2, 16.6, 23.6, [], QUEUE), ...wall('queue-b', 'x', -7.6, 18.8, 25, [], QUEUE),

  // --- The carousel, ticket booths and the show wagons.
  ...onto(0.45, block('carousel-core', 'landmark', -0.6, 0.2, 1.7, 1.7, 3.2, 0xa83c48, 'wood')),
  block('helter-skelter', 'landmark', -17, 1.6, 4.2, 4.2, 3.4, 0xb84a40, 'wood'),
  // Bathing huts along the boards: colour, cover and a reason not to stand in the open.
  ...([[-12.6, 5, 0x3f7c8a], [-7.4, 5.3, 0xb8862c], [9.6, 4.9, 0xc4679a], [17.6, 5, 0x4c7a46], [23.4, 5.3, 0x7a5aa8], [8.6, -4.3, 0x3f7c8a], [2.6, -4.6, 0xb8862c]] as const).map(([x, z, c], i) => block(`beach-hut-${i}`, 'landmark', x, z, 1.9, 1.7, 2.4, c, 'wood')),
  block('ticket-booth-a', 'landmark', -24.6, -1.8, 1.7, 1.7, 2.7, 0xb8862c, 'wood'), block('ticket-booth-b', 'landmark', -24.6, 3, 1.7, 1.7, 2.7, 0xb8862c, 'wood'),
  block('fortune-booth', 'landmark', -10.6, 2.8, 1.5, 1.5, 2.4, 0x5a3076, 'wood'), block('photo-board', 'cover', -12.6, -2.6, 0.4, 2.4, 2.2, 0x3f7c8a, 'wood'),
  block('wagon-a', 'building', 13.6, 0.2, 2.4, 4.6, 2.9, 0x9a3c50, 'wood'), block('wagon-b', 'building', 21, -0.6, 4.6, 2.4, 2.9, 0x3a5c86, 'wood'), block('wagon-c', 'building', 26.2, 2.8, 2.4, 4.4, 2.9, 0x55764a, 'wood'),
  block('popcorn-cart', 'cover', 6.6, 3.2, 1.2, 1.8, 1.6, 0xb03a34, 'wood'),

  // --- Ghost train: a loop of tunnel around a black core, with a cross passage.
  ...wall('ghost-north', 'x', 6.4, -28.825, -12.825, [[-26.6, -23.8], [-17.4, -14.6]], GHOST), ...wall('ghost-east', 'z', -13, 6.575, 20.825, [[12.6, 15.4]], GHOST),
  ...wall('ghost-core-north', 'x', 10.2, -24.8, -16.6, [[-21.55, -19.45]], GHOST), ...wall('ghost-core-south', 'x', 17.4, -24.8, -16.6, [[-19.8, -17.2]], GHOST),
  ...wall('ghost-core-west', 'z', -24.8, 10.025, 17.575, [[12.4, 15]], GHOST), ...wall('ghost-core-east', 'z', -16.6, 10.025, 17.575, [[11, 13.6]], GHOST),
  block('ghost-coffin', 'cover', -21, 13.6, 2.4, 1.2, 0.8, 0x3a2a22, 'wood'), block('ghost-tomb-a', 'cover', -27.6, 11.4, 1.1, 1.5, 1.4, 0x6a706c, 'concrete'), block('ghost-tomb-b', 'cover', -22.6, 19.8, 1.5, 1, 1.4, 0x6a706c, 'concrete'),

  // --- Big top: canvas walls, a ring kerb you can see over, and banks of seating.
  ...wall('top-north', 'x', 6.4, -9.175, 11.175, [[-1.2, 2.2]], CANVAS), ...wall('top-west', 'z', -9, 6.575, 20.825, [[12.4, 15.2]], CANVAS),
  ...wall('top-east', 'z', 11, 6.575, 20.825, [[9.4, 12.2], [17.2, 19.8]], CANVAS),
  block('ring-pedestal', 'landmark', 1, 13.8, 1.8, 1.8, 0.8, 0xc09a34, 'wood'),
  block('ring-cannon', 'cover', -4.8, 16.6, 1.5, 2.8, 1.3, 0x8f2f2a, 'metal'),

  // --- Dodgems.
  ...wall('dodgem-north', 'x', 7.4, 14.4, 27.4, [[19.2, 22.2]], BUMPER), ...wall('dodgem-south', 'x', 18.4, 14.4, 27.4, [[16, 18.8], [23.6, 26.2]], BUMPER),
  ...wall('dodgem-west', 'z', 14.4, 7.6, 18.2, [[11.6, 14.4]], BUMPER), ...wall('dodgem-east', 'z', 27.4, 7.6, 18.2, [], BUMPER),
  ...([[17.4, 10], [21.4, 11.8], [25, 9.8], [18.4, 15], [23.4, 16], [25.2, 13.4]] as const).map(([x, z], i) => block(`dodgem-car-${i}`, 'cover', x, z, 1.4, 1.4, 0.8, [0xb03a34, 0x3a6ab0, 0xc09a34, 0x4c9a5c, 0x8a4ab0, 0xc4679a][i], 'metal')),
];

const roof = (id: string, minX: number, maxX: number, minZ: number, maxZ: number, y: number, color: number) => trim(id, (minX + maxX) / 2, y, (minZ + maxZ) / 2, maxX - minX, 0.2, maxZ - minZ, color, 'wood', 'building');

export const merriweatherPierMap: GrayboxMap = {
  id: 'merriweather-pier',
  name: 'Merriweather Pier',
  inspiration: 'Old seaside parks such as Coney Island, and every film that ever sent someone alone into a hall of mirrors.',
  fidelityNote: 'An original fairground layout with invented rides. It recreates no real park and no film set.',
  bounds: { minX: -30, maxX: 30, minZ: -22, maxZ: 22 },
  floors: [
    floor('fairground', -29, 29, -21, 21, 0x5f5a48, 'vegetation'),
    floor('boardwalk', -28.8, 28.8, -5.2, 6.2, 0x7a6450, 'wood'), floor('midway-boards', -11.2, 12.2, -20.8, -5.2, 0x7a6450, 'wood'),
    floor('mirror-floor', -28.8, -11.5, -20.8, -5.5, 0x9298a0, 'tile'), floor('ghost-floor', -28.8, -13.1, 6.5, 20.8, 0x4a4640, 'wood'),
    floor('ring-sawdust', -8.8, 10.8, 6.5, 20.8, 0x9a7c50, 'plaster'), floor('dodgem-plate', 14.4, 27.4, 7.4, 18.4, 0x5c666c, 'metal'),
  ],
  geometry: [
    ...solids.map(s => s.box),
    roof('mirrors-roof', -29, -11.3, -21, -5.3, 4.3, 0x6a2c2a), roof('ghost-roof', -29, -12.9, 6.3, 21, 4.3, 0x322a4a), roof('dodgem-roof', 13.6, 28.2, 6.6, 19.2, 4.6, 0x7a3038),
    ...([[14.4, 7.4], [27.4, 7.4], [14.4, 18.4], [27.4, 18.4]] as const).map(([x, z], i) => trim(`dodgem-post-${i}`, x, 2.3, z, 0.3, 4.6, 0.31, 0xc8bfa8, 'metal')),
    ...([[-17.4, 0.6], [6.4, -4.2], [18, 4.6], [-3.8, -13.8], [14.6, -18.4]] as const).map(([x, z], i) => trim(`fair-lamp-${i}`, x, 2.4, z, 0.18, 4.8, 0.18, 0x3a4044, 'metal')),
    trim('gate-arch', -28.6, 3.6, 0.6, 0.3, 0.7, 6, 0xb03a34, 'wood'),
  ],
  collisions: solids.map(s => s.collision),
  rises: [
    stairs('stand-north-west', -8.4, -2.6, 6.9, 9.7, 'north', 1.6, 0x3a5c86, 'wood'), stairs('stand-north-east', 3.6, 8.9, 6.9, 9.7, 'north', 1.6, 0x3a5c86, 'wood'), stairs('stand-south', -2.2, 4.6, 18, 20.7, 'south', 1.6, 0x3a5c86, 'wood'),
    rise('wheel-deck', 19.3, 23.9, -16, -12.8, 1, 0x6c5540, 'wood'), stairs('wheel-steps', 20.6, 22.6, -12.8, -11.6, 'north', 1, 0x5a4632, 'wood'), stairs('wheel-steps-back', 20.6, 22.6, -17.2, -16, 'south', 1, 0x5a4632, 'wood'),
    rise('carousel-deck', -2.8, 1.6, -2, 2.4, 0.45, 0xa83c48, 'wood'),
  ],
  machine: { id: 'carousel', label: 'carousel', position: { x: 2.4, y: 0, z: 2.6 }, center: { x: -0.6, y: 3.4, z: 0.2 }, radius: 18, color: 0xffc46a },
  spawns: [
    spawn('ghost-back', 'entity', -27.2, 19.4), spawn('wheel-corner', 'entity', 27.4, -19.4), spawn('mirror-corner', 'entity', -27.1, -19),
    spawn('gate', 'human', -27, 0.6), spawn('tickets', 'human', -20.6, 1), spawn('fortune', 'human', -8, 0), spawn('carousel-south', 'human', -1, 4.4), spawn('carousel-east', 'human', 4.4, -1.6),
    spawn('midway-west', 'human', -8.6, -13.8), spawn('midway-east', 'human', 3.4, -13.8), spawn('ring', 'human', 1.4, 11), spawn('ring-west', 'human', -6.6, 13.2), spawn('wagons', 'human', 17.2, 1.6), spawn('wheel-queue', 'human', 14.6, -8.8),
    spawn('dodgem-floor', 'either', 20.6, 14), spawn('dodgem-back', 'either', 21, 20), spawn('stage-door', 'either', 12.8, 14.6), spawn('ghost-door', 'either', -11.2, 10.4), spawn('north-alley', 'either', 0, -19.7),
  ],
  labels: [
    area('area-mirrors', 'House of Mirrors', -20, -5.2, 'north'), area('area-mirror-door', 'Mirrors side door', -11.2, -17.2, 'east'), area('area-midway', 'Midway', 0, -14, 'north'),
    area('area-wheel', 'Ferris wheel', 21.6, -17.4, 'north'), area('area-gate', 'Gate', -28.8, 0.6, 'east'), area('area-carousel', 'Carousel', -0.6, 3.6, 'north'), area('area-ghost', 'Ghost train', -28.8, 15, 'east'),
    area('area-ghost-core', 'Ghost train core', -21, 10.4, 'north'), area('area-top', 'Big top', 10.8, 14.6, 'west'), area('area-dodgems', 'Dodgems', 20.8, 7.8, 'north'), area('area-wagons', 'Wagons', 17, -2, 'north'),
  ],
  signs: [
    sign('sign-mirrors', 'SEE YOURSELF OUT', -20, 9, -5.05, 'north', 8, 'neon', 0xff5ad0),
    sign('sign-ghost', 'THE LAST RIDE', -20.6, 3.7, 6.2, 'south', 6, 'neon', 0x7dff8a),
    sign('sign-top', 'Vandoro & Sons', 0.5, 3.8, 6.2, 'south', 5, 'painted', 0xffd9a0),
    sign('sign-dodgems', 'BUMP!', 20.8, 4, 7.18, 'south', 4, 'neon', 0xffd23f),
    sign('sign-gate', 'MERRIWEATHER', -28.4, 3.6, 0.6, 'east', 5, 'neon', 0xffb03a),
    ...STALLS.map(([id, x, z]) => sign(`sign-${id}`, { ducks: 'Hook-a-Duck', rings: '3 rings 50p', darts: 'Burst It!', rifles: 'Dead-Eye', floss: 'Candy Floss', coconuts: 'Coconut Shy', cans: 'Tin Can Alley' }[id]!, x, 2.35, z + 1.22, 'north', 2.6, 'painted', 0xf6e6b8)),
    sign('sign-fortune', 'Madame Orla knows', -10.6, 2.1, 3.57, 'north', 1.4, 'neon', 0xc58aff),
  ],
  decor: [
    // Striped canvas on every face of the big top, inside and out (real widths: walls stretch, decor does not).
    ...([[-5.2, 6.2, Math.PI, 12.6], [6.7, 6.2, Math.PI, 14.2], [-5.2, 6.6, 0, 12.2], [6.7, 6.6, 0, 13.8], [-9.2, 9.5, -Math.PI / 2, 9.2], [-9.2, 18, -Math.PI / 2, 8.8], [-8.8, 9.5, Math.PI / 2, 9.2], [-8.8, 18, Math.PI / 2, 8.8],
      [11.2, 8, Math.PI / 2, 4.4], [11.2, 14.7, Math.PI / 2, 7.9], [10.8, 8, -Math.PI / 2, 4.4], [10.8, 14.7, -Math.PI / 2, 7.9], [1, 20.8, Math.PI, 31]] as const).map(([x, z, turn, w]) => decor('stripes', x, z, { turn, onWall: true, size: [w, 4.3, 0], color: 0xa83430 })),
    decor('stripes', -20.6, 6.2, { turn: Math.PI, onWall: true, size: [10.2, 3, 0], color: 0x3c7a4c }),
    ...([[-22.6, 10, Math.PI], [-18.6, 17.6, 0], [-28.8, 15.6, Math.PI / 2], [-13.2, 17.6, -Math.PI / 2], [-28.8, -3.4, Math.PI / 2], [-28.8, 4.4, Math.PI / 2], [28.8, -2, -Math.PI / 2], [28.8, 8, -Math.PI / 2]] as const).map(([x, z, turn]) => decor('poster', x, z, { turn, onWall: true })),
    decor('clownMouth', -20, -5.18, { onWall: true }), decor('carousel', -0.6, 0.2), decor('helterSkelter', -17, 1.6),
    ...([[-12.6, 5, 0x3f7c8a], [-7.4, 5.3, 0xb8862c], [9.6, 4.9, 0xc4679a], [17.6, 5, 0x4c7a46], [23.4, 5.3, 0x7a5aa8], [8.6, -4.3, 0x3f7c8a], [2.6, -4.6, 0xb8862c]] as const).map(([x, z, color]) => decor('beachHut', x, z, { color, turn: z > 0 ? Math.PI : 0 })),
    decor('ferrisWheel', 21.6, -14.4), decor('fortuneTeller', -10.6, 2.8), decor('tentRoof', 1, 13.6, { y: 4.4 }),
    ...STALLS.map(([, x, z, color]) => decor('awning', x, z + 1.2, { y: 2.55, color })), ...STALLS.map(([, x, z]) => decor('prizes', x, z + 1.24, { y: 1 })),
    ...([[17.4, 10], [21.4, 11.8], [25, 9.8], [18.4, 15], [23.4, 16], [25.2, 13.4]] as const).map(([x, z], i) => decor('bumperCar', x, z, { turn: i * 1.3 })),
    decor('animatronic', -2.2, 8.4, { turn: 0.3, color: 0x7a4a2a }), decor('animatronic', -22.7, 11.2, { turn: 2.55, color: 0x5a4a86 }), decor('animatronic', -27.6, 8.2, { turn: 0.8, color: 0x8a7a34 }),
    decor('mannequin', -12.7, -19.4, { turn: 4 }),
    ...([[-27, -4.4, -14, 5.4], [-14, 5.4, -3, -4.6], [-3, -4.6, 8, 5.2], [8, 5.2, 18, -4.2], [18, -4.2, 28, 5], [-9.8, -13.8, 0.4, -13.8], [0.4, -13.8, 10.4, -13.8]] as const).map(([x, z, tx, tz]) => decor('lights', x, z, { y: 4.6, to: { x: tx, z: tz } })),
  ],
  wards: [
    { id: 'ward-mirrors', label: 'House of Mirrors', position: { x: -14.9, y: 0, z: -10.5 } }, { id: 'ward-ghost-train', label: 'Ghost Train', position: { x: -16.8, y: 0, z: 12.5 } },
    { id: 'ward-big-top', label: 'Big Top', position: { x: 3.5, y: 0, z: 12 } }, { id: 'ward-wheel', label: 'Ferris Wheel', position: { x: 19.4, y: 0, z: -14.7 } },
    { id: 'ward-dodgems', label: 'Dodgems', position: { x: 19.6, y: 0, z: 12 } }, { id: 'ward-midway', label: 'Midway', position: { x: 0.3, y: 0, z: -5.6 } },
  ],
  mirrors: [
    { id: 'mirror-west', position: { x: -28.795, y: 1.6, z: -16.1 }, facing: 'east', width: 1.8, height: 2.3 },
    { id: 'mirror-north', position: { x: -21.4, y: 1.6, z: -20.795 }, facing: 'north', width: 1.8, height: 2.3 },
    { id: 'mirror-east', position: { x: -11.605, y: 1.8, z: -10.1 }, facing: 'west', width: 1.8, height: 2.6 },
  ],
  atmosphere: {
    mood: 'Coloured bulbs over wet boards, a carousel that should not be turning, and glass that sees more than you do.',
    fogColor: 0x141d2c, fogDensity: 0.0095,
    cues: [
      { id: 'carousel-glow', kind: 'light', position: { x: -0.6, y: 3.6, z: 0.2 }, color: 0xffc070, intensity: 0.9, radius: 13, description: 'The carousel is lit, and turning.' },
      { id: 'mirror-glow', kind: 'light', position: { x: -20, y: 3.5, z: -13 }, color: 0xb88cff, intensity: 0.65, radius: 11, description: 'Violet light in the mirrors.' },
      { id: 'clown-glow', kind: 'light', position: { x: -20, y: 3.7, z: -3.8 }, color: 0xff5a7a, intensity: 0.5, radius: 9, description: 'Bulbs around the clown.' },
      { id: 'ghost-glow', kind: 'light', position: { x: -21, y: 3.5, z: 13.6 }, color: 0x6dff8c, intensity: 0.5, radius: 10, description: 'Green light in the tunnel.' },
      { id: 'ring-spot', kind: 'light', position: { x: 1, y: 5.6, z: 13.8 }, color: 0xffe2b0, intensity: 0.8, radius: 12, description: 'One spotlight on an empty ring.' },
      { id: 'dodgem-sparks', kind: 'light', position: { x: 21, y: 4.2, z: 12.8 }, color: 0x8fc4ff, intensity: 0.6, radius: 12, description: 'Current still in the ceiling mesh.' },
      { id: 'pier-ambience', kind: 'ambient', position: { x: 0, y: 2, z: 0 }, color: 0x6e7f92, intensity: 0.2, radius: 30, description: 'Sea wind in loose canvas.' },
    ],
  },
};
