import { describe, expect, it } from 'vitest';
import { createVoiceRelay, type VoiceRoomLike } from '../server/voice';
import {
  DEFAULT_ICE_SERVERS, VOICE_RATE_BURST, VOICE_SIGNAL_MAX_BYTES, parseIceServers,
  type ServerVoiceMessage, type VoicePlayerLike,
} from '../shared/voiceProtocol';
import type { NoiseState } from '../shared/protocol';

function player(id: string, role: 'human' | 'entity', x = 0, z = 0, extra: Partial<VoicePlayerLike> = {}): VoicePlayerLike {
  return { id, name: id.toUpperCase(), role, alive: true, position: { x, y: 0, z }, ...extra };
}

function harness(roomsSpec: Record<string, VoicePlayerLike[]>, opts: { hostId?: string; phase?: 'lobby' | 'playing' } = {}) {
  let now = 1_000_000;
  const sent: { to: string; msg: ServerVoiceMessage }[] = [];
  const noises: NoiseState[] = [];
  const rooms = Object.entries(roomsSpec).map(([code, ps]): VoiceRoomLike => ({
    code, hostId: opts.hostId ?? ps[0]?.id ?? '', phase: opts.phase ?? 'playing', mapId: 'research-facility',
    players: new Map(ps.map(p => [p.id, p])), blackouts: [],
  }));
  const relay = createVoiceRelay({
    send: (to, msg) => sent.push({ to, msg }),
    getRoomState: id => rooms.find(r => r.players.has(id)),
    pushNoise: (_room, n) => noises.push(n),
    iceServers: DEFAULT_ICE_SERVERS,
    now: () => now,
  });
  return {
    relay, sent, noises, rooms,
    advance(ms: number) { now += ms; },
    get now() { return now; },
    errors: (to: string) => sent.filter(s => s.to === to && s.msg.type === 'voice-error').map(s => (s.msg as Extract<ServerVoiceMessage, { type: 'voice-error' }>).code),
    clear() { sent.length = 0; },
  };
}

const offer = { kind: 'description', description: { type: 'offer', sdp: 'v=0' } } as const;

