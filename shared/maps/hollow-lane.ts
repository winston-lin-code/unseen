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
 * Hollow Lane: a dead-end cul-de-sac at night. Room units; -z is the "back" (north) of the lots.
 *
 *  z=-22  ======================= BACKYARDS (fenced band, gates in each fence) ==================
 *          [ NO. 7 house ]  |fence|  [ THE FRAME (half-built) ]  |fence|  [ NO. 9 house ]   [SHED]
 *  z=-8   ------------------------------------------------------------------------- woods ----
 *          ROAD CLOSED >  lane (sedan, fallen tree, barricade)  ..............  CUL-DE-SAC + STREETLIGHT
 *  z=+6   -------------------------------------------------------------------- berm ===CULVERT===
 *          [ PLAYGROUND ]   side lane   [ NO. 4 house ]  side path   drainage channel / RAVINE edge
 *  z=+22
 *
 * Loops: road -> side lanes -> backyards -> house back doors -> road (north);
 * road -> playground gates -> back gardens -> channel -> culvert -> cul-de-sac (south);
 * every house has at least two doors, so no room is a dead end.
 */

/** House walls (was 3.2); roofs, ridge and chimney sit on this. */
const HOUSE_HEIGHT = 4.4;
const SHED_HEIGHT = 3.4;

type Solid = { box: MapBox; collision: MapCollision };
type Material = NonNullable<MapBox['material']>;

function block(
  id: string, kind: MapBox['kind'], x: number, z: number, width: number, depth: number, height: number,
  color: number, material: Material, purpose: string, y = height / 2,
): Solid {
  return {
    box: { id, kind, position: { x, y, z }, size: { x: width, y: height, z: depth }, color, material, collisionId: id },
    collision: { id, minX: x - width / 2, maxX: x + width / 2, minZ: z - depth / 2, maxZ: z + depth / 2, purpose },
  };
}

/** Wall running along x at fixed z. */
function wallX(id: string, z: number, x0: number, x1: number, color: number, material: Material, purpose: string, height = HOUSE_HEIGHT, thickness = 0.35): Solid {
  return block(id, 'building', (x0 + x1) / 2, z, x1 - x0, thickness, height, color, material, purpose);
}

/** Wall running along z at fixed x. */
function wallZ(id: string, x: number, z0: number, z1: number, color: number, material: Material, purpose: string, height = HOUSE_HEIGHT, thickness = 0.35): Solid {
  return block(id, 'building', x, (z0 + z1) / 2, thickness, z1 - z0, height, color, material, purpose);
}

function deco(id: string, kind: MapBox['kind'], x: number, y: number, z: number, width: number, height: number, depth: number, color: number, material: Material): MapBox {
  return { id, kind, position: { x, y, z }, size: { x: width, y: height, z: depth }, color, material };
}

const NO7 = 0x5f6e5c;      // faded sage siding
const NO9 = 0x8a7c4e;      // nicotine-yellow siding
const NO4 = 0x5a4642;      // soot-dark brick
const STUD = 0xa08a62;     // raw lumber
const FENCE = 0x7d7461;    // weathered fence boards
const BERM = 0x26331f;
const CONCRETE = 0x5b5f60;

// Fence runs are low enough to read as fences but tall enough to break crouched sightlines.
function fence(id: string, axis: 'x' | 'z', fixed: number, a: number, b: number, purpose: string): Solid {
  const solid = axis === 'x'
    ? wallX(id, fixed, a, b, FENCE, 'wood', purpose, 1.6, 0.16)
    : wallZ(id, fixed, a, b, FENCE, 'wood', purpose, 1.6, 0.16);
  solid.box.kind = 'cover';
  return solid;
}

// Half-built frame: the collision box is the low sill plate; studs above it are see-through detail.
const frameRuns: Array<[string, 'x' | 'z', number, number, number]> = [
  ['frame-front-west', 'x', -8, -10, -5.5],
  ['frame-front-east', 'x', -8, -2.5, 2],
  ['frame-west-north', 'z', -10, -16.5, -13.5],
  ['frame-west-south', 'z', -10, -11, -8],
  ['frame-east-north', 'z', 2, -16.5, -13],
  ['frame-east-south', 'z', 2, -10.5, -8],
  ['frame-rear-west', 'x', -16.5, -10, -6.2],
  ['frame-rear-east', 'x', -16.5, -3.6, 2],
  ['frame-interior', 'x', -12.2, -7.6, -1.4],
];

const frameSills: Solid[] = frameRuns.map(([id, axis, fixed, a, b]) => {
  const solid = axis === 'x'
    ? wallX(id, fixed, a, b, STUD, 'wood', 'half-built frame stud wall', 0.18, 0.25)
    : wallZ(id, fixed, a, b, STUD, 'wood', 'half-built frame stud wall', 0.18, 0.25);
  solid.box.kind = 'landmark';
  return solid;
});

const frameStuds: MapBox[] = frameRuns.flatMap(([id, axis, fixed, a, b]) => {
  const studs: MapBox[] = [];
  const count = Math.max(2, Math.round((b - a) / 0.9) + 1);
  for (let i = 0; i < count; i++) {
    const t = a + ((b - a) * i) / (count - 1);
    const x = axis === 'x' ? t : fixed;
    const z = axis === 'x' ? fixed : t;
    studs.push(deco(`${id}-stud-${i}`, 'detail', x, 1.5, z, 0.12, 2.8, 0.12, STUD, 'wood'));
  }
  studs.push(axis === 'x'
    ? deco(`${id}-top-plate`, 'detail', (a + b) / 2, 2.95, fixed, b - a, 0.12, 0.16, STUD, 'wood')
    : deco(`${id}-top-plate`, 'detail', fixed, 2.95, (a + b) / 2, 0.16, 0.12, b - a, STUD, 'wood'));
  return studs;
});

