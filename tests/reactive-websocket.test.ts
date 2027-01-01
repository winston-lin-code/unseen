import { once } from 'node:events';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type WebSocket from 'ws';
import type { RoomSnapshot } from '../shared/protocol.js';
import { REACTIVE, REACTIVE_NOISE, findEntry, reactiveInReach, reactiveObjects } from '../shared/reactive.js';
import { HANG_GUARD_MS, Peer, player, route, startRound, startServer, type LiveServer } from './support/live-server.js';

let server: LiveServer | undefined;
const sockets: WebSocket[] = [];
beforeAll(async () => { server = await startServer('Reactive server'); }, HANG_GUARD_MS);
afterEach(() => { for (const socket of sockets.splice(0)) socket.terminate(); });
afterAll(() => server?.stop());

const mapId = 'hollow-lane' as const;
const thing = (id: string) => reactiveObjects(mapId).find(o => o.id === id)!;
const entry = (s: RoomSnapshot, id: string) => findEntry(s.reactive, id);
const use = (peer: Peer) => peer.send({ type: 'interact', action: 'use' });
/** Turn on the spot to face a point. */
async function face(peer: Peer, x: number, z: number, pitch = 0) {
  const p = player(peer.latest!, peer).position;
  peer.send({ type: 'input', forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: Math.atan2(p.x - x, p.z - z), pitch });
  return peer.settled(peer);
}
async function join(roomCode: string, name: string) {
  const peer = new Peer(server!.url, name);
  sockets.push(peer.socket);
  await once(peer.socket, 'open');
  const first = peer.next('first snapshot', s => s.players.some(p => p.name === name));
  peer.send({ type: 'join', name, roomCode });
  return { peer, first: await first };
}

