import { describe, expect, it } from 'vitest';
import { updateCrowding } from '../server/crowding';
import { CROWD_DRAIN_MULTIPLIER, CROWD_GRACE_MS, CROWD_RADIUS, stepFlashlight } from '../shared/features';
import { getMap } from '../shared/maps/registry';
import type { PlayerState } from '../shared/protocol';

const room = { ...getMap('research-facility'), collisions: [], geometry: [] };
function human(x: number, z: number): PlayerState {
  return { id:x+','+z, name:'player', role:'human', position:{x,y:0,z}, alive:true, rotation:0,
    health:100, ready:true, crouching:false, revealUntil:0, markedUntil:0, stunHits:0, lastInputAt:0 };
}

describe('Hunt group interference', () => {
  it('allows pairs, gives a group uninterrupted grace and clears everyone immediately on separation', () => {
    const trio = [human(0,0),human(0,1),human(1,1)];
    updateCrowding(room,'hunt',trio.slice(0,2),0);
    expect(trio[0].interferenceAt).toBeUndefined();
    updateCrowding(room,'hunt',trio,100);
    updateCrowding(room,'hunt',trio,100+CROWD_GRACE_MS);
    expect(trio.every(h=>h.interferenceAt===100+CROWD_GRACE_MS)).toBe(true);
    trio[2].position.x = CROWD_RADIUS + .1;
    updateCrowding(room,'hunt',trio,7000);
    expect(trio.every(h=>h.interferenceAt===undefined)).toBe(true);
    trio[2].position.x = 1;
    updateCrowding(room,'hunt',trio,8000);
    expect(trio[1].interferenceAt).toBe(8000+CROWD_GRACE_MS);
    trio[2].alive = false;
    updateCrowding(room,'hunt',trio,8200);
    expect(trio[1].interferenceAt).toBeUndefined();
  });
  it('ignores walls between groups, long chains, other roles and practice modes', () => {
    const trio = [human(-1,0),human(-1,1),human(1,0)];
    for(const mode of ['sandbox','purge'] as const) {
      updateCrowding(room,mode,trio,100);
      expect(trio[0].interferenceAt).toBeUndefined();
    }
    updateCrowding({...room,collisions:[{id:'wall',purpose:'wall',minX:-.2,maxX:.2,minZ:-3,maxZ:3}]},'hunt',trio,100);
    expect(trio[0].interferenceAt).toBeUndefined();
    trio[2].role='entity';
    updateCrowding(room,'hunt',trio,100);
    expect(trio[0].interferenceAt).toBeUndefined();
    const chain = [-3,0,3].map(x=>human(x,0));
    updateCrowding(room,'hunt',chain,100);
    expect(chain[1].interferenceAt).toBeUndefined();
  });
  it('only increases powered light drain and preserves recharge and blackout protection', () => {
    const charge = (on:boolean,interference:boolean,blackout=false,lit=false) => {
      const s = {wanted:on,battery:.5};
      stepFlashlight(s,1,blackout,true,false,lit?'lit':'none',interference);
      return s.battery;
    };
    expect(.5-charge(true,true)).toBeCloseTo((.5-charge(true,false))*CROWD_DRAIN_MULTIPLIER,6);
    expect(charge(true,true,false,true)).toBeLessThan(.5);
    expect(charge(true,false,false,true)).toBeGreaterThan(.5);
    expect(charge(false,true)).toBe(charge(false,false));
    expect(charge(true,true,true)).toBe(charge(false,false));
  });
});