const frameTrusses: MapBox[] = [-15.5, -13, -10.5, -8.5].flatMap((z, i) => [
  deco(`frame-truss-${i}`, 'detail', -4, 3.25, z, 12.2, 0.14, 0.14, 0x8f7a55, 'wood'),
  deco(`frame-truss-peak-${i}`, 'detail', -4, 4.1, z, 0.14, 1.6, 0.14, 0x8f7a55, 'wood'),
]);

const solids: Solid[] = [
  // ---- NO. 7: sage house set back on the west lot. Front, rear and side doors.
  wallX('no7-front-west', -8, -26.5, -22.2, NO7, 'plaster', 'No. 7 front wall'),
  wallX('no7-front-east', -8, -19.8, -15, NO7, 'plaster', 'No. 7 front wall'),
  wallX('no7-rear-west', -16, -26.5, -25, NO7, 'plaster', 'No. 7 rear wall'),
  wallX('no7-rear-east', -16, -22.6, -15, NO7, 'plaster', 'No. 7 rear wall'),
  wallZ('no7-west', -26.5, -16, -8, NO7, 'plaster', 'No. 7 west wall'),
  wallZ('no7-east-north', -15, -16, -13.2, NO7, 'plaster', 'No. 7 east wall'),
  wallZ('no7-east-south', -15, -10.8, -8, NO7, 'plaster', 'No. 7 east wall'),
  wallX('no7-hall-partition', -12, -26.5, -23.95, 0x56634f, 'plaster', 'No. 7 kitchen partition'),
  wallX('no7-hall-return', -12, -22.05, -20.5, 0x56634f, 'plaster', 'No. 7 kitchen partition'),
  block('no7-sofa', 'cover', -24.5, -10.3, 1, 2.8, 0.9, 0x3e3a36, 'wood', 'No. 7 sofa'),
  block('no7-fridge', 'cover', -25.6, -14.9, 1.2, 1.4, 2, 0x9a9890, 'metal', 'No. 7 refrigerator'),
  block('no7-counter', 'cover', -18.5, -15.2, 4, 1, 1, 0x4a4038, 'wood', 'No. 7 kitchen counter'),

  // ---- THE FRAME sills are added below. A cement mixer and lumber give crouch cover.
  block('frame-lumber-stack', 'cover', -0.2, -14.6, 1.2, 2.6, 1.1, 0x9c8458, 'wood', 'lumber stack in the frame'),
  block('frame-cement-mixer', 'cover', -8.2, -14.8, 1.4, 1.4, 1.4, 0x6f6a3c, 'metal', 'cement mixer'),

  // ---- NO. 9: yellow house facing the turnaround, with a back and side door.
  wallX('no9-front-west', -11, 9, 12, NO9, 'plaster', 'No. 9 front wall'),
  wallX('no9-front-east', -11, 14.4, 21, NO9, 'plaster', 'No. 9 front wall'),
  wallX('no9-rear-west', -17, 9, 17, NO9, 'plaster', 'No. 9 rear wall'),
  wallX('no9-rear-east', -17, 19.4, 21, NO9, 'plaster', 'No. 9 rear wall'),
  wallZ('no9-west', 9, -17, -11, NO9, 'plaster', 'No. 9 west wall'),
  wallZ('no9-east-north', 21, -17, -15.2, NO9, 'plaster', 'No. 9 east wall'),
  wallZ('no9-east-south', 21, -12.8, -11, NO9, 'plaster', 'No. 9 east wall'),
  wallZ('no9-partition', 15, -17, -14, 0x7a6d45, 'plaster', 'No. 9 room partition'),
  block('no9-bed', 'cover', 18.5, -15.6, 2.2, 1.6, 0.7, 0x5d5148, 'wood', 'No. 9 stripped bed'),
  block('no9-boxes', 'cover', 10.4, -15.8, 1.6, 1.4, 1.2, 0x8a7356, 'wood', 'No. 9 moving boxes'),

  // ---- Tool shed in the north-east woods: two openings so it is never a sealed trap.
  wallX('shed-north', -21.8, 24, 29.8, 0x4b4033, 'wood', 'tool shed north wall', SHED_HEIGHT),
  wallZ('shed-east', 29.8, -21.8, -16.5, 0x4b4033, 'wood', 'tool shed east wall', SHED_HEIGHT),
  wallZ('shed-west-north', 24, -21.8, -20.2, 0x4b4033, 'wood', 'tool shed west wall', SHED_HEIGHT),
  wallZ('shed-west-south', 24, -17.8, -16.5, 0x4b4033, 'wood', 'tool shed west wall', SHED_HEIGHT),
  wallX('shed-south-west', -16.5, 24, 26, 0x4b4033, 'wood', 'tool shed south wall', SHED_HEIGHT),
  wallX('shed-south-east', -16.5, 28.4, 29.8, 0x4b4033, 'wood', 'tool shed south wall', SHED_HEIGHT),
  block('shed-workbench', 'cover', 29, -19.6, 1, 2.6, 1, 0x5a4a38, 'wood', 'shed workbench'),

  // ---- Backyard fences: each has a broken gate in the backyard band, so the band is a loop.
  fence('fence-no7-frame-north', 'z', -12.5, -22, -20.6, 'backyard fence between No. 7 and the frame'),
  fence('fence-no7-frame-south', 'z', -12.5, -18.2, -8.6, 'backyard fence between No. 7 and the frame'),
  fence('fence-frame-no9-north', 'z', 5.5, -22, -21.4, 'backyard fence between the frame and No. 9'),
  fence('fence-frame-no9-mid', 'z', 5.5, -19, -13, 'backyard fence between the frame and No. 9'),
  fence('fence-frame-no9-south', 'z', 5.5, -10.6, -8.6, 'backyard fence between the frame and No. 9'),

  // ---- Street furniture and wrecks break the long lane sightline without closing it.
  block('road-closed-barricade', 'landmark', -29.7, 0, 0.6, 7, 1.2, 0xb08a3a, 'wood', 'ROAD CLOSED barricade at the lane mouth'),
  block('stalled-sedan', 'landmark', -12, 2.4, 4.6, 2, 1.3, 0x3c4a52, 'metal', 'stalled sedan with doors open'),
  block('fallen-tree-trunk', 'cover', -3.5, -3.9, 5, 1.1, 1, 0x3b2e22, 'wood', 'fallen tree across the north lane'),
  block('roadwork-barricade', 'cover', 2, -2.3, 0.8, 3, 1.1, 0xb4552e, 'wood', 'roadwork barricade'),
  block('parked-pickup', 'landmark', -20, -3.2, 4.6, 2, 1.5, 0x5a3b2a, 'metal', 'parked pickup on the north curb'),
  block('hedge-south-verge', 'cover', -10, 7, 4, 0.8, 1.6, 0x24331f, 'vegetation', 'overgrown hedge on the south verge'),
  block('hedge-north-verge', 'cover', 8.25, -7.2, 3.5, 0.8, 1.6, 0x24331f, 'vegetation', 'overgrown hedge on the north verge'),
  block('old-lamp-pole', 'detail', -19, -5.9, 0.35, 0.35, 6.2, 0x484b4c, 'metal', 'old lamp pole on the north verge'),
  block('dumpster', 'cover', 8, 8.1, 2.4, 1.4, 1.5, 0x2f4a3a, 'metal', 'overfilled dumpster'),
  block('turnaround-island', 'landmark', 19, 0, 2.8, 2.8, 0.35, 0x4c5a3f, 'concrete', 'cul-de-sac island under the lone streetlight'),

  // The school bus stopped across the lane: the one thing on the street you cannot see over or past.
  block('school-bus', 'landmark', 6.4, -0.3, 2.5, 5.8, 2.9, 0xc08a24, 'metal', 'school bus stopped across the lane'),
  block('moving-truck', 'landmark', -18.8, 3, 4.8, 2.3, 2.9, 0x8a8578, 'metal', 'removal truck, ramp down'),
  block('ice-cream-van', 'landmark', 15.4, -5.6, 4.4, 2.1, 2.6, 0xd8cfc0, 'metal', 'ice cream van'),
  block('hedge-turnaround', 'cover', 24.6, 4.2, 1, 4.6, 1.8, 0x24331f, 'vegetation', 'hedge on the turnaround'),
  block('hedge-turnaround-north', 'cover', 25, -9.8, 4.4, 1, 1.8, 0x24331f, 'vegetation', 'hedge on the turnaround'),
  block('garden-shed', 'landmark', -9.4, 20.6, 2.6, 1.7, 2.5, 0x4b4033, 'wood', 'garden shed'),
  block('storm-pipes', 'landmark', 10.6, 14.6, 4.4, 2.2, 2.2, 0x5b5f60, 'concrete', 'stacked storm drain pipes'),
  block('backyard-pool-hut', 'landmark', 0.6, -19.4, 2.2, 1.6, 2.4, 0x59604a, 'wood', 'pool hut'),

  // ---- Playground: fenced on the lane and lane-side edges, open to the west verge.
  fence('playground-fence-north-west', 'x', 7.6, -28, -23.2, 'playground fence'),
  fence('playground-fence-north-east', 'x', 7.6, -20.8, -15, 'playground fence'),
  fence('playground-fence-east-a', 'z', -15, 7.6, 10.2, 'playground fence'),
  fence('playground-fence-east-b', 'z', -15, 12.6, 16, 'playground fence'),
  fence('playground-fence-east-c', 'z', -15, 18.4, 22, 'playground fence'),
  block('swing-post-west', 'landmark', -26.2, 12.5, 0.5, 1.8, 2.6, 0x6e3a32, 'metal', 'swing set A-frame'),
  block('swing-post-east', 'landmark', -20.8, 12.5, 0.5, 1.8, 2.6, 0x6e3a32, 'metal', 'swing set A-frame'),
  block('merry-go-round', 'cover', -18.6, 15.8, 2.2, 2.2, 0.5, 0x5f2f2b, 'metal', 'rusted merry-go-round'),

  // ---- NO. 4: dark brick house; front, back and west doors; interior partition.
  wallX('no4-front-west', 9, -11, -6, NO4, 'brick', 'No. 4 front wall'),
  wallX('no4-front-east', 9, -3.6, 1, NO4, 'brick', 'No. 4 front wall'),
  wallX('no4-rear-west', 18, -11, -3, NO4, 'brick', 'No. 4 rear wall'),
  wallX('no4-rear-east', 18, -0.6, 1, NO4, 'brick', 'No. 4 rear wall'),
  wallZ('no4-west-north', -11, 9, 12, NO4, 'brick', 'No. 4 west wall'),
  wallZ('no4-west-south', -11, 14.4, 18, NO4, 'brick', 'No. 4 west wall'),
  wallZ('no4-east', 1, 9, 18, NO4, 'brick', 'No. 4 east wall'),
  wallZ('no4-partition', -5, 13, 18, 0x4d3c38, 'plaster', 'No. 4 back-room partition'),
  block('no4-piano', 'cover', -9.6, 16.6, 2.2, 1.2, 1.2, 0x2b211d, 'wood', 'No. 4 upright piano'),
  block('no4-armchair', 'cover', -1.2, 11.4, 1.2, 1.2, 1, 0x4a3530, 'wood', 'No. 4 armchair'),

  // ---- Earth berm between the turnaround and the drainage channel. The CULVERT pierces it.
  block('berm-west', 'cover', 11.75, 11.4, 15.5, 1.6, 1.9, BERM, 'vegetation', 'earth berm west of the culvert'),
  block('berm-east', 'cover', 26.25, 11.4, 7.5, 1.6, 1.9, BERM, 'vegetation', 'earth berm east of the culvert'),

  // ---- Ravine edge: boulders and dead trunks for cover along the channel.
  block('boulder-west', 'cover', 8, 18.6, 2, 1.6, 1.2, 0x4a4c48, 'concrete', 'boulder by the channel'),
  block('boulder-mid', 'cover', 15.2, 19.6, 1.6, 1.4, 1.1, 0x4a4c48, 'concrete', 'boulder on the rise', 2.05),
  block('boulder-east', 'cover', 26, 17.5, 2.2, 1.8, 1.5, 0x4a4c48, 'concrete', 'boulder by the ravine'),
  block('dead-tree-ravine', 'cover', 19.5, 15.8, 0.7, 0.7, 4.5, 0x2e261e, 'wood', 'dead tree trunk'),

  // ---- Woods around the turnaround: trunks collide, canopies are detail.
  block('tree-woods-a', 'cover', 23.5, -13, 0.7, 0.7, 5, 0x30261c, 'wood', 'tree trunk'),
  block('tree-woods-b', 'cover', 27.5, -12.5, 0.7, 0.7, 5, 0x30261c, 'wood', 'tree trunk'),
  block('tree-woods-c', 'cover', 28.6, -5.5, 0.7, 0.7, 5, 0x30261c, 'wood', 'tree trunk'),
  block('tree-woods-d', 'cover', 28.6, 3.5, 0.7, 0.7, 5, 0x30261c, 'wood', 'tree trunk'),
  block('tree-lawn-west', 'cover', -6.5, 6.9, 0.7, 0.7, 5, 0x30261c, 'wood', 'tree trunk'),

  ...frameSills,
];