describe('the street answers back, over real WebSockets', () => {
  it('shows every player, a late one too, the same alarm; the Unseen wakes windows, bells and blackouts; a restart clears it all', async () => {
    const { host, humans: [h0, h1], initial } = await startRound(server!.url, sockets, 'hunt', 2, { mapId, health: 100 });
    expect(initial.reactive).toBeUndefined();

    // E beside the sedan, with nothing better for a hand to do.
    await route(h0, await h0.settled(h0), [[-9.1, 2.4]]); // walk() may stop half a metre short
    await face(h0, -12, 2.4);
    const seen = Promise.all([host, h0, h1].map(p => p.next('the alarm', s => !!entry(s, 'car-sedan'))));
    use(h0);
    const [a, b, c] = await seen, alarm = entry(a, 'car-sedan')!;
    expect(alarm).toMatchObject({ state: 'on' });
    expect(alarm.endsAt - alarm.startedAt).toBe(REACTIVE.carAlarm.runMs);
    expect(entry(b, 'car-sedan')).toEqual(alarm); expect(entry(c, 'car-sedan')).toEqual(alarm);
    const heard = c.noises.find(n => n.id.startsWith(REACTIVE_NOISE))!;
    expect(heard.kind).toBe('disturb');
    expect(heard.sourceId).toBeUndefined(); // nobody is told who did it
    use(h0);
    expect((await host.settled(h0)).reactive).toEqual([alarm]);

    const { first } = await join(initial.roomCode, 'Late');
    expect(entry(first, 'car-sedan')).toEqual(alarm);

    // Disturb wakes what the Unseen looks at.
    await route(host, host.latest!, [[19, -6.4]]);
    const pane = thing('window-no9').position;
    await face(host, pane.x, pane.z);
    host.send({ type: 'ability', ability: 'disturb' });
    const lit = await h1.next('a light in the window', s => !!entry(s, 'window-no9'));
    expect(entry(lit, 'window-no9')!.state).toBe('on');
    expect(lit.noises.some(n => n.id.startsWith(`${REACTIVE_NOISE}window`))).toBe(false); // silent

    // Blackout: everything electric near it stops.
    host.send({ type: 'ability', ability: 'blackout' });
    const dark = await h1.next('no power', s => entry(s, 'window-no9')?.state === 'out');
    expect(entry(dark, 'streetlight')!.state).toBe('out');
    expect(entry(dark, 'car-sedan')!.state).toBe('on'); // far away
    expect(entry(dark, 'streetlight')!.endsAt).toBe(dark.blackouts![0].until);

    // Steps that end at a front door ring the bell, once the power is back.
    await route(host, host.latest!, [[14.6, -7.6]]);
    const bell = thing('bell-no9').position;
    await face(host, bell.x, bell.z);
    await host.next('power', s => !entry(s, 'bell-no9'), 400);
    host.send({ type: 'ability', ability: 'decoy' });
    const rung = await h1.next('the doorbell', s => entry(s, 'bell-no9')?.state === 'on');
    expect(rung.noises.some(n => n.kind === 'footsteps')).toBe(true);
    expect(rung.noises.some(n => n.kind === 'decoy')).toBe(false);

    host.send({ type: 'restartRound' });
    expect((await h1.next('restart', s => s.phase === 'lobby')).reactive).toBeUndefined();
    host.send({ type: 'startRound' });
    expect((await h1.next('a fresh round', s => s.phase === 'playing')).reactive).toBeUndefined();
  }, HANG_GUARD_MS);

  it('E picks up a prop in reach before it touches anything else', async () => {
    const { humans: [h0] } = await startRound(server!.url, sockets, 'hunt', 1, { mapId, health: 100 });
    await route(h0, await h0.settled(h0), [[4, 4.7], [8.8, 4.7], [8.8, 3]]);
    await face(h0, 6.4, 2.6); // the bus is right ahead, a case lies beside them
    expect(reactiveInReach(reactiveObjects(mapId), undefined, player(h0.latest!, h0))?.id).toBe('bus-horn');
    use(h0);
    const state = await h0.next('the prop in hand', s => !!player(s, h0).carrying);
    expect(state.reactive).toBeUndefined();
    // Thrown at a car from a little way off, it sets off the alarm.
    await route(h0, h0.latest!, [[8.8, 4.7], [4, 4.7], [-6.8, 2.4]]);
    await face(h0, -12, 2.4);
    h0.send({ type: 'interact', action: 'throw' });
    expect(entry(await h0.next('the alarm', s => !!entry(s, 'car-sedan')), 'car-sedan')!.state).toBe('on');
  }, HANG_GUARD_MS);

  it('a stolen voice thrown beside a television comes out of it, and goes quiet when consent is withdrawn', async () => {
    const { host, humans: [h0] } = await startRound(server!.url, sockets, 'hunt', 1, { mapId, health: 100 });
    await route(host, host.latest!, [[19, -7.8], [13.2, -7.8], [13.2, -12.6]]);
    const tv = thing('tv-no9').position, me = player(host.latest!, host).position;
    const speak = (x: number, z: number) => host.send({ type: 'voice-mimic', slot: 0, sourceId: player(host.latest!, h0).id, position: { x, y: 0, z }, durationMs: 4000 });
    // Without consent nothing happens, television or not.
    speak(tv.x + 1.5, tv.z + 1);
    expect((await h0.settled(host)).reactive).toBeUndefined();
    h0.send({ type: 'voice-consent', allow: true });
    await host.settled(h0);
    speak(tv.x + 1.5, tv.z + 1);
    const live = await h0.next('the television', s => entry(s, 'tv-no9')?.state === 'voice'), mimic = live.voice!.mimics[0];
    expect(mimic.position).toMatchObject({ x: tv.x, z: tv.z });
    expect(entry(live, 'tv-no9')!.endsAt).toBe(mimic.until);
    h0.send({ type: 'voice-consent', allow: false });
    const quiet = await h0.next('silence', s => !s.voice!.mimics.length);
    const after = await h0.next('a dark screen', s => entry(s, 'tv-no9')!.endsAt <= s.serverTime);
    expect(after.serverTime - quiet.serverTime).toBeLessThan(300);
    expect(Math.hypot(me.x - tv.x, me.z - tv.z)).toBeLessThan(20);
  }, HANG_GUARD_MS);

  it('in Purge a bullet sets off a car, a blast breaks a window for the round, and neither changes any health by itself', async () => {
    const { host, humans: [h0, h1], initial } = await startRound(server!.url, sockets, 'purge', 2, { mapId, health: 100 });
    const at = player(await h0.settled(h0), h0).position, car = thing('car-sedan').position;
    h0.send({ type: 'fire', yaw: Math.atan2(at.x - car.x, at.z - car.z), pitch: -0.1, viewTime: h0.latest!.serverTime, weapon: 'rifle' });
    expect(entry(await h1.next('the alarm', s => !!entry(s, 'car-sedan')), 'car-sedan')!.state).toBe('on');

    await route(host, host.latest!, [[18, -5.6]]);
    const pane = thing('window-no9').position;
    await face(host, pane.x, pane.z, -0.2);
    host.send({ type: 'ability', ability: 'bomb' });
    const broken = await h1.next('broken glass', s => entry(s, 'window-no9')?.state === 'broken');
    expect(player(broken, h0).health).toBe(100);
    expect(player(broken, h1).health).toBe(100);
    const { first } = await join(initial.roomCode, 'Late');
    expect(entry(first, 'window-no9')).toEqual({ ...entry(broken, 'window-no9')!, endsAt: 0 });
  }, HANG_GUARD_MS);
});
