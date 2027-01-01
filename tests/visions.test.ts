import * as THREE from 'three';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { getMap } from '../shared/maps/registry';
import type { PlayerState } from '../shared/protocol';
import { TextureLibrary } from '../src/visual/textures';
import { Visions, visibleMirror } from '../src/visual/visions';
import { B } from '../src/visual/humanBody';

afterEach(() => vi.restoreAllMocks());

function setup() {
  vi.spyOn(TextureLibrary.prototype,'glow').mockImplementation(()=>new THREE.CanvasTexture(null as never));
  vi.spyOn(TextureLibrary.prototype,'nameTag').mockImplementation(()=>new THREE.CanvasTexture(null as never));
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  camera.position.set(0,1.65,0);
  const map = { ...getMap('research-facility'), geometry:[], collisions:[], mirrors:[
    {id:'glass',position:{x:0,y:1.65,z:-2},width:2,height:2,facing:'north' as const},
  ] };
  const visions = new Visions(scene,map);
  return { scene, camera, visions, map };
}

function skin(root: THREE.Object3D) {
  return root.getObjectByProperty('isSkinnedMesh',true) as THREE.SkinnedMesh;
}

describe('private stalk visions', () => {
  it('projects onto the visible side of the mirror and keeps moving after the viewer stops', () => {
    const { camera, map, visions } = setup();
    expect(visibleMirror(map,camera)?.id).toBe('glass');
    camera.rotation.y = Math.PI;
    expect(visibleMirror(map,camera)).toBeUndefined();
    camera.rotation.y = 0;
    visions.show('mirror',camera,0,undefined,false);
    visions.update(camera,1200,false);
    camera.position.x = .5;
    visions.update(camera,1250,false);
    const image = visions.root.children[0];
    expect(image.position.z).toBeCloseTo(-4);
    const first = image.position.x;
    expect(first).toBeGreaterThan(0);
    visions.update(camera,1350,false);
    expect(image.position.x).toBeGreaterThan(first);
    expect(image.position.x).toBeLessThan(.5);
    visions.dispose();
  });
  it('uses the real player appearance without moving the player, then twists at the neck', () => {
    const { visions,camera } = setup();
    const source = { id:'friend',position:{x:14,y:0,z:12},name:'Danny' } as PlayerState;
    visions.show('double',camera,0,source,false);
    visions.update(camera,500,false);
    const avatar = visions.root.children[0], initial = avatar.position.z;
    for (let t=550;t<=4500;t+=50) visions.update(camera,t,false);
    expect(avatar.position.z).toBeGreaterThan(initial);
    expect(Math.abs(skin(avatar).skeleton.bones[B.head].rotation.y)).toBeGreaterThan(2);
    expect(source.position).toEqual({x:14,y:0,z:12});
    visions.dispose();
  });
  it('keeps previews transient and releases owned resources when interrupted', () => {
    const { visions,scene,camera } = setup();
    visions.show('ceiling',camera,0,undefined,true);
    visions.update(camera,1550,true);
    const dust = visions.root.getObjectByProperty('isPoints',true) as THREE.Points;
    expect(dust.geometry.attributes.position.array.every(Number.isFinite)).toBe(true);
    const dispose = vi.spyOn(dust.geometry,'dispose');
    visions.show('reveal',camera,1600,undefined,true);
    expect(dispose).toHaveBeenCalledOnce();
    visions.update(camera,3700,true);
    const p = visions.root.children[0].position.clone();
    visions.update(camera,5000,true);
    expect(visions.root.children[0].position).toEqual(p);
    visions.update(camera,9200,false);
    expect(scene.children).toHaveLength(0);
    visions.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });
});
