import { area, block, decor, floor, onto, rise, sign, spawn, stairs, trim, wall, type Solid, type WallStyle } from './kit.js';
import type { GrayboxMap } from './types.js';

/*
 * Starfall Galleria: a dead shopping mall, closed on Christmas Eve 1986 and never reopened. -z is north.
 *
 *  z=-21 ================================ SERVICE CORRIDOR ================================
 *         | HARLOW'S (dept store,      | MOONBEAM | TINKER'S | STARCADE '84   | QUIKPIX     |
 *         |  mannequins)               | RECORDS  | TOYS     | (cabinet rows) | photo lab   |
 *  z=-7.5 |---------- z=-5 ------------+------------- NORTH ARCADE ----------+--------------|
 *         |  WEST WING (escalator)  [chemist]  SANTA'S GROTTO  [pet shop]    | FOOD COURT |K|
 *  z=6    |-------------------------+-------------- SOUTH ARCADE ------------+------------|I|
 *         |  RIALTO screen one      | cinema  | main doors  |  COMET LANES bowling  | pin  |
 *  z=21   |  (seat rows)            | lobby   | (chained)   |                       | room |
 *
 * Loops: the arcade rings the grotto, the service corridor runs behind every north shop, and the
 * kitchens and pin room link the food court, the photo lab and the bowling alley at the back.
 *
 * Heights: the grotto stage in the atrium, a balcony up the dead escalators in the west wing, the food
 * court terrace and the raked seats of the Rialto. Each looks over something worth watching.
 */
const H = 5;
const PLASTER: WallStyle = { color: 0x8d8178, material: 'plaster', height: H };
const BACK: WallStyle = { color: 0x5c6260, material: 'concrete', height: H };
const DARK: WallStyle = { color: 0x4a3038, material: 'plaster', height: H };
const RAIL: WallStyle = { color: 0x7d5a8c, material: 'metal', height: 1.05, thickness: 0.25, kind: 'cover' };

/** Seat rows of the Rialto climb away from the screen. */
const RAKE = [-24.6, -22.2, -19.8, -17.6];
const rakeAt = (x: number) => 1.5 * (x + 26.2) / 9.4;

