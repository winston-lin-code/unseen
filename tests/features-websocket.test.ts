import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ClientMessage, MapId, Mode, RoomSnapshot, ServerMessage } from '../shared/protocol.js';
import { BASE_ATTACK_DAMAGE, MAX_FLARES, motionBearing } from '../shared/features.js';

let server: ChildProcess;
let url: string;
const sockets: WebSocket[] = [];

beforeAll(async () => {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise<void>((resolve, reject) => {
    let output = '';
    server.once('error', reject);
    server.once('exit', code => reject(new Error(`Feature server exited (${code}): ${output}`)));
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

type Event = Extract<ServerMessage, { type: 'event' }>;

class Peer {
  readonly socket = new WebSocket(url);
  readonly events: Event[] = [];
  readonly errors: string[] = [];
  latest?: RoomSnapshot;

  constructor(readonly name: string) {
    sockets.push(this.socket);
    this.socket.on('message', data => {
      const message = JSON.parse(data.toString()) as ServerMessage;
      if (message.type === 'event') this.events.push(message);
      if (message.type === 'error') this.errors.push(message.text);
      if (message.type === 'snapshot') this.latest = message.snapshot;
    });
  }

  send(message: ClientMessage | Record<string, unknown>) {
    this.socket.send(JSON.stringify(message));
  }

  next(label: string, matches: (s: RoomSnapshot) => boolean, timeoutMs = 8000): Promise<RoomSnapshot> {
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.socket.off('message', receive);
        this.socket.off('close', closed);
      };
      const fail = (why: string) => { cleanup(); reject(new Error(`${this.name} waiting for ${label}: ${why}`)); };
      const closed = () => fail('socket closed');
      const timer = setTimeout(() => fail('snapshot timeout'), timeoutMs);
      const receive = (data: WebSocket.RawData) => {
        const message = JSON.parse(data.toString()) as ServerMessage;
        if (message.type !== 'snapshot' || !matches(message.snapshot)) return;
        cleanup();
        resolve(message.snapshot);
      };
      this.socket.on('message', receive);
      this.socket.once('close', closed);
    });
  }

  event(label: string, matches: (e: Event) => boolean, timeoutMs = 8000): Promise<Event> {
    const found = this.events.find(matches);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.socket.off('message', receive); reject(new Error(`${this.name} waiting for ${label}: event timeout`)); }, timeoutMs);
      const receive = (data: WebSocket.RawData) => {
        const message = JSON.parse(data.toString()) as ServerMessage;
        if (message.type !== 'event' || !matches(message)) return;
        clearTimeout(timer);
        this.socket.off('message', receive);
        resolve(message);
      };
      this.socket.on('message', receive);
    });
  }
}

async function start(mode: Mode, count: number, opts: { mapId?: MapId; respawn?: boolean; health?: number } = {}) {
  const { mapId = 'research-facility', respawn = false, health = 25 } = opts;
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
  host.send({ type: 'setSetting', key: 'humanHealth', value: health });
  host.send({ type: 'setSetting', key: 'respawn', value: respawn });
  host.send({ type: 'startRound' });
  const initial = await host.next('start', s => s.phase === 'playing' && s.players.length === count + 1);
  return { host, humans, initial };
}

function player(s: RoomSnapshot, peer: Peer) {
  return s.players.find(p => p.name === peer.name)!;
}

