import { describe, expect, it } from 'vitest';
import { createVoiceRelay, type VoiceRoomLike } from '../server/voice';
import {
  DEFAULT_ICE_SERVERS, MIMIC_CLIP_MS, MIMIC_COOLDOWN_MS, MIMIC_NOISE_MS, RADIO_BATTERY_MS, RADIO_MIN_START_MS,
  type ServerVoiceMessage, type VoicePlayerLike,
} from '../shared/voiceProtocol';
import type { NoiseState } from '../shared/protocol';

function player(id: string, role: 'human' | 'entity', x = 0, z = 0, extra: Partial<VoicePlayerLike> = {}): VoicePlayerLike {
  return { id, name: id.toUpperCase(), role, alive: true, position: { x, y: 0, z }, ...extra };
}

function harness(ps: VoicePlayerLike[], opts: { hostId?: string; phase?: 'lobby' | 'playing'; prey?: string } = {}) {
  const nerves: { id: string; level: number }[] = [];
  let now = 1_000_000;
  const sent: { to: string; msg: ServerVoiceMessage }[] = [];
  const noises: NoiseState[] = [];
  const room: VoiceRoomLike = {
    code: 'ROOM01', hostId: opts.hostId ?? ps[0].id, phase: opts.phase ?? 'playing', mapId: 'research-facility',
    players: new Map(ps.map(p => [p.id, p])), blackouts: [],
  };
  const relay = createVoiceRelay({
    send: (to, msg) => sent.push({ to, msg }), getRoomState: id => (room.players.has(id) ? room : undefined),
    pushNoise: (_r, n) => noises.push(n), iceServers: DEFAULT_ICE_SERVERS, now: () => now,
    preyPosition: (_r, id) => (id === opts.prey ? { x: 21, y: 0, z: 2 } : undefined), onNerve: (id, level) => nerves.push({ id, level }),
  });
  const h = {
    relay, sent, noises, room, nerves,
    get now() { return now; },
    advance(ms: number, step = 50) { for (let t = 0; t < ms; t += step) { now += Math.min(step, ms - t); relay.tick(room, now); } },
    errors: (to: string) => sent.filter(s => s.to === to && s.msg.type === 'voice-error').map(s => (s.msg as Extract<ServerVoiceMessage, { type: 'voice-error' }>).code),
    starts: (to: string) => sent.filter(s => s.to === to && s.msg.type === 'voice-mimic-start'),
    fields: () => relay.snapshotFields(room).voice,
  };
  relay.tick(room, now);
  return h;
}

const mimicMsg = (sourceId = 'h1', x = 5, z = 0, slot = 0) => ({ type: 'voice-mimic', slot, sourceId, position: { x, y: 0, z }, durationMs: MIMIC_CLIP_MS });

