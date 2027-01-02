import { area, block, decor, floor, onto, rise, sign, spawn, stairs, trim, wall, type Solid, type WallStyle } from './kit.js';
import type { GrayboxMap, MapDecor, MapLabel } from './types.js';

/*
 * The Orpheum: a picture palace of 1927, shut and rained on. -z is north; the stage is at the east end.
 *
 *  z=-21 +-------------------+-------------+--------------+--------------+
 *        | cloakroom         | LOUNGE      | DRESSING     | SCENE DOCK   |
 *        |--- - - - - - - ---|  (+1.8)     | ROOM (+1.2)  |   (+1.2)     |
 *        | upper hall (+1.8) |             |              |              |
 *  z=-10 +-- ------ -+-------+----[box]----+------------+-+-- ---- -----+
 *        |L| gallery | booth |                          |          ‖    |
 *        |A| stairs  +-------+   A U D I T O R I U M      STAGE    ‖scr |
 *        |N| LOBBY     crush      rows, centre aisle      (+1.2)   ‖een |
 *        |D| stairs    room                             |          ‖    |
 *  z=10  +- -----  --+-------+---+--- -------- ---------+-+-------------+
 *        | TEA ROOM  | YARD      | VESTIBULE              | WORKSHOP    |
 *        |             (rain)    +------------------------+             |
 *        |           |              l a n e                             |
 *  z=21  +-----------+------------------------------------+-------------+
 *
 * Two ways round to the big room and one through the middle. North: up the lobby stairs, upper hall,
 * lounge, dressing room, scene dock, and out onto the stage. South: tea room, yard and lane in the
 * rain, workshop, vestibule, stalls. The curtained door in the middle is the short way everybody watches.
 *
 * Two places let you drop into the stalls but not climb back: the projection booth and the lounge's box.
 */
const H = 5.8, UP = 1.8, STAGE = 1.2;
const GILT: WallStyle = { color: 0x8a5a48, material: 'plaster', height: H };
const ROSE: WallStyle = { color: 0x7c4a4e, material: 'plaster', height: H };
const BACKSTAGE: WallStyle = { color: 0x5f5a50, material: 'plaster', height: H };
const BRICK: WallStyle = { color: 0x5c3f36, material: 'brick', height: H };
const RAIL: WallStyle = { color: 0x6a2a2c, material: 'plaster', height: 1.05, thickness: 0.2, kind: 'cover' };
const DRAPE: WallStyle = { color: 0x5a1620, material: 'carpet', height: H - 1.6, kind: 'cover' };
const FLAT: WallStyle = { color: 0x6a5a40, material: 'wood', height: 3.4, thickness: 0.2, kind: 'cover' };

/** Seat rows [x, z of the middle, length]: two blocks either side of the aisle, a cross-aisle at x = 3.9. */
const ROWS: ReadonlyArray<readonly [number, number, number]> = [
  [-4.2, -3.6, 4], [-2, -3.6, 4], [0.2, -3.6, 4], [-4.2, 4.4, 5.6], [-2, 4.4, 5.6], [0.2, 5.4, 3.6],
  [7, -4.4, 5.6], [9.2, -5.4, 3.6], [11.4, -4.4, 5.6], [7, 4.4, 5.6], [9.2, 4.4, 5.6], [11.4, 3.4, 3.6],
];
const COLUMNS: ReadonlyArray<readonly [number, number, number]> = [[-18.4, -5.2, 0], [-18.4, 5.2, 0], [3.9, -7.4, 0], [3.9, 7.8, 0], [13.6, -8, 0], [13.6, 8, 0], [-22.6, -12.3, UP], [-13.4, -12.9, UP], [6.2, 13.4, 0]];
const RACKS: ReadonlyArray<readonly [number, number, number]> = [[-25.4, -17.8, UP], [-21.6, -18.6, UP], [-17.4, -17.6, UP], [-11.6, -18.6, UP], [7, -14.6, STAGE], [10.8, -12.6, STAGE], [14.2, -15.6, STAGE]];
const TEA_TABLES: ReadonlyArray<readonly [number, number]> = [[-22.8, 12.8], [-18.8, 15.4], [-23.6, 16.4], [-15.4, 18.4]];
const VANITIES = [6.4, 10.6, 14.8];

