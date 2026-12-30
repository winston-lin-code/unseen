/**
 * Voice protocol and pure voice rules shared by server/voice.ts and src/voice/**.
 *
 * Every message type is prefixed with `voice-` so the main socket handlers can route
 * the whole family with one `type.startsWith('voice-')` check. Rules in this file are
 * pure (no DOM / WebRTC) so they are unit-testable and identical on both sides.
 */
import type { BlackoutState, Vec3 } from './protocol.js';

// ---------------------------------------------------------------------------
// Tuning (room units ≈ metres)
// ---------------------------------------------------------------------------
/** Living humans hear living humans spatially out to this distance (then silence). */
export const VOICE_HUMAN_RANGE = 25;
/** The Unseen hears human voices within this distance (talking reveals you). */
export const VOICE_ENTITY_RANGE = 15;
/** Living humans hear Echo (ghost) voices as broken whispers within this distance. */
export const VOICE_ECHO_WHISPER_RANGE = 10;
/** The Unseen overhears a radio transmission (squelch + muffled copy) within this distance. */
export const RADIO_ENTITY_OVERHEAR_RANGE = 20;
/** Full radio battery, in ms of talk time. */
export const RADIO_BATTERY_MS = 30_000;
/** Idle ms needed to recharge 1 ms of talk time (1 s per 4 s idle). */
export const RADIO_RECHARGE_RATIO = 4;
/** Minimum charge needed to key the radio. */
export const RADIO_MIN_START_MS = 500;
/** Length of a stolen voice clip. */
export const MIMIC_CLIP_MS = 3500;
/** Shortest mimic the server will grant. */
export const MIMIC_MIN_MS = 300;
/** Per-clip (per stolen human) cooldown. */
export const MIMIC_COOLDOWN_MS = 8000;
/** Max horizontal distance from the entity to the mimic origin. */
export const MIMIC_RANGE = 14;
/** Stolen voice slots held by the entity client. */
export const MIMIC_SLOTS = 3;
/** Lifetime of the faint 'decoy' noise ripple pushed at a mimic origin. */
export const MIMIC_NOISE_MS = 1200;
/** Max serialized size of one signaling payload (SDP / ICE). */
export const VOICE_SIGNAL_MAX_BYTES = 16 * 1024;
/** Per-connection token bucket for all voice-* messages. */
export const VOICE_RATE_BURST = 60;
export const VOICE_RATE_PER_SECOND = 25;
/** Line-of-sight / audibility recompute interval on the client (~5 Hz). */
export const VOICE_LOS_INTERVAL_MS = 200;
/** Send-gating hysteresis: start sending inside range+START, stop beyond range+STOP. */
export const VOICE_GATE_START_MARGIN = 3;
export const VOICE_GATE_STOP_MARGIN = 6;

export const DEFAULT_ICE_SERVERS: VoiceIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
export const VOICE_CONSENT_STORAGE_KEY = 'unseen.voice.allowMimic';
export const VOICE_FEAR_STORAGE_KEY = 'unseen.voice.readFear';

/** Exact lobby disclosure text (shown wherever the mic / consent controls appear). */
export const VOICE_DISCLOSURE_TEXT =
  'Voice is optional. In this game the Unseen can record short clips of your voice and replay them to others in this room. Clips stay in that player\'s browser and are deleted at round end. If you allow it, your own browser also judges how frightened you sound and sends the game a number, never the sound itself; the Unseen can then sense it.';
/** HUD control hints (30-second onboarding: every control readable in the HUD). */
export const VOICE_HUD_HINTS = {
  human: 'Hold V: radio to all humans (30 s battery, dies in blackouts)',
  entity: '2: mimic your newest stolen voice where you aim (8 s per voice; whispers if you have none)',
} as const;

// ---------------------------------------------------------------------------
// Wire types
// ---------------------------------------------------------------------------
export interface VoiceIceServer { urls: string | string[]; username?: string; credential?: string }

/** SDP description as produced by RTCPeerConnection.localDescription. */
export interface VoiceDescription { type: 'offer' | 'answer' | 'pranswer' | 'rollback'; sdp?: string }
/** Mirrors RTCIceCandidateInit; `null` candidate means end-of-candidates. */
export interface VoiceCandidate { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null; usernameFragment?: string | null }
export type VoiceSignal =
  | { kind: 'description'; description: VoiceDescription }
  | { kind: 'candidate'; candidate: VoiceCandidate | null };

