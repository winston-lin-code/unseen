/**
 * Server half of proximity voice: WebRTC signaling relay, consent roster, server-authoritative
 * radio battery and mimic validation. No audio passes through the server.
 *
 * Wiring (see the voice agent report): `handle()` from the socket handler for every `voice-*`
 * message, `onJoin()` after `welcome`, `onLeave()` on close, `tick()` from the 50 ms loop,
 * and `...snapshotFields(room)` inside snapshot().
 */
import type { BlackoutState, NoiseState, Vec3 } from '../shared/protocol.js';
import { getMap } from '../shared/maps/registry.js';
import { pointInBounds } from '../shared/maps/mapRules.js';
import {
  MIMIC_CLIP_MS, MIMIC_COOLDOWN_MS, MIMIC_MIN_MS, MIMIC_NOISE_MS, MIMIC_RANGE, MIMIC_SLOTS,
  RADIO_BATTERY_MS, RADIO_MIN_START_MS, RADIO_RECHARGE_RATIO, VOICE_RATE_BURST, VOICE_RATE_PER_SECOND,
  VOICE_SIGNAL_MAX_BYTES, horizontalDistance, insideAnyBlackout, isVec3, isVoiceMessageType, isVoiceSignal,
  parseIceServers, voiceClass,
  type ClientVoiceMessage, type MimicState, type ServerVoiceMessage, type VoiceErrorCode, type VoiceIceServer,
  type VoicePlayerLike, type VoiceSnapshotFields,
} from '../shared/voiceProtocol.js';

/** Structural view of the server Room; the real Room object satisfies it. */
export interface VoiceRoomLike {
  code: string;
  hostId: string;
  phase: 'lobby' | 'playing';
  mapId: string;
  players: Map<string, VoicePlayerLike>;
  blackouts?: readonly BlackoutState[];
}

export interface VoiceRelayDeps<R extends VoiceRoomLike> {
  /** Deliver a voice message to one player (no-op if gone). */
  send(playerId: string, msg: ServerVoiceMessage): void;
  /** Room containing this player, or undefined. Must return the same object `tick`/`snapshotFields` receive. */
  getRoomState(playerId: string): R | undefined;
  /** Optional: ids in the player's room. Defaults to the keys of getRoomState(id).players. */
  getRoomPeers?(playerId: string): Iterable<string> | undefined;
  /** Push a NoiseState into the room (the integrator appends to room.noises). */
  pushNoise(room: R, noise: NoiseState): void;
  /** Where a voice for this terrified human should come from, or undefined if it cannot be aimed at them. */
  preyPosition?(room: R, targetId: string): Vec3 | undefined;
  /** A human's voice strain (0..1), as reported by their own client. */
  onNerve?(playerId: string, level: number): void;
  /** ICE servers sent to clients; default parses process.env.VOICE_ICE_SERVERS. */
  iceServers?: VoiceIceServer[];
  now?: () => number;
}

interface Bucket { tokens: number; at: number; lastErrorAt: number }
interface VoicePlayerState {
  consent: boolean;
  radioBattery: number;
  transmitting: boolean;
  bucket: Bucket;
  /** Mimic cooldown ready-at per stolen source id (only meaningful for the entity). */
  mimicReady: Map<string, number>;
}
interface VoiceRoomState { mimicEnabled: boolean; mimics: Map<string, MimicState & { sourceId: string }>; lastTickAt: number }

export interface VoiceRelay<R extends VoiceRoomLike> {
  /** Returns true when `msg` is a voice-* message (handled or rejected); false means "not mine". */
  handle(senderId: string, msg: unknown): boolean;
  onJoin(id: string): void;
  onLeave(id: string): void;
  tick(room: R, now?: number): void;
  snapshotFields(room: R): { voice: VoiceSnapshotFields };
  /** Server-only inspection for tests / debugging. */
  debugPlayer(id: string): Readonly<VoicePlayerState> | undefined;
}

let mimicNoiseSeq = 0;
/** Faint decoy-style ripple at a mimic origin. */
export function makeMimicNoise(position: { x: number; y: number; z: number }, now: number): NoiseState {
  return { id: `n-${now}-m${++mimicNoiseSeq}`, position: { x: position.x, y: position.y, z: position.z }, kind: 'decoy', expiresAt: now + MIMIC_NOISE_MS };
}

