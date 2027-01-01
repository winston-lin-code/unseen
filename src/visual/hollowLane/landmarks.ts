/** Named places of Hollow Lane in live coordinates, for whatever wants to react there. Pure data. */
import type { GrayboxMap, MapDecor } from '../../../shared/maps/types';

export interface Spot { x: number; y: number; z: number; /** Radians about the vertical; 0 faces +z. */ turn?: number }

export interface LaneLandmarks {
  truck: Spot & { hatch: Spot }; bus: Spot & { door: Spot; stopArm: Spot; horn: Spot }; van: Spot;
  parkedCars: { sedan: Spot; pickup: Spot };
  garageDoors: Array<Spot & { width: number; height: number }>;
  /** Lit windows, those with a television first. */
  tvWindows: Spot[]; litWindows: Spot[];
  mailboxes: Spot[]; streetlights: Spot[]; frontDoors: { no7: Spot; no9: Spot; no4: Spot }; pumpkins: Spot[];
}

/** Light behind a window that is a television's. */
export const TV_LIGHT = 0x8fb4ff;
export const DOORS = { no7: { x: -33.6, width: 3.54, z: -12.625, turn: 0 }, no9: { x: 21.12, width: 3.55, z: -17.425, turn: 0 }, no4: { x: -7.68, width: 3.54, z: 14.225, turn: Math.PI } } as const;
export const GARAGE = { x: 31.25, z: -17.425, width: 3.5, height: 2.5 } as const;
/** Each against something solid: a post one could walk through would be a lie. */
export const MAILBOXES: readonly Spot[] = [{ x: -30.02, y: 0, z: -9.4, turn: 0 }, { x: 16.32, y: 0, z: -11.5, turn: 0 }, { x: -12.48, y: 0, z: 11.15, turn: Math.PI }];
/** The end of the old lamp's arm, where its lantern hangs over the road. */
export const OLD_LANTERN = { x: -30.4, y: 7.15, z: -0.1 } as const;

const spot = (d: MapDecor, y = d.y ?? 0): Spot => ({ x: d.x, y, z: d.z, turn: d.turn ?? 0 });

export const landmarks: LaneLandmarks = {
  truck: { x: 24.64, y: 0, z: -8.96, turn: Math.PI / 2, hatch: { x: 24.09, y: 1.72, z: -7.92, turn: 0 } },
  bus: { x: 10.24, y: 0, z: -0.48, turn: 0, door: { x: 8.98, y: 1.38, z: 3.24, turn: -Math.PI / 2 }, stopArm: { x: 11.8, y: 1.7, z: 1.82, turn: 0 }, horn: { x: 10.24, y: 0.9, z: 4.2, turn: 0 } },
  van: { x: -30.08, y: 0, z: 4.8, turn: Math.PI / 2 },
  parkedCars: { sedan: { x: -19.2, y: 0, z: 3.84, turn: Math.PI / 2 }, pickup: { x: -32, y: 0, z: -5.12, turn: -Math.PI / 2 } },
  garageDoors: [{ x: GARAGE.x, y: 0, z: GARAGE.z, turn: 0, width: GARAGE.width, height: GARAGE.height }],
  tvWindows: [], litWindows: [],
  mailboxes: [...MAILBOXES], streetlights: [{ x: 30.4, y: 6.05, z: 0 }, { ...OLD_LANTERN }],
  frontDoors: { no7: { x: DOORS.no7.x, y: 0.36, z: DOORS.no7.z, turn: 0 }, no9: { x: DOORS.no9.x, y: 0.36, z: DOORS.no9.z, turn: 0 }, no4: { x: DOORS.no4.x, y: 0.36, z: DOORS.no4.z, turn: Math.PI } },
  pumpkins: [],
};

/** Fills in what the map's own data decides: windows and pumpkins. */
export function surveyLandmarks(map: Pick<GrayboxMap, 'decor'>): LaneLandmarks {
  const windows = (map.decor ?? []).filter((d) => d.kind === 'window' && d.color !== undefined);
  landmarks.tvWindows = windows.filter((d) => d.color === TV_LIGHT).map((d) => spot(d));
  landmarks.litWindows = windows.map((d) => spot(d)); landmarks.litWindows.sort((a, b) => Number(landmarks.tvWindows.some((t) => t.x === b.x && t.z === b.z)) - Number(landmarks.tvWindows.some((t) => t.x === a.x && t.z === a.z)));
  landmarks.pumpkins = (map.decor ?? []).filter((d) => d.kind === 'pumpkin').map((d) => spot(d));
  return landmarks;
}
