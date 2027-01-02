import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PropState } from '../../shared/protocol';
import type { TextureLibrary } from './textures';

type Kind = PropState['kind'];
const steel=0xb1babc, iron=0x41474a, brass=0xe0af61, rubber=0x27252a, ivory=0xeee4c9;
const halfPi=Math.PI/2;

/** Bake all the pieces of one finish into a single, reusable mesh. */
class Finish {
  private readonly pieces: THREE.BufferGeometry[]=[];
  constructor(private readonly options:THREE.MeshStandardMaterialParameters) {}

  add(g:THREE.BufferGeometry, color:number, x:number, y:number, z:number, rx=0, ry=0, rz=0) {
    g.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x,y,z);
    const p=g.getAttribute('position'), n=g.getAttribute('normal');
    const tint=new THREE.Color(color), rgb=new Float32Array(3*p.count);
    for(let i=0;i<p.count;i++){
      // Darken undersides and contact points without another shadow pass.
      const occlusion=(.85+.15*n.getY(i))*(.68+.32*Math.min(1,Math.max(0,p.getY(i))*6));
      rgb[3*i]=tint.r*occlusion;
      rgb[3*i+1]=tint.g*occlusion;
      rgb[3*i+2]=tint.b*occlusion;
    }
    if(!g.index)g.setIndex(Array.from({length:p.count},(_,i)=>i));
    g.setAttribute('color',new THREE.BufferAttribute(rgb,3));
    this.pieces.push(g);
  }

  box(w:number,h:number,d:number,c:number,x:number,y:number,z:number,bevel=0,rx=0,ry=0,rz=0){
    this.add(bevel ? new RoundedBoxGeometry(w,h,d,1,bevel) : new THREE.BoxGeometry(w,h,d),c,x,y,z,rx,ry,rz);
  }

  turn(profile:number[][], c:number, x:number, z:number, sides=10) {
    this.add(new THREE.LatheGeometry(profile.map(([r,y])=>new THREE.Vector2(r,y)),sides),c,x,0,z);
  }

  mesh(){
    const geometry=mergeGeometries(this.pieces,false)!;
    for(const g of this.pieces) g.dispose();
    const material=new THREE.MeshStandardMaterial({...this.options,vertexColors:true});
    geometry.userData.shared=material.userData.shared=true;
    const mesh=new THREE.Mesh(geometry,material);
    mesh.castShadow=mesh.receiveShadow=true;
    return mesh;
  }
}

function timber(textures:TextureLibrary){
  const wood=textures.surface('wood','manor');
  return new Finish({map:wood,bumpMap:wood,bumpScale:.12,roughness:.74});
}

function hardware(){
  return new Finish({roughness:.41,metalness:.35});
}

function chair(textures:TextureLibrary){
  const wood=timber(textures), leather=new Finish({roughness:.66});
  const stain=0xae7651, burgundy=0x9b3d35;
  wood.box(.81,.085,.78,stain,0,.492,0,.028);
  leather.box(.755,.11,.704,burgundy,0,.572,.027,.052);
  leather.box(.762,.012,.71,0xd19162,0,.571,.027,.006);
  for(const s of [-1,1]){
    wood.box(.065,.698,.075,stain,s*.34,.897,-.37,.017,-.095);
    wood.box(.047,.077,.68,stain,s*.337,.421,0,.009);
    wood.box(.68,.077,.047,stain,0,.421,s*.334,.009);
    wood.box(.03,.03,.663,stain,s*.337,.195,0,.011);
    for(const t of [-1,1]){
      wood.turn([[0,0],[.031,0],[.037,.016],[.032,.044],[.024,.063],[.036,.284],
        [.043,.304],[.035,.326],[.045,.353],[.042,.485],[0,.485]],stain,s*.337,t*.334);
      leather.add(new THREE.SphereGeometry(.022,8,5),brass,s*.34,1.233,t*.043-.401);
    }
  }
  // Bow the top rail toward the sitter at both shoulders.
  const rail=new THREE.CatmullRomCurve3([-.365,-.25,0,.25,.365].map(x=>new THREE.Vector3(x,1.27-x*x*.31,-.429+x*x*.26)));
  wood.add(new THREE.TubeGeometry(rail,14,.045,9,false),stain,0,0,0);
  wood.box(.64,.079,.057,stain,0,.735,-.351,.014,-.095);
  for(let i=-2;i<=2;i++) wood.box(i===0?.103:.047,.5,.035,stain,i*.115,.99,-.38,.013,-.118,0,i*-.032);
  return [wood,leather];
}