export type ClientVoiceMessage =
  /** Relay an SDP/ICE payload to another member of the same room. */
  | { type: 'voice-signal'; target: string; signal: VoiceSignal }
  /** "Allow my voice to be mimicked" (default on client-side, false server-side until sent). */
  | { type: 'voice-consent'; allow: boolean }
  /** Walkie-talkie push-to-talk edge (V down = true, V up = false). */
  | { type: 'voice-radio'; active: boolean }
  /** Entity asks to replay stolen voice `slot` (taken from `sourceId`) at `position`. */
  /** With `targetId` (a terrified human in reach) it plays right behind them, and only they hear it. */
  | { type: 'voice-mimic'; slot: number; sourceId: string; position: Vec3; durationMs: number; targetId?: string }
  /** Strain in the sender's own voice, 0..1, worked out in their browser (src/voice/nerves.ts). */
  | { type: 'voice-nerve'; level: number }
  /** Host room setting "Mimic enabled". */
  | { type: 'voice-mimic-enabled'; enabled: boolean };

export type ServerVoiceMessage =
  | { type: 'voice-config'; iceServers: VoiceIceServer[] }
  | { type: 'voice-signal'; from: string; signal: VoiceSignal }
  /** Sent only to the entity whose mimic was granted. Server clock times. */
  | { type: 'voice-mimic-start'; slot: number; sourceId: string; startedAt: number; until: number; cooldownUntil: number; onlyFor?: string }
  | { type: 'voice-error'; code: VoiceErrorCode; text: string };

export type VoiceErrorCode =
  | 'invalid' | 'rate-limited' | 'too-large' | 'not-in-room' | 'not-allowed'
  | 'mimic-disabled' | 'mimic-cooldown' | 'mimic-range' | 'mimic-consent' | 'mimic-busy' | 'radio-empty';

export interface VoiceRosterEntry { id: string; consent: boolean }
export interface RadioState { id: string; transmitting: boolean; /** 0..1 */ battery: number; /** Transmitter is inside an active blackout. */ jammed: boolean }
export interface MimicState { id: string; position: Vec3; startedAt: number; until: number; /** Only this player hears it. */ onlyFor?: string }
/** Merged into RoomSnapshot as `voice` by `voiceRelay.snapshotFields(room)`. */
export interface VoiceSnapshotFields {
  mimicEnabled: boolean;
  roster: VoiceRosterEntry[];
  radio: RadioState[];
  mimics: MimicState[];
}

export function isVoiceMessageType(type: unknown): type is string {
  return typeof type === 'string' && type.startsWith('voice-');
}

// ---------------------------------------------------------------------------
// Validation helpers (server uses these on untrusted input)
// ---------------------------------------------------------------------------
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export function isVec3(v: unknown): v is Vec3 {
  return !!v && typeof v === 'object' && finite((v as Vec3).x) && finite((v as Vec3).y) && finite((v as Vec3).z);
}

export function isVoiceSignal(v: unknown): v is VoiceSignal {
  if (!v || typeof v !== 'object') return false;
  const s = v as Record<string, unknown>;
  if (s.kind === 'description') {
    const d = s.description as Record<string, unknown> | undefined;
    return !!d && typeof d === 'object' && ['offer', 'answer', 'pranswer', 'rollback'].includes(d.type as string)
      && (d.sdp === undefined || typeof d.sdp === 'string');
  }
  if (s.kind === 'candidate') {
    if (s.candidate === null) return true;
    const c = s.candidate as Record<string, unknown> | undefined;
    return !!c && typeof c === 'object' && (c.candidate === undefined || typeof c.candidate === 'string');
  }
  return false;
}

/** Parse VOICE_ICE_SERVERS (JSON array of RTCIceServer). Invalid input falls back to STUN only. */
export function parseIceServers(raw: string | undefined): VoiceIceServer[] {
  if (!raw || !raw.trim()) return DEFAULT_ICE_SERVERS.map(s => ({ ...s }));
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('not an array');
    const okUrl = (u: unknown) => typeof u === 'string' && /^(stun|stuns|turn|turns):/i.test(u);
    const servers = parsed.filter((s): s is VoiceIceServer => !!s && typeof s === 'object'
      && (okUrl((s as VoiceIceServer).urls) || (Array.isArray((s as VoiceIceServer).urls) && ((s as VoiceIceServer).urls as unknown[]).length > 0 && ((s as VoiceIceServer).urls as unknown[]).every(okUrl)))
      && ((s as VoiceIceServer).username === undefined || typeof (s as VoiceIceServer).username === 'string')
      && ((s as VoiceIceServer).credential === undefined || typeof (s as VoiceIceServer).credential === 'string'))
      .map(s => ({ urls: s.urls, ...(s.username !== undefined ? { username: s.username } : {}), ...(s.credential !== undefined ? { credential: s.credential } : {}) }));
    return servers.length ? servers : DEFAULT_ICE_SERVERS.map(s => ({ ...s }));
  } catch {
    return DEFAULT_ICE_SERVERS.map(s => ({ ...s }));
  }
}