const details: MapBox[] = [
  // Roofs and windows are visual only: no collision above head height.
  deco('no7-roof', 'building', -20.75, HOUSE_HEIGHT + 0.15, -12, 12.4, 0.3, 8.6, 0x2c2e2f, 'concrete'),
  deco('no7-roof-ridge', 'building', -20.75, HOUSE_HEIGHT + 0.85, -12, 12.4, 1.1, 3.2, 0x2a2c2d, 'concrete'),
  deco('no7-window-front', 'detail', -17.3, 1.8, -7.8, 2, 1.1, 0.06, 0x24323a, 'glass'),
  deco('no7-window-west', 'detail', -24.4, 1.8, -7.8, 1.6, 1.1, 0.06, 0x2c3c44, 'glass'),
  deco('no9-roof', 'building', 15, HOUSE_HEIGHT + 0.15, -14, 12.4, 0.3, 6.4, 0x2f2b25, 'concrete'),
  deco('no9-window-front', 'detail', 17.6, 1.8, -10.8, 2.4, 1.1, 0.06, 0x3a3420, 'glass'),
  deco('no9-for-sale-post', 'detail', 11, 0.7, -9.6, 0.08, 1.4, 0.08, 0x6b5a40, 'wood'),
  deco('no9-for-sale-board', 'detail', 11, 1.25, -9.6, 0.9, 0.6, 0.05, 0x8c3b2f, 'wood'),
  deco('no4-roof', 'building', -5, HOUSE_HEIGHT + 0.15, 13.5, 12.4, 0.3, 9.4, 0x2b2422, 'concrete'),
  deco('no4-chimney', 'building', -9.5, HOUSE_HEIGHT + 1, 16, 1, 2, 1, 0x4a3733, 'brick'),
  deco('no4-window-front', 'detail', -8.4, 1.8, 8.8, 2, 1.1, 0.06, 0x3d3018, 'glass'),
  deco('no4-porch-lantern-post', 'detail', 0, 1.2, 7.98, 0.1, 2.4, 0.1, 0x3d3d3d, 'metal'),
  deco('shed-roof', 'building', 26.9, SHED_HEIGHT + 0.125, -19.15, 6.2, 0.25, 5.7, 0x2f2a24, 'wood'),
  ...frameStuds,
  ...frameTrusses,
  deco('frame-tarp', 'detail', 0.6, 2.1, -14.6, 1.6, 0.05, 2.8, 0x2d4a6a, 'plaster'),

  // The single working streetlight on the turnaround island, plus a dark lamp arm over the lane.
  deco('streetlight-pole', 'landmark', 19, 3.1, 0, 0.22, 6.2, 0.22, 0x4f5253, 'metal'),
  deco('old-lamp-arm', 'detail', -19, 6.05, -3, 0.12, 0.12, 6, 0x484b4c, 'metal'),
  deco('dead-end-sign-post', 'detail', 13, 1.2, 9.2, 0.08, 2.4, 0.08, 0x6b6b6b, 'metal'),
  deco('dead-end-sign', 'detail', 13, 2.25, 9.2, 0.75, 0.75, 0.05, 0xb59a2a, 'metal'),

  // Wreck and tree silhouettes above the collision footprints.
  deco('sedan-cabin', 'landmark', -12.3, 1.65, 2.4, 2.6, 0.7, 1.8, 0x34424a, 'metal'),
  deco('pickup-cab', 'landmark', -21.1, 1.9, -3.2, 2, 0.8, 1.8, 0x4e3324, 'metal'),
  deco('sedan-windshield', 'detail', -10.9, 1.6, 2.4, 0.06, 0.55, 1.7, 0x27343a, 'glass'),
  deco('fallen-tree-crown', 'detail', -0.4, 1.4, -4.2, 2.4, 1.6, 2.2, 0x1f2b1c, 'vegetation'),
  ...([[23.5, -13], [27.5, -12.5], [28.6, -5.5], [28.6, 3.5], [-6.5, 6.9]] as const).map(([x, z], i) =>
    deco(`tree-canopy-${i}`, 'detail', x, 5.2, z, 3.4, 2.6, 3.4, 0x1c2719, 'vegetation')),
  deco('dead-tree-ravine-branch', 'detail', 20.4, 3.6, 15.8, 1.8, 0.14, 0.14, 0x2e261e, 'wood'),

  // Playground silhouettes: swing beam, swings, sandbox edging (all non-colliding).
  deco('swing-beam', 'landmark', -23.5, 2.55, 12.5, 5.9, 0.16, 0.16, 0x6e3a32, 'metal'),
  deco('swing-seat-a', 'detail', -24.6, 0.55, 12.5, 0.7, 0.06, 0.3, 0x2b2b2b, 'wood'),
  deco('swing-seat-b', 'detail', -22.4, 0.7, 12.5, 0.7, 0.06, 0.3, 0x2b2b2b, 'wood'),
  deco('sandbox-edge', 'detail', -19.5, 0.1, 20.4, 3, 0.2, 2.4, 0x6f5a3e, 'wood'),

  // Culvert mouth: concrete headwalls in the berm ends and a pipe crown overhead (detail only).
  deco('culvert-headwall-west', 'landmark', 19.35, 1.1, 11.4, 0.3, 2.2, 1.7, CONCRETE, 'concrete'),
  deco('culvert-headwall-east', 'landmark', 22.65, 1.1, 11.4, 0.3, 2.2, 1.7, CONCRETE, 'concrete'),
  deco('culvert-crown', 'landmark', 21, 2.45, 11.4, 3.6, 0.4, 1.8, CONCRETE, 'concrete'),
  deco('channel-trickle', 'detail', 15.5, 0.03, 14.2, 25, 0.02, 0.5, 0x1a262b, 'glass'),

  // World edge: tree mass and a ravine guardrail outside the playable footprint.
  deco('edge-woods-north', 'detail', 0, 3, -23.2, 64, 6, 1.6, 0x141c14, 'vegetation'),
  deco('edge-woods-east', 'detail', 31.2, 3, 0, 1.6, 6, 48, 0x141c14, 'vegetation'),
  deco('edge-woods-west', 'detail', -31.2, 3, 0, 1.6, 6, 48, 0x141c14, 'vegetation'),
  deco('ravine-guardrail', 'detail', 15, 0.75, 21.9, 30, 0.12, 0.08, 0x8a8f90, 'metal'),
  deco('ravine-far-bank', 'detail', 0, -0.8, 24, 64, 1.2, 3, 0x0d1110, 'vegetation'),
  deco('backyard-rear-fence', 'detail', 0, 0.8, -21.95, 60, 1.6, 0.08, FENCE, 'wood'),
];