describe('mimic validation', () => {
  const setup = (opts: Parameters<typeof harness>[1] = {}) => {
    const h = harness([player('e', 'entity'), player('h1', 'human', 3, 0), player('h2', 'human', 4, 0)], { hostId: 'h1', ...opts });
    h.relay.handle('h1', { type: 'voice-consent', allow: true });
    return h;
  };

  it('grants a valid mimic: broadcasts state, acks the entity and pushes a decoy ripple', () => {
    const h = setup();
    h.relay.handle('e', mimicMsg());
    expect(h.errors('e')).toEqual([]);
    const start = h.starts('e')[0].msg as Extract<ServerVoiceMessage, { type: 'voice-mimic-start' }>;
    expect(start).toMatchObject({ slot: 0, sourceId: 'h1', startedAt: h.now, until: h.now + MIMIC_CLIP_MS, cooldownUntil: h.now + MIMIC_COOLDOWN_MS });
    expect(h.fields().mimics).toEqual([{ id: 'e', position: { x: 5, y: 0, z: 0 }, startedAt: h.now, until: h.now + MIMIC_CLIP_MS }]);
    expect(h.fields().mimics[0]).not.toHaveProperty('sourceId');
    expect(h.noises).toHaveLength(1);
    expect(h.noises[0]).toMatchObject({ kind: 'decoy', position: { x: 5, y: 0, z: 0 }, expiresAt: h.now + MIMIC_NOISE_MS });
    h.advance(MIMIC_CLIP_MS + 50);
    expect(h.fields().mimics).toEqual([]);
  });

  it('speaks to one terrified human alone: behind them, beyond the usual reach, with no ripple', () => {
    const h = setup({ prey: 'h2' });
    h.relay.handle('e', { ...mimicMsg(), targetId: 'h2' });
    expect(h.errors('e')).toEqual([]);
    expect(h.starts('e')[0].msg).toMatchObject({ onlyFor: 'h2' });
    expect(h.fields().mimics).toEqual([expect.objectContaining({ id: 'e', position: { x: 21, y: 0, z: 2 }, onlyFor: 'h2' })]);
    expect(h.noises).toEqual([]);
  });

  it('refuses a private voice for anyone the server does not call terrified', () => {
    const h = setup({ prey: 'h2' });
    for (const targetId of ['h1', 'e', 'nobody', 7]) h.relay.handle('e', { ...mimicMsg(), targetId });
    expect(h.starts('e')).toEqual([]);
    expect(h.fields().mimics).toEqual([]);
  });

  it('accepts voice strain only from living humans in a round, clamped', () => {
    const h = setup();
    h.relay.handle('h1', { type: 'voice-nerve', level: 9 });
    h.relay.handle('e', { type: 'voice-nerve', level: 1 });
    h.relay.handle('h2', { type: 'voice-nerve', level: NaN });
    h.relay.handle('h2', { type: 'voice-nerve', level: '1' });
    expect(h.nerves).toEqual([{ id: 'h1', level: 1 }]);
    expect(h.errors('h2')).toEqual(['invalid', 'invalid']);
  });

  it('clamps the replay duration to the clip length', () => {
    const h = setup();
    h.relay.handle('e', { ...mimicMsg(), durationMs: 60_000 });
    expect((h.starts('e')[0].msg as { until: number }).until - h.now).toBe(MIMIC_CLIP_MS);
  });

  it('rejects non-entities, downed or unveiled entities, and the lobby', () => {
    let h = setup();
    h.relay.handle('h2', mimicMsg());
    expect(h.errors('h2')).toEqual(['not-allowed']);
    h = setup();
    h.room.players.get('e')!.alive = false;
    h.relay.handle('e', mimicMsg());
    expect(h.errors('e')).toEqual(['not-allowed']);
    h = setup();
    h.room.players.get('e')!.unveiledUntil = h.now + 5000;
    h.relay.handle('e', mimicMsg());
    expect(h.errors('e')).toEqual(['not-allowed']);
    h = setup({ phase: 'lobby' });
    h.relay.handle('e', mimicMsg());
    expect(h.errors('e')).toEqual(['not-allowed']);
    expect(h.noises).toHaveLength(0);
  });

  it('requires the source human to consent and to be present', () => {
    const h = setup();
    h.relay.handle('e', mimicMsg('h2'));
    h.relay.handle('e', mimicMsg('ghost'));
    h.relay.handle('e', mimicMsg('e'));
    expect(h.errors('e')).toEqual(['mimic-consent', 'mimic-consent', 'mimic-consent']);
    h.relay.handle('h1', { type: 'voice-consent', allow: false });
    h.relay.handle('e', mimicMsg('h1'));
    expect(h.errors('e')).toContain('mimic-consent');
  });

  it('revoking consent cuts a live replay', () => {
    const h = setup();
    h.relay.handle('e', mimicMsg());
    h.relay.handle('h1', { type: 'voice-consent', allow: false });
    h.advance(50);
    expect(h.fields().mimics).toEqual([]);
  });

  it('enforces an 8 s cooldown per stolen voice and one replay at a time', () => {
    const h = setup();
    h.relay.handle('h2', { type: 'voice-consent', allow: true });
    h.relay.handle('e', mimicMsg('h1'));
    h.relay.handle('e', mimicMsg('h2', 5, 0, 1));
    expect(h.errors('e')).toEqual(['mimic-busy']);
    h.advance(MIMIC_CLIP_MS + 100);
    h.relay.handle('e', mimicMsg('h2', 5, 0, 1));
    expect(h.starts('e')).toHaveLength(2);
    h.advance(MIMIC_CLIP_MS + 100);
    h.relay.handle('e', mimicMsg('h1'));
    expect(h.errors('e')).toEqual(['mimic-busy', 'mimic-cooldown']);
    h.advance(MIMIC_COOLDOWN_MS);
    h.relay.handle('e', mimicMsg('h1'));
    expect(h.starts('e')).toHaveLength(3);
  });

  it('requires the origin within 14 m of the entity and inside the map bounds', () => {
    const h = setup();
    h.relay.handle('e', mimicMsg('h1', 14.5, 0));
    expect(h.errors('e')).toEqual(['mimic-range']);
    h.room.players.get('e')!.position = { x: 25, y: 0, z: 0 };
    h.relay.handle('e', mimicMsg('h1', 31, 0)); // within 14 m but outside facility bounds (maxX 30)
    expect(h.errors('e')).toEqual(['mimic-range', 'mimic-range']);
    h.relay.handle('e', { ...mimicMsg(), position: { x: Number.NaN, y: 0, z: 0 } });
    h.relay.handle('e', { ...mimicMsg(), slot: 3 });
    expect(h.errors('e').slice(2)).toEqual(['invalid', 'invalid']);
  });

  it('honours the host "Mimic enabled" flag (host only) and cancels live replays', () => {
    const h = setup();
    h.relay.handle('e', { type: 'voice-mimic-enabled', enabled: false });
    expect(h.errors('e')).toEqual(['not-allowed']);
    expect(h.fields().mimicEnabled).toBe(true);
    h.relay.handle('e', mimicMsg());
    expect(h.fields().mimics).toHaveLength(1);
    h.relay.handle('h1', { type: 'voice-mimic-enabled', enabled: false });
    expect(h.fields().mimicEnabled).toBe(false);
    expect(h.fields().mimics).toHaveLength(0);
    h.advance(MIMIC_COOLDOWN_MS + 100);
    h.relay.handle('e', mimicMsg());
    expect(h.errors('e')).toEqual(['not-allowed', 'mimic-disabled']);
  });

  it('ends a mimic when the entity becomes unveiled or the source leaves', () => {
    let h = setup();
    h.relay.handle('e', mimicMsg());
    h.room.players.get('e')!.unveiledUntil = h.now + 10_000;
    h.advance(50);
    expect(h.fields().mimics).toHaveLength(0);
    h = setup();
    h.relay.handle('e', mimicMsg());
    h.room.players.delete('h1');
    h.relay.onLeave('h1');
    h.advance(50);
    expect(h.fields().mimics).toHaveLength(0);
  });
});

