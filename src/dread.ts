import type { DreadKind } from '../shared/stalk';
import type { MapId, PlayerState, RoomSnapshot } from '../shared/protocol';
import { STALK_CAST_SECONDS, STALK_REVEAL_SECONDS } from '../shared/stalk';

export type Scare = DreadKind | 'photo';
export const previewNames: Record<Scare,string> = {
  map:'Map encounter', environment:'The room moves', trail:'Extra footsteps', locker:'Locker breathing',
  darkness:'Approaching darkness', silence:'Sudden silence', mirror:'Late reflection',
  double:'False friend', ceiling:'Look up', photo:'Haunted photograph', reveal:'Stalk reveal',
};
export const previews = Object.keys(previewNames) as Scare[];
export const locations:Record<MapId,string>={
  'starfall-galleria':'Closing time', 'grand-aspen':'Occupied room', 'merriweather-pier':'Last ride',
  'hollow-lane':'Upstairs window', 'orpheum-theatre':'Live projection', 'halcyon-ferry':'Under the hull',
  'ashgrove-manor':'Empty halls', 'sterling-house':'After hours', 'research-facility':'Containment breach',
};
export type StalkProgress = {targetId?:string; seconds:number; readyAt:number};

export function stalkHint(state:StalkProgress, name:string|undefined, now:number){
  if (state.readyAt > now) return 'Stalk recovers in '+Math.ceil((state.readyAt-now)/1000)+'s';
  if (!name) return '';
  if (state.seconds >= STALK_REVEAL_SECONDS) return name+' · T Reveal';
  if (state.seconds >= STALK_CAST_SECONDS) return name+' · T Hallucinate · Reveal in '+Math.ceil(STALK_REVEAL_SECONDS-state.seconds)+'s';
  return 'Stalking '+name+' · T in '+Math.ceil(STALK_CAST_SECONDS-state.seconds)+'s';
}

export interface Surroundings { map:boolean; environment:boolean; locker:boolean; mirror:boolean; lights:boolean; overhead:boolean }
/** Ambient scares only consult the survivor and the scenery. Never signal where the real Unseen is. */
export class ScareDirector {
  private next = 0;
  private quietUntil = 0;
  private last?:Scare;
  private movingSince = 0;
  private stoppedAt = 0;
  private previous?: {x:number;z:number};
  private photoAt = 0;
  private checkAt = 0;
  constructor(private readonly random = Math.random) {}
  reset() {
    this.next=this.quietUntil=this.movingSince=this.stoppedAt=this.photoAt=this.checkAt=0;
    this.previous=undefined;
    this.last=undefined;
  }
  reserve(now:number, kind?:Scare) {
    this.quietUntil=now+9000;
    this.next=now+22000+this.random()*26000;
    this.last=kind;
    this.stoppedAt=0;
  }
  hauntPhoto(now:number, caught:boolean, self:boolean) {
    if(caught || !self || now<this.quietUntil || now<this.photoAt || this.random()>=.33)return false;
    this.photoAt=now+60000;
    this.reserve(now,'photo');
    return true;
  }
  tick(room:RoomSnapshot, me:PlayerState, now:number, fear:number, surroundings:()=>Surroundings):DreadKind|undefined {
    if(!me.alive || me.role!=='human' || room.phase!=='playing' || room.mode==='sandbox')return;
    if(!this.next)this.next=now+17000+this.random()*17000;
    const {x,z}=me.position;
    if(this.previous&&Math.hypot(x-this.previous.x,z-this.previous.z)>.016){
      this.movingSince ||= now;
      this.stoppedAt=0;
    }else if(this.movingSince){
      if(now-this.movingSince>1600)this.stoppedAt=now;
      this.movingSince=0;
    }
    this.previous={x,z};
    if(now<this.next || now<this.checkAt || me.channel || me.knockedUntil && me.knockedUntil>room.serverTime)return;
    this.checkAt=now+240;
    const near=surroundings();
    const choices:DreadKind[]=[];
    if(near.mirror) choices.push('mirror');
    if(near.map) choices.push('map');
    if(near.locker) choices.push('locker');
    if(this.stoppedAt && now-this.stoppedAt<600) choices.push('trail');
    if(near.environment) choices.push('environment');
    // Leave time for a contextual encounter before falling back to less specific ones.
    if(now>this.next+6500) {
      if(near.lights) choices.push('darkness');
      if(near.overhead) choices.push('ceiling');
      if(room.mode!=='purge' && fear>.35 && room.players.some(p=>p.role==='human' && p.alive && p.id!==me.id)) choices.push('double');
      choices.push('silence');
    }
    // A second lull cannot follow a first. Wait for a new opportunity in an empty space.
    const available=choices.filter(k=>k!==this.last);
    if(!available.length)return;
    const chosen=available[Math.floor(this.random()*available.length)];
    this.reserve(now,chosen);
    return chosen;
  }
}
