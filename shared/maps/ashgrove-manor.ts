import { decor, rise, stairs } from './kit.js';
import type {
  AtmosphereCue,
  GrayboxMap,
  MapBox,
  MapCollision,
  MapFloor,
  MapLabel,
  MapSpawn,
} from './types.js';

/*
 * Ashgrove Manor: one sealed ground floor. Room units; -z is "north".
 *
 *  z=-20 ============================ SERVANTS' PASSAGE ==============================+
 *   S   | CHAPEL (pews, altar)      | CELLAR STAIR hall | STUDY          |            |
 *   E   |                           |  (stairwell)      |                | CONSERV-   |
 *   R   +----------- z=-5.5 --------+------ z=-9 -------+----------------+ ATORY      |
 *   V   | MUSIC ROOM (piano)        | COLLAPSED BALLROOM (rubble,      | BILLIARD   | (glass,    |
 *   A   |                           |  fallen chandelier)  | ROOM       |  planters, |
 *   N   +----------- z=6 -----------+-------------+------------+--------+  fountain) |
 *   T   | NURSERY                   | ENTRANCE    | KITCHEN             |            |
 *   S   |                           |  HALL       |                     |            |
 *  z=20 ============================= LONG GALLERY =================================+
 *
 * The servants' passage wraps north and west, the long gallery runs south and the
 * conservatory closes the east side, so the whole house is one outer loop with many
 * inner shortcuts. Every room has at least two doors.
 */

/** Wall height of the whole house: old, high-ceilinged rooms (was 3.6, a crawlspace once spread 1.6x). */
const WALL_HEIGHT = 4.8;

type Solid = { box: MapBox; collision: MapCollision };
type Material = NonNullable<MapBox['material']>;

const WALL = 0x574d43;
const WALL_DARK = 0x463d35;
const GLASS = 0x7f9c96;
const OAK = 0x4a3a2b;
const STONE = 0x6c675e;

function block(
  id: string, kind: MapBox['kind'], x: number, z: number, width: number, depth: number, height: number,
  color: number, material: Material, purpose: string, y = height / 2,
): Solid {
  return {
    box: { id, kind, position: { x, y, z }, size: { x: width, y: height, z: depth }, color, material, collisionId: `${id}-collision` },
    collision: { id: `${id}-collision`, minX: x - width / 2, maxX: x + width / 2, minZ: z - depth / 2, maxZ: z + depth / 2, purpose },
  };
}

function deco(id: string, kind: MapBox['kind'], x: number, y: number, z: number, width: number, height: number, depth: number, color: number, material: Material): MapBox {
  return { id, kind, position: { x, y, z }, size: { x: width, y: height, z: depth }, color, material };
}

/**
 * A straight wall along `axis` at `fixed`, from `start` to `end`, with door gaps cut out.
 * Each door is [from, to] along the same axis.
 */
function wallWithDoors(
  id: string, axis: 'x' | 'z', fixed: number, start: number, end: number, doors: Array<[number, number]>,
  color = WALL, material: Material = 'plaster', height = WALL_HEIGHT, thickness = 0.35,
): Solid[] {
  const pieces: Solid[] = [];
  let cursor = start;
  const cuts = [...doors].sort((a, b) => a[0] - b[0]);
  cuts.push([end, end]);
  cuts.forEach(([from, to], index) => {
    if (from - cursor > 0.05) {
      const middle = (cursor + from) / 2;
      const length = from - cursor;
      pieces.push(axis === 'x'
        ? block(`${id}-${index}`, 'wall', middle, fixed, length, thickness, height, color, material, `${id} wall`)
        : block(`${id}-${index}`, 'wall', fixed, middle, thickness, length, height, color, material, `${id} wall`));
    }
    cursor = Math.max(cursor, to);
  });
  return pieces;
}

