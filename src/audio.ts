/**
 * Procedural Web Audio layer for The Unseen (no asset files, no dependencies).
 *
 * Call `unlock()` directly from a trusted user gesture before requesting sounds.
 * No AudioContext is created and no sound is resumed automatically. The module
 * is optional: unsupported browsers simply receive silent, harmless no-ops.
 *
 * Most effects are clips from `src/soundscape` (synthesised once, then played like samples);
 * oscillator and noise voices remain for pitched cues and short electrical ticks.
 *
 * Graph:  voices / layers → [ambience bus | sfx bus] → muffle low-pass
 *         (each voice also feeds the map's convolution reverb, more with distance)
 *         (blackout pressure drop) → master (user volume, perceptual curve)
 *         → DynamicsCompressor peak limiter → destination.
 *
 * Gain staging (oscillator voices; clips are measured with `tools/audio/render.html`): individual voices peak at ≤0.26 (gunfire ≤0.48) and rarely sum above ~0.8;
 * the master at the default volume is ≈0.38 (≈ −8 dBFS for the loudest
 * stingers), so typical footsteps land around −30 dBFS and stingers around
 * −10 dBFS. The limiter (−8 dB threshold, 16:1) only catches stacked peaks.
 * Every one-shot voice is stopped after its envelope and disconnected on
 * `ended`; persistent layers (ambience, tension) are owned by one graph that
 * is faded and torn down as a unit. Call `update()` once per animation frame
 * to drive the heartbeat and sparse ambient events (no timers are used).
 */
import { RELOAD_MARKS } from './visual/wave3Math';
import { TUNES } from './soundscape/tunes';
import { isMapId, type SoundPlace } from '../shared/maps/registry';
import type { DreadKind } from "../shared/stalk";
import type { MapId, ServerMessage, PropState, MotionBearing, Role, RoundWinner } from '../shared/protocol';
import type { OmenKind, ScanBand, ToolKind, WeaponKind } from '../shared/wave3';
import { LUNGE_START_SECONDS, type PhantomKind } from '../shared/fear';
import { SoundBank } from './soundscape/bank';
import { footingAt, gripAt, wallsBetween, type Footing } from './soundscape/mapAcoustics';
import { nextPlaceSound, placeSounds, type Emitter } from './soundscape/placeSounds';
import { ROOM_ACOUSTICS, type SampleName } from './soundscape/samples';
import { CLAWS, PADS, SHOES, type Filter } from './soundscape/surfaces';

export type AudioCue =
  | 'danger'
  | 'whisper'
  | 'attack'
  | 'flare'
  | 'pickup'
  | 'roundStart'
  | 'roundEnd'
  | 'roundRestart'
  | 'reveal'
  | 'marked'
  | 'incapacitated'
  | 'remoteIncapacitated'
  | 'hit'
  | 'throw'
  | 'disturb'
  | 'motion'
  | 'flashlight'
  /** Ward lit: triumphant-but-eerie, room-wide. */
  | 'wardLit'
  /** Spatial pulse while a human channels a ward (heard clearly by the entity). */
  | 'wardPulse'
  /** Remote ally revived (spatial relief tone). */
  | 'revive'
  /** Blackout: listener inside the radius (crunch + pressure drop). */
  | 'blackout'
  /** Blackout heard from outside the radius (distant flicker). */
  | 'blackoutDistant'
  /** Entity's own blackout cast (immediate local feedback). */
  | 'blackoutCast'
  /** Entity's own decoy cast (never footsteps: those come from the server noise). */
  | 'decoyCast'
  /** Motion detector: nothing moving. */
  | 'motionClear'
  /** Entity caught in a beam: harsh hiss (entity player only). */
  | 'exposedHiss'
  /** Subtle sting for the human whose beam exposed the entity. */
  | 'exposeSting'
  /** Entity hunger reached the empowered state. */
  | 'empowered'
  /** Flashlight battery under 20 %: filament flicker buzz. */
  | 'batteryLow'
  /** Flashlight battery empty: dead click. */
  | 'batteryDead'
  /** Round end heard as a humans win by a human. */
  | 'roundWinHumans'
  /** Round end heard as an entity win by the entity. */
  | 'roundWinEntity'
  /** Round end heard by the losing side. */
  | 'roundLose'
  /** Entity veil burned by a focused beam: electrical sizzle (spatial for the burner, close for the entity). */
  | 'veilSizzle'
  /** Entity unveiled: loud room-wide shriek. */
  | 'unveiled'
  /** Bind succeeded: deep sealing boom. */
  | 'bindSeal'
  /** Ward snuffed nearby: choking hiss + wind gust. */
  | 'snuff'
  /** Ward snuffed elsewhere: map-wide distant thud (directional). */
  | 'snuffDistant'
  /** Binding Hour begins: rising choir/organ sting. */
  | 'bindingHour'
  /** Long Dark begins: heavy sub drop. */
  | 'longDark'
  /** Long Dark final-seconds clock tick. */
  | 'clockTick'
  /** Echo ping toll, positioned at the pinged location. */
  | 'pingBell'
  /** Echo's own ping cast (immediate local feedback). */
  | 'pingCast'
  /** A human takes a flame: whoosh. */
  | 'lanternTake'
  /** A flame placed on a ward: warm swell. */
  | 'lanternPlace'
  /** A dropped lantern gutters out: choke-out. */
  | 'gutter';

/** Things in the world that answer the players (see `reactive`). */
export type ReactiveKind = 'carAlarm' | 'busHorn' | 'garageDoor' | 'television' | 'mailbox' | 'pumpkin' | 'streetlight' | 'window' | 'doorbell';
export type ReactivePhase = 'start' | 'stop' | 'sabotage';

export type RoundTransition = 'start' | 'end' | 'restart';
export type AudioRole = 'human' | 'entity';
export type AmbienceMap = SoundPlace;
export type ImpactKind = 'chair' | 'crate' | 'barrier' | 'bottle' | 'case';
export interface AudioPosition { x: number; y: number; z: number }
export interface AudioListenerPose { position: AudioPosition; yaw: number }
export interface SpatialAudioMix {
  pan: number;
  attenuation: number;
  distance: number;
  /** Low-pass cutoff (Hz) approximating distance/behind-the-head muffling. */
  lowpass?: number;
  /** Walls between source and listener (more of what arrives is room). */
  walls?: number;
  /** The same placement for where the listener is now: long sounds stay put in the world as the head turns. */
  follow?: () => SpatialAudioMix | undefined;
}
export interface FootstepOptions {
  sprint?: boolean;
  crouch?: boolean;
  /** World position for remote footsteps; requires a listener (see `setListener`). */
  position?: AudioPosition;
  /** Height of the local player's feet, for standing on top of things. */
  feet?: number;
  /** Loudness multiplier, 0–1.5. */
  gain?: number;
  /** Seconds to schedule ahead (0–3); used by footstep trails. */
  delay?: number;
}

export type ChannelKind = 'ward' | 'revive' | 'bind' | 'snuff' | 'kindle' | 'feed';
/** A flame to sonify: a carrier (`local` for the listener's own) or a dropped lantern (`sputter` 0–1 toward gutter). */
export interface FireSource { id: string; position: AudioPosition; local?: boolean; sputter?: number }
interface FireLoop extends ActiveGraph { output: GainNode; muffle: BiquadFilterNode; panner?: StereoPannerNode; sputterGain: GainNode; sputterLfo: OscillatorNode; sputterDepth: GainNode }
export type RoundOutcomeCue = 'roundWinHumans' | 'roundWinEntity' | 'roundLose' | 'roundEnd';

/**
 * Round-end music from the local player's perspective: each side hears its
 * own victory theme; the losing side hears the shared defeat sting.
 */
export function roundEndCue(winner: RoundWinner | undefined, localRole: Role | undefined): RoundOutcomeCue {
  if (winner !== 'humans' && winner !== 'entity') return 'roundEnd';
  if (!localRole) return 'roundEnd';
  if (winner === 'humans') return localRole === 'human' ? 'roundWinHumans' : 'roundLose';
  return localRole === 'entity' ? 'roundWinEntity' : 'roundLose';
}

export interface MotionPingMix { pan: number; lowpass: number; frequency: number; gain: number }

/**
 * Stereo placement for a motion-detector ping. Ahead is a centred bright
 * ping, behind is centred but muffled and lower, left/right are panned.
 * `undefined` means no bearing (callers play the "no motion" blip instead).
 */
export function motionBearingMix(bearing: MotionBearing | undefined): MotionPingMix | undefined {
  switch (bearing) {
    case 'ahead': return { pan: 0, lowpass: 16000, frequency: 1760, gain: 1 };
    case 'left': return { pan: -AUDIO_TUNING.motionPan, lowpass: 9000, frequency: 1480, gain: 0.92 };
    case 'right': return { pan: AUDIO_TUNING.motionPan, lowpass: 9000, frequency: 1480, gain: 0.92 };
    case 'behind': return { pan: 0, lowpass: 1100, frequency: 1175, gain: 0.8 };
    default: return undefined;
  }
}

/** Master gain at volume 1. Volume maps through `volume ** VOLUME_CURVE` (perceptual taper). */
export const MASTER_CAP = 0.9;
export const VOLUME_CURVE = 2;
/** Default slider position; master ≈ 0.9 × 0.65² ≈ 0.38 (previously 0.22 × 0.28 ≈ 0.06, ~16 dB quieter). */
export const DEFAULT_VOLUME = 0.65;
const CUE_CAP = 0.48;
const CLIP_CAP = 0.75;
const MAX_CUE_SECONDS = 4;
/** Silence distance (m) and half-loudness scale, sized for the 96x70 m spread maps. */
const MAX_SPATIAL_DISTANCE = 38;
/** A sound hard to one side still reaches the other ear a little. */
const MAX_PAN = 0.92;
const SPATIAL_REFERENCE = 8.5;
const MAX_VOICES = 72;
/** The place itself may hold at most this many of them. */
const MAX_PLACE_VOICES = 14;
/** Furthest ahead a voice may be scheduled (s). */
const MAX_DELAY = 6;
const MAX_REACTIONS = 6;
const NOISE_BUFFER_SECONDS = 2;

/** Mix levels: edit here when listening-testing. */
export const AUDIO_TUNING = {
  ambienceLevel: 0.9,
  ambienceFadeSeconds: 3.5,
  /** Bed level per map, matched by measured loudness (the manor drone was 8 dB over the facility). */
  ambienceBed: { 'research-facility': 0.085, 'hollow-lane': 0.072, 'ashgrove-manor': 0.068, 'starfall-galleria': 0.075, 'grand-aspen': 0.068, 'merriweather-pier': 0.072, 'sterling-house': 0.07, 'orpheum-theatre': 0.066, 'halcyon-ferry': 0.074 } as Record<SoundPlace, number>,
  /** Relative to the bed: at full dread it sits just above the air. */
  tensionMax: 1.1,
  heartbeatMin: 0.06,
  heartbeatGain: 0.39,
  /** The Unseen hears a frightened heart at this level next to it. */
  remoteHeartGain: 0.5,
  /** Beat interval at intensity 0 and 1 (seconds). */
  heartbeatSlow: 0.98,
  heartbeatFast: 0.4,
  /** Seconds between the place's own noises; drawn so that most gaps are short and some are long. */
  ambientEventMin: 5,
  ambientEventMax: 24,
  /** How often a gust in the leaves also moves something else, a moment later. */
  gustAnswer: 0.45,
  /** Now and then the place holds its breath. Timed by chance alone: it must never mean that the Unseen is near. */
  lullEvery: [75, 170] as const,
  lullLength: [9, 16] as const,
  lullDuck: 0.62,
  /** A lamp's hum: level under it, and where it is gone (m). */
  humGain: 0.13,
  humRange: 11,
  footstepGain: 1.4,
  /** Extra gain for other players' steps: the cue you hunt (or flee) by must sit above the bed. */
  remoteFootstepGain: 1.6,
  /** Steps in one footstep trail (shared by real 'footsteps' noise and entity decoys). */
  footstepTrailSteps: 4,
  /** Seconds between trail steps (human walking cadence). */
  footstepTrailInterval: 0.44,
  /** Metres between trail step positions. */
  footstepTrailStride: 0.55,
  /** Peak gain of each persistent layer at level 1. */
  channelGain: 0.16,
  reviveChannelGain: 0.1,
  hungerGain: 0.2,
  exposedGain: 0.07,
  bindChannelGain: 0.14,
  focusGain: 0.06,
  painGain: 0.16,
  snuffChannelGain: 0.12,
  /** Warm pad level when every ward is lit. */
  warmthGain: 0.05,
  /** Ambience bed boost when every ward is dark (colder, louder dread). */
  darkAmbienceBoost: 0.45,
  bindingHourGain: 0.09,
  longDarkGain: 0.2,
  /** Echo: the Unseen's faint low presence within range. */
  presenceGain: 0.08,
  presenceRange: 18,
  /** Echo: ghost reverb (feedback delay) wet level and muffle amount. */
  echoWet: 0.45,
  echoMuffle: 0.85,
  /** Fraction the ambience is ducked at full voice activity. */
  voiceDuck: 0.3,
  /** Flashlight proximity crackle: gain and mean interval (s) per step 1–3. */
  flickerGain: [0, 0.025, 0.04, 0.06] as const,
  flickerInterval: [0, 1.6, 0.8, 0.35] as const,
  /** Fire loop gain (local carrier; remote carriers / dropped lanterns scaled by `fireRemoteScale` × distance). */
  fireGain: 0.07,
  fireRemoteScale: 0.65,
  maxFireLoops: 6,
  /** Map-wide cues (distant snuff, ping bell): attenuation floor. */
  mapWideFloor: 0.3,
  /** Muffle low-pass cutoff at amount 1 (blackout pressure drop). */
  muffleMinHz: 650,
  /** Hard pan for left/right motion pings. */
  motionPan: 0.85,
  /** Ward pulses heard by the entity: attenuation floor and pulled-in max distance. */
  wardPulseEntityFloor: 0.38,
  wardPulseEntityGain: 1.5,
  /** Wave 3: at most this many gunshots may start inside `shotWindow` seconds (rapid-fire voice cap). */
  maxShotsPerWindow: 7,
  shotWindow: 0.3,
  /** Voices kept free for everything else; shots degrade to a single layer above this load. */
  shotVoiceReserve: 18,
  /** Beyond this distance (m) a shot is a muffled, map-wide distant report with a long tail. */
  shotDistantFrom: 30,
  /** Gunfire carries much further than other sounds: half loudness at about `shotReference` m, never silent. */
  shotReference: 14,
  shotDistantFloor: 0.07,
  /** Omen: Hush ducks the ambience bed by this fraction; Cold Wind gust layer gain. */
  hushDuck: 0.7,
  windGain: 0.07,
  feedChannelGain: 0.1,
  /** Map-wide floors for the bell toll and the Unseen's death wail. */
  bellFloor: 0.35,
  wailFloor: 0.4,
  /** Level of the rendered air bed (clips are RMS 0.1) relative to the map's drones. */
  airBed: 3.2,
  /** Reverb sends by distance band: the listener's own sounds, mid-range, far away. */
  roomSends: [0.16, 0.42, 0.85] as const,
  /** Per wall between source and listener: level multiplier, and the low-pass left after 1, 2 and 3 walls. */
  wallGain: 0.82,
  wallLowpass: [2600, 1400, 850] as const,
  /** The player's own breath once the heart is racing. */
  breathFrom: 0.23,
  breathGain: 0.26,
  /** Seconds between score notes when calm and at full tension. */
  scoreCalm: 24,
  scoreTense: 9,
  scoreGain: 0.1,
};

type LayerKind = 'channel' | 'hunger' | 'exposed' | 'focus' | 'pain' | 'warmth' | 'bindingHour' | 'longDark' | 'presence' | 'wind';
interface LayerTarget { level: number; variant: string; pitch: number; brightness: number; pan?: number }
interface LayerGraph extends ActiveGraph {
  kind: LayerKind;
  variant: string;
  output: GainNode;
  pitched: Array<{ param: AudioParam; base: number }>;
  filter?: { param: AudioParam; base: number; range: number };
  pan?: AudioParam;
  maxGain: number;
}

interface ActiveGraph {
  nodes: AudioNode[];
  sources: AudioScheduledSourceNode[];
  /** One-shots: peak level (the quietest gives way when the pool is full) and the gain that fades it out. */
  weight?: number;
  fade?: AudioParam;
  place?: boolean;
  track?: { follow: () => SpatialAudioMix | undefined; base: number; gain: AudioParam; pan: AudioParam; lowpass: AudioParam };
}

/** Something in the world that is sounding: a car alarm, a television left on. */
interface Reaction { kind: ReactiveKind; id: string; position: AudioPosition; startedAt: number; next: number; beat: number; voices: ActiveGraph[] }

interface AmbientGraph extends ActiveGraph {
  output: GainNode;
  tension?: GainNode;
  air?: AudioBufferSourceNode;
  mapId: AmbienceMap;
  stopping: boolean;
}

/** `dry`: interface and gadget sounds that belong to the player, not the room. */
type Bus = 'sfx' | 'ambient' | 'dry';

interface ToneVoice {
  frequency: number;
  duration: number;
  gain: number;
  type?: OscillatorType;
  attack?: number;
  endFrequency?: number;
  delay?: number;
  spatial?: SpatialAudioMix;
  bus?: Bus;
  lowpass?: number;
}

interface NoiseVoice {
  duration: number;
  gain: number;
  center: number;
  q?: number;
  filterType?: BiquadFilterType;
  sweepTo?: number;
  attack?: number;
  delay?: number;
  spatial?: SpatialAudioMix;
  bus?: Bus;
}

interface ClipVoice {
  gain: number;
  /** Playback speed (pitch); defaults to a small random variation. */
  rate?: number;
  delay?: number;
  spatial?: SpatialAudioMix;
  bus?: Bus;
  /** Cut the clip short (s). */
  length?: number;
  lowpass?: number;
  filters?: readonly Filter[];
  /** Speed it glides to over `glide` seconds: something running down. */
  rateTo?: number;
  glide?: number;
  /** Overdrive, 1 (none) and up. */
  drive?: number;
  /** Repeat the middle of the clip until released. */
  loop?: boolean;
  /** Reverb band to use instead of the one for the distance. */
  room?: number;
}

/** Score notes in semitones from A2: a few low bowed tones, never a tune. */
const SCORE_NOTES: Record<SoundPlace, readonly number[]> = {
  'research-facility': [-12, -5, -4, 0, 1], 'hollow-lane': [-9, -5, -2, 0, 3], 'ashgrove-manor': [-12, -8, -4, 0, 3, 6],
  'starfall-galleria': [-10, -7, -3, 0, 4], 'grand-aspen': [-12, -9, -6, 0, 3], 'merriweather-pier': [-14, -7, -2, 0, 5], 'orpheum-theatre': [-11, -8, -4, 0, 1],
  'sterling-house': [-12, -7, -6, 0, 1],
  'halcyon-ferry': [-13, -6, -5, 0, 2],
};

