import { once } from 'node:events';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { HANG_GUARD_MS, Peer, player, startServer, type LiveServer } from './support/live-server';
import type { RoomSnapshot, ServerMessage } from '../shared/protocol';

let server: LiveServer;
const peers: Peer[] = [];
beforeAll(async () => { server = await startServer('Sandbox practice'); }, HANG_GUARD_MS);
afterAll(async () => { await server.stop(); });
afterEach(() => { for (const peer of peers.splice(0)) peer.socket.close(); });

async function connect(name: string, roomCode?: string) {
  const p = new Peer(server.url, name);
  peers.push(p);
  await once(p.socket, 'open');
  p.send(roomCode ? { type: 'join', name, roomCode } : { type: 'create', name });
  await p.next('joined', s => !!player(s, p));
  return p;
}
const bots = (s: RoomSnapshot) => s.players.filter(p => p.bot);
async function practice() {
  const host = await connect('Host');
  host.send({ type: 'setMode', mode: 'sandbox' });
  host.send({ type: 'setBots', count: 1 });
  await host.next('bot added', s => bots(s).length === 1);
  return host;
}

it('enforces host, lobby, mode and capacity limits, keeps bots out of voice and transfers host to a person', async () => {
  const host = await connect('Host');
  host.send({type:'setBots', count: 2});
  expect(bots(await host.after(150))).toHaveLength(0);
  host.send({type:'setMode', mode:'sandbox'});
  for (const count of [8, -1, 2.5, '1']) host.socket.send(JSON.stringify({type:'setBots', count}));
  expect(bots(await host.after(150))).toHaveLength(0);
  host.send({type:'setBots', count: 7});
  const full = await host.next('full', s=>s.players.length===8);
  expect(full.voice?.roster).toHaveLength(1);
  expect(full.voice?.radio).toHaveLength(0);
  host.send({type:'setBots', count: 2});
  await host.next('room for guest', s=>s.players.length===3);
  const guest = await connect('Guest', full.roomCode);
  guest.send({type:'setBots', count:0});
  expect(bots(await guest.after(150))).toHaveLength(2);
  host.send({type:'startRound'});
  await guest.next('playing', s=>s.phase==='playing');
  host.send({type:'setBots', count:0});
  guest.send({type:'pauseBots', paused:true});
  const playing = await guest.after(200);
  expect(playing.botsPaused).toBeFalsy();
  expect(bots(playing)).toHaveLength(2);
  host.socket.close();
  await guest.next('real host', s=>s.hostId===player(s,guest).id);
  guest.send({type:'restartRound'});
  guest.send({type:'setMode',mode:'hunt'});
  expect((await guest.next('bots gone',s=>s.mode==='hunt')).players).toHaveLength(1);
}, HANG_GUARD_MS);

it('moves, freezes, resumes and keeps the bot on restart, then removes the room on last leave', async () => {
  const host = await practice();
  host.send({type:'startRound'});
  const first = await host.next('playing', s=>s.phase==='playing');
  const bot = bots(first)[0];
  expect(bot.role).toBe('human');
  await host.next('movement',s=>bots(s)[0].lastInputAt>0);
  host.send({type:'pauseBots',paused:true});
  const paused = await host.next('paused',s=>!!s.botsPaused);
  expect(bots(paused)[0].position).not.toEqual(bot.position);
  expect(bots(await host.after(400))[0].position).toEqual(bots(paused)[0].position);
  host.send({type:'pauseBots',paused:false});
  await host.next('moving',s=>bots(s)[0].lastInputAt>paused.serverTime);
  host.send({type:'restartRound'});
  const lobby = await host.next('reset',s=>s.phase==='lobby');
  expect(bots(lobby)[0].id).toBe(bot.id);
  host.socket.close();
  await once(host.socket,'close');
  const late = new Peer(server.url, 'Late');
  peers.push(late);
  await once(late.socket,'open');
  late.send({type:'join',name:'Late',roomCode:first.roomCode});
  const [data] = await once(late.socket, 'message');
  expect(JSON.parse(data.toString())).toMatchObject({type:'error',text:'Room not found'});
}, HANG_GUARD_MS);

it('lets the player practice as a human against an Unseen that haunts and strikes', async () => {
  const host = await practice();
  const messages: ServerMessage[] = [];
  host.socket.on('message', d=>messages.push(JSON.parse(d.toString())));
  host.send({type:'setRole',targetId:bots(host.latest!)[0].id,role:'entity'});
  host.send({type:'startRound'});
  const s = await host.next('under attack', s=>s.phase==='playing' && player(s,host).health<100, 280);
  expect(bots(s)[0].role).toBe('entity');
  expect(messages.some(m=>m.type==='phantom' && m.phantom.kind==='apparition')).toBe(true);
  host.send({type:'restartRound'});
  host.send({type:'setBots',count:0});
  const alone = await host.next('back to solo', s=>s.players.length===1);
  expect(player(alone,host).role).toBe('entity');
}, HANG_GUARD_MS);