function crate(textures:TextureLibrary){
  const wood=timber(textures), fittings=hardware();
  const oak=0xd1a372;
  wood.box(.85,.86,.85,0x493328,0,.45,0);
  for(let i=0;i<5;i++){
    const c=[0xd8b37c,0xb8865b,0xc9986b,0xd4a567,0xba8659][i], y=.155+i*.147;
    wood.box(.984,.038,.192,c,0,.874,(i-2)*.196);
    for(const s of [-1,1]){
      wood.box(.89,.14,.04,c,0,y,s*.437);
      wood.box(.04,.14,.89,c,s*.437,y,0);
    }
  }
  for(const s of [-1,1]){
    for(const y of [.05,.85]){
      wood.box(.99,.098,.065,oak,0,y,s*.46);
      wood.box(.065,.098,.866,oak,s*.46,y,0);
    }
    wood.box(1.026,.094,.035,oak,0,.45,s*.473,0,0,0,s*.697);
    wood.box(.035,.094,1.026,oak,s*.473,.45,0,0,s*.697);
    for(const t of [-1,1]){
      wood.box(.09,.708,.09,oak,s*.448,.45,t*.448);
      for(const y of [.064,.836]){
        fittings.box(.149,.129,.014,iron,s*.424,y,t*.493);
        fittings.box(.014,.129,.149,iron,s*.493,y,t*.424);
        fittings.add(new THREE.CylinderGeometry(.017,.017,.01,8),steel,s*.448,y,t*.503,halfPi);
      }
    }
  }
  wood.box(.97,.024,.096,oak,0,.888,0,0,0,-.71);
  return [wood,fittings];
}

function flightCase(){
  const shell=new Finish({roughness:.67}), trim=hardware();
  const graphite=0x4a5865;
  shell.box(1.37,.456,.76,graphite,0,.26,0,.052);
  shell.box(1.37,.198,.76,0x5b6972,0,.584,0,.044);
  trim.box(1.394,.045,.778,steel,0,.485,0,.021);
  shell.box(1.395,.016,.78,rubber,0,.484,0,.007);
  for(const s of [-1,1]){
    for(const t of [-1,1]){
      // Corner bumpers, clasp plate, toggle and pin.
      shell.box(.161,.117,.143,rubber,s*.624,.059,t*.33,.027);
      shell.box(.156,.106,.143,rubber,s*.624,.645,t*.33,.023);
      trim.box(.145,.182,.035,iron,s*.4,.464,t*.391);
      trim.box(.087,.122,.03,steel,s*.4,.462,t*.413);
      trim.add(new THREE.CylinderGeometry(.016,.016,.119,8),brass,s*.4,.51,t*.432,0,0,halfPi);
      for(const x of [.245,.538]) shell.box(.056,.322,.044,0x64717a,s*x,.262,t*.386);
    }
    for(const x of [.245,.538])shell.box(.055,.035,.643,graphite,s*x,.681,0,.016);
    trim.box(.06,.103,.077,steel,s*.195,.723,0,.014);
    shell.box(.394,.158,.016,rubber,0,.267,s*.385);
    trim.box(.334,.107,.013,0xe1a845,0,.267,s*.401);
    for(let j=-2;j<=2;j++)trim.box(.025,.086,.014,iron,j*.056,.267,s*.41,0,0,0,-.38);
    trim.box(.033,.15,.286,iron,s*.686,.322,0,.016);
    trim.box(.044,.044,.206,steel,s*.701,.349,0,.019);
  }
  shell.box(.39,.053,.079,rubber,0,.772,0,.026);
  for(let i=-4;i<=4;i++)shell.box(.012,.056,.081,iron,i*.033,.771,0);
  return [shell,trim];
}