const solids: Solid[] = [
  ...wall('shell-north', 'x', -21, -29.175, 29.175, [], BACKSTAGE), ...wall('shell-south', 'x', 21, -29.175, 29.175, [], BRICK),
  ...wall('shell-west', 'z', -29, -20.825, 20.825, [], GILT), ...wall('shell-east', 'z', 29, -20.825, 20.825, [], BACKSTAGE),
  // The two long walls that part the big room from the ways round it.
  ...wall('north-wall', 'x', -10, -28.825, 28.825, [[-28.2, -25.4], [-17.4, -14.6], [-3.6, -0.6], [18.8, 21.4], [25.8, 28.4]], GILT),
  ...wall('south-wall', 'x', 10, -28.825, 28.825, [[-28.2, -25.6], [-17.8, -14.8], [0, 2.8], [8.6, 11.4]], GILT),
  // North side.
  ...wall('cloak-wall', 'x', -15.5, -28.825, -8.175, [[-26.6, -24], [-14, -11.4]], ROSE),
  ...wall('lounge-west', 'z', -8, -20.825, -10.175, [[-19.6, -17], [-14.2, -11.6]], ROSE),
  ...wall('lounge-east', 'z', 4, -20.825, -10.175, [[-19.4, -16.8], [-13.4, -10.8]], ROSE),
  ...wall('dock-west', 'z', 17, -20.825, -10.175, [[-19, -16.4], [-13.4, -10.8]], BACKSTAGE),
  // Lobby, booth and crush room.
  ...wall('lobby-east', 'z', -13, -9.825, 9.825, [[-9.6, -7.3], [-1.5, 1.5], [3.7, 5.8]], GILT),
  ...wall('stalls-back', 'z', -8, -9.825, 9.825, [[-7.8, -5.2], [-1.4, 1.4], [6.2, 8.8]], GILT),
  ...wall('booth-side', 'x', -3.9, -12.825, -8.175, [], GILT),
  // Stage: the great arch, and the screen with a way round behind it.
  ...wall('arch', 'z', 17, -9.825, 9.825, [[-6.4, 6.4]], GILT),
  ...onto(STAGE, ...wall('screen-back', 'z', 25.6, -5, 5, [], { ...BACKSTAGE, height: H - STAGE, thickness: 0.3 })),
  // South side.
  ...wall('tea-east', 'z', -13, 10.175, 20.825, [[11.4, 14], [17.2, 19.8]], BRICK),
  ...wall('vestibule-west', 'z', -2, 10.175, 16.675, [], BRICK), ...wall('vestibule-south', 'x', 16.5, -1.825, 14.825, [], BRICK),
  ...wall('workshop-west', 'z', 15, 10.175, 20.825, [[11.6, 14.2], [17.6, 20.2]], BRICK),
  ...wall('lane-pier-a', 'z', 3.6, 16.675, 18.7, [], BRICK), ...wall('lane-pier-b', 'z', 9.6, 18.8, 20.825, [], BRICK),

  ...COLUMNS.flatMap(([x, z, y], i) => { const c = block(`column-${i}`, 'landmark', x, z, 1.15, 1.15, H - y, 0x9a7448, 'plaster'); return y ? onto(y, c) : [c]; }),
  // --- Lobby: landing by the street doors, a gallery along the north side, stairs down either side.
  ...onto(UP, ...wall('landing-rail', 'z', -24.6, -3.8, 3.8, [], RAIL), ...wall('landing-rail-south', 'z', -24.6, 7, 9.825, [], RAIL),
    ...wall('gallery-rail', 'x', -7, -24.6, -13.175, [], RAIL)),
  block('ticket-booth', 'landmark', -17.4, 0, 1.9, 1.9, 2.6, 0x6a2a24, 'wood'), block('sweet-counter', 'cover', -20, 8.6, 4.4, 1, 1.15, 0x5a3018, 'wood'),
  // --- Crush room: a hung curtain so that nobody sees straight through from the street to the stage.
  ...wall('crush-curtain', 'z', -10.5, -1.8, 1.8, [], DRAPE), block('crush-settle', 'cover', -10.4, 5, 1.1, 2.6, 0.95, 0x6a1f2a, 'wood'),
  // --- Projection booth.
  ...onto(UP, block('projector', 'landmark', -9.9, -5.4, 1.5, 0.8, 1.5, 0x2e3436, 'metal'), block('reel-shelf', 'cover', -12.2, -5.2, 0.7, 2.2, 1.9, 0x4a4038, 'metal')),
  // --- Stalls.
  ...ROWS.map(([x, z, d], i) => block(`seats-${i}`, 'cover', x, z, 0.9, d, 1.05, 0x6a1f2a, 'wood')),
  block('fallen-chandelier', 'landmark', 4, 0.2, 2.2, 2.2, 0.9, 0x8a6a30, 'metal'), block('organ', 'landmark', 15.7, 8.3, 0.7, 2.4, 2.4, 0x4a2c1c, 'wood'),
  ...onto(UP, ...wall('box-front', 'x', -7.6, -4.4, 0.4, [], RAIL), ...wall('box-side', 'z', 0.4, -9.825, -7.5, [], RAIL)),
  // --- Stage: legs of black cloth, and what the last show left behind.
  ...onto(STAGE, ...wall('leg-north', 'z', 22.4, -7.6, -4.6, [], { ...DRAPE, color: 0x2a2226 }), ...wall('leg-south', 'z', 22.4, 4.6, 9.825, [], { ...DRAPE, color: 0x2a2226 }),
    block('stage-piano', 'landmark', 19.4, 6.6, 1.5, 2.2, 1.1, 0x1d1714, 'wood'), block('stage-crate', 'cover', 27.6, 7.4, 1.4, 1.4, 1.2, 0x6a5236, 'wood')),
  // --- Upper hall and cloakroom.
  ...onto(UP, block('hall-bar', 'cover', -19.6, -13.6, 4.6, 1, 1.15, 0x5a3018, 'wood'), ...wall('hall-screen', 'z', -10.6, -13, -10.175, [], { ...FLAT, height: 2.4, color: 0x7a5a30 }),
    ...wall('cloak-partition', 'z', -19.4, -20.825, -18.2, [], { ...ROSE, height: H - UP })),
  ...RACKS.flatMap(([x, z, y], i) => onto(y, block(`rack-${i}`, 'cover', x, z, 2.2, 1, 1.6, [0x5a3444, 0x3b4a5c, 0x62522f][i % 3], 'wood'))),
  // --- Lounge.
  ...onto(UP, block('lounge-round-seat', 'landmark', -2, -15.4, 2.4, 2.4, 0.95, 0x6a1f2a, 'wood'), block('lounge-sofa-a', 'cover', -5.8, -15.6, 1.1, 3, 0.95, 0x3f4a34, 'wood'),
    block('lounge-sofa-b', 'cover', -1.8, -19.6, 3, 1.1, 0.95, 0x3f4a34, 'wood'), ...wall('lounge-screen', 'z', 1.4, -17.4, -14.4, [], { ...FLAT, height: 2.4, color: 0x7a5a30 })),
  // --- Dressing room: three mirrors in stalls along the back wall.
  ...onto(STAGE, ...VANITIES.map((x, i) => block(`vanity-${i}`, 'cover', x, -20.2, 2.4, 0.9, 0.85, 0x7a6248, 'wood')),
    ...wall('stall-a', 'z', 8.5, -20.825, -18, [], { ...FLAT, color: 0x7d7360 }), ...wall('stall-b', 'z', 12.7, -20.825, -18, [], { ...FLAT, color: 0x7d7360 }), ...wall('dressing-screen', 'z', 7.8, -13.3, -10.9, [], { ...FLAT, height: 2.4, color: 0x7a5a30 }), block('costume-trunk', 'cover', 10.4, -10.9, 1.6, 0.9, 0.75, 0x4a3324, 'wood')),
  // --- Scene dock: painted flats leaning where they were dropped.
  ...onto(STAGE, ...wall('flat-a', 'z', 21.4, -18.4, -14, [], FLAT), ...wall('flat-b', 'x', -15.8, 24, 28.825, [], { ...FLAT, color: 0x4a5a60 }), ...wall('flat-c', 'z', 24, -13.6, -11.6, [], { ...FLAT, color: 0x6a4038 }),
    block('dock-crate-a', 'cover', 25.2, -19.8, 1.6, 1.4, 1.2, 0x6a5236, 'wood'), block('dock-crate-b', 'cover', 18.4, -14.8, 1.4, 1.6, 1.1, 0x6a5236, 'wood')),
  // --- Tea room.
  block('tea-bar', 'cover', -20.6, 19, 4.6, 1, 1.15, 0x5a3018, 'wood'), ...TEA_TABLES.map(([x, z], i) => block(`tea-table-${i}`, 'cover', x, z, 1.5, 1.5, 0.8, 0xb9a88a, 'wood')),
  ...wall('tea-screen', 'z', -20.2, 10.175, 13.6, [], { ...FLAT, height: 2.4, color: 0x7a5a30 }),
  // --- Yard and lane.
  block('skip', 'cover', -9.6, 18, 3.2, 1.6, 1.4, 0x3d5a46, 'metal'), block('yard-bins', 'cover', -12, 15.6, 1, 1.9, 1.1, 0x555b5c, 'metal'), block('lane-bins', 'cover', 6.6, 17.4, 1.9, 1, 1.1, 0x555b5c, 'metal'), block('lane-crates', 'cover', 0.6, 20, 1.6, 1.1, 1.3, 0x6a5236, 'wood'),
  // --- Vestibule.
  block('vestibule-bench-a', 'cover', 5.9, 15.6, 3.2, 1, 0.95, 0x6a1f2a, 'wood'), block('vestibule-plinth', 'landmark', 0.2, 14.6, 1.2, 1.2, 0.8, 0x8a8074, 'plaster'),
  // --- Workshop: the boiler, a bench, and shelves of film nobody sent back.
  block('boiler', 'landmark', 27.2, 12.2, 2.2, 2.4, 2.8, 0x5c4a40, 'metal'), block('film-shelf-a', 'cover', 19.4, 13.2, 0.8, 3.2, 2.2, 0x4a4038, 'metal'), block('film-shelf-b', 'cover', 23.6, 14.2, 3.2, 0.8, 2.2, 0x4a4038, 'metal'),
  block('work-bench', 'cover', 19.8, 17.5, 1.1, 3, 0.95, 0x6a5236, 'wood'), ...wall('workshop-flat', 'z', 24.9, 18.4, 20.825, [], { ...FLAT, color: 0x4a5a60 }),
];

