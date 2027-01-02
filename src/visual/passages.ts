import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { passages } from '../../shared/maps/passages';
import type { GrayboxMap, MapBox } from '../../shared/maps/types';
import { groundAt } from '../../shared/maps/mapRules';
import type { Kit } from './placeDressing';
import { hash01, type PlannedLight } from './mapMood';

const black=0x181c1f, brass=0xc59a59, cream=0xe9dab4, half=Math.PI/2;
type Opening=ReturnType<typeof passages>[number];

export function passageLights(map:GrayboxMap,headers:MapBox[]):PlannedLight[]{
  if(map.id==='sterling-house'||map.id==='hollow-lane')return [];
  return passages(map,headers).map(({frame,x,y,z,plan,index,alongX})=>({
    id:'passage-'+frame,position:{x,y:y-.075,z},color:index===3||index===6?0xff7043:plan.light,
    intensity:0,turn:alongX?0:half,distance:index===0?8:6,style:'ceiling',faulty:index===3,
    seed:hash01(frame),coneHeight:y-groundAt(map,x,z)-.075,cord:0,
  }));
}

// Lettering is baked once into a painted panel. Both faces use the same map.
function plaque(group:THREE.Group,opening:Opening,planes:THREE.BufferGeometry[],ornate:boolean){
  const canvas=document.createElement('canvas');canvas.width=768;canvas.height=128;
  const c=canvas.getContext('2d')!;
  const {plan}=opening;
  c.fillStyle='#'+plan.enamel.toString(16).padStart(6,'0');c.fillRect(0,0,768,128);
  c.strokeStyle=ornate?'#dfb16b':'#d3d6bc';c.lineWidth=3;c.strokeRect(7,7,754,114);
  c.fillStyle=ornate?'#ffe2a1':'#efecd6';
  c.font=ornate?'bold 72px Georgia, serif':'bold 74px Arial, sans-serif';
  c.textAlign='center';c.textBaseline='middle';c.fillText(plan.title,384,68,657);
  let seed=993;
  for(let i=0;i<1700;i++){
    seed=(1664525*seed+1013904223)>>>0;
    c.fillStyle=i%2?'#00000050':'#f0d5ae38';
    c.fillRect(seed%768,(seed>>>16)%128,1+(seed>>>29),1);
  }
  const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;tex.anisotropy=4;
  const mat=new THREE.MeshStandardMaterial({map:tex,emissiveMap:tex,emissive:0x827969,roughness:.71});
  const sign=new THREE.Mesh(mergeGeometries(planes,false)!,mat);
  sign.name='lockdown-passage';group.add(sign);
}

function proscenium(k:Kit,w:number,h:number,stage:boolean){
  for(const s of [-1,1]){
    const x=s*(w/2+.167);
    // Pleated velvet gathered toward the jamb; the haunted ride gets a scalloped valance.
    if(stage){
      for(let i=0;i<5;i++){
        const curve=new THREE.CatmullRomCurve3([0,.29,.52,.84,1].map(t=>
          new THREE.Vector3(x+s*i*.054*(.3+Math.abs(t-.44)*2),.09+t*(h+.47),.129+.04*(i%2))));
        k.add(new THREE.TubeGeometry(curve,9,.049,7,false),i%2?0x551421:0x912034,0,0,0);
      }
      k.box(.273,.073,.16,brass,x+s*.04,h*.44,.163);
    }else{
      for(let i=0;i<5;i++)k.box(.173,.29,.13,i%2?cream:0x9e2230,x,h+.21+i*.022,.071,0,0,s*.5);
      for(let i=0;i<7;i++)k.box(.135,.38,.12,i%2?0x992339:cream,x,.25+i*.38,.071);
    }
  }
  const n=Math.round(w/.155);
  for(let i=0;i<n;i++){
    const x=w*((i+.5)/n-.5);
    k.ball(.039,0xffb558,x,h+.093,.159,i%7===4?.06:1.16);
    if(!stage)k.ball(.08,i%2?cream:0xa72a38,x,h+.603,.065,0,1,.93,.45);
  }
}

