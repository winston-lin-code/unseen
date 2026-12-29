import { describe, expect, it } from 'vitest';
import { sanitizeName, clamp, distance3D, canUseCooldown, createRoomCode } from '../shared/rules';

describe('shared gameplay rules',()=>{
  it('sanitizes display names',()=>{
    expect(sanitizeName('<bad>')).toBe('bad');
    expect(sanitizeName('A very very long name')).toBe('A very very long');
    expect(sanitizeName('')).toBe('Guest');
  });
  it('clamps numeric values',()=>{
    expect(clamp(-5,-2,2)).toBe(-2);
    expect(clamp(5,-2,2)).toBe(2);
  });
  it('measures 3D distance',()=>{
    expect(distance3D({x:0,y:0,z:0},{x:3,y:4,z:0})).toBe(5);
  });
  it('enforces ability cooldowns',()=>{
    const cooldowns=new Map<string,number>();
    expect(canUseCooldown(cooldowns,'p1','flare',8000,100)).toBe(true);
    expect(canUseCooldown(cooldowns,'p1','flare',8000,8099)).toBe(false);
    expect(canUseCooldown(cooldowns,'p1','flare',8000,8100)).toBe(true);
  });
  it('creates six-character room codes',()=>{
    expect(createRoomCode(()=>0.123456)).toMatch(/^[A-Z0-9]{6}$/);
  });
});