const floors: MapFloor[] = [
  { id: 'night-lawn', x: 0, z: 0, width: 60, depth: 44, color: 0x26301f, material: 'vegetation' },
  { id: 'lane-asphalt', x: -9, z: 0, width: 42, depth: 10, color: 0x25282b, material: 'asphalt' },
  { id: 'cul-de-sac-asphalt', x: 19.5, z: 0, width: 15, depth: 20, color: 0x25282b, material: 'asphalt' },
  { id: 'north-sidewalk', x: -9, z: -5.6, width: 42, depth: 1.2, color: 0x4b4e4f, material: 'concrete' },
  { id: 'south-sidewalk', x: -9, z: 5.6, width: 42, depth: 1.2, color: 0x4b4e4f, material: 'concrete' },
  { id: 'no7-interior', x: -20.75, z: -12, width: 11.5, depth: 7.6, color: 0x5a4d3e, material: 'wood' },
  { id: 'frame-subfloor', x: -4, z: -12.25, width: 12, depth: 8.5, color: 0x7a6a52, material: 'wood' },
  { id: 'no9-interior', x: 15, z: -14, width: 11.6, depth: 5.6, color: 0x5a4d3e, material: 'wood' },
  { id: 'shed-floor', x: 26.9, z: -19.15, width: 5.6, depth: 5, color: 0x4a3f33, material: 'wood' },
  { id: 'no4-interior', x: -5, z: 13.5, width: 11.6, depth: 8.6, color: 0x4f4036, material: 'wood' },
  { id: 'playground-woodchips', x: -21.5, z: 14.8, width: 13, depth: 14.4, color: 0x4a3a2a, material: 'plaster' },
  { id: 'backyard-gravel', x: 0, z: -20.1, width: 60, depth: 3.8, color: 0x33342f, material: 'asphalt' },
  { id: 'drainage-channel', x: 15.5, z: 14.4, width: 25, depth: 3.8, color: 0x3a3f42, material: 'concrete' },
  { id: 'ravine-lip', x: 15.5, z: 20.8, width: 29, depth: 2.4, color: 0x141817, material: 'plaster' },
];

