/**
 * Room load test. Starts its own server from source on 127.0.0.1:8131, fills rooms with 8 moving
 * clients on `/ws?z=1` and reports tick lateness, bandwidth, CPU and memory per room count.
 *
 *   node tools/load/room-load.mjs [--rooms 1,4,8] [--modes hunt,purge] [--seconds 15] [--profile <dir>]
 *
 * In Purge every soldier holds the trigger on the rifle. The host restarts a round that ends.
 * `--root <dir>` runs another checkout of the server, to compare a change.
 * `--profile <dir>` writes a V8 CPU profile there and prints the functions with the most self time.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { makeRoom, quantile, sleep, startServer } from './harness.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const roomCounts = option('rooms', '1,4,8').split(',').map(Number);
const modes = option('modes', 'hunt,purge').split(',');
const seconds = Number(option('seconds', 15));
const profileDir = option('profile');
const root = option('root');
const PLAYERS = 8;
const INPUT_MS = 50, FIRE_MS = 110;

/** One player's behaviour: always moving, turning now and then, with the odd ability. */
function drive(client, mode) {
  let yaw = Math.random() * 6.28, turnAt = 0, abilityAt = Date.now() + Math.random() * 4000;
  const step = setInterval(() => {
    const now = Date.now();
    if (now > turnAt) { yaw += (Math.random() - 0.5) * 3; turnAt = now + 500 + Math.random() * 1500; }
    yaw += 0.01;
    client.input({ forward: 1, sprint: true, yaw, pitch: 0.05 * Math.sin(now / 700), focus: mode === 'hunt' && now % 4000 < 1000 });
    if (now > abilityAt) {
      abilityAt = now + 3000 + Math.random() * 3000;
      const entity = client.me?.role === 'entity';
      const pool = entity ? ['whisper', 'disturb', 'reveal', 'decoy'] : mode === 'purge' ? ['motion'] : ['motion', 'tool'];
      client.send({ type: 'ability', ability: pool[Math.floor(Math.random() * pool.length)] });
    }
  }, INPUT_MS);
  const trigger = mode === 'purge' && setInterval(() => {
    const me = client.me;
    if (!me?.weapon || !me.alive) return;
    const ammo = me.weapon.ammo.rifle;
    if (ammo.mag <= 0 && ammo.reserve > 0 && me.weapon.reloadUntil === undefined) client.send({ type: 'ability', ability: 'reload' });
    client.send({ type: 'fire', weapon: 'rifle', yaw, pitch: 0, viewTime: Date.now() - 100 });
  }, FIRE_MS);
  return () => { clearInterval(step); if (trigger) clearInterval(trigger); };
}

/** The host restarts ended rounds, and in Purge restarts before the rifles run dry. */
function keepPlaying(room, mode) {
  let startedAt = Date.now();
  const timer = setInterval(() => {
    const phase = room.host.snapshot?.phase;
    if (phase === 'lobby' || (mode === 'purge' && Date.now() - startedAt > 18_000)) { startedAt = Date.now(); room.host.send({ type: 'startRound' }); }
  }, 500);
  return () => clearInterval(timer);
}

const rows = [], profiles = [];
for (const mode of modes) for (const count of roomCounts) {
  const server = await startServer(root ? { root } : {});
  // Keep whatever else runs on this machine out of the measurement.
  try { os.setPriority(server.child.pid, os.constants.priority.PRIORITY_HIGH); os.setPriority(os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch { /* needs rights on some systems */ }
  const rooms = [];
  const stops = [];
  try {
    for (let r = 0; r < count; r++) {
      const room = await makeRoom(server.url, PLAYERS, { mode, settings: { humanHealth: 200 }, clientOptions: { decodeEvery: 5 } });
      await room.start();
      rooms.push(room);
      stops.push(keepPlaying(room, mode), ...room.clients.map(c => drive(c, mode)));
    }
    await sleep(3000); // settle: JIT, flares, first positions
    const clients = rooms.flatMap(r => r.clients);
    if (profileDir) await server.startProfile();
    await server.reset();
    for (const c of clients) { c.bytes = 0; c.snapshots = 0; c.shots = 0; }
    await sleep(seconds * 1000);
    const report = await server.report();
    if (profileDir) profiles.push([`${mode}-${count}`, await server.stopProfile()]);
    const wall = report.wallMs / 1000;
    const shots = rooms.reduce((n, room) => n + room.host.messages.filter(m => m.kind === 'shot').length, 0);
    rows.push({
      mode, rooms: count, players: count * PLAYERS,
      'late p50': +quantile(report.lateness, 0.5).toFixed(1), 'late p95': +quantile(report.lateness, 0.95).toFixed(1), 'late p99': +quantile(report.lateness, 0.99).toFixed(1),
      'tick ms p50': +quantile(report.durations, 0.5).toFixed(2), 'tick ms p99': +quantile(report.durations, 0.99).toFixed(2),
      'KB/s/client': +(clients.reduce((n, c) => n + c.bytes, 0) / clients.length / wall / 1024).toFixed(1),
      'snap/s': +(clients.reduce((n, c) => n + c.snapshots, 0) / clients.length / wall).toFixed(1),
      'CPU ms/tick': +(report.cpuMs / Math.max(1, report.durations.length)).toFixed(2),
      'CPU %core': +(report.cpuMs / report.wallMs * 100).toFixed(1),
      'RSS MB': Math.round(report.memory.rss / 1048576), 'heap MB': Math.round(report.memory.heapUsed / 1048576),
      dropped: clients.filter(c => c.closed).length, ...(mode === 'purge' ? { shotsSeen: shots } : {}),
    });
    console.log(JSON.stringify(rows.at(-1)));
  } finally {
    for (const stop of stops) stop();
    for (const room of rooms) for (const c of room.clients) c.ws.terminate();
    await server.stop();
  }
}
console.table(rows);

if (profileDir) mkdirSync(profileDir, { recursive: true });
for (const [name, profile] of profiles) {
  writeFileSync(join(profileDir, `${name}.cpuprofile`), JSON.stringify(profile));
  const self = new Map();
  const byId = new Map(profile.nodes.map(n => [n.id, n]));
  let total = 0;
  profile.samples.forEach((id, i) => {
    const frame = byId.get(id).callFrame, us = profile.timeDeltas[i] ?? 0;
    if (frame.functionName === '(idle)') return;
    total += us;
    const key = `${frame.functionName || '(anonymous)'} ${frame.url.split('/').slice(-2).join('/').replace(/\?.*/, '')}:${frame.lineNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + us);
  });
  console.log(`\n${name}: self time, % of busy samples`);
  for (const [key, us] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 18)) console.log(`${(us / total * 100).toFixed(1).padStart(5)}%  ${key}`);
}