// ---------------------------------------------------------------------------
// Audibility rules
// ---------------------------------------------------------------------------
/** Minimal player view; PlayerState satisfies it (`echo` is the downed-ghost flag). */
export interface VoicePlayerLike {
  id: string;
  name?: string;
  role: 'human' | 'entity';
  alive: boolean;
  echo?: boolean;
  position: Vec3;
  unveiledUntil?: number;
}
export type VoiceClass = 'human' | 'entity' | 'echo';
export function voiceClass(p: Pick<VoicePlayerLike, 'role' | 'echo'>): VoiceClass {
  if (p.role === 'entity') return 'entity';
  return p.echo ? 'echo' : 'human';
}

export interface Flat { x: number; z: number }
export interface CollisionBox { minX: number; maxX: number; minZ: number; maxZ: number }
export function horizontalDistance(a: Flat, b: Flat): number { return Math.hypot(a.x - b.x, a.z - b.z); }

/** Slab test: does segment a→b cross the AABB footprint? */
export function segmentHitsBox(a: Flat, b: Flat, box: CollisionBox): boolean {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dz = b.z - a.z;
  const axes: [number, number, number, number][] = [[a.x, dx, box.minX, box.maxX], [a.z, dz, box.minZ, box.maxZ]];
  for (const [p, dp, min, max] of axes) {
    if (Math.abs(dp) < 1e-9) { if (p < min || p > max) return false; continue; }
    let near = (min - p) / dp, far = (max - p) / dp;
    if (near > far) [near, far] = [far, near];
    t0 = Math.max(t0, near); t1 = Math.min(t1, far);
    if (t0 > t1) return false;
  }
  return true;
}
export function voiceLineBlocked(collisions: readonly CollisionBox[], a: Flat, b: Flat): boolean {
  return collisions.some(box => segmentHitsBox(a, b, box));
}

export function insideAnyBlackout(position: Flat, blackouts: readonly BlackoutState[] | undefined, now: number): boolean {
  return !!blackouts?.some(b => b.until > now && horizontalDistance(position, b.position) <= b.radius);
}

/** Smooth falloff: full within 2 m, exactly silent at `range`. */
export function voiceFalloff(distance: number, range: number): number {
  if (!Number.isFinite(distance) || distance >= range) return 0;
  const near = Math.max(0, distance - 2);
  const t = 1 - near / Math.max(0.001, range - 2);
  return Math.max(0, Math.min(1, t * t));
}

export type VoiceMixMode = 'silent' | 'spatial' | 'whisper' | 'flat';
export interface VoiceMix { mode: VoiceMixMode; gain: number; lowpass: number; muffled: boolean }
const SILENT: VoiceMix = { mode: 'silent', gain: 0, lowpass: 20000, muffled: false };
export const LOS_GAIN = 0.4;
export const LOS_LOWPASS = 700;

/**
 * Proximity voice from `speaker` as heard by `listener`.
 * - The Unseen's live mic is never audible (mimic windows use `mimicVoiceMix`).
 * - Lobby: living-human voices are flat for everyone (pre-round chatter).
 * - Humans/Echoes hear living humans spatially to 25 m; the Unseen to 15 m.
 * - Echoes hear each other freely; humans hear Echoes as whispers within 10 m; the Unseen never hears Echoes.
 */
export function proximityVoiceMix(
  listener: VoiceClass, speaker: VoiceClass, distance: number, losBlocked: boolean, phase: 'lobby' | 'playing' = 'playing',
): VoiceMix {
  if (speaker === 'entity') return SILENT;
  if (phase === 'lobby') return speaker === 'human' || listener === 'echo' ? { mode: 'flat', gain: 0.8, lowpass: 20000, muffled: false } : SILENT;
  if (speaker === 'echo') {
    if (listener === 'echo') return { mode: 'flat', gain: 0.85, lowpass: 20000, muffled: false };
    if (listener === 'entity') return SILENT;
    const g = voiceFalloff(distance, VOICE_ECHO_WHISPER_RANGE);
    if (g <= 0) return SILENT;
    return { mode: 'whisper', gain: 0.22 * g * (losBlocked ? 0.5 : 1), lowpass: losBlocked ? 1200 : 2600, muffled: losBlocked };
  }
  const range = listener === 'entity' ? VOICE_ENTITY_RANGE : VOICE_HUMAN_RANGE;
  const g = voiceFalloff(distance, range);
  if (g <= 0) return SILENT;
  const lowpass = losBlocked ? LOS_LOWPASS : Math.max(3500, 16000 - 450 * distance);
  return { mode: 'spatial', gain: g * (losBlocked ? LOS_GAIN : 1), lowpass, muffled: losBlocked };
}