/** What burns behind the curtains. */
const LAMPLIGHT = 0xffb866, CANDLE = 0xff9238, OILLAMP = 0xff9f4e, TELLY = 0x8fb4ff;

const spawns: MapSpawn[] = [
  // Entity starts at the dead end and in the outer woods; humans start along the lane and houses.
  { id: 'cul-de-sac-woods', team: 'entity', position: { x: 25.5, y: 0, z: -6 }, facing: Math.PI / 2 },
  { id: 'tool-shed', team: 'entity', position: { x: 26.9, y: 0, z: -19.2 }, facing: Math.PI },
  { id: 'ravine-east', team: 'entity', position: { x: 24, y: 0, z: 20 }, facing: 0 },
  { id: 'lane-west', team: 'human', position: { x: -24, y: 0, z: -1.5 }, facing: -Math.PI / 2 },
  { id: 'lane-middle', team: 'human', position: { x: -4, y: 0, z: 2.5 }, facing: -Math.PI / 2 },
  { id: 'frame-inside', team: 'human', position: { x: -4, y: 0, z: -10 }, facing: 0 },
  { id: 'no7-front-room', team: 'human', position: { x: -18, y: 0, z: -10 }, facing: 0 },
  { id: 'playground', team: 'human', position: { x: -22, y: 0, z: 15 }, facing: 0 },
  { id: 'no4-front-room', team: 'human', position: { x: -8, y: 0, z: 11 }, facing: 0 },
  { id: 'channel-west', team: 'human', position: { x: 6, y: 0, z: 14 }, facing: -Math.PI / 2 },
  { id: 'cul-de-sac-south', team: 'human', position: { x: 15, y: 0, z: 6 }, facing: 0 },
  { id: 'backyards-west', team: 'human', position: { x: -20, y: 0, z: -19.5 }, facing: -Math.PI / 2 },
  { id: 'no9-inside', team: 'human', position: { x: 11, y: 0, z: -13.2 }, facing: Math.PI },
  { id: 'side-lane', team: 'human', position: { x: -13, y: 0, z: 13 }, facing: 0 },
  { id: 'backyards-east', team: 'either', position: { x: 14, y: 0, z: -19.5 }, facing: Math.PI / 2 },
  { id: 'back-gardens', team: 'either', position: { x: -5, y: 0, z: 20.2 }, facing: -Math.PI / 2 },
  { id: 'west-verge', team: 'either', position: { x: -28.9, y: 0, z: 10 }, facing: 0 },
  { id: 'cul-de-sac-north', team: 'either', position: { x: 20, y: 0, z: -8 }, facing: Math.PI },
];