const walls: Solid[] = [
  // Sealed outer shell (boarded windows are detail only).
  ...wallWithDoors('shell-north', 'x', -20, -28.175, 28.175, [], WALL_DARK),
  ...wallWithDoors('shell-south', 'x', 20, -28.175, 28.175, [], WALL_DARK),
  ...wallWithDoors('shell-west', 'z', -28, -19.825, 19.825, [], WALL_DARK),
  ...wallWithDoors('shell-east', 'z', 28, -19.825, 19.825, [], WALL_DARK),

  // Servants' passage (north run): narrow service doors into chapel, stair hall and study.
  ...wallWithDoors('servants-north', 'x', -16.6, -24.775, 17, [[-20, -17.4], [3.8, 6.4], [11, 13.6]], WALL_DARK),
  // Servants' passage (west run): doors into music room and nursery.
  ...wallWithDoors('servants-west', 'z', -24.6, -16.6, 16.6, [[-1.8, 0.8], [10, 12.6]], WALL_DARK),
  // Long gallery (south run): nursery, entrance hall and kitchen open onto it.
  ...wallWithDoors('long-gallery', 'x', 16.6, -24.775, 17, [[-16, -13.4], [-1.5, 1.5], [10, 12.6]]),
  // Conservatory glass wall: study, billiard room and kitchen doors; both corridor ends open.
  ...wallWithDoors('conservatory-glass', 'z', 17, -16.6, 16.6, [[-14, -11.4], [-2, 0.6], [11, 13.6]], GLASS, 'glass'),

  // Inner partitions.
  ...wallWithDoors('chapel-east', 'z', -7, -16.6, 6, [[-14.2, -11.6], [-8.7, -6.1], [-4.2, -1.6]]),
  ...wallWithDoors('nursery-east', 'z', -7, 6, 16.6, [[11, 13.6]]),
  ...wallWithDoors('chapel-south', 'x', -5.5, -24.6, -7, [[-12, -9.4]]),
  ...wallWithDoors('middle-south', 'x', 6, -24.6, 17, [[-20.2, -17.6], [-14.05, -11.95], [-1.3, 1.3], [13, 15.6]]),
  ...wallWithDoors('ballroom-north', 'x', -9, -6.825, 17, [[-6.825, -4.2], [4.2, 6.6], [12, 14.6]]),
  ...wallWithDoors('stair-hall-east', 'z', 7, -16.6, -9, [[-14.6, -12]]),
  ...wallWithDoors('ballroom-east', 'z', 9, -9, 6, [[-2.6, 0]]),
  ...wallWithDoors('entrance-east', 'z', 5, 6, 16.6, [[9, 11.6]]),
  // Arches half across the long passages: you hear someone coming before you see them.
  ...wallWithDoors('gallery-arch-a', 'z', -11, 18.2, 19.825, []), ...wallWithDoors('gallery-arch-b', 'z', -4.2, 16.775, 18.2, []), ...wallWithDoors('gallery-arch-c', 'z', 6.4, 18.3, 19.825, []),
  ...wallWithDoors('servants-arch-a', 'z', -14, -19.825, -18.3, [], WALL_DARK), ...wallWithDoors('servants-arch-b', 'z', 0, -18.1, -16.775, [], WALL_DARK), ...wallWithDoors('servants-arch-c', 'z', 8.6, -19.825, -18.3, [], WALL_DARK),
  ...wallWithDoors('servants-arch-d', 'x', -7, -27.825, -26.3, [], WALL_DARK), ...wallWithDoors('servants-arch-e', 'x', 5, -26.2, -24.775, [], WALL_DARK),
];

