/** Model-space relief work for the pier and manor. Local +Z faces the player. */
import * as THREE from 'three';
import type { Kit } from './placeDressing';

const coal=0x190f19, gold=0xe4b360, ivory=0xffe5b7;
type XYZ=[number,number,number];

/** Bake a soft top light into the coloured enamel. This preserves form in
 * unlit rooms without a light or separate material per carving. */
function enamel(k:Kit,g:THREE.BufferGeometry,c:number,x:number,y:number,z:number,power:number) {
  const normals=g.getAttribute('normal'), tint=new THREE.Color(c);
  const rgb=new Float32Array(normals.count*3);
  for(let i=0;i<normals.count;i++){
    const nx=normals.getX(i), ny=normals.getY(i), nz=normals.getZ(i);
    const diffuse=Math.max(0,-.42*nx+.71*ny+.56*nz);
    const gloss=Math.pow(Math.max(0,-.26*nx+.4*ny+.876*nz),22)*.31;
    const light=power*(.108+.75*diffuse+.13*Math.max(0,nz));
    rgb[3*i]=tint.r*light+gloss*power;
    rgb[3*i+1]=tint.g*light+gloss*power*.89;
    rgb[3*i+2]=tint.b*light+gloss*power*.7;
  }
  g.setAttribute('color',new THREE.BufferAttribute(rgb,3));
  k.add(g,c,x,y,z,0,0,0,power);
}

function oval(k:Kit,c:number,x:number,y:number,z:number,w:number,h:number,d:number,power=.54,angle=0){
  const sides=w>.2?18:9;
  enamel(k,new THREE.SphereGeometry(1,sides,sides===18?12:6).scale(w,h,d).rotateZ(angle),c,x,y,z,power);
}

function cord(k:Kit,c:number,r:number,points:XYZ[],power=.52) {
  const curve=new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p)));
  enamel(k,new THREE.TubeGeometry(curve,points.length*3,r,7,false),c,0,0,0,power);
}

function ring(k:Kit,c:number,x:number,y:number,z:number,r:number,width:number,power=.65){
  enamel(k,new THREE.TorusGeometry(r,width,6,32),c,x,y,z,power);
}

/** A porcelain clown mounted on a wooden midway stall. Leave the
 * pupils to the view-dependent mesh that sits in front of the eye sockets. */
export function clownMask(k:Kit,z:number){
  const lip=0xbe2940;
  oval(k,0xf7cd93,0,1.78,z+.026,1.68,1.022,.148);
  for(const s of [-1,1]){
    oval(k,0x93263c,s*1.46,2.04,z+.07,.287,.508,.145,.63,s*-.46);
    oval(k,0xe35e47,s*1.278,1.793,z+.122,.36,.29,.143);
    for(let i=0;i<3;i++)oval(k,0x8d2134,s*(1.16+.087*i),1.808+.044*(i%2),z+.263,.023,.022,.011);
    const x=s*.72, r=s<0?.41:.36;
    oval(k,coal,x,2.09,z+.125,r+.092,r+.105,.068);
    ring(k,0xa16043,x,2.09,z+.167,r+.043,.037);
    oval(k,0xffbc50,x,2.09,z+.17,r,r,.061,1);
    cord(k,coal,.071,[[s*.215,2.342,z+.216],[s*.654,2.597,z+.209],[s*1.004,2.618,z+.165],[s*1.32,2.437,z+.158]]);
    // Tear-shaped marks and brass studs at the corners of the mask.
    oval(k,0x31354b,s*.827,1.625,z+.213,.047,.09,.035,.65,-s*.26);
    for(let i=0;i<7;i++)oval(k,i%2?0xff467b:ivory,s*1.81,.77+i*.27,z+.083,.047,.047,.044,1.35);
  }
  const curve=(x:number)=>1.17+.177*x*x;
  // Sweep a curved mouth rather than drawing teeth across a flat black panel.
  const upper:XYZ[]=[], lower:XYZ[]=[];
  const lipAt=(x:number)=>1-(x/1.52)**2;
  for(let i=-12;i<=12;i++){
    const x=i*1.52/12, h=lipAt(x);
    upper.push([x,curve(x)+.179*h,z+.205]);
    lower.push([x,curve(x)-.285*h,z+.205]);
  }
  // Begin on the left corner, without an extra edge down to the origin.
  const outline=new THREE.Shape([...upper,...lower.slice().reverse()].map(([x,y])=>new THREE.Vector2(x,y)));
  enamel(k,new THREE.ShapeGeometry(outline),0x130914,0,0,z+.178,.4);
  cord(k,lip,.064,upper,.84);
  cord(k,lip,.065,lower,.74);
  for(let i=-6;i<=6;i++){
    const x=i*.209, y=curve(x), h=lipAt(x);
    for(const s of [-1,1]){
      if(i===2&&s===-1)continue;
      const length=h*(s===1?.252:.157);
      const tooth=new THREE.CylinderGeometry(.097,.017,length,7)
        .rotateZ((s===1?0:Math.PI)+Math.atan(.34*x));
      enamel(k,tooth,ivory,x,y+h*(s===1?.056:-.208),z+.218,.85);
    }
  }
  oval(k,0x872236,0,1.841,z+.178,.293,.259,.114);
  oval(k,0xff3b38,0,1.852,z+.244,.234,.202,.164,1);
}

