import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { doorsFor, type Door } from '../../shared/doors';
import type { MapId } from '../../shared/protocol';

const COLORS: Record<MapId, number> = {
  'starfall-galleria':0x53736c,'grand-aspen':0x8b5040,'ashgrove-manor':0x77523b,
  'merriweather-pier':0x8d443e,'orpheum-theatre':0x833e3b,'sterling-house':0x726250,
  'halcyon-ferry':0x59757c,'hollow-lane':0x607052,'research-facility':0x577078,
};

// The paint texture is already dark. Keep the shapes readable without lighting up
// the room or bypassing depth, fog, flashlight shading and the final colour grade.
function doorMaterial(texture:THREE.Texture, steel:boolean) {
  const material=new THREE.MeshStandardMaterial({map:texture,vertexColors:true,roughness:0.78,metalness:steel?0.28:0});
  material.customProgramCacheKey=()=>'door-paint';
  material.onBeforeCompile=function(shader,renderer){
    THREE.Material.prototype.onBeforeCompile.call(this,shader,renderer);
    shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      totalEmissiveRadiance += 0.105 * vColor.rgb + 0.08 * diffuseColor.rgb;
    `);
  };
  return material;
}

// Raised panels, kick plates, brass pulls and hinges. Merge each leaf into one draw call.
function leafGeometry(width:number, height:number, color:number, steel:boolean) {
  const pieces:THREE.BufferGeometry[]=[];
  const box=(x:number,y:number,z:number,w:number,h:number,d:number,tint:number)=>{
    const geo=new THREE.BoxGeometry(w,h,d).translate(x,y,z);
    const c=new THREE.Color(tint), colors=[];
    for(let i=0;i<geo.attributes.position.count;i++)colors.push(c.r,c.g,c.b);
    geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    pieces.push(geo);
  };
  const mid=width/2, pull=width-0.18;
  box(mid,height/2,0,width-0.025,height-0.04,0.105,color);
  for(const s of [-1,1]){
    for(const y of [height*0.28,height*0.73]){
      box(mid,y,s*0.056,width-0.25,height*0.39,0.016,0x302924);
      box(mid,y,s*0.068,width-0.32,height*0.39-0.07,0.022,color);
    }
    box(mid,0.14,s*0.06,width-0.08,0.19,0.026,steel?0x889092:0x574130);
    // Paired inlaid rails lead the eye to the handles on either approach.
    box(mid,height*0.505,s*0.065,width-0.12,0.055,0.02,steel?0xe2cd97:0xc39759);
    box(pull,1.26,s*0.092,0.18,0.64,0.04,0x241d19);
    for (const y of [1.04,1.48]) box(pull,y,s*0.13,0.05,0.055,0.1,0xd6ad68);
    box(pull,1.26,s*0.18,0.075,0.50,0.075,0xffdf92);
    for(const y of [0.4,height-0.4]) box(0.035,y,s*0.07,0.09,0.23,0.06,0x473a30);
  }
  return mergeGeometries(pieces);
}

class DoubleDoor {
  readonly root=new THREE.Group();
  private state='';
  private angle=0;
  private from=0;
  private target=0;
  private started=0;
  constructor(readonly door:Door, id:MapId, material:THREE.Material, steel:boolean) {
    const {box,along}=door;
    const width=box.size[along]/2, height=box.size.y-0.13;
    const geometry=leafGeometry(width,height,COLORS[id],steel);
    this.root.name=box.id;
    this.root.position.copy(box.position);
    this.root.position.y-=box.size.y/2;
    if(along==='z')this.root.rotation.y=Math.PI/2;
    for(const side of [-1,1]){
      const leaf=new THREE.Mesh(geometry,material);
      leaf.position.x=side*width;
      leaf.scale.x=-side;
      leaf.castShadow=leaf.receiveShadow=true;
      this.root.add(leaf);
    }
  }

  sync(state:string,now:number,snap:boolean) {
    if(this.state===state && !snap)return;
    const instant=snap || !this.state;
    this.state=state;
    this.started=instant?now-1000:now;
    this.from=this.angle;
    this.target=state==='c'?0:(state==='-'?-1:1)*Math.PI*0.52;
    this.update(now);
  }

  update(now:number) {
    const age=now-this.started;
    const broken=this.state==='x';
    this.root.visible=!!this.state && (!broken || age<500);
    if(!this.root.visible)return;
    const t=Math.min(1,Math.max(0,age/(broken?230:320)));
    this.angle=this.from+(this.target-this.from)*(1-(1-t)**3);
    for(const leaf of this.root.children){
      leaf.rotation.order='YXZ';
      leaf.rotation.y=-leaf.scale.x*this.angle*(broken?0.24:1);
      leaf.rotation.x=broken?Math.min(1,age/340)**2*1.5:0;
      leaf.position.z=broken?0.9*t:0;
      leaf.scale.y=broken?Math.max(0.001,Math.min(1,(500-age)/180)):1;
    }
  }
}

export class DoorVisuals {
  private readonly entries:DoubleDoor[];
  constructor(id:MapId, group:THREE.Group, texture:THREE.Texture, steel:boolean){
    const material=doorMaterial(texture,steel);
    this.entries=doorsFor(id).map(d=>new DoubleDoor(d,id,material,steel));
    group.add(...this.entries.map(d=>d.root));
  }
  sync(state:string|undefined,now:number,snap:boolean){
    for(const entry of this.entries)entry.sync(state?.[entry.door.index]??'',now,snap);
  }
  update(now:number){for(const entry of this.entries)entry.update(now);}
}