// Facing names the side readers stand on: north = +z, south = -z, east = +x, west = -x.
const labels: MapLabel[] = [
  { id: 'label-road-closed', text: 'ROAD CLOSED', position: { x: -29.3, y: 1.9, z: 0 }, facing: 'east' },
  { id: 'label-no7', text: 'NO. 7', position: { x: -21, y: 3.55, z: -7.78 }, facing: 'north' },
  { id: 'label-frame', text: 'THE FRAME', position: { x: -4, y: 3.3, z: -7.8 }, facing: 'north' },
  { id: 'label-no9', text: 'NO. 9', position: { x: 13.2, y: 3.55, z: -10.78 }, facing: 'north' },
  { id: 'label-shed', text: 'TOOL SHED', position: { x: 27.2, y: 2.98, z: -16.28 }, facing: 'north' },
  { id: 'label-backyards', text: 'BACKYARDS', position: { x: -4, y: 2.1, z: -21.85 }, facing: 'north' },
  { id: 'label-streetlight', text: 'STREETLIGHT', position: { x: 17.5, y: 2.1, z: 0 }, facing: 'west' },
  { id: 'label-playground', text: 'PLAYGROUND', position: { x: -22, y: 2.1, z: 7.5 }, facing: 'south' },
  { id: 'label-no4', text: 'NO. 4', position: { x: -4.8, y: 3.55, z: 8.78 }, facing: 'south' },
  { id: 'label-culvert', text: 'CULVERT', position: { x: 21, y: 3.05, z: 10.4 }, facing: 'south' },
  { id: 'label-ravine', text: 'RAVINE', position: { x: 16, y: 1.6, z: 21.6 }, facing: 'south' },
];

