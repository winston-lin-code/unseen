import * as THREE from 'three';
import type { GrayboxMap } from '../../shared/maps/types';
import { groundAt } from '../../shared/maps/mapRules';
import { hash01, type PlannedLight } from './mapMood';
import type { BuiltLight } from './mapBuilder';

// Each channel is the visibility of one suspended fitting. The fixture itself
// is still driven by the normal blackout, flicker, omen and scare systems.
const tubes = [
  [-6.65, 3.7, 0xc3fff2], [2.65, 3.7, 0xff8951], [13.8, 3.7, 0xb6ecff],
  [-1.8,-9.5, 0xa4e8ff], [16.8,-9.5, 0xff995b],
  [-12.6,11.3, 0xb7e4fa], [0.3,11.2, 0x99ffde], [-13.6,-14.4, 0xffb26a],
] as const;

export function sterlingLights(map: GrayboxMap): PlannedLight[] {
  const s = map.layoutScale ?? 1;
  return tubes.map(([u,v,color],i) => {
    const x=u*s, z=v*s, id='sterling-bank-'+i;
    const height=i<5 ? 3.36 : 3.94;
    return { id, position:{x, y:groundAt(map,x,z)+height,z}, color, intensity:0, distance:i<5?7:9,
      style:'ceiling', seed:hash01(i+'-bank'), faulty:i===1||i===5, coneHeight:height };
  });
}

const W=640,H=472;

/** Project a rectangle from the tube to the floor. A low filing cabinet can
 * cast a short shadow without blacking out the entire hall behind it. */
export function bakePools(map:GrayboxMap, lamps:PlannedLight[]) {
  const {minX,minZ,maxX,maxZ}=map.bounds;
  const dx=(maxX-minX)/W,dz=(maxZ-minZ)/H;
  const pages=[new Uint8Array(W*H*4), new Uint8Array(W*H*4)];
  lamps.forEach(({position:p,distance:r,coneHeight},index)=>{
    const layer=pages[index>>2], floor=p.y-coneHeight;
    const blockers=map.geometry.filter(b=>b.collisionId && b.position.y+b.size.y/2>floor+.45 &&
      Math.abs(b.position.x-p.x)<r+b.size.x/2 && Math.abs(b.position.z-p.z)<r+b.size.z/2)
      .map(({position:b,size:d})=>({
        x1:b.x-d.x/2-p.x,x2:b.x+d.x/2-p.x,z1:b.z-d.z/2-p.z,z2:b.z+d.z/2-p.z,
        start:Math.max(0,(p.y-b.y-d.y/2)/coneHeight),
      }));
    for(let j=Math.max(0,Math.floor((p.z-r-minZ)/dz));j<Math.min(H,(p.z+r-minZ)/dz);j++){
      for(let i=Math.max(0,Math.floor((p.x-r-minX)/dx));i<Math.min(W,(p.x+r-minX)/dx);i++){
        const x=minX+(i+.5)*dx-p.x,z=minZ+(j+.5)*dz-p.z;
        const d=(x*x+z*z)/(r*r);
        if(d>=1)continue;
        let energy=(1-d)**2/(1+3.8*d);
        const u=1/(x||1e-6),v=1/(z||1e-6);
        for(const b of blockers) {
          const a=Math.max(b.start,(x<0?b.x2:b.x1)*u,(z<0?b.z2:b.z1)*v);
          const end=Math.min(1,(x<0?b.x1:b.x2)*u,(z<0?b.z1:b.z2)*v);
          if(a<end){energy*=.055;break;}
        }
        layer[(j*W+i)*4+(index%4)]=Math.round(255*energy);
      }
    }
  });
  return pages;
}

