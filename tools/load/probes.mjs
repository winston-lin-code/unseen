/**
 * Robustness probes. Each one starts its own local server (127.0.0.1:8131), attacks it, and prints
 * PASS or FAIL with what was measured. A FAIL describes server behaviour; nothing here is a unit test.
 *
 *   node tools/load/probes.mjs [name ...]      run all probes, or only the named ones
 *   node tools/load/probes.mjs --root <dir>    probe another checkout of the server
 */
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { Client, PORT, makeRoom, quantile, sleep, startServer } from './harness.mjs';

const argv = process.argv.slice(2);
const rootAt = argv.indexOf('--root');
const root = rootAt >= 0 ? argv.splice(rootAt, 2)[1] : undefined;
const HUMAN_SPRINT = 5.4;
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const find = (c, id) => c.snapshot.players.find(p => p.id === id);

async function walkTo(c, x, z, tolerance = 0.5) {
  for (let i = 0; i < 400; i++) {
    const p = c.me.position, dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
    if (d <= tolerance) return;
    c.input({ forward: Math.min(1, d / 0.3), sprint: true, yaw: Math.atan2(-dx, -dz) });
    await sleep(50);
  }
  throw new Error(`${c.name} could not reach ${x},${z}`);
}
/** Is the room still ticking, and does the server still accept new rooms? */
async function healthy(server, client) {
  if (!server.alive) return false;
  const before = client.snapshots;
  await sleep(400);
  const fresh = await makeRoom(server.url, 1);
  fresh.host.ws.terminate();
  return client.snapshots > before + 2;
}
/** Raw TCP client, for frames the ws library refuses to send. */
async function rawFrame(bytes) {
  const socket = net.connect(PORT, '127.0.0.1');
  socket.on('error', () => {});
  await new Promise(r => socket.once('connect', r));
  socket.write(`GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
  await new Promise(r => socket.once('data', r));
  socket.write(bytes);
  await sleep(300);
  socket.destroy();
}
/** Room on the compact layout with a downed soldier/human next to the Unseen. */
async function downedRoom(server, mode, size = 3) {
  const room = await makeRoom(server.url, size, { mode, settings: { humanHealth: 25 }, mapId: 'research-facility' });
  await room.start();
  const [entity, ...humans] = room.clients;
  await walkTo(entity, 16, 14); await walkTo(entity, -12, 13.5);
  // Approach the nearest human from the far side of the others, so only one is in reach.
  const target = [...humans].sort((a, b) => flat(a.me.position, entity.me.position) - flat(b.me.position, entity.me.position))[0];
  await walkTo(entity, target.me.position.x, target.me.position.z, 1.6);
  entity.send({ type: 'ability', ability: 'attack' });
  await entity.until('a human down', c => !find(c, target.id).alive);
  return { room, entity, humans, target };
}

const compact = { env: { UNSEEN_LAYOUT_SCALE: '1' } };
const crash = (setup) => async server => {
  const { host } = await makeRoom(server.url, 1);
  await setup(server, host);
  await sleep(500);
  if (!server.alive) return [false, `SERVER PROCESS DIED: ${server.output.match(/^\w*Error.*$/m)?.[0] ?? server.output.slice(-200)}`];
  return [await healthy(server, host), 'server alive, room ticking'];
};
const loner = async (server, message) => { const c = new Client(server.url, 'x'); await c.open(); c.send(message); await sleep(200); c.ws.terminate(); };

const probes = {
  'junk-json': [crash(async (s, host) => {
    for (const m of ['', '{', 'null', '42', '[]', '"x"', '{}', '{"type":null}', '{"type":{}}', '{"type":"__proto__"}', '{"__proto__":{"type":"input"}}']) { host.send(m); await loner(s, m); }
    for (const type of ['setRole', 'setMode', 'setMap', 'setSetting', 'setLoadout', 'interact', 'ability', 'fire', 'input', 'voice-signal', 'voice-consent', 'voice-radio', 'voice-mimic', 'voice-mimic-enabled'])
      for (const v of ['null', '{}', '[]', '1e999', '"constructor"']) host.send(`{"type":"${type}","targetId":${v},"role":${v},"mode":${v},"mapId":${v},"key":${v},"value":${v},"tool":${v},"primary":${v},"action":${v},"ability":${v},"weapon":${v},"yaw":${v},"pitch":${v},"viewTime":${v},"forward":${v},"target":${v},"signal":${v},"allow":${v},"active":${v},"slot":${v},"position":${v},"durationMs":${v},"sourceId":${v},"enabled":${v}}`);
  })],
  'unprintable-name': [crash(s => loner(s, '{"type":"create","name":{"toString":1,"valueOf":1}}'))],
  'unprintable-room-code': [crash(s => loner(s, '{"type":"join","name":"x","roomCode":{"toString":1,"valueOf":1}}'))],
  'unprintable-chat': [crash((s, host) => host.send('{"type":"chat","text":{"toString":1,"valueOf":1}}'))],
  'oversized-message': [crash(s => loner(s, JSON.stringify({ type: 'chat', text: 'x'.repeat(70_000) })))],
  'bad-frame': [crash(() => rawFrame(Buffer.from([0xff, 0xff, 0xff, 0xff])))],
  'bad-utf8': [crash(() => rawFrame(Buffer.from([0x81, 0x82, 0, 0, 0, 0, 0xff, 0xfe])))],

  'nan-infinity': [async server => {
    const { host, clients: [, soldier], start } = await makeRoom(server.url, 2, { mode: 'purge' });
    host.send('{"type":"setSetting","key":"roundLength","value":1e999}');
    host.send('{"type":"setSetting","key":"humanHealth","value":-1e999}');
    await start();
    for (const v of ['1e999', '-1e999', 'null', '"9"', '1e308', '-1e308']) for (const c of [host, soldier]) {
      c.send(`{"type":"input","forward":${v},"strafe":${v},"yaw":${v},"pitch":${v},"sprint":true}`);
      c.send(`{"type":"fire","yaw":${v},"pitch":${v},"viewTime":${v},"weapon":"rifle"}`);
      c.send(`{"type":"voice-mimic","slot":0,"sourceId":"${soldier.id}","position":{"x":${v},"y":${v},"z":${v}},"durationMs":${v}}`);
      await sleep(120);
    }
    const s = host.snapshot;
    const ok = s.players.every(p => [p.position.x, p.position.y, p.position.z, p.rotation, p.health].every(Number.isFinite)) && Number.isFinite(s.settings.roundLength);
    return [ok && await healthy(server, host), 'positions, rotation, health and settings stay finite'];
  }],

  'input-flood-speed': [async server => {
    const { host, clients: [, human], start } = await makeRoom(server.url, 2, { mode: 'sandbox' });
    await start();
    let fastest = 0;
    for (let turn = 0; turn < 6; turn++) {
      const from = { ...find(host, human.id).position }, t0 = host.snapshot.serverTime;
      const end = Date.now() + 600;
      while (Date.now() < end) { for (let i = 0; i < 40; i++) human.input({ forward: 1, strafe: 1, sprint: true, yaw: turn * 1.05 }); await sleep(4); }
      await sleep(60);
      fastest = Math.max(fastest, flat(from, find(host, human.id).position) / ((host.snapshot.serverTime - t0) / 1000));
    }
    return [fastest <= HUMAN_SPRINT * 1.12, `fastest ${fastest.toFixed(2)} m/s against a ${HUMAN_SPRINT} m/s sprint`];
  }],
  'fire-rate': [async server => {
    const { host, clients: [, soldier], start } = await makeRoom(server.url, 2, { mode: 'purge' });
    await start();
    const end = Date.now() + 5000;
    while (Date.now() < end && host.messages.filter(m => m.kind === 'shot').length < 30) {
      // Tighter than timers allow: a cheat would send as fast as the socket drains.
      if (soldier.ws.bufferedAmount < 4096) soldier.send({ type: 'fire', yaw: 1, pitch: 0, viewTime: Date.now(), weapon: 'rifle' });
      await new Promise(r => setImmediate(r));
    }
    const times = soldier.shotTimes;
    const span = times.at(-1) - times[0], rate = (times.length - 1) / span * 1000;
    return [rate <= 1000 / 110 * 1.03, `${times.length} rifle shots at ${rate.toFixed(1)}/s; the 110 ms interval allows ${(1000 / 110).toFixed(1)}/s`];
  }],
  'ability-flood': [async server => {
    const { host, clients: [, human], start } = await makeRoom(server.url, 2, { mode: 'hunt', settings: { humanHealth: 200 } });
    await start();
    const t0 = Date.now();
    while (Date.now() - t0 < 3000) {
      for (const ability of ['attack', 'whisper', 'disturb', 'decoy', 'blackout', 'reveal', 'cling']) host.send({ type: 'ability', ability });
      for (const ability of ['flare', 'motion', 'flashlight', 'tool']) human.send({ type: 'ability', ability });
      await sleep(3);
    }
    await sleep(100);
    const count = (c, kind) => c.messages.filter(m => m.kind === kind).length;
    const decoys = host.snapshot.noises.filter(n => n.kind === 'decoy').length;
    const ok = find(host, human.id).flares === 2 && count(host, 'blackout') === 1 && decoys <= 1 && count(human, 'motion') <= 2;
    return [ok, `in 3 s: flares left ${find(host, human.id).flares} of 3, blackouts ${count(host, 'blackout')}, decoys ${decoys}, motion scans ${count(human, 'motion')}, photos ${host.messages.filter(m => m.type === 'photo').length}`];
  }],
  'message-flood': [async server => {
    const victim = await makeRoom(server.url, 8, { mode: 'hunt' });
    await victim.start();
    const attacker = await makeRoom(server.url, 8, { mode: 'hunt', clientOptions: { decodeEvery: 50 } });
    await server.reset(); await sleep(2000);
    const calm = await server.report();
    await server.reset();
    const before = victim.host.snapshots;
    const end = Date.now() + 4000; let sent = 0;
    while (Date.now() < end) { for (let i = 0; i < 100; i++, sent++) attacker.host.send({ type: 'chat', text: 'x'.repeat(120) }); await sleep(5); }
    const flooded = await server.report();
    const rate = (victim.host.snapshots - before) / 4;
    const p99 = quantile(flooded.lateness, 0.99);
    return [p99 < 50 && rate > 15, `one client, ${Math.round(sent / 4)} chats/s: tick lateness p99 ${quantile(calm.lateness, 0.99).toFixed(0)} -> ${p99.toFixed(0)} ms, CPU ${(calm.cpuMs / calm.wallMs * 100).toFixed(0)} -> ${(flooded.cpuMs / flooded.wallMs * 100).toFixed(0)}% of a core, other room at ${rate.toFixed(1)} snapshots/s`];
  }],
  'slow-reader': [async server => {
    const room = await makeRoom(server.url, 8, { mode: 'hunt' });
    await room.start();
    await sleep(500); await server.gc();
    const before = (await server.report()).memory;
    for (const c of room.clients.slice(1)) c.ws._socket.pause(); // A client that stopped reading (sleeping laptop, dead link).
    await sleep(40_000); await server.gc();
    const after = (await server.report()).memory;
    const present = room.host.snapshot.players.length;
    return [present === 1, `7 stalled clients for 40 s: still ${present} players in the room, server RSS ${(before.rss / 1048576).toFixed(0)} -> ${(after.rss / 1048576).toFixed(0)} MB`];
  }],
  'join-leave-leak': [async server => {
    const cycle = async n => { for (let i = 0; i < n; i += 10) await Promise.all(Array.from({ length: 10 }, async () => {
      const room = await makeRoom(server.url, 2, { mode: 'hunt' }); await room.start();
      for (const ability of ['whisper', 'reveal', 'decoy', 'blackout']) room.host.send({ type: 'ability', ability });
      await sleep(30);
      for (const c of room.clients) c.ws.terminate();
    })); await sleep(300); await server.gc(); return (await server.report()).memory.heapUsed / 1024; };
    await cycle(200);
    const a = await cycle(300), b = await cycle(300);
    const { rooms } = await (await fetch(`http://127.0.0.1:${PORT}/health`)).json();
    return [rooms === 0 && (b - a) / 300 < 0.1, `rooms left ${rooms}; heap ${a.toFixed(0)} -> ${b.toFixed(0)} KB over 300 rooms (${((b - a) * 1024 / 300).toFixed(0)} bytes kept per room)`];
  }],

  'leave-mid-cling-and-pounce': [async server => {
    const results = [];
    for (const stage of ['cling', 'pounce']) for (const mode of ['hunt', 'sandbox']) {
      const { host, clients: [, human], start } = await makeRoom(server.url, 2, { mode, mapId: 'research-facility' });
      await start();
      host.send({ type: 'ability', ability: 'cling' });
      await host.until('cling', c => c.me.cling);
      if (stage === 'pounce') { host.input({ yaw: 0 }); host.send({ type: 'ability', ability: 'pounce' }); await human.until('pounce', c => find(c, host.id).pounce); }
      host.ws.terminate();
      await human.until('host handover', c => c.snapshot.players.length === 1 && c.snapshot.hostId === human.id && c.me.role === 'entity');
      const s = human.snapshot;
      results.push(s.phase === (mode === 'hunt' ? 'lobby' : 'playing') && !human.me.cling && !human.me.pounce);
      human.send({ type: 'startRound' });
      await human.until('restart', c => c.snapshot.phase === 'playing');
      human.ws.terminate();
    }
    return [results.every(Boolean) && server.alive, 'round ends (Hunt) or continues (Sandbox), new host can start again'];
  }, compact],
  'end-round-during-cling': [async server => {
    const { host, clients: [, human], start } = await makeRoom(server.url, 2, { mode: 'hunt', mapId: 'research-facility' });
    await start();
    host.send({ type: 'ability', ability: 'cling' });
    await host.until('cling', c => c.me.cling);
    human.ws.terminate(); await sleep(200);
    host.send({ type: 'restartRound' });
    await host.until('lobby', c => c.snapshot.phase === 'lobby');
    await sleep(800);
    const lobbyY = host.me.position.y, held = !!host.me.cling;
    host.send({ type: 'startRound' });
    await host.until('round', c => c.snapshot.phase === 'playing');
    return [lobbyY === 0 && !held && !host.me.cling, `lobby height ${lobbyY}, still clinging ${held}`];
  }, compact],
  'leave-mid-feed': [async server => {
    const results = [];
    for (const leaver of ['prey', 'entity']) {
      const { room, entity, humans, target } = await downedRoom(server, 'purge');
      entity.send({ type: 'interact', action: 'use' });
      await entity.until('feed channel', c => c.me.channel?.kind === 'feed');
      const watcher = humans.find(h => h !== target);
      (leaver === 'prey' ? target : entity).ws.terminate();
      await watcher.until('departure', c => c.snapshot.players.length === 2);
      await sleep(3500);
      const s = watcher.snapshot;
      results.push(leaver === 'prey' ? s.phase === 'playing' && !find(watcher, entity.id).channel : s.phase === 'lobby');
      for (const c of room.clients) c.ws.terminate();
    }
    return [results.every(Boolean) && server.alive, 'prey leaving cancels the feed; the Unseen leaving ends the round'];
  }, compact],
  'leave-mid-revive': [async server => {
    const results = [];
    for (const leaver of ['reviver', 'downed']) {
      const { room, entity, humans, target } = await downedRoom(server, 'hunt');
      const helper = humans.find(h => h !== target);
      await walkTo(helper, target.me.position.x, target.me.position.z, 1.2);
      helper.send({ type: 'interact', action: 'use' });
      await entity.until('revive channel', c => find(c, helper.id).channel?.kind === 'revive');
      (leaver === 'reviver' ? helper : target).ws.terminate();
      await entity.until('departure', c => c.snapshot.players.length === 2);
      await sleep(3500);
      const s = entity.snapshot;
      // Without its only standing human the round must end; without the downed one it goes on.
      results.push(leaver === 'reviver' ? s.phase === 'lobby' : s.phase === 'playing' && !find(entity, helper.id).channel);
      for (const c of room.clients) c.ws.terminate();
    }
    return [results.every(Boolean) && server.alive, 'reviver leaving ends the round; downed player leaving cancels the channel'];
  }, compact],
  'all-humans-leave': [async server => {
    const { host, clients: [, human], start } = await makeRoom(server.url, 2, { mode: 'hunt' });
    await start();
    human.ws.terminate();
    await sleep(3000);
    const { phase, players } = host.snapshot;
    return [phase === 'lobby', `Hunt with ${players.length} player (the Unseen, alone) is "${phase}" 3 s later`];
  }],
  'rejoin-after-death': [async server => {
    const results = [];
    for (const mode of ['hunt', 'purge']) {
      const { room, entity, target } = await downedRoom(server, mode);
      target.ws.terminate();
      await entity.until('departure', c => c.snapshot.players.length === 2);
      const back = new Client(server.url, target.name);
      await back.open(); back.send({ type: 'join', name: target.name, roomCode: room.code });
      await back.until('rejoin', c => c.me);
      results.push([mode, back.me.alive]);
      for (const c of [...room.clients, back]) c.ws.terminate();
    }
    return [results.every(([, alive]) => !alive), `downed player reconnects with the room code: ${results.map(([m, a]) => `${m} ${a ? 'ALIVE at full health' : 'still down'}`).join(', ')}`];
  }, compact],
  'rejoin-resets-charges': [async server => {
    const { host, clients: [, human], start, code } = await makeRoom(server.url, 2, { mode: 'hunt', mapId: 'research-facility' });
    await start();
    human.send({ type: 'ability', ability: 'flare' });
    await human.until('flare spent', c => c.me.flares === 2);
    human.ws.terminate();
    await host.until('departure', c => c.snapshot.players.length === 1);
    const back = new Client(server.url, human.name);
    await back.open(); back.send({ type: 'join', name: human.name, roomCode: code });
    await back.until('rejoin', c => c.me);
    return [back.me.flares < 3, `flares after reconnecting: ${back.me.flares} of 3, flare cooldown ${back.me.cooldowns?.flare ? 'kept' : 'gone'}`];
  }],
  'role-swap-mid-round': [async server => {
    const { room, entity, target } = await downedRoom(server, 'purge');
    room.host.send({ type: 'setRole', targetId: target.id, role: 'entity' });
    await sleep(1500);
    const now = find(entity, target.id), phase = entity.snapshot.phase;
    return [now.role === 'human' || now.alive, `host made a downed soldier the Unseen mid-Purge: role ${now.role}, alive ${now.alive}, phase ${phase}`];
  }, compact],
};

const only = argv.filter(a => !a.startsWith('--'));
let failed = 0;
for (const [name, [run, serverOptions]] of Object.entries(probes)) {
  if (only.length && !only.includes(name)) continue;
  const server = await startServer({ ...serverOptions, ...(root ? { root } : {}) });
  try {
    const [ok, detail] = await run(server);
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`);
  } catch (error) {
    failed++;
    console.log(`${server.alive ? 'ERROR' : 'FAIL'}  ${name}: ${error.message.split('\n')[0]}${server.alive ? '' : ' (server process died)'}`);
  } finally { await server.stop(); }
}
console.log(`${failed} probe(s) did not pass`);
process.exit(0);
