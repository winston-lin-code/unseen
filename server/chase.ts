import { walkableAlong } from '../shared/features.js';
import { groundAt } from '../shared/maps/mapRules.js';
import type { GrayboxMap } from '../shared/maps/types.js';
import type { NoiseState, PlayerState, PropState, Vec3 } from '../shared/protocol.js';

// A ring is a sound at a fixed point, never a marker attached to a moving player.
const STRIDE = 3;
const INTERVAL = 510;
interface Trail { owner: PlayerState; position: Vec3; direction: Vec3; next: number; left: number }

export class ChaseSounds {
  private runners = new WeakMap<PlayerState, { distance:number; last:number }>();
  private throws = new WeakMap<PropState,PlayerState>();
  private trails: Trail[] = [];
  private sequence = 0;

  private pulse(position: Vec3, now: number, sourceId?: string): NoiseState {
    return {id:`step-${now}-${++this.sequence}`, kind:'footsteps', stride:true,
      position:{...position}, sourceId, expiresAt:now+800};
  }

  // Count actual travel, including bots. Leaning on a wall with Shift down makes no noise.
  run(player: PlayerState, distance: number, sprinting: boolean, now: number) {
    if (!sprinting || !player.alive || player.role!=='human' || player.crouching) {
      this.runners.delete(player);
      return;
    }
    if (distance<=0) return;
    let runner=this.runners.get(player);
    if (!runner || now-runner.last>450) {
      runner={distance:0,last:now};
      this.runners.set(player,runner);
    }
    runner.last=now;
    runner.distance+=distance;
    if (runner.distance<STRIDE) return;
    runner.distance%=STRIDE;
    return this.pulse(player.position,now,player.id);
  }

  thrown(prop: PropState, owner: PlayerState) { this.throws.set(prop,owner); }
  cancel(prop: PropState) { this.throws.delete(prop); }

  impact(prop: PropState, velocity: Vec3, now: number) {
    const owner=this.throws.get(prop);
    if (!owner) return;
    this.throws.delete(prop);
    // A second throw redirects the bluff instead of stacking extra runners.
    this.trails=this.trails.filter(t=>t.owner!==owner);
    this.trails.push({owner,position:{...prop.position},direction:{...velocity},next:now+180,left:3});
    return owner.id;
  }

  tick(map: GrayboxMap, noises: NoiseState[], now: number, hush: boolean) {
    if (hush) { this.trails.length=0; return; }
    for (let i=this.trails.length-1;i>=0;i--) {
      const trail=this.trails[i];
      if (now<trail.next) continue;
      const p=trail.position;
      p.y=groundAt(map,p.x,p.z);
      noises.push(this.pulse(p,now));
      if (--trail.left===0) { this.trails.splice(i,1); continue; }
      // Follow the throw, turning along a wall if the straight route is blocked.
      const {x,z}=trail.direction;
      const turns=[trail.direction,{x:-z,y:0,z:x},{x:z,y:0,z:-x}];
      let best=p, far=0;
      for (const direction of turns) {
        const next=walkableAlong(map,p,direction,STRIDE);
        const d=Math.hypot(next.x-p.x,next.z-p.z);
        if (d>far) { best=next; far=d; trail.direction=direction; }
        if (d>=STRIDE-0.01) break;
      }
      trail.position=best;
      trail.next=now+INTERVAL;
    }
  }
}