function barricade(textures:TextureLibrary){
  const frame=hardware();
  const stripe=new Finish({map:textures.hazard(),roughness:.57,emissive:0x2a2208,emissiveIntensity:.4});
  const amber=new Finish({emissive:0xff740e,emissiveIntensity:.58,roughness:.22});
  frame.box(2,.287,.096,iron,0,.54,0,.027);
  frame.box(1.85,.073,.069,steel,0,.207,0,.01);
  for(const s of [-1,1]){
    stripe.box(1.959,.237,.013,0xffffff,0,.54,s*.05);
    frame.box(.095,.674,.09,steel,s*.848,.355,0,.013);
    frame.box(.167,.06,.507,rubber,s*.848,.03,0,.016);
    frame.box(.183,.055,.131,iron,s*.848,.7,0,.011);
    amber.turn([[0,.724],[.075,.724],[.067,.794],[.058,.807],[0,.81]],0xffad38,s*.848,0,12);
    for(const t of [-1,1]){
      frame.box(.045,.27,.04,iron,s*.848,.142,t*.112,0,-t*.81);
      for(const y of [.468,.612])frame.add(new THREE.CylinderGeometry(.019,.019,.013,6),steel,s*.848,y,t*.06,halfPi);
    }
  }
  return [frame,stripe,amber];
}

function bottle(){
  const glass=new Finish({roughness:.12,metalness:.08,transparent:true,opacity:.86,emissive:0x102f24,emissiveIntensity:.48});
  const paper=new Finish({roughness:.78});
  glass.turn([[0,.028],[.061,.018],[.092,0],[.108,.001],[.117,.014],[.12,.046],[.12,.365],
    [.118,.389],[.106,.429],[.067,.473],[.049,.497],[.044,.529],[.042,.615],[.049,.619],
    [.049,.638],[.04,.642],[0,.642]],0x418368,0,0,22);
  paper.turn([[.042,.558],[.045,.558],[.045,.601],[.042,.601]],0xb69246,0,0,20);
  paper.turn([[.049,.635],[.052,.635],[.053,.652],[.046,.662],[0,.662]],0x9f3427,0,0,20);
  paper.turn([[.121,.124],[.121,.315]],ivory,0,0,22);
  for(const y of [.137,.292])paper.turn([[.122,y],[.122,y+.009]],0x932e22,0,0,22);
  for(const s of [-1,1]){
    paper.add(new THREE.CylinderGeometry(.06,.06,.017,18),0x9d3423,0,.216,s*.116,halfPi);
    paper.box(.052,.052,.007,ivory,0,.216,s*.128,0,0,0,.785);
  }
  return [glass,paper];
}

/** Positions are relative to the server's floor contact. Instances share GPU resources. */
export class PropVisuals {
  private readonly templates=new Map<Kind,THREE.Group>();
  constructor(private readonly textures:TextureLibrary) {}

  create(kind:Kind):THREE.Object3D{
    let model=this.templates.get(kind);
    if(!model){
      const parts=kind==='chair'?chair(this.textures):kind==='case'?flightCase():
        kind==='crate'?crate(this.textures):kind==='barrier'?barricade(this.textures):bottle();
      model=new THREE.Group();
      model.userData.propKind=kind;
      for(const finish of parts){
        const mesh=finish.mesh();
        model.add(mesh);
      }
      this.templates.set(kind,model);
    }
    return model.clone();
  }
}
