/**
 * Shared harness for tests that talk to a real server process over real WebSockets.
 *
 * Every wait here is bounded in *server ticks* (snapshots received), not wall-clock time. The server
 * advances one 50 ms step per snapshot, so a wait of N ticks always gives the rules at least N * 50 ms
 * of simulated time. A starved CPU makes ticks late; it does not use up the budget. Wall-clock limits
 * remain only as hang guards for a server that stopped sending altogether.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import {
  SNAPSHOT_INTERVAL, type ClientMessage, type MapId, type Mode, type PlayerState, type RoomSnapshot, type ServerMessage,
} from '../../shared/protocol.js';

export type GameEvent = Extract<ServerMessage, { type: 'event' }>;

/** Per-test timeout: a hang guard only. Rule deadlines are the tick budgets below. */
export const HANG_GUARD_MS = 120_000;
/** No message at all for this long means the server is dead or stuck, however busy the machine is. */
const SILENCE_MS = 20_000;
/** Ticks in `ms` of server time, rounded up. */
export const ticksFor = (ms: number) => Math.ceil(ms / SNAPSHOT_INTERVAL);
/** Default budget: 8 s of server time. */
const DEFAULT_TICKS = ticksFor(8000);

export interface LiveServer { url: string; pid: number; stop(): Promise<void> }

/** Start the server from source on a port the OS picks and binds in one step (no probe-then-bind race). */
export async function startServer(label = 'Game server'): Promise<LiveServer> {
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', UNSEEN_OPENING_MODE: 'hunt' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const url = await new Promise<string>((resolve, reject) => {
    let output = '';
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`${label} exited (${code}): ${output}`)));
    child.stderr!.on('data', chunk => { output += chunk; });
    child.stdout!.on('data', chunk => {
      output += chunk;
      const match = output.match(/Listening on http:\/\/127\.0\.0\.1:(\d+)\r?\n/);
      if (match) resolve(`ws://127.0.0.1:${match[1]}/ws`);
    });
  });
  return {
    url,
    pid: child.pid!,
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    },
  };
}

interface Waiter { onMessage(message: ServerMessage): void; fail(why: string): void }

export class Peer {
  readonly socket: WebSocket;
  readonly events: GameEvent[] = [];
  readonly errors: string[] = [];
  latest?: RoomSnapshot;
  /** Reject pending waits when the server answers with an error message. */
  failOnError = false;
  private readonly waiters = new Set<Waiter>();

  constructor(url: string, readonly name: string) {
    this.socket = new WebSocket(url);
    this.socket.on('message', data => {
      const message = JSON.parse(data.toString()) as ServerMessage;
      if (message.type === 'event') this.events.push(message);
      if (message.type === 'snapshot') this.latest = message.snapshot;
      if (message.type === 'error') {
        this.errors.push(message.text);
        if (this.failOnError) { for (const w of [...this.waiters]) w.fail(message.text); return; }
      }
      for (const w of [...this.waiters]) w.onMessage(message);
    });
    this.socket.on('close', () => { for (const w of [...this.waiters]) w.fail('socket closed'); });
  }

  send(message: ClientMessage | Record<string, unknown>) {
    this.socket.send(JSON.stringify(message));
  }

  /** Resolve with the first value `pick` returns for a future message, within `ticks` snapshots. */
  private wait<T>(label: string, pick: (message: ServerMessage) => T | undefined, ticks: number): Promise<T> {
    return new Promise((resolve, reject) => {
      let seen = 0;
      let silence: ReturnType<typeof setTimeout>;
      const done = () => { clearTimeout(silence); this.waiters.delete(waiter); };
      const fail = (why: string) => { done(); reject(new Error(`${this.name} waiting for ${label}: ${why}`)); };
      const listen = () => { silence = setTimeout(() => fail(`server silent for ${SILENCE_MS} ms`), SILENCE_MS); };
      const waiter: Waiter = {
        fail,
        onMessage: message => {
          clearTimeout(silence);
          let found: T | undefined;
          try { found = pick(message); } catch (error) { done(); reject(error); return; }
          if (found !== undefined) { done(); resolve(found); return; }
          if (message.type === 'snapshot' && ++seen >= ticks) { fail(`not seen in ${ticks} server ticks`); return; }
          listen();
        },
      };
      this.waiters.add(waiter);
      listen();
    });
  }

  /** Next matching snapshot. Only future snapshots qualify: a buffered earlier state cannot pass. */
  next(label: string, matches: (s: RoomSnapshot) => boolean, ticks = DEFAULT_TICKS): Promise<RoomSnapshot> {
    return this.wait(label, m => m.type === 'snapshot' && matches(m.snapshot) ? m.snapshot : undefined, ticks);
  }