interface ReactionPart extends Omit<ClipVoice, 'spatial'> { clip: SampleName; /** No pitch variation: a horn has its notes. */ steady?: boolean }
interface ReactionPlan {
  /** Longest it goes on if nobody stops it (s), and the time between beats, loosened by a fraction. */
  span: number; every: number; loose?: number;
  first?: readonly ReactionPart[]; beat: readonly ReactionPart[];
  /** When it is stopped; `stopsAlone`: also when it was not making a sound by then. */
  stop?: readonly ReactionPart[]; stopsAlone?: boolean;
}
const REACTIONS: Record<ReactiveKind, ReactionPlan> = {
  carAlarm: { span: 12, every: 0.68, beat: [{ clip: 'carHorn', gain: 0.5, steady: true }] },
  busHorn: { span: 1.6, every: 9, beat: [{ clip: 'busHorn', gain: 0.6, steady: true }] },
  garageDoor: { span: 4.6, every: 1.5, loose: 0.1, first: [{ clip: 'clang', gain: 0.2, rate: 0.62, length: 0.5 }, { clip: 'groanMetal', gain: 0.22, rate: 0.95, length: 4.4, filters: [['lowpass', 1800]] }],
    beat: [{ clip: 'shutter', gain: 0.3, rate: 0.85, filters: [['lowpass', 3200]] }], stop: [{ clip: 'slam', gain: 0.3, rate: 0.78, filters: [['lowpass', 2400]] }] },
  // A voice you cannot quite follow. Left alone it goes off the air by itself.
  television: { span: 45, every: 1.55, loose: 0.12, first: [{ clip: 'click', gain: 0.1, rate: 0.8 }], beat: [{ clip: 'radio', gain: 0.13, filters: [['lowpass', 2600], ['highpass', 260]] }], stop: [{ clip: 'click', gain: 0.1, rate: 0.7 }] },
  mailbox: { span: 0.6, every: 9, beat: [{ clip: 'creakDoor', gain: 0.16, rate: 1.9, length: 0.26 }, { clip: 'clang', gain: 0.26, rate: 1.75, length: 0.24, delay: 0.24 }] },
  pumpkin: { span: 1, every: 9, beat: [{ clip: 'ignite', gain: 0.16, rate: 1.35, length: 0.9 }], stop: [{ clip: 'snuff', gain: 0.1, rate: 1.5, length: 0.5 }], stopsAlone: true },
  streetlight: { span: 2.4, every: 0.55, loose: 0.5, first: [{ clip: 'tink', gain: 0.14 }], beat: [{ clip: 'arc', gain: 0.24 }], stop: [{ clip: 'click', gain: 0.1, rate: 0.6 }], stopsAlone: true },
  // The sash shaken in its frame, twice.
  window: { span: 0.7, every: 0.32, loose: 0.1, beat: [{ clip: 'thudWood', gain: 0.3, rate: 1.35, filters: [['lowpass', 2200]] }, { clip: 'glass', gain: 0.12, rate: 0.75, length: 0.16 }] },
  doorbell: { span: 2, every: 9, beat: [{ clip: 'noteChime', gain: 0.28, rate: 1.498, steady: true }, { clip: 'noteChime', gain: 0.28, rate: 1.189, delay: 0.62, steady: true }] },
};

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Calculate bounded left/right pan, distance attenuation and a muffling
 * low-pass for a world-space source relative to a listener whose yaw follows
 * the game's camera convention (yaw 0 faces world -Z). Sources beyond 38 world
 * units are silent.
 */
export function calculateSpatialAudioMix(source: AudioPosition, listener: AudioListenerPose): SpatialAudioMix {
  const values = [source.x, source.y, source.z, listener.position.x, listener.position.y, listener.position.z, listener.yaw];
  if (!values.every(Number.isFinite)) return { pan: 0, attenuation: 0, distance: 0 };

  const dx = source.x - listener.position.x;
  const dy = source.y - listener.position.y;
  const dz = source.z - listener.position.z;
  const distance = Math.hypot(dx, dy, dz);
  if (distance > MAX_SPATIAL_DISTANCE) return { pan: 0, attenuation: 0, distance };
  if (distance === 0) return { pan: 0, attenuation: 1, distance: 0, lowpass: 18000 };

  // Right vector for a listener facing (−sin(yaw), 0, −cos(yaw)).
  const rightX = Math.cos(listener.yaw);
  const rightZ = -Math.sin(listener.yaw);
  const forwardX = -Math.sin(listener.yaw);
  const forwardZ = -Math.cos(listener.yaw);
  // Close to the head a sound wraps round to both ears; overhead it belongs to neither.
  const pan = clampNumber((dx * rightX + dz * rightZ) / distance, -1, 1) * MAX_PAN * Math.min(1, distance / 1.2);
  const behind = clampNumber(-(dx * forwardX + dz * forwardZ) / distance, 0, 1);
  const near = Math.max(0, distance - 1);
  // Inverse-power rolloff tapered to exactly zero at the cut-off distance.
  const rolloff = 1 / (1 + Math.pow(near / SPATIAL_REFERENCE, 1.4));
  const taper = 1 - near / (MAX_SPATIAL_DISTANCE - 1);
  const attenuation = clampNumber(rolloff * taper, 0, 1);
  // Air takes the top off first: each 24 m leaves about a third of it.
  const lowpass = clampNumber(17000 * Math.exp(-distance / 24) * (1 - 0.45 * behind), 900, 18000);
  return { pan, attenuation, distance, lowpass };
}

/** Give off-axis shoes a clearer stereo edge. Soften the scrape behind the head
 * without changing audible range, footfall count or the centre of the sound. */
export function footstepMix(source: AudioPosition, listener: AudioListenerPose): SpatialAudioMix {
  const mix = calculateSpatialAudioMix(source, listener);
  if (!mix.attenuation || !mix.distance) return mix;
  const rear = ((source.x - listener.position.x) * Math.sin(listener.yaw)
    + (source.z - listener.position.z) * Math.cos(listener.yaw)) / mix.distance;
  mix.pan *= 1 + .32 * (1 - Math.abs(mix.pan) / MAX_PAN);
  mix.lowpass = Math.min(mix.lowpass ?? 18000, 16000 / (1 + 3.6 * Math.max(0, rear)));
  return mix;
}

/**
 * Procedural ambience and gameplay cues. Public methods are safe to call in
 * browsers without Web Audio; they become audible only after `unlock()`.
 */
