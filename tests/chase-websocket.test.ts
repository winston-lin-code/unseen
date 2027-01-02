import { expect, it } from 'vitest';
import type WebSocket from 'ws';
import { HANG_GUARD_MS, player, startRound, startServer, walk } from './support/live-server';

it('lets a survivor leave a false trail, sprint away and slam a door on a disguised pursuer', async()=>{
  const server=await startServer('Chase test');
  const sockets:WebSocket[]=[];
  try {
    const {host,humans:[runner],initial}=await startRound(server.url,sockets,'purge',1,{failOnError:true});
    const face=(yaw:number)=>({type:'input',forward:0,strafe:0,sprint:false,crouch:false,jump:false,yaw,pitch:0});
    runner.send(face(0));
    runner.send({type:'interact',action:'grab'});
    runner.send({type:'interact',action:'throw'});
    const bait=await host.next('thrown lure',s=>s.noises.some(n=>n.stride && !n.sourceId));
    const first=bait.noises.find(n=>n.stride)!;
    expect(first.position.z).toBeLessThan(player(initial,runner).position.z);
    await host.next('lure moves',s=>s.noises.some(n=>n.stride && n.id!==first.id && Math.hypot(n.position.z-first.position.z,n.position.x-first.position.x)>0.4));
    const moving=walk(runner,bait,16.5,10.6,0.3);
    const sprint=await host.next('real footsteps',s=>s.noises.some(n=>n.stride && n.sourceId===player(initial,runner).id));
    expect(sprint.noises.find(n=>n.sourceId===player(initial,runner).id)?.kind).toBe('footsteps');
    await moving;
    runner.send(face(Math.PI));
    runner.send({type:'door',index:1});
    const open=await host.next('open',s=>s.doors?.[1]==='+');
    await walk(host,open,16.5,13.4,0.25);
    host.send({type:'disguise'});
    await runner.next('disguise',s=>!!player(s,host).disguise);
    await runner.after(700);
    runner.send({type:'door',index:1});
    const slam=await host.next('slam',s=>s.doors==='cc' && !!player(s,host).staggerUntil);
    expect(player(slam,host).disguise).toBeUndefined();
    expect(player(slam,host).revealUntil).toBeGreaterThan(slam.serverTime);
    host.send(face(0));
    host.send({type:'ability',ability:'attack'});
    expect((await runner.settled(host)).doors).toBe('cc');
    await host.after(1100);
    host.send({type:'ability',ability:'attack'});
    await runner.next('counter by smashing',s=>s.doors==='cx');
    const highlights:string[]=[];
    runner.socket.on('message',data=>{
      const msg=JSON.parse(data.toString());
      if(msg.type==='reel')for(const moment of msg.reel.moments)highlights.push(moment.kind);
    });
    host.send({type:'restartRound'});
    const reset=await runner.next('reset',s=>s.phase==='lobby');
    expect(highlights).toContain('slam');
    expect(reset.doors).toBe('cc');
    expect(reset.noises.some(n=>n.stride)).toBe(false);
    expect(player(reset,host).staggerUntil).toBeUndefined();
  }finally{
    for(const socket of sockets)socket.terminate();
    await server.stop();
  }
},HANG_GUARD_MS);