const solids: Solid[] = [
  ...wall('shell-north', 'x', -21, -29.175, 29.175, [], BACK), ...wall('shell-south', 'x', 21, -29.175, 29.175, [], BACK),
  ...wall('shell-west', 'z', -29, -20.825, 20.825, [], BACK), ...wall('shell-east', 'z', 29, -20.825, 20.825, [], BACK),
  ...wall('service', 'x', -17.6, -28.825, 28.825, [[-22, -19.4], [-9, -6.4], [0, 2.6], [10, 12.6], [22, 24.6]], BACK),
  // Shop fronts on the north arcade; wide openings are open shutters.
  ...wall('harlow-front', 'x', -5, -28.825, -12.175, [[-25, -21], [-17.4, -14.6]], PLASTER),
  ...wall('harlow-side', 'z', -12, -17.425, -4.825, [[-14.6, -12]], PLASTER),
  ...wall('north-front', 'x', -7.5, -11.825, 28.825, [[-9.5, -5.5], [-0.5, 3.5], [8.6, 11.2], [12.8, 15.4], [20, 22.6], [25.8, 28.4]], PLASTER),
  ...wall('records-toys', 'z', -3, -17.425, -7.675, [[-13.8, -11.2]], PLASTER),
  ...wall('toys-arcade', 'z', 6, -17.425, -7.675, [[-13.55, -11.45]], PLASTER),
  ...wall('arcade-photo', 'z', 17, -17.425, -7.675, [[-13, -10.4]], DARK),
  // Chemist and pet shop stand as islands in the concourse.
  ...wall('chemist-north', 'x', -2.5, -13.175, -6.825, [[-11.4, -8.8]], PLASTER), ...wall('chemist-south', 'x', 4, -13.175, -6.825, [[-10.8, -8.2]], PLASTER),
  ...wall('chemist-west', 'z', -13, -2.325, 3.825, [], PLASTER), ...wall('chemist-east', 'z', -7, -2.325, 3.825, [], PLASTER),
  ...wall('pets-north', 'x', -2.5, 5.825, 13.175, [[8.2, 10.8]], PLASTER), ...wall('pets-south', 'x', 4, 5.825, 13.175, [[9, 11.6]], PLASTER),
  ...wall('pets-west', 'z', 6, -2.325, 3.825, [], PLASTER), ...wall('pets-east', 'z', 13, -2.325, 3.825, [[-0.6, 2]], PLASTER),
  // Food court kitchens.
  ...wall('kitchen', 'z', 25, -7.325, 8.325, [[-6.6, -4], [4.6, 7.2]], PLASTER),
  ...wall('court-rail', 'z', 17, -7.3, 8.3, [[-6.4, -2.6], [0.2, 3], [5, 8.3]], RAIL),
  // Cinema.
  ...wall('screen-north', 'x', 6, -28.825, -14.825, [[-19.4, -16.8]], DARK),
  ...wall('screen-east', 'z', -15, 6.175, 20.825, [[9.4, 12], [17, 19.6]], DARK),
  ...wall('south-front', 'x', 8.5, -14.825, 28.825, [[-12.6, -8.6], [-3.4, 2.4], [7.4, 10], [15.4, 18], [25.8, 28.4]], PLASTER),
  ...wall('lobby-east', 'z', -6, 8.675, 20.825, [[16, 18.6]], PLASTER),
  // Bowling alley and the pin room behind it.
  ...wall('lanes-west', 'z', 5, 8.675, 20.825, [[10.8, 13.4], [17.4, 20]], PLASTER),
  ...wall('pin-room', 'z', 25, 8.675, 20.825, [[18, 20.6]], BACK),

  // --- Harlow's: clothes rails and plinths of mannequins.
  ...[[-26, -14.4], [-22.6, -14.4], [-26, -8.4], [-18.4, -8.4], [-15, -9.4]].map(([x, z], i) => block(`harlow-rail-${i}`, 'cover', x, z, 2.2, 1.1, 1.5, [0x5a3444, 0x3b4a5c, 0x62522f][i % 3], 'wood')),
  block('harlow-plinth-a', 'cover', -18.6, -13.4, 2.4, 2.4, 0.4, 0xb8b0a4, 'plaster'),
  block('harlow-plinth-b', 'cover', -22.4, -10.9, 2.4, 2.4, 0.4, 0xb8b0a4, 'plaster'),
  block('harlow-counter', 'cover', -14, -15.6, 1.8, 1.8, 1.1, 0x6b4a36, 'wood'),
  // --- Records and toys.
  ...[-14.8, -10.6].flatMap((z, i) => [-9.6, -5.8].map((x, j) => block(`record-bin-${i}${j}`, 'cover', x, z, 1.4, 2.4, 1, 0x4a3426, 'wood'))),
  block('toy-shelf-a', 'cover', -0.4, -12.4, 0.9, 4.2, 2.3, 0x9a3a34, 'wood'), block('toy-shelf-b', 'cover', 2.9, -12.4, 0.9, 4.2, 2.3, 0x34589a, 'wood'),
  // --- Starcade: back-to-back rows of cabinets.
  ...[9.3, 13.7].map((x, i) => block(`cabinet-row-${i}`, 'cover', x, -12.6, 1.7, 4.4, 1.9, 0x1d1a2c, 'wood')),
  // --- Photo lab.
  block('photo-counter', 'cover', 22.4, -11.4, 4.6, 1.1, 1.1, 0xb08a2c, 'wood'), block('photo-machine', 'cover', 27.6, -16.3, 1.8, 1.6, 1.8, 0x8d918c, 'metal'),
  // --- West wing: a stopped escalator to a floor that is shuttered.
  ...wall('escalator-side-a', 'x', -0.9, -24.6, -20.6, [], { ...RAIL, height: 2.4 }), ...wall('escalator-side-b', 'x', 1.7, -24.6, -20.6, [], { ...RAIL, height: 2.4 }),
  ...onto(1.8, ...wall('balcony-rail', 'z', -24.6, -4.7, 5.7, [[-0.9, 1.7], [4, 5.7]], RAIL)),
  block('west-planter', 'cover', -16.4, 1.6, 2, 2, 0.8, 0x7a5c50, 'brick'),
  // --- Santa's grotto fills the atrium.
  ...onto(1, ...[block('grotto-tree', 'landmark', -0.6, 0.6, 1.5, 1.5, 3.2, 0x2c4a34, 'vegetation'),
    block('grotto-chair', 'cover', 1.5, 2.2, 1.2, 1.2, 1.9, 0x8a2430, 'wood'), block('grotto-hut', 'cover', -2.7, -0.9, 1.6, 1.6, 2.3, 0x5a3826, 'wood')].map((box) => ({ ...box, box: { ...box.box, hidden: true } }))),
  // Dead kiosks stagger the arcades: the long view down the mall is gone, the way through is not.
  ...([[6, -4.9, 0x3f7c8a], [-14.4, -3.2, 0xb8862c], [15, -4.7, 0x9a3c50], [-5.4, 6.3, 0x7a5aa8], [13.9, 6.2, 0x4c7a46], [4.3, 6.2, 0xb8862c]] as const).map(([x, z, c], i) => block(`kiosk-${i}`, 'landmark', x, z, 1.9, 1.9, 2.5, c, 'wood')),
  ...wall('service-baffle-a', 'z', -12, -20.8, -19.1, [], BACK), ...wall('service-baffle-b', 'z', 5.4, -19.5, -17.8, [], BACK), ...wall('service-baffle-c', 'z', 18.6, -20.8, -19.1, [], BACK),
  block('chemist-shelf', 'cover', -9.9, 0.8, 0.9, 2.2, 1.9, 0xb9c4c0, 'metal'),
  block('pet-tanks', 'cover', 8.6, 0.8, 0.9, 2.4, 1.7, 0x3f6c78, 'metal'),
  // --- Food court.
  ...onto(0.8, ...[[19.6, -4.4], [22.4, -1.6], [19.8, 2.6], [22.4, 5.2]].map(([x, z], i) => block(`court-table-${i}`, 'cover', x, z, 1.5, 1.5, 0.8, 0xb0562e, 'wood')),
    block('court-sign-totem', 'landmark', 20.4, -1.2, 1.2, 1.2, 2.6, 0x9a3c50, 'wood')),
  block('kitchen-fryer', 'cover', 27.6, -1.6, 1.4, 2.6, 1.1, 0x8a8f90, 'metal'), block('kitchen-prep', 'cover', 26.4, 2.8, 1, 2.4, 1, 0x9aa0a0, 'metal'),
  // --- Rialto: seat rows with a centre aisle, facing the west wall.
  ...RAKE.flatMap((x, i) => [[10.4, 4], [17, 4.2]].flatMap(([z, d], j) => onto(rakeAt(x) - 0.1, block(`seats-${i}${j}`, 'cover', x, z, 0.9, d, 1.15, 0x6a1f2a, 'wood')))),
  block('popcorn-stand', 'cover', -9.2, 14.2, 3.4, 1.4, 1.2, 0xa03a30, 'wood'),
  block('main-planter', 'cover', -0.4, 13.8, 2.2, 2.2, 0.8, 0x7a5c50, 'brick'),
  // --- Comet Lanes: ball returns between the lanes, a shoe counter by the door.
  block('shoe-counter', 'cover', 8.4, 15.4, 1.2, 3.2, 1.1, 0x3a5f72, 'wood'),
  ...[11.6, 14.6, 17.4].map((z, i) => block(`ball-return-${i}`, 'cover', 13.4 + i * 3, z, 3.8, 1, 0.8, 0x9b6b34, 'wood')),
  block('pin-setter', 'cover', 28, 14, 1.2, 4, 1.8, 0x5c6468, 'metal'),
  // --- Service corridor clutter.
  block('service-pallets', 'cover', -14.6, -19.9, 1.6, 1.3, 1.2, 0x7a6040, 'wood'), block('service-bin', 'cover', 6.4, -18.6, 1.8, 1.1, 1.3, 0x3d5a46, 'metal'),
  block('service-cage', 'cover', 20.6, -18.5, 1.5, 1.2, 1.9, 0x6b7072, 'metal'),
];