const furnishings: Solid[] = [
  // CHAPEL: altar against the west wall, three pew columns split by a centre aisle.
  block('chapel-altar', 'landmark', -23.725, -11, 1.4, 3, 1.1, STONE, 'concrete', 'chapel altar', 1),
  block('chapel-organ', 'landmark', -9.6, -15.9, 3, 0.8, 3, OAK, 'wood', 'chapel organ', 2.9),
  ...[-20.5, -16.5, -12.5].flatMap((x, i) => [
    block(`chapel-pew-north-${i}`, 'cover', x, -13.7, 0.7, 2.6, 0.95, OAK, 'wood', 'chapel pew'),
    block(`chapel-pew-south-${i}`, 'cover', x, -8.3, 0.7, 2.6, 0.95, OAK, 'wood', 'chapel pew'),
  ]),

  // CELLAR STAIR: the stairwell is fenced by a balustrade; the steps below are visual only.
  block('cellar-stairwell', 'landmark', 0, -14.0125, 7.2, 4.825, 0.06, 0x0c0b0a, 'concrete', 'balustraded cellar stairwell (no descent)'),

  // STUDY: desk in the middle so both service and billiard doors have a way around it.
  block('study-desk', 'cover', 12, -12.8, 2.6, 1.4, 0.9, 0x3f2f22, 'wood', 'study desk'),
  block('study-bookcase', 'cover', 15, -16, 3, 0.8, 2.4, OAK, 'wood', 'study bookcase'),

  // MUSIC ROOM: grand piano and a folding screen that breaks the door-to-door view.
  block('music-piano', 'landmark', -18, 1, 2.6, 1.6, 1, 0x1d1714, 'wood', 'grand piano'),
  block('music-screen', 'cover', -13, -2, 0.3, 3, 1.9, 0x5c4a3a, 'wood', 'folding screen'),
  block('music-harp-case', 'cover', -9.2, 4.6, 1.2, 1.4, 1.8, OAK, 'wood', 'harp case'),

  // COLLAPSED BALLROOM: rubble, a fallen chandelier, a split beam and a corner dais.
  block('ballroom-fallen-chandelier', 'landmark', 2.6, -2, 2.4, 2.4, 0.9, 0x6b5733, 'metal', 'fallen chandelier'),
  block('ballroom-broken-beam', 'cover', -0.6, 2.8, 5, 0.6, 0.7, 0x3a2d22, 'wood', 'fallen roof beam'),
  block('ballroom-rubble-east', 'cover', 6.2, 2.6, 2, 2.2, 1.6, 0x6a6258, 'plaster', 'collapsed ceiling rubble'),

  // BILLIARD ROOM: the table splits the room into two lanes.
  block('billiard-table', 'landmark', 13, -2.3, 2, 4, 0.9, 0x23402c, 'wood', 'billiard table'),
  block('billiard-cabinet', 'cover', 16.2, 4.4, 1, 2, 2, OAK, 'wood', 'drinks cabinet'),

  // NURSERY.
  block('nursery-wardrobe', 'cover', -23.5, 7.2, 1.8, 1.8, 2.3, 0x3a2f27, 'wood', 'nursery wardrobe'),
  block('nursery-crib', 'cover', -15.5, 11.5, 2.2, 1.2, 1.1, 0x6c5a48, 'wood', 'iron crib'),
  block('nursery-rocking-horse', 'landmark', -11, 8.6, 1.4, 0.6, 1.1, 0x6e4a32, 'wood', 'rocking horse'),
  block('nursery-toy-chest', 'cover', -20.5, 15.4, 1.8, 0.9, 0.8, 0x5a3e2c, 'wood', 'toy chest'),

  // ENTRANCE HALL.
  block('entrance-hall-table', 'cover', 3, 13.5, 1, 2, 0.9, OAK, 'wood', 'hall table'),
  block('entrance-coat-stand', 'cover', -6.2, 15.6, 0.6, 0.6, 1.9, 0x2e241c, 'wood', 'coat stand'),

  // KITCHEN.
  block('kitchen-range', 'cover', 16, 9, 1.4, 2.4, 1, 0x2c2c2a, 'metal', 'iron range'),
  block('kitchen-table', 'cover', 10, 12.5, 3, 1.6, 0.9, 0x5a4a38, 'wood', 'kitchen table'),
  block('kitchen-counter', 'cover', 7.4, 16, 4, 0.8, 1, 0x56514a, 'concrete', 'scullery counter'),

  // CONSERVATORY: a central aisle with planters, ferns, a dry fountain and a brick potting wall.
  block('conservatory-planter-nw', 'cover', 19.2, -12, 1.6, 4.4, 0.8, 0x4a3a30, 'brick', 'raised planter'),
  block('conservatory-planter-ne', 'cover', 25.8, -14, 1.6, 4.4, 0.8, 0x4a3a30, 'brick', 'raised planter'),
  block('conservatory-fern-west', 'cover', 19.4, -4.5, 1.4, 1.4, 2.4, 0x2b3a26, 'vegetation', 'overgrown fern'),
  block('conservatory-fern-east', 'cover', 25.6, -7.5, 1.6, 1.6, 2.4, 0x2b3a26, 'vegetation', 'overgrown fern'),
  block('conservatory-fountain', 'landmark', 22.5, 1, 3, 3, 0.7, 0x6f6d66, 'concrete', 'dry fountain', 1.15),
  block('conservatory-potting-wall', 'cover', 24.4, 7, 0.4, 5, 2.2, 0x5a3a30, 'brick', 'brick potting wall'),
  block('conservatory-palm', 'cover', 19.6, 8, 1.4, 1.4, 2.6, 0x2b3a26, 'vegetation', 'dead palm in a tub'),
  block('conservatory-banana-north', 'cover', 22.4, -10.6, 1.8, 1.8, 3, 0x2b3a26, 'vegetation', 'banana palm gone wild'),
  block('conservatory-banana-south', 'cover', 22, 11, 1.8, 1.8, 3, 0x2b3a26, 'vegetation', 'banana palm gone wild'),
  block('conservatory-bench', 'cover', 25.6, 13.5, 1, 3, 0.9, 0x5a4a38, 'wood', 'potting bench'),

  // Corridor clutter breaks the long passage sightlines without closing them.
  block('servants-linen-cart', 'cover', -6, -19.2, 1.6, 1, 1.2, 0x5b544a, 'wood', 'linen cart'),
  block('servants-crates', 'cover', -27.375, -3.5, 0.9, 1.6, 1.3, 0x6b5a40, 'wood', 'stacked crates'),
  block('gallery-plinth-east', 'cover', 4.5, 19.2, 1.2, 1.2, 1.4, STONE, 'concrete', 'bust plinth'),
];

