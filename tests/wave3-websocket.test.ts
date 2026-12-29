import { damageAt } from '../shared/wave3Rules';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ClientMessage, MapId, Mode, RoomSnapshot, ServerMessage } from '../shared/protocol.js';
import type { PhotoEvent, RoundReel } from '../shared/wave3.js';
import {
  CAMERA_VEIL_BURN, CLING_HEIGHT, FEED_HEAL_FRACTION, POUNCE_DAMAGE, PURGE_ENTITY_HEALTH_BASE, PURGE_ENTITY_HEALTH_PER_SOLDIER,
  PURGE_ROUND_MS, TOOL_CHARGES, WEAPONS,
} from '../shared/wave3.js';
import { getMap } from '../shared/maps/registry.js';
import { lineOfSightClear } from '../shared/features.js';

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
    server.once('exit', code => reject(new Error(`Wave 3 server exited (${code}): ${output}`)));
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
  readonly photos: PhotoEvent[] = [];
  readonly reels: RoundReel[] = [];
  latest?: RoomSnapshot;

  constructor(readonly name: string) {
    sockets.push(this.socket);
    this.socket.on('message', data => {
      const message = JSON.parse(data.toString()) as ServerMessage;
      if (message.type === 'event') this.events.push(message);
      if (message.type === 'error') this.errors.push(message.text);
      if (message.type === 'photo') this.photos.push(message.photo);
      if (message.type === 'reel') this.reels.push(message.reel);
      if (message.type === 'snapshot') this.latest = message.snapshot;
    });
  }

  send(message: ClientMessage | Record<string, unknown>) {
    this.socket.send(JSON.stringify(message));
  }

  next(label: string, matches: (s: RoomSnapshot) => boolean, timeoutMs = 8000): Promise<RoomSnapshot> {
    return new Promise((resolve, reject) => {
      const cleanup = () => { clearTimeout(timer); this.socket.off('message', receive); this.socket.off('close', closed); };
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

  waitFor<T>(label: string, pick: () => T | undefined, timeoutMs = 8000): Promise<T> {
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const poll = () => {
        const found = pick();
        if (found !== undefined) return resolve(found);
        if (Date.now() - started > timeoutMs) return reject(new Error(`${this.name} waiting for ${label}: timeout`));
        setTimeout(poll, 20);
      };
      poll();
    });
  }

  event(label: string, matches: (e: Event) => boolean, timeoutMs = 8000): Promise<Event> {
    return this.waitFor(label, () => this.events.find(matches), timeoutMs);
  }
}

async function lobby(count: number) {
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
  return { host, humans };
}

async function startRound(host: Peer, mode: Mode, count: number, health: number, mapId: MapId = 'research-facility') {
  host.send({ type: 'setMap', mapId });
  host.send({ type: 'setMode', mode });
  host.send({ type: 'setSetting', key: 'humanHealth', value: health });
  host.send({ type: 'startRound' });
  return host.next('start', s => s.phase === 'playing' && s.players.length === count + 1 && s.mode === mode);
}

function player(s: RoomSnapshot, peer: Peer) {
  return s.players.find(p => p.name === peer.name)!;
}

