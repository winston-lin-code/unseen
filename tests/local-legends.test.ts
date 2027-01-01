import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { MAPS } from '../shared/maps/registry';
import { LocalLegends } from '../src/visual/localLegends';
import { movableProp } from '../src/visual/placeDressing';
import type { PlayerState } from '../shared/protocol';
import { NightFilm } from '../src/visual/nightFilm';

describe('local encounters',()=>{
  it('can preview every location and reset a running event without retaining extra scene objects',()=>{
    for (const map of Object.values(MAPS)) {
      const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(), set=new THREE.Group();
      scene.add(set);
      const encounters=new LocalLegends(scene,map,set);
      const spawn=map.spawns[0];
      camera.position.copy(spawn.position); camera.position.y+=1.7;
      camera.rotation.set(0,spawn.facing,0);
      for (const kind of ['map','environment'] as const) {
        const at=encounters.trigger(kind,camera,200,true);
        expect(Object.values(at).every(Number.isFinite),map.id).toBe(true);
        encounters.update(camera,2800,false,[]);
        const root=scene.getObjectByName('local-legends')!;
        expect(root.children.length,map.id).toBeGreaterThan(0);
        root.updateMatrixWorld(true);
        root.traverse(o=>expect(o.matrixWorld.elements.every(Number.isFinite)).toBe(true));
      }
      encounters.update(camera,6800,true,[]);
      expect(scene.children).toEqual([set]);
      encounters.dispose();
    }
  });

  it('uses an actual mannequin, advances only out of view and restores it at reset',()=>{
    const scene=new THREE.Scene(), set=new THREE.Group(), camera=new THREE.PerspectiveCamera();
    const doll=movableProp('mannequin');
    set.add(doll); scene.add(set);
    const map={...MAPS['starfall-galleria'],geometry:[],collisions:[],rises:[]};
    const encounter=new LocalLegends(scene,map,set);
    camera.position.set(0,1.7,6);
    expect(encounter.nearby(camera,'map')).toBe(true);
    encounter.trigger('map',camera,0,false);
    encounter.update(camera,1000,false,[]);
    expect(doll.position.z).toBe(0);
    camera.rotation.y=Math.PI;
    encounter.update(camera,2400,false,[]);
    expect(doll.position.z).toBeGreaterThan(0);
    encounter.clear();
    expect(doll.position.z).toBe(0);
  });

  it('shows only visible nearby survivors in the isolated theatre projection',()=>{
    const camera=new THREE.PerspectiveCamera(72,1.78,.05,100);
    camera.position.set(0,1.7,0);
    const actor=(x:number,z:number,role:PlayerState['role']='human')=>({
      position:{x,y:0,z},role,alive:true,crouching:false,rotation:0
    }) as PlayerState;
    let shown=0;
    const fake={
      getRenderTarget:()=>null,setRenderTarget:()=>{},
      render(stage:THREE.Scene){shown=stage.getObjectsByProperty('name','negative').filter(o=>o.visible).length;}
    } as unknown as THREE.WebGLRenderer;
    const map={...MAPS['orpheum-theatre'],geometry:[],rises:[],
      collisions:[{id:'wall',minX:1,maxX:4,minZ:-3,maxZ:-2,purpose:'wall'}]};
    const film=new NightFilm(new THREE.Group(),map,fake);
    film.expose(camera,0,[actor(0,0),actor(0,-3),actor(0,2),actor(-1,-3,'entity'),
      actor(3,-4),actor(0,-12),actor(-5,-1)],false);
    expect(shown).toBe(2); // viewer and the sole companion in front, in sight
    film.expose(camera,1,[],false);
    expect(shown).toBe(1);
    film.dispose();
  });

  it('restores visibility and the render target even after a failed projection',()=>{
    const scene=new THREE.Scene(), set=new THREE.Group(), unseen=new THREE.Group();
    scene.add(set,unseen);
    const previous=new THREE.WebGLRenderTarget(1,1);
    let current=previous;
    const fake={
      getRenderTarget:()=>current,
      setRenderTarget:(next:THREE.WebGLRenderTarget)=>{ current=next; },
      render(stage:THREE.Scene){
        expect(stage).not.toBe(scene);
        expect(stage.getObjectById(unseen.id)).toBeUndefined();
        expect(unseen.visible).toBe(true);
        throw new Error('projection failed');
      }
    } as unknown as THREE.WebGLRenderer;
    const film=new NightFilm(set,MAPS['orpheum-theatre'],fake);
    expect(()=>film.expose(new THREE.PerspectiveCamera(),0,[],false)).toThrow('projection failed');
    expect(current).toBe(previous);
    expect(scene.children).toEqual([set,unseen]);
    expect(unseen.visible).toBe(true);
    film.dispose(); previous.dispose();
  });
});