describe('voice signaling relay', () => {
  it('relays offer/answer/ICE only between members of the same room', () => {
    const h = harness({ AAAAAA: [player('a', 'human'), player('b', 'human')], BBBBBB: [player('c', 'human')] });
    expect(h.relay.handle('a', { type: 'voice-signal', target: 'b', signal: offer })).toBe(true);
    expect(h.sent).toEqual([{ to: 'b', msg: { type: 'voice-signal', from: 'a', signal: offer } }]);
    h.clear();
    h.relay.handle('a', { type: 'voice-signal', target: 'c', signal: offer });
    expect(h.sent.some(s => s.to === 'c')).toBe(false);
    expect(h.errors('a')).toEqual(['not-in-room']);
    h.clear();
    h.relay.handle('a', { type: 'voice-signal', target: 'a', signal: offer });
    h.relay.handle('a', { type: 'voice-signal', target: 'ghost', signal: offer });
    expect(h.errors('a')).toEqual(['invalid', 'not-in-room']);
    h.clear();
    h.relay.handle('zed', { type: 'voice-signal', target: 'a', signal: offer });
    expect(h.sent).toEqual([{ to: 'zed', msg: expect.objectContaining({ type: 'voice-error', code: 'not-in-room' }) }]);
  });

  it('relays ICE candidates including end-of-candidates', () => {
    const h = harness({ R: [player('a', 'human'), player('b', 'human')] });
    h.relay.handle('a', { type: 'voice-signal', target: 'b', signal: { kind: 'candidate', candidate: { candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host', sdpMid: '0', sdpMLineIndex: 0 } } });
    h.relay.handle('a', { type: 'voice-signal', target: 'b', signal: { kind: 'candidate', candidate: null } });
    expect(h.sent.filter(s => s.to === 'b')).toHaveLength(2);
  });

  it('rejects malformed and oversized payloads', () => {
    const h = harness({ R: [player('a', 'human'), player('b', 'human')] });
    h.relay.handle('a', { type: 'voice-signal', target: 'b', signal: { kind: 'description', description: { type: 'evil', sdp: 'x' } } });
    h.relay.handle('a', { type: 'voice-signal', target: 'b', signal: { kind: 'description', description: { type: 'offer', sdp: 'x'.repeat(VOICE_SIGNAL_MAX_BYTES + 1) } } });
    h.relay.handle('a', { type: 'voice-signal', target: 'b', signal: 'nope' });
    expect(h.errors('a')).toEqual(['invalid', 'too-large', 'invalid']);
    expect(h.sent.some(s => s.to === 'b')).toBe(false);
  });

  it('rate-limits per connection with a token bucket and reports at most once a second', () => {
    const h = harness({ R: [player('a', 'human'), player('b', 'human')] });
    for (let i = 0; i < VOICE_RATE_BURST + 20; i++) h.relay.handle('a', { type: 'voice-signal', target: 'b', signal: offer });
    expect(h.sent.filter(s => s.to === 'b')).toHaveLength(VOICE_RATE_BURST);
    expect(h.errors('a')).toEqual(['rate-limited']);
    h.advance(1000);
    h.clear();
    for (let i = 0; i < 40; i++) h.relay.handle('a', { type: 'voice-signal', target: 'b', signal: offer });
    expect(h.sent.filter(s => s.to === 'b').length).toBe(25);
    // Another connection is unaffected.
    h.relay.handle('b', { type: 'voice-signal', target: 'a', signal: offer });
    expect(h.sent.some(s => s.to === 'a' && s.msg.type === 'voice-signal')).toBe(true);
  });

  it('ignores non-voice messages and rejects unknown voice-* types', () => {
    const h = harness({ R: [player('a', 'human')] });
    expect(h.relay.handle('a', { type: 'chat', text: 'hi' })).toBe(false);
    expect(h.relay.handle('a', null)).toBe(false);
    expect(h.relay.handle('a', { type: 'voice-bogus' })).toBe(true);
    expect(h.errors('a')).toEqual(['invalid']);
  });

  it('sends voice-config on join and records consent in the roster', () => {
    const h = harness({ R: [player('a', 'human'), player('b', 'human')] });
    h.relay.onJoin('a');
    expect(h.sent[0]).toEqual({ to: 'a', msg: { type: 'voice-config', iceServers: DEFAULT_ICE_SERVERS } });
    let fields = h.relay.snapshotFields(h.rooms[0]).voice;
    expect(fields.roster).toEqual([{ id: 'a', consent: false }, { id: 'b', consent: false }]);
    h.relay.handle('a', { type: 'voice-consent', allow: true });
    fields = h.relay.snapshotFields(h.rooms[0]).voice;
    expect(fields.roster.find(r => r.id === 'a')?.consent).toBe(true);
    h.relay.onLeave('a');
    expect(h.relay.debugPlayer('a')).toBeUndefined();
  });
});

describe('ICE server configuration', () => {
  it('defaults to STUN only and accepts TURN from VOICE_ICE_SERVERS JSON', () => {
    expect(parseIceServers(undefined)).toEqual([{ urls: 'stun:stun.l.google.com:19302' }]);
    expect(parseIceServers('not json')).toEqual(DEFAULT_ICE_SERVERS);
    expect(parseIceServers('[{"urls":"http://evil"}]')).toEqual(DEFAULT_ICE_SERVERS);
    const turn = '[{"urls":["turn:turn.example.org:3478"],"username":"u","credential":"c","extra":1}]';
    expect(parseIceServers(turn)).toEqual([{ urls: ['turn:turn.example.org:3478'], username: 'u', credential: 'c' }]);
  });
});
