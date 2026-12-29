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
  | 'brick';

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
}

/** Horizontal, axis-aligned server collision footprint in room units. */
export interface MapCollision {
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
}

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
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  floors: MapFloor[];
  geometry: MapBox[];
  collisions: MapCollision[];
  spawns: MapSpawn[];
  labels: MapLabel[];
  /** Spread-out, reachable ward anchors clear of collision footprints; count scales with map size (4–6). */
  wards: MapWard[];
  /** Wall mirrors (client-only effect: a mirror shows the Unseen as a solid shape). 1-3 per map. */
  mirrors?: MapMirror[];
  atmosphere: {
    mood: string;
    fogColor: number;
    fogDensity: number;
    cues: AtmosphereCue[];
  };
}