const details: MapBox[] = [
  // Cellar stair silhouette: balustrade rails and descending dark treads (no traversal).
  deco('cellar-rail-west', 'detail', -3.6, 0.95, -14, 0.12, 0.1, 4.8, 0x3f3226, 'wood'),
  deco('cellar-rail-east', 'detail', 3.6, 0.95, -14, 0.12, 0.1, 4.8, 0x3f3226, 'wood'),
  deco('cellar-rail-south', 'detail', 0, 0.95, -11.6, 7.2, 0.1, 0.12, 0x3f3226, 'wood'),
  ...[-3.6, -1.2, 1.2, 3.6].map((x, i) => deco(`cellar-baluster-${i}`, 'detail', x, 0.5, -11.6, 0.14, 1, 0.14, 0x3f3226, 'wood')),
  ...[0, 1, 2, 3, 4].map(i => deco(`cellar-tread-${i}`, 'detail', 0, 0.07, -12.2 - i * 0.9, 6.4, 0.02, 0.5, [0x3a3129, 0x2e2721, 0x231e1a, 0x191614, 0x100e0d][i], 'wood')),

  // Chapel: lectern, candle stands and a dim stained-glass panel on the north wall.
  deco('chapel-stained-glass', 'landmark', -13.6, 3.2, -16.4, 4, 2.2, 0.06, 0x4a2a3a, 'glass'),
  deco('chapel-cross-beam', 'detail', -24.3, 2.6, -11, 0.1, 0.16, 1.4, 0x8a7a5a, 'wood'),
  deco('chapel-cross-post', 'detail', -24.3, 2.3, -11, 0.1, 1.6, 0.16, 0x8a7a5a, 'wood'),
  deco('chapel-candle-stand-a', 'detail', -23.6, 1.4, -13.2, 0.12, 0.6, 0.12, 0xd8c08a, 'plaster'),
  deco('chapel-candle-stand-b', 'detail', -23.6, 1.4, -8.8, 0.12, 0.6, 0.12, 0xd8c08a, 'plaster'),

  // Ballroom: holed ceiling slabs and a sagging timber overhead.
  deco('ballroom-ceiling-west', 'building', -3.5, 4.5, -1.5, 7, 0.3, 15, 0x3a332c, 'plaster'),
  deco('ballroom-ceiling-east', 'building', 7, 4.5, -5, 4, 0.3, 8, 0x3a332c, 'plaster'),
  deco('ballroom-sagging-timber', 'detail', 2, 4.05, 1, 0.3, 0.3, 9, 0x3a2d22, 'wood'),

  // Music room: piano lid and music stands.
  deco('music-piano-lid', 'detail', -18.6, 1.5, 1, 1.6, 0.06, 1.5, 0x1d1714, 'wood'),
  deco('music-stand-a', 'detail', -14.5, 0.7, 3.5, 0.5, 1.4, 0.06, 0x3a3a3a, 'metal'),
  deco('music-stand-b', 'detail', -21, 0.7, -3, 0.5, 1.4, 0.06, 0x3a3a3a, 'metal'),

  // Conservatory: glass roof mullions and a fountain spout.
  ...[-15, -9, -3, 3, 9, 15].map((z, i) => deco(`conservatory-mullion-${i}`, 'detail', 22.5, 4.55, z, 11, 0.12, 0.12, 0x2e3b38, 'metal')),
  deco('conservatory-fountain-spout', 'landmark', 22.5, 2.1, 1, 0.5, 1.2, 0.5, 0x7d7b73, 'concrete'),
  deco('conservatory-roof-glass', 'detail', 22.5, 4.7, 0, 10.8, 0.04, 39.6, 0x2a3a3c, 'glass'),

  // Entrance: barred front door on the south shell, visible from the long gallery.
  deco('front-door-barred', 'landmark', 0, 1.4, 19.78, 2.4, 2.8, 0.1, 0x3a2b1f, 'wood'),
  deco('front-door-bar', 'detail', 0, 1.3, 19.7, 3, 0.2, 0.12, 0x5a5a58, 'metal'),
  deco('billiard-lamp', 'detail', 13, 2.6, -2.3, 1, 0.12, 2.6, 0x3e3a2a, 'metal'),

  // Boarded windows along the shell.
  ...([[-16, -19.78], [8, -19.78], [-12, 19.78], [12, 19.78]] as const).map(([x, z], i) =>
    deco(`boarded-window-${i}`, 'detail', x, 1.9, z, 2, 1.4, 0.08, 0x3a2e22, 'wood')),
];

