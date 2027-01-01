import { once } from 'node:events';
import type WebSocket from 'ws';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { PlayerState, ServerMessage } from '../shared/protocol';
import { HANG_GUARD_MS, Peer, player, startRound, startServer, ticksFor, type LiveServer } from './support/live-server';

let server: LiveServer;
const sockets: WebSocket[] = [];
beforeAll(async () => { server = await startServer('Stalk tests'); }, HANG_GUARD_MS);
afterEach(() => { for (const s of sockets.splice(0)) s.terminate(); });
afterAll(() => server?.stop());

function messages(peer: Peer) {
  const inbox: Extract<ServerMessage, {type:'stalk'|'dread'}>[] = [];
  peer.socket.on('message', data => {
    const msg: ServerMessage = JSON.parse(data.toString());
    if (msg.type === 'stalk' || msg.type === 'dread') inbox.push(msg);
  });
  return inbox;
}

function aim(peer: Peer, at: PlayerState, pitch = 0) {
  const p = player(peer.latest!, peer).position;
  peer.send({type:'input',forward:0,strafe:0,jump:false,crouch:false,sprint:false,
    yaw:Math.atan2(p.x-at.position.x, p.z-at.position.z),pitch});
}

it('lets the Unseen practice the full reveal on a paused bot and the bot reacts on resume', async () => {
  const host = new Peer(server.url,'Observer');
  sockets.push(host.socket);
  await once(host.socket,'open');
  const inbox = messages(host);
  host.send({type:'create',name:host.name});
  host.send({type:'setMode',mode:'sandbox'});
  host.send({type:'setBots',count:1});
  host.send({type:'startRound'});
  host.send({type:'pauseBots',paused:true});
  const first = await host.next('practice',s=>s.phase==='playing' && !!s.botsPaused);
  const bot = first.players.find(p=>p.bot)!;
  aim(host,bot);
  host.socket.send(JSON.stringify({type:'stalk',seconds:15,kind:'reveal',targetId:bot.id}));
  const charged = await host.next('full charge',()=>inbox.some(m=>m.type==='stalk' && m.seconds===15),ticksFor(23000));
  expect(inbox.every(m=>m.type==='stalk' && m.targetId===bot.id && m.readyAt===0)).toBe(true);
  expect(charged.serverTime-first.serverTime).toBeGreaterThanOrEqual(14900);
  expect(inbox.length).toBeLessThanOrEqual(61);
  host.send({type:'stalk'});
  host.send({type:'stalk'});
  host.send({type:'pauseBots',paused:false});
  const moved = await host.next('bot fleeing',s=>s.players.find(p=>p.bot)!.lastInputAt>charged.serverTime);
  const runner = moved.players.find(p=>p.bot)!;
  const distance = (p: PlayerState) => Math.hypot(p.position.x-player(first,host).position.x,p.position.z-player(first,host).position.z);
  expect(distance(runner)).toBeGreaterThan(distance(bot));
  expect(runner.health).toBe(bot.health);
  expect(inbox.filter(m=>m.type==='stalk' && m.readyAt>charged.serverTime)).toHaveLength(1);
  expect(JSON.stringify(moved)).not.toMatch(/stalk|dread/);
  host.send({type:'restartRound'});
  await host.next('lobby',s=>s.phase==='lobby');
  inbox.length=0;
  host.send({type:'startRound'});
  host.send({type:'pauseBots',paused:true});
  const restart = await host.next('new round',s=>s.phase==='playing' && !!s.botsPaused);
  aim(host,restart.players.find(p=>p.bot)!);
  await host.next('new meter',()=>inbox.some(m=>m.type==='stalk' && m.seconds===0.25 && !m.readyAt));
  host.send({type:'ability',ability:'attack'});
  await host.next('attack clears charge',()=>{ const m=inbox.at(-1); return m?.type==='stalk' && m.seconds===0; });
}, HANG_GUARD_MS);

it('sends only the prey the cues, rechecks aim at cast time and resets on role handoff', async () => {
  const { host, humans:[caster, victim], initial } = await startRound(server.url,sockets,'sandbox',2);
  const [witness, mine, theirs] = [host,caster,victim].map(messages);
  const target = player(initial,victim);
  host.send({type:'setRole',targetId:player(initial,caster).id,role:'entity'});
  await caster.next('role switch',s=>player(s,caster).role==='entity');
  aim(caster,target);
  victim.send({type:'stalk'});
  await caster.next('charged',()=>mine.some(m=>m.type==='stalk' && m.seconds>=10),ticksFor(18000));
  aim(caster,target,1.3);
  caster.send({type:'stalk'});
  await victim.settled(caster);
  expect(theirs.map(m=>m.type==='dread' && m.kind)).toEqual(['trail',expect.stringMatching(/^(environment|darkness|map)$/)]);
  aim(caster,target);
  await caster.after(300);
  caster.send({type:'stalk'});
  await victim.next('the false teammate',()=>theirs.length===3);
  expect(theirs[2]).toEqual({type:'dread',kind:'double',sourceId:player(initial,host).id});
  expect(mine.every(m=>m.type==='stalk')).toBe(true);
  expect(witness).toEqual([]);
  host.send({type:'setRole',targetId:player(initial,host).id,role:'entity'});
  await caster.next('handoff',s=>player(s,caster).role==='human');
  caster.send({type:'stalk'});
  await victim.settled(caster);
  expect(theirs).toHaveLength(3);
}, HANG_GUARD_MS);
