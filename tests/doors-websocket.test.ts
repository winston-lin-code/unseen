import { expect, it } from 'vitest';
import { once } from 'node:events';
import WebSocket from 'ws';
import { DOOR_PROTOCOL } from '../shared/protocol';
import { aimDoor, doorsFor, mapWithDoors } from '../shared/doors';
import { HANG_GUARD_MS, player, startRound, startServer, walk } from './support/live-server';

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

it('keeps browser tabs without door support out of rooms with solid doors',async()=>{
  const server=await startServer('Door compatibility');
  const sockets:WebSocket[]=[];
  try {
    const connect=async(query:string)=>{
      const socket=new WebSocket(server.url+query,{origin:'https://playtest.example'});
      sockets.push(socket);
      await once(socket,'open');
      return socket;
    };
    const send=async(socket:WebSocket,request:object)=>{
      const reply=once(socket,'message');
      socket.send(JSON.stringify(request));
      return JSON.parse((await reply)[0].toString());
    };
    const stale=await connect('?z=1');
    const previous=await connect('?doors=2');
    expect(await send(previous,{type:'create',name:'Old layout'}))
      .toMatchObject({type:'error',text:expect.stringMatching(/Refresh.*scenery/)});
    expect(await send(stale,{type:'create',name:'Old tab'}))
      .toMatchObject({type:'error',text:expect.stringMatching(/Refresh.*doors/)});
    const host=await connect('?doors='+DOOR_PROTOCOL);
    expect(await send(host,{type:'create',name:'Host'})).toMatchObject({type:'welcome'});
    let room;
    do {
      room=JSON.parse((await once(host,'message'))[0].toString()).snapshot;
    } while(!room);
    expect(room.doors).toMatch(/^c+$/);
    expect(await send(stale,{type:'join',name:'Old tab',roomCode:room.roomCode}))
      .toMatchObject({type:'error',text:expect.stringMatching(/Refresh/)});
    const guest=await connect('?doors='+DOOR_PROTOCOL+'&z=1');
    expect(await send(guest,{type:'join',name:'Soldier',roomCode:room.roomCode})).toMatchObject({type:'welcome'});
  } finally {
    for(const socket of sockets)socket.terminate();
    await server.stop();
  }
},HANG_GUARD_MS);

it('walks through No. 9 on Hollow Lane in Purge using E without an attack',async()=>{
  const server=await startServer('Hollow Lane doors');
  const sockets:WebSocket[]=[];
  try {
    const mapId='hollow-lane';
    const {host,humans:[soldier],initial}=await startRound(server.url,sockets,'purge',1,{mapId});
    const door=doorsFor(mapId).find(d=>d.box.id==='door-no9-east-north')!;
    const {x,z}=door.box.position;
    // Follow the strip between the hedge and the east side of the house.
    const corner=await walk(host,initial,x+1,-7,0.25);
    const outside=await walk(host,corner,x+1,z,0.25);
    const yaw=Math.PI/2;
    const target=aimDoor(mapWithDoors(mapId,outside.doors),outside.doors,
      {...player(outside,host),rotation:yaw},0,outside.serverTime);
    expect(target?.door.index).toBe(door.index);
    expect(target?.closed).toBe(true);
    host.send({type:'input',forward:0,strafe:0,sprint:false,crouch:false,jump:false,yaw,pitch:0});
    host.send({type:'door',index:door.index});
    const opened=await soldier.next('No. 9 swings inward',s=>s.doors?.[door.index]==='-');
    const inside=await walk(host,opened,x-1,z,0.25);
    expect(player(inside,host).position.x).toBeLessThan(x);
    expect(inside.doors).toBe(opened.doors);
  }finally{
    for(const socket of sockets)socket.terminate();
    await server.stop();
  }
},HANG_GUARD_MS);