/** Solid, but drawn by its set dressing. */
const HIDDEN = ['ticket-booth', 'projector', 'fallen-chandelier', 'boiler', 'yard-bins', 'lane-bins', 'crush-curtain-0', 'leg-north-0', 'leg-south-0', 'crush-settle', 'lounge-round-seat', 'lounge-sofa-a', 'lounge-sofa-b', 'vestibule-bench-a'];
/** Real length of a long thin thing once the layout is spread (see scale.ts). */
const spread = (length: number) => length * 1.6 + 0.3;
/** Lamps by the area marks hang at head height above whichever floor is there. */
const up = (y: number, label: MapLabel): MapLabel => ({ ...label, position: { ...label.position, y: label.position.y + y } });
const lamp = (x: number, z: number, turn: number, y = 2.5): MapDecor => decor('wallLamp', x, z, { y, turn, onWall: true });
const E = Math.PI / 2, W = -Math.PI / 2, S = Math.PI;

export const orpheumTheatreMap: GrayboxMap = {
  id: 'orpheum-theatre',
  name: 'The Orpheum',
  inspiration: 'The picture palaces of the 1920s: gilt plaster, red plush and a screen as big as a house, left shut with the film still threaded.',
  fidelityNote: 'The floor flow (a two-level lobby, a way round on each side, an aisle door in the middle and a stage at the far end) is modelled on Kino der Toten, a Call of Duty Zombies map. Everything else is original: the measurements, rooms, art, props, names and story are our own, and nothing is copied from that game.',
  bounds: { minX: -30, maxX: 30, minZ: -22, maxZ: 22 },
  floors: [
    floor('lobby-tiles', -29, -13, -10, 10, 0xa8937c, 'tile'),
    floor('hall-carpet', -29, -8, -15.5, -10, 0x9a3a34, 'carpet'), floor('cloak-boards', -29, -8, -21, -15.5, 0x6e4a30, 'wood'),
    floor('lounge-carpet', -8, 4, -21, -10, 0x4c6a4a, 'carpet'),
    floor('dressing-boards', 4, 17, -21, -10, 0x8a6a4a, 'wood'), floor('dock-boards', 17, 29, -21, -10, 0x5e4a38, 'wood'),
    floor('booth-boards', -13, -8, -10, -3.9, 0x4e4038, 'wood'), floor('crush-carpet', -13, -8, -3.9, 10, 0x9a3a34, 'carpet'),
    floor('stalls-carpet', -8, 17, -10, 10, 0x8c2f30, 'carpet'), floor('stage-boards', 17, 29, -10, 10, 0x7a5636, 'wood'),
    floor('tea-tiles', -29, -13, 10, 21, 0x9c9a86, 'tile'),
    floor('yard-ground', -13, -2, 10, 21, 0x34383c, 'asphalt', { openSky: true }), floor('lane-ground', -2, 15, 16.5, 21, 0x34383c, 'asphalt', { openSky: true }),
    floor('vestibule-carpet', -2, 15, 10, 16.5, 0x9a3a34, 'carpet'), floor('workshop-floor', 15, 29, 10, 21, 0x6a665e, 'concrete'),
  ],
  geometry: [
    ...solids.map(s => HIDDEN.includes(s.box.id) ? { ...s.box, hidden: true } : s.box),
    // A brass rail along every parapet.
    ...solids.filter(s => /-rail|box-/.test(s.box.id)).map(({ box: b }) => trim(`${b.id}-cap`, b.position.x, b.position.y + 0.55, b.position.z, b.size.x > 0.5 ? b.size.x : 0.3, 0.07, b.size.z > 0.5 ? b.size.z : 0.3, 0xc09a4a, 'metal')),
    ...COLUMNS.flatMap(([x, z, y], i) => [trim(`column-base-${i}`, x, y + 0.16, z, 1.45, 0.32, 1.45, 0x6a4a2c, 'plaster'), trim(`column-cap-${i}`, x, H - 0.45, z, 1.6, 0.5, 1.6, 0xb8923e, 'plaster')]),
    trim('ghost-light-stand', 24.4, 2.1, -17.6, 0.06, 1.8, 0.06, 0x2a2c2e, 'metal'), trim('ghost-light-foot', 24.4, STAGE + 0.05, -17.6, 0.5, 0.08, 0.5, 0x2a2c2e, 'metal'),
    // Street doors, chained. Whoever locked up did it from inside.
    ...[-1.9, 0, 1.9].map((z, i) => trim(`street-door-${i}`, -28.78, UP + 1.45, z, 0.08, 2.8, 1.6, 0x55697a, 'glass')), trim('street-chain', -28.7, UP + 1.15, 0, 0.08, 0.14, 1.3, 0x9a9c98, 'metal'),
    // Plaster over the great arch.
    trim('arch-head', 17, 5.35, 0, 0.42, 0.9, 13, 0xa07c34, 'plaster', 'wall'),
  ],
  collisions: solids.map(s => s.collision),
  rises: [
    rise('lobby-landing', -28.8, -24.6, -9.9, 9.9, UP, 0x9a3a34, 'carpet'), rise('lobby-gallery', -24.6, -13, -9.9, -7, UP, 0x9a3a34, 'carpet'),
    stairs('grand-steps-north', -24.6, -20.2, -6.9, -3.8, 'west', UP, 0xb09a80, 'tile'), stairs('grand-steps-south', -24.6, -20.2, 3.8, 7, 'west', UP, 0xb09a80, 'tile'),
    rise('upper-hall', -28.8, -8, -15.5, -9.9, UP, 0x9a3a34, 'carpet'), rise('cloakroom', -28.8, -8, -20.8, -15.5, UP, 0x6e4a30, 'wood'), rise('lounge', -8, 4, -20.8, -9.9, UP, 0x4c6a4a, 'carpet'),
    rise('lounge-box', -4.4, 0.4, -9.9, -7.6, UP, 0x4c6a4a, 'carpet'), rise('projection-booth', -13, -8, -9.9, -3.9, UP, 0x4e4038, 'wood'),
    rise('dressing-room', 4, 17, -20.8, -9.9, STAGE, 0x8a6a4a, 'wood'), stairs('dressing-steps-a', 4, 5.4, -19.4, -16.8, 'west', UP, 0x6e4a30, 'wood', STAGE), stairs('dressing-steps-b', 4, 5.4, -13.4, -10.8, 'west', UP, 0x6e4a30, 'wood', STAGE),
    rise('scene-dock', 17, 28.8, -20.8, -9.9, STAGE, 0x5e4a38, 'wood'), rise('stage', 17, 28.8, -9.9, 9.9, STAGE, 0x7a5636, 'wood'),
    stairs('stage-steps-north', 15.2, 17, -5.8, -3.4, 'east', STAGE, 0x6a4a30, 'wood'), stairs('stage-steps-south', 15.2, 17, 3.4, 5.8, 'east', STAGE, 0x6a4a30, 'wood'),
    rise('tea-landing', -28.8, -25.2, 9.9, 11.6, UP, 0x9c9a86, 'tile'), stairs('tea-steps', -28.8, -25.2, 11.6, 15, 'north', UP, 0x8a8876, 'tile'),
    rise('loading-dock', -5.8, -2.2, 10.2, 13.4, 1, 0x6a665e, 'concrete'), stairs('dock-steps', -7.6, -5.8, 10.8, 12.8, 'east', 1, 0x5e5a54, 'concrete'),
  ],
  machine: { id: 'projector', label: 'projector', position: { x: -11.2, y: 0, z: -7.4 }, center: { x: -2.4, y: 4.2, z: -2.6 }, radius: 17, color: 0xdfe6ff },
  spawns: [
    spawn('scene-dock', 'entity', 27, -18.4), spawn('workshop', 'entity', 27.4, 17.6), spawn('behind-screen', 'entity', 27.4, 0),
    spawn('lobby', 'human', -20.6, 0), spawn('landing', 'human', -26.6, 2), spawn('upper-hall', 'human', -15.6, -11.8), spawn('cloakroom', 'human', -23.4, -16.8), spawn('lounge', 'human', -4, -12.4),
    spawn('tea-room', 'human', -24.6, 19), spawn('yard', 'human', -8, 14.8), spawn('stalls-back', 'human', -6.4, 3), spawn('stalls-front', 'human', 13.4, 1), spawn('vestibule', 'human', 9.8, 14), spawn('crush-room', 'human', -11.8, 7.8),
    spawn('dressing-room', 'either', 8.6, -16.4), spawn('lounge-north', 'either', 1.8, -19.4), spawn('tea-door', 'either', -15.6, 13.6), spawn('lane', 'either', 12.6, 18.4), spawn('gallery', 'either', -18.6, -8.5),
  ],
  labels: [
    up(UP, area('area-hall', 'Upper hall', -20.6, -10.2, 'south')), up(UP, area('area-cloak', 'Cloakroom', -28.8, -18, 'east')),
    up(UP, area('area-lounge', 'Lounge', -4, -20.8, 'north')), up(STAGE, area('area-dock', 'Scene dock', 28.8, -12.6, 'west')),
    area('area-stalls', 'Stalls', -7.8, 3.8, 'east'), up(STAGE, area('area-stage', 'Stage', 19.6, 9.8, 'south')), area('area-crush', 'Crush room', -12.8, 4.4, 'east'),
    area('area-tea', 'Tea room', -13.2, 16.6, 'west'), area('area-yard', 'Yard', -2.2, 15.2, 'west'), area('area-lane', 'Lane', 12, 16.7, 'north'), area('area-workshop', 'Workshop', 15.2, 16, 'east'),
  ],
  signs: [
    sign('sign-palace', 'The Orpheum', -13.21, 4.55, 0, 'west', 5.4, 'neon', 0xffb04a), sign('sign-film', 'TONIGHT: THE EMPTY SEAT', -13.2, 3.55, 0, 'west', 4.4, 'painted', 0xf2ead0),
    sign('sign-notice', 'NO REFUNDS ONCE THE LIGHTS GO DOWN', -28.78, 5, 0, 'east', 4.6, 'painted', 0xe8d9a8), sign('sign-silence', 'QUIET! THEY CAN HEAR YOU', 17.2, 3.6, -9, 'east', 2.4, 'painted', 0xe8d9a8),
    sign('sign-tea', 'Teas & Ices', -20.6, 3.7, 20.79, 'south', 3.4, 'neon', 0x8fe0c0), sign('sign-lane', 'Every evening at 8', -10.4, 3.9, 10.2, 'north', 3.4, 'neon', 0xff5a4a),
  ],
  decor: [
    decor('ticketBooth', -17.4, 0, { turn: W }), decor('filmProjector', -9.9, -5.4, { turn: E, y: 0 }), decor('movieScreen', 25.4, 0, { turn: W, y: STAGE, onWall: true, to: { x: -9.4, z: -5.4 } }),
    ...ROWS.map(([x, z, d]) => decor('seats', x, z, { turn: S, size: [0.9, 1.05, spread(d)] })),
    decor('grandChandelier', 4, 0.2, { y: 0.4, scale: 0.75 }), decor('organPipes', 15.7, 8.3, { turn: W, scale: 0.9 }),
    decor('curtain', -10.5, 0, { turn: E, size: [6, 4.2, 0] }), decor('curtain', 17.3, -5.95, { turn: E, size: [1.8, 4.6, 0] }), decor('curtain', 17.3, 5.95, { turn: E, size: [1.8, 4.6, 0] }),
    decor('curtain', 22.4, -6.1, { turn: E, size: [spread(3), 4.2, 0], color: 0x2c2228 }), decor('curtain', 22.4, 7.21, { turn: E, size: [spread(5.2), 4.2, 0], color: 0x2c2228 }),
    decor('settee', -10.4, 5, { turn: E, size: [2.6, 0.95, 1.1] }), decor('settee', -2, -15.4, { size: [2.4, 0.95, 2.4] }), decor('settee', -5.8, -15.6, { turn: E, size: [spread(3), 0.95, 1.1], color: 0x3f5238 }), decor('settee', -1.8, -19.6, { size: [spread(3), 0.95, 1.1], color: 0x3f5238 }), decor('settee', 5.9, 15.6, { turn: S, size: [spread(3.2), 0.95, 1] }),
    ...([[21.4, -16.2, E, 4.4], [26.41, -15.8, 0, 4.825], [24, -12.6, E, 2], [24.9, 19.61, E, 2.425]] as const).map(([x, z, turn, long]) => decor('backdrop', x, z, { turn, size: [spread(long), 3.4, 0.2] })),
    decor('rain', -7.5, 15.5, { size: [16.5, 9, 16.5] }), decor('rain', 6.5, 18.75, { size: [26, 9, 6.4] }),
    ...RACKS.map(([x, z]) => decor('garments', x, z, { size: [2.2, 1.6, 1] })), ...VANITIES.map(x => decor('vanity', x, -20.2)),
    ...TEA_TABLES.map(([x, z]) => decor('tableSet', x, z, { size: [1.5, 0.8, 1.5], color: 0xe4dcc8 })), decor('bottles', -20.6, 20.7, { y: 1.3, turn: S }), decor('bottles', -19.6, -15.2, { y: 1.3 }),
    decor('cans', -20, 8.6, { size: [4.4, 1.15, 1] }), decor('cans', -20.6, 19, { size: [4.6, 1.15, 1] }), decor('cans', -19.6, -13.6, { size: [4.6, 1.15, 1] }),
    decor('filmCans', 19.4, 13.2, { size: [0.8, 2.2, spread(3.2)] }), decor('filmCans', 23.6, 14.2, { size: [spread(3.2), 2.2, 0.8] }), decor('filmCans', -12.2, -5.2, { size: [0.7, 1.9, spread(2.2)] }),
    decor('boiler', 27.2, 12.2, { turn: W }), decor('dustbins', -12, 15.6, { turn: E }), decor('dustbins', 6.6, 17.4), decor('statue', 0.2, 14.6, { y: 0.8, scale: 0.8 }), decor('palm', -2, -15.4, { y: 0.95 }), decor('palm', -9.2, 9, {}), decor('palm', 13.8, 15.6), decor('palm', -14, 9),
    // The cast, still waiting for their call.
    decor('mannequin', 10.8, -14.6, { turn: 0.4 }), decor('mannequin', 5.2, -15.4, { turn: 2 }), decor('mannequin', 15.8, -20, { turn: 5.4 }), decor('mannequin', 18.2, -19.8, { turn: 0.8 }), decor('mannequin', 0.6, 2.9, { turn: E }), decor('dustSheet', 23.2, -19.4), decor('dustSheet', 28, -13), decor('typewriter', 19.8, 17.5, { y: 0.95, turn: E }),
    ...([[-28.8, -6, E], [-28.8, 6, E], [-13.2, -4.4, W], [-13.2, 6.6, W], [-10.4, 9.8, S], [3.8, 10.2, 0], [6.8, 10.2, 0], [12.9, 10.2, 0], [9.4, 16.3, S], [2.2, 16.3, S], [6.6, 16.7, 0], [-24, 10.2, 0], [22, 10.2, 0]] as const).map(([x, z, turn]) => decor('poster', x, z, { turn, onWall: true })),
    ...([[-23.4, -9.8, 0], [-18.6, -9.8, 0], [-22, -10.2, S], [-12, -10.2, S], [-7.8, -15.4, E], [-6, -10.2, S], [2.4, -10.2, S]] as const).map(([x, z, turn]) => lamp(x, z, turn, UP + 2.2)),
    ...([[-6, -9.8, 0], [8.4, -9.8, 0], [-6, 9.8, S], [5.6, 9.8, S], [15.4, 9.8, S], [-13.2, 3, W], [4.8, 10.2, 0], [-23, 10.2, 0]] as const).map(([x, z, turn]) => lamp(x, z, turn)),
  ],
  wards: [
    { id: 'ward-lobby', label: 'Lobby', position: { x: -15.8, y: 0, z: 5 } },
    { id: 'ward-lounge', label: 'Lounge', position: { x: -4.2, y: 0, z: -17.8 } },
    { id: 'ward-stage', label: 'Stage', position: { x: 20.4, y: 0, z: 0 } },
    { id: 'ward-workshop', label: 'Workshop', position: { x: 22.4, y: 0, z: 18 } },
    { id: 'ward-yard', label: 'Yard', position: { x: -6.4, y: 0, z: 17.2 } },
  ],
  mirrors: [
    { id: 'mirror-hall', position: { x: -28.8, y: UP + 1.7, z: -12.8 }, facing: 'east', width: 1.4, height: 2.2 },
    { id: 'mirror-dressing', position: { x: 14, y: STAGE + 1.75, z: -10.2 }, facing: 'south', width: 1.3, height: 2 },
    { id: 'mirror-tea', position: { x: -28.8, y: 1.8, z: 17.6 }, facing: 'east', width: 1.3, height: 2 },
  ],
  atmosphere: {
    mood: 'Red plush gone brown, gilt in the torchlight, rain on the yard and one white screen that will not go out.',
    fogColor: 0x24141a, fogDensity: 0.0118,
    cues: [
      { id: 'screen-light', kind: 'light', position: { x: 25, y: 1.4, z: 0 }, color: 0xaebfe8, intensity: 0.75, radius: 14, description: 'What the screen gives back.' },
      { id: 'lobby-chandelier', kind: 'light', position: { x: -20.8, y: 5, z: 0 }, color: 0xffbe72, intensity: 0.8, radius: 13, description: 'The lobby chandelier, on for nobody.' },
      { id: 'stalls-dome', kind: 'light', position: { x: -1.6, y: 5, z: 1.4 }, color: 0xff9a5a, intensity: 0.55, radius: 13, description: 'House lights, almost down.' },
      { id: 'hall-lamps', kind: 'light', position: { x: -17, y: 5, z: -12.4 }, color: 0xffb765, intensity: 0.5, radius: 10, description: 'The bar on the upper floor.' },
      { id: 'lounge-lamp', kind: 'light', position: { x: -2, y: 5, z: -14.6 }, color: 0xffcf8a, intensity: 0.5, radius: 10, description: 'A shaded lamp over the round seat.' },
      { id: 'dressing-bulbs', kind: 'light', position: { x: 10.6, y: 3.9, z: -20.83 }, color: 0xffe0b0, intensity: 0.6, radius: 10, description: 'Bulbs round the make-up mirrors.' },
      { id: 'ghost-light', kind: 'light', position: { x: 24.4, y: 3.2, z: -17.6 }, color: 0xffd9a0, intensity: 0.45, radius: 9, description: 'The one bulb a theatre never switches off.' },
      { id: 'tea-lamps', kind: 'light', position: { x: -20.4, y: 4.6, z: 15.4 }, color: 0xffc890, intensity: 0.55, radius: 11, description: 'Green glass over the tables.' },
      { id: 'yard-lamp', kind: 'light', position: { x: -4, y: 3.8, z: 10.2 }, color: 0xa8c0e8, intensity: 0.6, radius: 12, description: 'A cold lamp over the loading dock.' },
      { id: 'boiler-glow', kind: 'light', position: { x: 26.4, y: 1.3, z: 12.2 }, color: 0xff7a2e, intensity: 0.5, radius: 10, description: 'The boiler door does not quite shut.' },
      { id: 'house-ambience', kind: 'ambient', position: { x: 0, y: 2, z: 0 }, color: 0x9a7c70, intensity: 0.2, radius: 30, description: 'Rain on a big roof, and film ticking through a gate.' },
    ],
  },
};
