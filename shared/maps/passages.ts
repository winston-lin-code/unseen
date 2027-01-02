import { doorHeaders } from './space.js';
import type { GrayboxMap, MapBox } from './types.js';
import type { MapId } from '../protocol.js';

/** The first opening on each route is the new cut-through. Use the frame as
 * the source of truth for the trim, the light and the sound on both decks. */
interface Route {
  title:string; frames:string[]; metal:number; enamel:number; light:number;
}
function route(title:string, ids:string, metal:number, enamel:number, light:number):Route {
  return {title,frames:ids.split(' '),metal,enamel,light};
}
export const routes:Partial<Record<MapId,Route>>={
  'starfall-galleria':route('STOCK TRANSFER','toys-arcade-0 service-1 service-4 harlow-side-0 kitchen-1 pin-room-0 south-front-2 screen-east-1',0x889598,0x245253,0x9ceede),
  'grand-aspen':route('SOUTH SUITES','south-spine-0 west-rooms-1 north-inner-west-1 north-split-0 kitchen-south-1 ballroom-north-0 maze-front-1 public-west-2',0xc6995b,0x3b2925,0xffbc70),
  'merriweather-pier':route('GHOST TRAIN','ghost-core-north-0 ghost-core-east-0 ghost-north-1 top-north-0 top-east-0 top-west-0 mirrors-south-0 mirrors-east-0',0xc29051,0x68263a,0xff9456),
  'hollow-lane':route('HOUSE  07','no7-hall-partition no7-front-west no7-rear-west no9-front-west no9-rear-west shed-south-west no4-front-west no4-rear-west',0xa39478,0x354437,0xffb369),
  'ashgrove-manor':route('NURSERY','middle-south-1 long-gallery-1 servants-north-1 servants-west-1 ballroom-east-0 entrance-east-0 chapel-east-2 middle-south-3',0x9f8456,0x322727,0xffbd76),
  'sterling-house':route('PROJECTION','main-north-1',0x808b87,0x383f40,0xafdcdc),
  'orpheum-theatre':route('STALLS','lobby-east-2 stalls-back-1 north-wall-2 south-wall-3 workshop-west-0 dock-west-1 cloak-wall-1 tea-east-0',0xd9aa5a,0x681c27,0xffb552),
  'halcyon-ferry':route('CREW ACCESS','mid-west-0 aft-north-1 aft-south-1 sick-north-0 mess-east-0 hold-east-1 bridge-west-1 radio-north-0',0x82999f,0x273f49,0xa2e5ff),
};

export function passages(map: GrayboxMap, headers:MapBox[]=doorHeaders(map)) {
  const plan=routes[map.id as MapId];
  if(!plan)return [];
  return plan.frames.flatMap((frame,index)=>{
    const b=headers.find(h=>h.id===frame+':header');
    if(!b)return [];
    const alongX=b.size.x>b.size.z;
    const width=alongX?b.size.x:b.size.z, depth=alongX?b.size.z:b.size.x;
    const {x,z}=b.position, y=b.position.y-b.size.y/2;
    return [{plan,frame,index,alongX,width,depth,x,y,z}];
  });
}
