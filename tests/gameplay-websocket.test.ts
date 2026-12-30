import { pathBetween } from './support/path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type WebSocket from 'ws';
import {
  BIND_CHANNEL_MS, BIND_STAGGER_MS, FLARE_VEIL_DAMAGE, MAX_FLARES, UNVEIL_MS, packFactor,
} from '../shared/features.js';
import { getMap } from '../shared/maps/registry.js';
import { spawnForArrival } from '../shared/maps/mapRules.js';
import type { MapId, Mode, PropState } from '../shared/protocol.js';
import { HANG_GUARD_MS, Peer, player, startRound, startServer, route, walk, type LiveServer } from './support/live-server.js';

/** Mirrors SANDBOX_RECOVERY_MS in server/index.ts (not exported: importing it would start a server). */
const SANDBOX_RECOVERY_MS = 1500;

let server: LiveServer | undefined;
const sockets: WebSocket[] = [];
beforeAll(async () => { server = await startServer('Gameplay server'); }, HANG_GUARD_MS);
afterEach(() => { for (const socket of sockets.splice(0)) socket.terminate(); });
afterAll(() => server?.stop());

async function start(mode: Mode, count: number, mapId: MapId = 'research-facility', respawn = false) {
  const round = await startRound(server!.url, sockets, mode, count, { mapId, respawn, health: 25, failOnError: true });
  expect(round.initial.mapId).toBe(mapId);
  expect(round.initial.mode).toBe(mode);
  expect(round.initial.settings).toMatchObject({ humanHealth: 25, respawn });
  return round;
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
      // At rest means on the floor and motionless. Height alone is not enough: the wire rounds to
      // 0.01 m, so the last airborne tick (y < 0.005, still falling) can also read exactly 0.
      const { x, y, z } = prop.velocity;
      return prop.position.y === 0 && x === 0 && y === 0 && z === 0;
    });
    // Only that one rounded tick may touch the floor before the prop is at rest.
    expect(samples.filter(p => p.position.y === 0).length).toBeLessThanOrEqual(2);
    expect(samples[0].velocity.y).toBeGreaterThan(0);
    expect(samples.some(p => p.position.y > 0 && p.velocity.y < 0)).toBe(true);
    expect(samples.every(p => Number.isFinite(p.position.y) && p.position.y >= 0)).toBe(true);
    if (action === 'throw') expect(samples[0].position.z).toBeLessThan(startProp.position.z);
    const landed = samples[samples.length - 1];
    expect(landed.velocity).toEqual({ x: 0, y: 0, z: 0 });
    const next = await host.next('tick after landing', () => true);
    expect(next.props.find(p => p.id === landed.id)).toEqual(landed);
  }, HANG_GUARD_MS);

  it('smashes a thrown bottle for everyone, but not one that is put down', async () => {
    const { host, humans: [human], initial } = await start('sandbox', 1);
    const me = player(initial, human).position;
    const bottle = initial.props.filter(p => p.kind === 'bottle').sort((a, b) => Math.hypot(a.position.x - me.x, a.position.z - me.z) - Math.hypot(b.position.x - me.x, b.position.z - me.z))[0];
    await route(human, initial, pathBetween(getMap('research-facility'), me, bottle.position));
    const grab = async () => { human.send({ type: 'interact', action: 'grab' }); await host.next('bottle in hand', s => player(s, human).carrying === bottle.id); };
    await grab();
    human.send({ type: 'interact', action: 'drop' });
    await host.next('bottle put down whole', s => !player(s, human).carrying && s.props.some(p => p.id === bottle.id && p.position.y === 0));
    await grab();
    const heard = host.event('the smash', e => e.kind === 'shatter');
    human.send({ type: 'interact', action: 'throw' });
    const smash = await heard;
    expect(smash.position).toBeDefined();
    expect(Math.hypot(smash.velocity!.x, smash.velocity!.z)).toBeGreaterThan(0);
    const after = await host.next('bottle gone', s => !s.props.some(p => p.id === bottle.id));
    expect(after.props).toHaveLength(initial.props.length - 1);
  }, HANG_GUARD_MS);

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
  }, HANG_GUARD_MS);

  it.each(['sandbox', 'hunt'] as const)('resolves four distinct flare hits in %s: veil burn, unveil (finished by focus beams if needed), then bind', async mode => {
    const { host, humans, initial } = await start(mode, 4);
    expect(player(initial, host).veil).toBe(1);
    // Meet the three reception humans. The fourth approaches via the gap east of reception.
    await Promise.all([
      walk(host, initial, -16.5, 14),
      walk(humans[3], initial, -16.5, -4).then(s => walk(humans[3], s, -16.5, 13)),
    ]);
    // The balance constants decide whether four flares are enough to unveil on their own.
    const perFlare = FLARE_VEIL_DAMAGE * packFactor(humans.length);
    let markedUntil = 0, unveiledBy = 0;
    for (const [i, human] of humans.entries()) {
      const beforeFlare = host.latest!.serverTime;
      human.send({ type: 'ability', ability: 'flare' });
      const hit = await host.next(`flare hit ${i + 1}`, s =>
        player(s, host).markedUntil > markedUntil && s.serverTime > player(s, host).markedUntil - 5000);
      const entity = player(hit, host);
      markedUntil = entity.markedUntil;
      expect(markedUntil).toBeGreaterThan(hit.serverTime);
      expect(entity.stunHits).toBe(mode === 'hunt' ? i + 1 : 0);
      // Each flare burns the veil until it unveils for UNVEIL_MS. Flares after that only mark.
      const left = 1 - perFlare * (i + 1);
      if (left > 0) expect(entity.veil).toBeCloseTo(left, 1);
      else {
        expect(entity.veil).toBe(0);
        expect(entity.unveiledUntil).toBeGreaterThan(hit.serverTime);
        if (!unveiledBy) expect(entity.unveiledUntil).toBeGreaterThanOrEqual(beforeFlare + UNVEIL_MS);
        unveiledBy ||= i + 1;
      }
      // Flare hits never change ward containment or end the round on their own.
      expect(hit.containment).toBe(initial.containment);
      expect(hit.phase).toBe('playing');
    }
    if (!unveiledBy) {
      // Every human holds a focus beam on it until the rest of the veil is gone.
      const target = player(host.latest!, host).position;
      for (const human of humans) {
        const me = player(host.latest!, human).position;
        human.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, focus: true,
          yaw: Math.atan2(-(target.x - me.x), -(target.z - me.z)) });
      }
      await host.next('focus beams unveil', s => player(s, host).veil === 0 && player(s, host).unveiledUntil! > s.serverTime);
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
    const { startedAt, endsAt } = player(binding, humans[3]).channel!;
    expect(endsAt - startedAt).toBe(BIND_CHANNEL_MS);
    expect(bound.serverTime).toBeGreaterThanOrEqual(endsAt);
    expect(player(bound, host)).toMatchObject({ veil: 1, unveiledUntil: 0 });
    expect(bound.containment).toBe(initial.containment);
    expect(humans.map(h => player(bound, h).flares)).toEqual(humans.map(() => MAX_FLARES));
    // Staggered: movement input does nothing for BIND_STAGGER_MS.
    const staggerAt = player(bound, host).position;
    host.send({ type: 'input', forward: 1, strafe: 0, sprint: true, crouch: false, jump: false, yaw: 0 });
    const still = await host.next('staggered input', s => player(s, host).lastInputAt > player(bound, host).lastInputAt);
    expect(player(still, host).lastInputAt).toBeLessThan(bound.serverTime + BIND_STAGGER_MS);
    expect(player(still, host).position).toEqual(staggerAt);
    expect(bound.players.filter(p => p.role === 'human').every(p => p.alive && p.health === 25)).toBe(true);
    expect(bound.phase).toBe('playing');
    expect(host.events.some(event => event.kind === 'bind')).toBe(true);
    expect(host.events.some(event => event.kind === 'roundEnd')).toBe(false);
    host.send({ type: 'ability', ability: 'reveal' });
    const continued = await host.next('post-bind reveal', s => player(s, host).revealUntil > s.serverTime);
    expect(continued.phase).toBe('playing');
  }, HANG_GUARD_MS);

  it.each([
    { mode: 'sandbox', respawn: false }, { mode: 'sandbox', respawn: true },
    { mode: 'hunt', respawn: false }, { mode: 'hunt', respawn: true },
  ] as const)('resolves lethal damage in $mode with respawn=$respawn', async ({ mode, respawn }) => {
    const { host, humans: [human], initial } = await start(mode, 1, 'hollow-lane', respawn);
    const target = player(initial, human);
    const near = await route(host, initial, pathBetween(getMap('hollow-lane'), player(initial, host).position, target.position));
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
      let lastDown = hit;
      recovered = await host.next('automatic recovery', s => { if (player(s, human).alive) return true; lastDown = s; return false; });
      // Recovery happens on the first tick at or after the deadline, however late that tick runs.
      const due = player(hit, human).downedAt! + SANDBOX_RECOVERY_MS;
      expect(lastDown.serverTime).toBeLessThan(due);
      expect(recovered.serverTime).toBeGreaterThanOrEqual(due);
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
  }, HANG_GUARD_MS);
});
