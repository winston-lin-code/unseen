import type { MapId } from '../protocol.js';
import type { GrayboxMap, MapSign } from './types.js';
import { block } from './kit.js';
import { groundAt } from './mapRules.js';

// Full-sized scenery at the live 1.6 layout. X and Z follow the floor plan
// even in compact test maps, including the depth of rotated cover.
export const models = {
  relay:   [5.6,2.8,2.35,0x777e74],
  locker:  [2.3,1.94,0.96,0x4d5b58],
  case:    [1.7,1.04,1.05,0x51483d],
  midway:  [3.9,2.8,1.5,0x672736],
  prize:   [2.6,2.16,1.25,0x1c5558],
  clock:   [2.35,3.8,1.1,0x38201d],
  shrine:  [2.1,2.52,0.94,0x464046],
  lunar:   [3.7,3.32,0.92,0x20213a],
  popcorn: [2.45,2.12,1.18,0x79252a],
  video:   [3.8,2.7,1.35,0x28243c],
  tapes:   [2.5,1.78,0.82,0x263648],
} as const;

export type Landmark = keyof typeof models;
type Placement = readonly [id:string, model:Landmark, x:number, z:number, facing:MapSign['facing']];
export const scenery: Partial<Record<MapId, readonly Placement[]>> = {
  'hollow-lane': [
    ['field-station','relay',-21,-5,'north'], ['west-supply','case',-26,-1,'east'],
    ['radio-lockers','locker',-11,0,'west'], ['supply-stack','case',0,4,'south'],
    ['east-switch','locker',22,1,'west'], ['road-kit','case',17,-4,'north'],
    ['east-station','relay',36,-3.6,'west'], ['site-kit','case',42,-3,'west'],
    ['island-switch','locker',32,8,'south'], ['garden-kit','case',-16,-31,'north'],
  ],
  'merriweather-pier': [
    ['night-bite','midway',-7,-7,'north'], ['west-prizes','prize',-7,3,'east'],
    ['east-prizes','prize',12,-1,'west'], ['midway-stall','midway',21,-9,'north'],
    ['ring-prizes','prize',8,27,'south'], ['ring-trunk','case',11,18,'west'],
    ['ring-costumes','case',-2,27,'east'], ['west-trunk','case',-31,-4,'north'],
  ],
  'ashgrove-manor': [
    ['midnight','clock',2,16,'north'], ['hall-relic','shrine',-7,19,'east'],
    ['music-clock','clock',-34,-3,'east'], ['music-trunk','case',-16,-4,'west'],
    ['mourner','shrine',1,-9,'north'], ['nursery-dollhouse','shrine',-18,19,'west'],
    ['chapel-relic','shrine',-15,-21,'west'], ['garden-relic','shrine',40,-6,'west'],
    ['glasshouse-trunk','case',32,-26,'north'], ['billiard-clock','clock',22,3,'south'],
  ],
  'orpheum-theatre': [
    ['moonrise','lunar',25,-3,'west'], ['stalls-cart','popcorn',6,7,'south'],
    ['stalls-trunk','case',6,-6,'north'], ['lobby-cart','popcorn',-35,-4,'north'],
    ['lobby-moon','lunar',-25,-6,'north'], ['lobby-trunk','case',-31,4,'south'],
    ['scene-crate','case',-8,24,'east'], ['matinee','popcorn',5,21,'west'],
  ],
  'starfall-galleria': [
    ['rewind','video',-1,16,'north'], ['new-releases','tapes',4,21,'west'],
    ['returns','tapes',0,28,'south'], ['north-video','tapes',-6,-7,'north'],
    ['north-lockers','locker',3,-7,'west'], ['lanes-lockers','locker',33,19,'west'],
    ['shoe-return','locker',22,29,'south'], ['west-screen','popcorn',-14,28,'south'],
    ['film-stock','case',35,-23,'west'],
  ],
};

export function installLandmarks(map: GrayboxMap) {
  const plan=scenery[map.id as MapId];
  if (!plan) return;
  const scale=(map.layoutScale ?? 1)/1.6;
  // Some maps share the authored collision array. Append only to our copy.
  map.collisions=map.collisions.slice();
  for(const [id,kind,x,z,face] of plan){
    const [w,h,d,color]=models[kind], side=face==='east'||face==='west';
    const px=x*scale, pz=z*scale;
    const {box,collision}=block(id,'landmark',px,pz,(side?d:w)*scale,(side?w:d)*scale,h,color,
      kind==='clock'||kind==='shrine'||kind==='midway'?'wood':'metal',groundAt(map,px,pz)+h/2);
    map.geometry.push(box);
    map.collisions.push(collision);
  }
}
