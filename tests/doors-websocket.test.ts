import { expect, it } from 'vitest';
import type WebSocket from 'ws';
import { HANG_GUARD_MS, startRound, startServer, walk } from './support/live-server';

it('replicates a remote swing, close, smash and restart to a second player',async()=>{
  const server=await startServer('Door test');
  const sockets:WebSocket[]=[];
  try {
    const {host,humans:[human],initial}=await startRound(server.url,sockets,'sandbox',1);
    expect(initial.doors).toBe('cc');
    human.send({type:'door',index:1});
    expect((await host.settled(human)).doors).toBe('cc');
    const face={type:'input',forward:0,strafe:0,sprint:false,crouch:false,jump:false,yaw:0,pitch:0};
    host.send(face);
    host.send({type:'door',index:1});
    await human.next('swing',s=>s.doors==='c-');
    await host.after(700);
    host.send({type:'door',index:1});
    const closed=await host.next('close',s=>s.doors==='cc');
    await walk(host,closed,16.5,13.7,0.28);
    host.send(face);
    host.send({type:'ability',ability:'attack'});
    await human.next('smash',s=>s.doors==='cx');
    host.send({type:'restartRound'});
    await human.next('reset',s=>s.phase==='lobby' && s.doors==='cc');
    host.send({type:'startRound'});
    await human.next('fresh round',s=>s.phase==='playing' && s.doors==='cc');
  }finally{
    for(const socket of sockets)socket.close();
    await server.stop();
  }
},HANG_GUARD_MS);
