import { describe, expect, it } from 'vitest';
import { ScareDirector, previews, stalkHint } from '../src/dread';
import { lightOrder } from '../src/visual/dreadScene';
import type { PlayerState, RoomSnapshot } from '../shared/protocol';

const hallway={map:false,lights:false,environment:false,locker:false,mirror:false,overhead:false};
const room={phase:'playing',mode:'hunt',players:[]} as unknown as RoomSnapshot;
const me={role:'human',alive:true,position:{x:0,y:0,z:0}} as PlayerState;
describe('local scare pacing',()=>{
  it('never replaces a capture, another player’s photo, or a second shot within a minute',()=>{
    const d=new ScareDirector(()=>0);
    expect(d.hauntPhoto(1,true,true)).toBe(false);
    expect(d.hauntPhoto(2,false,false)).toBe(false);
    expect(d.hauntPhoto(3,false,true)).toBe(true);
    expect(d.hauntPhoto(30000,false,true)).toBe(false);
    d.reset();
    expect(d.hauntPhoto(30000,false,true)).toBe(true);
  });
  it('waits for motion to stop, never loops the same effect and respects a directed scare',()=>{
    const d=new ScareDirector(()=>0), current={...me,position:{...me.position}};
    for(let t=100;t<=17400;t+=100){
      current.position.x+=.2;
      expect(d.tick(room,current,t,0,()=>hallway)).toBeUndefined();
    }
    expect(d.tick(room,current,17500,0,()=>hallway)).toBeUndefined();
    expect(d.tick(room,current,17700,0,()=>hallway)).toBe('trail');
    d.reserve(39000,'map');
    const near=()=>({...hallway,map:true});
    expect(d.tick(room,current,42000,.8,near)).toBeUndefined();
    expect(d.tick(room,current,62000,.8,near)).toBeUndefined();
    expect(d.tick(room,current,63000,.8,()=>({...hallway,mirror:true}))).toBe('mirror');
  });
  it('leaves practice, the Unseen and downed players in control',()=>{
    const d=new ScareDirector(()=>0);
    const near=()=>({...hallway,environment:true});
    d.tick(room,me,1,0,near);
    expect(d.tick({...room,mode:'sandbox'},me,30000,1,near)).toBeUndefined();
    expect(d.tick(room,{...me,role:'entity'},31000,1,near)).toBeUndefined();
    expect(d.tick(room,{...me,alive:false},32000,1,near)).toBeUndefined();
    expect(d.tick(room,me,33000,1,near)).toBe('environment');
    expect(new Set(previews).size).toBe(11);
  });
  it('orders the visible corridor far to near and ignores lights behind the player',()=>{
    const origin={x:0,y:0,z:0};
    expect(lightOrder([-2,-12,8,-6].map(z=>({...origin,z})),origin,{...origin,z:-1}).map(x=>x.index)).toEqual([1,3,0]);
  });
  it('displays the correct action at each Stalk threshold',()=>{
    const hint=(seconds:number)=>stalkHint({seconds,readyAt:0},'Jules',5000);
    expect(hint(9.75)).toContain('T in 1s');
    expect(hint(10)).toContain('T Hallucinate');
    expect(hint(15)).toContain('T Reveal');
    expect(stalkHint({seconds:0,readyAt:6000},undefined,5000)).toContain('recovers in 1s');
  });
});
