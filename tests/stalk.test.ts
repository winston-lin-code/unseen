import { describe, expect, it } from 'vitest';
import { Stalk, watched } from '../server/stalk';
import { STALK_COOLDOWN_MS, STALK_RANGE } from '../shared/stalk';
import { getMap } from '../shared/maps/registry';
import type { PlayerState } from '../shared/protocol';

const open = { ...getMap('research-facility'), collisions:[], geometry:[] };
function actor(id: string, z: number, x=0): PlayerState {
  return {id, name:id, role:id==='hunter'?'entity':'human', health:100, position:{x,y:0,z}, alive:true,
    rotation:0, crouching:false, ready:true, stunHits:0, revealUntil:0, markedUntil:0, lastInputAt:0};
}

function setup() {
  const hunter = actor('hunter',0), a = actor('a',-8), b = actor('b',-9,1);
  const players = new Map([hunter,a,b].map(p=>[p.id,p]));
  const stalk = new Stalk();
  function track(start: number, end: number, target=a) {
    const cues = [];
    for (let t=start;t<=end;t+=100) {
      const cue=stalk.tick(players,target,t);
      if (cue) cues.push([t,cue.kind]);
    }
    return cues;
  }
  return {hunter,a,b,players,stalk,track};
}

describe('Stalk',()=>{
  it('uses full aim, range, living targets and walls, keeps lock across a crossing teammate',()=>{
    const { hunter,a,b }=setup();
    const room = {...open,collisions:[{id:'wall',purpose:'wall' as const,minX:-1,maxX:1,minZ:-4,maxZ:-3}]};
    expect(watched(room,hunter,0,[a])).toBeUndefined();
    expect(watched(open,hunter,0,[a,b])).toBe(a);
    expect(watched(open,hunter,0,[a,b],b.id)).toBe(b);
    expect(watched(open,hunter,1,[a])).toBeUndefined();
    expect(watched(open,hunter,0,[actor('far',-STALK_RANGE-1)])).toBeUndefined();
    hunter.position.y=8;
    expect(watched(open,hunter,0,[a])).toBeUndefined();
    expect(watched(open,hunter,-Math.PI/4,[a])).toBe(a);
    a.alive=false;
    expect(watched(open,hunter,-Math.PI/4,[a])).toBeUndefined();
  });

  it('fires cues once, offers a choice at 10 seconds, then enforces the cooldown',()=>{
    const {stalk,players,a,b,track}=setup();
    expect(track(0,9900)).toEqual([[3000,'trail'],[6000,expect.stringMatching(/^(map|environment|darkness)$/)]]);
    expect(stalk.spend(players,a,'hunt',9900)).toBeUndefined();
    track(10000,10000);
    expect(stalk.spend(players,b,'hunt',10000)).toBeUndefined();
    expect(stalk.spend(players,a,'hunt',10000)).toEqual({type:'dread',kind:'double',sourceId:b.id});
    expect(stalk.status()).toMatchObject({readyAt:10000+STALK_COOLDOWN_MS,seconds:0});
    expect(stalk.spend(players,a,'hunt',10000)).toBeUndefined();
    expect(track(10100,10000+STALK_COOLDOWN_MS-100)).toEqual([]);
    expect(stalk.status()).toBeUndefined();
    track(10000+STALK_COOLDOWN_MS,26000+STALK_COOLDOWN_MS);
    expect(stalk.status()?.seconds).toBe(15);
    expect(stalk.spend(players,a,'hunt',26000+STALK_COOLDOWN_MS)?.kind).toBe('reveal');
  });

  it('pauses on brief loss, blocks blind casts and discards charge on interruption, death or switching',()=>{
    const {stalk,players,a,b,track}=setup();
    track(0,10000);
    stalk.tick(players,undefined,10100);
    expect(stalk.spend(players,a,'hunt',10100)).toBeUndefined();
    track(11100,11100);
    expect(stalk.status()?.seconds).toBe(10);
    stalk.tick(players,undefined,12500);
    expect(stalk.status()?.targetId).toBeUndefined();
    track(12600,13100);
    stalk.tick(players,b,13200);
    expect(stalk.status()).toMatchObject({seconds:0,targetId:b.id});
    b.alive=false;
    stalk.tick(players,undefined,13300);
    expect(stalk.status()?.targetId).toBeUndefined();
    track(13400,14400);
    stalk.interrupt();
    track(14500,14500);
    expect(stalk.status()).toMatchObject({seconds:0,targetId:a.id});
  });

  it('avoids decoy teammates in Purge and matches the hallucination to the victim',()=>{
    for(const flashlightOn of [true,false]) {
      const {stalk,players,a,track}=setup();
      a.flashlightOn=flashlightOn;
      track(0,10000);
      expect(stalk.spend(players,a,'purge',10000)?.kind).toBe(flashlightOn?'ceiling':'darkness');
    }
  });
});
