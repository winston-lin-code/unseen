import { expect, it } from 'vitest';
import { photoShoulder } from '../src/ui/hauntedPhoto';
import { getMap } from '../shared/maps/registry';
import type { PhotoEvent } from '../shared/wave3';
import type { PlayerState } from '../shared/protocol';

const map = { ...getMap('research-facility'), collisions:[], geometry:[] };
const photo: PhotoEvent = {
  id:'shot',byId:'camera',position:{x:0,y:1.65,z:0},yaw:0,pitch:0,at:0,caught:false,
};
const person = (id:string,z:number,role:PlayerState['role']='human') =>
  ({ id,alive:true,role,position:{x:0,y:0,z},crouching:false } as PlayerState);

it('places the second exposure behind the closest visible friend, ignoring the actual monster', () => {
  const people = [person('camera',-1),person('offscreen',8),person('monster',-1,'entity')];
  expect(photoShoulder(photo,people,map)).toBeUndefined();
  people.push(person('far',-8),person('near',-3));
  expect(photoShoulder(photo,people,map)).toMatchObject({x:160,depth:3});
  const wall = { id:'wall',purpose:'wall' as const,minX:-2,maxX:2,minZ:-2,maxZ:-1.5 };
  expect(photoShoulder(photo,people,{...map,collisions:[wall]})).toBeUndefined();
});
