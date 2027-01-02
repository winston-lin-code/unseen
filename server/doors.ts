import { sightClear } from '../shared/wave3Rules.js';
import { aimDoor, doorsFor, inDoorway, mapWithDoors, type Door } from '../shared/doors.js';
import type { MapId, PlayerState, PropState } from '../shared/protocol.js';

/** Each room gets a fresh set at round start. The navigation grid stays open so bots plan through doors. */
export class RoundDoors {
  private slamReadyAt=0;
  private readonly ready: number[] = [];
  state: string;
  map: ReturnType<typeof mapWithDoors>;

  constructor(private readonly id: MapId) {
    this.state = 'c'.repeat(doorsFor(id).length);
    this.map = mapWithDoors(id, this.state);
  }

  private change(door: Door, next: string, now: number) {
    const i = door.index;
    this.state = this.state.slice(0,i) + next + this.state.slice(i+1);
    this.map = mapWithDoors(this.id,this.state);
    this.ready[i] = now + 650;
  }

  swing(player: PlayerState, pitch: number, now: number, index: number, players: Iterable<PlayerState>, props: PropState[]) {
    const hit = aimDoor(this.map,this.state,player,pitch,now);
    if (!hit || hit.door.index !== index || now < (this.ready[index] ?? 0)) return;
    const {door,closed} = hit;
    let slam=false;
    if (!closed) {
      if (player.bot) return;
      for (const p of players) {
        if ((p.alive || p.downedAt !== undefined) && inDoorway(door,p.position)) return 'blocked';
        if (now<this.slamReadyAt || player.role!=='human' || p.role!=='entity' || !p.alive) continue;
        // Commit only after every obstruction is checked. Never trap a body in the panels.
        const {normal,along,box}=door;
        const depth=p.position[normal]-box.position[normal];
        if (depth*(player.position[normal]-box.position[normal])>=0 || Math.abs(depth)>2.4 ||
            Math.abs(p.position[along]-box.position[along])>box.size[along]/2 ||
            Math.abs(p.position.y-player.position.y)>1.6) continue;
        slam=sightClear(this.map,{...player.position,y:player.position.y+1.5},p.position,p.crouching);
      }
      if (props.some(p=>!p.carrierId && inDoorway(door,p.position,0.26))) return 'blocked';
    }
    const away = player.position[door.normal] < door.box.position[door.normal] ? '+' : '-';
    this.change(door,closed ? away : 'c',now);
    if (slam) { this.slamReadyAt=now+7000; return 'slammed'; }
    return 'swung';
  }

  smash(player: PlayerState, pitch: number, now: number) {
    const hit = aimDoor(this.map,this.state,player,pitch,now);
    if (hit?.smash) this.change(hit.door,'x',now);
  }
}
