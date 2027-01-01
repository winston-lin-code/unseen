import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type WebSocket from 'ws';
import {
  AMBUSH_MULTIPLIER, AMBUSH_STILL_MS, BASE_ATTACK_DAMAGE, BIND_RANGE, BINDING_HOUR_VEIL_CAP, BLACKOUT_MS, BLACKOUT_RADIUS, DECOY_MS, DECOY_RANGE,
  KINDLE_CHANNEL_MS, LANTERN_GUTTER_MS, LIT_REGION_BATTERY_GAIN_PER_SECOND, MAX_FLARES, MOTION_RECENT_MS,
  PING_COOLDOWN_MS, REVIVE_CHANNEL_MS, REVIVE_HEALTH_FRACTION, SNUFF_RANGE, WARD_RANGE,
  WARD_REGION_RADIUS, flameCooldownMs, motionBearing, snuffChannelMs,
} from '../shared/features.js';
import { getMap } from '../shared/maps/registry.js';
import type { ChannelState, Mode, RoomSnapshot } from '../shared/protocol.js';
import { HANG_GUARD_MS, Peer, player, route, startRound, startServer, ticksFor, walk, type LiveServer, type RoundOptions } from './support/live-server.js';

let server: LiveServer | undefined;
const sockets: WebSocket[] = [];
beforeAll(async () => { server = await startServer('Feature server'); }, HANG_GUARD_MS);
afterEach(() => { for (const socket of sockets.splice(0)) socket.terminate(); });
afterAll(() => server?.stop());

const start = (mode: Mode, count: number, opts: RoundOptions = {}) => startRound(server!.url, sockets, mode, count, opts);

/**
 * Walk toward `target` until safely inside `reach`. Stopping "within 0.5 m of a waypoint that is
 * nearly out of reach" depends on step phase; stopping relative to the thing being used does not.
 */
const approach = (peer: Peer, state: RoomSnapshot, target: { x: number; z: number }, reach: number) =>
  walk(peer, state, target.x, target.z, reach - 0.5);

/** A finished channel ran its full, rule-defined length on the server clock. */
function expectFullChannel(channel: ChannelState | undefined, length: number, finished: RoomSnapshot) {
  expect(channel!.endsAt - channel!.startedAt).toBe(length);
  expect(finished.serverTime).toBeGreaterThanOrEqual(channel!.endsAt);
}

/** Stand still (zero input) so the server records no displacement. */
function idle(peer: Peer, crouch = false, yaw = 0) {
  peer.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch, jump: false, yaw });
}
/** A blow only lands on what it faces. */
const facing = (from: { x: number; z: number }, to: { x: number; z: number }) => Math.atan2(-(to.x - from.x), -(to.z - from.z));