export class GameAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private limiter?: DynamicsCompressorNode;
  private sfxBus?: GainNode;
  private ambienceBus?: GainNode;
  private muffle?: BiquadFilterNode;
  private muffleAmount = 0;
  private readonly layers = new Map<LayerKind, LayerGraph>();
  private readonly fadingLayers = new Set<LayerGraph>();
  private readonly layerTargets: Record<LayerKind, LayerTarget> = {
    channel: { level: 0, variant: 'ward', pitch: 1, brightness: 0 },
    hunger: { level: 0, variant: 'hunger', pitch: 1, brightness: 0 },
    exposed: { level: 0, variant: 'exposed', pitch: 1, brightness: 0 },
    focus: { level: 0, variant: 'focus', pitch: 1, brightness: 0 },
    pain: { level: 0, variant: 'pain', pitch: 1, brightness: 0 },
    warmth: { level: 0, variant: 'warmth', pitch: 1, brightness: 0 },
    bindingHour: { level: 0, variant: 'bindingHour', pitch: 1, brightness: 0 },
    longDark: { level: 0, variant: 'longDark', pitch: 1, brightness: 0 },
    presence: { level: 0, variant: 'presence', pitch: 1, brightness: 0, pan: 0 },
    wind: { level: 0, variant: 'wind', pitch: 1, brightness: 0 },
  };
  /** Wave 3: recent shot start times (context seconds) for the rapid-fire cap; ring buffer. */
  private readonly shotTimes = new Float64Array(16).fill(-Infinity);
  private shotCursor = 0;
  private lastShotTailAt = -Infinity;
  private hushLevel = 0;
  private omenKind: OmenKind | undefined;
  private voiceBus?: GainNode;
  private voiceActivity = 0;
  private lightBalance = 0.5;
  private echoSend?: GainNode;
  private echoActive = false;
  private readonly dirtyLayers = new Set<LayerKind>();
  private echoNodes: AudioNode[] = [];
  private flickerStepLevel: 0 | 1 | 2 | 3 = 0;
  private nextCrackleAt = 0;
  private readonly fires = new Map<string, FireLoop>();
  private readonly fadingFires = new Set<FireLoop>();
  private noiseBuffer?: AudioBuffer;
  private ambient?: AmbientGraph;
  private readonly fadingAmbient = new Set<AmbientGraph>();
  private readonly activeGraphs = new Set<ActiveGraph>();
  private volume = DEFAULT_VOLUME;
  private mutedState = false;
  private ambienceRequested = false;
  private ambienceMap: AmbienceMap = 'research-facility';
  private disposed = false;
  private listener?: AudioListenerPose;
  private heartbeatLevel = 0;
  private nextBeatAt = 0;
  private tensionLevel = 0;
  private nextAmbientEventAt = 0;
  private bank?: SoundBank;
  private room?: ConvolverNode;
  private roomReturn?: GainNode;
  private roomSends: GainNode[] = [];
  private nextBreathAt = 0;
  private pant?: ActiveGraph;
  private nextScoreAt = 0;
  /** The place's last few noises, so that it does not repeat itself. */
  private recentPlace: string[] = [];
  /** Called as the place makes a noise (see soundscape/placeSounds.ts), so the world can show what is heard. */
  onAmbientEvent?: (kind: string) => void;
  /** 1 while the place holds its breath. */
  private lull = 0;
  private nextLullAt = 0;
  private readonly hums = new Map<number, ActiveGraph>();
  private readonly deadLamps = new Set<number>();
  private nextFollowAt = 0;
  private readonly reactions = new Map<string, Reaction>();
  private readonly woundDown = new Map<string, { at: number; position: AudioPosition }>();
  private readonly curves = new Map<number, Float32Array<ArrayBuffer>>();
  private lastLandAt = -Infinity;
  private hand = 1;

  /** Current normalized user volume, before the fixed master gain cap. */
  get volumeLevel(): number { return this.volume; }
  /** Whether output is currently muted. */
  get isMuted(): boolean { return this.mutedState; }
  /** Whether a usable, running Web Audio context is currently available. */
  get isUnlocked(): boolean { return !this.disposed && this.context?.state === 'running'; }
  /** Number of live one-shot voices (diagnostics/tests). */
  get activeVoiceCount(): number { return this.activeGraphs.size; }
  /** Map whose ambience is (or will be) playing. */
  get currentAmbienceMap(): AmbienceMap { return this.ambienceMap; }

  /**
   * Create and resume the audio context. Call this directly inside a trusted
   * click, key, or touch handler; it returns false if that is not possible.
   */
  async unlock(): Promise<boolean> {
    if (this.disposed) return false;

    // Where supported, avoid even constructing an AudioContext outside the
    // browser's transient user-activation window.
    const activation = typeof navigator === 'undefined'
      ? undefined
      : (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
    if (activation && !activation.isActive) return false;

    if (!this.context) {
      const AudioContextConstructor = typeof window === 'undefined' ? undefined : window.AudioContext;
      if (!AudioContextConstructor) return false;
      let context: AudioContext | undefined;
      try {
        context = new AudioContextConstructor();
        const master = context.createGain();
        master.gain.value = 0;
        let output: AudioNode = context.destination;
        if (typeof context.createDynamicsCompressor === 'function') {
          const limiter = context.createDynamicsCompressor();
          // Peak limiter, not a leveller: only stacked stingers reach it.
          limiter.threshold.value = -8;
          limiter.knee.value = 6;
          limiter.ratio.value = 16;
          limiter.attack.value = 0.002;
          limiter.release.value = 0.2;
          limiter.connect(context.destination);
          output = limiter;
          this.limiter = limiter;
        }
        master.connect(output);
        // Blackout "pressure drop": a shared low-pass in front of the master.
        let busOutput: AudioNode = master;
        if (typeof context.createBiquadFilter === 'function') {
          const muffle = context.createBiquadFilter();
          muffle.type = 'lowpass';
          muffle.frequency.value = 20000;
          muffle.Q.value = 0.5;
          muffle.connect(master);
          busOutput = muffle;
          this.muffle = muffle;
        }
        const sfx = context.createGain();
        sfx.gain.value = 1;
        sfx.connect(busOutput);
        const ambience = context.createGain();
        ambience.gain.value = AUDIO_TUNING.ambienceLevel;
        ambience.connect(busOutput);
        // Voice streams (owned by src/voice/**): pre-limiter, not muffled by blackouts.
        const voice = context.createGain();
        voice.gain.value = 1;
        voice.connect(master);
        this.voiceBus = voice;
        // Echo ghost "reverb": a damped feedback delay fed from the effect bus.
        if (typeof context.createDelay === 'function') {
          const send = context.createGain();
          send.gain.value = 0;
          const delay = context.createDelay(1);
          delay.delayTime.value = 0.23;
          const feedback = context.createGain();
          feedback.gain.value = 0.48;
          const damp = context.createBiquadFilter();
          damp.type = 'lowpass'; damp.frequency.value = 1800; damp.Q.value = 0.5;
          sfx.connect(send); ambience.connect(send);
          send.connect(delay); delay.connect(damp); damp.connect(feedback); feedback.connect(delay);
          damp.connect(busOutput);
          this.echoSend = send;
          this.echoNodes = [send, delay, feedback, damp];
        }
        // The room: one convolver per map, fed by three sends so distance changes the dry/wet balance.
        if (typeof context.createConvolver === 'function') {
          const room = context.createConvolver();
          const wet = context.createGain();
          wet.gain.value = 0;
          room.connect(wet); wet.connect(busOutput);
          this.roomSends = AUDIO_TUNING.roomSends.map((level) => {
            const send = context!.createGain();
            send.gain.value = level;
            send.connect(room);
            return send;
          });
          this.room = room;
          this.roomReturn = wet;
        }
        this.context = context;
        this.bank = new SoundBank(context, (key) => this.onClipReady(key));
        this.bank.warm(this.ambienceMap, Object.keys(ROOM_ACOUSTICS) as SoundPlace[]);
        void this.bank.loadRecordings();
        this.applyRoom();
        this.master = master;
        this.sfxBus = sfx;
        this.ambienceBus = ambience;
        this.updateMasterGain(0);
      } catch {
        if (context && context.state !== 'closed') void context.close().catch(() => undefined);
        this.limiter = undefined;
        return false;
      }
    }

    try {
      if (this.context.state !== 'running') await this.context.resume();
      if (this.context.state !== 'running') return false;
      this.updateMasterGain(0.04);
      if (this.ambienceRequested) this.startAmbientGraph();
      for (const kind of Object.keys(this.layerTargets) as LayerKind[]) this.dirtyLayers.add(kind);
      this.syncLayers();
      this.applyMuffle(0.05);
      this.applyAmbienceLevel(0.05);
      this.applyEcho(0.05);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Start the layered ambient bed for a map (default: the last requested map);
   * safe to call repeatedly. Switching maps crossfades.
   */
  startAmbience(mapId?: MapId): void {
    this.ambienceRequested = true;
    if (mapId) this.setAmbienceMap(mapId);
    if (this.context?.state === 'running') this.startAmbientGraph();
  }

  /** Select the ambience map; crossfades if ambience is already playing. */
  setAmbienceMap(map: MapId): void {
    if (!isMapId(map)) return;
    const mapId: SoundPlace = map;
    if (mapId === this.ambienceMap) return;
    this.ambienceMap = mapId;
    this.clearPlace();
    this.applyRoom();
    if (this.ambient && !this.ambient.stopping) {
      this.fadeAmbient(this.ambient, 1.6);
      this.ambient = undefined;
      if (this.ambienceRequested && this.context?.state === 'running') this.startAmbientGraph();
    }
  }

  /** Fade out and stop the persistent ambience graph and all in-flight one-shots. */
  stopAmbience(): void {
    this.ambienceRequested = false;
    this.setHeartbeat(0);
    this.tensionLevel = 0;
    if (this.ambient && !this.ambient.stopping) this.fadeAmbient(this.ambient, 1.1);

    // A room leave should silence in-flight effects too, but retain the context
    // so the same GameAudio instance can unlock and play again after rejoining.
    this.clearPlace();
    for (const active of [...this.activeGraphs]) this.release(active, 0.03);
    this.setChannel(undefined);
    this.setHunger(0, false);
    this.setExposed(false);
    this.setFocus(false, false);
    this.setPain(0);
    this.setMuffle(0);
    this.setBindingHour(false);
    this.setLongDark(false);
    this.setEcho(false);
    this.setPresence(0, 0);
    this.setLightBalance(undefined);
    this.setFlicker(0);
    this.setFireSources([]);
    this.setOmen(undefined);
  }

  /** Set the user volume (0–1); master = `MASTER_CAP × volume^VOLUME_CURVE`. */
  setVolume(value: number): void {
    if (!Number.isFinite(value)) return;
    this.volume = clampNumber(value, 0, 1);
    this.updateMasterGain(0.035);
  }

  /** Mute/unmute without discarding the selected volume. */
  setMuted(muted: boolean): void {
    this.mutedState = muted;
    this.updateMasterGain(0.035);
  }

  /** Toggle mute and return the new muted state. */
  toggleMute(): boolean {
    this.setMuted(!this.mutedState);
    return this.mutedState;
  }

  /** Listener pose used for positional cues when no explicit listener is passed. */
  setListener(pose: AudioListenerPose | undefined): void {
    if (!pose) { this.listener = undefined; return; }
    if (![pose.position.x, pose.position.y, pose.position.z, pose.yaw].every(Number.isFinite)) return;
    this.listener = { position: { ...pose.position }, yaw: pose.yaw };
  }

  /** Local pulse and breath intensity. Zero clears the cadence before the next scare. */
  setHeartbeat(intensity: number): void {
    this.heartbeatLevel = Number.isFinite(intensity) ? clampNumber(intensity, 0, 1) : 0;
    if (this.heartbeatLevel < AUDIO_TUNING.heartbeatMin) this.nextBeatAt = 0;
    if (this.heartbeatLevel < AUDIO_TUNING.breathFrom) {
      this.nextBreathAt = 0;
      if (this.pant && this.activeGraphs.has(this.pant)) this.release(this.pant, 0.18);
      this.pant = undefined;
    }
  }

  /** Ambient dread layer 0–1 (dissonant beating drone mixed into the bed). */
  setTension(level: number): void {
    const next = Number.isFinite(level) ? clampNumber(level, 0, 1) : 0;
    if (next === this.tensionLevel || (Math.abs(next - this.tensionLevel) < 0.01 && next !== 0)) return;
    this.tensionLevel = next;
    const context = this.context;
    const tension = this.ambient?.tension;
    if (!context || !tension) return;
    try { tension.gain.setTargetAtTime(next * next * AUDIO_TUNING.tensionMax, context.currentTime, 0.4); } catch { /* closing */ }
  }

  /** Per-frame scheduler for the heartbeat and sparse ambient events. Cheap when idle. */
  update(): void {
    if (!this.canPlay()) return;
    const context = this.context!;
    const now = context.currentTime;
    if(this.silenceUntil && now>=this.silenceUntil){this.silenceUntil=0; this.applyAmbienceLevel(.47);}
    if (this.dirtyLayers.size) this.syncLayers();
    const step = this.flickerStepLevel;
    if (step > 0) {
      if (this.nextCrackleAt === 0 || this.nextCrackleAt < now - 1) this.nextCrackleAt = now + 0.02;
      if (this.nextCrackleAt - now < 0.1) {
        this.crackle(step as 1 | 2 | 3, Math.max(0, this.nextCrackleAt - now));
        this.nextCrackleAt += AUDIO_TUNING.flickerInterval[step] * this.randomBetween(0.6, 1.4);
      }
    } else this.nextCrackleAt = 0;

    const level = this.heartbeatLevel;
    if (level >= AUDIO_TUNING.heartbeatMin) {
      if (this.nextBeatAt < now) this.nextBeatAt = now + 0.03;
      if (this.nextBeatAt - now < 0.12) {
        this.heartbeat(level, this.nextBeatAt - now);
        const interval = AUDIO_TUNING.heartbeatSlow + (AUDIO_TUNING.heartbeatFast - AUDIO_TUNING.heartbeatSlow) * level;
        this.nextBeatAt += interval;
      }
    } else this.nextBeatAt = 0;

    if (level >= AUDIO_TUNING.breathFrom) {
      const fear = (level - AUDIO_TUNING.breathFrom) / (1 - AUDIO_TUNING.breathFrom);
      // Leave the first beat clear, then shorten the rest between full breaths as panic rises.
      if (this.nextBreathAt === 0) this.nextBreathAt = now + 0.44;
      else if (now >= this.nextBreathAt) {
        const rate = (0.86 + 0.33 * fear) * this.vary(0.035);
        const gain = AUDIO_TUNING.breathGain * (0.42 + 0.58 * fear);
        this.pant = this.playClip('pant', { gain, rate, bus: 'dry' });
        this.nextBreathAt = now + 1.36 / rate + (0.86 - 0.7 * fear) * this.vary(0.18);
      }
    } else this.nextBreathAt = 0;

    if (now >= this.nextFollowAt) { this.nextFollowAt = now + 0.08; this.follow(now); }
    this.updateReactions(now);

    if (this.ambient && !this.ambient.stopping && !this.silenceUntil) {
      if (this.nextLullAt === 0) this.nextLullAt = now + this.randomBetween(...AUDIO_TUNING.lullEvery);
      else if (now >= this.nextLullAt) {
        this.lull = this.lull ? 0 : 1;
        this.nextLullAt = now + (this.lull ? this.randomBetween(...AUDIO_TUNING.lullLength) : this.randomBetween(...AUDIO_TUNING.lullEvery));
        this.applyAmbienceLevel(this.lull ? 1.6 : 2.4);
        // Silence, then one small sound somewhere, then the night again.
        this.nextAmbientEventAt = this.lull ? Infinity : now + this.randomBetween(0.6, 2.5);
        this.nextScoreAt = Math.max(this.nextScoreAt, this.lull ? this.nextLullAt + 4 : now);
      }
      if (this.nextAmbientEventAt === 0) this.nextAmbientEventAt = now + this.randomBetween(4, 9);
      else if (now >= this.nextAmbientEventAt) {
        this.placeNoise();
        this.nextAmbientEventAt = now + AUDIO_TUNING.ambientEventMin + (AUDIO_TUNING.ambientEventMax - AUDIO_TUNING.ambientEventMin) * Math.pow(Math.random(), 1.8);
      }
      if (this.nextScoreAt === 0) this.nextScoreAt = now + this.randomBetween(5, 10);
      else if (now >= this.nextScoreAt) {
        this.scoreNote(this.ambient.mapId);
        const gap = AUDIO_TUNING.scoreCalm + (AUDIO_TUNING.scoreTense - AUDIO_TUNING.scoreCalm) * this.tensionLevel;
        this.nextScoreAt = now + gap * this.randomBetween(0.7, 1.3);
      }
    }
  }

  /** Play one of the named gameplay cues, optionally positioned in the world. */
  playCue(cue: AudioCue, position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    this.playCueWithMix(cue, spatial);
  }

  private playCueWithMix(cue: AudioCue, spatial?: SpatialAudioMix): void {
    switch (cue) {
      case 'danger':
        this.playClip('sting', { gain: 0.3, spatial });
        this.playClip('growl', { gain: 0.16, delay: 0.1, spatial });
        break;
      case 'whisper':
        this.playClip('whisper', { gain: 0.26, spatial });
        this.playClip('whisper', { gain: 0.12, rate: 0.82, delay: 0.35, spatial });
        break;
      case 'attack':
        this.playClip('attack', { gain: 0.4, spatial });
        break;
      case 'flare':
        this.playClip('flare', { gain: 0.46, rate: 1, spatial });
        this.playClip('boom', { gain: 0.1, length: 0.7, spatial });
        break;
      case 'pickup':
        this.pickup();
        break;
      case 'roundStart':
        this.playClip('braam', { gain: 0.5, rate: 1 });
        this.playClip('spiritBell', { gain: 0.07, rate: 0.84, delay: 0.08 });
        this.playClip('creakDoor', { gain: 0.07, delay: 1.5 });
        break;
      case 'roundEnd':
        this.playClip('choirDark', { gain: 0.24, rate: 1 });
        this.playClip('boom', { gain: 0.4, delay: 1.1 });
        break;
      case 'roundRestart':
        this.playClip('riser', { gain: 0.14, rate: 1.4 });
        this.playTone({ frequency: 220, duration: 0.3, gain: 0.08, attack: 0.012, delay: 1.2 });
        break;
      case 'reveal':
        // It hits at once: a scare that builds up first is only a warning.
        this.playClip('roar', { gain: 0.56, spatial });
        this.playClip('boom', { gain: 0.3, spatial });
        break;
      case 'marked':
        this.playClip('scald', { gain: 0.3, spatial });
        break;
      case 'incapacitated':
        this.playClip('hit', { gain: 0.42, rate: 0.85 });
        this.playClip('bodyFall', { gain: 0.42, delay: 0.16 });
        this.playClip('moan', { gain: 0.19, delay: 0.74, rate: 0.9 });
        this.playClip('boom', { gain: 0.28, delay: 0.2 });
        this.playTone({ frequency: 3100, duration: 3.5, gain: 0.018, attack: 0.3, bus: 'dry' });
        break;
      case 'remoteIncapacitated':
        this.playClip('hit', { gain: 0.5, spatial });
        this.playClip('bodyFall', { gain: 0.42, delay: 0.14, spatial });
        break;
      case 'hit':
        this.playClip('hit', { gain: 0.6, spatial });
        break;
      case 'throw':
        this.playClip('cloth', { gain: 0.5, rate: 1.1, spatial });
        break;
      case 'disturb':
        this.playClip('clatter', { gain: 0.3, rate: 0.85, spatial });
        this.playClip('slam', { gain: 0.12, delay: 0.06, spatial });
        this.playClip('creakFloor', { gain: 0.14, delay: 0.3, spatial });
        break;
      case 'motion':
        this.playClip('blip', { gain: 0.12, rate: 1, bus: 'dry' });
        break;
      case 'flashlight':
        this.playClip('click', { gain: 0.16 });
        break;
      case 'wardLit':
        // A choir that arrives with the flame: hope, in a place that has not earned it.
        this.playClip('ignite', { gain: 0.3, rate: 0.85 });
        this.playClip('choirHope', { gain: 0.26, rate: 1, delay: 0.1 });
        this.playClip('bell', { gain: 0.16, rate: 1.496 });
        break;
      case 'wardPulse':
        this.playTone({ frequency: 110, duration: 0.55, gain: 0.13, attack: 0.05, endFrequency: 104, spatial });
        this.playTone({ frequency: 220, duration: 0.45, gain: 0.05, type: 'triangle', attack: 0.06, spatial });
        this.playClip('ignite', { gain: 0.08, rate: 1.25, length: 0.5, spatial });
        break;
      case 'revive':
        this.playClip('gasp', { gain: 0.2, rate: 1.08, spatial });
        this.playTone({ frequency: 261.6, duration: 1.4, gain: 0.06, attack: 0.15, delay: 0.15, spatial });
        this.playTone({ frequency: 392, duration: 1.3, gain: 0.045, attack: 0.2, delay: 0.25, spatial });
        break;
      case 'blackout':
        this.playClip('powerDown', { gain: 0.6, rate: 1 });
        this.playClip('boom', { gain: 0.34, delay: 0.03 });
        this.playClip('arc', { gain: 0.14, delay: 0.12 });
        break;
      case 'blackoutDistant':
        this.playClip('arc', { gain: 0.24, spatial });
        this.playClip('slam', { gain: 0.2, delay: 0.25, spatial });
        break;
      case 'blackoutCast':
        this.playClip('powerDown', { gain: 0.6, rate: 0.94 });
        this.playClip('boom', { gain: 0.36 });
        this.playClip('growl', { gain: 0.12, delay: 0.35 });
        break;
      case 'decoyCast':
        // Your own proof of the lie: two footsteps leaving you, going nowhere.
        this.playClip('cloth', { gain: 0.12, rate: 0.8 });
        this.playClip('stepConcrete', { gain: 0.2, delay: 0.14, lowpass: 2600 });
        this.playClip('stepConcrete', { gain: 0.12, delay: 0.5, lowpass: 1600 });
        break;
      case 'motionClear':
        this.playClip('click', { gain: 0.1, rate: 0.8, bus: 'dry' });
        this.playClip('click', { gain: 0.07, rate: 0.7, delay: 0.16, bus: 'dry' });
        break;
      case 'exposedHiss':
        this.playClip('scald', { gain: 0.36 });
        break;
      case 'exposeSting':
        this.playClip('sizzle', { gain: 0.16 });
        this.playClip('sizzle', { gain: 0.1, delay: 0.14 });
        break;
      case 'empowered':
        this.playClip('growl', { gain: 0.4 });
        this.playClip('boom', { gain: 0.22, delay: 0.25 });
        break;
      case 'batteryLow':
        this.playClip('arc', { gain: 0.05, bus: 'dry' });
        break;
      case 'batteryDead':
        this.playClip('click', { gain: 0.16, rate: 0.85 });
        this.playClip('arc', { gain: 0.05, delay: 0.03, bus: 'dry' });
        break;
      case 'roundWinHumans':
        this.playClip('choirHour', { gain: 0.28, rate: 1 });
        this.playClip('bell', { gain: 0.22, rate: 0.89 });
        this.playClip('bell', { gain: 0.16, rate: 1.335, delay: 0.7 });
        this.playClip('ignite', { gain: 0.16 });
        break;
      case 'roundWinEntity':
        this.playClip('choirDark', { gain: 0.32, rate: 0.75 });
        this.playClip('growl', { gain: 0.34, delay: 0.4 });
        this.playClip('boom', { gain: 0.36 });
        break;
      case 'veilSizzle':
        this.playClip('sizzle', { gain: 0.2, spatial });
        break;
      case 'unveiled':
        this.playClip('shriek', { gain: 0.42 });
        break;
      case 'bindSeal':
        this.playClip('boom', { gain: 0.5, rate: 0.85 });
        this.playClip('bell', { gain: 0.28, rate: 0.56, delay: 0.05 });
        this.playClip('choirDark', { gain: 0.12, delay: 0.2 });
        break;
      case 'snuff':
        this.playClip('snuff', { gain: 0.42 });
        this.playClip('whisper', { gain: 0.1, rate: 0.75, delay: 0.5 });
        break;
      case 'snuffDistant':
        this.playClip('boom', { gain: 0.2, length: 1.6, spatial });
        this.playClip('snuff', { gain: 0.16, spatial });
        break;
      case 'bindingHour':
        this.playClip('choirHour', { gain: 0.34, rate: 1 });
        this.playClip('bell', { gain: 0.26, rate: 0.89 });
        this.playClip('riser', { gain: 0.08 });
        break;
      case 'longDark':
        this.playClip('powerDown', { gain: 0.34, rate: 0.7 });
        this.playClip('boom', { gain: 0.44, rate: 0.75, delay: 0.2 });
        this.playClip('choirDark', { gain: 0.16, rate: 0.8, delay: 0.5 });
        break;
      case 'clockTick':
        this.playClip('click', { gain: 0.14, rate: 0.62 });
        this.playTone({ frequency: 90, duration: 0.12, gain: 0.08, attack: 0.003, endFrequency: 60 });
        break;
      case 'pingBell':
        this.playClip('spiritBell', { gain: 0.24, rate: 1, spatial });
        break;
      case 'pingCast':
        this.playClip('spiritBell', { gain: 0.09, rate: 1.7 });
        break;
      case 'lanternTake':
        this.playClip('ignite', { gain: 0.32, rate: 1.1, spatial });
        break;
      case 'lanternPlace':
        this.playClip('ignite', { gain: 0.22, rate: 0.8, spatial });
        for (const [f, gain] of [[196, 0.05], [246.9, 0.04], [293.7, 0.035]] as const) this.playTone({ frequency: f, duration: 2.2, gain, type: 'triangle', attack: 0.5, spatial });
        break;
      case 'gutter':
        this.playClip('snuff', { gain: 0.14, rate: 1.4, spatial });
        break;
      case 'roundLose':
        this.playClip('sting', { gain: 0.26, rate: 0.7 });
        this.playClip('choirDark', { gain: 0.24, rate: 0.85, delay: 0.2 });
        this.playClip('boom', { gain: 0.36, delay: 0.9 });
        break;
    }
  }

  /** Convenience cue for a threat becoming salient. */
  danger(): void { this.playCue('danger'); }
  /** Convenience cue for an uncanny whisper. */
  whisper(position?: AudioPosition): void { this.playCue('whisper', position); }
  /** Convenience cue for an entity attack swipe. */
  attack(position?: AudioPosition): void { this.playCue('attack', position); }
  /** Convenience cue for a flare launch. */
  flare(position?: AudioPosition): void { this.playCue('flare', position); }
  /** Convenience cue for successfully collecting a prop. */
  /** Taking hold of a thing: a sleeve, then hands closing on wood, glass or metal. */
  pickup(kind?: ImpactKind | string): void {
    if (!this.canPlay()) return;
    this.playClip('cloth', { gain: 0.2, rate: this.vary(0.06), bus: 'dry' });
    if (kind === 'bottle') this.playClip('glass', { gain: 0.07, rate: 1.25 * this.vary(0.05), delay: 0.07, length: 0.16, bus: 'dry' });
    else if (kind === 'barrier' || kind === 'case') this.playClip('clang', { gain: 0.06, rate: 1.2 * this.vary(0.05), delay: 0.07, length: 0.2, bus: 'dry' });
    else this.playClip('thudWood', { gain: 0.15, rate: 1.15 * this.vary(0.06), delay: 0.07, length: 0.25, bus: 'dry' });
  }
  /** Entity manifestation surge. */
  reveal(position?: AudioPosition): void { this.playCue('reveal', position); }
  /** Local entity marked by a flare. */
  marked(position?: AudioPosition): void { this.playCue('marked', position); }
  /** Incapacitation: local (full-screen) or a positioned remote player. */
  incapacitated(position?: AudioPosition): void { this.playCue(position ? 'remoteIncapacitated' : 'incapacitated', position); }
  /** Damage taken / heard. */
  hit(position?: AudioPosition): void { this.playCue('hit', position); }
  /**
   * Somebody cries out. `voice` (0..1, fixed per player) is how deep they sound, so friends can be
   * told apart. Without a position it is your own mouth: closer, and never panned.
   */
  hurt(role: AudioRole, damage: number, position?: AudioPosition, voice = 0.5): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    const hard = clampNumber(damage / 45, 0, 1);
    if (role === 'entity') this.playClip('beastHurt', { gain: 0.34 + 0.16 * hard, rate: (1.1 - 0.2 * hard) * this.vary(0.06), spatial });
    else {
      // Let the initial impact through before the survivor's voice.
      const rate = (0.88 + 0.26 * clampNumber(voice, 0, 1)) * this.vary(0.04);
      this.playClip(damage >= 45 ? 'painCry' : 'grunt', { gain: 0.52 + 0.15 * hard, rate, delay: 0.075, spatial });
    }
  }

  door(state: string, position: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (state === 'x') {
      this.playClip('branch', {gain:0.6,rate:0.75,spatial});
      this.playClip('slam', {gain:0.44,rate:0.88,delay:0.04,spatial});
      this.playClip('clatter', {gain:0.32,delay:0.23,spatial});
    } else {
      this.playClip('creakDoor', {gain:0.34,rate:1.34,length:0.52,spatial});
      this.playClip('slam', {gain:state==='c'?0.42:0.2,delay:0.27,spatial});
    }
  }

  /** Someone lying wounded. */
  moan(position?: AudioPosition, voice = 0.5): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    this.playClip('moan', { gain: 0.3, rate: (0.86 + 0.24 * clampNumber(voice, 0, 1)) * this.vary(0.05), spatial });
  }

  /** Your own shot or claws went in. Only the one who dealt it hears this. */
  landed(damage: number): void {
    if (!this.canPlay()) return;
    const hard = clampNumber(damage / 45, 0, 1);
    this.playClip('flesh', { gain: 0.3 + 0.2 * hard, rate: (1.12 - 0.24 * hard) * this.vary(0.05), bus: 'dry' });
    if (hard > 0.5) this.playClip('hit', { gain: 0.3 * hard, rate: 0.8, bus: 'dry' });
  }

  private flights=new Map<string,{position:AudioPosition; sound:ActiveGraph}>();

  /** Sound follows server positions, including a throw that reverses against a nearby wall. */
  launchProp(prop:Extract<ServerMessage,{type:'propThrow'}>, local:boolean) {
    if(!this.canPlay())return;
    const position={...prop.position};
    const spatial=this.spatialFor(position);
    const speed=Math.min(1,Math.hypot(prop.velocity.x,prop.velocity.z)/10);
    const [rate,weight,texture]:[number,number,SampleName]=({
      bottle:[1.22,.19,'tink'], chair:[.87,.34,'creakFloor'], crate:[.74,.37,'thudWood'],
      barrier:[.63,.42,'groanMetal'], case:[.96,.3,'bolt'],
    } satisfies Record<ImpactKind,[number,number,SampleName]>)[prop.kind];
    this.playClip('cloth',{gain:local?.24:.13,rate:1.02+speed*.19,length:.29,spatial:local?undefined:spatial});
    this.playClip(texture,{gain:weight*.47,rate:rate*this.vary(.08),delay:.046,length:.28,spatial});
    this.endFlight(prop.propId);
    const sound=this.playClip('airCut',{gain:weight*(.72+speed*.42),rate:rate+.1*speed,
      rateTo:rate*.67,glide:.42,spatial,length:.62});
    if(sound)this.flights.set(prop.propId,{position,sound});
  }
  private endFlight(id:string) {
    const flight=this.flights.get(id);
    if(flight && this.activeGraphs.has(flight.sound))this.release(flight.sound,.045);
    this.flights.delete(id);
  }
  trackThrows(props:readonly PropState[]) {
    for(const [id,flight] of this.flights){
      const prop=props.find(p=>p.id===id);
      if(!this.activeGraphs.has(flight.sound)||!prop||prop.carrierId||(!prop.velocity.x&&!prop.velocity.z&&!prop.velocity.y))this.endFlight(id);
      else Object.assign(flight.position,prop.position);
    }
  }

  /** Prop thrown. */
  throwProp(position?: AudioPosition): void { this.playCue('throw', position); }

  /** Prop landing; loudness scales with impact speed (m/s), timbre with prop kind. */
  impact(kind: ImpactKind | string, speed: number, position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    const s = clampNumber(Number.isFinite(speed) ? speed / 8 : 0.5, 0.2, 1);
    const clip: SampleName = kind === 'bottle' ? 'glass' : kind === 'chair' ? 'clatter' : kind === 'barrier' || kind === 'case' ? 'clang' : 'thudWood';
    // Harder landings are brighter as well as louder, with the weight of the thing under them.
    const far = this.carrying(spatial);
    this.playClip(clip, { gain: 0.72 * s, rate: (0.86 + 0.2 * s) * this.vary(0.06), spatial: far });
    if(s <= .38)return;
    // A short second contact suggests weight and shape. Only the shatter event breaks glass.
    const settle = (name:SampleName,gain:number,rate:number,delay:number,length:number)=>
      this.playClip(name,{gain:gain*s,rate:rate*this.vary(.065),delay:delay*this.vary(.14),length,spatial:far});
    if(kind==='chair'){settle('thudWood',.32,.78,.021,.34);settle('clatter',.17,1.17,.16,.34);}
    if(kind==='crate'){settle('creakFloor',.24,.73,.04,.45);settle('thudWood',.16,1.18,.13,.23);}
    if(kind==='barrier'){settle('thudWood',.37,.57,.01,.46);settle('groanMetal',.17,.81,.09,.68);}
    if(kind==='case'){settle('thudWood',.31,.88,.01,.28);settle('bolt',.16,1.3,.14,.25);}
    if(kind==='bottle')settle('tink',.12,1.22,.14,.36);
  }

  /** A thrown bottle bursting: heard clearly across a hall. */
  shatter(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    this.playClip('shatter', { gain: 0.78, rate: this.vary(0.07), spatial: this.carrying(spatial) });
    this.playClip('tink',{gain:.18,rate:1.28,delay:.24,spatial});
    this.playClip('glass',{gain:.085,rate:.89,delay:.48,length:.42,spatial});
  }

  /** A crash is heard further off than a footstep. */
  private carrying(spatial: SpatialAudioMix | undefined): SpatialAudioMix | undefined {
    return spatial && { ...spatial, attenuation: Math.pow(spatial.attenuation, 0.65), follow: () => this.carrying(spatial.follow?.()) };
  }

  /** Convenience cue for a round start, end, or in-place restart. */
  roundTransition(transition: RoundTransition): void {
    this.playCue(transition === 'start' ? 'roundStart' : transition === 'end' ? 'roundEnd' : 'roundRestart');
  }

  /** Existing-client-compatible short UI tick. */
  ui(): void {
    if (this.canPlay()) this.playClip('click', { gain: 0.07, rate: 0.85, bus: 'dry' });
  }

  /**
   * Footsteps varying by role, sprint and crouch. Compatible with the original
   * `footstep(role)` call; pass `position` for a remote player's steps.
   */
  footstep(role: AudioRole, options: FootstepOptions = {}, listener?: AudioListenerPose): void {
    if (!this.canPlay()) return;
    const pose = listener ?? this.listener;
    const spatial = options.position && pose ? this.place(options.position, pose, true) : undefined;
    if (options.position && !spatial) return;
    if (spatial?.attenuation === 0) return;
    const level = clampNumber((options.gain ?? 1) * AUDIO_TUNING.footstepGain, 0, 1.5)
      * (options.crouch ? 0.45 : options.sprint ? 1.05 : 0.75) * (options.position ? AUDIO_TUNING.remoteFootstepGain : 1) * (1 - this.hushLevel);
    if (level < 0.01) return;
    // A landing is the step that ends a jump: never a step on top of it.
    if (!options.position && this.context!.currentTime - this.lastLandAt < 0.16) return;
    const d = clampNumber(Number.isFinite(options.delay) ? options.delay! : 0, 0, 2.9);
    const at = options.position ?? pose?.position;
    const on: Footing = at ? footingAt(this.ambienceMap, at.x, at.z, options.position ? options.position.y : options.feet) : 'concrete';
    const v = role === 'entity' ? { ...PADS[on], clip: 'stepEntity' as const } : SHOES[on];
    // No two feet fall alike, but every step is exactly one sound, and the room may not throw it back as a second.
    this.playClip(v.clip, {
      gain: (role === 'entity' ? 0.27 : options.position ? 0.62 : 0.4) * level * v.gain * this.randomBetween(0.88, 1.06), delay: d, spatial, room: 0,
      rate: v.rate * (options.crouch ? 0.9 : options.sprint ? 1.06 : 1) * this.vary(0.05), filters: v.filters,
      lowpass: options.crouch ? 1500 : options.sprint ? undefined : 7000,
    });
  }

  /** Coming down from a jump or a ledge: the same foot on the same floor, only heavier. `speed` in m/s. */
  land(role: AudioRole, speed: number, position?: AudioPosition, feet?: number): void {
    if (!this.canPlay() || !Number.isFinite(speed) || speed < 2) return;
    const spatial = this.spatialFor(position), at = position ?? this.listener?.position;
    if (spatial?.attenuation === 0) return;
    const on: Footing = at ? footingAt(this.ambienceMap, at.x, at.z, position ? position.y : feet) : 'concrete';
    const v = role === 'entity' ? { ...PADS[on], clip: 'stepEntity' as const } : SHOES[on], hard = clampNumber((speed - 2) / 8, 0, 1);
    if (!position) this.lastLandAt = this.context!.currentTime;
    this.playClip(v.clip, {
      gain: (role === 'entity' ? 0.34 : 0.5) * v.gain * (0.75 + 0.55 * hard) * (1 - this.hushLevel), spatial, room: 0,
      rate: v.rate * (0.9 - 0.14 * hard) * this.vary(0.04), filters: [...v.filters, ['lowshelf', 180, undefined, 3 + 3 * hard]],
    });
  }

  /**
   * A short walk of ordinary human footsteps around `position`. This is the
   * single code path for both real 'footsteps' noises and entity 'decoy'
   * noises, so a decoy is acoustically identical to a real human walking.
   */
  footstepTrail(position: AudioPosition, steps = AUDIO_TUNING.footstepTrailSteps, listener?: AudioListenerPose): void {
    if (!this.canPlay()) return;
    const pose = listener ?? this.listener;
    if (!pose || ![position?.x, position?.y, position?.z].every(Number.isFinite)) {
      if (!position) this.footstep('human');
      return;
    }
    const count = clampNumber(Math.round(Number.isFinite(steps) ? steps : AUDIO_TUNING.footstepTrailSteps), 1, 6);
    const heading = Math.random() * Math.PI * 2;
    const dx = Math.cos(heading) * AUDIO_TUNING.footstepTrailStride;
    const dz = Math.sin(heading) * AUDIO_TUNING.footstepTrailStride;
    for (let i = 0; i < count; i++) {
      const offset = i - (count - 1) / 2;
      const delay = i * AUDIO_TUNING.footstepTrailInterval * this.vary(0.06);
      this.footstep('human', { position: { x: position.x + dx * offset, y: position.y, z: position.z + dz * offset }, delay }, pose);
    }
  }

  /**
   * Ward-channel pulse at a world position. With `emphasis` (the entity is
   * listening) the pulse is pulled within audible range and floored so it is
   * always clearly heard, while keeping its direction.
   */
  wardPulse(position: AudioPosition, emphasis = false, listener?: AudioListenerPose): void {
    if (!this.canPlay()) return;
    const pose = listener ?? this.listener;
    if (!pose) { this.playCueWithMix('wardPulse'); return; }
    if (![position?.x, position?.y, position?.z].every(Number.isFinite)) return;
    const mix = emphasis
      ? this.mapWideMix(position, pose, AUDIO_TUNING.wardPulseEntityFloor, AUDIO_TUNING.wardPulseEntityGain)
      : this.place(position, pose);
    if (!mix || mix.attenuation === 0) return;
    this.playCueWithMix('wardPulse', mix);
  }

  /** Spatial mix that keeps direction but is pulled within range and floored (map-wide audibility). */
  private mapWideMix(position: AudioPosition, pose: AudioListenerPose, floor: number, gain: number): SpatialAudioMix | undefined {
    if (![position?.x, position?.y, position?.z].every(Number.isFinite)) return undefined;
    let source = position;
    const dx = position.x - pose.position.x, dy = position.y - pose.position.y, dz = position.z - pose.position.z;
    const distance = Math.hypot(dx, dy, dz);
    const max = MAX_SPATIAL_DISTANCE - 2;
    if (distance > max) source = { x: pose.position.x + dx / distance * max, y: pose.position.y + dy / distance * max, z: pose.position.z + dz / distance * max };
    const mix = calculateSpatialAudioMix(source, pose);
    mix.attenuation = clampNumber(Math.max(mix.attenuation, floor) * gain, 0, 1.5);
    this.occlude(mix, position, pose, false);
    mix.follow = () => this.listener && this.mapWideMix(position, this.listener, floor, gain);
    return mix;
  }

  private applyAmbienceLevel(seconds: number): void {
    const context = this.context;
    const bus = this.ambienceBus;
    if (!context || !bus || context.state === 'closed') return;
    const level = (this.silenceUntil ? 0 : 1) * AUDIO_TUNING.ambienceLevel * (1 + AUDIO_TUNING.darkAmbienceBoost * (1 - this.lightBalance) - AUDIO_TUNING.darkAmbienceBoost * 0.5)
      * (1 - AUDIO_TUNING.voiceDuck * this.voiceActivity) * (1 - AUDIO_TUNING.hushDuck * this.hushLevel) * (1 - AUDIO_TUNING.lullDuck * this.lull);
    try { bus.gain.setTargetAtTime(Math.max(0, level), context.currentTime, Math.max(0.01, seconds)); } catch { /* closing */ }
  }

  private applyEcho(seconds: number): void {
    const context = this.context;
    if (!context || !this.echoSend || context.state === 'closed') return;
    try { this.echoSend.gain.setTargetAtTime(this.echoActive ? AUDIO_TUNING.echoWet : 0, context.currentTime, Math.max(0.01, seconds)); } catch { /* closing */ }
  }

  /** Motion-detector result: a directional ping, or the "no motion" blip without a bearing. */
  motionPing(bearing?: MotionBearing): void {
    if (!this.canPlay()) return;
    const mix = motionBearingMix(bearing);
    if (!mix) { this.playCueWithMix('motionClear'); return; }
    const spatial: SpatialAudioMix = { pan: mix.pan, attenuation: mix.gain, distance: 0, lowpass: mix.lowpass };
    // One clear ping from the side the movement is on, then its echo.
    const rate = mix.frequency / 1760;
    this.playClip('blip', { gain: 0.3, rate, spatial, bus: 'dry' });
    this.playClip('blip', { gain: 0.1, rate: rate * 0.75, delay: 0.2, spatial, bus: 'dry' });
  }

  /** Containment stinger; escalates with each point (one toll per point, rising pitch and weight). */
  containment(points: number, goal = 4, delay = 0): void {
    if (!this.canPlay() || !Number.isFinite(points) || points <= 0) return;
    const g = Math.max(1, Number.isFinite(goal) ? goal : 4);
    const n = clampNumber(Math.round(points), 1, 6);
    const weight = clampNumber(n / g, 0, 1);
    const d0 = clampNumber(Number.isFinite(delay) ? delay : 0, 0, 1.5);
    for (let i = 0; i < n; i++) {
      const f = 220 * Math.pow(2, (i * 3) / 12);
      const at = d0 + i * 0.26;
      this.playTone({ frequency: f, duration: 1.5, gain: 0.07 + 0.05 * weight, type: 'triangle', attack: 0.004, delay: at });
      this.playTone({ frequency: f * 2.76, duration: 0.9, gain: 0.02 + 0.015 * weight, attack: 0.004, delay: at });
    }
    this.playTone({ frequency: 55 * (1 + weight * 0.5), duration: 1.6, gain: 0.08 + 0.12 * weight, attack: 0.02, endFrequency: 40, delay: d0 });
    if (n >= g) {
      const end = d0 + n * 0.26;
      for (const [f, gain] of [[261.6, 0.08], [329.6, 0.06], [392, 0.06], [523.3, 0.05]] as const) {
        this.playTone({ frequency: f, duration: 2.8, gain, type: 'triangle', attack: 0.3, delay: end });
      }
    }
  }

  /** Local player revived: a deep in-breath, a long exhale, then a warm relief chord. Remote: spatial relief tone. */
  reviveRelief(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    if (position) { this.playCue('revive', position); return; }
    this.playClip('gasp', { gain: 0.26, bus: 'dry' });
    this.playClip('breath', { gain: 0.16, delay: 0.9, bus: 'dry' });
    for (const [f, gain] of [[196, 0.07], [293.7, 0.055], [392, 0.045]] as const) {
      this.playTone({ frequency: f, duration: 2.8, gain, attack: 0.6, delay: 0.9 });
    }
  }

  /**
   * Proximity warning step 0–3 (see feel/proximity.ts): a quiet electrical
   * crackle/buzz from the local flashlight, denser and louder per step.
   * Pair with the world's visual flashlight flicker using the same step.
   */
  setFlicker(step: number): void {
    const s = (Number.isFinite(step) ? clampNumber(Math.round(step), 0, 3) : 0) as 0 | 1 | 2 | 3;
    if (s > this.flickerStepLevel) this.nextCrackleAt = 0;
    this.flickerStepLevel = s;
  }

  /** Current flicker step (diagnostics/tests and visual sync). */
  get flickerStep(): 0 | 1 | 2 | 3 { return this.flickerStepLevel; }

  /**
   * Flames to sonify this frame (call every frame; omitted ids fade out).
   * Each is a crackling fire loop panned/attenuated relative to the listener;
   * the local carrier's is centred and louder. `sputter` (dropped lanterns)
   * accelerates a guttering tremolo and adds pops.
   */
  setFireSources(sources: readonly FireSource[]): void {
    const pose = this.listener;
    const wanted = new Map<string, { source: FireSource; mix: SpatialAudioMix }>();
    if (this.canPlay()) {
      const ranked = sources
        .filter(src => src && typeof src.id === 'string' && [src.position?.x, src.position?.y, src.position?.z].every(Number.isFinite))
        .map(src => ({ source: src, mix: src.local || !pose ? { pan: 0, attenuation: src.local ? 1 : 0.5, distance: 0, lowpass: 18000 } : this.place(src.position, pose) }))
        .filter(entry => entry.mix.attenuation > 0)
        .sort((a, b) => (a.source.local ? -1 : 0) - (b.source.local ? -1 : 0) || a.mix.distance - b.mix.distance)
        .slice(0, AUDIO_TUNING.maxFireLoops);
      for (const entry of ranked) wanted.set(entry.source.id, entry);
    }
    for (const [id, loop] of this.fires) {
      if (!wanted.has(id)) { this.fadeFire(loop); this.fires.delete(id); }
    }
    const context = this.context;
    if (!context || !wanted.size) return;
    const now = context.currentTime;
    for (const [id, { source, mix }] of wanted) {
      let loop = this.fires.get(id);
      if (!loop) {
        loop = this.buildFire();
        if (!loop) continue;
        this.fires.set(id, loop);
      }
      const sputter = clampNumber(Number.isFinite(source.sputter) ? source.sputter! : 0, 0, 1);
      const gain = AUDIO_TUNING.fireGain * (source.local ? 1 : AUDIO_TUNING.fireRemoteScale) * mix.attenuation;
      try {
        loop.output.gain.setTargetAtTime(gain, now, 0.12);
        loop.muffle.frequency.setTargetAtTime(clampNumber(mix.lowpass ?? 18000, 300, 18000), now, 0.12);
        loop.panner?.pan.setTargetAtTime(clampNumber(mix.pan, -1, 1), now, 0.08);
        loop.sputterGain.gain.setTargetAtTime(1 - 0.45 * sputter, now, 0.2);
        loop.sputterDepth.gain.setTargetAtTime(0.45 * sputter, now, 0.2);
        loop.sputterLfo.frequency.setTargetAtTime(1.5 + 9 * sputter, now, 0.3);
      } catch { /* closing */ }
      if (sputter > 0.05 && Math.random() < sputter * 0.07) {
        this.playNoise({ duration: 0.05, gain: 0.05 * mix.attenuation, center: 1800 * this.vary(0.3), q: 1.2, attack: 0.002, spatial: source.local ? undefined : mix });
      }
    }
  }

  /** Number of live fire loops (diagnostics/tests). */
  get activeFireCount(): number { return this.fires.size; }

  /** Round-end music from the local player's perspective (see `roundEndCue`). */
  roundEnd(winner: RoundWinner | undefined, localRole: Role | undefined): void {
    this.playCue(roundEndCue(winner, localRole));
  }

  /**
   * Channel drone for the channeling player: a rising choir for wards (lower
   * and softer for revives). `progress` 0–1 raises pitch by a fifth and level.
   */
  setChannel(kind: ChannelKind | undefined, progress = 0): void {
    const p = Number.isFinite(progress) ? clampNumber(progress, 0, 1) : 0;
    // Snuffing falls (the light chokes); every other channel rises a fifth.
    const pitch = kind === 'snuff' ? Math.pow(2, (-p * 5) / 12) : Math.pow(2, (p * 7) / 12);
    this.setLayerTarget('channel', kind ? 0.35 + 0.65 * p : 0, kind ?? this.layerTargets.channel.variant, pitch, 0);
  }

  /** Entity-only internal hunger drone (silent below 15 % hunger); `empowered` opens the filter. */
  setHunger(hunger: number, empowered: boolean): void {
    const h = Number.isFinite(hunger) ? clampNumber(hunger, 0, 1) : 0;
    const level = h <= 0.15 ? 0 : Math.pow((h - 0.15) / 0.85, 1.5);
    this.setLayerTarget('hunger', empowered ? Math.max(level, 0.85) : level, 'hunger', 1, empowered ? 1 : 0);
  }

  /** Entity-only sustained hiss while caught in a flashlight beam. */
  setExposed(active: boolean): void {
    this.setLayerTarget('exposed', active ? 1 : 0, 'exposed', 1, 0);
  }

  /** Local human focus beam: electric hum/whine; `burning` raises the whine while it burns the entity's veil. */
  setFocus(active: boolean, burning: boolean): void {
    this.setLayerTarget('focus', active ? (burning ? 1 : 0.7) : 0, 'focus', burning ? 1.12 : 1, burning ? 1 : 0);
  }

  /** Entity-only searing pain layer, 0–1 (scaled from the veil burn rate). */
  setPain(level: number): void {
    const l = Number.isFinite(level) ? clampNumber(level, 0, 1) : 0;
    this.setLayerTarget('pain', l < 0.04 ? 0 : 0.3 + 0.7 * l, 'pain', 1, l);
  }

  /** The shared AudioContext (after `unlock()`), for the voice module. */
  getContext(): AudioContext | undefined { return this.disposed ? undefined : this.context; }

  /**
   * Gain node feeding the master (pre-limiter) for proximity voice / mimic
   * streams. Not muffled by blackouts. Undefined until `unlock()` succeeds.
   */
  getVoiceBus(): AudioNode | undefined { return this.disposed ? undefined : this.voiceBus; }

  /** Voice activity 0–1: ducks the ambience bed by up to `voiceDuck` (30 %). */
  setVoiceActivity(level: number): void {
    const next = Number.isFinite(level) ? clampNumber(level, 0, 1) : 0;
    if (Math.abs(next - this.voiceActivity) < 0.02 && !(next === 0 && this.voiceActivity !== 0)) return;
    this.voiceActivity = next;
    this.applyAmbienceLevel(0.12);
  }

  /**
   * Lit-ward balance 0–1 (lit / total). More lit = a warm pad and a quieter bed;
   * darker = no pad and a louder, colder bed (callers also add tension).
   */
  setLightBalance(litFraction: number | undefined): void {
    const neutral = litFraction === undefined || !Number.isFinite(litFraction);
    const next = neutral ? 0.5 : clampNumber(litFraction, 0, 1);
    this.setLayerTarget('warmth', neutral ? 0 : next, 'warmth', 1, next);
    if (Math.abs(next - this.lightBalance) < 0.01) return;
    this.lightBalance = next;
    this.applyAmbienceLevel(1.5);
  }

  /** Binding Hour sustained bed (organ drone). */
  setBindingHour(active: boolean): void { this.setLayerTarget('bindingHour', active ? 1 : 0, 'bindingHour', 1, 0); }

  /** Long Dark heavy sub drone. */
  setLongDark(active: boolean): void { this.setLayerTarget('longDark', active ? 1 : 0, 'longDark', 1, 0); }

  /** Echo state: muffled underwater world with a ghostly feedback-delay tail. */
  setEcho(active: boolean): void {
    if (active === this.echoActive) return;
    this.echoActive = active;
    this.applyMuffle(active ? 0.4 : 0.6);
    this.applyEcho(0.4);
  }

  /** Echo-only: the Unseen as a faint low presence (0–1 level, -1..1 pan). */
  setPresence(level: number, pan: number): void {
    const l = Number.isFinite(level) ? clampNumber(level, 0, 1) : 0;
    const target = this.layerTargets.presence;
    const p = Number.isFinite(pan) ? clampNumber(pan, -1, 1) : 0;
    const panChanged = Math.abs(p - (target.pan ?? 0)) >= 0.05;
    if (panChanged) { target.pan = p; this.dirtyLayers.add('presence'); }
    this.setLayerTarget('presence', l < 0.03 ? 0 : l, 'presence', 1, 0);
    if (panChanged && this.canPlay()) this.syncLayers();
  }

  /** Echo ping toll heard by humans, positioned at the ping location and audible map-wide. */
  pingBell(position: AudioPosition, listener?: AudioListenerPose): void {
    if (!this.canPlay()) return;
    const pose = listener ?? this.listener;
    if (!pose) { this.playCueWithMix('pingBell'); return; }
    const mix = this.mapWideMix(position, pose, AUDIO_TUNING.mapWideFloor, 1);
    if (mix) this.playCueWithMix('pingBell', mix);
  }

  /** Ward snuffed: close choking hiss when near, otherwise a directional map-wide thud. */
  snuffed(position: AudioPosition | undefined, near: boolean, listener?: AudioListenerPose): void {
    if (!this.canPlay()) return;
    const pose = listener ?? this.listener;
    if (near || !position || !pose) { this.playCueWithMix(near || !position ? 'snuff' : 'snuffDistant'); return; }
    const mix = this.mapWideMix(position, pose, AUDIO_TUNING.mapWideFloor, 1);
    if (mix) this.playCueWithMix('snuffDistant', mix);
  }

  /** Blackout pressure drop 0–1: low-passes everything (ambience and effects). */
  setMuffle(amount: number): void {
    const next = Number.isFinite(amount) ? clampNumber(amount, 0, 1) : 0;
    if (Math.abs(next - this.muffleAmount) < 0.02 && !(next === 0 && this.muffleAmount !== 0)) return;
    this.muffleAmount = next;
    this.applyMuffle(next > 0 ? 0.08 : 0.5);
  }

  /** Current muffle amount (diagnostics/tests). */
  get muffleLevel(): number { return this.muffleAmount; }
  /** Number of persistent layers currently sounding (diagnostics/tests). */
  get activeLayerCount(): number { return this.layers.size; }

  /**
   * Existing-client-compatible sound mapping for network noise kinds. With a
   * position, the cue is panned/attenuated relative to `listener` (or the pose
   * from `setListener`).
   */
  noise(kind: 'disturb' | 'whisper' | 'footsteps' | string, sourcePosition?: AudioPosition, listener?: AudioListenerPose): void {
    if (!this.canPlay()) return;
    const pose = listener ?? this.listener;
    const spatial = sourcePosition && pose ? this.place(sourcePosition, pose) : undefined;
    if (spatial?.attenuation === 0) return;
    if (kind === 'whisper') this.playCueWithMix('whisper', spatial);
    else if (kind === 'footsteps' || kind === 'decoy') {
      // Decoys must be indistinguishable from real footsteps: same path, same options.
      if (sourcePosition && pose) this.footstepTrail(sourcePosition, AUDIO_TUNING.footstepTrailSteps, pose);
      else this.footstep('human');
    } else if (kind === 'ward') {
      if (sourcePosition && pose) this.wardPulse(sourcePosition, false, pose);
      else this.playCueWithMix('wardPulse');
    } else this.playCueWithMix('disturb', spatial);
  }

  /**
   * Existing-client-compatible synthesized tone. Invalid or excessive values
   * are bounded; duration is limited to avoid accidental long-lived voices.
   */
  tone(frequency: number, duration: number, gain = 0.12, type: OscillatorType = 'sine'): void {
    if (!this.canPlay()) return;
    this.playTone({ frequency, duration, gain, type });
  }

  // ---------------------------------------------------------------------------
  // Wave 3: Purge weapons, cling/pounce, tools, omens

  /**
   * One gunshot. Without `position` it is the listener's own (centred, full). Rifle, shotgun and
   * pistol are distinct; within 30 m it is spatial with a short room tail, beyond that a muffled
   * map-wide report with a long tail. Rapid fire is capped (`maxShotsPerWindow`) and degrades to a
   * single layer when the voice pool is busy, so the limiter and the voice budget stay safe.
   */
  shot(kind: WeaponKind, position?: AudioPosition, listener?: AudioListenerPose): void {
    if (!this.canPlay()) return;
    const context = this.context!;
    const now = context.currentTime;
    const local = !position;
    let recent = 0;
    for (let i = 0; i < this.shotTimes.length; i++) if (now - this.shotTimes[i] < AUDIO_TUNING.shotWindow) recent++;
    if (!local && recent >= AUDIO_TUNING.maxShotsPerWindow) return;
    const pose = listener ?? this.listener;
    let spatial: SpatialAudioMix | undefined;
    let distant = false;
    if (position) {
      if (!pose || ![position.x, position.y, position.z].every(Number.isFinite)) return;
      const d = Math.hypot(position.x - pose.position.x, position.y - pose.position.y, position.z - pose.position.z);
      distant = d > AUDIO_TUNING.shotDistantFrom;
      spatial = this.shotMix(position, pose, d);
      if (!spatial || spatial.attenuation === 0) return;
    }
    this.shotTimes[this.shotCursor] = now;
    this.shotCursor = (this.shotCursor + 1) % this.shotTimes.length;
    const lite = this.activeGraphs.size > MAX_VOICES - AUDIO_TUNING.shotVoiceReserve;
    if (distant) {
      this.playClip('shotFar', { gain: kind === 'shotgun' ? 0.7 : 0.55, rate: kind === 'shotgun' ? 0.85 : kind === 'pistol' ? 1.15 : 1, spatial });
      return;
    }
    this.playClip(kind, { gain: kind === 'pistol' ? 0.64 : 0.72, rate: this.vary(0.035), spatial });
    if (lite) return;
    // The slap off the surroundings, once per burst: it separates indoors from a firing range.
    if (now - this.lastShotTailAt > (kind === 'rifle' ? 0.2 : 0.05)) {
      this.lastShotTailAt = now;
      this.playClip('shotFar', { gain: kind === 'pistol' ? 0.1 : 0.17, delay: 0.03, rate: 1.2, spatial });
    }
    if (kind === 'shotgun') this.playClip('pump', { gain: 0.16, delay: 0.42, spatial });
  }

  /** Gunshot placement: ordinary panning, but one continuous falloff that reaches across the map. */
  private shotMix(position: AudioPosition, pose: AudioListenerPose, distance: number): SpatialAudioMix | undefined {
    const mix = this.mapWideMix(position, pose, 0, 1);
    if (!mix) return undefined;
    const carry = 1 / (1 + Math.pow(Math.max(0, distance - 3) / AUDIO_TUNING.shotReference, 1.3));
    mix.attenuation = Math.max(AUDIO_TUNING.shotDistantFloor, carry);
    // Walls dull a gunshot but never hide it: it must always give the shooter away.
    mix.lowpass = clampNumber(Math.min(Math.max(mix.lowpass ?? 18000, 1600), 17000 * Math.exp(-distance / 16)), 700, 18000);
    mix.follow = () => this.listener && this.shotMix(position, this.listener, Math.hypot(position.x - this.listener.position.x, position.y - this.listener.position.y, position.z - this.listener.position.z));
    return mix;
  }

  /** Number of shots started in the current rapid-fire window (diagnostics/tests). */
  get recentShotCount(): number {
    const now = this.context?.currentTime ?? 0;
    let n = 0;
    for (let i = 0; i < this.shotTimes.length; i++) if (now - this.shotTimes[i] < AUDIO_TUNING.shotWindow) n++;
    return n;
  }

  /** Empty-magazine trigger click (local). */
  dryFire(): void {
    if (!this.canPlay()) return;
    this.playClip('click', { gain: 0.2, rate: 1.1, bus: 'dry' });
  }

  /** Reload foley timed to the weapon's reload: mag out, mag in, slide/bolt (shotgun: shells, pump). */
  reload(kind: WeaponKind, reloadMs = 2000, position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    const span = clampNumber(reloadMs / 1000, 0.6, 2.9);
    if (kind === 'shotgun') {
      for (const at of RELOAD_MARKS.shotgun.shells) this.playClip('shell', { gain: 0.16, delay: span * at, spatial });
      this.playClip('pump', { gain: 0.24, delay: span * (RELOAD_MARKS.shotgun.action - 0.02), spatial });
    } else {
      const rate = kind === 'pistol' ? 1.2 : 1, marks = RELOAD_MARKS[kind];
      this.playClip('cloth', { gain: 0.07, spatial });
      this.playClip('magOut', { gain: 0.18, rate, delay: span * marks.out, spatial });
      this.playClip('magIn', { gain: 0.24, rate, delay: span * (marks.in - 0.01), spatial });
      this.playClip('bolt', { gain: 0.22, rate, delay: span * (marks.action - 0.02), spatial });
    }
  }

  /** Weapon swap: cloth rustle and a latch. */
  weaponSwap(): void {
    if (!this.canPlay()) return;
    this.playClip('cloth', { gain: 0.14, bus: 'dry' });
    this.playClip('click', { gain: 0.12, rate: 0.8, delay: 0.17, bus: 'dry' });
  }

  /** The Unseen's own cues around a stolen voice. Heard by the local player alone, never sent. */
  mimicCue(phase: 'stolen' | 'start' | 'end'): void {
    if (!this.canPlay()) return;
    if (phase === 'end') { this.playClip('breath', { gain: 0.1, rate: 0.8, length: 0.6, bus: 'dry' }); return; }
    this.playClip('gasp', { gain: phase === 'stolen' ? 0.14 : 0.1, rate: phase === 'stolen' ? 0.7 : 0.9, bus: 'dry' });
    if (phase === 'stolen') this.playClip('whisper', { gain: 0.1, rate: 1.3, delay: 0.25, length: 0.8, bus: 'dry' });
  }

  /** Unseen pounce: a tearing screech at launch. */
  pounce(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    this.playClip('screech', { gain: 0.3, spatial });
    this.playClip('cloth', { gain: 0.2, rate: 0.6, spatial });
  }

  /** Pounce landing (and the knockdown it causes): a heavy body thud on whatever it came down on. */
  pounceLand(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position), at = position ?? this.listener?.position;
    if (spatial?.attenuation === 0) return;
    if (!position) this.lastLandAt = this.context!.currentTime;
    const on = at ? PADS[footingAt(this.ambienceMap, at.x, at.z, position?.y)] : PADS.concrete;
    this.playClip('pounceLand', { gain: 0.5, rate: on.rate * this.vary(0.05), filters: on.filters, spatial });
    // Others hear what it is; to itself it is only its own weight.
    if (position) this.playClip('growl', { gain: 0.16, delay: 0.15, length: 1, spatial });
  }

  /**
   * Claws taking hold: one hand, one sound. `level` near 1 is the body arriving (heavier), less is
   * crawling. What it is made of comes from the map; overhead there is no floor behind it, so it is thin.
   */
  clingScrape(position?: AudioPosition, level = 1): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position), at = position ?? this.listener?.position;
    if (spatial?.attenuation === 0) return;
    const { footing, ceiling } = at ? gripAt(this.ambienceMap, at) : { footing: 'stone' as const, ceiling: false };
    const v = CLAWS[footing], arrive = level > 0.8;
    this.hand = -this.hand;
    this.playClip('clawPlant', {
      gain: 0.17 * level * v.gain * this.randomBetween(0.85, 1.1), spatial, room: 0,
      rate: v.rate * (arrive ? 0.84 : 1 + 0.035 * this.hand) * (ceiling ? 1.1 : 1) * this.vary(0.06),
      filters: [...v.filters, ceiling ? ['highpass', 380] : ['lowshelf', 260, undefined, arrive ? 8 : 2]],
    });
  }

  /** A pipe bomb goes off: a crack with a body under it, then what falls. Far away only the report arrives, map-wide. */
  blast(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const pose = this.listener, d = position && pose ? Math.hypot(position.x - pose.position.x, position.y - pose.position.y, position.z - pose.position.z) : 0;
    const spatial = position && pose ? this.shotMix(position, pose, d) : undefined;
    if (d > AUDIO_TUNING.shotDistantFrom) { this.playClip('shotFar', { gain: 0.75, rate: 0.62, spatial }); return; }
    this.playClip('shotgun', { gain: 0.75, rate: 0.62, drive: 3, spatial });
    this.playClip('boom', { gain: 0.5, rate: 1.1, spatial });
    this.playClip('clatter', { gain: 0.1, rate: 0.75, delay: 0.45, spatial });
  }

  /** A trip alarm shrieks: quick high bells from where the beam was crossed. */
  tripAlarm(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.carrying(this.spatialFor(position));
    for (let i = 0; i < 10; i++) this.playClip('spiritBell', { gain: 0.72, rate: i % 2 ? 2.2 : 2.75, delay: i * 0.38, length: 0.36, spatial });
  }

  /** The stab winding up: a snarl that climbs, heard by everyone near, with enough grit for small speakers. */
  stabWindup(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    this.playClip('growl', { gain: position ? 0.74 : 0.55, rate: 1.05, rateTo: 1.7, glide: 1.2, length: 1.5, drive: 4, filters: [['highpass', 170, 0.7], ['peaking', 950, 0.7, 15]], spatial });
    this.playClip('claws', { gain: 0.26, rate: 0.8, delay: 0.95, spatial });
  }

  /** Instant camera: shutter clack, the flash pop and the capacitor's recharge whine. */
  cameraFlash(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    this.playClip('camera', { gain: 0.42, rate: 1, spatial });
  }

  /** Scanner sweep: rising chirp, then 3/2/1 return beeps for a near/mid/far contact (none: a dull blip). */
  scanner(band?: ScanBand): void {
    if (!this.canPlay()) return;
    this.playClip('click', { gain: 0.16, bus: 'dry' });
    const pings = band === 'near' ? 3 : band === 'mid' ? 2 : band === 'far' ? 1 : 0;
    if (!pings) { this.playClip('click', { gain: 0.09, rate: 0.7, delay: 0.3, bus: 'dry' }); return; }
    const rate = band === 'near' ? 1.3 : band === 'mid' ? 1.05 : 0.85;
    for (let i = 0; i < pings; i++) this.playClip('blip', { gain: 0.26, rate, delay: 0.25 + i * 0.17, bus: 'dry' });
  }

  /** Med kit: zip, a spray hiss and a soft relief tone. */
  medkit(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    this.playClip('medkit', { gain: 0.2, rate: 1, spatial });
    this.playTone({ frequency: 392, duration: 0.9, gain: 0.04, attack: 0.15, delay: 0.9, spatial });
  }

  /** Spare battery: a snap-in click and the torch filament warming up. */
  batterySwap(): void {
    if (!this.canPlay()) return;
    this.playClip('magIn', { gain: 0.16, rate: 1.4, bus: 'dry' });
    this.playTone({ frequency: 100, duration: 0.5, gain: 0.03, type: 'sawtooth', attack: 0.2, delay: 0.16, lowpass: 900, bus: 'dry' });
  }

  /** Feeding completed: wet, restrained, low. */
  feed(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    this.playClip('feed', { gain: 0.32, spatial });
  }

  /** The Unseen dies (Purge): a long falling wail heard across the map, over a sub drop. */
  deathWail(position?: AudioPosition, listener?: AudioListenerPose): void {
    if (!this.canPlay()) return;
    const pose = listener ?? this.listener;
    const spatial = position && pose ? this.mapWideMix(position, pose, AUDIO_TUNING.wailFloor, 1) : undefined;
    this.playClip('wail', { gain: 0.5, rate: 1, spatial });
  }

  /** A deep bell toll (Bell omen), heard map-wide from its position. */
  bell(position?: AudioPosition, listener?: AudioListenerPose): void {
    if (!this.canPlay()) return;
    const pose = listener ?? this.listener;
    const spatial = position && pose ? this.mapWideMix(position, pose, AUDIO_TUNING.bellFloor, 1) : undefined;
    this.playClip('bell', { gain: 0.42, rate: 0.67, spatial });
  }

  /** Omen stinger as the omen begins (non-spatial; the banner shows at the same time). */
  omen(kind: OmenKind): void {
    if (!this.canPlay()) return;
    // Shared: a held, dark swell; then the omen's own voice over it.
    this.playClip('choirDark', { gain: 0.15, rate: 0.9 });
    this.playClip('boom', { gain: 0.2 });
    if (kind === 'flicker') for (let i = 0; i < 4; i++) this.playClip('arc', { gain: 0.2, delay: 0.1 + i * 0.24 * this.vary(0.3) });
    else if (kind === 'bloodMoon') this.playClip('growl', { gain: 0.28, rate: 0.8, delay: 0.5 });
    else if (kind === 'coldWind') this.playClip('windMoan', { gain: 0.4, rate: 1.3 });
    else if (kind === 'hush') this.playClip('whisper', { gain: 0.2, rate: 0.7, delay: 0.3 });
  }

  /**
   * Active omen state, called every frame (undefined clears). `level` 0..1 is the omen's envelope.
   * Hush ducks the ambience and mutes footsteps; Cold Wind adds a gusting wind layer.
   */
  setOmen(kind: OmenKind | undefined, level = 1): void {
    const l = kind && Number.isFinite(level) ? clampNumber(level, 0, 1) : 0;
    this.omenKind = l > 0 ? kind : undefined;
    const hush = this.omenKind === 'hush' ? l : 0;
    // The ends must land exactly: a hush stuck at 0.98 would leave sprint steps faintly audible.
    if (Math.abs(hush - this.hushLevel) >= 0.02 || ((hush === 0 || hush === 1) && this.hushLevel !== hush)) {
      this.hushLevel = hush;
      this.applyAmbienceLevel(0.4);
    }
    this.setLayerTarget('wind', this.omenKind === 'coldWind' ? l : 0, 'wind', 1, 0);
  }

  /** Current hush level (diagnostics/tests). */
  get hushAmount(): number { return this.hushLevel; }

  /** Tool use cue for tools without a richer event (camera/scanner use their own). */
  tool(kind: ToolKind, position?: AudioPosition): void {
    if (kind === 'medkit') this.medkit(position);
    else if (kind === 'battery') { if (!position) this.batterySwap(); }
    else if (kind === 'scanner') { if (!position) this.scanner(undefined); }
    else this.cameraFlash(position);
  }

  /** Stop ambience, disconnect all active nodes, and close the context. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ambienceRequested = false;
    const context = this.context;
    for (const graph of this.activeGraphs) this.stopGraph(graph);
    this.activeGraphs.clear();
    for (const graph of [this.ambient, ...this.fadingAmbient, ...this.layers.values(), ...this.fadingLayers, ...this.fires.values(), ...this.fadingFires]) {
      if (!graph) continue;
      this.stopGraph(graph);
    }
    this.ambient = undefined;
    this.fadingAmbient.clear();
    this.layers.clear();
    this.fadingLayers.clear();
    this.fires.clear();
    this.fadingFires.clear();
    for (const node of [this.sfxBus, this.ambienceBus, this.voiceBus, ...this.echoNodes, this.room, this.roomReturn, ...this.roomSends, this.muffle, this.master, this.limiter]) {
      try { node?.disconnect(); } catch { /* already disconnected */ }
    }
    this.master = undefined;
    this.sfxBus = undefined;
    this.ambienceBus = undefined;
    this.muffle = undefined;
    this.voiceBus = undefined;
    this.echoSend = undefined;
    this.echoNodes = [];
    this.limiter = undefined;
    this.noiseBuffer = undefined;
    this.bank?.dispose();
    this.bank = undefined;
    this.room = undefined;
    this.roomReturn = undefined;
    this.roomSends = [];
    this.context = undefined;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
  }

  // ---------------------------------------------------------------------------

  private setLayerTarget(kind: LayerKind, level: number, variant: string, pitch: number, brightness: number): void {
    const target = this.layerTargets[kind];
    const next = clampNumber(Number.isFinite(level) ? level : 0, 0, 1);
    const changed = variant !== target.variant
      || (next === 0) !== (target.level === 0)
      || Math.abs(next - target.level) >= 0.02
      || Math.abs(pitch - target.pitch) >= 0.004
      || Math.abs(brightness - target.brightness) >= 0.05;
    if (!changed) return;
    target.level = next; target.variant = variant; target.pitch = pitch; target.brightness = brightness;
    this.dirtyLayers.add(kind);
    if (this.canPlay()) this.syncLayers();
  }

  private syncLayers(): void {
    const context = this.context;
    if (!context || !this.canPlay()) return;
    const now = context.currentTime;
    for (const kind of [...this.dirtyLayers]) {
      this.dirtyLayers.delete(kind);
      const target = this.layerTargets[kind];
      let graph = this.layers.get(kind);
      if (graph && (target.level <= 0 || graph.variant !== target.variant)) {
        this.fadeLayer(graph);
        this.layers.delete(kind);
        graph = undefined;
      }
      if (target.level <= 0) continue;
      if (!graph) {
        graph = this.buildLayer(kind, target.variant);
        if (!graph) continue;
        this.layers.set(kind, graph);
      }
      try {
        graph.output.gain.setTargetAtTime(graph.maxGain * target.level, now, 0.25);
        for (const p of graph.pitched) p.param.setTargetAtTime(p.base * target.pitch, now, 0.3);
        if (graph.filter) graph.filter.param.setTargetAtTime(graph.filter.base * (1 + graph.filter.range * target.brightness), now, 0.3);
        if (graph.pan) graph.pan.setTargetAtTime(clampNumber(target.pan ?? 0, -1, 1), now, 0.2);
      } catch { /* closing */ }
    }
  }

  private fadeLayer(graph: LayerGraph): void {
    const context = this.context;
    this.fadingLayers.add(graph);
    if (!context) return;
    try {
      graph.output.gain.cancelScheduledValues(context.currentTime);
      graph.output.gain.setTargetAtTime(0, context.currentTime, 0.15);
    } catch { /* closing */ }
    for (const source of graph.sources) {
      try { source.stop(context.currentTime + 0.9); } catch { /* already stopped */ }
    }
  }

  private buildLayer(kind: LayerKind, variant: string): LayerGraph | undefined {
    const context = this.context;
    const bus = this.sfxBus ?? this.master;
    if (!context || !bus) return undefined;
    const nodes: AudioNode[] = [];
    const sources: AudioScheduledSourceNode[] = [];
    let graph: LayerGraph | undefined;
    try {
      const output = context.createGain();
      output.gain.value = 0;
      output.connect(bus);
      nodes.push(output);
      const maxGain = kind === 'channel' ? (variant === 'revive' ? AUDIO_TUNING.reviveChannelGain : variant === 'bind' ? AUDIO_TUNING.bindChannelGain : variant === 'snuff' ? AUDIO_TUNING.snuffChannelGain : AUDIO_TUNING.channelGain)
        : kind === 'hunger' ? AUDIO_TUNING.hungerGain : kind === 'focus' ? AUDIO_TUNING.focusGain
        : kind === 'pain' ? AUDIO_TUNING.painGain : kind === 'warmth' ? AUDIO_TUNING.warmthGain
        : kind === 'bindingHour' ? AUDIO_TUNING.bindingHourGain : kind === 'longDark' ? AUDIO_TUNING.longDarkGain
        : kind === 'presence' ? AUDIO_TUNING.presenceGain : kind === 'wind' ? AUDIO_TUNING.windGain : AUDIO_TUNING.exposedGain;
      const layerGain = kind === 'channel' && variant === 'feed' ? AUDIO_TUNING.feedChannelGain : maxGain;
      graph = { kind, variant, output, nodes, sources, pitched: [], maxGain: layerGain };
      const layer = graph;
      const gainNode = (value: number, destination: AudioNode): GainNode => {
        const g = context.createGain(); g.gain.value = value; g.connect(destination); nodes.push(g); return g;
      };
      const filter = (type: BiquadFilterType, frequency: number, q: number, destination: AudioNode): BiquadFilterNode => {
        const f = context.createBiquadFilter(); f.type = type; f.frequency.value = frequency; f.Q.value = q; f.connect(destination); nodes.push(f); return f;
      };
      const osc = (type: OscillatorType, frequency: number, level: number, destination: AudioNode, pitched = true): OscillatorNode => {
        const o = context.createOscillator(); o.type = type; o.frequency.value = frequency;
        o.connect(gainNode(level, destination)); nodes.push(o); sources.push(o);
        if (pitched) layer.pitched.push({ param: o.frequency, base: frequency });
        return o;
      };
      const lfo = (frequency: number, depth: number, param: AudioParam): void => {
        const o = context.createOscillator(); o.type = 'sine'; o.frequency.value = frequency;
        const g = context.createGain(); g.gain.value = depth; o.connect(g); g.connect(param);
        nodes.push(o, g); sources.push(o);
      };

      if (kind === 'channel' && variant === 'feed') {
        // Feeding: a slow, wet, low gurgle (restrained) over a sub pulse.
        const buffer = this.getNoiseBuffer();
        if (!buffer) throw new Error('no noise');
        const wet = gainNode(0.8, output);
        const gurgle = filter('lowpass', 320, 6, wet);
        layer.pitched.push({ param: gurgle.frequency, base: 320 });
        const s = context.createBufferSource(); s.buffer = buffer; s.loop = true; s.connect(gurgle);
        nodes.push(s); sources.push(s);
        lfo(2.7, 0.5, wet.gain);
        osc('sine', 46, 0.5, output, false);
      } else if (kind === 'wind') {
        // Cold Wind omen: gusting band-passed noise with a thin whistle on top.
        const buffer = this.getNoiseBuffer();
        if (!buffer) throw new Error('no noise');
        const gust = gainNode(0.6, output);
        const band = filter('bandpass', 700, 0.8, gust);
        const s = context.createBufferSource(); s.buffer = buffer; s.loop = true; s.connect(band);
        nodes.push(s); sources.push(s);
        lfo(0.13, 0.45, gust.gain);
        lfo(0.07, 420, band.frequency);
        const whistle = gainNode(0.18, output);
        const thin = filter('bandpass', 2300, 14, whistle);
        const s2 = context.createBufferSource(); s2.buffer = buffer; s2.loop = true; s2.connect(thin);
        nodes.push(s2); sources.push(s2);
        lfo(0.21, 600, thin.frequency);
        lfo(0.17, 0.16, whistle.gain);
      } else if (kind === 'channel' && variant === 'snuff') {
        // Entity snuffing a ward: a choking, falling breath over a low saw.
        const buffer = this.getNoiseBuffer();
        if (!buffer) throw new Error('no noise');
        const choke = gainNode(0.7, output);
        const breath = filter('bandpass', 420, 2.2, choke);
        layer.pitched.push({ param: breath.frequency, base: 420 });
        const s = context.createBufferSource(); s.buffer = buffer; s.loop = true; s.connect(breath);
        nodes.push(s); sources.push(s);
        osc('sawtooth', 73.4, 0.3, filter('lowpass', 400, 1, output));
        lfo(5.5, 0.25, choke.gain);
      } else if (kind === 'warmth') {
        // Warm, calm pad (C major-ish) that grows with lit wards.
        const lp = filter('lowpass', 700, 0.7, output);
        for (const [f, l] of [[130.8, 0.4], [196, 0.3], [261.6, 0.22], [329.6, 0.12]] as const) osc('triangle', f, l, lp, false);
        lfo(0.08, 0.15, (lp as BiquadFilterNode).Q);
      } else if (kind === 'bindingHour') {
        // Organ-like drone: octave-stacked fundamentals with a fifth, slow swell.
        const lp = filter('lowpass', 1800, 0.7, output);
        for (const [f, l] of [[65.4, 0.35], [130.8, 0.3], [196, 0.22], [261.6, 0.18], [392, 0.1]] as const) osc('sawtooth', f, l * 0.5, lp, false);
        lfo(0.15, 400, lp.frequency);
      } else if (kind === 'longDark') {
        const lp = filter('lowpass', 120, 0.9, output);
        osc('sine', 30.9, 0.8, lp, false);
        osc('sawtooth', 41.2, 0.25, lp, false);
        osc('sine', 46.2, 0.4, lp, false);
        lfo(0.12, 30, lp.frequency);
      } else if (kind === 'presence') {
        if (typeof context.createStereoPanner === 'function') {
          const panner = context.createStereoPanner();
          panner.pan.value = clampNumber(this.layerTargets.presence.pan ?? 0, -1, 1);
          output.disconnect();
          output.connect(panner); panner.connect(bus);
          nodes.push(panner);
          layer.pan = panner.pan;
        }
        const lp = filter('lowpass', 180, 1.2, output);
        osc('sine', 49, 0.6, lp, false);
        osc('triangle', 73.4, 0.25, lp, false);
        lfo(0.45, 0.4, (lp as BiquadFilterNode).Q);
      } else if (kind === 'channel' && variant === 'bind') {
        // Tense, rising: a minor-second saw cluster over a pulsing sub, pitch climbs with progress.
        const lp = filter('lowpass', 900, 1.2, output);
        layer.filter = { param: lp.frequency, base: 900, range: 0 };
        for (const f of [110, 116.5, 164.8]) osc('sawtooth', f, 0.22, lp);
        const pulse = gainNode(0.6, output);
        osc('sine', 55, 0.6, pulse);
        lfo(3.2, 0.4, pulse.gain);
      } else if (kind === 'focus') {
        // Filament hum + a thin whine; brightness opens it up while burning.
        const lp = filter('lowpass', 2400, 0.8, output);
        layer.filter = { param: lp.frequency, base: 2400, range: 1.5 };
        osc('sawtooth', 100, 0.25, lp);
        osc('sine', 1760, 0.12, lp);
        const o = osc('sine', 2637, 0.05, lp);
        lfo(6, 9, o.frequency);
      } else if (kind === 'pain') {
        // Searing: band-passed noise crackle and a grinding saw.
        const buffer = this.getNoiseBuffer();
        if (!buffer) throw new Error('no noise');
        const crackle = gainNode(0.7, output);
        const band = filter('bandpass', 2600, 1.4, crackle);
        layer.filter = { param: band.frequency, base: 2600, range: 1.2 };
        const s = context.createBufferSource(); s.buffer = buffer; s.loop = true; s.connect(band);
        nodes.push(s); sources.push(s);
        lfo(23, 0.4, crackle.gain);
        osc('sawtooth', 146.8, 0.18, filter('lowpass', 1400, 2, output), false);
        osc('sawtooth', 155.6, 0.14, filter('lowpass', 1400, 2, output), false);
      } else if (kind === 'channel') {
        // Choir-ish: detuned saws through two vowel formants, plus a sub root.
        const root = variant === 'revive' ? 146.8 : variant === 'kindle' ? 261.6 : 196;
        const voices = gainNode(1, output);
        const f1 = filter('bandpass', 750, 2.5, gainNode(0.6, output));
        const f2 = filter('bandpass', 1150, 4, gainNode(0.4, output));
        voices.disconnect();
        voices.connect(f1); voices.connect(f2); voices.connect(gainNode(0.12, output));
        for (const ratio of [1, 1.5, 2]) {
          for (const cents of [-7, 7]) {
            const o = osc('sawtooth', root * ratio * Math.pow(2, cents / 1200), 0.16, voices);
            lfo(4.6 + ratio * 0.3, root * ratio * 0.004, o.frequency);
          }
        }
        osc('sine', root / 2, 0.35, output);
      } else if (kind === 'hunger') {
        const tremolo = gainNode(0.75, output);
        const lp = filter('lowpass', 160, 0.9, tremolo);
        layer.filter = { param: lp.frequency, base: 160, range: 1.6 };
        osc('sine', 38, 0.6, lp, false);
        osc('triangle', 57, 0.3, lp, false);
        osc('sawtooth', 76, 0.12, lp, false);
        lfo(0.9, 0.25, tremolo.gain);
      } else {
        const buffer = this.getNoiseBuffer();
        if (!buffer) throw new Error('no noise');
        const tremolo = gainNode(0.65, output);
        const band = filter('bandpass', 6500, 0.9, tremolo);
        const hp = filter('highpass', 2800, 0.7, band);
        const s = context.createBufferSource(); s.buffer = buffer; s.loop = true; s.connect(hp);
        nodes.push(s); sources.push(s);
        lfo(13, 0.35, tremolo.gain);
      }

      const ended = new Set<AudioScheduledSourceNode>();
      for (const source of sources) {
        source.onended = () => {
          ended.add(source);
          source.onended = null;
          if (ended.size === sources.length) {
            this.disconnectGraph(layer);
            this.fadingLayers.delete(layer);
            if (this.layers.get(kind) === layer) this.layers.delete(kind);
          }
        };
      }
      const now = context.currentTime;
      for (const source of sources) source.start(now);
      return layer;
    } catch {
      if (graph) this.stopGraph(graph);
      return undefined;
    }
  }

  private crackle(step: 1 | 2 | 3, delay: number): void {
    const gain = AUDIO_TUNING.flickerGain[step];
    this.playNoise({ duration: 0.035, gain, center: 4200 * this.vary(0.2), q: 1.5, attack: 0.002, delay });
    this.playTone({ frequency: 120, duration: 0.04 + 0.02 * step, gain: gain * 0.4, type: 'square', attack: 0.002, lowpass: 1800, delay });
    if (step === 3) this.playNoise({ duration: 0.025, gain: gain * 0.8, center: 5200 * this.vary(0.2), q: 2, attack: 0.002, delay: delay + 0.06 });
  }

  private buildFire(): FireLoop | undefined {
    const context = this.context;
    const bus = this.sfxBus ?? this.master;
    const buffer = this.bank?.fire();
    if (!context || !bus || !buffer) return undefined;
    const nodes: AudioNode[] = [];
    const sources: AudioScheduledSourceNode[] = [];
    let loop: FireLoop | undefined;
    try {
      const output = context.createGain(); output.gain.value = 0; nodes.push(output);
      const muffle = context.createBiquadFilter(); muffle.type = 'lowpass'; muffle.frequency.value = 18000; muffle.Q.value = 0.5; nodes.push(muffle);
      output.connect(muffle);
      let panner: StereoPannerNode | undefined;
      if (typeof context.createStereoPanner === 'function') {
        panner = context.createStereoPanner(); nodes.push(panner);
        muffle.connect(panner); panner.connect(bus);
      } else muffle.connect(bus);
      const sputterGain = context.createGain(); sputterGain.gain.value = 1; sputterGain.connect(output); nodes.push(sputterGain);
      const sputterDepth = context.createGain(); sputterDepth.gain.value = 0; sputterDepth.connect(sputterGain.gain); nodes.push(sputterDepth);
      const sputterLfo = context.createOscillator(); sputterLfo.type = 'square'; sputterLfo.frequency.value = 1.5; sputterLfo.connect(sputterDepth);
      nodes.push(sputterLfo); sources.push(sputterLfo);
      const flame = context.createBufferSource(); flame.buffer = buffer; flame.loop = true; flame.connect(sputterGain);
      nodes.push(flame); sources.push(flame);
      loop = { output, muffle, panner, sputterGain, sputterLfo, sputterDepth, nodes, sources };
      const fire = loop;
      const ended = new Set<AudioScheduledSourceNode>();
      for (const source of sources) {
        source.onended = () => {
          ended.add(source); source.onended = null;
          if (ended.size === sources.length) { this.disconnectGraph(fire); this.fadingFires.delete(fire); }
        };
      }
      const now = context.currentTime;
      sputterLfo.start(now);
      // Each flame reads the loop from its own place, so two lanterns never crackle in step.
      flame.start(now, Math.random() * 4);
      return loop;
    } catch {
      if (loop) this.stopGraph(loop);
      else for (const n of nodes) { try { n.disconnect(); } catch { /* */ } }
      return undefined;
    }
  }

  private fadeFire(loop: FireLoop): void {
    const context = this.context;
    this.fadingFires.add(loop);
    if (!context) return;
    try { loop.output.gain.cancelScheduledValues(context.currentTime); loop.output.gain.setTargetAtTime(0, context.currentTime, 0.12); } catch { /* closing */ }
    for (const source of loop.sources) { try { source.stop(context.currentTime + 0.7); } catch { /* stopped */ } }
  }

  private applyMuffle(seconds: number): void {
    const context = this.context;
    const muffle = this.muffle;
    if (!context || !muffle || context.state === 'closed') return;
    const amount = Math.max(this.muffleAmount, this.echoActive ? AUDIO_TUNING.echoMuffle : 0);
    const cutoff = 20000 * Math.pow(AUDIO_TUNING.muffleMinHz / 20000, amount);
    try { muffle.frequency.setTargetAtTime(cutoff, context.currentTime, Math.max(0.01, seconds)); } catch { /* closing */ }
  }

  private spatialFor(position?: AudioPosition): SpatialAudioMix | undefined {
    if (!position || !this.listener) return undefined;
    return this.place(position, this.listener);
  }

  /** Spatial mix including the walls in between: duller and a little quieter per wall, never silent. */
  private place(position: AudioPosition, pose: AudioListenerPose, step = false): SpatialAudioMix {
    const mix = step ? footstepMix(position, pose) : calculateSpatialAudioMix(position, pose);
    if (mix.attenuation > 0) this.occlude(mix, position, pose, true);
    mix.follow = () => this.listener && this.place(position, this.listener, step);
    return mix;
  }

  private occlude(mix: SpatialAudioMix, position: AudioPosition, pose: AudioListenerPose, quieter: boolean): void {
    const walls = wallsBetween(this.ambienceMap, pose.position, position);
    if (!walls) return;
    mix.lowpass = Math.min(mix.lowpass ?? 18000, AUDIO_TUNING.wallLowpass[walls - 1]);
    if (quieter) mix.attenuation *= Math.pow(AUDIO_TUNING.wallGain, walls);
    mix.walls = walls;
  }

  private heartbeat(level: number, delay: number): void {
    const gain = AUDIO_TUNING.heartbeatGain * (0.35 + 0.65 * level);
    // A low chest thud and a shorter, higher answer. Keep the upper harmonics on small speakers.
    this.playClip('heart', { gain, rate: this.vary(0.025), drive: 1.45, delay, bus: 'dry' });
    this.playClip('heart', { gain: gain * 0.72, rate: 1.2 * this.vary(0.025), delay: delay + 0.13 + 0.08 * (1 - level), bus: 'dry' });
  }

  /** Another player's frightened heart, heard through walls by the Unseen. */
  remoteHeart(level: number, position: AudioPosition): void {
    if (!this.canPlay() || !this.listener) return;
    const spatial = this.place(position, this.listener);
    if (!spatial || spatial.attenuation === 0) return;
    spatial.lowpass = Math.min(spatial.lowpass ?? 900, 900);
    spatial.follow = undefined;
    const gain = AUDIO_TUNING.remoteHeartGain * (0.4 + 0.6 * clampNumber(level, 0, 1));
    this.playClip('heart', { gain, rate: 1.05, spatial });
    this.playClip('heart', { gain: gain * 0.7, rate: 1.2, delay: 0.17, spatial });
  }

  private silenceUntil = 0;
  private readonly dreadVoices = new Set<ActiveGraph>();
  clearDread() {
    for(const g of this.dreadVoices) if(this.activeGraphs.has(g)) this.release(g,.055);
    this.dreadVoices.clear();
    if(this.silenceUntil){ this.silenceUntil=0; this.applyAmbienceLevel(.25); }
  }

  /** Private, positional cues. Duck only the room bed, preserving proximity chat and gameplay. */
  dread(kind: DreadKind, at: AudioPosition, map: MapId) {
    if (!this.canPlay()) return;
    const spatial=this.spatialFor(at);
    for(const g of this.dreadVoices) if(!this.activeGraphs.has(g))this.dreadVoices.delete(g);
    const cue=(clip:SampleName,gain:number,rate=1,delay=0,extra:Partial<ClipVoice>={})=>{
      const g=this.playClip(clip,{spatial,gain,rate,delay,...extra});
      if(g)this.dreadVoices.add(g);
    };
    switch(kind){
      case 'trail':
        for (const delay of [.16,.57]) this.footstep('human',{position:at,delay:delay*this.vary(.04)});
        break;
      case 'silence':
        this.silenceUntil=this.context!.currentTime+4.4;
        this.applyAmbienceLevel(.07);
        cue('pant',.18,.81,.56,{spatial:undefined,bus:'dry'});
        cue('breath',.11,.86,2.48,{spatial:undefined,bus:'dry'});
        break;
      case 'environment': cue('creakDoor',.29,.82);cue('thudWood',.16,.68,1.55);break;
      case 'locker':
        cue('tink',.12,.71);
        for(const delay of [.24,2.5])cue('pant',.47,.81,delay,{filters:[['lowpass',1150,.8],['peaking',730,1.3,5]],room:1});
        cue('clatter',.14,.69,3.9,{length:.53});break;
      case 'mirror': cue('glass',.085,.58);cue('breath',.24,.7,1.2);break;
      case 'ceiling':
        cue('stepCrunch',.21,.6);cue('clawPlant',.26,.77,.52);cue('clawPlant',.19,.99,.87);
        cue('creakFloor',.24,.58,1.3);break;
      case 'double': cue('stepWood',.18,.93,.45);cue('stepWood',.19,.82,1);cue('branch',.18,.76,2);break;
      case 'reveal': cue('riser',.21,1.48);cue('roar',.31,.85,.92);cue('breath',.19,.78,2.42);break;
      case 'darkness': cue('powerDown',.22,.8);break;
      case 'map':
        switch(map){
          case 'starfall-galleria': cue('paChime',.14,.94);cue('intercom',.28,.96,1.34,{drive:2});break;
          case 'grand-aspen': for(const d of [.18,.61,1.8])cue('knock',.36,.75,d,{length:.43});break;
          case 'merriweather-pier': cue('groanMetal',.25,.85);cue('cackle',.26,.89,.74);cue('cackle',.1,.68,1.16);break;
          case 'hollow-lane': cue('tink',.22,.65);cue('knock',.24,1.12,1);break;
          case 'halcyon-ferry': cue('wave',.4,1.06);cue('groanMetal',.35,.56,.32);cue('boom',.16,.61,1.85);break;
          case 'orpheum-theatre': cue('chug',.17,1.52);cue('shutter',.18,1.16,1.5);break;
          case 'sterling-house': cue('creakFloor',.27,.66);cue('clatter',.2,.8,1.1);break;
          case 'ashgrove-manor': for(const d of [0,.66,1.35,2.1])cue('creakDoor',.14,1.68,d,{length:.47});break;
          case 'research-facility': cue('clang',.29,.69);cue('groanMetal',.17,.9,.69);break;
        }
    }
  }

  /** A sound only this player hears (shared/fear.ts). It must pass for the real thing, so it uses the same clips. */
  phantom(kind: PhantomKind, position: AudioPosition): void {
    if (!this.canPlay()) return;
    if (kind === 'jumpscare') {
      // One close hit with no warning breath or distance falloff. Keep the normal SFX mix.
      this.playClip('lunge', { gain: 0.7, rate: 1, delay: LUNGE_START_SECONDS });
      return;
    }
    const pose = this.listener;
    if (!pose) return;
    if (kind === 'apparition') {
      this.playClip('whisper', { gain: 0.42, rate: 0.78, spatial: this.place(position, pose) });
      return;
    }
    if (kind === 'steps') {
      // Someone walks up behind you, and stops.
      const steps = 7;
      for (let i = 0; i < steps; i++) {
        const k = i / (steps - 1) * 0.72;
        this.footstep('human', {
          position: { x: position.x + (pose.position.x - position.x) * k, y: position.y, z: position.z + (pose.position.z - position.z) * k },
          delay: i * 0.4 * this.vary(0.05),
        });
      }
      return;
    }
    const spatial = this.place(position, pose);
    if (kind === 'whisper') this.playClip('whisper', { gain: 0.62, spatial });
    else if (kind === 'breath') { this.playClip('breath', { gain: 0.34, rate: 0.85, spatial }); this.playClip('breath', { gain: 0.26, rate: 0.8, delay: 1.7, spatial }); }
    else if (kind === 'knock') this.playClip('knock', { gain: 0.34, spatial });
    else this.playClip('whisper', { gain: 0.12, rate: 0.7, length: 0.8, spatial });
  }

  /** The place makes one of its own small noises, from where that thing stands. */
  private placeNoise(windOnly = false, delay = 0): void {
    const pose = this.listener;
    const pick = nextPlaceSound(placeSounds(this.ambienceMap), this.recentPlace, pose?.position ?? { x: 0, y: 1.6, z: 0 }, (p) => (pose ? this.place(p, pose).attenuation : 0.5), Math.random, windOnly);
    if (!pick) return;
    this.playEmitter(pick.emitter, pick.spot, delay);
    if (pick.emitter.id === 'leaves' && Math.random() < AUDIO_TUNING.gustAnswer) this.placeNoise(true, this.randomBetween(1.3, 2.8));
  }

  /** Debug hook: play one of this map's noises by id. */
  playPlaceSound(id: string): void {
    const emitter = placeSounds(this.ambienceMap).emitters.find((e) => e.id === id);
    if (emitter && this.canPlay()) this.playEmitter(emitter, emitter.spots[0]);
  }

  private playEmitter(emitter: Emitter, spot: AudioPosition, delay = 0): void {
    this.recentPlace = [emitter.id, ...this.recentPlace].slice(0, 2);
    this.onAmbientEvent?.(emitter.kind);
    const pose = this.listener;
    let wait = delay, loud = this.randomBetween(0.75, 1.1), dull = 2600;
    if (emitter.kind === 'thunder') {
      // The flash comes first; the further off, the longer the wait and the duller the roll.
      const away = Math.random();
      wait += 0.7 + 2.2 * away; loud *= 1 - 0.5 * away; dull = 2200 - 1400 * away;
    }
    const far = (): SpatialAudioMix | undefined => {
      if (!this.listener) return undefined;
      const mix = this.mapWideMix(spot, this.listener, 0, 1);
      return mix && { ...mix, pan: mix.pan * 0.7, attenuation: 0.85, distance: 30, lowpass: dull, follow: far };
    };
    const spatial = !pose ? undefined : emitter.far ? far() : this.place(spot, pose);
    for (const part of emitter.parts) {
      this.playClip(part.clip, { gain: part.gain * loud, rate: (part.rate ?? 1) * this.vary(0.05), delay: wait + (part.delay ?? 0) * this.vary(0.12), length: part.length, filters: part.filters, spatial, bus: 'ambient' });
    }
  }

  /** Lamps hum quietly when you stand under them, and stop if somebody broke them. */
  private updateHums(pose: AudioListenerPose | undefined): void {
    const lamps = this.ambient && !this.ambient.stopping ? placeSounds(this.ambienceMap).hums : [];
    const mixAt = (lamp: AudioPosition): SpatialAudioMix | undefined => {
      if (!this.listener) return undefined;
      const mix = this.place(lamp, this.listener);
      return { ...mix, attenuation: mix.attenuation * Math.pow(clampNumber(1 - mix.distance / AUDIO_TUNING.humRange, 0, 1), 1.5), follow: () => mixAt(lamp) };
    };
    lamps.forEach((lamp, i) => {
      const d = pose ? Math.hypot(lamp.x - pose.position.x, lamp.y - pose.position.y, lamp.z - pose.position.z) : Infinity;
      const live = this.hums.get(i);
      if (live && (d > AUDIO_TUNING.humRange || this.deadLamps.has(i) || !this.activeGraphs.has(live))) { this.release(live, 0.4); this.hums.delete(i); }
      else if (!live && d < AUDIO_TUNING.humRange * 0.95 && this.hums.size < 2 && !this.deadLamps.has(i)) {
        const graph = this.playClip('lampHum', { gain: AUDIO_TUNING.humGain, rate: 1 + 0.013 * (i % 3 - 1), loop: true, spatial: mixAt(lamp), bus: 'ambient', room: 0 });
        if (graph) this.hums.set(i, graph);
      }
    });
  }

  /** Re-place everything still sounding for where the listener's head is now. */
  private follow(now: number): void {
    this.updateHums(this.listener);
    for (const graph of this.activeGraphs) {
      const track = graph.track, mix = track?.follow();
      if (!track || !mix) continue;
      try {
        track.gain.setTargetAtTime(clampNumber(mix.attenuation / track.base, 0, 6), now, 0.07);
        track.pan.setTargetAtTime(clampNumber(mix.pan, -1, 1), now, 0.06);
        track.lowpass.setTargetAtTime(clampNumber(mix.lowpass ?? 18000, 200, 18000), now, 0.07);
      } catch { /* closing */ }
    }
  }

  private clearPlace(): void {
    this.clearDread(); this.trackThrows([]);
    for (const hum of this.hums.values()) this.release(hum, 0.3);
    this.hums.clear(); this.deadLamps.clear();
    for (const reaction of this.reactions.values()) for (const voice of reaction.voices) this.release(voice, 0.2);
    this.reactions.clear(); this.woundDown.clear();
    this.lull = 0; this.nextLullAt = 0; this.recentPlace = [];
  }

  // ---------------------------------------------------------------------------
  // Things in the world that answer

  /**
   * A car alarm, a doorbell, a television: driven by server state, so everyone hears the same thing in
   * the same place. `start` may be followed by `stop` or by nothing at all: each kind gives up by itself.
   * `sabotage` is the thing (or a great machine: any other kind) being broken: sparks, and its own voice
   * distorting as it winds down. Calling it twice for one `id` is harmless.
   */
  reactive(kind: string, phase: ReactivePhase, position: AudioPosition, id: string): void {
    if (!this.canPlay() || ![position?.x, position?.y, position?.z].every(Number.isFinite)) return;
    const now = this.context!.currentTime, live = this.reactions.get(id), known = kind in REACTIONS ? kind as ReactiveKind : undefined;
    if (phase === 'sabotage') {
      // One breakdown is one sound, even when two events tell of it under different names.
      for (const [key, w] of this.woundDown) if (now - w.at >= 2) this.woundDown.delete(key);
      if (this.woundDown.has(id) || [...this.woundDown.values()].some((w) => Math.hypot(w.position.x - position.x, w.position.z - position.z) < 1)) return;
      this.woundDown.set(id, { at: now, position: { ...position } });
      if (live) this.endReaction(live);
      this.windDown(known, position);
      placeSounds(this.ambienceMap).hums.forEach((lamp, i) => { if (Math.hypot(lamp.x - position.x, lamp.z - position.z) < 2.5) this.deadLamps.add(i); });
      return;
    }
    if (!known) return;
    if (phase === 'stop') {
      if (live) this.endReaction(live);
      if (live || REACTIONS[known].stopsAlone) this.reactionClips(REACTIONS[known].stop ?? [], position);
      return;
    }
    if (live?.kind === known && now - live.startedAt < 0.4) return;
    if (live) this.endReaction(live);
    if (this.reactions.size >= MAX_REACTIONS) this.endReaction(this.reactions.values().next().value!);
    this.reactions.set(id, { kind: known, id, position: { ...position }, startedAt: now, next: now, beat: 0, voices: [] });
    this.updateReactions(now);
  }

  /** Number of world sounds running (diagnostics/tests). */
  get activeReactionCount(): number { return this.reactions.size; }

  private updateReactions(now: number): void {
    for (const r of this.reactions.values()) {
      const plan = REACTIONS[r.kind], age = now - r.startedAt;
      if (age >= plan.span) {
        this.reactions.delete(r.id);
        // It ran its course. Only a door has something to say about that.
        if (r.kind === 'garageDoor') this.reactionClips(plan.stop ?? [], r.position);
        continue;
      }
      if (now < r.next) continue;
      // Running out of battery, or nobody listening any more: it sinks away instead of being cut off.
      const fade = plan.span > 8 ? 1 - Math.pow(age / plan.span, 4) : 1;
      r.voices = r.voices.filter((v) => this.activeGraphs.has(v));
      r.voices.push(...this.reactionClips(r.beat === 0 && plan.first ? [...plan.first, ...plan.beat] : plan.beat, r.position, fade));
      r.beat++;
      // Never in a hurry to catch up after a hidden tab.
      r.next = Math.max(now - 0.05, r.next) + plan.every * (plan.loose ? this.vary(plan.loose) : 1);
    }
  }

  private endReaction(r: Reaction): void {
    for (const voice of r.voices) this.release(voice, 0.06);
    this.reactions.delete(r.id);
  }

  private reactionClips(parts: readonly ReactionPart[], position: AudioPosition, level = 1): ActiveGraph[] {
    const spatial = this.carrying(this.spatialFor(position));
    return parts.map(({ clip, gain, rate = 1, steady, ...voice }) => this.playClip(clip, { ...voice, gain: gain * level, rate: rate * (steady ? 1 : this.vary(0.06)), spatial })).filter((g) => g !== undefined);
  }

  /** Sparks first, then whatever it used to say, slower, lower and torn, until it stops. */
  private windDown(kind: ReactiveKind | undefined, position: AudioPosition): void {
    const spatial = this.carrying(this.spatialFor(position));
    if (spatial?.attenuation === 0) return;
    const play = (clip: SampleName, voice: Omit<ClipVoice, 'spatial'>) => this.playClip(clip, { ...voice, spatial });
    if (kind === 'pumpkin') { play('flesh', { gain: 0.3, rate: 0.62 }); play('snuff', { gain: 0.1, rate: 1.4, length: 0.6, delay: 0.05 }); return; }
    if (kind === 'window') { play('shatter', { gain: 0.45 }); return; }
    if (kind === 'mailbox') { play('clang', { gain: 0.5, rate: 0.8 }); return; }
    for (const [delay, gain] of [[0, 0.3], [0.24, 0.16], [0.85, 0.2]] as const) play('arc', { gain, delay: delay * this.vary(0.15), rate: this.vary(0.15) });
    if (kind === 'carAlarm' || kind === 'busHorn' || kind === 'doorbell') {
      const clip: SampleName = kind === 'doorbell' ? 'noteChime' : 'carHorn', low = kind === 'busHorn' ? 0.6 : 1;
      for (let i = 0, at = 0.12; i < 5; i++) {
        const k = i / 4, rate = low * (1 - 0.42 * k);
        play(clip, { gain: 0.36 * (1 - 0.6 * k), rate, rateTo: rate * (0.93 - 0.3 * k), glide: 0.5, drive: 1.5 + 4 * k, length: 0.5, delay: at, lowpass: 5200 - 3400 * k });
        at += 0.5 + 0.28 * i;
      }
    } else if (kind === 'television') play('radio', { gain: 0.2, rate: 1, rateTo: 0.4, glide: 1.9, drive: 4, delay: 0.1, lowpass: 2600 });
    else if (kind === 'streetlight') {
      play('lampHum', { gain: 0.14, rate: 1.7, rateTo: 0.42, glide: 1.2, drive: 4, lowpass: 2400 });
      play('glass', { gain: 0.1, rate: 1.1, delay: 0.3 });
    } else if (kind === 'garageDoor') {
      play('shutter', { gain: 0.24, rate: 0.9, rateTo: 0.5, glide: 1.6, lowpass: 3000 });
      play('slam', { gain: 0.22, rate: 0.75, delay: 1.9, lowpass: 2200 });
    } else {
      // The great machine: its own tune, dragging, each note further under the one it means to play.
      const tune = TUNES[this.ambienceMap], count = tune.voice === 'chug' ? 12 : 8;
      for (let i = 0, at = 0.1; i < count; i++) {
        const k = i / (count - 1), [note, beats] = tune.notes[i % tune.notes.length];
        const rate = clampNumber(Math.pow(2, (note - 9 * k * k) / 12), 0.45, 3);
        play(tune.voice, { gain: tune.gain * 1.1 * (1 - 0.65 * k), rate, rateTo: rate * (0.97 - 0.25 * k), glide: 0.7, drive: 1.3 + 4 * k, lowpass: 7000 - 5200 * k, delay: at });
        at += Math.min(0.5, beats * tune.beat) * (1 + 1.3 * k * k);
      }
      play('powerDown', { gain: 0.2, rate: 0.85, rateTo: 0.5, glide: 3, lowpass: 1500, delay: 0.3 });
      play('groanMetal', { gain: 0.2, rate: 0.75, length: 2.4, delay: 4.1, lowpass: 2400 });
    }
  }

  /** One note of a place's machine from where it stands. Returns the seconds until the next note. */
  machineNote(mapId: MapId, index: number, position: AudioPosition): number {
    const tune = TUNES[mapId], [note, beats, low] = tune.notes[index % tune.notes.length];
    if (this.canPlay() && this.listener) {
      const spatial = this.place(position, this.listener);
      this.playClip(tune.voice, { gain: tune.gain, rate: Math.pow(2, note / 12), spatial });
      if (low !== undefined) this.playClip(tune.voice, { gain: tune.gain * 0.6, rate: Math.pow(2, low / 12), spatial });
    }
    return beats * tune.beat;
  }

  /** The machine catches, runs down, or is torn apart. */
  machineTurn(phase: 'running' | 'resting' | 'wrecked', position: AudioPosition): void {
    if (!this.canPlay() || !this.listener) return;
    const spatial = this.place(position, this.listener);
    if (phase === 'running') { this.playClip('slam', { gain: 0.3, spatial }); this.playClip('ignite', { gain: 0.26, rate: 0.7, delay: 0.15, spatial }); }
    else if (phase === 'resting') this.playClip('groanMetal', { gain: 0.24, rate: 0.7, spatial });
    else this.reactive('machine', 'sabotage', position, 'machine');
  }

  /** One slow bowed note, now and then two that disagree when the threat is close. */
  private scoreNote(mapId: AmbienceMap): void {
    const notes = SCORE_NOTES[mapId];
    const note = notes[Math.floor(Math.random() * notes.length) % notes.length];
    const gain = AUDIO_TUNING.scoreGain * (0.7 + 0.5 * this.tensionLevel);
    this.playClip('pad', { gain, rate: Math.pow(2, note / 12), bus: 'ambient' });
    if (Math.random() < 0.25 + 0.6 * this.tensionLevel) this.playClip('pad', { gain: gain * 0.6, rate: Math.pow(2, (note + (this.tensionLevel > 0.4 ? 13 : 7)) / 12), delay: 1.2, bus: 'ambient' });
  }

  /** A clip arrived from the worker: beds and rooms may be waiting for it. */
  private onClipReady(key: string): void {
    if (this.disposed) return;
    if (!key || key === `room:${this.ambienceMap}`) this.applyRoom();
    if ((!key || key === `bed:${this.ambienceMap}`) && this.ambient && !this.ambient.stopping && !this.ambient.air) this.addAirBed(this.ambient);
  }

  private applyRoom(): void {
    const context = this.context;
    if (!context || !this.room || !this.roomReturn || context.state === 'closed') return;
    const response = this.bank?.room(this.ambienceMap);
    try {
      if (response) this.room.buffer = response;
      this.roomReturn.gain.setTargetAtTime(response ? ROOM_ACOUSTICS[this.ambienceMap].wet : 0, context.currentTime, 0.1);
    } catch { /* closing */ }
  }

  /** The rendered air of the place, looped under the drones. */
  private addAirBed(graph: AmbientGraph): void {
    const context = this.context;
    const buffer = this.bank?.bed(graph.mapId);
    if (!context || !buffer) return;
    const source = context.createBufferSource();
    source.buffer = buffer; source.loop = true;
    const level = context.createGain();
    level.gain.value = AUDIO_TUNING.airBed;
    source.connect(level); level.connect(graph.output);
    graph.nodes.push(source, level);
    graph.air = source;
    // Not a member of `sources` when it arrives late: the graph's own voices decide when it ends.
    source.start(context.currentTime);
  }

  private startAmbientGraph(): void {
    const context = this.context;
    if (!context || context.state !== 'running' || this.disposed || !this.ambienceBus) return;
    if (this.ambient?.stopping) this.ambient = undefined;
    if (this.ambient) return;
    const nodes: AudioNode[] = [];
    const sources: AudioScheduledSourceNode[] = [];
    let graph: AmbientGraph | undefined;
    try {
      const output = context.createGain();
      nodes.push(output);
      graph = { output, nodes, sources, stopping: false, mapId: this.ambienceMap };
      output.gain.value = 0;
      output.connect(this.ambienceBus);

      const gainNode = (value: number, destination: AudioNode): GainNode => {
        const g = context.createGain();
        g.gain.value = value;
        g.connect(destination);
        nodes.push(g);
        return g;
      };
      const filter = (type: BiquadFilterType, frequency: number, q: number, destination: AudioNode): BiquadFilterNode => {
        const f = context.createBiquadFilter();
        f.type = type; f.frequency.value = frequency; f.Q.value = q;
        f.connect(destination);
        nodes.push(f);
        return f;
      };
      const osc = (type: OscillatorType, frequency: number, level: number, destination: AudioNode): OscillatorNode => {
        const o = context.createOscillator();
        o.type = type; o.frequency.value = frequency;
        o.connect(gainNode(level, destination));
        nodes.push(o); sources.push(o);
        return o;
      };
      const noiseLoop = (destination: AudioNode): AudioBufferSourceNode | undefined => {
        const buffer = this.getNoiseBuffer();
        if (!buffer) return undefined;
        const s = context.createBufferSource();
        s.buffer = buffer; s.loop = true;
        s.connect(destination);
        nodes.push(s); sources.push(s);
        return s;
      };
      const lfo = (frequency: number, depth: number, param: AudioParam): void => {
        const o = context.createOscillator();
        o.type = 'sine'; o.frequency.value = frequency;
        const g = context.createGain();
        g.gain.value = depth;
        o.connect(g); g.connect(param);
        nodes.push(o, g); sources.push(o);
      };

      // Drones only: the air itself is a rendered loop (see addAirBed).
      if (graph.mapId === 'merriweather-pier') {
        // Open water: the ground of the sound rises and falls like something breathing.
        const swell = gainNode(0.5, output);
        noiseLoop(filter('lowpass', 260, 0.7, swell));
        lfo(0.09, 0.42, swell.gain);
        const drone = filter('lowpass', 160, 0.8, output);
        osc('sine', 36.7, 0.42, drone);
        osc('sine', 55.4, 0.14, drone);
      } else if (graph.mapId === 'sterling-house') {
        // Two fluorescent ballasts not quite agreeing, and the wind working at a sash.
        const hum = filter('lowpass', 260, 0.7, output);
        osc('sine', 50, 0.3, hum); osc('sine', 100.3, 0.14, hum); osc('triangle', 99.6, 0.08, hum);
        const sash = gainNode(0.2, output), draught = filter('bandpass', 310, 11, sash);
        noiseLoop(draught); lfo(0.06, 70, draught.frequency); lfo(0.043, 0.16, sash.gain);
      } else if (graph.mapId === 'grand-aspen') {
        // Wind finding a note in a chimney, over a boiler far below.
        const flue = gainNode(0.3, output);
        const flueBand = filter('bandpass', 240, 14, flue);
        noiseLoop(flueBand);
        lfo(0.07, 60, flueBand.frequency);
        lfo(0.05, 0.22, flue.gain);
        const boiler = filter('lowpass', 130, 0.8, output);
        osc('sine', 49, 0.36, boiler);
        osc('sine', 49.4, 0.26, boiler);
      } else if (graph.mapId === 'starfall-galleria') {
        // Big empty hall: a mains chord and a neon transformer, almost a held note.
        const hum = filter('lowpass', 220, 0.7, output);
        osc('sine', 60, 0.3, hum);
        osc('sine', 90.4, 0.12, hum);
        osc('triangle', 119.5, 0.07, hum);
        const neon = gainNode(0.009, output);
        osc('sawtooth', 120, 1, filter('bandpass', 3200, 9, neon));
        lfo(0.23, 0.007, neon.gain);
      } else if (graph.mapId === 'hollow-lane') {
        const gust = gainNode(0.4, output);
        const gustBand = filter('bandpass', 900, 1.6, gust);
        noiseLoop(gustBand);
        lfo(0.11, 0.35, gust.gain);
        lfo(0.043, 420, gustBand.frequency);
        const drone = filter('lowpass', 140, 0.7, output);
        osc('sine', 41.2, 0.42, drone);
        osc('triangle', 61.9, 0.16, drone);
        lfo(0.03, 40, drone.frequency);
      } else if (graph.mapId === 'halcyon-ferry') {
        // Dead engines, one generator: a hum in the plates that leans as the ship does.
        const plates = filter('lowpass', 170, 0.9, output);
        osc('sine', 43.6, 0.36, plates);
        osc('triangle', 58.3, 0.16, plates);
        osc('sine', 87.6, 0.1, plates);
        lfo(0.08, 55, plates.frequency);
        const swell = gainNode(0.28, output);
        noiseLoop(filter('lowpass', 210, 0.7, swell));
        lfo(0.08, 0.2, swell.gain);
      } else if (graph.mapId === 'ashgrove-manor') {
        // A minor, beating organ-like drone.
        const drone = filter('lowpass', 300, 0.8, output);
        osc('sine', 65.41, 0.3, drone);
        osc('sine', 65.8, 0.2, drone);
        osc('sine', 77.78, 0.16, drone);
        osc('triangle', 98, 0.06, drone);
        lfo(0.03, 110, drone.frequency);
      } else if (graph.mapId === 'orpheum-theatre') {
        // An organ with the wind left on: one low pipe and its octave, breathing.
        const pipes = filter('lowpass', 240, 0.8, output);
        osc('sine', 51.9, 0.34, pipes);
        osc('sine', 52.3, 0.2, pipes);
        osc('triangle', 103.8, 0.06, pipes);
        lfo(0.045, 70, pipes.frequency);
      } else {
        // Two machines a few hertz apart, and a tired fluorescent tube.
        const hum = filter('lowpass', 150, 0.7, output);
        osc('sawtooth', 50, 0.2, hum);
        osc('triangle', 54.7, 0.18, hum);
        lfo(0.035, 60, hum.frequency);
        const buzz = gainNode(0.012, output);
        osc('square', 120, 1, filter('bandpass', 2400, 8, buzz));
        lfo(0.6, 0.008, buzz.gain);
      }

      // Shared dread layer, driven by setTension: a low bowed semitone that beats against itself.
      const tension = gainNode(0, output);
      const bow = filter('lowpass', 520, 1, tension);
      osc('sawtooth', 110, 0.3, bow);
      osc('sawtooth', 116.6, 0.3, bow);
      osc('sine', 58.3, 0.5, tension);
      lfo(0.13, 180, bow.frequency);
      graph.tension = tension;

      const ambientGraph = graph;
      const endedSources = new Set<AudioScheduledSourceNode>();
      for (const source of ambientGraph.sources) {
        source.onended = () => {
          endedSources.add(source);
          source.onended = null;
          if (endedSources.size === ambientGraph.sources.length) {
            this.disconnectGraph(ambientGraph);
            this.fadingAmbient.delete(ambientGraph);
            if (this.ambient === ambientGraph) this.ambient = undefined;
            if (this.ambienceRequested) this.startAmbientGraph();
          }
        };
      }
      this.ambient = ambientGraph;
      this.nextAmbientEventAt = 0;
      this.nextScoreAt = 0;
      const now = context.currentTime;
      output.gain.setValueAtTime(0, now);
      output.gain.linearRampToValueAtTime(AUDIO_TUNING.ambienceBed[ambientGraph.mapId], now + AUDIO_TUNING.ambienceFadeSeconds);
      tension.gain.setValueAtTime(this.tensionLevel * this.tensionLevel * AUDIO_TUNING.tensionMax, now);
      for (const source of ambientGraph.sources) source.start(now);
      this.addAirBed(ambientGraph);
    } catch {
      if (graph) this.stopGraph(graph);
      if (this.ambient === graph) this.ambient = undefined;
    }
  }

  private fadeAmbient(graph: AmbientGraph, seconds: number): void {
    const context = this.context;
    graph.stopping = true;
    this.fadingAmbient.add(graph);
    if (!context) return;
    try {
      graph.output.gain.cancelScheduledValues(context.currentTime);
      graph.output.gain.setTargetAtTime(0, context.currentTime, seconds / 6);
    } catch { /* Context may already be suspended or closed. */ }
    for (const source of graph.sources) {
      try { source.stop(context.currentTime + seconds); } catch { /* already stopped */ }
    }
    try { graph.air?.stop(context.currentTime + seconds); } catch { /* already stopped */ }
  }

  private getNoiseBuffer(): AudioBuffer | undefined {
    const context = this.context;
    if (!context) return undefined;
    if (!this.noiseBuffer) {
      const length = Math.max(1, Math.ceil(context.sampleRate * NOISE_BUFFER_SECONDS));
      const buffer = context.createBuffer(1, length, context.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buffer;
    }
    return this.noiseBuffer;
  }

  private busFor(bus: Bus | undefined): AudioNode | undefined {
    return (bus === 'ambient' ? this.ambienceBus : this.sfxBus) ?? this.master;
  }

  /** Play a rendered clip as a one-shot voice. Clips are peak-normalised, so `gain` is the peak level. */
  private playClip(name: SampleName, voice: ClipVoice): ActiveGraph | undefined {
    const context = this.context;
    const spatial = voice.spatial;
    if (!context || context.state !== 'running' || spatial?.attenuation === 0) return undefined;
    const peak = clampNumber(voice.gain * (spatial?.attenuation ?? 1), 0, CLIP_CAP);
    if (!this.makeRoom(peak, voice.bus === 'ambient')) return undefined;
    let graph: ActiveGraph | undefined;
    try {
      const buffer = this.bank?.sample(name);
      if (!buffer) return undefined;
      const source = context.createBufferSource();
      const level = context.createGain();
      graph = { nodes: [source, level], sources: [source], weight: peak, fade: level.gain, place: voice.bus === 'ambient' };
      const start = context.currentTime + clampNumber(voice.delay ?? 0, 0, MAX_DELAY);
      source.buffer = buffer;
      const rate = clampNumber(voice.rate ?? this.vary(0.05), 0.4, 3), end = clampNumber(voice.rateTo ?? rate, 0.3, 3);
      if (source.playbackRate) {
        source.playbackRate.value = rate;
        if (voice.rateTo) { source.playbackRate.setValueAtTime(rate, start); source.playbackRate.exponentialRampToValueAtTime(end, start + (voice.glide ?? 1)); }
      }
      const seconds = voice.loop ? Infinity : voice.length ?? (buffer.duration || 1) / Math.min(rate, end);
      level.gain.setValueAtTime(voice.loop ? 0 : peak, start);
      if (voice.loop) { source.loop = true; source.loopStart = 0.05; source.loopEnd = buffer.duration - 0.05; level.gain.setTargetAtTime(peak, start, 0.3); }
      else if (voice.length) level.gain.setTargetAtTime(0.0001, start + voice.length * 0.55, voice.length * 0.09);
      let input: AudioNode = source;
      if (voice.drive && voice.drive > 1 && typeof context.createWaveShaper === 'function') {
        const shaper = context.createWaveShaper();
        shaper.curve = this.curve(voice.drive);
        source.connect(shaper); graph.nodes.push(shaper);
        input = shaper;
      }
      input.connect(level);
      let head: AudioNode = level;
      const filters: Filter[] = [...(voice.filters ?? [])];
      if (voice.lowpass) filters.push(['lowpass', voice.lowpass, 0.5]);
      for (const [type, hz, q, db] of filters) {
        const f = context.createBiquadFilter();
        f.type = type; f.frequency.value = hz; f.Q.value = q ?? 0.5;
        if (db !== undefined && f.gain) f.gain.value = db;
        head.connect(f); graph.nodes.push(f);
        head = f;
      }
      this.connectOutput(head, graph, spatial, voice.bus, voice.room, seconds + (start - context.currentTime) > 0.5);
      this.trackGraph(graph);
      source.start(start, voice.loop ? 0.05 + Math.random() * 0.5 : 0);
      if (seconds !== Infinity) source.stop(start + seconds + 0.04);
      return graph;
    } catch {
      if (graph) { this.stopGraph(graph); this.activeGraphs.delete(graph); }
      return undefined;
    }
  }

  /** Soft overdrive, level-matched so more of it is rougher, not louder. */
  private curve(amount: number): Float32Array<ArrayBuffer> {
    const key = Math.round(amount * 4) / 4;
    let curve = this.curves.get(key);
    if (!curve) {
      curve = new Float32Array(513);
      for (let i = 0; i < 513; i++) curve[i] = Math.tanh((i / 256 - 1) * key) / Math.tanh(key) / Math.pow(key, 0.3);
      this.curves.set(key, curve);
    }
    return curve;
  }

  /** Room for one more voice? When the pool is full the quietest one fades out, if it is clearly quieter. */
  private makeRoom(level: number, place = false): boolean {
    if (place) { let n = 0; for (const g of this.activeGraphs) if (g.place) n++; if (n >= MAX_PLACE_VOICES) return false; }
    if (this.activeGraphs.size < MAX_VOICES) return true;
    let quietest: ActiveGraph | undefined;
    for (const g of this.activeGraphs) if ((g.weight ?? 1) < (quietest?.weight ?? 1)) quietest = g;
    if (!quietest || quietest.weight! > level * 0.6) return false;
    this.release(quietest, 0.02);
    return true;
  }

  /** Let a voice go without a click. */
  private release(graph: ActiveGraph, seconds: number): void {
    this.activeGraphs.delete(graph);
    const now = this.context?.currentTime;
    if (now === undefined || !graph.fade) { this.stopGraph(graph); return; }
    try {
      graph.fade.cancelScheduledValues(now);
      graph.fade.setTargetAtTime(0, now, seconds / 4);
      for (const source of graph.sources) source.stop(now + seconds * 1.5);
    } catch { this.stopGraph(graph); }
  }

  private playTone(voice: ToneVoice): void {
    const context = this.context;
    const spatial = voice.spatial;
    if (!context || context.state !== 'running' || !Number.isFinite(voice.frequency) || !Number.isFinite(voice.duration) || spatial?.attenuation === 0) return;
    if (!this.makeRoom(Math.abs(voice.gain) * (spatial?.attenuation ?? 1))) return;
    let graph: ActiveGraph | undefined;
    try {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      graph = { nodes: [oscillator, envelope], sources: [oscillator], weight: voice.gain * (spatial?.attenuation ?? 1), fade: envelope.gain };
      const start = context.currentTime + clampNumber(Number.isFinite(voice.delay) ? voice.delay! : 0, 0, 3);
      const length = clampNumber(voice.duration, 0.025, MAX_CUE_SECONDS);
      const peak = clampNumber(Math.abs(Number.isFinite(voice.gain) ? voice.gain : 0) * (spatial?.attenuation ?? 1), 0, CUE_CAP);
      const attack = clampNumber(voice.attack ?? 0.012, 0.003, Math.min(1.2, length * 0.8));
      const endFrequency = Number.isFinite(voice.endFrequency) ? voice.endFrequency! : voice.frequency;
      oscillator.type = voice.type ?? 'sine';
      oscillator.frequency.setValueAtTime(clampNumber(voice.frequency, 20, 12000), start);
      oscillator.frequency.exponentialRampToValueAtTime(clampNumber(endFrequency, 20, 12000), start + length);
      envelope.gain.setValueAtTime(0.0001, start);
      envelope.gain.linearRampToValueAtTime(Math.max(0.0001, peak), start + attack);
      envelope.gain.setTargetAtTime(0.0001, start + attack, Math.max(0.012, (length - attack) / 4));
      let head: AudioNode = envelope;
      oscillator.connect(envelope);
      if (voice.lowpass && Number.isFinite(voice.lowpass)) {
        const lp = context.createBiquadFilter();
        lp.type = 'lowpass'; lp.frequency.value = clampNumber(voice.lowpass, 60, 18000); lp.Q.value = 0.7;
        envelope.connect(lp);
        graph.nodes.push(lp);
        head = lp;
      }
      this.connectOutput(head, graph, spatial, voice.bus);
      this.trackGraph(graph);
      oscillator.start(start);
      oscillator.stop(start + length + 0.04);
    } catch {
      if (graph) { this.stopGraph(graph); this.activeGraphs.delete(graph); }
      /* Audio is an optional enhancement; never break gameplay. */
    }
  }

  private playNoise(voice: NoiseVoice): void {
    const context = this.context;
    const spatial = voice.spatial;
    if (!context || context.state !== 'running' || !Number.isFinite(voice.duration) || spatial?.attenuation === 0) return;
    if (!this.makeRoom(Math.abs(voice.gain) * (spatial?.attenuation ?? 1))) return;
    let graph: ActiveGraph | undefined;
    try {
      const buffer = this.getNoiseBuffer();
      if (!buffer) return;
      const length = clampNumber(voice.duration, 0.02, MAX_CUE_SECONDS);
      const source = context.createBufferSource();
      const filter = context.createBiquadFilter();
      const envelope = context.createGain();
      graph = { nodes: [source, filter, envelope], sources: [source], weight: voice.gain * (spatial?.attenuation ?? 1), fade: envelope.gain };
      const start = context.currentTime + clampNumber(Number.isFinite(voice.delay) ? voice.delay! : 0, 0, 3);
      const peak = clampNumber(Math.abs(Number.isFinite(voice.gain) ? voice.gain : 0) * (spatial?.attenuation ?? 1), 0, CUE_CAP);
      const attack = clampNumber(voice.attack ?? 0.012, 0.002, Math.min(1.2, length * 0.8));
      source.buffer = buffer;
      source.loop = true;
      filter.type = voice.filterType ?? 'bandpass';
      const center = clampNumber(Number.isFinite(voice.center) ? voice.center : 800, 40, 12000);
      filter.frequency.setValueAtTime(center, start);
      if (voice.sweepTo && Number.isFinite(voice.sweepTo)) filter.frequency.exponentialRampToValueAtTime(clampNumber(voice.sweepTo, 40, 12000), start + length);
      filter.Q.value = clampNumber(voice.q ?? 0.65, 0.1, 30);
      envelope.gain.setValueAtTime(0.0001, start);
      envelope.gain.linearRampToValueAtTime(Math.max(0.0001, peak), start + attack);
      envelope.gain.setTargetAtTime(0.0001, start + attack, Math.max(0.01, (length - attack) / 4));
      source.connect(filter);
      filter.connect(envelope);
      this.connectOutput(envelope, graph, spatial, voice.bus);
      this.trackGraph(graph);
      source.start(start, Math.random() * Math.max(0, NOISE_BUFFER_SECONDS - length - 0.05));
      source.stop(start + length + 0.04);
    } catch {
      if (graph) { this.stopGraph(graph); this.activeGraphs.delete(graph); }
      /* Ignore unsupported or unavailable audio operations. */
    }
  }

  private trackGraph(graph: ActiveGraph): void {
    this.activeGraphs.add(graph);
    const source = graph.sources[0];
    source.onended = () => {
      this.disconnectGraph(graph);
      this.activeGraphs.delete(graph);
    };
  }

  /** `lasting` sounds keep being re-placed while they play; short ones are over before the head has turned. */
  private connectOutput(source: AudioNode, graph: ActiveGraph, spatialMix?: SpatialAudioMix, bus?: Bus, room?: number, lasting = false): void {
    const destination = this.busFor(bus)!;
    if (spatialMix && this.context && typeof this.context.createStereoPanner === 'function') {
      let head = source, muffle: BiquadFilterNode | undefined;
      const tracked = lasting && !!spatialMix.follow;
      if (tracked || (spatialMix.lowpass !== undefined && Number.isFinite(spatialMix.lowpass) && spatialMix.lowpass < 15000)) {
        muffle = this.context.createBiquadFilter();
        muffle.type = 'lowpass';
        muffle.frequency.value = clampNumber(spatialMix.lowpass ?? 18000, 200, 18000);
        muffle.Q.value = 0.5;
        head.connect(muffle);
        graph.nodes.push(muffle);
        head = muffle;
      }
      const panner = this.context.createStereoPanner();
      panner.pan.value = clampNumber(spatialMix.pan, -1, 1);
      if (tracked && muffle) {
        const distance = this.context.createGain();
        distance.gain.value = 1;
        head.connect(distance);
        graph.nodes.push(distance);
        head = distance;
        graph.track = { follow: spatialMix.follow!, base: Math.max(0.02, spatialMix.attenuation), gain: distance.gain, pan: panner.pan, lowpass: muffle.frequency };
      }
      head.connect(panner);
      panner.connect(destination);
      graph.nodes.push(panner);
      source = panner;
    } else {
      source.connect(destination);
    }
    if (bus === 'dry' || !this.roomSends.length) return;
    const band = room ?? (!spatialMix || spatialMix.distance < 5 ? 0 : spatialMix.distance < 16 ? 1 : 2);
    source.connect(this.roomSends[Math.min(2, band + (spatialMix?.walls ? 1 : 0))]);
  }

  private stopGraph(graph: ActiveGraph): void {
    for (const source of graph.sources) {
      try { source.stop(); } catch { /* not started or already stopped */ }
    }
    this.disconnectGraph(graph);
  }

  private disconnectGraph(graph: ActiveGraph): void {
    for (const source of graph.sources) source.onended = null;
    for (const node of graph.nodes) {
      try { node.disconnect(); } catch { /* already disconnected */ }
    }
  }

  private canPlay(): boolean {
    return !this.disposed && this.context?.state === 'running' && !!this.master;
  }

  private updateMasterGain(seconds: number): void {
    const master = this.master;
    const context = this.context;
    if (!master || !context || context.state === 'closed') return;
    const target = this.mutedState ? 0 : MASTER_CAP * Math.pow(this.volume, VOLUME_CURVE);
    const now = context.currentTime;
    try {
      master.gain.cancelScheduledValues(now);
      master.gain.setTargetAtTime(target, now, Math.max(0.01, seconds));
    } catch { /* Context may be closing. */ }
  }

  private randomBetween(min: number, max: number): number { return min + Math.random() * (max - min); }
  /** ±fraction random pitch variation multiplier. */
  private vary(fraction: number): number { return 1 + (Math.random() * 2 - 1) * fraction; }
}
