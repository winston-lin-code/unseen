import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { PlayerState } from '../shared/protocol';
import { B } from '../src/visual/humanBody';
import { createAvatar, disguiseSource, HumanAvatar, UnseenAvatar } from '../src/visual/avatars';
import { TextureLibrary } from '../src/visual/textures';

function player(id: string, role: PlayerState['role']): PlayerState {
  return { id, role, name:'Name '+id, alive:true, position:{x:0,y:0,z:0}, rotation:0, health:100, ready:true,
    crouching:false, flashlightOn:false, stunHits:0, revealUntil:0, markedUntil:0, lastInputAt:0 };
}

function context() {
  const textures = new TextureLibrary();
  const fake = () => new THREE.CanvasTexture(null as never);
  vi.spyOn(textures,'nameTag').mockImplementation(fake);
  vi.spyOn(textures,'glow').mockImplementation(fake);
  return { textures, cameraPosition:new THREE.Vector3(), refraction:false };
}

describe('disguise rendering', () => {
  it('copies the name, build and jacket, leaving pose, references and mirror identity alone', () => {
    const actor = player('hunter','entity'), human = player('ally','human');
    actor.position.x = 5;
    actor.disguise = { sourceId:human.id, until:1000 };
    const ctx = context();
    const source = disguiseSource(actor,[actor,human],500);
    const copy = createAvatar(actor,ctx,source), original = createAvatar(human,ctx);
    expect(copy).toBeInstanceOf(HumanAvatar);
    expect(copy.name).toEqual(human.name);
    expect(ctx.textures.nameTag).toHaveBeenCalledWith(human.name,expect.any(String),false);
    copy.update(actor,500,1,1/60,true);
    original.update(human,500,1,1/60,true);
    const skin = (a:typeof copy) => a.group.getObjectByProperty('isSkinnedMesh',true) as THREE.SkinnedMesh;
    expect(skin(copy).geometry).toBe(skin(original).geometry);
    const color = (a:typeof copy) => (skin(a).material as THREE.MeshStandardMaterial).color;
    expect(color(copy)).toEqual(color(original));
    const head = (a:typeof copy) => skin(a).skeleton.bones[B.head];
    expect(head(copy).quaternion.angleTo(head(original).quaternion)).toBeCloseTo(.21);
    expect(copy.group.position.x).toBe(5);
    expect(human.position.x).toBe(0);
    expect(actor.role).toBe('entity');
    expect(actor.flashlightOn).toBe(false);
    expect(copy.matches(actor,source)).toBe(true);
    expect(copy.matches(actor,{...human,id:'other'})).toBe(false);
    expect(copy.matches(actor,disguiseSource(actor,[actor,human],1000))).toBe(false);
    const restored = createAvatar(actor,ctx);
    expect(restored).toBeInstanceOf(UnseenAvatar);
    expect(restored.matches(actor,source)).toBe(false);
    for (const a of [copy,original,restored]) a.dispose();
  });

  it('clears when the source leaves or dies and allows a solo Sandbox self preview', () => {
    const actor = player('hunter','entity'), human = player('ally','human');
    actor.disguise = { sourceId:human.id, until:1000 };
    expect(disguiseSource(actor,[actor],500)).toBeUndefined();
    human.alive = false;
    expect(disguiseSource(actor,[actor,human],500)).toBeUndefined();
    actor.disguise.sourceId = actor.id;
    expect(disguiseSource(actor,[actor],500)).toBe(actor);
    expect(disguiseSource(actor,[actor],1000)).toBeUndefined();
    actor.alive = false;
    expect(disguiseSource(actor,[actor],500)).toBeUndefined();
  });
});
