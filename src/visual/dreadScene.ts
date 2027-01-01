import * as THREE from 'three';
import { lidAt, spaceOf } from '../../shared/maps/space';
import { walkableAlong } from '../../shared/features';
import type { GrayboxMap } from '../../shared/maps/types';
import type { PlayerState, Vec3 } from '../../shared/protocol';
import type { DreadKind } from '../../shared/stalk';
import type { BuiltMap } from './mapBuilder';
import { Visions, visibleMirror } from './visions';
import { LocalLegends } from './localLegends';
import { Kit } from './placeDressing';

type Camera = THREE.PerspectiveCamera;

/** Distance along the corridor, from farthest to nearest. The beam and objective lights stay usable. */
export function lightOrder(positions:readonly Vec3[], origin:Vec3, forward:Vec3) {
  return positions.map((p,index)=>{
    const dx=p.x-origin.x,dz=p.z-origin.z;
    const depth=dx*forward.x+dz*forward.z;
    const side=Math.abs(dx*forward.z-dz*forward.x);
    return {index,depth,side,distance:Math.hypot(dx,dz)};
  }).filter(p=>p.distance<32 && p.depth> -3 && p.side < 7 + .28*p.depth)
    .sort((a,b)=>b.depth-a.depth);
}

export class DreadScene {
  readonly visions:Visions;
  private legends:LocalLegends;
  private readonly lockers:Vec3[];
  private readonly positions:Vec3[];
  private readonly cuts = new Map<number,number>();
  private locker?:THREE.Group;
  private until=0;
  private fadeAt=0;

  constructor(private readonly scene:THREE.Scene, private readonly map:GrayboxMap,built:BuiltMap, renderer:THREE.WebGLRenderer){
    this.visions=new Visions(scene,map);
    this.legends=new LocalLegends(scene,map,built.group,renderer);
    this.positions=built.lights.map(l=>l.planned.position);
    this.lockers=map.geometry.filter(b=>/locker|cabinet|wardrobe/.test(b.id)).map(b=>b.position);
  }
  private nearest(camera:Camera) {
    return this.lockers.filter(p=>camera.position.distanceToSquared(p)<42)
      .sort((a,b)=>camera.position.distanceToSquared(a)-camera.position.distanceToSquared(b))[0];
  }
  private corridor(camera:Camera){
    return lightOrder(this.positions,camera.position,camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize());
  }
  nearby(camera:Camera) {
    const {x,z}=camera.position;
    const locker=this.nearest(camera);
    return {map:this.legends.nearby(camera,'map'),environment:this.legends.nearby(camera,'environment'),
      mirror:!!visibleMirror(this.map,camera),overhead:lidAt(spaceOf(this.map),x,z)!==undefined,
      locker:!!locker && this.positions.some(p=>Math.hypot(p.x-x,p.z-z)<7),
      lights:this.corridor(camera).length>=3};
  }
  show(kind:DreadKind,camera:Camera,now:number,source:PlayerState|undefined,preview:boolean):Vec3 {
    const origin=camera.position.clone(), front=camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
    switch(kind) {
      case 'map':case 'environment':return this.legends.trigger(kind,camera,now,preview);
      case 'ceiling':case 'double':case 'mirror':case 'reveal':
        this.visions.show(kind,camera,now,source,preview);
        if(kind==='ceiling')origin.y+=2;
        return origin.addScaledVector(front,kind==='ceiling'?1:2.7);
      case 'trail':return origin.addScaledVector(front,-2.25).setY(Math.max(0,origin.y-1.5));
      case 'locker':{
        const locker=this.nearest(camera);
        if(locker && !preview)return locker;
        // Sandbox only. Stage a vented cabinet when the player isn't near a real one.
        if(preview){
          const k=new Kit();
          k.box(.96,2,.48,0x333d41,0,1,0);
          for(const side of [-1,1]){
            k.box(.445,1.94,.035,0x596561,.23*side,1,.25);
            k.box(.05,.18,.055,0x221f1b,side*.072,1,.29);
            for(let j=0;j<6;j++)k.box(.3,.021,.03,0x13151a,.23*side,1.79-j*.045,.27);
          }
          this.locker=k.build('breathing-locker');
          this.locker.position.copy(walkableAlong(this.map,origin,front,3.2));
          this.locker.rotation.y=Math.atan2(-front.x,-front.z);
          this.scene.add(this.locker); this.until=now+5300;
          return this.locker.position.clone().add(new THREE.Vector3(0,1.5,0));
        }
        return origin;
      }
      case 'darkness':{
        this.cuts.clear();
        let order=this.corridor(camera);
        if(order.length<3)order=this.positions.map((p,index)=>({index,depth:0,side:0,distance:origin.distanceTo(p)}))
          .sort((a,b)=>a.distance-b.distance).slice(0,6).reverse();
        order.forEach(({index},i)=>this.cuts.set(index,now+2500*i/Math.max(1,order.length-1)));
        this.fadeAt=now+3600;
        return origin.addScaledVector(front,4);
      }
      default:return origin;
    }
  }
  dim(index:number,now:number,reduced:boolean){
    const cut=this.cuts.get(index);
    return cut!==undefined && now>=cut && now<this.fadeAt ? (reduced?.58:.98) : 0;
  }
  update(camera:Camera,now:number,reduced:boolean,players:readonly PlayerState[]){
    if(this.cuts.size && now>=this.fadeAt)this.cuts.clear();
    this.legends.update(camera,now,reduced,players);
    this.visions.update(camera,now,reduced);
    if(this.locker && now>=this.until)this.clearLocker();
  }
  private clearLocker(){
    this.locker?.removeFromParent();
    this.locker?.traverse(o=>{
      if(o instanceof THREE.Mesh){o.geometry.dispose();o.material.dispose();}
    });
    this.locker=undefined;
  }
  clear(){this.cuts.clear();this.clearLocker();this.visions.clear();this.legends.clear();}
  dispose(){this.clear();this.visions.dispose();this.legends.dispose();}
}
