import type { MapId, PlayerState, Vec3 } from './protocol.js';
import { ATTACK_RANGE } from './features.js';
import { groundAt, pointInsideCollision } from './maps/mapRules.js';
import { getMap } from './maps/registry.js';
import { doorHeaders } from './maps/space.js';
import type { GrayboxMap, MapBox, MapCollision } from './maps/types.js';
import { CROUCH_EYE_HEIGHT, EYE_HEIGHT, rayWallDistance, viewDirection } from './wave3Rules.js';

// Only put doors in framed openings. Leave alternate routes through each map.
const FRAMES: Record<MapId, string[]> = {
  'starfall-galleria': ['service-0','service-2','service-4','north-front-3','chemist-south-0','pets-north-0','arcade-photo-0','kitchen-0','screen-east-0','lanes-west-1'],
  'grand-aspen': ['west-rooms-0','west-rooms-2','west-rooms-4','kitchen-south-0','ballroom-north-1','north-inner-east-0','south-inner-west-1','cold-store-0'],
  'merriweather-pier': ['mirrors-south-1','mirrors-east-0','ghost-north-0','ghost-core-south-0','ghost-east-0','top-west-0'],
  'hollow-lane': ['no7-rear-west','no4-rear-west','shed-south-west','no7-east-north','no9-east-north','no4-west-north'],
  'ashgrove-manor': ['servants-north-0','servants-north-2','chapel-south-0','nursery-east-0','ballroom-north-1','entrance-east-0','long-gallery-2','stair-hall-east-0'],
  'sterling-house': ['main-north-0','main-south-3','rear-north-1','archive-north-0','kitchen-store-0','projector-east-0','board-west-0','office-party-0'],
  'orpheum-theatre': ['cloak-wall-0','lounge-west-0','stalls-back-1','dock-west-0','tea-east-0','workshop-west-0','north-wall-3'],
  'halcyon-ferry': ['sick-north-0','mess-south-0','radio-north-0','switch-south-0','engine-upper-east-0','boiler-east-0','bridge-west-0','hold-east-0'],
  'research-facility': ['containment-west-north','containment-west-south'],
};

export const DOOR_REACH = 2.6;
export const HAUNT_DOOR_REACH = 18;
export interface Door {
  index: number;
  along: 'x'|'z';
  normal: 'x'|'z';
  box: MapBox;
  footprint: MapCollision;
}
const layouts = new Map<MapId, Door[]>();
export function doorsFor(id: MapId): Door[] {
  const known = layouts.get(id);
  if (known) return known;
  const map = getMap(id), headers = doorHeaders(map);
  const doors = FRAMES[id].map((frame, index): Door => {
    const header = headers.find(h => h.id === frame + ':header');
    if (!header) throw new Error(`Missing door frame ${id}/${frame}`);
    const along = header.size.x > header.size.z ? 'x' : 'z';
    const normal = along === 'x' ? 'z' : 'x';
    const {x,z} = header.position, y = groundAt(map, x, z);
    const height = header.position.y - header.size.y / 2 - y;
    const size = {...header.size, y:height, [normal]:0.14};
    const key = 'door-' + frame;
    const box:MapBox = {id:key, collisionId:key, position:{x,y:y+height/2,z}, size, kind:'detail', color:0x66412b};
    const footprint = {id:key, noGrip:true, minX:x-size.x/2,maxX:x+size.x/2,minZ:z-size.z/2,maxZ:z+size.z/2,purpose:'Closed door'};
    return {index,along,normal,box,footprint};
  });
  layouts.set(id, doors);
  return doors;
}

// One character per frame. c = closed, + and - = swing direction, x = destroyed.
// Build only when a door changes. Map identity keys the movement and shot caches.
export function mapWithDoors(id: MapId, state?: string): GrayboxMap {
  const map = getMap(id);
  if (!state?.includes('c')) return map;
  const closed = doorsFor(id).filter(d => state[d.index] === 'c');
  return {...map, geometry:map.geometry.concat(closed.map(d=>d.box)), collisions:map.collisions.concat(closed.map(d=>d.footprint))};
}

export function inDoorway(door: Door, at: Vec3, pad = 0.48) {
  return pointInsideCollision(at.x,at.z,door.footprint,pad);
}

/** Intersect the crosshair with a doorway, including the empty opening when aiming to close it. */
export function aimDoor(map: GrayboxMap, state: string | undefined, player: PlayerState, pitch: number, now: number) {
  if (!state || !player.alive || player.channel || player.carrying || player.cling || player.stabAt ||
      (player.knockedUntil??0)>now || (player.staggerUntil??0)>now) return;
  const remote = player.role === 'entity';
  const reach = remote ? HAUNT_DOOR_REACH : DOOR_REACH;
  const eye = {...player.position, y:player.position.y + (player.crouching ? CROUCH_EYE_HEIGHT : EYE_HEIGHT)};
  const dir = viewDirection(player.rotation,pitch);
  let hit: { door: Door; distance: number; closed: boolean; smash: boolean } | undefined;
  for (const door of doorsFor(map.id as MapId)) {
    const {normal,along,index,box:{position:p,size}} = door;
    if (!state[index] || state[index]==='x' || Math.abs(dir[normal]) < 0.02) continue;
    const t = (p[normal]-eye[normal])/dir[normal];
    if (t < 0 || t > (hit?.distance ?? reach) || Math.abs(eye[along]+dir[along]*t-p[along])>size[along]/2 ||
        Math.abs(eye.y+dir.y*t-p.y)>size.y/2) continue;
    const closed = state[index]==='c';
    if (!closed && inDoorway(door,player.position)) continue;
    // Stop at the near face, so the target itself never occludes its own centre.
    const face = Math.max(0,t-size[normal]/2/Math.abs(dir[normal]));
    if (rayWallDistance(map,eye,dir,face)<face-0.01) continue;
    hit = {door, distance:t, closed, smash:remote && closed && t<=ATTACK_RANGE && (player.unveiledUntil??0)<=now};
  }
  return hit;
}
