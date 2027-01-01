/** Private, cosmetic set pieces. They never enter movement, targeting or the replicated room. */
import * as THREE from 'three';
import { walkableAlong } from '../../shared/features';
import { groundAt } from '../../shared/maps/mapRules';
import { doorHeaders } from '../../shared/maps/space';
import type { GrayboxMap } from '../../shared/maps/types';
import type { MapId, PlayerState, Vec3 } from '../../shared/protocol';
import { rayWallDistance } from '../../shared/wave3Rules';
import { Kit, movableProp } from './placeDressing';
import { NightFilm } from './nightFilm';

type Kind = 'map' | 'environment';
type Act = 'door' | 'chair' | 'mannequin' | 'ride' | 'window' | 'tricycle' | 'film' | 'wake' | 'specimen';
interface Site {
  act: Act;
  at: THREE.Vector3;
  yaw: number;
  object?: THREE.Object3D;
  range?: number;
}

const V = THREE.Vector3, smooth = THREE.MathUtils.smoothstep;
const actions: Record<MapId, Act> = {
  'starfall-galleria': 'mannequin', 'grand-aspen': 'door', 'merriweather-pier': 'ride',
  'hollow-lane': 'window', 'ashgrove-manor': 'tricycle', 'sterling-house': 'chair',
  'orpheum-theatre': 'film', 'halcyon-ferry': 'wake', 'research-facility': 'specimen',
};
const bearing = (a:Vec3, b:Vec3) => Math.atan2(b.x-a.x,b.z-a.z);
const turn = (from:number,to:number) => Math.atan2(Math.sin(to-from),Math.cos(to-from));

/** This silhouette sits behind the window's existing crossbars. */
function watcher(standalone:boolean) {
  const k = new Kit();
  k.box(1.08,1.12,.006,0xf6b867,0,0,0,0,0,0,.55);
  k.ball(.18,0x0b0606,0,.18,.018,1,.88,1.32,.06);
  k.ball(.32,0x0b0606,0,-.29,.018,1,1,.85,.03);
  for (const s of [-1,1]) {
    k.ball(.018,0xffe6cb,s*.067,.21,.035,1.1,1,1,.24);
    for (let i=0;i<4;i++) k.box(.021,.18-i*.013,.015,0x170d08,s*(.32+i*.036),.1-i*.025,.03,0,0,s*(i-1)*.17,1);
    k.ball(.084,0x170d08,s*.372,-.042,.029,1,1,1.38,.08);
    if (standalone) {
      k.box(.09,1.25,.12,0x392118,s*.575,0,0);
      k.box(1.28,.09,.16,0x392118,0,s*.598,0);
    }
  }
  return k.build('watcher');
}

/** A long submerged body with a travelling break in the surface and a torn dorsal fin. */
function wake(preview:boolean) {
  const k = new Kit();
  if (preview) k.box(11,.015,6,0x1e3a4f,0,-.02,0,0,0,0,.8);
  k.ball(1,0x061016,0,0,0,1,10,.065,1.8);
  for (let i=0;i<6;i++) {
    const h = 1.7-i*.23;
    k.add(new THREE.ConeGeometry(h*.7,h,6).scale(1,1,.19),0x0a141b,2.5-i*1.5,h*.33,0,0,0,.53,1);
    for (const s of [-1,1]) {
      k.box(2.9,.02,.12,0x648391,2-i*1.65,.08,s*(1.6+i*.24),0,s*.19,0,.48);
      k.box(.84,.02,.055,0xa6c9cb,1.4-i*1.52,.09,s*(2.1+i*.27),0,s*.29,0,.54);
    }
  }
  return k.build('leviathan');
}

function chair() {
  const k = new Kit();
  for (const s of [-1,1]) {
    k.box(.035,.47,.035,0x876648,s*.23,.235,-.21);
    k.box(.035,1.1,.035,0x876648,s*.23,.55,.21);
  }
  k.box(.52,.085,.50,0x633221,0,.49,0);
  k.box(.48,.29,.045,0x876648,0,.92,.21);
  return k.build('swivel');
}