export const starfallGalleriaMap: GrayboxMap = {
  id: 'starfall-galleria',
  name: 'Starfall Galleria',
  inspiration: 'The dead malls of America, by way of 1980s mall horror: closed on Christmas Eve 1986, decorations still up.',
  fidelityNote: 'An original layout with invented shops. It recreates no real mall and no film set.',
  bounds: { minX: -30, maxX: 30, minZ: -22, maxZ: 22 },
  floors: [
    floor('concourse', -28.8, 28.8, -20.8, 20.8, 0x8f8a86, 'tile'),
    floor('harlow-carpet', -28.8, -12.2, -17.4, -5.2, 0x6a5560, 'carpet'),
    floor('records-floor', -11.8, -3.2, -17.4, -7.7, 0x5a4030, 'wood'),
    floor('toys-floor', -2.8, 5.8, -17.4, -7.7, 0x7a6a9c, 'carpet'),
    floor('starcade-carpet', 6.2, 16.8, -17.4, -7.7, 0x44348c, 'carpet'),
    floor('orpheum-carpet', -28.8, -6.2, 8.7, 20.8, 0x7c2a34, 'carpet'),
    floor('orpheum-front', -28.8, -15.2, 6.2, 8.7, 0x7c2a34, 'carpet'),
    floor('lanes-floor', 5.2, 24.8, 8.7, 20.8, 0xa8794a, 'wood'),
  ],
  geometry: [
    ...solids.map(s => s.box),
    trim('main-doors', -0.5, 1.6, 20.78, 5, 3.2, 0.1, 0x6f8f98, 'glass'),
    trim('main-chain', -0.5, 1.2, 20.7, 1.6, 0.16, 0.08, 0x9a9c98, 'metal'),
    ...[10.2, 13, 16, 19].map((z, i) => trim(`gutter-${i}`, 17.4, 0.05, z, 14, 0.04, 0.35, 0x3a2a1e, 'wood')),
  ],
  collisions: solids.map(s => s.collision),
  rises: [
    rise('grotto-stage', -3.9, 2.7, -2.1, 3.3, 1, 0xd4dde2, 'plaster'),
    stairs('grotto-steps-south', -1.9, 0.7, 3.3, 4.7, 'north', 1, 0xb8c4ca, 'plaster'), stairs('grotto-steps-north', -1.9, 0.7, -3.5, -2.1, 'south', 1, 0xb8c4ca, 'plaster'),
    rise('balcony', -28.8, -24.6, -4.8, 5.8, 1.8, 0x7a5c50, 'tile'),
    stairs('escalator-steps', -24.6, -20.6, -0.8, 1.6, 'west', 1.8, 0x4a5054, 'metal'), stairs('balcony-steps', -24.6, -21, 4.1, 5.7, 'west', 1.8, 0x7a5c50, 'tile'),
    rise('court-terrace', 18.5, 23.6, -5.4, 6.4, 0.8, 0xa05a3a, 'tile'),
    stairs('court-steps-west', 17.4, 18.5, 0.2, 3, 'east', 0.8, 0x8a5238, 'tile'), stairs('court-steps-north', 19.8, 22.4, -6.5, -5.4, 'south', 0.8, 0x8a5238, 'tile'), stairs('court-steps-south', 18.6, 21.2, 6.4, 7.5, 'north', 0.8, 0x8a5238, 'tile'),
    stairs('orpheum-rake', -26.2, -16.8, 7.8, 19.3, 'east', 1.5, 0x7c2a34, 'carpet', 0, true), stairs('orpheum-back-steps', -16.8, -15.4, 12.6, 14.6, 'west', 1.5, 0x5a1f28, 'wood'),
  ],
  machine: { id: 'christmas-lights', label: 'Christmas lights', position: { x: 2, y: 0, z: -1.4 }, center: { x: -0.6, y: 4.2, z: 0.6 }, radius: 17, color: 0xffb45a },
  spawns: [
    spawn('service-east', 'entity', 27, -19.2), spawn('pin-room', 'entity', 27, 10.4), spawn('service-west', 'entity', -27, -19.2),
    spawn('harlow-floor', 'human', -20.4, -15.8), spawn('records', 'human', -7.7, -12.6), spawn('toys', 'human', 1.3, -9.4), spawn('starcade', 'human', 11.5, -12),
    spawn('west-wing', 'human', -18.6, -2.8), spawn('chemist', 'human', -10.6, 2.6), spawn('food-court', 'human', 20.6, 7.2),
    spawn('orpheum-aisle', 'human', -21.3, 13.6), spawn('cinema-lobby', 'human', -12, 17), spawn('main-doors', 'human', -3.6, 17.6), spawn('lanes', 'human', 10.8, 13.2),
    spawn('photo-lab', 'either', 19, -15.2), spawn('grotto-south', 'either', -1.6, 6.6), spawn('harlow-door', 'either', -27.4, -11.4), spawn('lanes-south', 'either', 21, 19.6), spawn('west-end', 'either', -27.4, 4),
  ],
  labels: [
    area('area-harlow', "Harlow's", -20, -5.2, 'south'), area('area-records', 'Records', -3.2, -10, 'west'), area('area-toys', 'Toys', 5.8, -9, 'west'),
    area('area-starcade', 'Starcade', 6.2, -9, 'east'), area('area-photo', 'Photo lab', 17.2, -9, 'east'), area('area-chemist', 'Chemist', -12.8, 2.4, 'east'),
    area('area-pets', 'Pet shop', 6.2, 2.4, 'east'), area('area-kitchen', 'Kitchens', 25.2, 0.5, 'east'), area('area-orpheum', 'Rialto', -28.8, 13.6, 'east'),
    area('area-lobby', 'Cinema lobby', -6.2, 12, 'west'), area('area-doors', 'Main doors', -3, 20.8, 'south'), area('area-lanes', 'Comet Lanes', 20, 8.7, 'north'), area('area-pins', 'Pin room', 28.8, 11, 'west'),
  ],
  signs: [
    sign('sign-harlow', "HARLOW'S", -19.2, 4, -4.79, 'north', 5, 'neon', 0xffd9a0),
    sign('sign-records', 'moonbeam records', -7.5, 4, -7.29, 'north', 5, 'neon', 0x6fd8ff),
    sign('sign-toys', "Tinker's Toys", 1.5, 4, -7.29, 'north', 4.4, 'neon', 0xffd23f),
    sign('sign-starcade', "STARCADE '84", 12, 4, -7.29, 'north', 5.6, 'neon', 0xff4fd8),
    sign('sign-photo', 'QuikPix 1 hr', 21.3, 4, -7.29, 'north', 3.8, 'neon', 0xffb03a),
    sign('sign-orpheum', 'RIALTO', -10.6, 4.1, 8.29, 'south', 4.6, 'neon', 0xff4a4a),
    sign('sign-marquee', 'TONIGHT: IT NEVER LEFT', -10.6, 3.35, 8.29, 'south', 4.2, 'painted', 0xf2ead0),
    sign('sign-lanes', '* COMET LANES *', 12.6, 4, 8.29, 'south', 5.4, 'neon', 0x59f0b0),
    sign('sign-closed', 'MERRY XMAS! BACK 26 DEC', -0.5, 3.6, 20.7, 'south', 4.2, 'painted', 0xf2ead0),
    sign('sign-chemist', 'Dr. Vale Rx', -10, 3.9, 4.21, 'north', 3.2, 'neon', 0x74ff9a),
    sign('sign-pets', 'Paws & Claws', 9.6, 3.9, 4.21, 'north', 3.4, 'neon', 0xff9a5a),
  ],
  decor: [
    // Lit windows along the concourse. Sizes are real ones: the walls stretch, the windows do not.
    ...([[-27.1, -4.8, 0, 0xffd9a0], [-19.2, -4.8, 0, 0xffd9a0], [-10.8, -7.3, 0, 0x6fd8ff], [-4.2, -7.3, 0, 0x6fd8ff], [4.8, -7.3, 0, 0xffd23f], [7.3, -7.3, 0, 0xff4fd8], [18.4, -7.3, 0, 0xffb03a], [24.2, -7.3, 0, 0xffb03a],
      [-12.1, 4.2, 0, 0x74ff9a], [-7.6, 4.2, 0, 0x74ff9a], [7.4, 4.2, 0, 0xff9a5a], [12.4, 4.2, 0, 0xff9a5a], [-8, -2.7, Math.PI, 0x74ff9a], [12, -2.7, Math.PI, 0xff9a5a], [7, -2.7, Math.PI, 0xff9a5a],
      [-7.3, 8.3, Math.PI, 0xff6a5a], [4.6, 8.3, Math.PI, 0x9fc4ff], [12.6, 8.3, Math.PI, 0x59f0b0], [20.4, 8.3, Math.PI, 0x59f0b0]] as const).map(([x, z, turn, color], i) => decor('shopWindow', x, z, { turn, color, onWall: true, size: [i < 2 || i === 7 ? 3.2 : i > 15 ? 3.6 : 2, 2.1, 0], ...(i > 3 && i !== 7 ? { scale: 1 } : {}) })),
    ...([[-28.8, -1, Math.PI / 2], [-28.8, 2.6, Math.PI / 2], [-24, 5.8, Math.PI], [-15.6, 5.8, Math.PI], [-14.8, 14, Math.PI / 2], [-6.2, 10.4, -Math.PI / 2], [5.8, -1, -Math.PI / 2], [5.8, 2.4, -Math.PI / 2], [-6.8, 2.4, Math.PI / 2], [-6.8, -1, Math.PI / 2], [-13.2, 1, -Math.PI / 2]] as const).map(([x, z, turn]) => decor('poster', x, z, { turn, onWall: true })),
    ...([[-26, -14.4], [-22.6, -14.4], [-26, -8.4], [-18.4, -8.4], [-15, -9.4]] as const).map(([x, z]) => decor('garments', x, z, { size: [2.2, 1.5, 1.1] })),
    ...[-14.8, -10.6].flatMap(z => [-9.6, -5.8].map(x => decor('stock', x, z, { size: [1.4, 1, 2.4], color: 0x9a7a4a }))),
    decor('stock', -0.4, -12.4, { size: [0.9, 2.3, 7] }), decor('stock', 2.9, -12.4, { size: [0.9, 2.3, 7] }), decor('stock', -9.9, 0.8, { size: [0.9, 1.9, 2.2], color: 0xd8e4dc }), decor('stock', 8.6, 0.8, { size: [0.9, 1.7, 2.4], color: 0x5ab0c0 }),
    ...([[19.6, -4.4], [22.4, -1.6], [19.8, 2.6], [22.4, 5.2]] as const).map(([x, z]) => decor('tableSet', x, z, { size: [1.5, 0.8, 1.5] })),
    ...RAKE.flatMap(x => ([[10.4, 6.6], [17, 7]] as const).map(([z, d]) => decor('seats', x, z, { size: [0.9, 1.05, d] }))),
    ...([[-9.2, 14.2, 3.4, 1.2, 1.4], [-14, -15.6, 1.8, 1.1, 1.8], [27.6, -1.6, 1.4, 1.1, 2.6]] as const).map(([x, z, w, h, d]) => decor('cans', x, z, { size: [w, h, d] })),
    decor('santaThrone', 1.5, 2.2), decor('grottoHut', -2.7, -0.9), decor('christmasTree', -0.6, 0.6), decor('giftPile', -1.9, 2.3), decor('giftPile', 0.8, -0.7, { turn: 1 }), decor('giftPile', -3.2, 1.4, { turn: 2 }),
    ...([[6, -4.9, 0x3f7c8a], [-14.4, -3.2, 0xb8862c], [15, -4.7, 0x9a3c50], [-5.4, 6.3, 0x7a5aa8], [13.9, 6.2, 0x4c7a46], [4.3, 6.2, 0xb8862c]] as const).map(([x, z, color]) => decor('kiosk', x, z, { color })),
    decor('palm', -27.8, 5), decor('palm', -27.8, -4),
    ...[[-19.2, -13.9, 0.4], [-18, -12.8, 2.2], [-22.9, -11.4, 3.6], [-21.8, -10.3, 5.3]].map(([x, z, turn]) => decor('mannequin', x, z, { y: 0.4, turn })),
    ...[[-27.6, -6.4, 0.2], [-12.9, -6.1, 5.6], [-24.4, -16.4, 2.8], [-13.4, -10.9, 4.1], [27.6, 19.6, 3.9]].map(([x, z, turn]) => decor('mannequin', x, z, { turn })),
    ...[9.3, 13.7].flatMap((x, i) => [-1.05, 0, 1.05].flatMap((o, j) => [decor('arcadeCabinet', x, -12.6 + o * 0.86, { turn: Math.PI / 2, color: [0xff4fd8, 0x4fd0ff, 0x6dff7a][(i + j) % 3] }), decor('arcadeCabinet', x, -12.6 + o * 0.86, { turn: -Math.PI / 2, color: [0xffc14f, 0xff5a4f, 0x8a6dff][(i + j) % 3] })])),
    decor('screen', -28.79, 13.6, { turn: Math.PI / 2, onWall: true }),
    ...[10.4, 13, 15.9, 18.9].map(z => decor('pins', 24.1, z)),
    decor('palm', -16.4, 1.6, { y: 0.8 }), decor('palm', -0.4, 13.8, { y: 0.8 }),
    ...([[-12, -6.6, 5.6, -6.6], [-6.4, 7.6, 5.4, 7.6], [-6, -3, 5, 4], [5, -3, -6, 4], [17, -5, 25, 0], [17, 6, 25, 1]] as const).map(([x, z, tx, tz]) => decor('lights', x, z, { y: 4.4, to: { x: tx, z: tz } })),
  ],
  wards: [
    { id: 'ward-records', label: 'Record Shop', position: { x: -8.2, y: 0, z: -8.5 } },
    { id: 'ward-starcade', label: 'Starcade', position: { x: 12, y: 0, z: -9 } },
    { id: 'ward-orpheum', label: 'Rialto Lobby', position: { x: -13, y: 0, z: 12.6 } },
    { id: 'ward-food-court', label: 'Food Court', position: { x: 16, y: 0, z: 3 } },
    { id: 'ward-comet-lanes', label: 'Comet Lanes', position: { x: 11, y: 0, z: 18.6 } },
  ],
  mirrors: [
    { id: 'mirror-harlow', position: { x: -26.6, y: 1.7, z: -17.395 }, facing: 'north', width: 1.4, height: 2.2 },
    { id: 'mirror-lobby', position: { x: -6.205, y: 1.7, z: 12 }, facing: 'west', width: 1.4, height: 2 },
    { id: 'mirror-photo', position: { x: 28.795, y: 1.7, z: -10.6 }, facing: 'west', width: 1.2, height: 2 },
  ],
  atmosphere: {
    mood: 'A dead mall still wearing its Christmas lights: neon over black shopfronts, one tree glowing in the middle.',
    fogColor: 0x1a1622, fogDensity: 0.0125,
    cues: [
      { id: 'tree-glow', kind: 'light', position: { x: -0.6, y: 4.6, z: 0.6 }, color: 0xffb26a, intensity: 0.8, radius: 13, description: 'The Christmas tree, still plugged in.' },
      { id: 'starcade-glow', kind: 'light', position: { x: 11.4, y: 4.6, z: -9.6 }, color: 0xc65aff, intensity: 0.7, radius: 10, description: 'Attract screens nobody switched off.' },
      { id: 'court-tubes', kind: 'light', position: { x: 21, y: 4.8, z: 0 }, color: 0xbfe0d8, intensity: 0.6, radius: 12, description: 'Humming food court tubes.' },
      { id: 'orpheum-projector', kind: 'light', position: { x: -20, y: 4.6, z: 13.6 }, color: 0x9fb8ff, intensity: 0.55, radius: 11, description: 'A projector running with no film.' },
      { id: 'harlow-tubes', kind: 'light', position: { x: -20.4, y: 4.8, z: -11 }, color: 0xffe2bf, intensity: 0.5, radius: 11, description: 'Display lights over the mannequins.' },
      { id: 'lanes-neon', kind: 'light', position: { x: 16, y: 4.7, z: 14.6 }, color: 0x59f0c8, intensity: 0.55, radius: 12, description: 'Lane neon.' },
      { id: 'west-exit', kind: 'light', position: { x: -20, y: 4.7, z: -1 }, color: 0xff6a5a, intensity: 0.35, radius: 9, description: 'A failing exit light.' },
      { id: 'service-tube', kind: 'light', position: { x: 3, y: 4.8, z: -19.3 }, color: 0xc8d4c4, intensity: 0.4, radius: 10, description: 'One tube left in the service corridor.' },
      { id: 'mall-muzak', kind: 'ambient', position: { x: 0, y: 2, z: 0 }, color: 0x9a8ca8, intensity: 0.2, radius: 30, description: 'Air handling and distant shutters.' },
    ],
  },
};
