/** One short private vision, outside the player, collision and combat registries. */
import * as THREE from 'three';
import { walkableAlong } from '../../shared/features';
import { groundAt } from '../../shared/maps/mapRules';
import { overheadAt, spaceOf } from '../../shared/maps/space';
import type { GrayboxMap } from '../../shared/maps/types';
import type { PlayerState } from '../../shared/protocol';
import { rayWallDistance } from '../../shared/wave3Rules';
import { maskGeometry } from './haunt';
import { HumanAvatar } from './humanAvatar';
import { B } from './humanBody';
import { reflectFragment, reflectVertex } from './mirrors';
import { TextureLibrary } from './textures';
import { mirrorFrame, mirrorSignedDistance, reflectAcrossMirror, reflectYaw, type MirrorFrame } from './wave3Math';

type Camera = THREE.PerspectiveCamera;
type Kind = 'double' | 'ceiling' | 'mirror' | 'reveal';
type Animate = (camera: Camera, t: number, dt: number, alpha: number, reduced: boolean) => void;
const durations = { double: 5.8, ceiling: 6.8, mirror: 7, reveal: 4.7 };
const smooth = THREE.MathUtils.smoothstep;
const up = new THREE.Vector3(0,1,0);

/** A player has to face the glass, in the part of the room where their own reflection fits. */
export function visibleMirror(map: GrayboxMap, camera: Camera): MirrorFrame | undefined {
  const p = camera.position;
  const forward = camera.getWorldDirection(new THREE.Vector3());
  const dir = new THREE.Vector3();
  for (const m of map.mirrors ?? []) {
    const f = mirrorFrame(m);
    const d = mirrorSignedDistance(f, p.x, p.z);
    if (d < .35 || d > 6 || Math.abs(p.y - f.cy) > f.halfH + .1) continue;
    if (Math.abs((p.x-f.cx)*f.tx + (p.z-f.cz)*f.tz) > f.halfW - .08) continue;
    const length = dir.copy(m.position).sub(p).length();
    dir.normalize();
    if (dir.dot(forward) > .72 && rayWallDistance(map, p, dir, length) >= length - .08) return f;
  }
}

/** Select an open approach, trying the edges of the view before turning around. */
function approach(map: GrayboxMap, camera: Camera, reach: number) {
  const p = camera.position;
  const dir = camera.getWorldDirection(new THREE.Vector3());
  let best = walkableAlong(map, p, dir, reach);
  const distance = (v: typeof best) => Math.hypot(p.x-v.x, p.z-v.z);
  for (const angle of [.42,-.42,.9,-.9,Math.PI]) {
    if (distance(best) >= Math.min(3.5,reach)) break;
    const q = walkableAlong(map,p,dir.clone().applyAxisAngle(up,angle),reach);
    if (distance(q) > distance(best)) best = q;
  }
  return new THREE.Vector3().copy(best);
}

export class Visions {
  readonly root = new THREE.Group();
  private readonly owned: { dispose(): void }[] = [];
  private animate?: Animate;
  private started = 0;
  private elapsed = 0;
  private duration = 0;

  constructor(private scene: THREE.Scene, private map: GrayboxMap) {}

  private own<T extends { dispose(): void }>(item: T): T {
    this.owned.push(item);
    return item;
  }

  show(kind: Kind, camera: Camera, now: number, source: PlayerState | undefined, preview: boolean) {
    this.clear();
    this.started = now;
    this.elapsed = 0;
    this.duration = durations[kind];
    this.root.name = 'vision-' + kind;
    let frame: MirrorFrame | undefined;
    if (kind === 'mirror') {
      frame = visibleMirror(this.map,camera);
      if (!frame && preview) frame = this.previewGlass(camera);
      if (!frame) return;
    }
    if (kind === 'ceiling') this.animate = this.crawler(camera,preview);
    if (!this.animate) {
      this.animate = kind === 'mirror' || kind === 'double'
        ? this.human(camera,source,frame) : this.reveal(camera);
    }
    this.root.visible = false;
    this.scene.add(this.root);
  }

  update(camera: Camera, now: number, reduced: boolean) {
    if (!this.animate) return;
    const t = Math.max(0,(now-this.started)/1000);
    if (t >= this.duration) { this.clear(); return; }
    const alpha = smooth(t,0,.55) * (1 - smooth(t,this.duration-.85,this.duration));
    this.root.visible = alpha > .001;
    this.animate(camera,t,THREE.MathUtils.clamp(t-this.elapsed,0,.1),alpha,reduced);
    this.elapsed = t;
  }

  clear() {
    this.animate = undefined;
    this.root.removeFromParent();
    this.root.clear();
    for (const r of this.owned) r.dispose();
    this.owned.length = 0;
  }

  dispose() { this.clear(); }