export function createVoiceRelay<R extends VoiceRoomLike>(deps: VoiceRelayDeps<R>): VoiceRelay<R> {
  const clock = deps.now ?? Date.now;
  const iceServers = deps.iceServers ?? parseIceServers(typeof process !== 'undefined' ? process.env.VOICE_ICE_SERVERS : undefined);
  const players = new Map<string, VoicePlayerState>();
  const roomStates = new WeakMap<R, VoiceRoomState>();

  const playerState = (id: string): VoicePlayerState => {
    let s = players.get(id);
    if (!s) {
      s = { consent: false, radioBattery: RADIO_BATTERY_MS, transmitting: false, bucket: { tokens: VOICE_RATE_BURST, at: clock(), lastErrorAt: 0 }, mimicReady: new Map() };
      players.set(id, s);
    }
    return s;
  };
  const roomState = (room: R): VoiceRoomState => {
    let s = roomStates.get(room);
    if (!s) { s = { mimicEnabled: true, mimics: new Map(), lastTickAt: 0 }; roomStates.set(room, s); }
    return s;
  };
  const error = (id: string, code: VoiceErrorCode, text: string) => deps.send(id, { type: 'voice-error', code, text });
  const peersOf = (id: string, room: R): Set<string> => new Set(deps.getRoomPeers?.(id) ?? room.players.keys());

  const takeToken = (id: string, now: number): boolean => {
    const b = playerState(id).bucket;
    b.tokens = Math.min(VOICE_RATE_BURST, b.tokens + Math.max(0, now - b.at) / 1000 * VOICE_RATE_PER_SECOND);
    b.at = now;
    if (b.tokens >= 1) { b.tokens -= 1; return true; }
    if (now - b.lastErrorAt > 1000) { b.lastErrorAt = now; error(id, 'rate-limited', 'Voice messages are being sent too fast'); }
    return false;
  };

  const radioEligible = (p: VoicePlayerLike | undefined) => !!p && voiceClass(p) === 'human' && p.alive;

  function handleMimic(senderId: string, room: R, msg: Extract<ClientVoiceMessage, { type: 'voice-mimic' }>, now: number) {
    const rs = roomState(room);
    const entity = room.players.get(senderId);
    if (!rs.mimicEnabled) return error(senderId, 'mimic-disabled', 'Mimic is disabled in this room');
    if (!entity || entity.role !== 'entity' || !entity.alive || (entity.unveiledUntil ?? 0) > now || room.phase !== 'playing')
      return error(senderId, 'not-allowed', 'Only the veiled Unseen can mimic during a round');
    if (!Number.isInteger(msg.slot) || msg.slot < 0 || msg.slot >= MIMIC_SLOTS || typeof msg.sourceId !== 'string' || !isVec3(msg.position) || typeof msg.durationMs !== 'number' || !Number.isFinite(msg.durationMs))
      return error(senderId, 'invalid', 'Invalid mimic request');
    const source = room.players.get(msg.sourceId);
    if (!source || source.role !== 'human' || !players.get(msg.sourceId)?.consent)
      return error(senderId, 'mimic-consent', 'That voice cannot be mimicked');
    if (rs.mimics.has(senderId)) return error(senderId, 'mimic-busy', 'Already mimicking');
    const ps = playerState(senderId);
    if ((ps.mimicReady.get(msg.sourceId) ?? 0) > now) return error(senderId, 'mimic-cooldown', 'That voice is recovering');
    const map = getMap(room.mapId);
    const prey = typeof msg.targetId === 'string' ? deps.preyPosition?.(room, msg.targetId) : undefined;
    if (msg.targetId !== undefined && !prey) return error(senderId, 'mimic-range', 'They are too calm or too far to hear only you');
    if (!prey && (horizontalDistance(entity.position, msg.position) > MIMIC_RANGE || !pointInBounds(map, msg.position.x, msg.position.z, 0)))
      return error(senderId, 'mimic-range', 'Too far to throw a voice there');
    const duration = Math.min(MIMIC_CLIP_MS, Math.max(MIMIC_MIN_MS, msg.durationMs));
    const position = prey ? { ...prey } : { x: msg.position.x, y: msg.position.y, z: msg.position.z };
    const only = prey ? { onlyFor: msg.targetId } : {};
    const until = now + duration;
    const cooldownUntil = now + MIMIC_COOLDOWN_MS;
    rs.mimics.set(senderId, { id: senderId, sourceId: msg.sourceId, position, startedAt: now, until, ...only });
    ps.mimicReady.set(msg.sourceId, cooldownUntil);
    // A private voice leaves no ripple: nobody else may know it happened.
    if (!prey) deps.pushNoise(room, makeMimicNoise(position, now));
    deps.send(senderId, { type: 'voice-mimic-start', slot: msg.slot, sourceId: msg.sourceId, startedAt: now, until, cooldownUntil, ...only });
  }

  function handle(senderId: string, raw: unknown): boolean {
    if (!raw || typeof raw !== 'object' || !isVoiceMessageType((raw as { type?: unknown }).type)) return false;
    const now = clock();
    const room = deps.getRoomState(senderId);
    if (!room || !room.players.has(senderId)) { error(senderId, 'not-in-room', 'Join a room first'); return true; }
    if (!takeToken(senderId, now)) return true;
    const msg = raw as ClientVoiceMessage;
    const ps = playerState(senderId);
    switch (msg.type) {
      case 'voice-signal': {
        if (typeof msg.target !== 'string' || msg.target === senderId || !isVoiceSignal(msg.signal)) { error(senderId, 'invalid', 'Invalid signal'); return true; }
        let size = Infinity;
        try { size = JSON.stringify(msg.signal).length; } catch { /* circular → reject */ }
        if (size > VOICE_SIGNAL_MAX_BYTES) { error(senderId, 'too-large', 'Signal payload too large'); return true; }
        if (!peersOf(senderId, room).has(msg.target) || !room.players.has(msg.target) || room.players.get(msg.target)?.bot) { error(senderId, 'not-in-room', 'Target is not in your room'); return true; }
        deps.send(msg.target, { type: 'voice-signal', from: senderId, signal: msg.signal });
        return true;
      }
      case 'voice-consent':
        if (typeof msg.allow !== 'boolean') { error(senderId, 'invalid', 'Invalid consent'); return true; }
        ps.consent = msg.allow;
        if (!msg.allow) for (const m of roomState(room).mimics.values()) if (m.sourceId === senderId) m.until = now; // cut a live replay
        return true;
      case 'voice-radio': {
        if (typeof msg.active !== 'boolean') { error(senderId, 'invalid', 'Invalid radio request'); return true; }
        if (!msg.active) { ps.transmitting = false; return true; }
        if (!radioEligible(room.players.get(senderId))) { error(senderId, 'not-allowed', 'Only living humans can use the radio'); return true; }
        if (ps.radioBattery < RADIO_MIN_START_MS) { error(senderId, 'radio-empty', 'Radio battery is flat'); return true; }
        ps.transmitting = true;
        return true;
      }
      case 'voice-mimic':
        handleMimic(senderId, room, msg, now);
        return true;
      case 'voice-nerve': {
        if (typeof msg.level !== 'number' || !Number.isFinite(msg.level)) { error(senderId, 'invalid', 'Invalid voice level'); return true; }
        const speaker = room.players.get(senderId);
        if (speaker?.role === 'human' && speaker.alive && room.phase === 'playing') deps.onNerve?.(senderId, Math.max(0, Math.min(1, msg.level)));
        return true;
      }
      case 'voice-mimic-enabled': {
        if (room.hostId !== senderId) { error(senderId, 'not-allowed', 'Only the host can change Mimic'); return true; }
        if (typeof msg.enabled !== 'boolean') { error(senderId, 'invalid', 'Invalid setting'); return true; }
        const rs = roomState(room);
        rs.mimicEnabled = msg.enabled;
        if (!msg.enabled) rs.mimics.clear();
        return true;
      }
      default:
        error(senderId, 'invalid', 'Unknown voice message');
        return true;
    }
  }

  function tick(room: R, nowArg?: number) {
    const now = nowArg ?? clock();
    const rs = roomState(room);
    const dt = rs.lastTickAt ? Math.max(0, Math.min(1000, now - rs.lastTickAt)) : 0;
    rs.lastTickAt = now;
    for (const [id, player] of room.players) {
      if (player.bot) continue;
      const ps = playerState(id);
      if (ps.transmitting && (!radioEligible(player) || ps.radioBattery <= 0)) ps.transmitting = false;
      if (ps.transmitting) {
        ps.radioBattery = Math.max(0, ps.radioBattery - dt);
        if (ps.radioBattery <= 0) ps.transmitting = false;
      } else {
        ps.radioBattery = Math.min(RADIO_BATTERY_MS, ps.radioBattery + dt / RADIO_RECHARGE_RATIO);
      }
    }
    for (const [id, m] of rs.mimics) {
      const entity = room.players.get(id);
      const sourceGone = !room.players.has(m.sourceId) || !players.get(m.sourceId)?.consent;
      if (m.until <= now || !entity || entity.role !== 'entity' || !entity.alive || (entity.unveiledUntil ?? 0) > now || sourceGone || room.phase !== 'playing')
        rs.mimics.delete(id);
    }
  }

  function snapshotFields(room: R): { voice: VoiceSnapshotFields } {
    const rs = roomState(room);
    const now = clock();
    const people = [...room.players.values()].filter(p => !p.bot);
    const roster = people.map(({id}) => ({ id, consent: !!players.get(id)?.consent }));
    const radio = people.filter(p => p.role === 'human').map(p => {
      const ps = playerState(p.id);
      return { id: p.id, transmitting: ps.transmitting, battery: Math.round(ps.radioBattery / RADIO_BATTERY_MS * 1000) / 1000, jammed: ps.transmitting && insideAnyBlackout(p.position, room.blackouts, now) };
    });
    const mimics = [...rs.mimics.values()].map(({ id, position, startedAt, until, onlyFor }) => ({ id, position: { ...position }, startedAt, until, ...(onlyFor ? { onlyFor } : {}) }));
    return { voice: { mimicEnabled: rs.mimicEnabled, roster, radio, mimics } };
  }

  return {
    handle,
    onJoin(id) { playerState(id); deps.send(id, { type: 'voice-config', iceServers }); },
    onLeave(id) {
      players.delete(id);
      // Cooldowns keyed by a departed source are dropped; tick() ends any live mimic of them.
      for (const ps of players.values()) ps.mimicReady.delete(id);
    },
    tick,
    snapshotFields,
    debugPlayer: id => players.get(id),
  };
}
