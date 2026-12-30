/**
 * Plays every map over real sockets: people walk from their start to every relic, onto every raised
 * floor and to the machine, start it, and the clock stops when the last one arrives.
 * Usage: npx tsx tools/map-walk.ts ws://localhost:8095/ws
 */
import WebSocket from 'ws';
import type { RoomSnapshot } from '../shared/protocol';
import { groundAt, pointBlocked } from '../shared/maps/mapRules';
import { getMap, MAP_IDS } from '../shared/maps/registry';
import { pathBetween } from '../tests/support/path';

const url = process.argv[2] ?? 'ws://localhost:8095/ws', LIMIT = 55_000;
class Bot {
  id = ''; snap?: RoomSnapshot; code = ''; readonly ws = new WebSocket(url); fresh?: () => void;
  constructor(readonly name: string) {
    this.ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.type === 'welcome') this.id = m.id; if (m.type === 'snapshot') { this.snap = m.snapshot; this.fresh?.(); } });
  }
  open() { return new Promise<void>((r) => this.ws.on('open', () => r())); }
  send(m: object) { this.ws.send(JSON.stringify(m)); }
  tick() { return new Promise<void>((r) => { this.fresh = r; setTimeout(r, 400); }); }
  me() { return this.snap?.players.find((p) => p.id === this.id); }
}
async function until(bot: Bot, ok: () => unknown, ms = 8000) { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error(`${bot.name} timed out`); await bot.tick(); } }

async function play(mapId: (typeof MAP_IDS)[number]) {
  const map = getMap(mapId), out: string[] = [], host = new Bot('Host'); await host.open();
  host.send({ type: 'create', name: 'Host' }); await until(host, () => host.snap?.roomCode);
  const bots = Array.from({ length: 7 }, (_, i) => new Bot(`P${i}`));
  await Promise.all(bots.map((b) => b.open()));
  for (const b of bots) { b.send({ type: 'join', name: b.name, roomCode: host.snap!.roomCode }); await until(b, () => b.me()); }
  host.send({ type: 'setMap', mapId }); host.send({ type: 'setMode', mode: 'sandbox' }); host.send({ type: 'startRound' });
  await until(host, () => host.snap?.phase === 'playing' && host.snap.mapId === mapId);
  await Promise.all(bots.map((b) => until(b, () => b.snap?.phase === 'playing')));
  const goals = [{ id: 'machine', ...map.machine!.position }, ...map.wards.map((w) => ({ id: w.id, ...w.position })), ...(map.rises ?? []).filter((r) => !r.ramp).map((r) => ({ id: r.id, x: (r.minX + r.maxX) / 2, z: (r.minZ + r.maxZ) / 2, y: r.y }))];
  // Something may stand in the middle of a floor: aim for the nearest free spot on it.
  for (const g of goals) for (let r = 0.5; pointBlocked(map, g.x, g.z) && r < 3; r += 0.5) for (let a = 0; a < 8; a++) {
    const x = g.x + Math.cos(a * Math.PI / 4) * r, z = g.z + Math.sin(a * Math.PI / 4) * r;
    if (!pointBlocked(map, x, z) && Math.abs(groundAt(map, x, z) - g.y) < 0.1) { g.x = x; g.z = z; break; }
  }
  const began = Date.now();
  let corners = 0, reached = 0, worst = 0, ran = false;
  await Promise.all(bots.map(async (bot) => {
    for (let goal = goals.shift(); goal; goal = goals.shift()) {
      let way: Array<[number, number]>;
      try { way = pathBetween(map, bot.me()!.position, goal); } catch { out.push(`NO WAY to ${goal.id}`); continue; }
      let still = 0, counted = 0, replans = 0, last = { ...bot.me()!.position };
      while (way.length && Date.now() - began < LIMIT) {
        const p = bot.me()!.position, dx = way[0][0] - p.x, dz = way[0][1] - p.z, d = Math.hypot(dx, dz);
        if (d < (way.length > 1 ? 0.15 : 1)) { way.shift(); continue; }
        bot.send({ type: 'input', forward: Math.min(1, d / 0.3), strafe: 0, sprint: true, crouch: false, jump: false, yaw: Math.atan2(-dx, -dz) });
        await bot.tick();
        worst = Math.max(worst, groundAt(map, p.x, p.z) - p.y);
        const q = bot.me()!.position; 
        // Counted in real time: a busy computer delivers many updates at once.
        if (Date.now() - counted >= 45) { still = Math.hypot(q.x - last.x, q.z - last.z) < 0.02 ? still + 1 : 0; last = { ...q }; counted = Date.now(); }
        // Caught in the nook beside some steps: back off and look again, as a person would. Twice is a fault.
        if (still > 40 && replans++ < 1) {
          still = 0; const [bx, bz] = [q.x * 2 - way[0][0], q.z * 2 - way[0][1]], n = Math.hypot(bx - q.x, bz - q.z) || 1;
          way = pathBetween(map, q, goal); way.unshift([q.x + (bx - q.x) / n, q.z + (bz - q.z) / n]); corners++;
        }
        if (still > 40) { out.push(`STUCK on the way to ${goal.id} at ${q.x.toFixed(1)},${q.z.toFixed(1)}`); break; }
      }
      if (way.length) { if (still <= 40) out.push(`out of time before ${goal.id}`); continue; }
      reached++;
      if (goal.id === 'machine') { bot.send({ type: 'interact', action: 'use' }); await until(bot, () => bot.snap?.machine?.phase === 'running', 6000).then(() => { ran = true; }, () => out.push('machine did not start')); }
    }
  }));
  for (const b of [host, ...bots]) b.ws.close();
  console.log(`${mapId}: reached ${reached}, machine ${ran ? 'started' : 'NOT started'}, deepest foot under floor ${worst.toFixed(2)} m, backed out of ${corners} corners, ${((Date.now() - began) / 1000).toFixed(0)} s${out.length ? `\n  ${out.join('\n  ')}` : ''}`);
  return out.length === 0 && ran;
}
const results = await Promise.all(MAP_IDS.map((id) => play(id).catch((e) => { console.log(`${id}: ${e.message}`); return false; })));
process.exit(results.every(Boolean) ? 0 : 1);