const cached = new WeakMap<GrayboxMap,Uint8Array[]>();
export function lightInteriors(group:THREE.Group, map:GrayboxMap, lights:BuiltLight[]){
  const banks=lights.filter(l=>/^(sterling-bank-|passage-)/.test(l.planned.id));
  if(banks.length!==8)return;
  let pages=cached.get(map);
  if(!pages){
    pages=bakePools(map,banks.map(l=>l.planned));
    cached.set(map,pages);
  }
  const textures=pages.map(bytes=>{
    const texture=new THREE.DataTexture(bytes,W,H);
    texture.minFilter=texture.magFilter=THREE.LinearFilter;
    texture.needsUpdate=true;
    return texture;
  });
  const {minX,maxX,minZ,maxZ}=map.bounds;
  const uniforms={
    uHallBounds:{value:new THREE.Vector4(minX,minZ,1/(maxX-minX),1/(maxZ-minZ))},
    uHallA:{value:textures[0]},uHallB:{value:textures[1]},
    uTube:{value:banks.map(l=>new THREE.Color(l.planned.color))},
    uLampPos:{value:banks.map(({planned:{position:p}})=>new THREE.Vector3(p.x,p.y,p.z))},
    uPower:{value:new Float32Array(8).fill(1)},
  };
  banks.forEach((l,i)=>{ l.bakedPower={values:uniforms.uPower.value,index:i}; });
  let owned=false;
  group.traverse(obj=>{
    const mesh=obj as THREE.Mesh;
    if(!mesh.isMesh||!/^(box:|floor:|ceiling$|dressing:|architecture:|lockdown-)/.test(mesh.name))return;
    const mat=mesh.material;
    if(!(mat instanceof THREE.MeshStandardMaterial)||mat.userData.shared)return;
    if(!owned){
      mat.addEventListener('dispose',()=>textures.forEach(t=>t.dispose()));
      owned=true;
    }
    const tile=mesh.name==='floor:tile'||mesh.name==='floor:metal';
    mat.customProgramCacheKey=()=>tile?'sterling-tile-v1':'sterling-light-v1';
    mat.onBeforeCompile=function(shader,renderer){
      THREE.Material.prototype.onBeforeCompile.call(this,shader,renderer);
      Object.assign(shader.uniforms,uniforms);
      shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        #ifdef USE_FOG
          vec2 pWear = vMistPosition.xz + vec2(.74, .37)*vMistPosition.y;
          float wear = mistNoise(pWear*1.42)*.62 + mistNoise(pWear*6.31)*.38;
          diffuseColor.rgb *= .61 + .56*wear;
        #endif
      `).replace('#include <lights_pars_begin>',`
        uniform vec4 uHallBounds;
        uniform sampler2D uHallA, uHallB;
        uniform vec3 uTube[8];
        uniform vec3 uLampPos[8];
        uniform float uPower[8];
        #include <lights_pars_begin>
      `).replace('#include <lights_fragment_begin>',`
        #include <lights_fragment_begin>
        #ifdef USE_FOG
          vec3 surfaceNormal = transpose(mat3(viewMatrix)) * normal;
          vec2 uvHall = (vMistPosition.xz + surfaceNormal.xz*.135 - uHallBounds.xy)*uHallBounds.zw;
          vec4 bankA = texture2D(uHallA,uvHall), bankB = texture2D(uHallB,uvHall);
          vec3 pool = vec3(0.);
          for(int i=0;i<4;i++){
            pool += uTube[i]*bankA[i]*uPower[i] + uTube[i+4]*bankB[i]*uPower[i+4];
          }
          float above = smoothstep(2.9,5.25,vMistPosition.y);
          irradiance += pool * (1.0 - above*.96) * (1.43 + .83*surfaceNormal.y);
          ${tile?tileGlints:''}
        #endif
      `);
    };
  });
}

// Intersect the reflected eye ray with the lights' suspension plane. The
// shadow channel masks out reflections on the other side of a partition.
const tileGlints = /* glsl */ `
  vec3 eyeHall = cameraPosition - vMistPosition;
  if(eyeHall.y > .05 && bankA.x+bankA.y+bankA.z>.01){
    for(int j=0;j<3;j++){
      if(uLampPos[j].y <= vMistPosition.y) continue;
      vec2 reflection = vMistPosition.xz - eyeHall.xz * (uLampPos[j].y-vMistPosition.y) / eyeHall.y;
      reflection += (wear-.5)*vec2(.52,.26);
      vec2 d = abs(reflection-uLampPos[j].xz);
      vec2 glow = max(d-vec2(.36,.05),0.)*vec2(1.,1.85);
      float d2 = dot(glow,glow);
      float shine = .25/(1.+d2*2.) + .44/(1.+d2*34.);
      totalEmissiveRadiance += uTube[j]*uPower[j]*shine*smoothstep(.018,.45, bankA[j])
        * smoothstep(.28,.69,wear) * (.26+diffuseColor.g);
    }
  }
`;