describe('ward, lantern, revive and equipment features over real WebSockets', () => {
  const use = (peer: Peer) => peer.send({ type: 'interact', action: 'use' });
  const ward = (s: RoomSnapshot, id: string) => s.wards!.find(w => w.id === id)!;
  const anchor = (id: string) => getMap('research-facility').wards.find(w => w.id === id)!.position;
  const reception = anchor('ward-reception');
  /** Walk waypoints, then up to a ward until it can be used. */
  const toWard = async (peer: Peer, state: RoomSnapshot, id: string, via: ReadonlyArray<readonly [number, number]>) =>
    approach(peer, await route(peer, state, via), anchor(id), WARD_RANGE);

  it('carries flames to every ward, opens the Binding Hour, and wins it with a bind', async () => {
    const { host, humans: [h0, h1, h2], initial } = await start('hunt', 3);
    expect(initial.wards).toHaveLength(5);
    expect(initial.wards!.filter(w => w.lit).map(w => w.id).sort()).toEqual(['ward-atrium', 'ward-reception']);
    expect(initial.wards!.every(w => w.region === WARD_REGION_RADIUS)).toBe(true);
    expect(initial).toMatchObject({ containment: 2, containmentGoal: 5, bindingHour: false, lanterns: [] });
    expect(initial.longDarkEndsAt).toBeUndefined();
    for (const human of [h0, h1, h2]) {
      expect(player(initial, human)).toMatchObject({ flares: MAX_FLARES, flashlightOn: true, focusing: false, lantern: false });
      expect(player(initial, human).battery).toBeGreaterThan(0.99);
    }
    expect(player(initial, host)).toMatchObject({ veil: 1, unveiledUntil: 0 });

    await Promise.all([h0, h1, h2].map(h => toWard(h, initial, 'ward-reception', [[-16.5, 13], [-16.5, 3]])));

    // Take a flame instantly; the ward stays lit and hands out one flame per 8 s.
    const beforeTake = host.latest!.serverTime;
    use(h0);
    let state = await host.next('h0 lantern', s => player(s, h0).lantern === true);
    expect(ward(state, 'ward-reception').lit).toBe(true);
    expect(ward(state, 'ward-reception').flameReadyAt!).toBeGreaterThanOrEqual(beforeTake + flameCooldownMs(3));
    expect(state.serverTime).toBeLessThan(ward(state, 'ward-reception').flameReadyAt!);
    use(h1);
    const refused = await host.settled(h1);
    expect(refused.serverTime).toBeLessThan(ward(refused, 'ward-reception').flameReadyAt!);
    expect(player(refused, h1).lantern).toBe(false);

    // Drop and pick the lantern back up.
    const beforeDrop = host.latest!.serverTime;
    h0.send({ type: 'interact', action: 'drop' });
    state = await host.next('dropped lantern', s => (s.lanterns?.length ?? 0) === 1);
    expect(player(state, h0).lantern).toBe(false);
    expect(state.lanterns![0].gutterAt).toBeGreaterThanOrEqual(beforeDrop + LANTERN_GUTTER_MS);
    use(h0);
    state = await host.next('picked up', s => s.lanterns!.length === 0 && player(s, h0).lantern === true);

    // Lantern carriers cannot focus.
    h0.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0, focus: true });
    state = await host.next('focus refused', s => player(s, h0).lastInputAt > player(state, h0).lastInputAt);
    expect(player(state, h0).focusing).toBe(false);

    // Place the flame on the unlit Laboratory ward: a 1 s kindle.
    state = await toWard(h0, state, 'ward-laboratory', [[-16.5, 3], [-6, 2]]);
    use(h0);
    const kindling = await host.next('kindle channel', s => player(s, h0).channel?.kind === 'kindle');
    expect(player(kindling, h0).channel?.targetId).toBe('ward-laboratory');
    state = await host.next('lab lit', s => ward(s, 'ward-laboratory').lit);
    expectFullChannel(player(kindling, h0).channel, KINDLE_CHANNEL_MS, state);
    expect(player(state, h0)).toMatchObject({ lantern: false });
    expect(state.containment).toBe(3);
    expect(state.noises.some(n => n.kind === 'ward' && n.position.x === -6 && n.position.z === -7)).toBe(true);
    expect((await host.event('ward event', e => e.kind === 'ward')).position).toMatchObject({ x: -6, z: -7 });

    // h1 takes a flame from the freshly lit lab and kindles Containment.
    state = await toWard(h1, state, 'ward-laboratory', [[-16.5, 3], [-6, 2]]);
    use(h1);
    state = await host.next('h1 lantern', s => player(s, h1).lantern === true);
    state = await toWard(h1, state, 'ward-containment', [[-6, 2], [10, 2]]);
    use(h1);
    state = await host.next('containment lit', s => ward(s, 'ward-containment').lit);

    // h2 waits for Reception's flame cooldown, then kindles the Break Room: all five lit.
    const ready = ward(state, 'ward-reception').flameReadyAt ?? 0;
    if (ready > state.serverTime) state = await host.at(ready);
    use(h2);
    state = await host.next('h2 lantern', s => player(s, h2).lantern === true);
    state = await toWard(h2, state, 'ward-break-room', [[-16.5, 3], [-16.5, 13], [1, 14]]);
    use(h2);
    state = await host.next('binding hour', s => s.bindingHour === true);
    expect(state.wards!.every(w => w.lit)).toBe(true);
    expect(state.containment).toBe(5);
    expect((await host.event('binding hour event', e => e.kind === 'bindingHour')).text).toContain('Binding Hour');

    // The Binding Hour caps the veil and keeps the entity exposed.
    state = await route(host, state, [[16, 14], [3.5, 16.5]]);
    state = await host.next('capped veil', s => player(s, host).veil! <= BINDING_HOUR_VEIL_CAP && player(s, host).exposedUntil! > s.serverTime);

    // Burn it down with the focus beam from bind range, then bind once to win.
    state = await approach(h2, state, player(state, host).position, BIND_RANGE);
    const me = player(state, h2).position, it = player(state, host).position;
    h2.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false,
      yaw: Math.atan2(-(it.x - me.x), -(it.z - me.z)), focus: true });
    state = await host.next('unveiled', s => (player(s, host).unveiledUntil ?? 0) > s.serverTime);
    expect((await host.event('unveiled event', e => e.kind === 'unveiled')).playerId).toBe(player(state, host).id);
    h2.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0, focus: false });
    use(h2);
    state = await host.next('bind win', s => s.phase === 'lobby');
    const ended = await host.event('round end', e => e.kind === 'roundEnd');
    expect(ended).toMatchObject({ text: 'The humans bound the Unseen in the Binding Hour', winner: 'humans' });
  }, HANG_GUARD_MS);

  it('snuffs dropped lanterns and lit wards; blackout drops lanterns and stops ward burn', async () => {
    const { host, humans: [human], initial } = await start('hunt', 1, { health: 100 });
    let hs = await toWard(human, initial, 'ward-reception', [[-16.5, 13], [-16.5, 3]]);
    use(human);
    hs = await host.next('lantern', s => player(s, human).lantern === true);

    // Near a lantern carrier and a lit ward, the veil burns.
    let state = await route(host, hs, [[16, 14], [-12, 13.5], [-16.5, 13], [-16.5, 3]]);
    state = await approach(host, state, reception, SNUFF_RANGE);
    state = await host.next('veil burn', s => player(s, host).veil! < 0.95);

    host.send({ type: 'ability', ability: 'blackout' });
    state = await host.next('blackout drop', s => (s.blackouts?.length ?? 0) === 1 && s.lanterns!.length === 1);
    expect(player(state, human).lantern).toBe(false);
    const veilAtBlackout = player(state, host).veil!;
    const later = await host.after(1000);
    expect(later.serverTime).toBeLessThan(state.blackouts![0].until);
    expect(player(later, host).veil!).toBeGreaterThanOrEqual(veilAtBlackout);

    // Snuff the dropped lantern instantly, then channel a 4 s snuff on Reception.
    use(host);
    state = await host.next('lantern snuffed', s => s.lanterns!.length === 0);
    expect(host.events.some(e => e.kind === 'snuff')).toBe(true);
    use(host);
    const snuffing = await host.next('snuff channel', s => player(s, host).channel?.kind === 'snuff');
    expect(player(snuffing, host).channel?.targetId).toBe('ward-reception');
    await host.next('snuff progress drains', s => ward(s, 'ward-reception').lit && ward(s, 'ward-reception').progress < 0.8);
    state = await host.next('reception snuffed', s => !ward(s, 'ward-reception').lit, ticksFor(snuffChannelMs(1) * 2));
    expectFullChannel(player(snuffing, host).channel, snuffChannelMs(1), state);
    expect(ward(state, 'ward-reception').progress).toBe(0);
    expect(state.containment).toBe(1);
    expect(state.noises.some(n => n.kind === 'ward' && n.position.x === -22)).toBe(true);
    expect(host.events.filter(e => e.kind === 'snuff')).toHaveLength(2);
    expect(state.longDarkEndsAt).toBeUndefined(); // Atrium still burns
    expect(state.phase).toBe('playing');
  }, HANG_GUARD_MS);

  it('gutters a dropped lantern after LANTERN_GUTTER_MS', async () => {
    const { host, humans: [human], initial } = await start('sandbox', 1);
    await toWard(human, initial, 'ward-reception', [[-16.5, 13], [-16.5, 3]]);
    use(human);
    await host.next('lantern', s => player(s, human).lantern === true);
    const beforeDrop = host.latest!.serverTime;
    human.send({ type: 'interact', action: 'drop' });
    const dropped = await host.next('dropped', s => s.lanterns!.length === 1);
    const gone = await host.next('guttered', s => s.lanterns!.length === 0, ticksFor(LANTERN_GUTTER_MS * 1.5));
    const { gutterAt } = dropped.lanterns![0];
    expect(gutterAt).toBeGreaterThanOrEqual(beforeDrop + LANTERN_GUTTER_MS);
    expect(gutterAt).toBeLessThanOrEqual(dropped.serverTime + LANTERN_GUTTER_MS);
    expect(gone.serverTime).toBeGreaterThanOrEqual(gutterAt);
    expect(player(gone, human).lantern).toBe(false);
  }, HANG_GUARD_MS);

  it('turns a downed human into an Echo that drifts, pings, and can be revived where it stands', async () => {
    const { host, humans: [a, b], initial } = await start('hunt', 2, { health: 25 });
    const pa = player(initial, a).position, pb = player(initial, b).position;
    const len = Math.hypot(pa.x - pb.x, pa.z - pb.z);
    const approach: [number, number] = [pa.x + (pa.x - pb.x) / len * 1.2, pa.z + (pa.z - pb.z) / len * 1.2];
    const there = await route(host, initial, [[16, 14], [-12, 13.5], approach]);
    idle(host, false, facing(player(there, host).position, pa));
    host.send({ type: 'ability', ability: 'attack' });
    let state = await host.next('a downed', s => !player(s, a).alive);
    expect(player(state, a)).toMatchObject({ alive: false, echo: true });
    expect(player(state, a).downedAt).toBeGreaterThan(0);
    expect(state.phase).toBe('playing');
    const fallen = player(state, a).position;

    // Echoes drift (bounded by walls) but cannot use equipment or interact.
    for (let i = 0; i < 60 && player(state, a).position.x >= fallen.x - 0.5; i++) {
      a.send({ type: 'input', forward: 1, strafe: 0, sprint: false, crouch: false, jump: false, yaw: Math.PI / 2 });
      state = await host.next('echo input', s => player(s, a).lastInputAt > player(state, a).lastInputAt);
    }
    expect(player(state, a).position.x).toBeLessThan(fallen.x - 0.5);
    a.send({ type: 'ability', ability: 'flare' });
    use(a);
    state = await host.settled(a);
    expect(player(state, a)).toMatchObject({ flares: MAX_FLARES, lantern: false, alive: false, echo: true });
    expect(player(state, a).carrying).toBeUndefined();
    expect(player(state, host).markedUntil).toBe(0);

    // Ping: humans learn the entity's rounded position; the entity hears nothing.
    const beforePing = host.latest!.serverTime;
    a.send({ type: 'ability', ability: 'ping' });
    const ping = await b.event('ping', e => e.kind === 'ping' && !!e.position);
    const ent = player(state, host).position;
    // Whole metres, rounded from the exact position; the snapshot only has it to 0.01 m, so x.495 is ambiguous here.
    expect(ping.position).toEqual({ x: expect.any(Number), y: 0, z: expect.any(Number) });
    for (const axis of ['x', 'z'] as const) {
      expect(Number.isInteger(ping.position![axis])).toBe(true);
      expect(Math.abs(ping.position![axis] - ent[axis])).toBeLessThanOrEqual(0.505 + 1e-9);
    }
    await a.event('own ping', e => e.kind === 'ping');
    const cooled = await host.next('ping cooldown', s => (player(s, a).cooldowns?.ping ?? 0) > 0);
    expect(player(cooled, a).cooldowns!.ping!).toBeGreaterThanOrEqual(beforePing + PING_COOLDOWN_MS);
    expect(host.events.some(e => e.kind === 'ping')).toBe(false);

    // Revive at the Echo's current position.
    const echoAt = player(state, a).position;
    await walk(b, state, echoAt.x + 0.8, echoAt.z, 0.4);
    use(b);
    const reviving = await host.next('revive channel', s => player(s, b).channel?.kind === 'revive');
    expect(player(reviving, b).channel?.targetId).toBe(player(reviving, a).id);
    const revived = await host.next('revived', s => player(s, a).alive);
    expectFullChannel(player(reviving, b).channel, REVIVE_CHANNEL_MS, revived);
    expect(player(revived, a)).toMatchObject({ alive: true, echo: false, health: Math.round(25 * REVIVE_HEALTH_FRACTION), position: { x: echoAt.x, z: echoAt.z } });
    expect((await host.event('revive event', e => e.kind === 'revive')).playerId).toBe(player(revived, a).id);
  }, HANG_GUARD_MS);

  it('focuses the beam (4x drain), trickle-charges in ward light, and blackout forces the light off', async () => {
    const { host, humans: [human], initial } = await start('sandbox', 1);
    expect(player(initial, human).flashlightOn).toBe(true);
    expect(player(initial, human).battery).toBeGreaterThan(0.99);
    // The human starts inside Reception's lit region (12.6 m).
    human.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0, focus: true });
    const focused = await host.next('focus drain', s => player(s, human).focusing === true && player(s, human).battery! < 0.985);
    human.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0, focus: false });
    await host.next('unfocused', s => player(s, human).focusing === false);
    const lowest = player(host.latest!, human).battery!;
    // The wire rounds to 0.01, so the trickle needs up to this much server time to show.
    const visibleStep = 0.01 / LIT_REGION_BATTERY_GAIN_PER_SECOND * 1000;
    await host.next('lit-region trickle', s => player(s, human).flashlightOn === true && player(s, human).battery! > lowest, ticksFor(visibleStep * 1.5));
    expect(player(focused, human).flashlightOn).toBe(true);
    human.send({ type: 'ability', ability: 'flashlight' });
    const off = await host.next('flashlight off', s => player(s, human).flashlightOn === false);
    await host.at(player(off, human).cooldowns!.flashlight!);
    human.send({ type: 'ability', ability: 'flashlight' });
    const on = await host.next('flashlight on', s => player(s, human).flashlightOn === true);

    const target = player(on, human).position;
    const near = await route(host, on, [[16, 14], [-12, 13.5], [target.x + 5, target.z - 2]]);
    const beforeDark = host.latest!.serverTime;
    host.send({ type: 'ability', ability: 'blackout' });
    const dark = await host.next('blackout', s => (s.blackouts?.length ?? 0) === 1);
    expect(dark.blackouts![0]).toMatchObject({ radius: BLACKOUT_RADIUS });
    expect(dark.blackouts![0].until).toBeGreaterThanOrEqual(beforeDark + BLACKOUT_MS);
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
  }, HANG_GUARD_MS);

  it('sends private, position-free motion bearings for the moving entity and decoys', async () => {
    const { host, humans: [human], initial } = await start('sandbox', 1);
    let state = await route(host, initial, [[16, 14], [-8, 13.5]]);
    // Still entity within 12 m: nothing to report.
    idle(host);
    await host.settled(host);
    await host.after(MOTION_RECENT_MS + 100);
    human.send({ type: 'ability', ability: 'motion' });
    const quiet = await human.event('no motion', e => e.kind === 'motion');
    expect(quiet).toMatchObject({ text: 'No motion' });
    expect(quiet.bearing).toBeUndefined();
    expect(quiet.position).toBeUndefined();
    human.events.length = 0;

    // Moving entity: bearing matches the server rule.
    await human.at(player(await human.after(0), human).cooldowns!.motion!);
    state = await walk(host, state, -9.5, 13.5);
    human.send({ type: 'ability', ability: 'motion' });
    // Motion only counts for MOTION_RECENT_MS, so keep pacing until the detector has answered.
    for (let i = 0; i < 40 && !human.events.some(e => e.kind === 'motion'); i++) state = await walk(host, state, i % 2 ? -9.5 : -9, 13.5, 0.2);
    const ping = await human.event('motion bearing', e => e.kind === 'motion');
    const me = player(state, human), it = player(state, host);
    expect(ping.bearing).toBe(motionBearing(me.position, me.rotation, it.position));
    expect(ping.text).toBe(`Motion ${ping.bearing}`);
    expect(ping.position).toBeUndefined();
    expect(JSON.stringify(ping)).not.toContain(String(it.position.x));
    human.events.length = 0;

    // Decoy: placed ahead of the still entity, it registers as motion.
    host.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: Math.PI / 2 });
    const beforeDecoy = host.latest!.serverTime;
    host.send({ type: 'ability', ability: 'decoy' });
    const decoyed = await host.next('decoy noise', s => s.noises.some(n => n.kind === 'decoy'));
    const decoy = decoyed.noises.find(n => n.kind === 'decoy')!;
    const e = player(decoyed, host).position;
    expect(Math.hypot(decoy.position.x - e.x, decoy.position.z - e.z)).toBeLessThanOrEqual(DECOY_RANGE + 0.01);
    expect(decoy.position.x).toBeLessThan(e.x); // yaw PI/2 faces -X
    expect(decoy.expiresAt).toBeGreaterThanOrEqual(beforeDecoy + DECOY_MS);
    expect(player(decoyed, host).cooldowns?.decoy).toBeGreaterThan(decoyed.serverTime);
    const rearmed = await human.at(player(decoyed, human).cooldowns!.motion!);
    const mine = player(rearmed, human);
    human.send({ type: 'ability', ability: 'motion' });
    const decoyPing = await human.event('decoy motion', ev => ev.kind === 'motion');
    // The entity is still, so the decoy is the only signal.
    expect(decoyPing.bearing).toBe(motionBearing(mine.position, mine.rotation, decoy.position));
    // Only the detector's owner ever hears about motion.
    expect(host.events.some(ev => ev.kind === 'motion')).toBe(false);
  }, HANG_GUARD_MS);

  it('adds ambush damage after crouching still for AMBUSH_STILL_MS', async () => {
    const { host, humans: [human], initial } = await start('sandbox', 1, { health: 100 });
    const t = player(initial, human).position;
    const there = await route(host, initial, [[16, 14], [-12, 13.5], [t.x + 1.5, t.z - 0.5]]);
    const yaw = facing(player(there, host).position, t);
    idle(host, true, yaw);
    await host.settled(host);
    await host.after(AMBUSH_STILL_MS + 100);
    idle(host, false, yaw);
    host.send({ type: 'ability', ability: 'attack' });
    const hit = await host.next('ambush hit', s => player(s, human).health < 100);
    expect(player(hit, human).health).toBe(100 - Math.round(BASE_ATTACK_DAMAGE * AMBUSH_MULTIPLIER));
    const event = await host.event('hit event', e => e.kind === 'hit');
    expect(event.playerId).toBe(player(hit, human).id);
    // Enough for everyone near to show the blow: who struck, and how hard.
    expect(event).toMatchObject({ by: player(hit, host).id, damage: Math.round(BASE_ATTACK_DAMAGE * AMBUSH_MULTIPLIER) });
    // A plain follow-up hit after the cooldown deals base damage.
    await host.at(player(hit, host).cooldowns!.attack!);
    host.send({ type: 'ability', ability: 'attack' });
    const second = await host.next('plain hit', s => player(s, human).health < player(hit, human).health);
    expect(player(second, human).health).toBe(player(hit, human).health - BASE_ATTACK_DAMAGE);
  }, HANG_GUARD_MS);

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
    await host.settled(host);
    const after = await host.settled(human);
    await human.settled(human); // The error replies travel on the human's own socket.
    expect(after.phase).toBe('playing');
    expect(after.settings).toMatchObject({ humanHealth: 25, roundLength: 900000 });
    expect(after.blackouts).toEqual([]);
    expect(after.noises.filter(n => n.kind === 'decoy')).toEqual([]);
    expect(player(after, human)).toMatchObject({ health: before.health, alive: true, flares: MAX_FLARES });
    expect(player(after, host).channel).toBeUndefined();
    expect(Number.isFinite(player(after, human).position.x)).toBe(true);
    expect(human.errors.filter(text => text === 'Invalid message')).toHaveLength(2);
    expect(host.events.some(e => e.kind === 'motion')).toBe(false);
  }, HANG_GUARD_MS);
});