/** A granted mimic plays as a *human* voice from the mimic position; the Unseen itself only monitors locally. */
export function mimicVoiceMix(listener: VoiceClass, distance: number, losBlocked: boolean): VoiceMix {
  if (listener === 'entity') return SILENT;
  return proximityVoiceMix(listener, 'human', distance, losBlocked, 'playing');
}

export type RadioReceptionMode = 'none' | 'radio' | 'static' | 'overheard';
export interface RadioReception { mode: RadioReceptionMode; gain: number }
/**
 * How `listener` receives a transmission from `transmitter`.
 * Humans (not Echoes) receive map-wide; jammed (static only) if either end is inside a blackout.
 * The Unseen overhears squelch + a muffled copy spatially within 20 m (static only if jammed).
 */
export function radioReception(
  listener: Pick<VoicePlayerLike, 'id' | 'role' | 'echo' | 'position'>,
  transmitter: Pick<VoicePlayerLike, 'id' | 'position'> & { jammed: boolean },
  blackouts: readonly BlackoutState[] | undefined, now: number,
): RadioReception {
  if (listener.id === transmitter.id) return { mode: 'none', gain: 0 };
  const cls = voiceClass(listener);
  if (cls === 'echo') return { mode: 'none', gain: 0 };
  const jammed = transmitter.jammed || insideAnyBlackout(transmitter.position, blackouts, now)
    || (cls === 'human' && insideAnyBlackout(listener.position, blackouts, now));
  if (cls === 'human') return jammed ? { mode: 'static', gain: 0.5 } : { mode: 'radio', gain: 0.9 };
  const g = voiceFalloff(horizontalDistance(listener.position, transmitter.position), RADIO_ENTITY_OVERHEAR_RANGE);
  if (g <= 0) return { mode: 'none', gain: 0 };
  return jammed ? { mode: 'static', gain: 0.35 * g } : { mode: 'overheard', gain: 0.45 * g };
}

/**
 * Sender-side gating (defence in depth): a client only feeds its outgoing track to a peer that could
 * hear it right now, so far-away peers (including the Unseen) never receive the audio at all.
 */
export function shouldSendVoice(opts: {
  speaker: VoiceClass; receiver: VoiceClass; distance: number; phase: 'lobby' | 'playing';
  radioTransmitting: boolean; mimicActive: boolean; currentlySending: boolean;
}): boolean {
  const { speaker, receiver, distance, phase, radioTransmitting, mimicActive, currentlySending } = opts;
  const margin = currentlySending ? VOICE_GATE_STOP_MARGIN : VOICE_GATE_START_MARGIN;
  if (speaker === 'entity') return mimicActive && receiver !== 'entity';
  if (phase === 'lobby') return speaker === 'human' || receiver === 'echo';
  if (speaker === 'echo') {
    if (receiver === 'echo') return true;
    if (receiver === 'entity') return false;
    return distance <= VOICE_ECHO_WHISPER_RANGE + margin;
  }
  if (receiver === 'entity') return distance <= (radioTransmitting ? RADIO_ENTITY_OVERHEAR_RANGE : VOICE_ENTITY_RANGE) + margin;
  if (radioTransmitting && receiver === 'human') return true;
  return distance <= VOICE_HUMAN_RANGE + margin;
}

/** May the entity client capture this human right now? (Also requires the speaker's live audibility.) */
export function mayCaptureVoice(opts: {
  localClass: VoiceClass; phase: 'lobby' | 'playing'; mimicEnabled: boolean; sourceClass: VoiceClass; consent: boolean; distance: number;
}): boolean {
  return opts.localClass === 'entity' && opts.phase === 'playing' && opts.mimicEnabled && opts.consent
    && opts.sourceClass === 'human' && opts.distance <= VOICE_ENTITY_RANGE;
}

/** Glare resolution: the lower id is the polite peer; the higher id creates the transceiver and offers first. */
export function isPolitePeer(localId: string, remoteId: string): boolean { return localId < remoteId; }

/** Suggested mimic origin for the mimic key (2): `distance` ahead of the entity along its yaw (yaw 0 faces -Z). */
export function mimicTargetFromAim(position: Vec3, yaw: number, distance = 8): Vec3 {
  const d = Math.min(MIMIC_RANGE - 0.5, Math.max(0, distance));
  return { x: position.x - Math.sin(yaw) * d, y: position.y, z: position.z - Math.cos(yaw) * d };
}

