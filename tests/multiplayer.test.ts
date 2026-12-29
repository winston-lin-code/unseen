import { describe, expect, it } from 'vitest';
import { calculateMovementDelta, ensureOneEntity, getRespawnCandidates, normalizeMovementIntent, sanitizeChat, sanitizeName, nextHost } from '../shared/gameRules';
import { buildWebSocketUrl } from '../shared/network';

describe('multiplayer source rules',()=>{
  it('rejects malformed and non-finite movement values',()=>{
    const intent=normalizeMovementIntent({forward:Infinity,strafe:Number.NaN,sprint:'yes',crouch:true,jump:true,yaw:Infinity});
    expect(intent.forward).toBe(0);
    expect(intent.strafe).toBe(0);
    expect(intent.sprint).toBe(false);
    expect(intent.crouch).toBe(true);
    expect(intent.jump).toBe(true);
    expect(intent.yaw).toBe(0);
  });

  it('uses per-player elapsed timing and caps delayed tabs',()=>{
    const intent=normalizeMovementIntent({forward:1,strafe:0,sprint:false,crouch:false,jump:false,yaw:0});
    const movement=calculateMovementDelta(intent,'human',1000,1050);
    expect(movement.dx).toBeCloseTo(0);
    expect(movement.dz).toBeCloseTo(-0.19);
    expect(calculateMovementDelta(intent,'human',1000,10000).dtSeconds).toBe(0.1);
  });

  it('preserves analog magnitude and caps diagonal movement to cardinal speed',()=>{
    const movement=(forward:number,strafe:number)=>calculateMovementDelta(
      normalizeMovementIntent({forward,strafe,sprint:false,crouch:false,jump:false,yaw:0}),
      'human',1000,1050,
    );
    const analog=movement(0.3,0.4);
    const diagonal=movement(1,1);

    expect(Math.hypot(analog.dx,analog.dz)).toBeCloseTo(0.095);
    expect(Math.hypot(diagonal.dx,diagonal.dz)).toBeCloseTo(0.19);
  });

  it('allows a first entity, then normalizes multiple entity roles',()=>{
    const players=[{role:'human' as const},{role:'human' as const}];
    ensureOneEntity(players);
    expect(players[0].role).toBe('entity');
    const multiple=[{role:'entity' as const},{role:'entity' as const},{role:'human' as const}];
    ensureOneEntity(multiple);
    expect(multiple.map(p=>p.role)).toEqual(['entity','human','human']);
  });

  it('chooses a remaining host and handles the empty room',()=>{
    const room=new Map([['host',{}],['player',{}]]);
    expect(nextHost(room,'host')).toBe('player');
    room.delete('player');
    expect(nextHost(room,'host')).toBe('');
  });

  it('respawns an incapacitated human while other humans remain active',()=>{
    const incapacitated={alive:false};
    const active={alive:true};

    expect(getRespawnCandidates([incapacitated,active],true)).toEqual([incapacitated]);
    expect(getRespawnCandidates([incapacitated,active],false)).toEqual([]);
  });

  it('sanitizes names and chat',()=>{
    expect(sanitizeName('<script>Joe')).toBe('scriptJoe');
    expect(sanitizeChat('<b>Hello</b>')).toBe('b Hello /b');
  });

  it('uses server port in Vite dev and same-origin in production',()=>{
    expect(buildWebSocketUrl({protocol:'http:',hostname:'192.168.1.20',port:'5173'})).toBe('ws://192.168.1.20:8080/ws');
    expect(buildWebSocketUrl({protocol:'https:',hostname:'game.example',port:'8443'})).toBe('wss://game.example:8443/ws');
  });
});