  /** First snapshot at or after an absolute server time. */
  at(serverTime: number): Promise<RoomSnapshot> {
    const from = this.latest?.serverTime ?? serverTime;
    return this.next(`server time ${serverTime}`, s => s.serverTime >= serverTime, ticksFor(Math.max(0, serverTime - from)) + DEFAULT_TICKS);
  }

  /** First snapshot at least `ms` of server time after the latest one received. */
  after(ms: number): Promise<RoomSnapshot> {
    return this.at(this.latest!.serverTime + ms);
  }

  /** An event already received, or the next one that matches. */
  event(label: string, matches: (e: GameEvent) => boolean, ticks = DEFAULT_TICKS): Promise<GameEvent> {
    const found = this.events.find(matches);
    return found ? Promise.resolve(found) : this.wait(label, m => m.type === 'event' && matches(m) ? m : undefined, ticks);
  }

  /**
   * Prove the server has handled everything `sender` sent so far (one socket is processed in order),
   * then return the first snapshot built after that. Use before asserting that a request did nothing.
   */
  async settled(sender: Peer): Promise<RoomSnapshot> {
    const marker = `barrier-${++barrierSeq}`;
    const seen = this.wait(`${sender.name}'s requests to be handled`, m => m.type === 'chat' && m.text === marker ? true : undefined, DEFAULT_TICKS);
    sender.send({ type: 'chat', text: marker });
    await seen;
    return this.next('tick after barrier', () => true);
  }
}
let barrierSeq = 0;

export function player(s: RoomSnapshot, peer: Peer): PlayerState {
  return s.players.find(p => p.name === peer.name)!;
}

export interface RoundOptions { mapId?: MapId; respawn?: boolean; health?: number; failOnError?: boolean }
/** Create a room, join `count` humans and start a round. `sockets` collects every socket for cleanup. */
export async function startRound(url: string, sockets: WebSocket[], mode: Mode, count: number, opts: RoundOptions = {}) {
  const { mapId = 'research-facility', respawn = false, health = 25, failOnError = false } = opts;
  const connect = async (name: string) => {
    const peer = new Peer(url, name);
    peer.failOnError = failOnError;
    sockets.push(peer.socket);
    await once(peer.socket, 'open');
    return peer;
  };
  const host = await connect('Entity');
  host.send({ type: 'create', name: host.name });
  const room = await host.next('room creation', s => s.players.length === 1);
  const humans: Peer[] = [];
  for (let i = 0; i < count; i++) {
    const human = await connect(`Human${i}`);
    human.send({ type: 'join', name: human.name, roomCode: room.roomCode });
    await human.next('join', s => s.players.some(p => p.name === human.name));
    humans.push(human);
  }
  host.send({ type: 'setMap', mapId });
  host.send({ type: 'setMode', mode });
  host.send({ type: 'setSetting', key: 'humanHealth', value: health });
  host.send({ type: 'setSetting', key: 'respawn', value: respawn });
  host.send({ type: 'startRound' });
  const initial = await host.next('start', s => s.phase === 'playing' && s.players.length === count + 1);
  return { host, humans, initial };
}

/**
 * Walk to a point, one input per acknowledged tick. The server credits each input with the time since
 * the previous one (at least one tick here), so progress per step does not depend on machine speed.
 */
export async function walk(peer: Peer, state: RoomSnapshot, x: number, z: number, tolerance = 0.5) {
  for (let step = 0; step < 240; step++) {
    const p = player(state, peer);
    const dx = x - p.position.x, dz = z - p.position.z;
    if (Math.hypot(dx, dz) <= tolerance) return state;
    peer.send({ type: 'input', forward: Math.min(1, Math.hypot(dx, dz) / 0.3), strafe: 0, sprint: true, crouch: false,
      jump: false, yaw: Math.atan2(-dx, -dz) });
    state = await peer.next('movement input', s =>
      s.phase === 'playing' && player(s, peer).lastInputAt > p.lastInputAt && s.serverTime > player(s, peer).lastInputAt);
  }
  throw new Error(`${peer.name} could not reach (${x}, ${z}) from ${JSON.stringify(player(state, peer).position)}`);
}

export async function route(peer: Peer, state: RoomSnapshot, points: ReadonlyArray<readonly [number, number]>) {
  for (const [x, z] of points) state = await walk(peer, state, x, z);
  return state;
}