  private previewGlass(camera: Camera): MirrorFrame {
    const facing = camera.getWorldDirection(new THREE.Vector3());
    facing.y = 0;
    facing.normalize();
    const distance = Math.min(1.75,Math.max(.45,rayWallDistance(this.map,camera.position,facing,2)-.15));
    const pos = camera.position.clone().addScaledVector(facing,distance);
    pos.y -= .22;
    const glass = new THREE.Group();
    glass.position.copy(pos);
    glass.rotation.y = Math.atan2(-facing.x,-facing.z);
    const frame = this.own(new THREE.MeshBasicMaterial({color:0x7c6540}));
    const pane = this.own(new THREE.MeshBasicMaterial({color:0x17222a}));
    glass.add(new THREE.Mesh(this.own(new THREE.BoxGeometry(1.3,1.58,.04)),frame));
    const face = new THREE.Mesh(this.own(new THREE.PlaneGeometry(1.22,1.5)),pane);
    face.position.z = .022;
    glass.add(face);
    this.root.add(glass);
    const center = pos.addScaledVector(facing,-.022);
    return { id:'preview', cx:center.x, cy:center.y, cz:center.z, nx:-facing.x, nz:-facing.z,
      tx:-facing.z, tz:facing.x, halfW:.61, halfH:.75 };
  }

  private human(camera: Camera, source: PlayerState | undefined, frame?: MirrorFrame): Animate {
    // Reuse the exact jacket, head, build and gait without mutating the original avatar or its snapshot.
    const position = new THREE.Vector3();
    const puppet: PlayerState = { id:source?.id ?? 'stranger', name:source?.name ?? 'Someone',
      alive:true, role:'human', health:100, rotation:0, position, crouching:false, ready:true,
      revealUntil:0, markedUntil:0, stunHits:0, lastInputAt:0, flashlightOn:!frame };
    const textures = new TextureLibrary();
    this.own(textures.glow());
    const avatar = this.own(new HumanAvatar(puppet,{ textures, cameraPosition:camera.position, refraction:false }));
    if (frame) avatar.group.scale.x = -1;
    this.root.add(avatar.group);
    const skin: THREE.MeshStandardMaterial[] = [];
    const sprites: THREE.Sprite[] = [];
    const alpha = { value: 0 };
    let bones!: THREE.Bone[];
    avatar.group.traverse(o => {
      if ((o as THREE.Sprite).isSprite) sprites.push(o as THREE.Sprite);
      if (!(o as THREE.Mesh).isMesh) return;
      o.castShadow = false;
      if (!(o as THREE.SkinnedMesh).isSkinnedMesh) {
        if (frame) o.visible = false;
        return;
      }
      const mesh = o as THREE.SkinnedMesh;
      bones = mesh.skeleton.bones;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (frame) {
        // Project the posed body onto the actual glass. Depth testing still hides it behind walls.
        mesh.material = this.own(new THREE.ShaderMaterial({
          uniforms: {
            uCenter:{value:new THREE.Vector3(frame.cx,frame.cy,frame.cz)},
            uNormal:{value:new THREE.Vector3(frame.nx,0,frame.nz)},
            uTangent:{value:new THREE.Vector3(frame.tx,0,frame.tz)},
            uHalf:{value:new THREE.Vector2(frame.halfW,frame.halfH)},
            uColor:{value:mat.color.clone().multiplyScalar(.36)},
            uRimColor:{value:new THREE.Color(0x827771)}, uOpacity:alpha,
          },
          vertexShader:reflectVertex, fragmentShader:reflectFragment, vertexColors:mat.vertexColors,
          transparent:true, depthWrite:false,
        }));
        mesh.frustumCulled = false;
        mesh.renderOrder = 6;
      } else {
        mat.transparent = true;
        skin.push(mat);
      }
    });
    // A second face emerges from the hair only when the head turns past human limits.
    const otherFace = frame ? undefined : new THREE.Mesh(this.own(maskGeometry()),
      this.own(new THREE.MeshBasicMaterial({ vertexColors:true, transparent:true })));
    if (otherFace) {
      otherFace.position.set(0,.055,.109);
      otherFace.scale.set(.5,.46,.43);
      otherFace.rotation.y = .34;
      bones[B.head].add(otherFace);
    }
    const start = frame ? new THREE.Vector3() : approach(this.map,camera,5.5);
    const end = start.clone().lerp(camera.position,.67);
    const delayed = camera.position.clone();
    const dir = camera.getWorldDirection(new THREE.Vector3());
    let yaw = Math.atan2(-dir.x,-dir.z);
    return (view,t,dt,opacity,reduced) => {
      const twist = smooth(t,2.25,4.2);
      if (frame) {
        // Initially in sync, then the image lags behind and finishes turning after you stop.
        const lag = 1-Math.exp(-dt*(reduced || t < 1 ? 30 : 1.85));
        delayed.lerp(view.position,lag);
        view.getWorldDirection(dir);
        const delta = Math.atan2(-dir.x,-dir.z)-yaw;
        yaw += Math.atan2(Math.sin(delta),Math.cos(delta))*lag;
        reflectAcrossMirror(frame,delayed,position);
        position.y -= 1.65;
        puppet.rotation = reflectYaw(frame,yaw);
        alpha.value = mirrorSignedDistance(frame,view.position.x,view.position.z) > .12 ? opacity*.87 : 0;
      } else {
        position.lerpVectors(start,end,smooth(t,0,3.5)*(reduced ? .48 : 1));
        position.y = groundAt(this.map,position.x,position.z);
        puppet.rotation = Math.atan2(position.x-view.position.x,position.z-view.position.z);
      }
      avatar.update(puppet,t*1000,t,dt,true);
      for (const s of sprites) {
        if (frame) s.visible = false;
        else s.material.opacity *= opacity*(1-twist);
      }
      for (const m of skin) {
        m.opacity = opacity;
        if (m.vertexColors) m.emissive.copy(m.color).multiplyScalar(.22);
      }
      const amount = twist*(reduced ? .24 : 1);
      bones[B.head].rotation.y += amount*(frame ? .88 : 2.55);
      bones[B.neck].rotation.z += amount*(frame?-.42:.62);
      if (frame) bones[B.armR].rotation.x += amount*2.55;
      if (otherFace) {
        otherFace.material.opacity = opacity*smooth(amount,.7,.98);
        otherFace.visible = otherFace.material.opacity > .01;
      }
    };
  }

