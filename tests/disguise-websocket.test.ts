import { once } from 'node:events';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type WebSocket from 'ws';
import { DISGUISE_BREAK_MS, DISGUISE_COOLDOWN_MS, DISGUISE_DURATION_MS } from '../shared/disguise';
import { HANG_GUARD_MS, Peer, player, startRound, startServer, walk, type LiveServer } from './support/live-server';

let server: LiveServer;
const sockets: WebSocket[] = [];
beforeAll(async () => { server = await startServer('Disguise server'); }, HANG_GUARD_MS);
afterEach(() => { for (const s of sockets.splice(0)) s.terminate(); });
afterAll(() => server?.stop());

const disguise = { type:'disguise' } as const;
const attack = { type:'ability',ability:'attack' } as const;

it('copies a living target without changing roles, warns before damage and cannot immediately reapply', async () => {
  const { host, humans:[hunter,victim], initial } = await startRound(server.url,sockets,'sandbox',2,{health:100});
  const original = player(initial,victim);
  const id = player(initial,hunter).id;
  await walk(hunter,initial,original.position.x,original.position.z,1.8);
  host.send({type:'setRole',targetId:id,role:'entity'});
  const room = await hunter.next('handoff',s=>player(s,hunter).role==='entity');
  const p = player(room,hunter).position;
  hunter.send({type:'input',forward:0,strafe:0,jump:false,crouch:false,sprint:false,
    yaw:Math.atan2(p.x-original.position.x,p.z-original.position.z)});
  victim.send(disguise);
  await hunter.settled(victim);
  hunter.socket.send(JSON.stringify({...disguise,sourceId:player(initial,host).id,until:Number.MAX_SAFE_INTEGER}));
  const seen = await victim.next('copy visible',s=>!!player(s,hunter).disguise);
  const copy = player(seen,hunter);
  expect(copy).toMatchObject({role:'entity',id,name:hunter.name,disguise:{sourceId:original.id}});
  expect(copy.disguiseReadyAt! - copy.disguise!.until).toBe(DISGUISE_COOLDOWN_MS-DISGUISE_DURATION_MS);
  expect(copy.disguise!.until-seen.serverTime).toBeLessThanOrEqual(DISGUISE_DURATION_MS);
  expect(player(seen,victim).disguise).toBeUndefined();
  hunter.send(attack);
  hunter.send(attack);
  hunter.send(disguise);
  const broken = await victim.settled(hunter);
  expect(player(broken,hunter).disguise).toBeUndefined();
  expect(player(broken,hunter).disguiseReadyAt).toBe(copy.disguiseReadyAt);
  expect(player(broken,victim).health).toBe(100);
  expect(player(broken,hunter).revealUntil).toBeGreaterThanOrEqual(seen.serverTime+DISGUISE_BREAK_MS);
  await hunter.at(player(broken,hunter).revealUntil);
  hunter.send(attack);
  await victim.next('normal attacks resume',s=>player(s,victim).health<100);
}, HANG_GUARD_MS);

it('works in solo Sandbox, copies a bot, and clears on toggle, restart, leap and role change', async () => {
  const host = new Peer(server.url,'Observer');
  sockets.push(host.socket);
  await once(host.socket,'open');
  host.send({type:'create',name:host.name});
  host.send({type:'setMode',mode:'sandbox'});
  host.send({type:'startRound'});
  host.send(disguise);
  const alone = await host.next('solo',s=>!!player(s,host).disguise);
  expect(player(alone,host).disguise?.sourceId).toBe(player(alone,host).id);
  host.send(disguise);
  expect(player(await host.settled(host),host).disguise).toBeUndefined();
  for (const end of ['leap','handoff']) {
    host.send({type:'restartRound'});
    const lobby = await host.next('reset',s=>s.phase==='lobby');
    expect(player(lobby,host).disguiseReadyAt).toBeUndefined();
    host.send({type:'setBots',count:1});
    host.send({type:'startRound'});
    host.send({type:'pauseBots',paused:true});
    host.send(disguise);
    const copy = await host.next('bot disguise',s=>!!player(s,host).disguise);
    const bot = copy.players.find(p=>p.bot)!;
    expect(player(copy,host).disguise!.sourceId).toBe(bot.id);
    if (end==='leap') host.send({type:'input',forward:0,strafe:0,jump:true,crouch:false,sprint:false,yaw:0,pitch:.3});
    else host.send({type:'setRole',targetId:bot.id,role:'entity'});
    await host.next(end,s=>!player(s,host).disguise);
  }
}, HANG_GUARD_MS);

it('strips the copy on a flare, prevents a marked disguise and drops a disconnected source', async () => {
  const {host,humans:[hunter,source],initial}=await startRound(server.url,sockets,'sandbox',2);
  host.send({type:'setRole',targetId:player(initial,hunter).id,role:'entity'});
  await hunter.next('switch',s=>player(s,hunter).role==='entity');
  hunter.send(disguise);
  await source.next('copy',s=>player(s,hunter).disguise?.sourceId===player(initial,source).id);
  source.send({type:'ability',ability:'flare'});
  const stripped=await hunter.next('flare',s=>player(s,hunter).markedUntil>s.serverTime);
  expect(player(stripped,hunter).disguise).toBeUndefined();
  host.send({type:'restartRound'});
  host.send({type:'setRole',targetId:player(initial,host).id,role:'entity'});
  host.send({type:'startRound'});
  host.send({type:'setRole',targetId:player(initial,hunter).id,role:'entity'});
  await hunter.next('fresh',s=>s.phase==='playing' && player(s,hunter).role==='entity' && !player(s,hunter).disguiseReadyAt);
  source.send({type:'ability',ability:'flare'});
  // Flares retain a cross-round cooldown, so test the marked restriction via the Unseen's own reveal too.
  hunter.send({type:'ability',ability:'reveal'});
  hunter.send(disguise);
  const revealed=await hunter.settled(hunter);
  expect(player(revealed,hunter).revealUntil).toBeGreaterThan(revealed.serverTime);
  expect(player(revealed,hunter).disguise).toBeUndefined();
  await hunter.at(Math.max(player(revealed,hunter).markedUntil,player(revealed,hunter).revealUntil));
  hunter.send(disguise);
  await hunter.next('copy after reveal',s=>player(s,hunter).disguise?.sourceId===player(s,source).id);
  source.socket.close();
  await hunter.next('source gone',s=>s.players.length===2 && !player(s,hunter).disguise);
},HANG_GUARD_MS);