const floors: MapFloor[] = [
  { id: 'servants-passage-floor', x: -1.5, z: 0, width: 53, depth: 39.6, color: 0x35302b, material: 'concrete' },
  { id: 'chapel-floor', x: -15.8, z: -11.05, width: 17.6, depth: 11.1, color: 0x4b4640, material: 'plaster' },
  { id: 'music-room-floor', x: -15.8, z: 0.25, width: 17.6, depth: 11.5, color: 0x4f3f33, material: 'wood' },
  { id: 'nursery-floor', x: -15.8, z: 11.3, width: 17.6, depth: 10.6, color: 0x5a4a3e, material: 'wood' },
  { id: 'stair-hall-floor', x: 0, z: -12.8, width: 14, depth: 7.6, color: 0x463b31, material: 'wood' },
  { id: 'study-floor', x: 12, z: -12.8, width: 10, depth: 7.6, color: 0x4a3c30, material: 'wood' },
  { id: 'ballroom-floor', x: 1, z: -1.5, width: 16, depth: 15, color: 0x5e5244, material: 'wood' },
  { id: 'billiard-floor', x: 13, z: -1.5, width: 8, depth: 15, color: 0x3c3229, material: 'wood' },
  { id: 'entrance-hall-floor', x: -1, z: 11.3, width: 12, depth: 10.6, color: 0x4a443e, material: 'plaster' },
  { id: 'kitchen-floor', x: 11, z: 11.3, width: 12, depth: 10.6, color: 0x48443e, material: 'plaster' },
  { id: 'conservatory-floor', x: 22.5, z: 0, width: 11, depth: 39.6, color: 0x4a3b33, material: 'brick' },
];