/** Small jointed toys on the prize shelf, with button eyes, paws and a muzzle. */
export function plush(k:Kit,x:number,z:number,tint:number,index:number){
  const bear=index%2===0, lean=.075*Math.sin(index*2);
  const part=(c:number,dx:number,y:number,dz:number,w:number,h:number,d:number,tilt=0)=>
    oval(k,c,x+dx,y,z+dz,w,h,d,.72,tilt);
  part(tint,0,.922,.101,.104,.132,.097);
  part(ivory,0,.908,.178,.07,.078,.034);
  for(const s of [-1,1]){
    const a=s*.076+lean*.08;
    part(tint,a,1.218,.094,.044,bear?.061:.104,.045,-s*.33);
    part(ivory,a,1.219,.12,.024,bear?.031:.066,.022,-s*.33);
    part(tint,s*.11,.945,.105,.037,.093,.043,s*.42);
    part(tint,s*.072,.795,.143,.059,.072,.065,s*.17);
    part(ivory,s*.072,.791,.191,.036,.043,.022);
  }
  part(tint,lean*.1,1.118,.105,.124,.11,.093,lean);
  part(ivory,0,1.08,.183,.059,.043,.033);
  part(coal,0,1.098,.214,.023,.015,.009);
  for(const s of [-1,1])part(coal,s*.052,1.134,.192,.014,.016,.009);
  part(0xbd2741,0,1.006,.181,.089,.019,.023,lean);
}

/** Fluted stone robes, feathered wings and a hood framing a hollow face. */
export function effigy(k:Kit,z:number){
  const stone=0xa4b8ae, shadow=0x455464, bone=0xffecc8;
  ring(k,gold,0,1.672,z+.102,.386,.033);
  ring(k,gold,0,1.672,z+.091,.447,.009);
  for(let i=-4;i<=4;i++){
    const a=i*Math.PI/11;
    oval(k,gold,.413*Math.sin(a),1.672+.413*Math.cos(a),z+.11,.019,.044,.014,.8,-a);
  }
  for(const s of [-1,1]){
    for(let i=0;i<6;i++){
      const x=s*(.36+.044*i), y=1.159+.092*i;
      oval(k,i%2?0xb5bfac:stone,x,y,z+.107,.085,.34,.059,.52,-s*(.65-.082*i));
      oval(k,shadow,x-s*.028,y-.108,z+.154,.047,.225,.032,.51,-s*.51);
    }
    cord(k,gold,.018,[[s*.201,1.2,z+.18],[s*.401,1.337,z+.19],[s*.58,1.65,z+.164]]);
  }
  const profile=[[.35,.369],[.412,.393],[.421,.44],[.34,.73],[.312,.965],[.19,1.16],[.245,1.375],[.17,1.45],[.061,1.49]];
  const robes=new THREE.LatheGeometry(profile.map(([r,h])=>new THREE.Vector2(r,h)),60);
  const p=robes.getAttribute('position');
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),z0=p.getZ(i), fold=1+.091*Math.cos(Math.atan2(x,z0)*12);
    p.setXYZ(i,x*fold,p.getY(i),z0*fold*.56);
  }
  robes.computeVertexNormals();
  enamel(k,robes,stone,0,0,z+.089,.48);
  oval(k,shadow,0,1.653,z+.153,.248,.32,.168);
  oval(k,coal,0,1.63,z+.247,.201,.257,.108);
  oval(k,bone,0,1.64,z+.314,.132,.19,.093,.63);
  oval(k,bone,0,1.612,z+.403,.019,.046,.024);
  oval(k,coal,0,1.551,z+.394,.033,.016,.012);
  for(const s of [-1,1]){
    oval(k,coal,s*.056,1.667,z+.4,.038,.018,.012,.31,-s*.23);
    cord(k,gold,.013,[[0,1.923,z+.24],[s*.162,1.809,z+.281],[s*.189,1.582,z+.291],[s*.295,1.22,z+.212]]);
    oval(k,stone,s*.235,1.252,z+.191,.084,.21,.08,.52,s*.258);
    oval(k,stone,s*.175,1.171,z+.261,.075,.17,.068,.62,-s*.773);
    oval(k,bone,s*.047,1.32,z+.309,.046,.114,.049,.58,-s*.269);
    for(let i=0;i<3;i++)oval(k,bone,s*(.022+i*.018),1.343-i*.014,z+.349,.01,.074,.013,.61,-s*.245);
    cord(k,gold,.013,[[s*.221,1.122,z+.241],[s*.14,1.024,z+.28],[0,.967,z+.285]]);
  }
  oval(k,gold,0,.895,z+.294,.059,.085,.034);
  oval(k,0x487b7e,0,.895,z+.321,.033,.051,.022,.85);
}

export function clockTrim(k:Kit,z:number){
  const y=2.69;
  for(const [r,t] of [[.8,.04],[.741,.021],[.518,.009],[.117,.014]])
    ring(k,gold,0,y,z+.117,r,t);
  for(let i=0;i<60;i++){
    if(i%5===0)continue;
    const a=i*Math.PI/30;
    k.box(.012,.049,.011,coal,.68*Math.sin(a),y+.68*Math.cos(a),z+.122,0,0,-a,.6);
  }
  for(const s of [-1,1]){
    const x=s*.249;
    ring(k,gold,x,y-.23,z+.136,.05,.013);
    oval(k,coal,x,y-.23,z+.134,.034,.034,.016);
    for(const h of [.836,1.236])oval(k,gold,s*.48,h,z+.062,.082,.044,.082);
  }
  ring(k,gold,0,.79,z+.104,.288,.029);
  oval(k,gold,0,.79,z+.096,.232,.232,.096,.77);
  ring(k,0xad6229,0,.79,z+.184,.108,.01);
  oval(k,0x64201e,0,.79,z+.191,.054,.054,.023);
}