const cues: AtmosphereCue[] = [
  { id: 'lone-streetlight', kind: 'light', position: { x: 19, y: 6, z: 0 }, color: 0xffa65a, intensity: 1.05, radius: 22, description: 'The only working sodium streetlight, pooling orange over the turnaround.' },
  { id: 'moonlight-wash', kind: 'light', position: { x: -12, y: 18, z: -6 }, color: 0x7f9cc8, intensity: 0.7, radius: 36, description: 'Cold, thin moonlight that leaves backyards and the ravine nearly black.' },
  { id: 'frame-work-lamp', kind: 'light', position: { x: -1, y: 2.6, z: -9 }, color: 0xffd9a0, intensity: 0.5, radius: 9, description: 'A forgotten work lamp clipped to the half-built frame.' },
  { id: 'no4-porch-glow', kind: 'light', position: { x: 0, y: 2.6, z: 8.3 }, color: 0xd89a5c, intensity: 0.35, radius: 7, description: 'A weak porch lantern at No. 4.' },
  { id: 'ravine-mist', kind: 'fog', position: { x: 15, y: 0.4, z: 18 }, color: 0x2a3640, intensity: 0.3, radius: 14, description: 'Low mist rising out of the ravine and drainage channel.' },
  { id: 'culvert-drip', kind: 'sound', position: { x: 21, y: 1, z: 11.4 }, color: 0x7a8a90, intensity: 0.25, radius: 8, description: 'Hollow dripping echo inside the culvert pipe.' },
  { id: 'swing-creak', kind: 'sound', position: { x: -23.5, y: 1.5, z: 12.5 }, color: 0x8a7a6a, intensity: 0.2, radius: 9, description: 'An empty swing creaking in no wind.' },
  { id: 'night-insects', kind: 'ambient', position: { x: 0, y: 2, z: 0 }, color: 0x56667a, intensity: 0.25, radius: 40, description: 'Crickets that fall silent in patches.' },
];

