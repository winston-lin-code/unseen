/** The fire breaks in Sterling House. Everything is anchored to the existing
 * solids, including the signs. Local positive Z faces the viewer. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { GrayboxMap, MapBox } from '../../shared/maps/types';
import { groundAt } from '../../shared/maps/mapRules';
import { hash01 } from './mapMood';
import type { Kit } from './placeDressing';

const iron=0x353e42, zinc=0x889594, dark=0x1c2226, copper=0x994934;
const half=Math.PI/2;
const panelW=448, panelH=576;

function paint(ctx:CanvasRenderingContext2D,index:number,rear:boolean) {
  ctx.save();
  ctx.translate((index%4)*panelW, Math.floor(index/4)*panelH);
  ctx.beginPath();ctx.rect(0,0,panelW,panelH);ctx.clip();
  let seed=714+index;
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  const grad=ctx.createLinearGradient(0,0,0,panelH);
  const accent=rear?'#db693b':'#ebb54d';
  grad.addColorStop(0,'#263237');grad.addColorStop(.28,rear?'#815345':'#516766');
  grad.addColorStop(.75,rear?'#553830':'#354748');grad.addColorStop(1,'#1b2426');
  ctx.fillStyle=grad;ctx.fillRect(0,0,panelW,panelH);
  ctx.fillStyle=accent; ctx.fillRect(0,64,panelW,14);
  ctx.fillStyle='#e2dfc9';ctx.textAlign='left';
  ctx.font='bold 29px sans-serif';ctx.fillText(rear?'B  /  SERVICE':'A  /  MAIN',46,139);
  ctx.font='bold 193px sans-serif';ctx.fillText(String(index+1).padStart(2,'0'),36,311);
  ctx.fillStyle=accent;ctx.fillRect(45,330,221,5);
  ctx.font='bold 15px sans-serif';ctx.fillText('FIRE BARRIER    //    KEEP CLEAR',46,361,219);
  ctx.fillStyle='#111a1b';ctx.fillRect(0,484,panelW,39);
  ctx.fillStyle=accent;
  for(let j=-1;j<11;j++){
    ctx.beginPath();ctx.moveTo(j*50,484);ctx.lineTo(j*50+25,484);
    ctx.lineTo(j*50+1,523);ctx.lineTo(j*50-24,523);ctx.fill();
  }
  // Oil streaks at the seams, gouges and chipped enamel around the kick strip.
  for(let i=0;i<470;i++){
    ctx.fillStyle='rgba(15,10,7,'+rand()*.19+')';
    ctx.fillRect(rand()*panelW,rand()*70,1+rand()*6,rand()**3*320);
  }
  for(let i=0;i<6200;i++){
    ctx.fillStyle=rand()<.5?'#100c0a75':'#d5c7a355';
    ctx.fillRect(rand()*panelW, panelH*(1-rand()**1.7),rand()**8*11+1,rand()*2+.3);
  }
  // Three deep cuts continue through the paint on just one barrier.
  if(index===2) for(let n=0;n<3;n++){
    const x=107+n*37;
    ctx.fillStyle='#130e0b';ctx.strokeStyle='#bd9370';ctx.lineWidth=1.5;
    ctx.beginPath();ctx.moveTo(x,395-n*21);ctx.quadraticCurveTo(x+52,279,x+188,153-n*17);
    ctx.lineTo(x+85,285-n*17);ctx.closePath();ctx.fill();ctx.stroke();
  }
  ctx.restore();
}

function partition(k:Kit,b:MapBox,base:number,plates:THREE.BufferGeometry[],index:number) {
  const {x,z}=b.position, w=b.size.z, d=b.size.x/2, h=b.size.y-base;
  for(const s of [-1,1]){
    k.frame.makeRotationY(s*half).setPosition(x+s*d,base,z);
    k.box(w,3.09,.047,dark,0,1.545,.019);
    k.box(w,.13,.13,iron,0,3.08,.055);
    k.box(w-.09,.22,.062,zinc,0,.15,.042);
    for(const t of [-1,1]){
      k.box(.103,3.08,.11,iron,t*(w/2-.056),1.54,.047);
      k.box(.017,2.98,.025,zinc,t*(w/2-.093),1.54,.103);
      for(const y of [.18,1.12,2.17,2.91])
        k.tube(.021,.021,.018,zinc,t*(w/2-.045),y,.108,6,half);
    }
    const plate=new THREE.PlaneGeometry(w-.215,2.77);
    const uv=plate.getAttribute('uv') as THREE.BufferAttribute;
    for(let i=0;i<uv.count;i++)uv.setXY(i, (index%4+.003+uv.getX(i)*.994)/4,
      1-(Math.floor(index/4)+.003+(1-uv.getY(i))*.994)/2);
    plate.translate(0,1.643,.046).applyMatrix4(k.frame);
    plates.push(plate);
    // Louvered intake, emergency strip and its protective rails.
    const px=(w-.215)*.3;
    k.box(.437,.84,.035,dark,px,1.975,.067);
    for(let i=0;i<11;i++)k.box(.408,.044,.067,iron,px,1.63+.069*i,.096,.33);
    k.box(.62,.185,.11,dark,0,2.882,.093);
    k.box(.5,.079,.053,0xff4122,0,2.883,.16,0,0,0,.94);
    for(const t of [-1,0,1])k.box(.015,.132,.061,iron,t*.17,2.883,.181);
    for(const y of [1.007,.916])k.box(w-.32,.039,.039,zinc,0,y,.075);
    k.box(w-.06,h-3.19,.038,iron,0,(h+3.19)/2,.013);
    for(let i=0;i<6;i++)k.box(.032,h-3.19,.044,dark,(i-2.5)*(w-.15)/6,(h+3.19)/2,.043);
  }
}

function utilities(k:Kit,map:GrayboxMap) {
  for(const floor of map.floors.filter(f=>f.id==='main-hall'||f.id==='rear-hall')){
    const {x,z,width:w,depth:d}=floor;
    const base=groundAt(map,x,z);
    k.frame.makeTranslation(x,base,z);
    // Wall-mounted services leave the middle and the upper grip route open.
    for(const side of [-1,1]){
      const offset=side*(d/2-.52);
      k.box(w,.32,.54,0x606967,0,3.61,offset);
      k.box(w,.05,.57,iron,0,3.464,offset);
      const runs=Math.ceil(w/2.52);
      for(let i=0;i<runs;i++){
        const u=(i+.5)*w/runs-w/2;
        k.box(.05,.37,.591,zinc,u,3.61,offset);
        k.box(.063,.064,.998,iron,u,3.37,side*(d/2-.64));
        k.box(.045,.624,.046,iron,u,3.65,side*(d/2-1.09));
        k.box(.046,.043,.99,iron,u,3.96,side*(d/2-.617));
      }
      for(const i of [0,1]){
        const back=side*(d/2-.896);
        k.tube(.064,.064,w,i===0?copper:iron,0,3.51+i*.189,back,10,0,half);
        for(let j=1;j<w;j+=4.3)k.tube(.085,.085,.11,zinc,j-w/2,3.51+i*.189,back,10,0,half);
      }
      for(let u=-w/2+1;u<w/2-5;u+=8.2){
        const low=3.03-.31*hash01('sag'+u+side);
        const curve=new THREE.CatmullRomCurve3([[u,3.45],[u+1,low],[u+3,low+.16],[u+4.4,3.45]]
          .map(([a,b])=>new THREE.Vector3(a,b,side*(d/2-.48))));
        k.add(new THREE.TubeGeometry(curve,14,.019,5,false),dark,0,0,0);
      }
    }
  }
}

export function dressSterling(k:Kit, map:GrayboxMap, group:THREE.Group){
  const canvas=document.createElement('canvas');
  canvas.width=panelW*4;canvas.height=panelH*2;
  const ctx=canvas.getContext('2d')!, plates:THREE.BufferGeometry[]=[];
  const barriers=map.geometry.filter(b=>b.id.startsWith('fire-'));
  barriers.forEach((b,i)=>{
    paint(ctx,i,b.id.startsWith('fire-rear'));
    partition(k,b,groundAt(map,b.position.x,b.position.z),plates,i);
  });
  const atlas=new THREE.CanvasTexture(canvas);
  atlas.colorSpace=THREE.SRGBColorSpace;atlas.anisotropy=4;
  const mesh=new THREE.Mesh(mergeGeometries(plates,false)!,new THREE.MeshStandardMaterial({
    map:atlas,roughness:.63,metalness:.14,emissiveMap:atlas,emissive:0x393d3c,
  }));
  mesh.name='lockdown-enamel';
  group.add(mesh);
  utilities(k,map);
  cubicles(k,map);
  aftermath(k,map);
  dragTrail(group,map);
  k.frame.identity();
}

/** Clip rails and warning notices to the actual partition height. The lower
 * partitions stay open at eye level so a crouching player can still peek. */
