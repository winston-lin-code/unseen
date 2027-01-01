import * as THREE from 'three';
import { LUNGE_START_SECONDS, type HauntKind } from '../../shared/fear';
import type { Vec3 } from '../../shared/protocol';

const smooth = THREE.MathUtils.smoothstep;
const ivory = new THREE.Color(0xc1c8b8);
const soot = new THREE.Color(0x100e13);

/** A pinched, weathered mask. Carve the eye sockets and open mouth into the mesh.
 * Baked colour keeps the face readable in a blackout without adding a light. */
export function maskGeometry() {
  const geo = new THREE.SphereGeometry(1, 96, 72);
  const vertices = geo.getAttribute('position');
  const colours = new Float32Array(vertices.count * 3);
  const colour = new THREE.Color();
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i), y = vertices.getY(i), z = vertices.getZ(i);
    const u = Math.abs(x), front = smooth(z, 0.05, 0.65);
    const eye = Math.hypot((u - 0.385) / 0.30, (y - 0.18 - 0.18 * (u - 0.38)) / 0.184);
    const mouth = Math.hypot(x / (0.36 + y * 0.14), (y + 0.525) / 0.40);
    const nose = Math.exp(-65 * x*x - 24 * (y + 0.02)**2);
    const cheek = Math.exp(-34 * (u - 0.57)**2 - 28 * (y + 0.22)**2);
    const pits = 1 - smooth(Math.min(eye, mouth), 0.65, 1.33);
    const streak = Math.sin(97*x + 2*Math.sin(7*y)) * Math.sin(33*x + 3*y);
    const tear = y < 0.18 ? Math.exp(-360*(u - 0.4 - 0.03*Math.sin(y*12))**2) * smooth(y,-0.65,0.12) : 0;
    const light = front * (0.65 + 0.16*y + 0.10*streak - 0.2*cheek - 0.55*tear);
    colour.copy(soot).lerp(ivory, Math.max(0, light) * (1 - pits)**2);
    colour.toArray(colours, i*3);
    vertices.setXYZ(i, x * (0.166 + 0.034*y), y * 0.26,
      z*0.15 + front*(nose*0.046 - pits*0.055 - cheek*0.025 + streak*0.002));
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colours,3));
  return geo;
}

/** A single client-only figure. Never enters the avatar, sound-sight or hit registries. */
export class HauntVisual {
  readonly root = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly arms: THREE.Group[] = [];
  private readonly dark = new THREE.MeshBasicMaterial({color:0x07080b, transparent:true});
  private readonly bone = new THREE.MeshBasicMaterial({vertexColors:true, transparent:true});
  private readonly eyes = new THREE.MeshBasicMaterial({color:0xffebc0, transparent:true});
  private readonly teeth = new THREE.MeshBasicMaterial({color:0x887e69, transparent:true});
  private readonly direction = new THREE.Vector3();
  private readonly destination = new THREE.Vector3();
  private kind?: HauntKind;
  private started = 0;
  private watched = false;
  private moved = false;

  constructor() {
    const sphere = new THREE.SphereGeometry(1, 12, 10);
    const tip = new THREE.ConeGeometry(1, 1, 6);
    const limb = (parent: THREE.Group, x:number, y:number, z:number, w:number, h:number, d:number, angle=0) => {
      const mesh = new THREE.Mesh(sphere, this.dark);
      mesh.position.set(x,y,z); mesh.scale.set(w,h,d); mesh.rotation.z=angle;
      parent.add(mesh);
    };
    this.root.visible = false;
    this.root.add(this.head);
    this.head.position.set(0, 1.81, 0.12);
    this.head.add(new THREE.Mesh(maskGeometry(), this.bone));
    limb(this.head, 0,0.04,-0.10, 0.21,0.29,0.18);
    limb(this.root,0,1.48,-0.02, 0.33,0.19,0.15);
    limb(this.root,0,1.17,-0.03, 0.22,0.56,0.13);
    for (const side of [-1,1]) {
      const eye = new THREE.Mesh(sphere, this.eyes);
      eye.position.set(side*0.066,0.047,0.103); eye.scale.set(0.009,0.013,0.009);
      this.head.add(eye);
      for (let i=0;i<7;i++) {
        const fang = new THREE.Mesh(tip,this.teeth);
        const x=(i-3)/3;
        fang.scale.set(0.006,0.018 + 0.012*Math.abs(x),0.005);
        fang.position.set(x*0.038, -0.132 + side*(0.081-0.026*x*x),side>0?0.136:0.082);
        fang.rotation.z=(side>0?Math.PI:0)-0.25*x;
        this.head.add(fang);
      }
      limb(this.root,side*0.12,0.49,-0.05, 0.088,0.53,0.085,side*0.11);
      const arm = new THREE.Group();
      this.root.add(arm); this.arms.push(arm);
      arm.position.set(side*0.26,1.5,0);
      limb(arm,side*0.08,-0.27,0, 0.069,0.31,0.065,side*0.31);
      limb(arm,side*0.15,-0.76,0.024, 0.052,0.31,0.048,-side*0.04);
      for(let j=0;j<4;j++) limb(arm,side*(0.09+j*0.032),-1.13,0.05,0.012,0.16-j*0.012,0.012,side*(j-1.5)*0.14);
    }
  }

