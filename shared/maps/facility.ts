import { FACILITY_BOUNDS } from '../protocol.js';
import type { GrayboxMap, MapBox } from './types.js';

/** Wall height: tall enough that 1.6x wide halls do not read as crawlspaces (was 4). */
const WALL_HEIGHT = 5.4;

function wall(id: string, x: number, z: number, width: number, depth = 0.45) {
  return {
    id, kind: 'wall', position: { x, y: WALL_HEIGHT / 2, z }, size: { x: width, y: WALL_HEIGHT, z: depth },
    color: 0x596160, material: 'concrete', collisionId: id,
  } satisfies MapBox;
}

// The client draws these exact boxes and the server uses their horizontal footprints.
const walls = [
  wall('shell-west', -29.5, 0, 0.8, 44),
  wall('shell-east', 29.5, 0, 0.8, 44),
  wall('shell-north', 0, -21.5, 60, 0.8),
  wall('shell-south', 0, 21.5, 60, 0.8),

  wall('reception-west-north', -26, -2, 6),
  wall('reception-west-south', -26, 10, 6),
  wall('reception-north', -22, -7, 8),
  wall('reception-south', -22, 7, 8),
  wall('atrium-north', -16, -13, 8),
  wall('atrium-south', -16, 16, 8),

  wall('lab-west-north', -10, -13, 4),
  wall('lab-west-south', -10, -1, 4),
  wall('lab-center-north', -2, -13, 4),
  wall('lab-center-south', -2, -1, 4),
  wall('lab-east-north', 6, -13, 4),
  wall('lab-east-south', 6, -1, 4),
  wall('containment-west-north', 13, -10, 4),
  wall('containment-west-south', 13, 12, 4),
  wall('containment-center-north', 20, -10, 4),
  wall('containment-center-south', 20, 12, 4),
  wall('containment-east-north', 26, -7, 4),
  wall('containment-east-south', 26, 7, 4),

  wall('breakroom-west', -10, 17, 12),
  wall('breakroom-east', 14, 17, 12),
  wall('storage', -6, 6, 8),
  wall('maintenance', 14, 4, 12),
];

export const facilityMap: GrayboxMap = {
  id: 'research-facility',
  name: 'Research Facility',
  inspiration: 'An original abandoned research facility.',
  fidelityNote: 'The original prototype facility. This is a bespoke procedural map, not an asset-derived approximation.',
  bounds: FACILITY_BOUNDS,
  floors: [],
  geometry: walls,
  collisions: walls.map(({ collisionId, position, size }) => ({
    id: collisionId, purpose: 'facility wall',
    minX: position.x - size.x / 2, maxX: position.x + size.x / 2,
    minZ: position.z - size.z / 2, maxZ: position.z + size.z / 2,
  })),
  spawns: [
    { id: 'facility-reception-a', team: 'human', position: { x: -20, y: 0, z: 14 }, facing: 0 },
    { id: 'facility-reception-b', team: 'human', position: { x: -18, y: 0, z: 12 }, facing: 0 },
    { id: 'facility-lab', team: 'human', position: { x: -16, y: 0, z: 15 }, facing: 0 },
    { id: 'facility-courtyard-a', team: 'either', position: { x: 18, y: 0, z: 14 }, facing: Math.PI },
    { id: 'facility-courtyard-b', team: 'either', position: { x: 23, y: 0, z: 14 }, facing: Math.PI },
    { id: 'facility-security', team: 'entity', position: { x: 16, y: 0, z: 16 }, facing: Math.PI },
    { id: 'facility-breakroom', team: 'either', position: { x: 0, y: 0, z: 16 }, facing: Math.PI },
    { id: 'facility-tunnel', team: 'either', position: { x: 4, y: 0, z: 14 }, facing: Math.PI },
    // Spare positions when an opponent covers a cluster of normal starts.
    { id: 'facility-west-hall', team: 'either', position: { x: -20, y: 0, z: -4 }, facing: Math.PI },
    { id: 'facility-inner-lab', team: 'either', position: { x: 0, y: 0, z: -8 }, facing: 0 },
    { id: 'facility-east-hall', team: 'either', position: { x: 15, y: 0, z: 0 }, facing: 0 },
  ],
  wards: [
    { id: 'ward-reception', label: 'Reception', position: { x: -22, y: 0, z: 0 } },
    { id: 'ward-laboratory', label: 'Laboratory', position: { x: -6, y: 0, z: -7 } },
    { id: 'ward-containment', label: 'Containment', position: { x: 21, y: 0, z: -1 } },
    { id: 'ward-break-room', label: 'Break Room', position: { x: 2, y: 0, z: 19.5 } },
    { id: 'ward-atrium', label: 'Atrium', position: { x: -17, y: 0, z: -17 } },
  ],
  // Glass faces the room (east = +x, north = +z, south = -z, like wall signs). Client-only: shows the Unseen.
  mirrors: [
    { id: 'mirror-reception', position: { x: -29.07, y: 1.7, z: 4 }, facing: 'east', width: 1.1, height: 1.5 },
    { id: 'mirror-storage', position: { x: -6, y: 1.7, z: 6.255 }, facing: 'north', width: 1.2, height: 1.4 },
    { id: 'mirror-maintenance', position: { x: 16.5, y: 1.7, z: 3.745 }, facing: 'south', width: 1.0, height: 1.5 },
  ],
  labels: [],
  atmosphere: { mood: 'Cold institutional fog and flickering research lights.', fogColor: 0x090b0d, fogDensity: 0.018, cues: [] },
};
