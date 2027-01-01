import type { MapMirror } from '../wave3.js';

export interface MapPoint {
  x: number;
  y: number;
  z: number;
}

export type MapMaterial =
  | 'plaster'
  | 'wood'
  | 'concrete'
  | 'metal'
  | 'glass'
  | 'asphalt'
  | 'vegetation'
  | 'brick'
  | 'tile'
  | 'carpet';

export interface MapBox {
  id: string;
  kind: 'wall' | 'cover' | 'building' | 'landmark' | 'detail';
  position: MapPoint;
  /** Full x/y/z dimensions in room units. */
  size: MapPoint;
  /** Hexadecimal color for a procedural material; no texture or asset required. */
  color: number;
  material?: MapMaterial;
  /** Omit for render-only detail. Otherwise references a collision footprint ID. */
  collisionId?: string;
  /** Solid but not drawn: set dressing stands there instead. */
  hidden?: boolean;
}

/** Horizontal, axis-aligned server collision footprint in room units. */
export interface MapCollision {
  /** Moving surfaces stop a leap without supporting a grip. */
  noGrip?: boolean;
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  purpose: string;
}

export interface MapFloor {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  color: number;
  material: MapMaterial;
  /** Outdoors: no ceiling is drawn over it, even on an indoor map. */
  openSky?: boolean;
}

/** Something a real place would have on its wall: a shop's neon name, a painted board, a door number. */
export interface MapSign {
  id: string;
  text: string;
  position: MapPoint;
  facing: MapLabel['facing'];
  width: number;
  style: 'neon' | 'painted' | 'plate';
  color: number;
}

export type DecorKind =
  | 'shopWindow' | 'poster' | 'garments' | 'stock' | 'tableSet' | 'seats' | 'cans' | 'stripes'
  | 'mannequin' | 'christmasTree' | 'giftPile' | 'escalator' | 'arcadeCabinet' | 'palm' | 'lights' | 'screen' | 'pins'
  | 'bed' | 'bathtub' | 'door' | 'tricycle' | 'fireplace' | 'typewriter' | 'bottles' | 'statue' | 'wallLamp'
  | 'kiosk' | 'gazebo' | 'grandfatherClock' | 'helterSkelter' | 'beachHut' | 'schoolBus' | 'boxTruck' | 'iceCreamVan' | 'pumpkin' | 'scarecrow'
  | 'santaThrone' | 'grottoHut' | 'organPipes' | 'grandChandelier' | 'candles' | 'dustSheet'
  | 'carousel' | 'ferrisWheel' | 'clownMouth' | 'tentRoof' | 'bumperCar' | 'awning' | 'animatronic' | 'fortuneTeller' | 'prizes'
  | 'officeDesk' | 'copier' | 'fileCabinets' | 'projector' | 'projectorScreen' | 'chairRow' | 'boardTable' | 'whiteboard' | 'waterCooler' | 'vending' | 'buffet' | 'brokenWindow' | 'streamer' | 'deadTubes'
  | 'snowCar' | 'snowman' | 'yardLamp' | 'gateHut' | 'window'
  | 'ticketBooth' | 'vanity' | 'filmProjector' | 'movieScreen' | 'curtain' | 'filmCans' | 'dustbins' | 'boiler' | 'settee' | 'backdrop' | 'rain';

/** Things found on ships, drawn by src/visual/shipDressing.ts. */
export type ShipDecorKind =
  | 'porthole' | 'messTable' | 'vending' | 'radarDesk' | 'chart' | 'lockers' | 'gasTank' | 'fanBox' | 'lifeboat' | 'davits' | 'raft' | 'cowl'
  | 'searchlight' | 'funnel' | 'deckLamp' | 'lifeRing' | 'helm' | 'windlass' | 'radioSet' | 'rack' | 'shipModel' | 'container' | 'switchgear'
  | 'screens' | 'berth' | 'marineEngine' | 'generator' | 'boiler' | 'valves' | 'hatch' | 'cageLamp' | 'ropeDrum' | 'drums' | 'curtain';

/** Render-only set dressing, drawn by src/visual/placeDressing.ts. Collision always comes from `geometry`. */
export interface MapDecor {
  kind: DecorKind | ShipDecorKind;
  x: number;
  z: number;
  /** Height of its base above the floor (default 0). */
  y?: number;
  /** Radians about the vertical; 0 faces +z. */
  turn?: number;
  scale?: number;
  color?: number;
  /** Size of the block it dresses, x/y/z before turning. */
  size?: readonly [number, number, number];
  /** Hangs on a wall: keeps its exact distance from the wall when the layout is spread. */
  onWall?: boolean;
  /** `lights` and `streamer`: the far end of the string. `movieScreen`: the projector whose beam falls on it. */
  to?: { x: number; z: number };
}

/** Name of an area, for data checks and tools. Never drawn in the world. */
export interface MapLabel {
  id: string;
  text: string;
  position: MapPoint;
  facing: 'north' | 'south' | 'east' | 'west';
}

export interface MapSpawn {
  id: string;
  team: 'human' | 'entity' | 'either';
  position: MapPoint;
  /** Yaw in radians, using the existing room convention. */
  facing: number;
}

export interface AtmosphereCue {
  id: string;
  kind: 'light' | 'fog' | 'ambient' | 'sound';
  position: MapPoint;
  color: number;
  intensity: number;
  radius: number;
  description: string;
}

/**
 * Raised floor you can stand on: a stage, a terrace, a hill. Solid underneath (nobody walks below it).
 * `ramp` slopes it from `y` at one end down to `low` at the other, drawn as steps or as a bank of earth.
 * You can walk up a ramp or drop off an edge, but not climb a side (see `STEP_UP`).
 */
export interface MapRise {
  id: string;
  minX: number; maxX: number; minZ: number; maxZ: number;
  y: number;
  ramp?: { /** The side the high end is on. */ up: 'north' | 'south' | 'east' | 'west'; low: number; smooth?: boolean };
  color: number;
  material: MapMaterial;
}

/** The one great machine of a place. Humans start it for light; the Unseen can wreck it. */
export interface MapMachine {
  id: string;
  /** Finishes "Start the ...". */
  label: string;
  /** The switch. */
  position: MapPoint;
  /** Middle of the light it throws, and its reach in metres (not scaled with the layout). */
  center: MapPoint;
  radius: number;
  color: number;
}

/** Ward anchor humans channel to light during a Hunt (server data, drawn by the client). */
export interface MapWard {
  id: string;
  label: string;
  position: MapPoint;
}

export interface GrayboxMap {
  id: string;
  name: string;
  inspiration: string;
  /** Explicitly distinguish an original approximation from an exact recreation. */
  fidelityNote: string;
  /** Horizontal spread applied to the authored 60x44 layout (see scale.ts); 1 when unscaled. */
  layoutScale?: number;
  /** Indoors: every floor without `openSky` has a ceiling. */
  roofed?: boolean;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  floors: MapFloor[];
  geometry: MapBox[];
  collisions: MapCollision[];
  spawns: MapSpawn[];
  labels: MapLabel[];
  signs?: MapSign[];
  decor?: MapDecor[];
  /** Spread-out, reachable ward anchors clear of collision footprints; count scales with map size (4–6). */
  wards: MapWard[];
  rises?: MapRise[];
  machine?: MapMachine;
  /** Wall mirrors (client-only effect: a mirror shows the Unseen as a solid shape). 1-3 per map. */
  mirrors?: MapMirror[];
  atmosphere: {
    mood: string;
    fogColor: number;
    fogDensity: number;
    cues: AtmosphereCue[];
  };
}