async function walk(peer: Peer, state: RoomSnapshot, x: number, z: number, tolerance = 0.4) {
  for (let tick = 0; tick < 300; tick++) {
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

/** Face a point (and pitch) without moving. */
function aim(peer: Peer, from: { x: number; z: number }, to: { x: number; z: number }, pitch = 0) {
  const yaw = Math.atan2(-(to.x - from.x), -(to.z - from.z));
  peer.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw, pitch });
  return yaw;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const map = getMap('research-facility');

describe('wave 3 over real WebSockets', () => {
  it('validates loadouts in the lobby and refuses them mid-Hunt', async () => {
    const { host, humans: [human] } = await lobby(1);
    human.send({ type: 'setLoadout', tool: 'scanner' });
    let state = await host.next('scanner chosen', s => player(s, human).tool === 'scanner');
    expect(player(state, human).toolCharges).toBe(TOOL_CHARGES.scanner);
    for (const bad of [{ tool: 'bazooka' }, { primary: 'pistol' }, { tool: 'camera', primary: 'laser' }, {}]) human.send({ type: 'setLoadout', ...bad });
    await human.waitFor('errors', () => human.errors.length >= 4 ? true : undefined);
    expect(human.errors.slice(0, 4)).toEqual(Array(4).fill('Invalid loadout'));
    human.send({ type: 'setLoadout', primary: 'shotgun' });
    state = await host.next('shotgun chosen', s => player(s, human).primary === 'shotgun');
    expect(player(state, human).tool).toBe('scanner');

    state = await startRound(host, 'hunt', 1, 100);
    expect(player(state, human)).toMatchObject({ tool: 'scanner', toolCharges: TOOL_CHARGES.scanner });
    expect(player(state, human).weapon).toBeUndefined();
    human.send({ type: 'setLoadout', tool: 'medkit' });
    await human.waitFor('mid-round refusal', () => human.errors.includes('Loadouts can only change in the lobby') ? true : undefined);
    // Scanner works anywhere: private bearing + band.
    human.send({ type: 'ability', ability: 'tool' });
    const scan = await human.event('scan', e => e.kind === 'scan');
    expect(scan.band).toBe('far');
    expect(scan.bearing).toBeDefined();
    expect(host.events.some(e => e.kind === 'scan')).toBe(false);
    state = await host.next('charge used', s => player(s, human).toolCharges === TOOL_CHARGES.scanner - 1);
    expect(state.omen).toBeUndefined();
    expect(state.nextOmenAt! - state.serverTime).toBeGreaterThan(80_000);
  }, 30_000);

  it('camera photo is broadcast; cling + pounce knocks a human down', async () => {
    const { host, humans: [human] } = await lobby(1);
    let state = await startRound(host, 'hunt', 1, 100);
    expect(player(state, human)).toMatchObject({ tool: 'camera', toolCharges: TOOL_CHARGES.camera });
    const spawn = player(state, host).position;
    expect(spawn).toMatchObject({ x: 16, z: 16 });

    // Cling to the security wall next to the spawn.
    host.send({ type: 'ability', ability: 'cling' });
    state = await host.next('clinging', s => !!player(s, host).cling);
    expect(player(state, host).cling!.normal).toEqual({ x: 0, z: -1 });
    expect(player(state, host).position.y).toBe(CLING_HEIGHT);
    await host.event('private cling event', e => e.kind === 'cling');
    // Movement is ignored while clinging; height holds against gravity.
    host.send({ type: 'input', forward: 1, strafe: 0, sprint: true, crouch: false, jump: true, yaw: 0 });
    await sleep(400);
    expect(player(host.latest!, host).position).toMatchObject({ x: 16, y: CLING_HEIGHT, z: 16 });

    state = await route(human, state, [[-16.5, 13], [-12, 13.5], [16, 13]]);
    expect(human.events.some(e => e.kind === 'cling')).toBe(false);

    // Photograph it from below.
    aim(human, player(state, human).position, spawn, 0.3);
    await human.next('aimed', s => Math.abs(Math.abs(player(s, human).rotation) - Math.PI) < 0.2);
    human.send({ type: 'ability', ability: 'tool' });
    const photo = await host.waitFor('photo at entity', () => host.photos[0]);
    expect(photo).toMatchObject({ byId: player(state, human).id, caught: true });
    expect(photo.entityPosition).toMatchObject({ x: 16, z: 16 });
    expect((await human.waitFor('photo at human', () => human.photos[0])).id).toBe(photo.id);
    expect((await human.event('tool event', e => e.kind === 'tool')).text).toContain('caught the Unseen');
    state = await host.next('marked + veil burnt', s => player(s, host).markedUntil > s.serverTime && player(s, human).toolCharges === TOOL_CHARGES.camera - 1);
    expect(player(state, host).veil!).toBeLessThanOrEqual(1 - CAMERA_VEIL_BURN + 0.01);

    // Face the human (yaw 0 looks toward -Z) and pounce.
    host.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0 });
    await host.next('entity facing', s => Math.abs(player(s, host).rotation) < 0.01);
    host.send({ type: 'ability', ability: 'attack' });
    const pounced = await human.event('pounce hit', e => e.kind === 'pounce' && e.targetId === player(state, human).id);
    expect(pounced.text).toBe('The Unseen pounced on Human0');
    state = await host.next('knocked down', s => (player(s, human).knockedUntil ?? 0) > s.serverTime);
    expect(player(state, human).health).toBe(100 - POUNCE_DAMAGE);
    expect(player(state, host).cling).toBeUndefined();
    const pinned = player(state, human).position;
    human.send({ type: 'input', forward: 1, strafe: 0, sprint: true, crouch: false, jump: false, yaw: 0 });
    await sleep(200);
    expect(player(host.latest!, human).position).toMatchObject({ x: pinned.x, z: pinned.z });
    // Landed; the cling is on cooldown.
    state = await host.next('landed', s => !player(s, host).pounce && player(s, host).position.y === 0, 4000);
    expect(player(state, host).cooldowns!.cling! - state.serverTime).toBeGreaterThan(2000);
    expect(player(state, host).cooldowns!.pounce! - state.serverTime).toBeGreaterThan(5000);
  }, 60_000);

  it('Purge: weapons, lag-compensated hits, walls block, reload, feeding and the reveal reel', async () => {
    const { host, humans: [a, b] } = await lobby(2);
    a.send({ type: 'setLoadout', primary: 'rifle' });
    b.send({ type: 'setLoadout', primary: 'shotgun' });
    host.send({ type: 'setMode', mode: 'purge' });
    let state = await host.next('purge lobby', s => s.mode === 'purge' && player(s, b).primary === 'shotgun');
    expect(state.settings.roundLength).toBe(PURGE_ROUND_MS);
    state = await startRound(host, 'purge', 2, 25);
    const max = PURGE_ENTITY_HEALTH_BASE + PURGE_ENTITY_HEALTH_PER_SOLDIER * 2;
    expect(player(state, host)).toMatchObject({ maxHealth: max, health: max });
    expect(player(state, a).weapon).toMatchObject({ primary: 'rifle', equipped: 'rifle', ammo: { rifle: { mag: 30, reserve: 90 }, pistol: { mag: 12, reserve: null } } });
    expect(player(state, b).weapon).toMatchObject({ primary: 'shotgun', equipped: 'shotgun', ammo: { shotgun: { mag: 6, reserve: 24 } } });
    expect(player(state, a)).toMatchObject({ flares: 0 });
    expect(player(state, a).toolCharges).toBeUndefined();
    expect(state.wards).toEqual([]);
    expect((await a.event('round start', e => e.kind === 'roundStart')).text).toContain('Purge');

    // A hits the Unseen across the facility (rifle, aimed at its chest).
    const pa = player(state, a).position, it = player(state, host).position;
    expect(lineOfSightClear(map, pa, it)).toBe(true);
    const dist = Math.hypot(it.x - pa.x, it.z - pa.z);
    const yaw = Math.atan2(-(it.x - pa.x), -(it.z - pa.z));
    const pitch = Math.atan2(0.95 - 1.6, dist);
    // Long shot: damage falls off with distance (see damageAt).
    const dealt = Math.round(damageAt(WEAPONS.rifle, Math.hypot(dist, 0.65) - 0.5));
    expect(dealt).toBeLessThanOrEqual(WEAPONS.rifle.damage);
    a.send({ type: 'fire', yaw, pitch, viewTime: state.serverTime, weapon: 'pistol' }); // not equipped: ignored
    a.send({ type: 'fire', yaw, pitch, viewTime: state.serverTime, weapon: 'rifle' });
    const hit = await b.event('hit shot', e => e.kind === 'shot');
    expect(hit.shot).toMatchObject({ by: player(state, a).id, hit: true });
    expect(Math.abs(hit.shot!.damage! - dealt)).toBeLessThanOrEqual(1);
    const taken = hit.shot!.damage!;
    expect(hit.shot!.to).toHaveLength(1);
    expect(Math.hypot(hit.shot!.to[0].x - it.x, hit.shot!.to[0].z - it.z)).toBeLessThan(0.6);
    state = await host.next('damage', s => player(s, host).health === max - taken);
    expect(state.noises.filter(n => n.kind === 'gunfire')).toEqual([expect.objectContaining({ sourceId: player(state, a).id })]);
    expect(player(state, a).weapon!.ammo.rifle!.mag).toBe(29);
    expect(host.events.filter(e => e.kind === 'shot')).toHaveLength(1);

    // Reload: refill the mag from reserve after reloadMs.
    a.send({ type: 'ability', ability: 'reload' });
    state = await host.next('reloading', s => (player(s, a).weapon!.reloadUntil ?? 0) > s.serverTime);
    a.send({ type: 'fire', yaw, pitch, viewTime: state.serverTime, weapon: 'rifle' }); // refused mid-reload
    state = await host.next('reloaded', s => player(s, a).weapon!.ammo.rifle!.mag === 30, 5000);
    expect(player(state, a).weapon!.ammo.rifle!.reserve).toBe(89);
    expect(player(state, host).health).toBe(max - taken);
    a.send({ type: 'ability', ability: 'swap' });
    state = await host.next('swapped', s => player(s, a).weapon!.equipped === 'pistol');

    // B goes behind the security wall; its shotgun blast stops at the wall.
    state = await route(b, state, [[-12, 13.5], [0, 14], [0, 19], [16, 19.5]]);
    const pb = player(state, b).position;
    expect(lineOfSightClear(map, pb, it)).toBe(false);
    b.send({ type: 'fire', yaw: Math.atan2(-(it.x - pb.x), -(it.z - pb.z)), pitch: 0, viewTime: state.serverTime, weapon: 'shotgun' });
    const blocked = await a.event('blocked shot', e => e.kind === 'shot' && e.shot!.by === player(state, b).id);
    expect(blocked.shot!.hit).toBe(false);
    expect(blocked.shot!.to).toHaveLength(WEAPONS.shotgun.pellets);
    for (const p of blocked.shot!.to) expect(p.z).toBeGreaterThan(17);
    state = await host.next('after blocked', s => player(s, b).weapon!.ammo.shotgun!.mag === 5);
    expect(player(state, host).health).toBe(max - taken);

    // The Unseen goes around the wall and downs B; A comes over (but not too close).
    await Promise.all([
      route(host, state, [[21, 15.5], [21, 19.5]]).then(s => walk(host, s, 17.2, 19.5, 0.2)),
      route(a, state, [[-12, 13.5], [0, 14], [0, 19], [12, 19.5]]),
    ]);
    host.send({ type: 'ability', ability: 'attack' });
    state = await host.next('B down', s => !player(s, b).alive);
    expect(player(state, b).echo).toBe(false);
    expect(player(state, a).alive).toBe(true);

    // Feed on B: 3 s channel, heals, and B is out for good.
    host.send({ type: 'interact', action: 'use' });
    const feeding = await host.next('feed channel', s => player(s, host).channel?.kind === 'feed');
    expect(player(feeding, host).channel!.targetId).toBe(player(state, b).id);
    const fed = await a.event('fed', e => e.kind === 'feed', 6000);
    expect(fed).toMatchObject({ text: 'The Unseen fed on Human1', targetId: player(state, b).id });
    state = await host.next('healed', s => player(s, host).health > max - taken);
    expect(player(state, host).health).toBe(Math.min(max, Math.round(max - taken + FEED_HEAL_FRACTION * max)));
    expect(player(state, b)).toMatchObject({ alive: false, echo: false });

    // A cannot revive a fed soldier.
    state = await walk(a, state, 16.4, 19.5, 0.25);
    a.send({ type: 'interact', action: 'use' });
    await sleep(500);
    expect(player(host.latest!, a).channel).toBeUndefined();
    expect(player(host.latest!, b).alive).toBe(false);

    // Down A: no soldier left standing, the Unseen wins, and everyone gets the reel.
    host.send({ type: 'ability', ability: 'attack' });
    const ended = await a.event('round end', e => e.kind === 'roundEnd');
    expect(ended.winner).toBe('entity');
    const reel = await a.waitFor('reel', () => a.reels[0]);
    expect((await host.waitFor('host reel', () => host.reels[0])).moments).toEqual(reel.moments);
    expect(reel).toMatchObject({ mapId: 'research-facility', winner: 'entity' });
    expect(reel.tracks.map(t => t.role).sort()).toEqual(['entity', 'human', 'human']);
    for (const track of reel.tracks) expect(track.samples.length % 4).toBe(0);
    const kinds = reel.moments.map(m => m.kind);
    expect(kinds).toContain('feed');
    expect(kinds.filter(k => k === 'down')).toHaveLength(2);
    expect(reel.moments.map(m => m.t)).toEqual([...reel.moments.map(m => m.t)].sort((x, y) => x - y));
    expect(JSON.stringify(reel).length).toBeLessThan(120_000);
  }, 120_000);
});