async function walk(peer: Peer, state: RoomSnapshot, x: number, z: number, tolerance = 0.5) {
  for (let tick = 0; tick < 240; tick++) {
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

async function route(peer: Peer, state: RoomSnapshot, points: Array<[number, number]>) {
  for (const [x, z] of points) state = await walk(peer, state, x, z);
  return state;
}

/** Stand still (zero input) so the server records no displacement. */
function idle(peer: Peer, crouch = false) {
  peer.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch, jump: false, yaw: 0 });
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('ward, lantern, revive and equipment features over real WebSockets', () => {
  const use = (peer: Peer) => peer.send({ type: 'interact', action: 'use' });
  const ward = (s: RoomSnapshot, id: string) => s.wards!.find(w => w.id === id)!;

  it('carries flames to every ward, opens the Binding Hour, and wins it with a bind', async () => {
    const { host, humans: [h0, h1, h2], initial } = await start('hunt', 3);
    expect(initial.wards).toHaveLength(5);
    expect(initial.wards!.filter(w => w.lit).map(w => w.id).sort()).toEqual(['ward-atrium', 'ward-reception']);
    expect(initial.wards!.every(w => w.region === 14)).toBe(true);
    expect(initial).toMatchObject({ containment: 2, containmentGoal: 5, bindingHour: false, lanterns: [] });
    expect(initial.longDarkEndsAt).toBeUndefined();
    for (const human of [h0, h1, h2]) {
      expect(player(initial, human)).toMatchObject({ flares: MAX_FLARES, flashlightOn: true, focusing: false, lantern: false });
      expect(player(initial, human).battery).toBeGreaterThan(0.99);
    }
    expect(player(initial, host)).toMatchObject({ veil: 1, unveiledUntil: 0 });

    const spots: Array<[number, number]> = [[-21.2, 1.2], [-22.8, 1], [-21.6, -1]];
    await Promise.all([h0, h1, h2].map((h, i) => route(h, initial, [[-16.5, 13], [-16.5, 3], spots[i]])));

    // Take a flame instantly; the ward stays lit and hands out one flame per 8 s.
    use(h0);
    let state = await host.next('h0 lantern', s => player(s, h0).lantern === true);
    expect(ward(state, 'ward-reception').lit).toBe(true);
    expect(ward(state, 'ward-reception').flameReadyAt! - state.serverTime).toBeGreaterThan(7000);
    use(h1);
    await sleep(300);
    expect(player(host.latest!, h1).lantern).toBe(false);

    // Drop and pick the lantern back up.
    h0.send({ type: 'interact', action: 'drop' });
    state = await host.next('dropped lantern', s => (s.lanterns?.length ?? 0) === 1);
    expect(player(state, h0).lantern).toBe(false);
    expect(state.lanterns![0].gutterAt - state.serverTime).toBeGreaterThan(9000);
    use(h0);
    state = await host.next('picked up', s => s.lanterns!.length === 0 && player(s, h0).lantern === true);

    // Lantern carriers cannot focus.
    h0.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0, focus: true });
    state = await host.next('focus refused', s => player(s, h0).lastInputAt > player(state, h0).lastInputAt);
    expect(player(state, h0).focusing).toBe(false);

    // Place the flame on the unlit Laboratory ward: a 1 s kindle.
    state = await route(h0, state, [[-16.5, 3], [-6, 2], [-6, -5.4]]);
    use(h0);
    const kindling = await host.next('kindle channel', s => player(s, h0).channel?.kind === 'kindle');
    expect(player(kindling, h0).channel?.targetId).toBe('ward-laboratory');
    state = await host.next('lab lit', s => ward(s, 'ward-laboratory').lit);
    expect(state.serverTime - kindling.serverTime).toBeGreaterThanOrEqual(800);
    expect(player(state, h0)).toMatchObject({ lantern: false });
    expect(state.containment).toBe(3);
    expect(state.noises.some(n => n.kind === 'ward' && n.position.x === -6 && n.position.z === -7)).toBe(true);
    expect((await host.event('ward event', e => e.kind === 'ward')).position).toMatchObject({ x: -6, z: -7 });

    // h1 takes a flame from the freshly lit lab and kindles Containment.
    state = await route(h1, state, [[-16.5, 3], [-6, 2], [-5.2, -5.6]]);
    use(h1);
    state = await host.next('h1 lantern', s => player(s, h1).lantern === true);
    state = await route(h1, state, [[-6, 2], [10, 2], [19.6, -0.4]]);
    use(h1);
    state = await host.next('containment lit', s => ward(s, 'ward-containment').lit);

    // h2 waits for Reception's flame cooldown, then kindles the Break Room: all five lit.
    const ready = ward(state, 'ward-reception').flameReadyAt ?? 0;
    if (ready > state.serverTime) state = await host.next('reception flame ready', s => s.serverTime >= ready, 10_000);
    use(h2);
    state = await host.next('h2 lantern', s => player(s, h2).lantern === true);
    state = await route(h2, state, [[-16.5, 3], [-16.5, 13], [1, 14], [2, 18.2]]);
    use(h2);
    state = await host.next('binding hour', s => s.bindingHour === true);
    expect(state.wards!.every(w => w.lit)).toBe(true);
    expect(state.containment).toBe(5);
    expect((await host.event('binding hour event', e => e.kind === 'bindingHour')).text).toContain('Binding Hour');

    // The Binding Hour caps the veil at 0.5 and keeps the entity exposed.
    state = await route(host, state, [[16, 14], [3.5, 16.5]]);
    state = await host.next('capped veil', s => player(s, host).veil! <= 0.5 && player(s, host).exposedUntil! > s.serverTime);

    // Burn it down with the focus beam, then bind once to win.
    const me = player(state, h2).position, it = player(state, host).position;
    h2.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false,
      yaw: Math.atan2(-(it.x - me.x), -(it.z - me.z)), focus: true });
    state = await host.next('unveiled', s => (player(s, host).unveiledUntil ?? 0) > s.serverTime);
    expect((await host.event('unveiled event', e => e.kind === 'unveiled')).playerId).toBe(player(state, host).id);
    h2.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0, focus: false });
    use(h2);
    state = await host.next('bind win', s => s.phase === 'lobby', 6000);
    const ended = await host.event('round end', e => e.kind === 'roundEnd');
    expect(ended).toMatchObject({ text: 'The humans bound the Unseen in the Binding Hour', winner: 'humans' });
  }, 120_000);

  it('snuffs dropped lanterns and lit wards; blackout drops lanterns and stops ward burn', async () => {
    const { host, humans: [human], initial } = await start('hunt', 1, { health: 100 });
    let hs = await route(human, initial, [[-16.5, 13], [-16.5, 3], [-21.2, 1.2]]);
    use(human);
    hs = await host.next('lantern', s => player(s, human).lantern === true);

    // Near a lantern carrier and a lit ward, the veil burns.
    let state = await route(host, hs, [[16, 14], [-12, 13.5], [-16.5, 13], [-16.5, 3], [-20.6, 1]]);
    state = await host.next('veil burn', s => player(s, host).veil! < 0.95);

    host.send({ type: 'ability', ability: 'blackout' });
    state = await host.next('blackout drop', s => (s.blackouts?.length ?? 0) === 1 && s.lanterns!.length === 1);
    expect(player(state, human).lantern).toBe(false);
    const veilAtBlackout = player(state, host).veil!;
    await sleep(1000);
    expect(player(host.latest!, host).veil!).toBeGreaterThanOrEqual(veilAtBlackout);

    // Snuff the dropped lantern instantly, then channel a 4 s snuff on Reception.
    use(host);
    state = await host.next('lantern snuffed', s => s.lanterns!.length === 0);
    expect(host.events.some(e => e.kind === 'snuff')).toBe(true);
    use(host);
    const snuffing = await host.next('snuff channel', s => player(s, host).channel?.kind === 'snuff');
    expect(player(snuffing, host).channel?.targetId).toBe('ward-reception');
    await host.next('snuff progress drains', s => ward(s, 'ward-reception').lit && ward(s, 'ward-reception').progress < 0.8);
    state = await host.next('reception snuffed', s => !ward(s, 'ward-reception').lit, 6000);
    expect(state.serverTime - snuffing.serverTime).toBeGreaterThanOrEqual(3500);
    expect(ward(state, 'ward-reception').progress).toBe(0);
    expect(state.containment).toBe(1);
    expect(state.noises.some(n => n.kind === 'ward' && n.position.x === -22)).toBe(true);
    expect(host.events.filter(e => e.kind === 'snuff')).toHaveLength(2);
    expect(state.longDarkEndsAt).toBeUndefined(); // Atrium still burns
    expect(state.phase).toBe('playing');
  }, 60_000);

  it('gutters a dropped lantern after 10 s', async () => {
    const { host, humans: [human], initial } = await start('sandbox', 1);
    await route(human, initial, [[-16.5, 13], [-16.5, 3], [-21.2, 1.2]]);
    use(human);
    await host.next('lantern', s => player(s, human).lantern === true);
    human.send({ type: 'interact', action: 'drop' });
    const dropped = await host.next('dropped', s => s.lanterns!.length === 1);
    const gone = await host.next('guttered', s => s.lanterns!.length === 0, 12_000);
    expect(gone.serverTime - dropped.serverTime).toBeGreaterThanOrEqual(9500);
    expect(player(gone, human).lantern).toBe(false);
  }, 30_000);

  it('turns a downed human into an Echo that drifts, pings, and can be revived where it stands', async () => {
    const { host, humans: [a, b], initial } = await start('hunt', 2, { health: 25 });
    const pa = player(initial, a).position, pb = player(initial, b).position;
    const len = Math.hypot(pa.x - pb.x, pa.z - pb.z);
    const approach: [number, number] = [pa.x + (pa.x - pb.x) / len * 1.2, pa.z + (pa.z - pb.z) / len * 1.2];
    await route(host, initial, [[16, 14], [-12, 13.5], approach]);
    host.send({ type: 'ability', ability: 'attack' });
    let state = await host.next('a downed', s => !player(s, a).alive);
    expect(player(state, a)).toMatchObject({ alive: false, echo: true });
    expect(player(state, a).downedAt).toBeGreaterThan(0);
    expect(state.phase).toBe('playing');
    const fallen = player(state, a).position;

    // Echoes drift (bounded by walls) but cannot use equipment or interact.
    for (let i = 0; i < 6; i++) {
      a.send({ type: 'input', forward: 1, strafe: 0, sprint: false, crouch: false, jump: false, yaw: Math.PI / 2 });
      await sleep(50);
    }
    a.send({ type: 'ability', ability: 'flare' });
    use(a);
    state = await host.next('echo moved', s => player(s, a).position.x < fallen.x - 0.5);
    await sleep(200);
    state = host.latest!;
    expect(player(state, a)).toMatchObject({ flares: MAX_FLARES, lantern: false, alive: false, echo: true });
    expect(player(state, a).carrying).toBeUndefined();
    expect(player(state, host).markedUntil).toBe(0);

    // Ping: humans learn the entity's rounded position; the entity hears nothing.
    a.send({ type: 'ability', ability: 'ping' });
    const ping = await b.event('ping', e => e.kind === 'ping' && !!e.position);
    const ent = player(state, host).position;
    expect(ping.position).toEqual({ x: Math.round(ent.x), y: 0, z: Math.round(ent.z) });
    await a.event('own ping', e => e.kind === 'ping');
    const cooled = await host.next('ping cooldown', s => (player(s, a).cooldowns?.ping ?? 0) > 0);
    expect(player(cooled, a).cooldowns!.ping!).toBeGreaterThan(cooled.serverTime + 15_000);
    expect(host.events.some(e => e.kind === 'ping')).toBe(false);

    // Revive at the Echo's current position.
    const echoAt = player(state, a).position;
    await walk(b, state, echoAt.x + 0.8, echoAt.z, 0.4);
    use(b);
    const reviving = await host.next('revive channel', s => player(s, b).channel?.kind === 'revive');
    expect(player(reviving, b).channel?.targetId).toBe(player(reviving, a).id);
    const revived = await host.next('revived', s => player(s, a).alive, 6000);
    expect(revived.serverTime - reviving.serverTime).toBeGreaterThanOrEqual(2500);
    expect(player(revived, a)).toMatchObject({ alive: true, echo: false, health: 10, position: { x: echoAt.x, z: echoAt.z } });
    expect((await host.event('revive event', e => e.kind === 'revive')).playerId).toBe(player(revived, a).id);
  }, 40_000);

  it('focuses the beam (4x drain), trickle-charges in ward light, and blackout forces the light off', async () => {
    const { host, humans: [human], initial } = await start('sandbox', 1);
    expect(player(initial, human).flashlightOn).toBe(true);
    expect(player(initial, human).battery).toBeGreaterThan(0.99);
    // The human starts inside Reception's lit region (12.6 m).
    human.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0, focus: true });
    const focused = await host.next('focus drain', s => player(s, human).focusing === true && player(s, human).battery! < 0.985, 3000);
    human.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0, focus: false });
    await host.next('unfocused', s => player(s, human).focusing === false);
    const lowest = player(host.latest!, human).battery!;
    await host.next('lit-region trickle', s => player(s, human).flashlightOn === true && player(s, human).battery! > lowest, 3000);
    expect(player(focused, human).flashlightOn).toBe(true);
    human.send({ type: 'ability', ability: 'flashlight' });
    const off = await host.next('flashlight off', s => player(s, human).flashlightOn === false);
    await sleep(300);
    human.send({ type: 'ability', ability: 'flashlight' });
    const on = await host.next('flashlight on', s => player(s, human).flashlightOn === true);
    expect(off).toBeDefined();

    const target = player(on, human).position;
    const near = await route(host, on, [[16, 14], [-12, 13.5], [target.x + 5, target.z - 2]]);
    host.send({ type: 'ability', ability: 'blackout' });
    const dark = await host.next('blackout', s => (s.blackouts?.length ?? 0) === 1);
    expect(dark.blackouts![0]).toMatchObject({ radius: 10 });
    expect(dark.blackouts![0].until - dark.serverTime).toBeGreaterThan(7000);
    expect(player(dark, human).flashlightOn).toBe(false);
    expect(player(dark, host).cooldowns?.blackout).toBeGreaterThan(dark.serverTime);
    const event = await host.event('blackout event', e => e.kind === 'blackout');
    // Snapshots round to 2 decimals on the wire; events carry exact positions.
    expect(event.position!.x).toBeCloseTo(player(near, host).position.x, 1);
    expect(event.position!.z).toBeCloseTo(player(near, host).position.z, 1);
    const later = await host.next('still dark', s => s.serverTime > dark.serverTime + 500);
    expect(player(later, human).flashlightOn).toBe(false);
    expect(player(later, human).battery!).toBeGreaterThanOrEqual(player(dark, human).battery!);
    expect(player(later, host).hunger).toBeGreaterThanOrEqual(0);
    expect(player(later, host).hunger).toBeLessThanOrEqual(1);
  }, 30_000);

  it('sends private, position-free motion bearings for the moving entity and decoys', async () => {
    const { host, humans: [human], initial } = await start('sandbox', 1);
    let state = await route(host, initial, [[16, 14], [-8, 13.5]]);
    // Still entity within 12 m: nothing to report.
    idle(host);
    await sleep(800);
    human.send({ type: 'ability', ability: 'motion' });
    const quiet = await human.event('no motion', e => e.kind === 'motion');
    expect(quiet).toMatchObject({ text: 'No motion' });
    expect(quiet.bearing).toBeUndefined();
    expect(quiet.position).toBeUndefined();
    human.events.length = 0;

    // Moving entity: bearing matches the server rule.
    await sleep(2600);
    state = await walk(host, state, -9.5, 13.5);
    human.send({ type: 'ability', ability: 'motion' });
    const ping = await human.event('motion bearing', e => e.kind === 'motion');
    const me = player(state, human), it = player(state, host);
    expect(ping.bearing).toBe(motionBearing(me.position, me.rotation, it.position));
    expect(ping.text).toBe(`Motion ${ping.bearing}`);
    expect(ping.position).toBeUndefined();
    expect(JSON.stringify(ping)).not.toContain(String(it.position.x));
    human.events.length = 0;

    // Decoy: placed ahead of the still entity, it registers as motion.
    host.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: Math.PI / 2 });
    await sleep(100);
    host.send({ type: 'ability', ability: 'decoy' });
    const decoyed = await host.next('decoy noise', s => s.noises.some(n => n.kind === 'decoy'));
    const decoy = decoyed.noises.find(n => n.kind === 'decoy')!;
    const e = player(decoyed, host).position;
    expect(Math.hypot(decoy.position.x - e.x, decoy.position.z - e.z)).toBeLessThanOrEqual(10.01);
    expect(decoy.position.x).toBeLessThan(e.x); // yaw PI/2 faces -X
    expect(decoy.expiresAt - decoyed.serverTime).toBeGreaterThan(5000);
    expect(player(decoyed, host).cooldowns?.decoy).toBeGreaterThan(decoyed.serverTime);
    await sleep(2600);
    const mine = player(human.latest!, human);
    human.send({ type: 'ability', ability: 'motion' });
    const decoyPing = await human.event('decoy motion', ev => ev.kind === 'motion');
    // The entity is still, so the decoy is the only signal.
    expect(decoyPing.bearing).toBe(motionBearing(mine.position, mine.rotation, decoy.position));
    // Only the detector's owner ever hears about motion.
    expect(host.events.some(ev => ev.kind === 'motion')).toBe(false);
  }, 30_000);

  it('adds 50% ambush damage after crouching still for 2 s', async () => {
    const { host, humans: [human], initial } = await start('sandbox', 1, { health: 100 });
    const t = player(initial, human).position;
    await route(host, initial, [[16, 14], [-12, 13.5], [t.x + 1.5, t.z - 0.5]]);
    for (let i = 0; i < 6; i++) { idle(host, true); await sleep(400); }
    idle(host, false);
    host.send({ type: 'ability', ability: 'attack' });
    const hit = await host.next('ambush hit', s => player(s, human).health < 100);
    expect(player(hit, human).health).toBe(100 - Math.round(BASE_ATTACK_DAMAGE * 1.5));
    const event = await host.event('hit event', e => e.kind === 'hit');
    expect(event.playerId).toBe(player(hit, human).id);
    // A plain follow-up hit after the cooldown deals base damage.
    await sleep(1300);
    host.send({ type: 'ability', ability: 'attack' });
    const second = await host.next('plain hit', s => player(s, human).health < player(hit, human).health);
    expect(player(second, human).health).toBe(player(hit, human).health - BASE_ATTACK_DAMAGE);
  }, 30_000);

  it('ignores malformed and unauthorized feature requests without crashing', async () => {
    const { host, humans: [human], initial } = await start('hunt', 1);
    const before = player(initial, human);
    for (const junk of [
      { type: 'ability', ability: 'heal' }, { type: 'ability', ability: { $: 1 } }, { type: 'ability', ability: '__proto__' },
      { type: 'interact', action: 'explode' }, { type: 'interact', action: null },
      { type: 'input', forward: 'fast', strafe: null, yaw: 'north', crouch: 'yes' },
      { type: 'setSetting', key: 'humanHealth', value: null }, { type: 'setSetting', key: 'roundLength', value: '9' },
      { type: 'nope' },
      // Humans cannot use entity abilities and vice versa.
      { type: 'ability', ability: 'blackout' }, { type: 'ability', ability: 'decoy' }, { type: 'ability', ability: 'attack' },
    ]) human.send(junk);
    host.send({ type: 'ability', ability: 'flare' });
    host.send({ type: 'ability', ability: 'motion' });
    host.send({ type: 'interact', action: 'use' });
    human.socket.send('42');
    human.socket.send('[]');
    human.send({ type: 'chat', text: 'barrier' });
    await new Promise<void>(resolve => host.socket.on('message', data => {
      const m = JSON.parse(data.toString()) as ServerMessage;
      if (m.type === 'chat' && m.text === 'barrier') resolve();
    }));
    const after = await host.next('post-junk tick', () => true);
    expect(after.phase).toBe('playing');
    expect(after.settings).toMatchObject({ humanHealth: 25, roundLength: 900000 });
    expect(after.blackouts).toEqual([]);
    expect(after.noises.filter(n => n.kind === 'decoy')).toEqual([]);
    expect(player(after, human)).toMatchObject({ health: before.health, alive: true, flares: MAX_FLARES });
    expect(player(after, host).channel).toBeUndefined();
    expect(Number.isFinite(player(after, human).position.x)).toBe(true);
    expect(human.errors.filter(text => text === 'Invalid message')).toHaveLength(2);
    expect(host.events.some(e => e.kind === 'motion')).toBe(false);
  }, 20_000);
});