export function cubicles(k:Kit,map:GrayboxMap){
  for(const b of map.geometry){
    const {x,z}=b.position,h=b.size.y;
    if(b.id.startsWith('office-column')){
      k.frame.makeTranslation(x,0,z);
      for(const y of [.16,1.41,1.625,3.38])k.box(.94,y<1?.31:.075,.94,y<1?dark:0xac7840,0,y,0);
      for(const s of [-1,1]){
        k.box(.027,3.45,.082,zinc,s*.464,1.74,.379);
        k.box(.048,.36,.29,iron,s*.472,1.15,.31);
        k.box(.012,.09,.16,0xbe3020,s*.503,1.2,.31,0,0,0,.39);
      }
    }
    if(!b.id.startsWith('pod-'))continue;
    const rib=b.size.z>b.size.x, width=Math.max(b.size.x,b.size.z);
    k.frame.makeRotationY(rib?half:0).setPosition(x,0,z);
    k.box(width,.063,.17,zinc,0,h-.027,0);
    k.box(width,.119,.158,dark,0,.065,0);
    k.box(width,.022,.151,iron,0,h-.127,0);
    for(const s of [-1,1]){
      k.box(.056,h,.16,iron,s*(width/2-.024),h/2,0);
      if(!rib)continue;
      const seed=hash01(b.id+s);
      const u=s*(width/2-.374);
      k.box(.475,.1,.167,dark,u,h-.207,0);
      k.box(.213,.049,.171,0xc9c4aa,u,h-.207,0);
      k.box(.056,.046,.171,seed<.45?0x8c312b:0x4c8976,u+.168,h-.207,0);
      if(seed<.37)continue;
      const y=h-.53-seed*.15;
      for(const side of [-1,1]){
        const a=side*(seed-.6)*.4;
        k.box(.262,.354,.009,seed>.69?0xc0cac8:0xdbc693,u,y,side*.077,0,0,a);
        k.box(.21,.031,.009,iron,u-.1*a,y+.107,side*.084,0,0,a);
        for(let j=0;j<5;j++){
          const off=.056-.034*j;
          k.box(j===4?.092:.177,.008,.009,0x72746e,u-off*a,y+off,side*.083,0,0,a);
        }
        k.ball(.019,0xb53527,u-.157*a,y+.157,side*.09);
      }
    }
  }
  k.frame.identity();
}

