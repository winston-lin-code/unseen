import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ClientMessage, MapId, Mode, PropState, RoomSnapshot, ServerMessage } from '../shared/protocol.js';
import { getMap } from '../shared/maps/registry.js';
import { spawnForArrival } from '../shared/maps/mapRules.js';

let server: ChildProcess;
let url: string;
const sockets: WebSocket[] = [];

beforeAll(async () => {
  // Let the OS assign and bind the port atomically. Only connect after listen succeeds.
  server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise<void>((resolve, reject) => {
    let output = '';
    server.once('error', reject);
    server.once('exit', code => reject(new Error(`Gameplay server exited (${code}): ${output}`)));
    server.stderr!.on('data', chunk => { output += chunk; });
    server.stdout!.on('data', chunk => {
      output += chunk;
      const match = output.match(/Listening on http:\/\/127\.0\.0\.1:(\d+)\r?\n/);
      if (!match) return;
      url = `ws://127.0.0.1:${match[1]}/ws`;
      resolve();
    });
  });
}, 15_000);

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.terminate();
});

afterAll(async () => {
  if (!server?.pid || server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, 'exit');
  server.kill();
  await exited;
});

class Peer {
  readonly socket = new WebSocket(url);
  readonly events: Extract<ServerMessage, { type: 'event' }>[] = [];

  constructor(readonly name: string) {
    sockets.push(this.socket);
    this.socket.on('message', data => {
      const message = JSON.parse(data.toString()) as ServerMessage;
      if (message.type === 'event') this.events.push(message);
    });
  }

  send(message: ClientMessage) {
    this.socket.send(JSON.stringify(message));
  }

  // Only future snapshots qualify. A buffered lobby, grounded or pre-hit state cannot pass.
  next(label: string, matches: (s: RoomSnapshot) => boolean): Promise<RoomSnapshot> {
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.socket.off('message', receive);
        this.socket.off('close', closed);
      };
      const fail = (why: string) => {
        cleanup();
        reject(new Error(`${this.name} waiting for ${label}: ${why}`));
      };
      const closed = () => fail('socket closed');
      const timer = setTimeout(() => fail('snapshot timeout'), 5000);
      const receive = (data: WebSocket.RawData) => {
        const message = JSON.parse(data.toString()) as ServerMessage;
        if (message.type === 'error') return fail(message.text);
        if (message.type !== 'snapshot' || !matches(message.snapshot)) return;
        cleanup();
        resolve(message.snapshot);
      };
      this.socket.on('message', receive);
      this.socket.once('close', closed);
    });
  }
}

async function start(mode: Mode, count: number, mapId: MapId = 'research-facility', respawn = false) {
  const host = new Peer('Entity');
  await once(host.socket, 'open');
  host.send({ type: 'create', name: host.name });
  const room = await host.next('room creation', s => s.players.length === 1);
  const humans: Peer[] = [];
  for (let i = 0; i < count; i++) {
    const human = new Peer(`Human${i}`);
    await once(human.socket, 'open');
    human.send({ type: 'join', name: human.name, roomCode: room.roomCode });
    await human.next('join', s => s.players.some(p => p.name === human.name));
    humans.push(human);
  }
  host.send({ type: 'setMap', mapId });
  host.send({ type: 'setMode', mode });
  host.send({ type: 'setSetting', key: 'humanHealth', value: 25 });
  host.send({ type: 'setSetting', key: 'respawn', value: respawn });
  host.send({ type: 'startRound' });
  const initial = await host.next('start', s => s.phase === 'playing' && s.players.length === count + 1);
  expect(initial.mapId).toBe(mapId);
  expect(initial.mode).toBe(mode);
  expect(initial.settings).toMatchObject({ humanHealth: 25, respawn });
  return { host, humans, initial };
}

function player(s: RoomSnapshot, peer: Peer) {
  return s.players.find(p => p.name === peer.name)!;
}

async function walk(peer: Peer, state: RoomSnapshot, x: number, z: number) {
  for (let tick = 0; tick < 180; tick++) {
    const p = player(state, peer);
    const dx = x - p.position.x, dz = z - p.position.z;
    if (Math.hypot(dx, dz) <= 0.5) return state;
    peer.send({ type: 'input', forward: 1, strafe: 0, sprint: true, crouch: false,
      jump: false, yaw: Math.atan2(-dx, -dz) });
    state = await peer.next('movement input', s =>
      s.phase === 'playing' && player(s, peer).lastInputAt > p.lastInputAt &&
      s.serverTime > player(s, peer).lastInputAt);
  }
  throw new Error(`${peer.name} could not reach (${x}, ${z}) from ${JSON.stringify(player(state, peer).position)}`);
}

