import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { sterlingHouseMap } from '../shared/maps/sterling-house';
import { scaleMap } from '../shared/maps/scale';
import { groundAt } from '../shared/maps/mapRules';
import { ceilingAt, ceilingPlanes, raiseWalls } from '../shared/maps/space';
import { lightInteriors, sterlingLights } from '../src/visual/sterlingLight';
import { applyLightStutter, disposeMapVisuals, updateMapLights, type BuiltLight } from '../src/visual/mapBuilder';
import { Kit } from '../src/visual/placeDressing';
import { cubicles } from '../src/visual/sterling';

// Scene coordinates refer to the live floor plan, even in compact rule tests.
const map = scaleMap(raiseWalls(sterlingHouseMap, 3, true), 1.6);
const lamps = sterlingLights(map);

function scene() {
  const group = new THREE.Group();
  const tile = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial());
  tile.name = 'floor:tile';
  group.add(tile);
  const lights: BuiltLight[] = lamps.map(planned => ({
    planned, glow: new THREE.SpriteMaterial(), glowBase: 1, coneBase: 0, parts: [], emissiveBase: 1,
  }));
  lightInteriors(group, map, lights);
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} as Record<string, THREE.IUniform> };
  tile.material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  return { group, lights, shader };
}

describe('Sterling House', () => {
  it('suspends eight tubes over clear floor under a roof, including the raised wing', () => {
    const lids = ceilingPlanes(map);
    expect(lamps).toHaveLength(8);
    for (const {position:{x,y,z}, coneHeight} of lamps) {
      expect(y).toBeCloseTo(groundAt(map,x,z)+coneHeight);
      expect(y).toBeLessThan(ceilingAt(lids,x,z)!);
      expect(map.collisions.some(c=>x>=c.minX&&x<=c.maxX&&z>=c.minZ&&z<=c.maxZ)).toBe(false);
    }
  });

  it('shades the far side of the first fire break and releases both light maps', () => {
    const {group, shader} = scene();
    const {uHallA,uHallB} = shader.uniforms;
    const {width,height,data} = (uHallA.value as THREE.DataTexture).image;
    const {minX,minZ,maxX,maxZ} = map.bounds;
    const sample = (x:number,z:number) => data[4*(Math.floor((x-minX)*width/(maxX-minX))
      + width*Math.floor((z-minZ)*height/(maxZ-minZ)))];
    expect(sample(-10.64,5.92)).toBeGreaterThan(240);
    expect(sample(-7,4.6)).toBeLessThan(sample(-7,7.24)*.25);
    let disposed=0;
    for(const u of [uHallA,uHallB]) u.value.addEventListener('dispose',()=>disposed++);
    disposeMapVisuals(group);
    expect(disposed).toBe(2);
  });

  it('follows individual blackouts and global stutters, then recovers', () => {
    const {group,lights,shader} = scene();
    const power=shader.uniforms.uPower.value;
    lights[0].dim=1;
    updateMapLights(lights,1);
    expect(power[0]).toBeLessThan(.4);
    const previous=power[2];
    expect(previous).toBeGreaterThan(.8);
    applyLightStutter(lights,1,()=>.1);
    expect(power[2]).toBeCloseTo(previous*.1);
    lights[0].dim=0;
    updateMapLights(lights,1);
    expect(power[0]).toBeGreaterThan(.8);
    disposeMapVisuals(group);
  });

  it('keeps the cubicle trim in the static batches with finite geometry', () => {
    const k=new Kit();
    cubicles(k,map);
    const group=k.build('cubicles');
    expect(group.children).toHaveLength(2);
    for(const child of group.children as THREE.Mesh[]){
      expect(child.geometry.attributes.position.array.every(Number.isFinite)).toBe(true);
    }
    disposeMapVisuals(group);
  });
});
