import { scaleMap } from '../shared/maps/scale';
import { starfallGalleriaMap } from '../shared/maps/starfall-galleria';
import { createMoveClock, runMoveCommand } from '../shared/movement';
import { expect,it } from 'vitest';
import { ChaseSounds } from '../server/chase';
import { RoundDoors } from '../server/doors';
import { PracticeRoutes,botIntent } from '../server/sandboxBots';
import { getMap } from '../shared/maps/registry';
import { doorsFor } from '../shared/doors';
import { pointBlocked } from '../shared/maps/mapRules';
import type { PlayerState,PropState,NoiseState } from '../shared/protocol';

const id='research-facility';
const map=getMap(id);
const at=doorsFor(id)[1].box.position;
const actor=(offset:number,role:PlayerState['role']='human')=>({
  id:role,role,alive:true,rotation:0,position:{x:at.x,y:0,z:at.z+offset}
} as PlayerState);

it('counts only sprint travel, freezes the old position and never shows a crouching runner',()=>{
  const chase=new ChaseSounds(), runner=actor(1);
  expect(chase.run(runner,4,false,10)).toBeUndefined();
  expect(chase.run(runner,0,true,20)).toBeUndefined();
  expect(chase.run(runner,2,true,30)).toBeUndefined();
  expect(chase.run(runner,1,true,800)).toBeUndefined();
  const ring=chase.run(runner,2,true,900);
  runner.position.x++;
  expect(ring).toMatchObject({stride:true,kind:'footsteps',sourceId:runner.id,position:{x:at.x}});
  runner.crouching=true;
  expect(chase.run(runner,4,true,950)).toBeUndefined();
  expect(chase.run(actor(1,'entity'),4,true,960)).toBeUndefined();
});

it('a thrown object creates one short trail along the closed door, never through it',()=>{
  const chase=new ChaseSounds(), room=new RoundDoors(id), noises:NoiseState[]=[];
  const prop={position:actor(0.8).position} as PropState, v={x:0,y:1,z:-4};
  chase.impact(prop,v,1);
  chase.thrown(prop,actor(1));
  chase.impact(prop,v,2);
  chase.impact(prop,v,3);
  for (const now of [200,750,1300,1900]) chase.tick(room.map,noises,now,false);
  expect(noises).toHaveLength(3);
  expect(new Set(noises.map(n=>n.position.x)).size).toBe(3);
  for(const n of noises) {
    expect(n.stride).toBe(true);
    expect(n.sourceId).toBeUndefined();
    expect(n.position.z).toBeGreaterThan(at.z);
    expect(pointBlocked(room.map,n.position.x,n.position.z)).toBe(false);
  }
  chase.thrown(prop,actor(1));
  chase.cancel(prop);
  chase.impact(prop,v,2000);
  chase.tick(room.map,noises,2300,false);
  chase.thrown(prop,actor(1));
  chase.impact(prop,v,2400);
  chase.tick(room.map,noises,2600,true);
  chase.tick(room.map,noises,3200,false);
  expect(noises).toHaveLength(3);
});

it('a hunting bot investigates a reachable sound only after losing sight',()=>{
  const room=new RoundDoors(id), routes=new PracticeRoutes(map);
  const bot=actor(1,'entity'), runner=actor(-2);
  routes.follow(runner.position,100);
  const step:NoiseState={id:'s',kind:'footsteps',stride:true,expiresAt:900,position:{...bot.position,x:bot.position.x+2}};
  const intent=()=>botIntent(room.map,routes,bot,runner,[bot],0,{panicUntil:0,attackAt:0,hauntAt:0,scares:0},200,[step]);
  expect(intent().visible).toBe(false);
  expect(intent().input.yaw).toBeCloseTo(-Math.PI/2);
  room.swing(bot,0,300,1,[bot,runner],[]);
  expect(intent().visible).toBe(true);
  expect(intent().input.yaw).toBeCloseTo(0);
});

it('requires a clear threshold and an opponent on the far side, with protection from chained slams',()=>{
  const room=new RoundDoors(id), human=actor(1), enemy=actor(-1,'entity');
  const swing=(time:number,opponent=enemy,others:PlayerState[]=[])=>room.swing(human,0,time,1,[human,opponent,...others],[]);
  expect(swing(0)).toBe('swung');
  expect(swing(700,enemy,[actor(0)])).toBe('blocked');
  expect(swing(800)).toBe('slammed');
  expect(swing(1500)).toBe('swung');
  expect(swing(2200)).toBe('swung');
  expect(swing(8000)).toBe('swung');
  expect(swing(8700,actor(1.5,'entity'))).toBe('swung');
  expect(swing(9400)).toBe('swung');
  expect(swing(10100,actor(-4,'entity'))).toBe('swung');
  expect(swing(10800)).toBe('swung');
  expect(swing(11500)).toBe('slammed');
});

it('lets a frightened Galleria bot escape the counter and leave a sprint trail',()=>{
  const mall=scaleMap(starfallGalleriaMap,1.6), routes=new PracticeRoutes(mall);
  const bot=actor(0), hunter=actor(0,'entity');
  hunter.position={x:43.2,y:0,z:-30.72};
  bot.position={x:34.43,y:0,z:-29.43};
  routes.follow(hunter.position,1000);
  const state={panicUntil:2800,attackAt:0,hauntAt:0,scares:0};
  const clock=createMoveClock(), chase=new ChaseSounds();
  let pulses=0;
  for(let now=1000;now<2800;now+=50){
    const {input}=botIntent(mall,routes,bot,hunter,[bot],0,state,now);
    const {x,z}=bot.position;
    runMoveCommand(mall,bot,clock,{},input,bot,now);
    if(chase.run(bot,Math.hypot(bot.position.x-x,bot.position.z-z),input.sprint,now)) pulses++;
  }
  expect(pulses).toBeGreaterThan(0);
  expect(pointBlocked(mall,bot.position.x,bot.position.z)).toBe(false);
});