/** Transient geometry is owned here. Articulated map furniture remains owned by the map. */
function release(root:THREE.Object3D) {
  root.removeFromParent();
  root.traverse(o=>{
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
    }
  });
}

export class LocalLegends {
  private readonly sites: Site[] = [];
  private readonly temp = new THREE.Group();
  private readonly direction = new V();
  private readonly delta = new V();
  private readonly restores: (()=>void)[] = [];
  private animate?: (t:number, reduced:boolean, players:readonly PlayerState[])=>void;
  private start = 0;
  private holding?: ()=>boolean;
  private film?: NightFilm;

  constructor(private scene:THREE.Scene, private map:GrayboxMap, private group:THREE.Group,
              private renderer?:THREE.WebGLRenderer) {
    this.temp.name = 'local-legends';
    group.traverse(object=>{
      const name = object.name;
      const act = name.startsWith('legend:') && name.lastIndexOf(':')===6 ? name.slice(7) as Act :
        name==='carousel' || name==='ferris-wheel' ? 'ride' : name==='movie-picture' ? 'film' : undefined;
      if (!act) return;
      const at = object.getWorldPosition(new V());
      this.sites.push({act,at,object,yaw:object.rotation.y,range:act==='ride'||act==='film'?45:16});
    });
    for (const item of map.decor ?? []) {
      if (item.kind==='window' && (item.y??0)>3 && item.scale!==.9) {
        const yaw=item.turn??0;
        this.sites.push({act:'window',at:new V(item.x+.075*Math.sin(yaw),item.y,item.z+.075*Math.cos(yaw)),yaw,range:32});
      }
    }
    // Additional hinged leaves are hallucinations in real openings, never a closed barrier.
    for (const h of doorHeaders(map)) {
      if (!h.id.endsWith(':header')) continue;
      const {x,z}=h.position;
      if (this.sites.some(s=>s.act==='door' && Math.hypot(s.at.x-x,s.at.z-z)<3)) continue;
      const alongX=h.size.x>h.size.z;
      this.sites.push({act:'door',at:new V(x-(alongX?h.size.x/2:0),groundAt(map,x,z),z-(alongX?0:h.size.z/2)),yaw:alongX?0:-Math.PI/2});
    }
    if (map.id==='halcyon-ferry') {
      for (const box of map.geometry.filter(b=>b.collisionId && /bridge-glass|lookout-glass|^rail/.test(b.id))) {
        this.sites.push({act:'wake',at:new V(box.position.x,1.6,box.position.z),yaw:Math.PI/2,range:11});
      }
    }
    if (map.id==='research-facility') {
      for (const site of this.sites.slice()) if (site.act==='door') this.sites.push({...site,act:'specimen'});
    }
  }

  private pick(camera:THREE.PerspectiveCamera,kind:Kind,preview=false) {
    camera.getWorldDirection(this.direction);
    let best:Site|undefined, score=Infinity;
    for (const site of this.sites) {
      if (kind==='environment' ? site.act!=='chair' && site.act!=='door' : site.act!==actions[this.map.id as MapId]) continue;
      if (kind==='map' && site.act==='door' && !site.object) continue;
      const v=this.delta.copy(site.at).sub(camera.position);
      if (site.act!=='film' && site.act!=='window' && site.act!=='ride' && site.act!=='wake') v.y+=1;
      const distance=v.length();
      if (distance<1.45 || distance>(site.range??12)) continue;
      v.normalize();
      const look=this.direction.dot(v);
      if ((preview && (look<.89 || distance>7 || site.act==='wake')) || (kind==='map' && look<.63)) continue;
      if ((site.act==='window' || site.act==='film') && Math.sin(site.yaw)*v.x+Math.cos(site.yaw)*v.z>-.35) continue;
      if (site.act==='wake' && v.x<.35) continue;
      const weight=distance+(kind==='environment'&&!preview ? look : -look)*6+(site.object?0:2);
      if (weight>=score) continue;
      const nearFace=site.act==='ride'?3.5:site.act==='film'?1:.65;
      if (rayWallDistance(this.map,camera.position,v,distance)<distance-nearFace) continue;
      score=weight; best=site;
    }
    return best;
  }
  nearby(camera:THREE.PerspectiveCamera,kind:Kind) { return !!this.pick(camera,kind); }