const spawns: MapSpawn[] = [
  // The Unseen begins in the conservatory, the cellar stair or the far servants' passage.
  { id: 'conservatory-north', team: 'entity', position: { x: 22.5, y: 0, z: -17.8 }, facing: Math.PI },
  { id: 'cellar-stair-east', team: 'entity', position: { x: 5.2, y: 0, z: -14 }, facing: Math.PI },
  { id: 'servants-west-north', team: 'entity', position: { x: -26.2, y: 0, z: -12 }, facing: Math.PI },
  { id: 'chapel-aisle', team: 'human', position: { x: -15, y: 0, z: -11 }, facing: Math.PI / 2 },
  { id: 'nursery', team: 'human', position: { x: -15, y: 0, z: 9 }, facing: Math.PI / 2 },
  { id: 'conservatory-middle', team: 'human', position: { x: 21.5, y: 0, z: -5.5 }, facing: 0 },
  { id: 'music-room', team: 'human', position: { x: -13, y: 0, z: 2 }, facing: Math.PI / 2 },
  { id: 'entrance-hall', team: 'human', position: { x: -2, y: 0, z: 11 }, facing: 0 },
  { id: 'kitchen', team: 'human', position: { x: 8, y: 0, z: 9 }, facing: 0 },
  { id: 'billiard-room', team: 'human', position: { x: 11, y: 0, z: 3 }, facing: 0 },
  { id: 'study', team: 'human', position: { x: 9, y: 0, z: -11 }, facing: Math.PI },
  { id: 'ballroom-west', team: 'human', position: { x: -4.5, y: 0, z: -1.5 }, facing: Math.PI },
  { id: 'ballroom-east', team: 'human', position: { x: 5.5, y: 0, z: 0.5 }, facing: 0 },
  { id: 'long-gallery-west', team: 'human', position: { x: -18, y: 0, z: 18.3 }, facing: -Math.PI / 2 },
  { id: 'long-gallery-east', team: 'human', position: { x: 8, y: 0, z: 18.3 }, facing: Math.PI / 2 },
  { id: 'servants-north', team: 'human', position: { x: -11, y: 0, z: -18.3 }, facing: Math.PI / 2 },
  { id: 'conservatory-south', team: 'either', position: { x: 21.5, y: 0, z: 15 }, facing: 0 },
  { id: 'servants-west-south', team: 'either', position: { x: -26.2, y: 0, z: 15 }, facing: 0 },
  { id: 'stair-hall-west', team: 'either', position: { x: -5.3, y: 0, z: -13 }, facing: 0 },
];