export const hollowLaneMap: GrayboxMap = {
  id: 'hollow-lane',
  name: 'Hollow Lane',
  inspiration: 'An original dead-end suburban cul-de-sac at night: a closed road, a half-built house, a playground and a ravine culvert.',
  fidelityNote:
    'An original procedural layout made for asymmetric hide-and-hunt play. It does not recreate any existing game level: lots are staggered and dissimilar, routes are loops through backyards, houses and a drainage culvert, and all geometry is generic boxes with no branded names or licensed assets.',
  bounds: { minX: -30, maxX: 30, minZ: -22, maxZ: 22 },
  floors,
  geometry: [...solids.map(({ box }) => box), ...details],
  collisions: solids.map(({ collision }) => collision),
  // A knoll above the ravine, the slide's platform, and a stoop on every house.
  rises: [
    rise('ravine-knoll', 13.6, 18.4, 17, 20.8, 1.5, 0x33402a, 'vegetation'), stairs('knoll-west', 10.2, 13.6, 17, 20.8, 'east', 1.5, 0x33402a, 'vegetation', 0, true), stairs('knoll-east', 18.4, 21.8, 17, 20.8, 'west', 1.5, 0x33402a, 'vegetation', 0, true),
    rise('slide-platform', -25.6, -23.4, 17, 19.2, 1.5, 0x6d5a2c, 'wood'), stairs('slide-steps', -27.4, -25.6, 17.3, 18.9, 'east', 1.5, 0x6d5a2c, 'wood'), stairs('slide-chute', -23.4, -20.2, 17.5, 18.7, 'west', 1.5, 0x8d8f8a, 'metal', 0.1, true),
    rise('stoop-7', -23, -19, -7.8, -6.5, 0.36, 0x6a6458, 'wood'), rise('stoop-9', 11, 15.4, -10.8, -9.7, 0.36, 0x6a6458, 'wood'), rise('stoop-4', -7, -2.6, 7.6, 8.8, 0.36, 0x6a6458, 'wood'),
  ],
  machine: { id: 'ice-cream-van', label: 'ice cream van', position: { x: 13.4, y: 0, z: -4 }, center: { x: 15.4, y: 3.2, z: -5.6 }, radius: 18, color: 0xffd9e6 },
  decor: [
    decor('schoolBus', 6.4, -0.3), decor('boxTruck', -18.8, 3), decor('iceCreamVan', 15.4, -5.6),
    // Halloween, abandoned: pumpkins still lit on every stoop and along the kerb.
    ...([[-22.6, -6.8], [-19.4, -6.7], [11.4, -9.9], [15, -10], [-6.7, 7.9], [-2.9, 7.8], [-14.8, 5.4], [-2, 5.5], [3.4, -5.5], [-8, -5.4], [10.5, 5.6], [19.9, 1.1], [-22, 9], [22.6, 9.4], [15.8, 18.2], [-24.5, 18.6]] as const).map(([x, z], i) => decor('pumpkin', x, z, { turn: i * 1.9, scale: 0.8 + (i % 3) * 0.25 })),
    ...([[-13.8, -8.2, 0.4], [3, -9.4, 2], [-12.2, 9.6, 1.2], [24, 14.6, 4]] as const).map(([x, z, turn]) => decor('scarecrow', x, z, { turn })),
    // Strung along the house fronts, from nail to nail.
    decor('lights', -26.4, -7.8, { y: 4.3, to: { x: -20.9, z: -7.8 } }), decor('lights', -20.9, -7.8, { y: 4.3, to: { x: -15.1, z: -7.8 } }), decor('lights', -10.9, 8.8, { y: 4.3, to: { x: 0.9, z: 8.8 } }),
    // Windows: a colour is a light left on. `y` from 3.1 up is the upper floor.
    decor('window', -24.375, -7.825, { y: 1.75, size: [2.6, 1.4, 0], onWall: true, color: TELLY }), decor('window', -17.25, -7.825, { y: 1.75, size: [2.8, 1.4, 0], onWall: true, color: LAMPLIGHT }), decor('window', -24.375, -7.825, { y: 3.1, size: [1.7, 1.3, 0], onWall: true }),
    decor('window', -21.0, -7.825, { y: 3.1, size: [1.3, 1.3, 0], onWall: true, color: LAMPLIGHT }), decor('window', -17.25, -7.825, { y: 3.1, size: [1.7, 1.3, 0], onWall: true }), decor('window', -14.825, -9.375, { y: 1.75, turn: Math.PI / 2, size: [1.8, 1.3, 0], onWall: true, color: LAMPLIGHT }),
    decor('window', -14.825, -14.625, { y: 3.1, turn: Math.PI / 2, size: [1.5, 1.3, 0], onWall: true }), decor('window', -18.5, -16.175, { y: 1.95, turn: Math.PI, size: [2.2, 1.1, 0], onWall: true, color: LAMPLIGHT }), decor('window', 10.375, -10.825, { y: 1.75, size: [1.7, 1.4, 0], onWall: true, scale: 0.9 }),
    decor('window', 16.5, -10.825, { y: 1.75, size: [2.4, 1.4, 0], onWall: true, color: CANDLE }), decor('window', 10.5, -10.825, { y: 3.1, size: [1.5, 1.3, 0], onWall: true }), decor('window', 13.188, -10.825, { y: 3.1, size: [1.3, 1.2, 0], onWall: true }),
    decor('window', 16.5, -10.825, { y: 3.1, size: [1.7, 1.3, 0], onWall: true, scale: 0.9 }), decor('window', 19.531, -10.825, { y: 3.1, size: [1.9, 1.1, 0], onWall: true }), decor('window', 8.825, -14.0, { y: 1.75, turn: -Math.PI / 2, size: [2, 1.3, 0], onWall: true }),
    decor('window', 10.95, -17.175, { y: 1.75, turn: Math.PI, size: [2, 1.3, 0], onWall: true }), decor('window', -8.375, 8.825, { y: 1.75, turn: Math.PI, size: [2.5, 1.5, 0], onWall: true, color: OILLAMP }), decor('window', -1.312, 8.825, { y: 1.75, turn: Math.PI, size: [2.3, 1.5, 0], onWall: true, color: OILLAMP }),
    decor('window', -8.375, 8.825, { y: 3.1, turn: Math.PI, size: [1.4, 1.5, 0], onWall: true }), decor('window', -4.8, 8.825, { y: 3.1, turn: Math.PI, size: [1.1, 1.5, 0], onWall: true }), decor('window', -1.312, 8.825, { y: 3.1, turn: Math.PI, size: [1.4, 1.5, 0], onWall: true, color: OILLAMP }),
    decor('window', 1.175, 11.875, { y: 1.75, turn: Math.PI / 2, size: [1.9, 1.4, 0], onWall: true, color: OILLAMP }), decor('window', 1.175, 15.312, { y: 3.1, turn: Math.PI / 2, size: [1.5, 1.4, 0], onWall: true }), decor('window', -11.175, 16.375, { y: 3.1, turn: -Math.PI / 2, size: [1.5, 1.4, 0], onWall: true, color: OILLAMP }),
    decor('window', -7.5, 18.175, { y: 1.75, size: [2, 1.4, 0], onWall: true }),
  ],
  spawns,
  labels,
  // Only what a street really has: a barricade notice and house numbers.
  signs: [
    { id: 'sign-road-closed', text: 'ROAD CLOSED', position: { x: -29.3, y: 1.9, z: 0 }, facing: 'east', width: 2.6, style: 'painted', color: 0xf0c060 },
    { id: 'number-7', text: '7', position: { x: -19.6, y: 1.9, z: -7.78 }, facing: 'north', width: 0.5, style: 'plate', color: 0xe8dcb8 },
    { id: 'number-9', text: '9', position: { x: 14.6, y: 1.9, z: -10.78 }, facing: 'north', width: 0.5, style: 'plate', color: 0xe8dcb8 },
    { id: 'number-4', text: '4', position: { x: -3.25, y: 1.9, z: 8.78 }, facing: 'south', width: 0.5, style: 'plate', color: 0xe8dcb8 },
  ],
  wards: [
    { id: 'ward-playground', label: 'Playground', position: { x: -22, y: 0, z: 5 } },
    { id: 'ward-frame', label: 'The Frame', position: { x: -4, y: 0, z: -5.5 } },
    { id: 'ward-culvert', label: 'Culvert', position: { x: 21, y: 0, z: 13 } },
    { id: 'ward-no9', label: 'No. 9', position: { x: 13.2, y: 0, z: -9 } },
    { id: 'ward-backyards', label: 'Backyards', position: { x: -4, y: 0, z: -19 } },
    { id: 'ward-tool-shed', label: 'Tool Shed', position: { x: 27.2, y: 0, z: -14.5 } },
  ],
  // Glass faces the room (east = +x, north = +z, like wall signs). Client-only: shows the Unseen.
  mirrors: [
    { id: 'mirror-no7-hall', position: { x: -26.295, y: 1.7, z: -13 }, facing: 'east', width: 0.9, height: 1.4 },
    { id: 'mirror-no9-bedroom', position: { x: 12.6, y: 1.6, z: -16.795 }, facing: 'north', width: 0.9, height: 1.5 },
  ],
  atmosphere: {
    mood: 'A moonlit dead-end street where one sodium lamp works, backyards are black, and the ravine breathes mist.',
    fogColor: 0x111c2a,
    fogDensity: 0.0065,
    cues,
  },
};