  private stage(camera:THREE.PerspectiveCamera,act:Act): Site {
    camera.getWorldDirection(this.direction);
    let p = walkableAlong(this.map,camera.position,this.direction,4);
    if (camera.position.distanceToSquared(p)<6.5) {
      for (const angle of [.55,-.55,1.1,-1.1,Math.PI]) {
        const dir = this.direction.clone().applyAxisAngle(new V(0,1,0),angle);
        const point = walkableAlong(this.map,camera.position,dir,4);
        if (camera.position.distanceToSquared(point)>camera.position.distanceToSquared(p)) p=point;
        if (camera.position.distanceToSquared(p)>9) break;
      }
    }
    const at=new V().copy(p), yaw=bearing(at,camera.position);
    if (act==='window' || act==='film') at.y+=1.9;
    if (act==='door') { at.x-=.58*Math.cos(yaw); at.z+=.58*Math.sin(yaw); }
    return { act,at,yaw };
  }

  trigger(kind:Kind,camera:THREE.PerspectiveCamera,now:number,preview:boolean):Vec3 {
    this.clear();
    this.start=now;
    this.scene.add(this.temp);
    const found=this.pick(camera,kind,preview);
    const site=found ?? this.stage(camera,kind==='map'?actions[this.map.id as MapId]:preview?'door':'chair');
    const {act,at,object,yaw}=site;
    const stage=!found;
    const origin=at.clone();
    const put=(obj:THREE.Object3D)=>{
      this.temp.add(obj);
      obj.position.copy(at);
      obj.rotation.y=yaw;
      return obj;
    };
    if (object) {
      const position=object.position.clone(), rotation=object.rotation.clone();
      this.restores.push(()=>{ object.position.copy(position); object.rotation.copy(rotation); });
    }
    if (act==='film') {
      const film=this.film=new NightFilm(this.group,this.map,this.renderer);
      const picture=put(film.picture);
      picture.translateZ(.025);
      if (stage) picture.scale.setScalar(.4);
      this.animate=(t,reduced,players)=>{
        const delta=this.delta.copy(at).sub(camera.position);
        if (camera.getWorldDirection(this.direction).dot(delta.normalize())>.26) film.expose(camera,t,players,reduced);
      };
    } else if (act==='window') {
      const figure=put(watcher(stage));
      this.animate=(t,reduced)=>{
        figure.visible=t<5.15;
        figure.rotation.y=yaw;
        figure.position.copy(at);
        if (!reduced) figure.translateX(.055*(1-smooth(t,0,1.8)));
      };
    } else if (act==='wake') {
      const creature=put(wake(stage));
      if (stage) creature.scale.setScalar(.24);
      else {
        origin.x=this.map.bounds.maxX+10;
        origin.y=-5.91;
        creature.rotation.y=Math.PI/2;
      }
      this.animate=(t,reduced)=>{
        const travel=(smooth(t,0,6.5)-.5)*(stage?3:32)*(reduced?.45:1);
        creature.position.copy(origin);
        creature.translateX(travel);
        creature.scale.y=(stage?.24:1)*smooth(t,0,1.2)*(1-smooth(t,4.6,6.5));
      };
    } else if (act==='ride') {
      const spinning=object ?? put(movableProp('carousel')).getObjectByName('carousel')!;
      if (!object) spinning.parent!.scale.setScalar(.54);
      this.restores.push(()=>{delete spinning.userData.hauntedSpin;});
      this.animate=(t,reduced)=>{spinning.userData.hauntedSpin=(reduced?2:10)*smooth(t,0,1.3)*(1-smooth(t,4.6,6.4));};
    } else if (act==='door') {
      const door=object ?? put(movableProp('door'));
      if (stage) {
        const jamb=new Kit();
        for (const x of [-.07,1.215]) jamb.box(.13,2.62,.15,0x382820,x,1.31,0);
        jamb.box(1.4,.15,.17,0x443025,.58,2.59,0);
        jamb.box(1.15,2.52,.04,0x08070a,.58,1.26,-.08,0,0,0,1);
        for (const x of [.82,.91]) jamb.ball(.012,0xffedb6,x,1.65,-.04,1.6);
        put(jamb.build('hotel-doorcase'));
      }
      const side=Math.sign(turn(yaw,bearing(at,camera.position)-Math.PI/2))||1;
      const opening=stage ? -1.12 : object ? Math.sign(yaw||1)*.66 : -side*1.08;
      this.animate=(t,reduced)=>{
        const rattle=reduced?0:.045*Math.sin(t*39)*(1-smooth(t,.2,1.1));
        door.rotation.y=yaw+rattle+opening*smooth(t,.97,4.8)*(1-smooth(t,5.35,6.5));
      };
    } else if (act==='chair') {
      const seat=object ?? put(chair());
      if (stage) seat.rotation.y-=1.48;
      const initial=seat.rotation.y;
      this.animate=(t,reduced)=>{
        const amount=smooth(t,.3,reduced?4:2.5)*(1-smooth(t,5.4,6.5));
        const face=bearing(at,camera.position)+Math.PI-(seat.userData.back??0);
        seat.rotation.y=initial+turn(initial,face)*amount;
      };
    } else {
      const doll=object ?? put(movableProp(act==='tricycle'?'tricycle':'mannequin'));
      const end=walkableAlong(this.map,at,{x:camera.position.x-at.x,z:camera.position.z-at.z},
        Math.min(act==='tricycle'?3:2,Math.hypot(at.x-camera.position.x,at.z-camera.position.z)-(act==='tricycle'?3.05:1.8)));
      const finalYaw=bearing(at,camera.position);
      let shifted=false;
      this.animate=(t,reduced)=>{
        if (act==='mannequin' && !preview) {
          // Never slide on screen. Check both ends before taking one impossible step.
          const outside=(p:Vec3)=>{
            const delta=this.delta.copy(p).sub(camera.position); delta.y+=1;
            return camera.getWorldDirection(this.direction).dot(delta.normalize())<.24;
          };
          if (shifted || !outside(at) || !outside(end)) return;
          this.holding=()=>!outside(at) || !outside(end);
          shifted=true;
          doll.position.copy(end);
          doll.rotation.y=finalYaw;
        } else {
          const amount=smooth(t,.6,reduced?4:2.8)*(1-smooth(t,5.35,6.5));
          doll.rotation.y=yaw+turn(yaw,finalYaw)*smooth(amount,0,.3);
          doll.position.copy(at).lerp(end,amount);
          if (act==='specimen') doll.scale.y=1+.58*amount;
        }
      };
    }
    if (stage) {
      // In practice even blacked-out rooms should show the miniature.
      this.temp.traverse(o=>{
        if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
          o.material.emissive.setHex(0x4a3a32);
        }
      });
    }
    return {x:origin.x,y:origin.y+(origin.y===at.y && at.y<1?1:0),z:origin.z};
  }

  update(camera:THREE.PerspectiveCamera,now:number,reduced:boolean,players:readonly PlayerState[]) {
    if (!this.animate) return;
    const t=(now-this.start)/1000;
    if (t>=6.5) { if (!this.holding?.()) this.clear(); return; }
    this.animate(Math.max(0,t),reduced,players);
  }

  clear() {
    this.animate=undefined;
    this.holding=undefined;
    for (const restore of this.restores) restore();
    this.restores.length=0;
    this.film?.dispose(); this.film=undefined;
    release(this.temp);
    this.temp.clear();
  }

  dispose() { this.clear(); }
}