describe('radio battery (server-authoritative)', () => {
  it('drains 30 s of talk, then forces the transmitter off', () => {
    const h = harness([player('a', 'human'), player('b', 'human', 40, 0)]);
    h.relay.handle('a', { type: 'voice-radio', active: true });
    expect(h.fields().radio.find(r => r.id === 'a')).toMatchObject({ transmitting: true, battery: 1, jammed: false });
    h.advance(10_000);
    expect(h.fields().radio.find(r => r.id === 'a')!.battery).toBeCloseTo(2 / 3, 2);
    h.advance(20_050);
    expect(h.fields().radio.find(r => r.id === 'a')).toMatchObject({ transmitting: false, battery: 0 });
    h.relay.handle('a', { type: 'voice-radio', active: true });
    expect(h.errors('a')).toEqual(['radio-empty']);
  });

  it('recharges 1 s of talk per 4 s idle, needing a minimum charge to key up', () => {
    const h = harness([player('a', 'human')]);
    h.relay.handle('a', { type: 'voice-radio', active: true });
    h.advance(RADIO_BATTERY_MS + 100);
    h.advance(RADIO_MIN_START_MS * 4 - 200);
    h.relay.handle('a', { type: 'voice-radio', active: true });
    expect(h.errors('a')).toEqual(['radio-empty']);
    h.advance(400);
    h.relay.handle('a', { type: 'voice-radio', active: true });
    expect(h.fields().radio[0].transmitting).toBe(true);
    h.relay.handle('a', { type: 'voice-radio', active: false });
    const before = h.relay.debugPlayer('a')!.radioBattery;
    h.advance(4000);
    expect(h.relay.debugPlayer('a')!.radioBattery - before).toBeCloseTo(1000, 0);
    h.advance(RADIO_BATTERY_MS * 4);
    expect(h.relay.debugPlayer('a')!.radioBattery).toBe(RADIO_BATTERY_MS);
  });

  it('only living, non-Echo humans can transmit; eligibility is re-checked every tick', () => {
    const h = harness([player('e', 'entity'), player('a', 'human'), player('g', 'human', 0, 0, { alive: false, echo: true })]);
    h.relay.handle('e', { type: 'voice-radio', active: true });
    h.relay.handle('g', { type: 'voice-radio', active: true });
    expect(h.errors('e')).toEqual(['not-allowed']);
    expect(h.errors('g')).toEqual(['not-allowed']);
    expect(h.fields().radio.map(r => r.id)).toEqual(['a', 'g']); // the entity has no radio entry
    h.relay.handle('a', { type: 'voice-radio', active: true });
    h.room.players.get('a')!.alive = false;
    h.advance(50);
    expect(h.fields().radio.find(r => r.id === 'a')!.transmitting).toBe(false);
  });

  it('marks a transmitter inside an active blackout as jammed', () => {
    const h = harness([player('a', 'human', 2, 2), player('b', 'human', 20, 0)]);
    h.room.blackouts = [{ id: 'b1', position: { x: 0, y: 0, z: 0 }, radius: 6, until: h.now + 5000 }];
    h.relay.handle('a', { type: 'voice-radio', active: true });
    h.relay.handle('b', { type: 'voice-radio', active: true });
    expect(h.fields().radio.find(r => r.id === 'a')!.jammed).toBe(true);
    expect(h.fields().radio.find(r => r.id === 'b')!.jammed).toBe(false);
    h.advance(5100);
    expect(h.fields().radio.find(r => r.id === 'a')!.jammed).toBe(false);
  });
});