function mouldings(k:Kit,w:number,h:number,manor:boolean){
  for(const side of [-1,1]){
    const x=side*(w/2+.155);
    k.tube(.097,.125,h,0x654331,x,h/2,.084,12);
    for(const y of [.12,.29,h-.21,h-.09])k.tube(.14,.14,.067,brass,x,y,.084,12);
    for(let j=-1;j<=1;j++)k.box(.019,h-.55,.021,brass,x+.055*j,h/2,.186);
    if(manor){
      k.tube(.008,.122,.524,brass,x,h+.31,.086,8);
      for(let i=0;i<3;i++)k.box(.09,.39,.052,brass,x-side*(.08+i*.108),h+.43,.115,0,0,side*(.2+i*.19));
    }else{
      for(let i=0;i<3;i++)k.box(.092,.75-.12*i,.16,brass,x+side*.089*i,h+.28,.062);
    }
  }
  for(let i=0;i<3;i++)k.box(w+.36+i*.123,.048,.18,brass,0,h+.55+i*.062,.065);
}

function service(k:Kit,w:number,h:number,ship:boolean,paint:number){
  for(const side of [-1,1]){
    const x=side*(w/2+.146);
    k.box(.205,h,.097,paint,x,h/2,.059);
    for(let i=0;i<8;i++)k.tube(.019,.023,.032,0xb6b4a7,x,.21+i*(h-.42)/7,.114,6,half);
    if(ship){
      k.tube(.051,.051,h+.46,0x853522,x+side*.177,h/2+.23,.135);
      for(const y of [.17,1.7,h+.34])k.tube(.068,.068,.062,0xc3c6b8,x+side*.177,y,.135);
      const wheel=new THREE.TorusGeometry(.176,.024,6,18);
      k.add(wheel,0xb14228,x+side*.21,1.19,.245);
      for(let i=0;i<3;i++)k.box(.32,.023,.023,0xbc4725,x+side*.21,1.19,.244,0,0,i*Math.PI/3);
      k.tube(.047,.047,.172,black,x+side*.21,1.19,.183,9,half);
    }else{
      for(let j=0;j<7;j++)k.box(.18,.053,.012,0xe2a33d,x,.26+.12*j,.125,0,0,side*.39);
    }
  }
  for(let i=0;i<4;i++)k.box(w+.32,.071,.11,0x535b5e,0,h+.61+i*.082,.045);
}

export function dressPassages(k:Kit,map:GrayboxMap,group:THREE.Group,headers?:MapBox[]){
  const openings=passages(map,headers),id=map.id;
  const ornate=id==='ashgrove-manor'||id==='grand-aspen'||id==='orpheum-theatre';
  const plates:THREE.BufferGeometry[]=[];
  for(const opening of openings){
    const {x,y,z,alongX,width:w,depth,plan,index}=opening;
    const base=groundAt(map,x,z),h=y-base;
    for(const side of [-1,1]){
      const a=(alongX?0:half)+(side===1?0:Math.PI);
      k.frame.makeRotationY(a).setPosition(x+Math.sin(a)*depth/2,base,z+Math.cos(a)*depth/2);
      k.box(w+.29,.118,.145,plan.metal,0,h+.072,.056);
      for(const s of [-1,1]){
        const u=s*(w/2+.09);
        k.box(.134,h,.08,plan.enamel,u,h/2,.051);
        k.box(.027,h-.23,.035,plan.metal,u-s*.043,h/2,.105);
        for(let j=0;j<=index%4;j++)k.box(.11,.032,.014,plan.metal,u,1.41+j*.057,.103,0,0,s*.12,.21);
      }
      if(index===0){
        const length=Math.min(2.07,w-.41);
        k.box(length+.077,length/6+.045,.136,black,0,h+.337,.081);
        const p=new THREE.PlaneGeometry(length,length/6);
        p.translate(0,h+.337,.154).applyMatrix4(k.frame);
        plates.push(p);
      }
      if(id==='merriweather-pier'||id==='orpheum-theatre')proscenium(k,w,h,id==='orpheum-theatre');
      else if(ornate)mouldings(k,w,h,id==='ashgrove-manor');
      else if(id==='hollow-lane'){
        for(const s of [-1,1]){
          const u=s*(w/2+.136);
          k.box(.154,h,.046,0x90633d,u,h/2,.112);
          for(let j=0;j<4;j++)k.box(.17,.059,.015,0xc2aa70,u,.26+j*.081,.14,0,0,s*.31);
          k.box(.17,.28,.145,black,u,2.21,.141);
          k.box(.137,.208,.112,plan.light,u,2.21,.212,.0,0,0,.98);
          for(const t of [-1,1])k.box(.167,.022,.153,black,u,2.21+t*.064,.204);
        }
      }else service(k,w,h,id==='halcyon-ferry',plan.metal);
    }
  }
  if(plates.length)plaque(group,openings[0],plates,ornate);
  k.frame.identity();
}
