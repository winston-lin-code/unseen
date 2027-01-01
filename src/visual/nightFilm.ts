import * as THREE from 'three';
import { walkableAlong } from '../../shared/features';
import { sightClear } from '../../shared/wave3Rules';
import { groundAt } from '../../shared/maps/mapRules';
import type { GrayboxMap } from '../../shared/maps/types';
import type { PlayerState } from '../../shared/protocol';
import { Kit } from './placeDressing';

/** A second lens follows the audience. Only the set and human stand-ins enter the shot.
 * No screen readback, identity tags, enemy positions or recursive screen captures. */
export class NightFilm {
  private readonly target = new THREE.WebGLRenderTarget(320,96);
  private readonly eye = new THREE.PerspectiveCamera(42,320/96,.05,50);
  private readonly cast = new THREE.Group();
  private readonly stage = new THREE.Scene();
  private readonly negative = new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide});
  private readonly delta = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private last = -1;
  readonly picture = new THREE.Mesh(new THREE.PlaneGeometry(13,3.9),new THREE.ShaderMaterial({
    uniforms:{film:{value:this.target.texture}, clock:{value:0}},
    vertexShader:`varying vec2 v; void main(){v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`
      varying vec2 v; uniform sampler2D film; uniform float clock;
      void main(){
        float grain=fract(sin(dot(floor(v*vec2(320.,96.)),vec2(12.98,78.23))+floor(clock*7.))*43758.5);
        float value=dot(texture2D(film,v).rgb,vec3(.3,.59,.11));
        float edge=1.-.86*dot(v-.5,v-.5);
        float luma=(.07+sqrt(max(0.,value))*.84+grain*.04)*edge*(.93+.07*sin(v.y*623.));
        gl_FragColor=vec4(vec3(.88,.97,1.)*luma,1.);
        #include <colorspace_fragment>
      }`
  }));

  constructor(set:THREE.Group, private map:GrayboxMap,
              private renderer?:THREE.WebGLRenderer) {
    this.picture.name='the-last-show';
    const k=new Kit();
    k.ball(.14,0xb78b6a,0,1.64,0,0,1,1.2,1.1);
    k.ball(.15,0x231b18,0,1.71,.023,0,1,.86,1.07);
    k.tube(.25,.18,.62,0x34404a,0,1.15,0);
    for (const s of [-1,1]) {
      k.tube(.09,.073,.85,0x191d29,s*.11,.44,0);
      k.tube(.082,.057,.63,0x34404a,s*.26,1.18,-.15,9,.45);
      k.box(.05,.08,.03,0xb09560,s*.16,1.34,.19);
    }
    k.box(.28,.38,.18,0x222d35,0,1.2,.165);
    k.box(.22,.03,.015,0xccc9a2,0,1.29,.26,0,0,0,.65);
    this.cast.add(k.build('negative'));
    // Whitelist static geometry only. Never traverse the live scene, whose shadows,
    // particles, flashlights or camera overlays could give someone away.
    this.stage.fog=new THREE.Fog(0x282935,2,15);
    for (const part of set.children) {
      if (!(part instanceof THREE.Mesh) || !/^(box:|floor:|ceiling$)/.test(part.name)) continue;
      const mesh=new THREE.Mesh(part.geometry,this.negative);
      mesh.name=part.name;
      this.stage.add(mesh);
    }
    this.stage.add(this.cast,new THREE.HemisphereLight(0xfff3da,0x858fb0,2.2));
  }

  expose(camera:THREE.PerspectiveCamera,t:number,players:readonly PlayerState[],reduced:boolean) {
    if (!this.renderer || t-this.last < (reduced?.35:.145)) return;
    this.last=t;
    this.picture.material.uniforms.clock.value=t;
    camera.getWorldDirection(this.forward); this.forward.y=0; this.forward.normalize();
    const origin=camera.position;
    const rear=walkableAlong(this.map,origin,this.forward.negate(),3.5);
    this.eye.position.set(rear.x,origin.y+.45,rear.z);
    // In a tight row, raise the camera above a seat to keep the shoulders in frame.
    if (this.eye.position.distanceToSquared(origin)<3) {
      this.eye.position.copy(origin).addScaledVector(this.forward,2.4);
      this.eye.position.y+=1.35;
    }
    this.eye.lookAt(origin.x,origin.y-.62,origin.z);
    const viewer=this.cast.children[0];
    viewer.position.copy(origin);
    viewer.position.y=groundAt(this.map,origin.x,origin.z);
    viewer.scale.y=origin.y-viewer.position.y<1.2 ? .64 : 1;
    viewer.rotation.y=Math.atan2(this.forward.x,this.forward.z);
    let count=1;
    // Only already visible, nearby companions. Never show a player behind the
    // viewer, through a wall, or outside the actual camera frustum.
    camera.updateMatrixWorld();
    for (const p of players) {
      if (p.role!=='human'||!p.alive||p.echo) continue;
      const delta=this.delta.copy(p.position);
      delta.y+=p.crouching?.95:1.7;
      const range=delta.distanceToSquared(origin);
      if (range<1.44 || range>64 || delta.sub(origin).dot(this.forward)>=0) continue;
      delta.add(origin).project(camera);
      if (Math.max(Math.abs(delta.x),Math.abs(delta.y),Math.abs(delta.z))>1 ||
          !sightClear(this.map,origin,p.position,p.crouching)) continue;
      if (count===this.cast.children.length) this.cast.add(viewer.clone());
      const actor=this.cast.children[count++];
      actor.visible=true;
      actor.position.copy(p.position);
      actor.rotation.y=p.rotation;
      actor.scale.y=p.crouching?.64:1;
    }
    for (let i=count;i<this.cast.children.length;i++) this.cast.children[i].visible=false;
    const target=this.renderer.getRenderTarget();
    try {
      this.renderer.setRenderTarget(this.target);
      this.renderer.render(this.stage,this.eye);
    } finally {
      this.renderer.setRenderTarget(target);
    }
  }

  dispose() {
    this.target.dispose();
    this.negative.dispose();
    this.stage.clear();
    // Clones share materials and geometry. The owning vignette disposes of the screen itself.
    this.cast.children[0].traverse(o=>{
      if (o instanceof THREE.Mesh) { o.geometry.dispose(); o.material.dispose(); }
    });
  }
}
