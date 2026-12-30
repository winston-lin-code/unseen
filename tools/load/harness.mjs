/** Shared by room-load.mjs and probes.mjs: start a local server from source and drive fake clients. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import WebSocket from 'ws';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const PORT = Number(process.env.LOAD_PORT ?? 8131);
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function startServer({ nodeArgs = [], root = ROOT, env = {} } = {}) {
  const probe = pathToFileURL(fileURLToPath(new URL('./server-probe.mjs', import.meta.url))).href;
  const childEnv = { ...process.env, HOST: '127.0.0.1', PORT: String(PORT) };
  delete childEnv.UNSEEN_LAYOUT_SCALE; // Play the live, spread layout unless the caller asks otherwise.
  Object.assign(childEnv, env);
  const child = spawn(process.execPath, [...nodeArgs, '--expose-gc', '--import', probe, '--import', 'tsx', 'server/index.ts'],
    { cwd: root, env: childEnv, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let output = '';
  const kill = () => { try { child.kill(); } catch { /* already gone */ } };
  process.once('exit', kill);
  await new Promise((resolve, reject) => {
    child.once('exit', code => reject(new Error(`server exited early (${code}): ${output}`)));
    child.stderr.on('data', c => { output += c; });
    child.stdout.on('data', c => { output += c; if (output.includes('Listening on')) resolve(); });
  });
  const ask = async (message, pick) => {
    const reply = new Promise((resolve, reject) => {
      const onMessage = m => { const v = pick(m); if (v !== undefined) { child.off('message', onMessage); child.off('exit', onExit); resolve(v); } };
      const onExit = () => reject(new Error(`server died: ${output.slice(-1500)}`));
      child.on('message', onMessage); child.once('exit', onExit);
    });
    child.send(message);
    return reply;
  };
  return {
    child,
    url: `ws://127.0.0.1:${PORT}/ws?z=1`,
    get alive() { return child.connected && child.exitCode === null && child.signalCode === null; },
    get output() { return output; },
    reset: () => ask('reset', m => m === 'reset-done' ? true : undefined),
    report: () => ask('report', m => m?.report),
    startProfile: () => ask('profile-start', m => m === 'profiling' ? true : undefined),
    stopProfile: () => ask('profile-stop', m => m?.profile),
    gc: () => ask('gc', m => m === 'gc-done' ? true : undefined),
    async stop() {
      process.off('exit', kill);
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, 'exit');
      if (child.connected) child.send('quit', () => {});
      const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
      await exited;
      clearTimeout(timer);
    },
  };
}

export class Client {
  /** `decodeEvery`: parse one snapshot in N (all are still counted), to keep the load generator cheap. */
  constructor(url, name, { decodeEvery = 1 } = {}) {
    this.name = name; this.bytes = 0; this.snapshots = 0; this.messages = []; this.closed = false; this.decodeEvery = decodeEvery; this.shotTimes = [];
    // Render's edge strips permessage-deflate, so do not negotiate it here either.
    this.ws = new WebSocket(url, { perMessageDeflate: false });
    this.ws.on('error', () => {});
    this.ws.on('close', code => { this.closed = true; this.closeCode = code; });
    this.ws.on('message', (data, binary) => {
      this.bytes += data.length + (data.length > 125 ? 4 : 2); // payload plus frame header
      if (binary) { if (this.snapshots++ % this.decodeEvery === 0) this.snapshot = JSON.parse(inflateRawSync(data)).snapshot; return; }
      const message = JSON.parse(data);
      if (message.type === 'welcome') this.id = message.id;
      if (message.kind === 'shot') this.shotTimes.push(performance.now());
      if (message.type === 'snapshot') this.snapshot = message.snapshot;
      else { this.messages.push(message); if (this.messages.length > 400) this.messages.splice(0, 200); }
    });
  }
  get me() { return this.snapshot?.players.find(p => p.id === this.id); }
  open() { return this.ws.readyState === WebSocket.OPEN ? Promise.resolve() : once(this.ws, 'open'); }
  send(message) { if (this.ws.readyState === WebSocket.OPEN) this.ws.send(typeof message === 'string' ? message : JSON.stringify(message)); }
  input(fields = {}) { this.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0, pitch: 0, ...fields }); }
  async until(label, check, ms = 5000) {
    const end = Date.now() + ms;
    for (;;) {
      const value = check(this);
      if (value) return value;
      if (this.closed) throw new Error(`${this.name}: closed while waiting for ${label}`);
      if (Date.now() > end) throw new Error(`${this.name}: timed out waiting for ${label}`);
      await sleep(10);
    }
  }
  close() { this.ws.close(); }
}

export async function makeRoom(url, size, { mode, settings = {}, clientOptions, mapId } = {}) {
  const host = new Client(url, 'P0', clientOptions);
  await host.open();
  host.send({ type: 'create', name: 'P0' });
  await host.until('welcome', c => c.id && c.snapshot);
  const code = host.snapshot.roomCode;
  const clients = [host];
  for (let i = 1; i < size; i++) {
    const c = new Client(url, `P${i}`, clientOptions);
    await c.open();
    c.send({ type: 'join', name: `P${i}`, roomCode: code });
    await c.until('join', x => x.id && x.snapshot);
    clients.push(c);
  }
  if (mapId) host.send({ type: 'setMap', mapId });
  if (mode) host.send({ type: 'setMode', mode });
  for (const [key, value] of Object.entries(settings)) host.send({ type: 'setSetting', key, value });
  return { code, host, clients, start: async () => { host.send({ type: 'startRound' }); await host.until('round start', c => c.snapshot.phase === 'playing' && c.snapshot.players.length === clients.length); } };
}

export const quantile = (values, q) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
};