async function grabChair(host: Peer, human: Peer) {
  human.send({ type: 'interact', action: 'grab' });
  const held = await host.next('carrier and chair ownership', s =>
    player(s, human).carrying === 'prop-1' &&
    s.props.some(p => p.id === 'prop-1' && p.carrierId === player(s, human).id && p.position.y > 0));
  return held.props.find(p => p.id === 'prop-1')!;
}

describe('authoritative gameplay over real WebSockets', () => {
  it.each(['throw', 'disturb'])('shows ascent, descent and stable rest after %s', async action => {
    const { host, humans: [human], initial } = await start('sandbox', 1);
    // The entity starts closest to the courtyard bottle. Disturb randomizes only X/Z.
    const startProp = action === 'throw' ? await grabChair(host, human)
      : initial.props.find(p => p.id === 'prop-8')!;
    const samples: PropState[] = [];
    if (action === 'throw') {
      // Face -Z explicitly; spawn facings are normalized toward open space and may point elsewhere.
      human.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0 });
      await host.next('throw facing', s => Math.abs(player(s, human).rotation) < 0.01);
      human.send({ type: 'interact', action: 'throw' });
    }
    else host.send({ type: 'ability', ability: 'disturb' });
    await host.next(`${action} flight and landing`, s => {
      const prop = s.props.find(p => p.id === startProp.id)!;
      if (prop.carrierId || (!samples.length && prop.position.y <= startProp.position.y)) return false;
      samples.push(prop);
      return prop.position.y === 0;
    });
    expect(samples[0].velocity.y).toBeGreaterThan(0);
    expect(samples.some(p => p.position.y > 0 && p.velocity.y < 0)).toBe(true);
    expect(samples.every(p => Number.isFinite(p.position.y) && p.position.y >= 0)).toBe(true);
    if (action === 'throw') expect(samples[0].position.z).toBeLessThan(startProp.position.z);
    const landed = samples[samples.length - 1];
    expect(landed.velocity).toEqual({ x: 0, y: 0, z: 0 });
    const next = await host.next('tick after landing', () => true);
    expect(next.props.find(p => p.id === landed.id)).toEqual(landed);
  }, 10_000);

  it('grounds the carried chair when its owner disconnects', async () => {
    const { host, humans: [human] } = await start('sandbox', 1);
    const chair = await grabChair(host, human);
    human.socket.close();
    const after = await host.next('carrier departure', s => s.players.length === 1);
    const released = after.props.find(p => p.id === chair.id)!;
    expect(after.phase).toBe('playing');
    expect(released.carrierId).toBeUndefined();
    expect(released.position).toEqual({ ...chair.position, y: 0 });
    expect(released.velocity).toEqual({ x: 0, y: 0, z: 0 });
  }, 10_000);

  it.each(['sandbox', 'hunt'] as const)('resolves four distinct flare hits in %s: veil burn, unveil, then bind', async mode => {
    const { host, humans, initial } = await start(mode, 4);
    expect(player(initial, host).veil).toBe(1);
    // Meet the three reception humans. The fourth approaches via the gap east of reception.
    await Promise.all([
      walk(host, initial, -16.5, 14),
      walk(humans[3], initial, -16.5, -4).then(s => walk(humans[3], s, -16.5, 13)),
    ]);
    let markedUntil = 0;
    for (const [i, human] of humans.entries()) {
      human.send({ type: 'ability', ability: 'flare' });
      const hit = await host.next(`flare hit ${i + 1}`, s =>
        player(s, host).markedUntil > markedUntil && s.serverTime > player(s, host).markedUntil - 5000);
      const entity = player(hit, host);
      markedUntil = entity.markedUntil;
      expect(markedUntil).toBeGreaterThan(hit.serverTime);
      expect(entity.stunHits).toBe(mode === 'hunt' ? i + 1 : 0);
      // Each flare burns 0.45 veil; the third unveils for 8 s. The fourth only marks.
      if (i < 2) expect(entity.veil).toBeCloseTo(1 - 0.45 * (i + 1), 1);
      else {
        expect(entity.veil).toBe(0);
        expect(entity.unveiledUntil).toBeGreaterThan(hit.serverTime + 6000);
      }
      // Flare hits never change ward containment or end the round on their own.
      expect(hit.containment).toBe(initial.containment);
      expect(hit.phase).toBe('playing');
    }
    expect(host.events.filter(event => event.kind === 'unveiled')).toHaveLength(1);
    expect(host.events.some(event => event.kind === 'roundEnd')).toBe(false);
    // An unveiled entity cannot attack.
    host.send({ type: 'ability', ability: 'attack' });

    // Outside the Binding Hour a bind staggers the entity, restores its veil and gives every human +1 flare.
    humans[3].send({ type: 'interact', action: 'use' });
    const binding = await host.next('bind channel', s => player(s, humans[3]).channel?.kind === 'bind');
    expect(player(binding, humans[3]).channel?.targetId).toBe(player(binding, host).id);
    const bound = await host.next('bind complete', s => host.events.some(e => e.kind === 'bind') && player(s, host).veil === 1);
    expect(bound.serverTime - binding.serverTime).toBeGreaterThanOrEqual(1500);
    expect(player(bound, host)).toMatchObject({ veil: 1, unveiledUntil: 0 });
    expect(bound.containment).toBe(initial.containment);
    expect(humans.map(h => player(bound, h).flares)).toEqual([3, 3, 3, 3]);
    // Staggered: movement input does nothing for 3 s.
    const staggerAt = player(bound, host).position;
    host.send({ type: 'input', forward: 1, strafe: 0, sprint: true, crouch: false, jump: false, yaw: 0 });
    const still = await host.next('staggered input', s => player(s, host).lastInputAt > player(bound, host).lastInputAt);
    expect(player(still, host).position).toEqual(staggerAt);
    expect(bound.players.filter(p => p.role === 'human').every(p => p.alive && p.health === 25)).toBe(true);
    expect(bound.phase).toBe('playing');
    expect(host.events.some(event => event.kind === 'bind')).toBe(true);
    expect(host.events.some(event => event.kind === 'roundEnd')).toBe(false);
    host.send({ type: 'ability', ability: 'reveal' });
    const continued = await host.next('post-bind reveal', s => player(s, host).revealUntil > s.serverTime);
    expect(continued.phase).toBe('playing');
  }, 25_000);

  it.each([
    { mode: 'sandbox', respawn: false }, { mode: 'sandbox', respawn: true },
    { mode: 'hunt', respawn: false }, { mode: 'hunt', respawn: true },
  ] as const)('resolves lethal damage in $mode with respawn=$respawn', async ({ mode, respawn }) => {
    const { host, humans: [human], initial } = await start(mode, 1, 'hollow-lane', respawn);
    const target = player(initial, human);
    const near = await walk(host, initial, target.position.x, target.position.z);
    const expected = spawnForArrival(getMap(near.mapId), 'human', [player(near, host)]);
    expect(expected).toBeDefined();
    host.send({ type: 'ability', ability: 'attack' });
    // Hunt with respawn can revive before the first snapshot. The event orders that snapshot.
    const hit = await host.next('incapacitation event followed by state', () =>
      host.events.some(event => event.kind === 'incapacitated'));
    if (mode === 'hunt' && !respawn) {
      expect(hit.phase).toBe('lobby');
      expect(player(hit, human)).toMatchObject({ alive: false, health: 0 });
      expect(host.events.some(e => e.kind === 'roundEnd' && e.text === 'The Unseen caught every human')).toBe(true);
      return;
    }
    let recovered = hit;
    if (mode === 'sandbox') {
      expect(hit.phase).toBe('playing');
      expect(player(hit, human)).toMatchObject({ alive: false, health: 0 });
      recovered = await host.next('automatic recovery', s => player(s, human).alive);
      expect(recovered.serverTime - hit.serverTime).toBeGreaterThanOrEqual(1200);
      expect(recovered.serverTime - near.serverTime).toBeLessThan(3000);
    }
    expect(recovered.phase).toBe('playing');
    expect(recovered.settings.respawn).toBe(respawn);
    expect(player(recovered, human)).toMatchObject({
      alive: true, health: 25, position: expected!.position, lastInputAt: 0,
    });
    expect(player(recovered, human).rotation).toBeCloseTo(expected!.facing, 1);
    expect(host.events.some(e => e.kind === 'roundEnd')).toBe(false);
    human.send({ type: 'input', forward: 1, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0 });
    const moved = await host.next('movement after recovery', s => player(s, human).lastInputAt > 0);
    expect(player(moved, human).position.z).toBeLessThan(expected!.position.z);
  }, 15_000);
});
