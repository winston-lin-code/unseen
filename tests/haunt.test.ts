import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { hauntTarget, PREY_RANGE } from '../shared/fear';
import type { PlayerState } from '../shared/protocol';
import { HauntVisual } from '../src/visual/haunt';
import { getControlEntries } from '../src/ui/markup';

const human = (x:number, z:number) => ({ role:'human', alive:true, position:{x,y:0,z} } as PlayerState);
const origin = {x:0,y:0,z:0};

describe('haunting', () => {
  it('picks the closest bearing, breaks ties by distance and excludes invalid targets', () => {
    const target = human(0,-6);
    const excluded = [human(0,1), human(0,-PREY_RANGE-1), human(4,-1),
      {...human(0,-2),alive:false}, {...human(0,-1),role:'entity' as const}];
    expect(hauntTarget(origin,0,excluded)).toBeUndefined();
    expect(hauntTarget(origin,0,[...excluded,human(0,-8),human(0.2,-2),target])).toBe(target);
    expect(hauntTarget(origin,Math.PI,[target])).toBeUndefined();
  });
  it('documents both keys only on the Unseen', () => {
    for(const mode of ['hunt','purge','sandbox'] as const) {
      for(const key of ['4','5']) {
        expect(getControlEntries('entity',{mode}).some(c=>c.keys.includes(key))).toBe(true);
        expect(getControlEntries('human',{mode}).some(c=>c.keys.includes(key))).toBe(false);
      }
    }
  });
  it('advances once only after being seen and going off-screen, then removes itself', () => {
    const camera = new PerspectiveCamera(74,1.6,0.05,100), scene = new Scene();
    camera.position.y = 1.6;
    const ghost = new HauntVisual();
    ghost.show('apparition',{x:0,y:0,z:-6},camera,scene,0);
    const look = (angle:number, t:number) => {
      camera.rotation.y = angle;
      camera.updateMatrixWorld();
      ghost.update(camera,t,false);
      return ghost.root.position.z;
    };
    expect(look(Math.PI,600)).toBe(-6);
    expect(look(0,1200)).toBe(-6);
    const nearer = look(Math.PI,1500);
    expect(nearer).toBeGreaterThan(-6);
    expect(look(0,1800)).toBe(nearer);
    expect(look(Math.PI,2200)).toBe(nearer);
    look(0,6500);
    expect(scene.children).toHaveLength(0);
  });
  it('keeps the lunge camera-local, short and cancellable', () => {
    const camera = new PerspectiveCamera(), scene = new Scene(), ghost = new HauntVisual();
    ghost.show('jumpscare',origin,camera,scene,0);
    ghost.update(camera,350,false);
    expect(ghost.root.parent).toBe(camera);
    expect(ghost.root.visible).toBe(true);
    ghost.update(camera,820,false);
    expect(ghost.root.parent).toBeNull();
    ghost.show('jumpscare',origin,camera,scene,1000);
    ghost.update(camera,1150,true);
    expect(ghost.root.parent).toBeNull();
  });
});
