import { describe, expect, it } from 'vitest';
import { MAPS, getMap } from '../shared/maps/registry';
import type { MapId, PlayerState } from '../shared/protocol';
import { doorsFor, aimDoor, inDoorway } from '../shared/doors';
import { RoundDoors } from '../server/doors';
import { restingMotion,stepUnseen } from '../shared/unseenMove';
import { spaceOf } from '../shared/maps/space';
import { walk } from '../shared/movement';
import { rayWallDistance } from '../shared/wave3Rules';
import { propLayout } from '../shared/maps/props';
import { DoorVisuals } from '../src/visual/doors';
import { Group, Raycaster, Texture, Vector3 } from 'three';

const id='research-facility';
const target=doorsFor(id)[1];
const player=(range:number,role:PlayerState['role']='entity')=>({
  role,alive:true,position:{...target.box.position,y:0,z:target.box.position.z+range},rotation:0
} as PlayerState);

describe('Doors',()=>{
  it.each(Object.keys(MAPS) as MapId[])('fits %s openings and blocks a shot and a step only when closed',mapId=>{
    const base=getMap(mapId), room=new RoundDoors(mapId);
    expect(doorsFor(mapId).length).toBeGreaterThan(1);
    for(const d of doorsFor(mapId)){
      const p=d.box.position;
      for(const at of [...base.spawns,...base.wards,...(base.machine?[base.machine]:[])])
        expect(inDoorway(d,at.position),d.box.id).toBe(false);
      for(const at of propLayout(mapId))expect(inDoorway(d,at),d.box.id).toBe(false);
      const from={...p,[d.normal]:p[d.normal]+1};
      const dir={x:0,y:0,z:0,[d.normal]:-1};
      expect(rayWallDistance(room.map,from,dir,2),d.box.id).toBeLessThan(1);
      expect(rayWallDistance(base,from,dir,2),d.box.id).toBe(2);
      const feet={...from,y:p.y-d.box.size.y/2};
      expect(walk(room.map,feet,dir.x*2,dir.z*2)[d.normal]).toBeGreaterThan(p[d.normal]);
      expect(walk(base,feet,dir.x*2,dir.z*2)[d.normal]).toBeLessThan(p[d.normal]);
    }
  });
  it.each(Object.keys(MAPS) as MapId[])('shows both leaves from either approach to each closed door on %s',mapId=>{
    const group=new Group(), room=new RoundDoors(mapId);
    const visuals=new DoorVisuals(mapId,group,new Texture(),false);
    visuals.sync(room.state,0,true);
    group.updateMatrixWorld();
    for(const {box,along,normal} of doorsFor(mapId)){
      const door=group.getObjectByName(box.id)!;
      expect(door.visible).toBe(true);
      for(const side of [-1,1])for(const half of [-1,1]){
        const eye=new Vector3().copy(box.position);
        eye[along]+=half*box.size[along]/4;
        eye[normal]+=side;
        const direction=new Vector3();
        direction[normal]=-side;
        const [hit]=new Raycaster(eye,direction,0,1).intersectObject(door);
        expect(hit?.object.visible,box.id).toBe(true);
      }
    }
  });
  it('validates range, aim, obstructions, role, occupancy, cooldown and room isolation',()=>{
    const room=new RoundDoors(id),other=new RoundDoors(id);
    const use=(p:PlayerState,t:number,others:PlayerState[]=[])=>room.swing(p,0,t,1,[p,...others],[]);
    expect(use(player(4,'human'),10)).toBeUndefined();
    expect(use({...player(2),rotation:Math.PI},15)).toBeUndefined();
    expect(use({...player(2),alive:false},20)).toBeUndefined();
    expect(aimDoor({...room.map,collisions:[...room.map.collisions,{...target.footprint,id:'block',minZ:13,maxZ:13.1}]},room.state,player(3),0,10)).toBeUndefined();
    expect(use(player(4),30)).toBe('swung');
    expect(other.state).toBe('cc');
    expect(use(player(2),100)).toBeUndefined();
    expect(use(player(2),950,[player(0)])).toBe('blocked');
    expect(use(player(2,'human'),1000)).toBe('swung');
    room.smash(player(3),0,1200);
    room.smash(player(2,'human'),0,1200);
    expect(room.state).toBe('cc');
    room.smash(player(2),0,1500);
    expect(room.state).toBe('cx');
    expect(use(player(2),3000)).toBeUndefined();
  });
  it('stops a leap without letting the Unseen hang from a moving door',()=>{
    const space=spaceOf(new RoundDoors(id).map);
    const motion=restingMotion(), pos=player(2).position;
    for(let tick=0;tick<50;tick++){
      stepUnseen(space,pos,motion,{jump:tick===0,yaw:0,pitch:0,forward:0,strafe:0,crouch:false,sprint:false},{speed:1,able:true},0.02);
      expect(motion.grip).toBeUndefined();
    }
    expect(pos.z).toBeGreaterThan(target.box.position.z);
    expect(pos.y).toBe(0);
  });
  it('lets a bot open a door, walk through and leave it open',()=>{
    const room=new RoundDoors(id),bot={...player(1,'human'),bot:true};
    expect(room.swing(bot,0,1,1,[bot],[])).toBe('swung');
    const end=walk(room.map,bot.position,0,-2);
    expect(end.z).toBeLessThan(target.box.position.z);
    expect(room.swing(bot,0,1000,1,[bot],[])).toBeUndefined();
  });
  it('swings the two leaves oppositely and restores destroyed doors on reset',()=>{
    const group=new Group(), doors=new DoorVisuals(id,group,new Texture(),true);
    const door=group.children[1];
    doors.sync('cc',0,true);
    doors.sync('c+',100,false);
    doors.update(250);
    expect(door.children[0].rotation.y).toBeLessThan(0);
    expect(door.children[1].rotation.y).toBeGreaterThan(0);
    doors.sync('cx',500,false);
    doors.update(1100);
    expect(door.visible).toBe(false);
    doors.sync('cc',1200,true);
    expect(door.visible).toBe(true);
    expect(Math.abs(door.children[0].rotation.y)).toBe(0);
  });
});
