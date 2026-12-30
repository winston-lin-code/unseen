/**
 * Real-socket check that the Long Dark can be escaped: the Unseen snuffs both starting wards, the
 * Long Dark begins after its grace, and a human relights a ward by hand. Takes about 90 s because the
 * grace is real time.   npx tsx tools/balance/hunt-longdark-check.ts
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { LONG_DARK_GRACE_MS, SPARK_CHANNEL_MS } from '../../shared/features.js';
import type { RoomSnapshot, ServerMessage } from '../../shared/protocol.js';

const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
  cwd: fileURLToPath(new URL('../..', import.meta.url)), env: { ...process.env, HOST: '127.0.0.1', PORT: '0', UNSEEN_LAYOUT_SCALE: '1' }, stdio: ['ignore', 'pipe', 'inherit'],
});
process.once('exit', () => server.kill());
const port = await new Promise<string>(resolve => server.stdout.on('data', d => { const m = /:(\d+)\s*$/m.exec(String(d)); if (m) resolve(m[1]); }));

class Client {
  id = ''; snap?: RoomSnapshot; events: string[] = [];
  ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  constructor() {
    this.ws.on('message', raw => {
      const m = JSON.parse(String(raw)) as ServerMessage;
      if (m.type === 'welcome') this.id = m.id;
      if (m.type === 'snapshot') this.snap = m.snapshot;
      if (m.type === 'event' && (m.kind === 'longDark' || m.kind === 'snuff' || m.kind === 'ward' || m.kind === 'roundEnd')) this.events.push(m.text);
    });
  }
  send(m: unknown) { this.ws.send(JSON.stringify(m)); }
  get me() { return this.snap!.players.find(p => p.id === this.id)!; }
  async until(label: string, ok: () => boolean, ms: number) {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 25))) if (ok()) return;
    throw new Error(`timeout: ${label}; events: ${this.events.join(' | ')}`);
  }
  async walk(...points: Array<[number, number]>) {
    for (const [x, z] of points) await this.until(`walk to ${x},${z} from ${JSON.stringify(this.me?.position)}`, () => {
      const p = this.me.position, d = Math.hypot(x - p.x, z - p.z);
      this.send({ type: 'input', forward: d < 0.4 ? 0 : 1, strafe: 0, sprint: true, crouch: false, jump: false, yaw: Math.atan2(p.x - x, p.z - z) });
      return d < 0.4;
    }, 20_000);
  }
  use() { this.send({ type: 'interact', action: 'use' }); }
}
const open = (c: Client) => new Promise(r => c.ws.once('open', r));
const lit = (c: Client, id: string) => c.snap!.wards!.find(w => w.id === id)!.lit;

try {
  const unseen = new Client(); await open(unseen);
  unseen.send({ type: 'create', name: 'Unseen' });
  await unseen.until('room', () => !!unseen.snap, 5000);
  const human = new Client(); await open(human);
  human.send({ type: 'join', name: 'Human', roomCode: unseen.snap!.roomCode });
  await unseen.until('join', () => unseen.snap!.players.length === 2, 5000);
  unseen.send({ type: 'startRound' });
  await unseen.until('start', () => unseen.snap!.phase === 'playing', 5000);
  await unseen.walk([16, 14], [-12, 13.5], [-16.5, 13], [-16.5, 3], [-21, 1]);
  unseen.use();
  await unseen.until('reception snuffed', () => !lit(unseen, 'ward-reception'), 10_000);
  await unseen.walk([-16.5, 0], [-16.5, -10], [-22, -10], [-22, -16], [-18, -16.5]);
  unseen.use();
  await unseen.until('atrium snuffed', () => !lit(unseen, 'ward-atrium'), 10_000);
  await human.walk([-16.5, 13], [-16.5, 3], [-21, 1]);
  human.use();
  await new Promise(r => setTimeout(r, 500));
  if (human.me.channel) throw new Error('relighting by hand must wait for the Long Dark');
  await human.until('Long Dark', () => human.snap!.longDarkEndsAt !== undefined, LONG_DARK_GRACE_MS + 10_000);
  human.use();
  await human.until('hand-lighting channel', () => human.me.channel?.kind === 'ward', 3000);
  await human.until('ward relit', () => lit(human, 'ward-reception'), SPARK_CHANNEL_MS + 5000);
  await human.until('Long Dark lifted', () => human.snap!.longDarkEndsAt === undefined && human.snap!.phase === 'playing', 3000);
  console.log('OK:', human.events.join(' | '));
} catch (error) { console.error('FAILED:', error); process.exitCode = 1; }
finally { server.kill(); process.exit(); }