  /** Same mask as the original apparition. Its silhouette unfolds from a tight crouch.
   * Each limb has a moving elbow, wrist and four hooked fingers. */
  private creature() {
    const body = new THREE.Group();
    this.root.add(body);
    const dark = this.own(new THREE.MeshBasicMaterial({ color:0x0a0b10, transparent:true }));
    const pale = this.own(new THREE.MeshBasicMaterial({ vertexColors:true, transparent:true }));
    const eyes = this.own(new THREE.MeshBasicMaterial({ color:0xffdbb4, transparent:true }));
    const sphere = this.own(new THREE.SphereGeometry(1,12,10));
    const ball = (parent: THREE.Object3D,x:number,y:number,z:number,w:number,h:number,d:number,m=dark) => {
      const part = new THREE.Mesh(sphere,m);
      part.position.set(x,y,z); part.scale.set(w,h,d); parent.add(part);
      return part;
    };
    const head = new THREE.Group();
    body.add(head);
    head.position.set(0,.7,.11);
    ball(head,0,.03,-.1,.205,.29,.175);
    head.add(new THREE.Mesh(this.own(maskGeometry()),pale));
    for (const side of [-1,1]) ball(head,side*.065,.047,.112,.012,.019,.01,eyes);
    ball(body,0,.23,0,.26,.38,.18);
    ball(body,0,.38,0,.37,.145,.17);
    ball(body,0,-.14,-.02,.14,.31,.14);
    const direction = new THREE.Vector3();
    const link = (width:number) => {
      const part = ball(body,0,0,0,width,1,width);
      return (a:THREE.Vector3,b:THREE.Vector3) => {
        part.position.lerpVectors(a,b,.5);
        direction.subVectors(b,a);
        part.scale.y = direction.length()*.56;
        part.quaternion.setFromUnitVectors(up,direction.normalize());
      };
    };
    const limbs = [-1,1].flatMap(side => [true,false].map(arm => {
      const joint = new THREE.Vector3(side*(arm ? .25 : .09),arm ? .38 : -.35,0);
      const bend = new THREE.Vector3(), tip = new THREE.Vector3();
      const upper = link(arm ? .072 : .092), lower = link(.052);
      const palm = new THREE.Group();
      body.add(palm);
      ball(palm,0,0,0,.077,.048,.105);
      for (let i = 0; i < 4; i++) {
        const finger = ball(palm,(i-1.5)*.051,0,.14,.014,.02,.13-i*.01);
        finger.rotation.y = (i-1.5)*.17;
        finger.rotation.x = -.18;
      }
      return (t:number,crawl:boolean,amount:number) => {
        if (crawl) {
          const step = t*4.1 + (arm !== (side>0) ? Math.PI : 0);
          const lift = Math.max(0,Math.sin(step))*amount;
          bend.set(side*.83,(arm ? .22 : -.22)-.1*lift,.12+.16*lift);
          tip.set(side*.53,(arm ? .85 : -.87)+.21*Math.cos(step)*amount,-.33+.17*lift);
          palm.rotation.x = arm ? -Math.PI/2 : Math.PI/2;
        } else if (arm) {
          bend.set(side*(.31+.58*amount),-.1+.52*amount,.06);
          tip.set(side*(.14+.49*amount),-.57+amount*1.44,.25+.31*amount);
          palm.rotation.x = Math.PI/2 - amount*2.6;
        } else {
          bend.set(side*.21,-.75,.13);
          tip.set(side*.19,-1.19,0);
        }
        palm.position.copy(tip);
        upper(joint,bend); lower(bend,tip);
      };
    }));
    return { body, head, pose(t:number,crawl:boolean,amount:number,alpha:number) {
      dark.opacity = pale.opacity = eyes.opacity = alpha;
      for (const limb of limbs) limb(t,crawl,amount);
    }};
  }

