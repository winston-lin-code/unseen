import * as THREE from 'three';
import { models, scenery, type Landmark } from '../../shared/maps/landmarks';
import type { GrayboxMap } from '../../shared/maps/types';
import type { MapId } from '../../shared/protocol';
import type { Kit } from './placeDressing';
import { FACING, type SignMount } from './mounts';
import { hash01 } from './mapMood';

const bronze=0xbd8943, dark=0x17151e, brass=0xffca71, cream=0xf6ddac;
const pink=0xff467b, mint=0x61efee;
const labels:Partial<Record<Landmark,[string,number,number,number]>>={
  relay:['SECTOR   09',1.46,1.45,0xffaa42],
  midway:['NIGHT BITE',0.49,2.32,0xff6d72],
  prize:['WIN A PRIZE',1.85,1.78,0x58ffb6],
  video:['After Hours Video',2.34,3.26,pink],
  lunar:['THE LAST ORBIT',0.42,2.72,brass],
  popcorn:['POPCORN',1.81,1.6,0xffc643],
};

// Dress the actual solids. The front of each model is +Z. All enamel, bulbs
// and trim go into the existing two batches and the shop lettering atlas.
export function dressLandmarks(k:Kit,map:GrayboxMap,signs:SignMount[],group:THREE.Group) {
  for(const [id,kind,,,facing] of scenery[map.id as MapId]??[]) {
    const body=map.geometry.find(b=>b.id===id);
    if(!body)continue;
    const [w,h,d]=models[kind], {x,y,z}=body.position, angle=FACING[facing];
    const side=facing==='east'||facing==='west';
    const sx=(side?body.size.z:body.size.x)/w, sz=(side?body.size.x:body.size.z)/d;
    const base=y-h/2, front=d/2, seed=hash01(id);
    k.frame.makeRotationY(angle).scale(new THREE.Vector3(sx,1,sz)).setPosition(x,base,z);
    const label=labels[kind];
    if(label) {
      const [text,height,width,color]=label;
      signs.push({anchors:[id],sign:{id:'face-'+id,text,facing,width:width*sx,style:'neon',color,
        position:{x:x+Math.sin(angle)*front*sz,y:base+height,z:z+Math.cos(angle)*front*sz}}});
    }
    const rim=kind==='relay'||kind==='locker'||kind==='case'?0x333d42:bronze;
    for(const s of [-1,1]){
      k.box(w+.065,.1,d+.065,rim,0,s<0?.075:h-.05,0);
      for(const t of [-1,1]) k.box(.085,h,.085,rim,s*w/2,h/2,t*front);
    }
    // Both approaches should have landmarks. Brace the backs of stage flats
    // and cabinets, and finish the exposed edges on both sides.
    for(const s of [-1,1]){
      k.box(.08,h-.12,.05,rim,s*w*.28,h/2,-front-.02);
      k.box(.055,.07,d*.97,rim,s*w/2,h*.37,0);
    }
    const edge=(x:number,y:number,width:number,height:number,color:number,glow=0,out=.025)=>
      k.box(width,height,.025,color,x,y,front+out,0,0,0,glow);
    const disc=(x:number,y:number,r:number,c:number,g=0,out=.07)=>
      k.tube(r,r,.038,c,x,y,front+out,28,Math.PI/2,0,g);
    const bulbs=(y:number,color:number,n=13)=>{
      for(let i=0;i<n;i++) k.tube(.036,.036,.05,color,(i/(n-1)-.5)*(w-.25),y,front+.095,7,Math.PI/2,0,i===Math.floor(seed*n)?.08:.96);
    };
    // Scuffs and litter are flat. No small ankle-height blockers in a chase.
    if(kind!=='locker' && kind!=='case'){
      for(let i=0;i<10;i++){
        const u=hash01(i+'-floor-'+id), v=hash01((i+4)+'-scrap-'+id);
        const size=kind==='relay'?.22:.105;
        k.box(size,.004,size*1.52,i%3===0?0x8e4532:0xbba57d,(u-.5)*(w+1.2),.05+i*.0004,front+.34+v*1.94,0,u*7,0,.18);
      }
    }
    if(kind==='clock'||kind==='lunar'||kind==='shrine'||kind==='video'){
      const tint=kind==='video'?mint:bronze;
      const carpet=kind==='video'?0x22253e:0x65202b;
      k.box(w+.39,.014,d+3.4,carpet,0,.034,.38,0,0,0,.22);
      for(const s of [-1,1]){
        k.box(.033,.004,d+3.04,tint,s*(w/2+.02),.043,.38,0,0,0,.46);
        k.box(w+.058,.004,.033,tint,0,.043,.38+s*(front+1.52),0,0,0,.46);
      }
      for(let i=-3;i<=3;i++) k.box(.118,.006,.118,tint,i*.26,.044,front+1.61,0,Math.PI/4,0,.41);
    }
    switch(kind){
      case 'video':
      case 'tapes': {
        const shop=kind==='video';
        const rainbow=[0xe85d71,0xf9a953,0xffdb75,0x51b7bb,0x9380c0,0x384476];
        for(const s of [-1,1]){
          for(let j=0;j<5;j++) k.box(w,.052,.018,rainbow[j],0,.17+j*.052,s*(front+.018),0,0,0,.52);
          for(let j=0;j<3;j++) k.box(.022,h-.28,.027,j===1?pink:mint,s*(w/2-.13),h/2,front+.04+j*.012,0,0,0,.68);
        }
        for(let row=0;row<3;row++){
          const y=.55+row*(shop?.465:.36);
          k.box(w-.18,.058,.21,0x18192b,0,y,front+.065);
          const count=shop?32:20;
          for(let i=0;i<count;i++) {
            const x=(i-(count-1)/2)*.106, r=hash01(i+'-spine-'+row+id);
            if(r<.09 || (shop && Math.abs(x)<.54)) continue;
            const tint=rainbow[Math.floor(r*6)], high=.235+.055*r;
            k.box(.09,high,.115,tint,x,y+.028+high/2,front+.06,0,0,0,.23);
            edge(x,y+.11,.065,.04,cream,.35,.126);
          }
        }
        if(shop){
          // Cassette-shaped neon crown, supported by the shop fascia.
          k.box(1.68,.69,.17,dark,0,h+.29,front-.096);
          for(const t of [-1,1]){
            disc(t*.45,h+.31,.181,pink,.86,.012);
            disc(t*.45,h+.31,.108,dark,.24,.038);
            k.box(1.65,.044,.04,mint,0,h+.276+t*.321,front+.01,0,0,0,.77);
          }
          edge(0,h+.31,.47,.16,mint,.48);
          // The separate reactive TV has its own screen, sound and shattered state.
          k.box(1,.06,.5,0x343044,0,1.02,front+.18);
          for(const s of [-1,1]) edge(s*.52,1.29,.036,1.36,mint,.66);
          edge(0,.79,.88,.12,dark);
          edge(0,.79,.66,.017,pink,.78,.05);
          for(const s of [-1,1]) {
            k.box(.04,1.24,.96,dark,s*w/2,1.42,0);
            for(let j=0;j<5;j++)k.box(.05,.078,.92,rainbow[j],s*(w/2+.024),1.28+j*.11,0,.38,0,0,.48);
          }
        }
        break;
      }
      case 'relay': {
        // Field lab, sealed up in the middle of the evacuation.
        for(const s of [-1,1]){
          for(const y of [.54,.74]) k.box(w+.08,.105,d+.08,0xd68a29,0,y,0,0,0,0,.25);
          for(const t of [-1,1]){
            const x=t*1.75;
            k.box(1.43,1.11,.085,0x172234,x,1.7,s*front);
            for(let i=0;i<7;i++) k.box(1.25,.079,.025,0x84bda6,x,1.34+i*.12,s*(front+.05),0,0,0,i===4?.07:.39);
            k.box(.12,1.02,.08,dark,x+.16,1.7,s*(front+.065));
            k.box(.11,2.66,.11,0x343637,t*2.6,1.4,s*front);
          }
          for(let i=0;i<8;i++)k.box(.07,.053,1.42,dark,s*w/2,1.36+i*.086,0);
          k.box(.23,.13,.23,0x222833,s*2.53,2.86,0);
          k.tube(.085,.11,.2,0xff5222,s*2.53,3,0,9,0,0,1.2);
          k.box(.028,.07,1.78,0xff8238,s*(w/2+.05),2.39,0,0,0,0,.91);
        }
        // Cable snakes out of the distribution box, with a coil by the curb.
        k.box(.55,.57,.17,0x333336,1.35,.32,front+.045);
        const cable=new THREE.CatmullRomCurve3([[1.35,.27,.13],[1.44,.084,.47],[.5,.065,1.01],[-.2,.065,1.25],[-.93,.065,1.05],[-1.7,.065,1.61],[-.99,.066,1.9],[-.83,.066,1.09],[-1.74,.065,.61],[-2.2,.074,.02]].map(([x,y,z])=>new THREE.Vector3(x,y,front+z)));
        k.add(new THREE.TubeGeometry(cable,44,.027,5,false),0x101315);
        for(const t of [-1,1]){
          k.box(.08,.005,d+2.72,0xf7a727,t*(w/2+.55),.04,0,0,0,0,.42);
          for(let j=0;j<12;j++) k.box(.21,.004,.086,0xf7a727,t*(w/2+.37),.041,(j-5.5)*.43,0,-t*.5,0,.38);
        }
        k.box(1.36,.33,1.56,0x4b5250,.4,2.95,0);
        for(let j=0;j<5;j++) k.box(.1,.12,1.34,dark,j*.23-.08,3.135,0);
        k.tube(.034,.07,1.75,0x4b4541,-1.53,3.67,0);
        for(let j=0;j<4;j++) k.box(1.46-.23*j,.026,.042,0xb3aa8f,-1.53,3.94+j*.16,0,0,.28);
        k.ball(.05,0xff302b,-1.53,4.58,0,1.1);
        break;
      }
      case 'locker': {
        const lab=map.id==='hollow-lane';
        for(let i=-1;i<=1;i++){
          const x=i*.71, c=lab?0xff862d:i===0?pink:mint;
          edge(x,1,.67,1.72,0x18282e);
          edge(x,1,.61,1.66,lab?0x5f6351:0x36526a,.12,.048);
          for(let j=0;j<5;j++) edge(x,1.44+j*.055,.4,.026,dark,0,.069);
          edge(x,1.24,.29,.09,c,.55,.065);
          k.box(.055,.24,.09,dark,x+.22,.96,front+.09);
          edge(x-.17,.95,.09,.042,i===1?0xff4526:0x95f6c6,1,.07);
        }
        if(lab){
          k.box(1.4,.17,.51,dark,0,h+.08,0);
          for(const s of [-1,1]) k.box(.55,.095,.52,s===1?0xff4826:brass,s*.33,h+.11,0,0,0,0,.85);
        }
        break;
      }
      case 'case': {
        const tint=map.id==='merriweather-pier'?pink:map.id==='hollow-lane'?0xff9922:brass;
        for(const s of [-1,1]){
          k.box(.115,h+.04,d+.045,0x27232b,s*.54,h/2,0);
          k.box(.138,.165,.06,bronze,s*.54,.71,front+.04);
          k.box(.62,.14,.075,dark,0,.56,s*front);
          k.box(.42,.042,.09,0x908774,0,.56,s*(front+.035));
          for(let i=0;i<5;i++) k.box(.052,.135,.034,tint,(i-2)*.122,.25,s*(front+.015),0,0,.44,.42);
        }
        k.box(w+.05,.045,d+.06,dark,0,.77,0);
        break;
      }
      case 'midway':
      case 'prize':
      case 'popcorn': {
        const monster=kind==='midway', sweets=kind==='popcorn';
        const stripe=monster?0xc72047:sweets?0xf44824:0x1c9c9a;
        const n=monster?15:11;
        for(let i=0;i<n;i++){
          const x=w*((i+.5)/n-.5), tint=i%2===0?stripe:cream;
          k.box(w/n+.001,.065,d+.28,tint,x,h+.058,.11,.106,0,0,.41);
          k.box(w/n,.14,.07,tint,x,h-.072,front+.225,0,0,0,.48);
          k.box(w/n-.004,.54,.044,tint,x,.33,-front-.036,0,0,0,.29);
          if(!monster)edge(x,.34,w/n-.007,.56,tint,.32);
        }
        bulbs(.088,brass,n);
        k.box(w,.063,.32,bronze,0,.67,front+.073);
        if(monster){
          // Parallax eyes track the viewer in booth space, even from a side aisle.
          // Both pupils and their highlights share one mesh per booth.
          const gaze=new THREE.Group();
          gaze.applyMatrix4(k.frame);
          group.add(gaze);
          const irises=new THREE.BufferGeometry();
          const pos:number[]=[], colors:number[]=[];
          for(const side of [-1,1])for(const glint of [false,true]){
            const x=side*.72+(glint?.054:0), y=2.09+(glint?.052:0);
            const radius=glint?.052:side<0?.25:.218, z=front+(glint?.157:.135);
            for(let i=0;i<24;i++){
              pos.push(x,y,z);
              for(const j of [i,i+1]) pos.push(x+radius*Math.cos(j*Math.PI/12), y+radius*Math.sin(j*Math.PI/12),z);
              for(let j=0;j<3;j++) colors.push(...(glint?[1,.92,.77]:[.004,.002,.005]));
            }
          }
          irises.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
          irises.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
          const pupils=new THREE.Mesh(irises,new THREE.MeshBasicMaterial({vertexColors:true}));
          pupils.name='midway-eyes';
          const eye=new THREE.Vector3();
          pupils.onBeforeRender=(_renderer,_scene,camera)=>{
            gaze.worldToLocal(camera.getWorldPosition(eye));
            eye.y-=2.09; eye.z-=front;
            eye.normalize();
            pupils.position.set(.128*eye.x,.097*eye.y,0);
            pupils.updateMatrixWorld();
          };
          gaze.add(pupils);
          // Three crests rise above the striped awning.
          for(const s of [-1,0,1]){
            k.tube(.025,.37,s===0?.73:.49,stripe,s*.92,h+(s===0?.426:.302),0,8,0,-s*.24,.55);
            k.ball(.072,brass,s*.98,h+(s===0?.79:.55),0,1.12);
          }
          // A missing tooth and a cherry-red nose.
          edge(0,1.43,3.48,1.32,0x130e20,.26);
          for(let i=-6;i<=6;i++){
            const y=1.12+.009*i*i;
            k.tube(.015,.117,.28,cream,i*.249,y-.11,front+.109,5,0,Math.PI,.46);
            if(i!==2)k.tube(.024,.112,.22,cream,i*.249,y-.26,front+.1,5,0,0,.39);
          }
          for(const s of [-1,1]){
            const x=s*.72, r=s<0?.41:.36;
            disc(x,2.09,r+.09,dark,.4);
            disc(x,2.09,r,brass,.8,.094);

            k.box(1.04,.102,.072,dark,x,2.5,front+.13,0,0,s*.22);
            for(let i=0;i<7;i++)disc(s*1.81,.77+i*.27,.045,i%2?pink:brass,.99);
          }
          k.ball(.205,0xff273e,0,1.8,front+.074,.82,1,.88,.88);
        }else{
          edge(0,1.105,w-.22,.84,dark,0);
          for(let i=-3;i<=3;i++){
            const x=i*.31, tint=[pink,mint,brass,0xcb7bff][Math.abs(i)];
            if(sweets) {
              k.tube(.129,.091,.31,cream,x,.86,front+.06,8,0,0,.49);
              for(let j=-1;j<=1;j++)edge(x+j*.064,.86,.03,.291,stripe,.58,.18);
              for(let j=0;j<6;j++)k.tube(.04,.048,.098,brass,x+.069*Math.cos(j),1.04+.052*(j%2),front+.059+.074*Math.sin(j),5,0,j,.64);
            }else{
              k.ball(.133,tint,x,.96,front+.095,.4,1,1.24,1);
              k.ball(.124,tint,x,1.18,front+.09,.51);
              for(const s of [-1,1]){
                k.ball(.048,tint,x+s*.084,1.267,front+.094,.52);
                k.ball(.019,dark,x+s*.052,1.19,front+.198);
              }
            }
          }
        }
        break;
      }
      case 'lunar': {
        // Velvet proscenium, painted night sky and a brass eclipse.
        for(const s of [-1,1]) {
          for(let i=0;i<5;i++) {
            const xx=s*(w/2-.05-i*.105);
            k.tube(.106,.058,h-.16,i%2?0x842338:0xb33852,xx,h/2,front+.037,8,0,s*.059,.22);
          }
          k.box(.18,h-.25,.07,bronze,s*w*.228,h/2,-front-.055,0,0,s*.5);
        }
        disc(0,1.91,1.03,bronze,.54);
        disc(0,1.91,.95,brass,.94,.096);
        disc(.219,2.012,.809,0x181d35,.62,.12);
        for(let i=0;i<32;i++){
          const angle=i*Math.PI/16, r=i%2===0?1.155:1.113;
          k.box(.029,i%2===0?.203:.086,.036,brass,Math.sin(angle)*r,1.91+Math.cos(angle)*r,front+.045,0,0,-angle,.78);
        }
        for(const [x,y,r] of [[.18,1.82,.21],[.62,2.24,.11],[-.18,2.46,.074],[-1.09,2.93,.092],[1.13,1.1,.125]]){
          for(const a of [0,Math.PI/2])k.box(.034,r*2,.029,cream,x,y,front+.17,0,0,a,1.1);
          disc(x,y,r*.3,brass,1.15,.188);
        }
        bulbs(3.19,brass);
        break;
      }
      case 'clock':
      case 'shrine': {
        const clock=kind==='clock';
        const c=clock?brass:0xa9ebce;
        for(const s of [-1,1]){
          k.box(w*.59,.133,d+.12,bronze,s*w*.25,h+.195,0,0,0,-s*.38,.34);
          k.tube(.02,.105,.47,bronze,s*(w/2-.114),h+.21,0,7,0,0,.47);
        }
        k.tube(.12,w*.46,.39,0x533329,0,h+.194,0,4,0,0,.3);
        k.ball(.105,brass,0,h+.459,0,.55);
        for(const s of [-1,1]){
          for(const t of [-1,1]){
            k.tube(.085,.115,h,bronze,s*(w/2-.165),h/2,t*front,9);
            for(const y of [.24,h-.24]) k.tube(.149,.149,.13,brass,s*(w/2-.165),y,t*front,9,0,0,.29);
          }
          k.box(w+.15,.137,d+.149,bronze,0,s>0?h-.157:.178,0);
        }
        edge(0,h/2,w-.59,h-.49,0x100d15,.45);
        if(clock){
          disc(0,2.69,.824,bronze,.54);
          disc(0,2.69,.744,cream,.71,.096);
          for(let i=0;i<12;i++){
            const a=i*Math.PI/6;
            k.box(.038,i%3===0?.167:.094,.04,dark,Math.sin(a)*.633,2.69+Math.cos(a)*.633,front+.13,0,0,-a);
          }
          for(const [angle,len] of [[.32,.59],[-1.24,.425]])
            k.box(.059,len,.052,dark,Math.sin(angle)*len/2,2.69+Math.cos(angle)*len/2,front+.144,0,0,-angle);
          disc(0,2.69,.07,0x99201d,.72,.18);
          edge(0,1.29,.035,1.14,brass,.45,.05);
          disc(0,.79,.31,bronze,.58);
          disc(0,.79,.244,brass,.34,.094);
          for(const s of [-1,1]){
            edge(s*.48,1.48,.019,.85,brass,.37);
            k.tube(.066,.066,.42,bronze,s*.48,1.04,front+.062,9,0,0,.38);
          }
        }else{
          // A weathered funeral effigy beneath a halo. Black eye sockets
          // remain readable when the candle shelf is outside the flashlight.
          disc(0,1.677,.507,bronze,.55);
          disc(0,1.677,.453,0x322339,.41,.094);
          k.tube(.159,.423,.917,0x686c6b,0,1.14,front+.065,9,0,0,.24);
          k.ball(.246,0xdad2b5,0,1.657,front+.111,.51,.83,1.21,.64);
          for(const s of [-1,1]) {
            k.ball(.044,dark,s*.079,1.689,front+.245,0,1.12,1,.51);
            k.tube(.068,.055,.578,0xa09f94,s*.196,1.243,front+.221,8,0,-s*.42,.33);
          }
        }
        k.box(w-.42,.06,.411,0x725335,0,.326,front+.13);
        for(const x of [-.64,-.455,.494,.634]) {
          const height=.12+.25*hash01(id+x);
          k.tube(.041,.052,height,cream,x,.356+height/2,front+.222,8,0,0,.44);
          k.ball(.029,c,x,.408+height,front+.222,1.5,1,2,1);
        }
        break;
      }
    }
  }
  k.frame.identity();
}