// Facing names the side readers stand on: north = +z, south = -z, east = +x, west = -x.
const labels: MapLabel[] = [
  { id: 'label-chapel', text: 'CHAPEL', position: { x: -15, y: 3, z: -5.75 }, facing: 'south' },
  { id: 'label-music-room', text: 'MUSIC ROOM', position: { x: -12, y: 3, z: 5.8 }, facing: 'south' },
  { id: 'label-nursery', text: 'NURSERY', position: { x: -20, y: 3, z: 16.4 }, facing: 'south' },
  { id: 'label-cellar-stair', text: 'CELLAR STAIR', position: { x: 0, y: 1.9, z: -11.45 }, facing: 'north' },
  { id: 'label-study', text: 'STUDY', position: { x: 9.5, y: 3, z: -9.2 }, facing: 'south' },
  { id: 'label-ballroom', text: 'BALLROOM', position: { x: 0, y: 3.6, z: 5.8 }, facing: 'south' },
  { id: 'label-billiard-room', text: 'BILLIARD ROOM', position: { x: 11, y: 3, z: 5.8 }, facing: 'south' },
  { id: 'label-entrance-hall', text: 'ENTRANCE HALL', position: { x: -2.5, y: 3, z: 16.4 }, facing: 'south' },
  { id: 'label-kitchen', text: 'KITCHEN', position: { x: 7.5, y: 3, z: 6.2 }, facing: 'north' },
  { id: 'label-conservatory', text: 'CONSERVATORY', position: { x: 17.4, y: 3, z: -6 }, facing: 'east' },
  { id: 'label-servants-north', text: "SERVANTS' PASSAGE", position: { x: -10, y: 2.8, z: -16.85 }, facing: 'south' },
  { id: 'label-servants-west', text: "SERVANTS' PASSAGE", position: { x: -24.85, y: 2.8, z: 5 }, facing: 'west' },
  { id: 'label-long-gallery', text: 'LONG GALLERY', position: { x: -6, y: 2.8, z: 16.85 }, facing: 'north' },
];

const cues: AtmosphereCue[] = [
  { id: 'last-chandelier', kind: 'light', position: { x: 0, y: 5.5, z: 0 }, color: 0xd9b77a, intensity: 0.7, radius: 15, description: 'The last chandelier still hanging over the collapsed ballroom.' },
  { id: 'conservatory-moonlight', kind: 'light', position: { x: 22.5, y: 6, z: -4 }, color: 0x86a8c8, intensity: 0.65, radius: 20, description: 'Cold moonlight through the cracked conservatory glass.' },
  { id: 'chapel-candles', kind: 'light', position: { x: -22, y: 2, z: -11 }, color: 0xe0a864, intensity: 0.45, radius: 10, description: 'Guttering altar candles; the pews behind them stay black.' },
  { id: 'kitchen-embers', kind: 'light', position: { x: 15.4, y: 1.2, z: 9 }, color: 0xc25a2a, intensity: 0.3, radius: 6, description: 'Embers still glowing in the iron range.' },
  { id: 'servants-bulb', kind: 'light', position: { x: -26.2, y: 2.8, z: -18.2 }, color: 0xb8a070, intensity: 0.25, radius: 7, description: 'A bare bulb at the servants\' passage corner.' },
  { id: 'cellar-draft', kind: 'fog', position: { x: 0, y: 0.4, z: -14 }, color: 0x2a2a2c, intensity: 0.35, radius: 6, description: 'Cold air and haze breathing up the cellar stair.' },
  { id: 'piano-note', kind: 'sound', position: { x: -18, y: 1, z: 1 }, color: 0x8c7a66, intensity: 0.2, radius: 10, description: 'A single detuned piano key that sometimes sounds on its own.' },
  { id: 'manor-ambience', kind: 'ambient', position: { x: 0, y: 2, z: 0 }, color: 0x9b8c76, intensity: 0.22, radius: 30, description: 'Settling timbers and wind through broken glass.' },
];