  private crawler(camera: Camera, preview:boolean): Animate {
    const start = approach(this.map,camera,3.5);
    const space = spaceOf(this.map);
    const top = overheadAt(space,start.x,start.z,camera.position.y);
    // With no roof the creature scuttles across the ground. Keep the full
    // upright reveal exclusive to players who finished the entire stalk.
    if (top === undefined && !preview) {
      const crawler = this.creature();
      const end = start.clone().lerp(camera.position,.54);
      return (view,t,_dt,alpha,reduced) => {
        const p = crawler.body.position.lerpVectors(start,end,reduced ? 0 : smooth(t,.7,5));
        p.y = groundAt(this.map,p.x,p.z)+.39;
        crawler.body.rotation.set(-Math.PI/2,Math.atan2(view.position.x-p.x,view.position.z-p.z)+Math.PI,0,'YXZ');
        crawler.head.rotation.x = -.84;
        crawler.pose(t,true,reduced ? 0 : 1,alpha);
      };
    }
    start.y = (top ?? camera.position.y + 2.5)-.39;
    const end = start.clone().lerp(camera.position,.64);
    end.y = start.y;
    if (top !== undefined && overheadAt(space,end.x,end.z,camera.position.y) !== top) end.copy(start);
    const crawler = this.creature();
    const dust = this.own(new THREE.BufferGeometry());
    const points = new THREE.BufferAttribute(new Float32Array(48*3),3);
    dust.setAttribute('position',points);
    const fleck = this.own(new TextureLibrary().glow());
    const motes = this.own(new THREE.PointsMaterial({map:fleck,color:0xc8bdb3,transparent:true,depthWrite:false,size:.056}));
    const debris = new THREE.Points(dust,motes);
    debris.frustumCulled = false;
    this.root.add(debris);
    return (view,t,_dt,alpha,reduced) => {
      const p = crawler.body.position.lerpVectors(start,end,reduced ? .25 : smooth(t,1,5.7));
      const yaw = Math.atan2(view.position.x-p.x,view.position.z-p.z);
      crawler.body.rotation.set(Math.PI/2,yaw,0,'YXZ');
      crawler.head.rotation.x = -.34;
      crawler.head.rotation.z = reduced ? 0 : -.26 + .52*smooth(t,3,3.7);
      crawler.pose(t,true,reduced ? 0 : 1,alpha*smooth(t,.7,1.7));
      motes.opacity = reduced ? .16*alpha : .65*alpha;
      for (let i=0;i<points.count;i++) {
        const age = (t*(reduced ? .3 : 1)+i*.121)%2.2;
        const drop = age*age/(2.2*2.2);
        const along = smooth(t-age,1,5.7);
        points.setXYZ(i,THREE.MathUtils.lerp(start.x,end.x,along)+.47*Math.cos(i*4+age),
          THREE.MathUtils.lerp(start.y+.25,camera.position.y-.8,drop),
          THREE.MathUtils.lerp(start.z,end.z,along)+.51*Math.sin(i*15-age));
      }
      points.needsUpdate = true;
    };
  }

  private reveal(camera: Camera): Animate {
    const start = approach(this.map,camera,4.5);
    const end = start.clone().lerp(camera.position,.71);
    const apparition = this.creature();
    return (view,t,_dt,alpha,reduced) => {
      const unfold = smooth(t,.3,2.5);
      const rush = reduced ? 0 : smooth(t,2.6,3.38);
      const p = apparition.body.position.lerpVectors(start,end,rush);
      const stretch = reduced ? 1 : .64+.68*unfold-.3*rush;
      apparition.body.scale.y = stretch;
      p.y = groundAt(this.map,p.x,p.z)+1.22*stretch;
      apparition.body.rotation.y = Math.atan2(view.position.x-p.x,view.position.z-p.z);
      apparition.head.rotation.z = reduced ? 0 : -.45 + .82*smooth(t,2,2.4);
      apparition.head.rotation.x = Math.atan2(p.y+.7*stretch-view.position.y,Math.hypot(view.position.x-p.x,view.position.z-p.z));
      apparition.pose(t,false,unfold-.41*rush,alpha);
    };
  }
}