  show(kind: HauntKind, position: Vec3, camera: THREE.PerspectiveCamera, scene: THREE.Scene, now: number) {
    this.kind = kind;
    this.started = now;
    this.watched = this.moved = false;
    (kind === 'jumpscare' ? camera : scene).add(this.root);
    this.root.rotation.set(0,0,0);
    this.root.scale.setScalar(1);
    this.root.position.copy(position);
    // Only advance along the open path that was checked at cast time.
    this.destination.copy(position).lerp(camera.position, 0.56);
    this.destination.y = position.y;
    this.root.visible = false;
  }

  clear() {
    this.kind = undefined;
    this.root.visible = false;
    this.root.removeFromParent();
  }

  update(camera: THREE.PerspectiveCamera, now: number, reduced: boolean) {
    if (!this.kind) return;
    const t = Math.max(0, now - this.started) / 1000;
    const close = this.kind === 'jumpscare';
    if (t >= (close ? 0.82 : 6.5) || (close && reduced)) { this.clear(); return; }
    let alpha: number;
    if (close) {
      // A moment of silence, a lunge, then dissolve. No camera displacement or flash.
      const rush = smooth(t,LUNGE_START_SECONDS,0.34);
      const depth = 1.78 - 1.31*rush + 0.28*smooth(t,0.47,0.82);
      this.root.scale.setScalar(0.55);
      this.root.position.set(0.08*(1-rush),-1.81*0.55,-(depth+0.12)*0.55);
      this.head.rotation.z = 0.34 - 0.54*rush;
      alpha = smooth(t,0.06,0.19) * (1-smooth(t,0.48,0.82));
    } else {
      const p = this.root.position;
      const distance = Math.hypot(p.x-camera.position.x, p.z-camera.position.z);
      if (distance < 0.85) { this.clear(); return; }
      camera.updateMatrixWorld();
      const dir = this.direction.set(p.x,p.y+1.65,p.z).project(camera);
      const inFront = dir.z > -1 && dir.z < 1;
      const edge = Math.max(Math.abs(dir.x), Math.abs(dir.y));
      if (inFront && edge < 0.85) this.watched = true;
      if (!reduced && this.watched && !this.moved && (!inFront || edge > 1.3)) {
        this.moved = true;
        if (Math.hypot(this.destination.x-camera.position.x, this.destination.z-camera.position.z) > 1.8) p.copy(this.destination);
      }
      this.root.rotation.y = Math.atan2(camera.position.x-p.x,camera.position.z-p.z);
      this.head.rotation.z = reduced ? 0 : -0.12 + 0.44*smooth(t,1.1,1.48);
      alpha = smooth(t,0,0.52) * (1-smooth(t,5.68,6.5)) * (reduced ? 0.65 : 0.94);
    }
    for (const [i,arm] of this.arms.entries()) {
      arm.rotation.x = close ? -1.36*smooth(t,0.1,0.36) : 0;
      arm.rotation.z = (i ? 1 : -1) * (close ? 0.32 : reduced ? 0 : 0.055*Math.sin(t*2+i));
    }
    this.dark.opacity = this.bone.opacity = this.eyes.opacity = this.teeth.opacity = alpha;
    this.root.visible = alpha > 0.01;
  }
}