export const ashgroveManorMap: GrayboxMap = {
  id: 'ashgrove-manor',
  name: 'Ashgrove Manor',
  inspiration: 'An original decaying manor ground floor: chapel, collapsed ballroom, conservatory and a servants\' passage loop.',
  fidelityNote: 'An original procedural layout made for asymmetric hide-and-hunt play. It does not recreate any existing game or property: there is no grand foyer staircase, the rooms are deliberately unmatched, and circulation is an outer servants\'/gallery loop with inner shortcuts. Generic boxes only; no licensed assets.',
  bounds: { minX: -30, maxX: 30, minZ: -22, maxZ: 22 },
  floors,
  geometry: [...walls.map(({ box }) => box), ...furnishings.map(({ box }) => box), ...details],
  // The slab of ceiling that came down makes a ramp to look over the ballroom; the chapel has its choir loft.
  rises: [
    stairs('ballroom-slab', -4.2, -0.6, -7, -2.4, 'north', 1.6, 0x6a6258, 'plaster', 0, true), rise('ballroom-dais', -6.8, -3.6, 3.4, 5.8, 0.45, 0x5a4632, 'wood'),
    rise('chapel-chancel', -24.4, -21.9, -14.2, -7.8, 0.45, 0x5b564e, 'concrete'),
    rise('choir-loft', -15.6, -7.3, -16.4, -14.9, 1.4, 0x4a3a2b, 'wood'), stairs('loft-steps', -17.3, -15.6, -16.4, -14.9, 'east', 1.4, 0x4a3a2b, 'wood'),
    rise('fountain-terrace', 20, 27.8, -2.4, 3.4, 0.8, 0x5a4a40, 'brick'), stairs('terrace-steps-north', 20.6, 23.4, -3.6, -2.4, 'south', 0.8, 0x54443a, 'brick'), stairs('terrace-steps-south', 20.6, 23.4, 3.4, 4.6, 'north', 0.8, 0x54443a, 'brick'),
  ],
  machine: { id: 'house-generator', label: 'house generator', position: { x: 7.9, y: 0, z: -7.4 }, center: { x: 1, y: 4, z: -1.5 }, radius: 17, color: 0xffc67a },
  decor: [
    decor('organPipes', -9.6, -15.9), decor('grandChandelier', 2.4, 0.6, { y: 4.3 }), 
    ...([[-24, -13.4], [-24, -8.6], [-21.9, -10], [-21.9, -12], [-13.4, -15.4], [6.6, -8.2], [-3.4, 15.8], [3.6, 7.2], [-16.6, 4.9]] as const).map(([x, z], i) => decor('candles', x, z, { turn: i })),
    ...([[-9.6, 19.3, 3], [5.2, -5.4, 1], [-21.4, 9, 0.4], [-23.6, 13.4, 1.2], [-10.2, 14.8, 5]] as const).map(([x, z, turn]) => decor('dustSheet', x, z, { turn })),
    decor('tricycle', -13.4, 14.6, { turn: 2.2 }), ...([[-24.8, 2.6, -Math.PI / 2], [-12, -5.7, Math.PI]] as const).map(([x, z, turn]) => decor('poster', x, z, { turn, onWall: true, color: 0x4a3420 })),
  ],
  collisions: [...walls.map(({ collision }) => collision), ...furnishings.map(({ collision }) => collision)],
  spawns,
  labels,
  wards: [
    { id: 'ward-chapel', label: 'Chapel', position: { x: -15, y: 0, z: -8 } },
    { id: 'ward-study', label: 'Study', position: { x: 9.5, y: 0, z: -11.5 } },
    { id: 'ward-entrance-hall', label: 'Entrance Hall', position: { x: -2.5, y: 0, z: 14 } },
    { id: 'ward-billiard-room', label: 'Billiard Room', position: { x: 11, y: 0, z: 3.5 } },
  ],
  // Glass faces the room (north = +z, south = -z, like wall signs). Client-only: shows the Unseen.
  mirrors: [
    { id: 'mirror-ballroom', position: { x: 0, y: 1.8, z: -8.795 }, facing: 'north', width: 1.6, height: 2.1 },
    { id: 'mirror-entrance-hall', position: { x: -5.2, y: 1.6, z: 16.395 }, facing: 'south', width: 1.1, height: 1.7 },
    { id: 'mirror-long-gallery', position: { x: 7.5, y: 1.65, z: 19.795 }, facing: 'south', width: 1.1, height: 1.7 },
  ],
  atmosphere: {
    mood: 'A sealed, rotting manor: warm candle pools, a moonlit glasshouse, and black service corridors between them.',
    fogColor: 0x1d1b1a,
    fogDensity: 0.012,
    cues,
  },
};