/** A dropped file and drag marks leading out of sight round the next corner. */
function aftermath(k:Kit,map:GrayboxMap){
  const s=map.layoutScale??1;
  for(const [x,z,id] of [[-6.35,4.17,0],[3.1,3.65,1],[-3.1,-9.31,2],[-11.25,11.18,3],[1.6,11.47,4]]){
    const y=groundAt(map,x*s,z*s)+.036;
    k.frame.makeTranslation(x*s,y,z*s);
    for(let i=0;i<7;i++){
      const a=hash01(i+'-slip-'+id),b=hash01(i+'-file-'+id),t=a*5;
      const px=(a-.5)*1.95,pz=(b-.5)*1.42,py=.0009*i;
      k.box(.238,.003,.316,i===0?0xa37339:b<.2?0xb8b5a1:0xc1c6bf,px,py,pz,0,t);
      for(const dz of [-.1,-.055,-.035,.01,.031])
        k.box(.166,.002,dz===-.1?.026:.006,0x686e6b,px+Math.sin(t)*dz,py+.002,pz+Math.cos(t)*dz,0,t);
    }
  }
  k.frame.identity();
}

/** The stain hooks to the right of barrier 03. Keep it in the open gap,
 * with gaps in the paint so the grout and torch highlights show through. */
function dragTrail(group:THREE.Group,map:GrayboxMap){
  const c=document.createElement('canvas');
  c.width=1024;c.height=384;
  const ctx=c.getContext('2d')!;
  let seed=342;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(let i=0;i<235;i++){
    const start=random()**2*250+43,end=Math.min(984,start+120+random()*720);
    const dy=(random()-.5)*122;
    ctx.strokeStyle='rgba(89,13,8,'+(.06+random()*.41)+')';
    ctx.lineWidth=.51+random()**4*6;
    ctx.beginPath();
    for(let u=start;u<end;u+=14){
      const v=135+101*Math.sin(u*.0036)+dy*(1-.00044*u)+random()*6;
      ctx.lineTo(u,v);
    }
    ctx.stroke();
  }
  for(let i=0;i<550;i++){
    const x=random()*943+30,y=135+101*Math.sin(x*.0036)+(random()-.5)*220;
    ctx.beginPath();
    ctx.fillStyle='rgba(87,9,6,'+(.15+random()*.73)+')';
    ctx.ellipse(x,y,1+random()**6*14,random()*4+.5,.3,0,Math.PI*2);ctx.fill();
  }
  const tex=new THREE.CanvasTexture(c);
  tex.colorSpace=THREE.SRGBColorSpace;tex.anisotropy=4;
  const stain=new THREE.Mesh(new THREE.PlaneGeometry(5.6,2.1).rotateX(-half),
    new THREE.MeshStandardMaterial({map:tex,transparent:true,depthWrite:false,roughness:.32}));
  stain.name='lockdown-drag';
  const s=map.layoutScale??1;
  stain.position.set(4.67*s,.03,4.13*s);
  group.add(stain);
}
