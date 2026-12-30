/**
 * Procedural Web Audio layer for The Unseen (no asset files, no dependencies).
 *
 * Call `unlock()` directly from a trusted user gesture before requesting sounds.
 * No AudioContext is created and no sound is resumed automatically. The module
 * is optional: unsupported browsers simply receive silent, harmless no-ops.
 *
 * Graph:  voices / layers → [ambience bus | sfx bus] → muffle low-pass
 *         (blackout pressure drop) → master (user volume, perceptual curve)
 *         → DynamicsCompressor peak limiter → destination.
 *
 * Gain staging: individual voices peak at ≤0.26 (gunfire ≤0.48) and rarely sum above ~0.8;
 * the master at the default volume is ≈0.38 (≈ −8 dBFS for the loudest
 * stingers), so typical footsteps land around −30 dBFS and stingers around
 * −10 dBFS. The limiter (−8 dB threshold, 16:1) only catches stacked peaks.
 * Every one-shot voice is stopped after its envelope and disconnected on
 * `ended`; persistent layers (ambience, tension) are owned by one graph that
 * is faded and torn down as a unit. Call `update()` once per animation frame
 * to drive the heartbeat and sparse ambient events (no timers are used).
 */
import type { MapId, MotionBearing, Role, RoundWinner } from '../shared/protocol';
import type { OmenKind, ScanBand, ToolKind, WeaponKind } from '../shared/wave3';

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

export type RoundTransition = 'start' | 'end' | 'restart';
export type AudioRole = 'human' | 'entity';
export type AmbienceMap = MapId;
export type ImpactKind = 'chair' | 'crate' | 'barrier' | 'bottle' | 'case';
export interface AudioPosition { x: number; y: number; z: number }
export interface AudioListenerPose { position: AudioPosition; yaw: number }
export interface SpatialAudioMix {
  pan: number;
  attenuation: number;
  distance: number;
  /** Low-pass cutoff (Hz) approximating distance/behind-the-head muffling. */
  lowpass?: number;
}
export interface FootstepOptions {
  sprint?: boolean;
  crouch?: boolean;
  /** World position for remote footsteps; requires a listener (see `setListener`). */
  position?: AudioPosition;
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
const MAX_CUE_SECONDS = 4;
/** Silence distance (m) and half-loudness scale, sized for the 96x70 m spread maps. */
const MAX_SPATIAL_DISTANCE = 38;
const SPATIAL_REFERENCE = 8.5;
const MAX_VOICES = 72;
const NOISE_BUFFER_SECONDS = 2;

/** Mix levels: edit here when listening-testing. */
export const AUDIO_TUNING = {
  ambienceLevel: 0.9,
  ambienceFadeSeconds: 3.5,
  /** Bed level per map, matched by measured loudness (the manor drone was 8 dB over the facility). */
  ambienceBed: { 'research-facility': 0.12, 'hollow-lane': 0.085, 'ashgrove-manor': 0.07 } as Record<MapId, number>,
  tensionMax: 0.11,
  heartbeatMin: 0.06,
  heartbeatGain: 0.3,
  /** Beat interval at intensity 0 and 1 (seconds). */
  heartbeatSlow: 1.15,
  heartbeatFast: 0.42,
  /** Seconds between random ambient events. */
  ambientEventMin: 7,
  ambientEventMax: 18,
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
}

interface AmbientGraph extends ActiveGraph {
  output: GainNode;
  tension?: GainNode;
  mapId: AmbienceMap;
  stopping: boolean;
}

type Bus = 'sfx' | 'ambient';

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
  const pan = clampNumber((dx * rightX + dz * rightZ) / distance, -1, 1);
  const behind = clampNumber(-(dx * forwardX + dz * forwardZ) / distance, 0, 1);
  const near = Math.max(0, distance - 2);
  // Inverse-power rolloff tapered to exactly zero at the cut-off distance.
  const rolloff = 1 / (1 + Math.pow(near / SPATIAL_REFERENCE, 1.4));
  const taper = 1 - near / (MAX_SPATIAL_DISTANCE - 2);
  const attenuation = clampNumber(rolloff * taper, 0, 1);
  const lowpass = clampNumber(16000 - 9000 * behind - 9000 * (distance / MAX_SPATIAL_DISTANCE), 900, 18000);
  return { pan, attenuation, distance, lowpass };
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
        this.context = context;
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
  startAmbience(mapId?: AmbienceMap): void {
    this.ambienceRequested = true;
    if (mapId) this.setAmbienceMap(mapId);
    if (this.context?.state === 'running') this.startAmbientGraph();
  }

  /** Select the ambience map; crossfades if ambience is already playing. */
  setAmbienceMap(mapId: AmbienceMap): void {
    if (mapId !== 'research-facility' && mapId !== 'hollow-lane' && mapId !== 'ashgrove-manor') return;
    if (mapId === this.ambienceMap) return;
    this.ambienceMap = mapId;
    if (this.ambient && !this.ambient.stopping) {
      this.fadeAmbient(this.ambient, 1.6);
      this.ambient = undefined;
      if (this.ambienceRequested && this.context?.state === 'running') this.startAmbientGraph();
    }
  }

  /** Fade out and stop the persistent ambience graph and all in-flight one-shots. */
  stopAmbience(): void {
    this.ambienceRequested = false;
    this.heartbeatLevel = 0;
    this.tensionLevel = 0;
    if (this.ambient && !this.ambient.stopping) this.fadeAmbient(this.ambient, 1.1);

    // A room leave should silence in-flight effects too, but retain the context
    // so the same GameAudio instance can unlock and play again after rejoining.
    for (const active of [...this.activeGraphs]) {
      this.stopGraph(active);
      this.activeGraphs.delete(active);
    }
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

  /** Heartbeat intensity 0–1 (0 stops). Caller derives it from entity proximity. */
  setHeartbeat(intensity: number): void {
    this.heartbeatLevel = Number.isFinite(intensity) ? clampNumber(intensity, 0, 1) : 0;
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

    if (this.ambient && !this.ambient.stopping) {
      if (this.nextAmbientEventAt === 0) this.nextAmbientEventAt = now + this.randomBetween(4, 9);
      else if (now >= this.nextAmbientEventAt) {
        this.ambientEvent(this.ambient.mapId);
        this.nextAmbientEventAt = now + this.randomBetween(AUDIO_TUNING.ambientEventMin, AUDIO_TUNING.ambientEventMax);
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
        this.playTone({ frequency: 62, duration: 0.72, gain: 0.2, type: 'sawtooth', attack: 0.11, endFrequency: 48, spatial, lowpass: 900 });
        this.playTone({ frequency: 91, duration: 0.44, gain: 0.075, attack: 0.08, endFrequency: 73, spatial });
        this.playNoise({ duration: 0.28, gain: 0.045, center: 360, attack: 0.018, spatial });
        break;
      case 'whisper':
        this.playNoise({ duration: 1.35, gain: 0.09, center: 1100, sweepTo: 2300, q: 5, attack: 0.35, spatial });
        this.playNoise({ duration: 1.1, gain: 0.05, center: 2900, sweepTo: 1700, q: 6, attack: 0.3, delay: 0.2, spatial });
        this.playNoise({ duration: 0.9, gain: 0.05, center: 650, sweepTo: 520, q: 4, attack: 0.25, delay: 0.45, spatial });
        this.playTone({ frequency: 430, duration: 0.95, gain: 0.04, attack: 0.2, endFrequency: 295, spatial });
        break;
      case 'attack':
        this.playNoise({ duration: 0.24, gain: 0.12, center: 2600, sweepTo: 520, q: 1.4, attack: 0.02, spatial });
        this.playTone({ frequency: 78, duration: 0.34, gain: 0.26, type: 'sawtooth', attack: 0.012, endFrequency: 38, spatial, lowpass: 700 });
        this.playTone({ frequency: 148, duration: 0.22, gain: 0.08, type: 'square', attack: 0.012, endFrequency: 62, spatial, lowpass: 1200 });
        break;
      case 'flare':
        this.playNoise({ duration: 0.12, gain: 0.1, center: 4200, q: 0.7, attack: 0.003, spatial });
        this.playNoise({ duration: 1.6, gain: 0.045, center: 3000, q: 1.8, attack: 0.05, delay: 0.06, spatial });
        this.playTone({ frequency: 520, duration: 0.72, gain: 0.12, attack: 0.025, endFrequency: 1180, spatial });
        this.playTone({ frequency: 780, duration: 0.58, gain: 0.045, type: 'triangle', attack: 0.06, endFrequency: 1320, spatial });
        break;
      case 'pickup':
        this.playTone({ frequency: 660, duration: 0.24, gain: 0.16, attack: 0.008, endFrequency: 880 });
        this.playTone({ frequency: 990, duration: 0.32, gain: 0.11, attack: 0.1, endFrequency: 1180 });
        break;
      case 'roundStart':
        this.playTone({ frequency: 58, duration: 2.6, gain: 0.26, attack: 0.01, endFrequency: 28 });
        this.playNoise({ duration: 1.8, gain: 0.08, center: 180, filterType: 'lowpass', q: 0.7, attack: 0.02 });
        this.playTone({ frequency: 110, duration: 2.2, gain: 0.05, type: 'sawtooth', attack: 0.9, endFrequency: 116, lowpass: 900 });
        this.playTone({ frequency: 155.6, duration: 2.2, gain: 0.04, type: 'sawtooth', attack: 0.9, endFrequency: 147, lowpass: 900 });
        this.playTone({ frequency: 880, duration: 2.4, gain: 0.05, type: 'triangle', attack: 0.004, delay: 0.05 });
        this.playTone({ frequency: 1244, duration: 2, gain: 0.03, attack: 0.004, delay: 0.08 });
        break;
      case 'roundEnd':
        this.playTone({ frequency: 196, duration: 2.2, gain: 0.12, attack: 0.025, endFrequency: 98 });
        this.playTone({ frequency: 233, duration: 2.2, gain: 0.08, type: 'triangle', attack: 0.08, endFrequency: 117, delay: 0.1 });
        this.playNoise({ duration: 2, gain: 0.05, center: 600, sweepTo: 200, attack: 1.2 });
        this.playTone({ frequency: 50, duration: 2, gain: 0.2, attack: 0.01, endFrequency: 30, delay: 1.1 });
        break;
      case 'roundRestart':
        this.playTone({ frequency: 145, duration: 0.22, gain: 0.12, attack: 0.012 });
        this.playTone({ frequency: 220, duration: 0.22, gain: 0.12, attack: 0.012, delay: 0.23 });
        break;
      case 'reveal':
        this.playNoise({ duration: 1.3, gain: 0.09, center: 300, sweepTo: 3200, q: 2.5, attack: 1, spatial });
        this.playTone({ frequency: 38, duration: 1.6, gain: 0.22, attack: 0.6, endFrequency: 30, spatial });
        this.playTone({ frequency: 620, duration: 0.9, gain: 0.035, type: 'sawtooth', attack: 0.5, endFrequency: 880, delay: 0.4, spatial, lowpass: 2400 });
        break;
      case 'marked':
        this.playNoise({ duration: 0.9, gain: 0.07, center: 3800, q: 1.5, attack: 0.004, spatial });
        this.playTone({ frequency: 1480, duration: 0.5, gain: 0.05, type: 'square', attack: 0.004, endFrequency: 900, spatial, lowpass: 3000 });
        this.playTone({ frequency: 90, duration: 0.7, gain: 0.12, type: 'sawtooth', attack: 0.01, endFrequency: 60, spatial, lowpass: 800 });
        break;
      case 'incapacitated':
        this.playTone({ frequency: 82, duration: 2.6, gain: 0.24, type: 'sawtooth', attack: 0.01, endFrequency: 30, lowpass: 600 });
        this.playNoise({ duration: 1.2, gain: 0.12, center: 220, filterType: 'lowpass', q: 0.7, attack: 0.005 });
        this.playTone({ frequency: 3100, duration: 3.5, gain: 0.022, attack: 0.3 });
        break;
      case 'remoteIncapacitated':
        this.playTone({ frequency: 120, duration: 1.4, gain: 0.14, type: 'sawtooth', attack: 0.01, endFrequency: 40, spatial, lowpass: 900 });
        this.playNoise({ duration: 0.3, gain: 0.07, center: 900, q: 0.9, attack: 0.005, spatial });
        break;
      case 'hit':
        this.playTone({ frequency: 120, duration: 0.25, gain: 0.25, attack: 0.003, endFrequency: 45, spatial });
        this.playNoise({ duration: 0.12, gain: 0.11, center: 1400, q: 0.9, attack: 0.002, spatial });
        break;
      case 'throw':
        this.playNoise({ duration: 0.32, gain: 0.08, center: 500, sweepTo: 1800, q: 1.6, attack: 0.12, spatial });
        break;
      case 'disturb':
        this.playNoise({ duration: 0.45, gain: 0.09, center: 380, sweepTo: 900, q: 1.2, attack: 0.02, spatial });
        this.playTone({ frequency: 128, duration: 0.3, gain: 0.13, type: 'triangle', attack: 0.008, endFrequency: 74, spatial });
        this.playTone({ frequency: 210, duration: 0.5, gain: 0.03, type: 'sawtooth', attack: 0.1, endFrequency: 160, delay: 0.1, spatial, lowpass: 1100 });
        break;
      case 'motion':
        this.playTone({ frequency: 1320, duration: 0.12, gain: 0.05, attack: 0.004 });
        this.playTone({ frequency: 1760, duration: 0.1, gain: 0.03, attack: 0.004, delay: 0.14 });
        break;
      case 'flashlight':
        this.playNoise({ duration: 0.025, gain: 0.05, center: 3000, q: 3, attack: 0.002 });
        this.playTone({ frequency: 2200, duration: 0.025, gain: 0.015, type: 'square', attack: 0.002 });
        break;
      case 'wardLit':
        // Major third for hope, a tritone shimmer underneath so it never sounds safe.
        this.playTone({ frequency: 55, duration: 1.8, gain: 0.22, attack: 0.01, endFrequency: 41 });
        this.playTone({ frequency: 220, duration: 3.4, gain: 0.09, attack: 0.05 });
        this.playTone({ frequency: 277.2, duration: 3.2, gain: 0.07, attack: 0.12, delay: 0.08 });
        this.playTone({ frequency: 329.6, duration: 3, gain: 0.065, attack: 0.18, delay: 0.16 });
        this.playTone({ frequency: 440, duration: 2.8, gain: 0.05, type: 'triangle', attack: 0.25, delay: 0.24 });
        this.playTone({ frequency: 311.1, duration: 3.2, gain: 0.03, type: 'sawtooth', attack: 0.9, lowpass: 1600, delay: 0.3 });
        this.playTone({ frequency: 880, duration: 2.4, gain: 0.06, type: 'triangle', attack: 0.004, delay: 0.02 });
        this.playTone({ frequency: 1318.5, duration: 2, gain: 0.03, attack: 0.004, delay: 0.03 });
        this.playNoise({ duration: 2, gain: 0.04, center: 2400, sweepTo: 6000, q: 1.2, attack: 0.6 });
        break;
      case 'wardPulse':
        this.playTone({ frequency: 110, duration: 0.55, gain: 0.14, attack: 0.05, endFrequency: 104, spatial });
        this.playTone({ frequency: 220, duration: 0.45, gain: 0.05, type: 'triangle', attack: 0.06, spatial });
        this.playTone({ frequency: 329.6, duration: 0.5, gain: 0.025, attack: 0.1, spatial });
        this.playNoise({ duration: 0.4, gain: 0.03, center: 640, q: 6, attack: 0.08, spatial });
        break;
      case 'revive':
        this.playTone({ frequency: 261.6, duration: 1.4, gain: 0.07, attack: 0.15, spatial });
        this.playTone({ frequency: 392, duration: 1.3, gain: 0.05, attack: 0.2, delay: 0.08, spatial });
        this.playTone({ frequency: 523.3, duration: 1.1, gain: 0.03, type: 'triangle', attack: 0.25, delay: 0.16, spatial });
        break;
      case 'blackout':
        // Electrical failure crunch, mains dying, then a sub pressure drop.
        this.playNoise({ duration: 0.35, gain: 0.22, center: 1800, q: 0.6, attack: 0.002 });
        this.playTone({ frequency: 120, duration: 0.4, gain: 0.08, type: 'square', attack: 0.002, endFrequency: 40, lowpass: 2500 });
        for (const delay of [0.05, 0.13, 0.26]) this.playNoise({ duration: 0.04, gain: 0.1, center: 5000, q: 1.5, attack: 0.002, delay });
        this.playTone({ frequency: 100, duration: 1.2, gain: 0.06, type: 'sawtooth', attack: 0.01, endFrequency: 30, lowpass: 600 });
        this.playTone({ frequency: 70, duration: 1.8, gain: 0.25, attack: 0.02, endFrequency: 28, delay: 0.1 });
        break;
      case 'blackoutDistant':
        for (const delay of [0, 0.11, 0.3]) this.playNoise({ duration: 0.035, gain: 0.07, center: 3500, q: 1.5, attack: 0.002, delay, spatial });
        this.playTone({ frequency: 100, duration: 0.6, gain: 0.05, type: 'sawtooth', attack: 0.01, endFrequency: 50, lowpass: 800, spatial });
        break;
      case 'blackoutCast':
        this.playNoise({ duration: 0.7, gain: 0.08, center: 200, sweepTo: 2000, q: 1.2, attack: 0.5 });
        this.playTone({ frequency: 90, duration: 0.8, gain: 0.14, attack: 0.3, endFrequency: 45 });
        break;
      case 'decoyCast':
        this.playNoise({ duration: 0.3, gain: 0.05, center: 3000, sweepTo: 1200, q: 4, attack: 0.1 });
        this.playTone({ frequency: 600, duration: 0.25, gain: 0.03, type: 'triangle', attack: 0.05, endFrequency: 300 });
        break;
      case 'motionClear':
        this.playTone({ frequency: 660, duration: 0.07, gain: 0.06, attack: 0.004, endFrequency: 620 });
        this.playTone({ frequency: 440, duration: 0.09, gain: 0.045, attack: 0.004, delay: 0.1 });
        break;
      case 'exposedHiss':
        this.playNoise({ duration: 0.7, gain: 0.22, center: 3000, filterType: 'highpass', q: 0.7, attack: 0.01 });
        this.playNoise({ duration: 0.6, gain: 0.1, center: 7000, q: 2, attack: 0.02 });
        this.playTone({ frequency: 180, duration: 0.5, gain: 0.06, type: 'sawtooth', attack: 0.01, endFrequency: 90, lowpass: 1200 });
        break;
      case 'exposeSting':
        this.playTone({ frequency: 1568, duration: 0.4, gain: 0.035, type: 'triangle', attack: 0.005 });
        this.playTone({ frequency: 1661, duration: 0.35, gain: 0.02, attack: 0.01, delay: 0.02 });
        break;
      case 'empowered':
        this.playTone({ frequency: 55, duration: 1.2, gain: 0.12, type: 'sawtooth', attack: 0.4, endFrequency: 73, lowpass: 500 });
        this.playTone({ frequency: 36, duration: 1.5, gain: 0.2, attack: 0.3 });
        this.playNoise({ duration: 1, gain: 0.05, center: 300, q: 1, attack: 0.4 });
        break;
      case 'batteryLow':
        for (const delay of [0, 0.07, 0.19]) {
          this.playTone({ frequency: 120, duration: 0.03, gain: 0.03, type: 'square', attack: 0.002, lowpass: 2000, delay });
          this.playNoise({ duration: 0.03, gain: 0.03, center: 4000, q: 1.5, attack: 0.002, delay });
        }
        break;
      case 'batteryDead':
        this.playNoise({ duration: 0.02, gain: 0.09, center: 2500, q: 3, attack: 0.002 });
        this.playTone({ frequency: 1800, duration: 0.18, gain: 0.02, type: 'triangle', attack: 0.003, endFrequency: 300, delay: 0.02 });
        break;
      case 'roundWinHumans':
        this.playTone({ frequency: 130.8, duration: 3, gain: 0.08, attack: 0.6 });
        for (const [f, delay] of [[196, 0], [261.6, 0.18], [329.6, 0.36]] as const) this.playTone({ frequency: f, duration: 0.7, gain: 0.08, type: 'triangle', attack: 0.01, delay });
        this.playTone({ frequency: 392, duration: 2.6, gain: 0.07, attack: 0.05, delay: 0.54 });
        this.playTone({ frequency: 523.3, duration: 2.4, gain: 0.05, attack: 0.1, delay: 0.6 });
        this.playTone({ frequency: 369.99, duration: 2.2, gain: 0.015, type: 'sawtooth', attack: 1, lowpass: 1400, delay: 0.7 });
        break;
      case 'roundWinEntity':
        this.playTone({ frequency: 41, duration: 3, gain: 0.24, attack: 0.3, endFrequency: 36 });
        this.playTone({ frequency: 82.4, duration: 2.6, gain: 0.08, type: 'sawtooth', attack: 0.5, lowpass: 600 });
        this.playTone({ frequency: 98, duration: 2.6, gain: 0.06, type: 'sawtooth', attack: 0.6, lowpass: 600, delay: 0.2 });
        this.playTone({ frequency: 116.5, duration: 2.4, gain: 0.05, type: 'sawtooth', attack: 0.7, lowpass: 700, delay: 0.4 });
        this.playNoise({ duration: 2.4, gain: 0.06, center: 900, sweepTo: 180, q: 2, attack: 0.8 });
        break;
      case 'veilSizzle':
        for (const delay of [0, 0.035, 0.08]) this.playNoise({ duration: 0.05, gain: 0.07, center: 4200 * this.vary(0.2), q: 2.2, attack: 0.002, delay, spatial });
        this.playTone({ frequency: 3100, duration: 0.09, gain: 0.015, type: 'square', attack: 0.002, endFrequency: 2400, lowpass: 6000, spatial });
        break;
      case 'unveiled':
        // Room-wide shriek: gliding screech, inharmonic overtone, noise tear, sub hit.
        this.playTone({ frequency: 1300, duration: 1.4, gain: 0.1, type: 'sawtooth', attack: 0.02, endFrequency: 2500, lowpass: 5000 });
        this.playTone({ frequency: 1870, duration: 1.2, gain: 0.05, type: 'sawtooth', attack: 0.03, endFrequency: 1150, lowpass: 4800 });
        this.playNoise({ duration: 1.1, gain: 0.12, center: 3200, sweepTo: 900, q: 1.6, attack: 0.01 });
        this.playTone({ frequency: 48, duration: 1.4, gain: 0.26, attack: 0.005, endFrequency: 30 });
        break;
      case 'bindSeal':
        this.playTone({ frequency: 40, duration: 3, gain: 0.3, attack: 0.005, endFrequency: 26 });
        this.playNoise({ duration: 1.4, gain: 0.12, center: 160, filterType: 'lowpass', q: 0.7, attack: 0.003 });
        this.playTone({ frequency: 82.4, duration: 2.6, gain: 0.1, type: 'triangle', attack: 0.01, endFrequency: 61.7 });
        this.playTone({ frequency: 164.8, duration: 2.2, gain: 0.05, attack: 0.2, delay: 0.15 });
        this.playTone({ frequency: 246.9, duration: 2, gain: 0.035, attack: 0.3, delay: 0.25 });
        break;
      case 'snuff':
        this.playNoise({ duration: 0.9, gain: 0.16, center: 900, sweepTo: 220, q: 1.4, attack: 0.02 });
        this.playNoise({ duration: 0.5, gain: 0.08, center: 4200, sweepTo: 1500, q: 1, attack: 0.01 });
        this.playNoise({ duration: 1.8, gain: 0.08, center: 500, sweepTo: 1400, q: 0.9, attack: 0.5, delay: 0.2 });
        this.playTone({ frequency: 62, duration: 1.2, gain: 0.16, attack: 0.01, endFrequency: 36 });
        break;
      case 'snuffDistant':
        this.playTone({ frequency: 58, duration: 1, gain: 0.2, attack: 0.008, endFrequency: 34, spatial });
        this.playNoise({ duration: 0.4, gain: 0.05, center: 260, filterType: 'lowpass', q: 0.7, attack: 0.01, spatial });
        break;
      case 'bindingHour':
        for (const [f, delay] of [[130.8, 0], [196, 0.2], [261.6, 0.4], [329.6, 0.6], [392, 0.8]] as const) {
          this.playTone({ frequency: f, duration: 3.2 - delay, gain: 0.07, type: 'sawtooth', attack: 0.4, lowpass: 2200, delay });
          this.playTone({ frequency: f * 2, duration: 2.8 - delay, gain: 0.025, attack: 0.5, delay });
        }
        this.playTone({ frequency: 65.4, duration: 3.6, gain: 0.18, attack: 0.6 });
        this.playNoise({ duration: 3, gain: 0.04, center: 1800, sweepTo: 5000, q: 1.5, attack: 1.2 });
        break;
      case 'longDark':
        this.playTone({ frequency: 44, duration: 3.5, gain: 0.3, attack: 0.02, endFrequency: 24 });
        this.playTone({ frequency: 88, duration: 2.5, gain: 0.08, type: 'sawtooth', attack: 0.05, endFrequency: 44, lowpass: 400 });
        this.playNoise({ duration: 2.5, gain: 0.07, center: 300, sweepTo: 90, q: 1, attack: 0.3 });
        break;
      case 'clockTick':
        this.playNoise({ duration: 0.025, gain: 0.11, center: 3200, q: 4, attack: 0.002 });
        this.playTone({ frequency: 1400, duration: 0.04, gain: 0.03, type: 'triangle', attack: 0.002 });
        this.playTone({ frequency: 90, duration: 0.12, gain: 0.08, attack: 0.003, endFrequency: 60 });
        break;
      case 'pingBell':
        this.playTone({ frequency: 523.3, duration: 3, gain: 0.12, type: 'triangle', attack: 0.004, spatial });
        this.playTone({ frequency: 523.3 * 2.76, duration: 1.6, gain: 0.04, attack: 0.004, spatial });
        this.playTone({ frequency: 523.3 * 5.4, duration: 0.8, gain: 0.015, attack: 0.004, spatial });
        this.playTone({ frequency: 261.6, duration: 2.6, gain: 0.06, attack: 0.01, spatial });
        break;
      case 'pingCast':
        this.playTone({ frequency: 880, duration: 0.8, gain: 0.04, attack: 0.05, endFrequency: 860 });
        this.playNoise({ duration: 0.6, gain: 0.03, center: 2400, sweepTo: 900, q: 5, attack: 0.15 });
        break;
      case 'lanternTake':
        this.playNoise({ duration: 0.55, gain: 0.12, center: 500, sweepTo: 2600, q: 0.9, attack: 0.12, spatial });
        this.playNoise({ duration: 0.3, gain: 0.05, center: 3500, q: 1.2, attack: 0.05, delay: 0.15, spatial });
        this.playTone({ frequency: 110, duration: 0.5, gain: 0.06, attack: 0.1, endFrequency: 165, spatial });
        break;
      case 'lanternPlace':
        for (const [f, gain] of [[196, 0.06], [246.9, 0.05], [293.7, 0.045]] as const) this.playTone({ frequency: f, duration: 2.2, gain, type: 'triangle', attack: 0.5, spatial });
        this.playNoise({ duration: 1.2, gain: 0.04, center: 700, sweepTo: 1800, q: 1, attack: 0.5, spatial });
        break;
      case 'gutter':
        this.playNoise({ duration: 0.6, gain: 0.1, center: 1400, sweepTo: 250, q: 1.4, attack: 0.01, spatial });
        for (const delay of [0.05, 0.18, 0.4]) this.playNoise({ duration: 0.04, gain: 0.05, center: 2000, q: 1.5, attack: 0.002, delay, spatial });
        this.playNoise({ duration: 1.2, gain: 0.03, center: 600, sweepTo: 200, q: 3, attack: 0.3, delay: 0.3, spatial });
        break;
      case 'roundLose':
        this.playTone({ frequency: 311.1, duration: 2.6, gain: 0.08, type: 'sawtooth', attack: 0.05, endFrequency: 155.6, lowpass: 900 });
        this.playTone({ frequency: 293.7, duration: 2.4, gain: 0.07, attack: 0.05, endFrequency: 146.8 });
        this.playNoise({ duration: 2, gain: 0.05, center: 800, sweepTo: 150, attack: 1 });
        this.playTone({ frequency: 45, duration: 2, gain: 0.24, attack: 0.01, endFrequency: 28, delay: 0.9 });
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
  pickup(): void { this.playCue('pickup'); }
  /** Entity manifestation surge. */
  reveal(position?: AudioPosition): void { this.playCue('reveal', position); }
  /** Local entity marked by a flare. */
  marked(position?: AudioPosition): void { this.playCue('marked', position); }
  /** Incapacitation: local (full-screen) or a positioned remote player. */
  incapacitated(position?: AudioPosition): void { this.playCue(position ? 'remoteIncapacitated' : 'incapacitated', position); }
  /** Damage taken / heard. */
  hit(position?: AudioPosition): void { this.playCue('hit', position); }
  /** Prop thrown. */
  throwProp(position?: AudioPosition): void { this.playCue('throw', position); }

  /** Prop landing; loudness scales with impact speed (m/s), timbre with prop kind. */
  impact(kind: ImpactKind | string, speed: number, position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    const s = clampNumber(Number.isFinite(speed) ? speed / 8 : 0.5, 0.2, 1);
    if (kind === 'bottle') {
      this.playTone({ frequency: 2300 * this.vary(0.06), duration: 0.25, gain: 0.05 * s, type: 'triangle', attack: 0.002, endFrequency: 2100, spatial });
      this.playNoise({ duration: 0.1, gain: 0.06 * s, center: 5200, q: 2, attack: 0.002, spatial });
    } else if (kind === 'chair' || kind === 'barrier') {
      this.playTone({ frequency: 230 * this.vary(0.08), duration: 0.35, gain: 0.05 * s, type: 'square', attack: 0.002, endFrequency: 180, spatial, lowpass: 1500 });
      this.playTone({ frequency: 95, duration: 0.2, gain: 0.15 * s, attack: 0.002, endFrequency: 50, spatial });
      this.playNoise({ duration: 0.1, gain: 0.05 * s, center: 1800, attack: 0.002, spatial });
    } else {
      this.playTone({ frequency: 140 * this.vary(0.08), duration: 0.2, gain: 0.2 * s, attack: 0.002, endFrequency: 70, spatial });
      this.playNoise({ duration: 0.12, gain: 0.08 * s, center: 600, attack: 0.002, spatial });
    }
  }

  /** Convenience cue for a round start, end, or in-place restart. */
  roundTransition(transition: RoundTransition): void {
    this.playCue(transition === 'start' ? 'roundStart' : transition === 'end' ? 'roundEnd' : 'roundRestart');
  }

  /** Existing-client-compatible short UI tick. */
  ui(): void {
    if (this.canPlay()) this.playTone({ frequency: 740, duration: 0.055, gain: 0.045, attack: 0.004, endFrequency: 620 });
  }

  /**
   * Footsteps varying by role, sprint and crouch. Compatible with the original
   * `footstep(role)` call; pass `position` for a remote player's steps.
   */
  footstep(role: AudioRole, options: FootstepOptions = {}, listener?: AudioListenerPose): void {
    if (!this.canPlay()) return;
    const pose = listener ?? this.listener;
    const spatial = options.position && pose ? calculateSpatialAudioMix(options.position, pose) : undefined;
    if (options.position && !spatial) return;
    if (spatial?.attenuation === 0) return;
    const level = clampNumber((options.gain ?? 1) * AUDIO_TUNING.footstepGain, 0, 1.5)
      * (options.crouch ? 0.45 : options.sprint ? 1.05 : 0.75) * (options.position ? AUDIO_TUNING.remoteFootstepGain : 1) * (1 - this.hushLevel);
    if (level < 0.01) return;
    const d = clampNumber(Number.isFinite(options.delay) ? options.delay! : 0, 0, 2.9);
    if (role === 'entity') {
      this.playTone({ frequency: 52 * this.vary(0.08), duration: 0.22, gain: 0.15 * level, attack: 0.006, endFrequency: 38, spatial, delay: d });
      this.playNoise({ duration: 0.16, gain: 0.022 * level, center: 260, q: 0.7, attack: 0.01, spatial, delay: d });
      this.playNoise({ duration: 0.08, gain: 0.007 * level, center: 3200, q: 4, attack: 0.004, delay: d + 0.05, spatial });
    } else {
      this.playTone({ frequency: 100 * this.vary(0.08), duration: 0.11, gain: 0.11 * level, type: 'triangle', attack: 0.004, endFrequency: 62, spatial, delay: d });
      this.playNoise({ duration: options.sprint ? 0.09 : 0.07, gain: 0.03 * level, center: options.crouch ? 500 : options.sprint ? 1100 : 800, q: 0.8, attack: 0.003, spatial, delay: d });
      if (options.sprint) this.playNoise({ duration: 0.05, gain: 0.012 * level, center: 2400, q: 1.2, attack: 0.003, delay: d + 0.02, spatial });
    }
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
      : calculateSpatialAudioMix(position, pose);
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
    return mix;
  }

  private applyAmbienceLevel(seconds: number): void {
    const context = this.context;
    const bus = this.ambienceBus;
    if (!context || !bus || context.state === 'closed') return;
    const level = AUDIO_TUNING.ambienceLevel * (1 + AUDIO_TUNING.darkAmbienceBoost * (1 - this.lightBalance) - AUDIO_TUNING.darkAmbienceBoost * 0.5)
      * (1 - AUDIO_TUNING.voiceDuck * this.voiceActivity) * (1 - AUDIO_TUNING.hushDuck * this.hushLevel);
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
    this.playTone({ frequency: mix.frequency, duration: 0.16, gain: 0.12, attack: 0.004, spatial });
    this.playTone({ frequency: mix.frequency * 1.5, duration: 0.09, gain: 0.04, type: 'triangle', attack: 0.004, spatial });
    this.playTone({ frequency: mix.frequency * 0.75, duration: 0.28, gain: 0.05, attack: 0.01, delay: 0.18, spatial });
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
    this.playNoise({ duration: 0.9, gain: 0.07, center: 900, sweepTo: 1600, q: 1.4, attack: 0.6 });
    this.playNoise({ duration: 1.8, gain: 0.06, center: 1300, sweepTo: 500, q: 1.2, attack: 0.08, delay: 1 });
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
        .map(src => ({ source: src, mix: src.local || !pose ? { pan: 0, attenuation: src.local ? 1 : 0.5, distance: 0, lowpass: 18000 } : calculateSpatialAudioMix(src.position, pose) }))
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
    const spatial = sourcePosition && pose ? calculateSpatialAudioMix(sourcePosition, pose) : undefined;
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
    const v = this.vary(0.05);
    const tail = now - this.lastShotTailAt > (kind === 'rifle' ? 0.2 : 0.05);
    if (distant) {
      // A thud with a mid-range crack in it: 58 Hz alone vanished on laptop speakers.
      this.playNoise({ duration: 0.16, gain: kind === 'shotgun' ? 0.46 : 0.36, center: 620 * v, q: 0.6, attack: 0.003, spatial });
      if (lite) return;
      this.playTone({ frequency: 58 * v, duration: 0.35, gain: kind === 'shotgun' ? 0.44 : 0.32, attack: 0.004, endFrequency: 36, spatial });
      if (tail) {
        this.lastShotTailAt = now;
        this.playNoise({ duration: kind === 'shotgun' ? 1.8 : 1.3, gain: 0.16, center: 320, sweepTo: 160, filterType: 'lowpass', q: 0.6, attack: 0.03, delay: 0.05, spatial });
      }
      return;
    }
    if (kind === 'shotgun') {
      this.playNoise({ duration: 0.1, gain: 0.46, center: 1700 * v, q: 0.5, attack: 0.002, spatial });
      if (lite) return;
      this.playTone({ frequency: 56 * v, duration: 0.34, gain: 0.46, attack: 0.003, endFrequency: 30, spatial });
      this.playTone({ frequency: 120 * v, duration: 0.18, gain: 0.2, type: 'sawtooth', attack: 0.003, endFrequency: 45, spatial, lowpass: 1100 });
      if (tail) { this.lastShotTailAt = now; this.playNoise({ duration: 1.1, gain: 0.11, center: 700, sweepTo: 240, q: 0.6, attack: 0.02, delay: 0.04, spatial }); }
      if (local) this.playNoise({ duration: 0.05, gain: 0.05, center: 2600, q: 3, attack: 0.003, delay: 0.42, spatial });
    } else if (kind === 'pistol') {
      this.playNoise({ duration: 0.05, gain: 0.36, center: 3400 * v, q: 0.8, attack: 0.002, spatial });
      if (lite) return;
      this.playTone({ frequency: 95 * v, duration: 0.09, gain: 0.27, attack: 0.003, endFrequency: 50, spatial });
      this.playTone({ frequency: 240 * v, duration: 0.06, gain: 0.09, type: 'square', attack: 0.002, endFrequency: 110, spatial, lowpass: 2200 });
      if (tail) { this.lastShotTailAt = now; this.playNoise({ duration: 0.4, gain: 0.06, center: 1200, sweepTo: 500, q: 0.7, attack: 0.015, delay: 0.03, spatial }); }
    } else {
      this.playNoise({ duration: 0.06, gain: 0.42, center: 2600 * v, q: 0.6, attack: 0.002, spatial });
      if (lite) return;
      this.playTone({ frequency: 72 * v, duration: 0.13, gain: 0.34, attack: 0.003, endFrequency: 40, spatial });
      this.playTone({ frequency: 150 * v, duration: 0.08, gain: 0.13, type: 'sawtooth', attack: 0.002, endFrequency: 60, spatial, lowpass: 1500 });
      if (tail) { this.lastShotTailAt = now; this.playNoise({ duration: 0.55, gain: 0.08, center: 900, sweepTo: 380, q: 0.6, attack: 0.02, delay: 0.03, spatial }); }
    }
  }

  /** Gunshot placement: ordinary panning, but one continuous falloff that reaches across the map. */
  private shotMix(position: AudioPosition, pose: AudioListenerPose, distance: number): SpatialAudioMix | undefined {
    const mix = this.mapWideMix(position, pose, 0, 1);
    if (!mix) return undefined;
    const carry = 1 / (1 + Math.pow(Math.max(0, distance - 3) / AUDIO_TUNING.shotReference, 1.3));
    mix.attenuation = Math.max(AUDIO_TUNING.shotDistantFloor, carry);
    mix.lowpass = clampNumber(Math.min(mix.lowpass ?? 18000, 17000 * Math.exp(-distance / 16)), 700, 18000);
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
    this.playNoise({ duration: 0.025, gain: 0.07, center: 3800, q: 2.5, attack: 0.002 });
    this.playTone({ frequency: 1600, duration: 0.02, gain: 0.02, type: 'square', attack: 0.002, lowpass: 4000 });
  }

  /** Reload foley timed to the weapon's reload: mag out, mag in, slide/bolt (shotgun: shells, pump). */
  reload(kind: WeaponKind, reloadMs = 2000, position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    const span = clampNumber(reloadMs / 1000, 0.6, 2.9);
    const click = (delay: number, center: number, gain: number) => {
      this.playNoise({ duration: 0.035, gain, center, q: 2.2, attack: 0.002, delay, spatial });
      this.playTone({ frequency: center / 3, duration: 0.03, gain: gain * 0.35, type: 'square', attack: 0.002, delay, spatial, lowpass: 3000 });
    };
    if (kind === 'shotgun') {
      for (let i = 0; i < 4; i++) click(0.25 + i * span * 0.17, 2200 * this.vary(0.08), 0.06);
      click(span * 0.86, 1500, 0.08);
      click(span * 0.93, 1900, 0.08);
    } else {
      click(0.12, 1800, 0.06);
      this.playNoise({ duration: 0.12, gain: 0.025, center: 1200, q: 1.2, attack: 0.01, delay: 0.16, spatial });
      click(span * 0.55, 2400, 0.075);
      click(span * 0.82, kind === 'pistol' ? 3000 : 1600, 0.08);
      click(span * 0.86, kind === 'pistol' ? 3400 : 2100, 0.06);
    }
  }

  /** Weapon swap: cloth rustle and a latch. */
  weaponSwap(): void {
    if (!this.canPlay()) return;
    this.playNoise({ duration: 0.16, gain: 0.03, center: 900, sweepTo: 1600, q: 0.9, attack: 0.02 });
    this.playNoise({ duration: 0.03, gain: 0.05, center: 2800, q: 2, attack: 0.002, delay: 0.17 });
  }

  /** Unseen pounce: a tearing screech at launch. */
  pounce(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    this.playTone({ frequency: 920 * this.vary(0.06), duration: 0.5, gain: 0.18, type: 'sawtooth', attack: 0.015, endFrequency: 300, spatial, lowpass: 3200 });
    this.playTone({ frequency: 980, duration: 0.42, gain: 0.11, type: 'sawtooth', attack: 0.02, endFrequency: 340, spatial, lowpass: 2600 });
    this.playNoise({ duration: 0.45, gain: 0.14, center: 3200, sweepTo: 900, q: 1.6, attack: 0.01, spatial });
  }

  /** Pounce landing (and the knockdown it causes): a heavy body thud. */
  pounceLand(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    this.playTone({ frequency: 74, duration: 0.3, gain: 0.26, attack: 0.003, endFrequency: 34, spatial });
    this.playNoise({ duration: 0.14, gain: 0.08, center: 420, q: 0.8, attack: 0.003, spatial });
    this.playNoise({ duration: 0.3, gain: 0.03, center: 1600, sweepTo: 700, q: 1, attack: 0.01, delay: 0.05, spatial });
  }

  /** The Unseen grips a wall: claws on plaster and a little falling grit. */
  clingScrape(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    this.playNoise({ duration: 0.32, gain: 0.06, center: 2100, sweepTo: 800, q: 3, attack: 0.01, spatial });
    for (const d of [0.02, 0.09, 0.15]) this.playNoise({ duration: 0.03, gain: 0.04, center: 3600 * this.vary(0.15), q: 3, attack: 0.002, delay: d, spatial });
    this.playNoise({ duration: 0.6, gain: 0.015, center: 5200, q: 1.5, attack: 0.05, delay: 0.2, spatial });
  }

  /** Instant camera: shutter clack, the flash pop and the capacitor's recharge whine. */
  cameraFlash(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    this.playNoise({ duration: 0.02, gain: 0.17, center: 5200, q: 2, attack: 0.001, spatial });
    this.playNoise({ duration: 0.03, gain: 0.13, center: 3000, q: 2, attack: 0.001, delay: 0.06, spatial });
    this.playNoise({ duration: 0.06, gain: 0.18, center: 1400, q: 0.7, attack: 0.002, delay: 0.01, spatial });
    this.playTone({ frequency: 1700, duration: 1.3, gain: 0.022, attack: 0.25, endFrequency: 5400, delay: 0.15, spatial });
  }

  /** Scanner sweep: rising chirp, then 3/2/1 return beeps for a near/mid/far contact (none: a dull blip). */
  scanner(band?: ScanBand): void {
    if (!this.canPlay()) return;
    this.playTone({ frequency: 900, duration: 0.22, gain: 0.05, type: 'triangle', attack: 0.01, endFrequency: 2400 });
    const beeps = band === 'near' ? 3 : band === 'mid' ? 2 : band === 'far' ? 1 : 0;
    if (!beeps) { this.playTone({ frequency: 420, duration: 0.18, gain: 0.05, attack: 0.01, delay: 0.3 }); return; }
    const f = band === 'near' ? 2100 : band === 'mid' ? 1650 : 1250;
    for (let i = 0; i < beeps; i++) this.playTone({ frequency: f, duration: 0.07, gain: 0.07, type: 'square', attack: 0.003, delay: 0.3 + i * 0.12, lowpass: 5000 });
  }

  /** Med kit: zip, a spray hiss and a soft relief tone. */
  medkit(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    this.playNoise({ duration: 0.3, gain: 0.05, center: 2600, sweepTo: 4200, q: 2, attack: 0.01, spatial });
    this.playNoise({ duration: 0.45, gain: 0.035, center: 6000, q: 0.8, attack: 0.03, delay: 0.35, spatial });
    this.playTone({ frequency: 392, duration: 0.9, gain: 0.04, attack: 0.15, delay: 0.5, spatial });
  }

  /** Spare battery: a snap-in click and the torch filament warming up. */
  batterySwap(): void {
    if (!this.canPlay()) return;
    this.playNoise({ duration: 0.03, gain: 0.07, center: 2600, q: 2, attack: 0.002 });
    this.playTone({ frequency: 100, duration: 0.5, gain: 0.03, type: 'sawtooth', attack: 0.2, delay: 0.08, lowpass: 900 });
  }

  /** Feeding completed: wet, restrained, low. */
  feed(position?: AudioPosition): void {
    if (!this.canPlay()) return;
    const spatial = this.spatialFor(position);
    if (spatial?.attenuation === 0) return;
    for (const [d, c] of [[0, 260], [0.32, 340], [0.7, 220]] as const) {
      this.playNoise({ duration: 0.2, gain: 0.05, center: c, q: 3, filterType: 'lowpass', attack: 0.02, delay: d, spatial });
    }
    this.playTone({ frequency: 62, duration: 0.8, gain: 0.07, attack: 0.05, endFrequency: 44, spatial });
  }

  /** The Unseen dies (Purge): a long falling wail heard across the map, over a sub drop. */
  deathWail(position?: AudioPosition, listener?: AudioListenerPose): void {
    if (!this.canPlay()) return;
    const pose = listener ?? this.listener;
    const spatial = position && pose ? this.mapWideMix(position, pose, AUDIO_TUNING.wailFloor, 1) : undefined;
    this.playTone({ frequency: 720, duration: 2.8, gain: 0.13, type: 'sawtooth', attack: 0.05, endFrequency: 170, spatial, lowpass: 2600 });
    this.playTone({ frequency: 765, duration: 2.6, gain: 0.08, type: 'sawtooth', attack: 0.08, endFrequency: 150, spatial, lowpass: 2200 });
    this.playNoise({ duration: 2.4, gain: 0.07, center: 4200, sweepTo: 300, q: 1.2, attack: 0.04, spatial });
    this.playTone({ frequency: 62, duration: 3.2, gain: 0.2, attack: 0.1, endFrequency: 28, spatial });
  }

  /** A deep bell toll (Bell omen), heard map-wide from its position. */
  bell(position?: AudioPosition, listener?: AudioListenerPose): void {
    if (!this.canPlay()) return;
    const pose = listener ?? this.listener;
    const spatial = position && pose ? this.mapWideMix(position, pose, AUDIO_TUNING.bellFloor, 1) : undefined;
    const f0 = 98;
    for (const [ratio, gain, length] of [[0.5, 0.1, 4], [1, 0.12, 3.8], [1.19, 0.06, 3], [1.5, 0.05, 2.6], [2, 0.05, 2.2], [2.74, 0.03, 1.6], [3.01, 0.02, 1.2]] as const) {
      this.playTone({ frequency: f0 * ratio, duration: length, gain, attack: 0.004, spatial, lowpass: 3000 });
    }
    this.playNoise({ duration: 0.08, gain: 0.07, center: 1200, q: 1.2, attack: 0.002, spatial });
  }

  /** Omen stinger as the omen begins (non-spatial; the banner shows at the same time). */
  omen(kind: OmenKind): void {
    if (!this.canPlay()) return;
    // Shared: a low, held swell under a dissonant pair.
    this.playTone({ frequency: 49, duration: 2.6, gain: 0.14, attack: 0.5, endFrequency: 46 });
    this.playTone({ frequency: 233, duration: 2.2, gain: 0.03, type: 'triangle', attack: 0.6 });
    this.playTone({ frequency: 247, duration: 2.2, gain: 0.025, type: 'triangle', attack: 0.6 });
    if (kind === 'flicker') {
      for (let i = 0; i < 6; i++) this.playNoise({ duration: 0.04, gain: 0.06, center: 4200 * this.vary(0.25), q: 1.5, attack: 0.002, delay: 0.1 + i * 0.09 * this.vary(0.4) });
      this.playTone({ frequency: 120, duration: 0.9, gain: 0.04, type: 'square', attack: 0.01, lowpass: 1600 });
    } else if (kind === 'bloodMoon') {
      for (const f of [110, 130.8, 164.8]) this.playTone({ frequency: f, duration: 3.2, gain: 0.04, type: 'sawtooth', attack: 0.8, lowpass: 700 });
    } else if (kind === 'coldWind') {
      this.playNoise({ duration: 2.4, gain: 0.08, center: 500, sweepTo: 1800, q: 1.4, attack: 0.6 });
    } else if (kind === 'hush') {
      this.playNoise({ duration: 1.8, gain: 0.05, center: 2400, sweepTo: 300, q: 0.8, attack: 1.2 });
    }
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
    for (const node of [this.sfxBus, this.ambienceBus, this.voiceBus, ...this.echoNodes, this.muffle, this.master, this.limiter]) {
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
    const buffer = this.getNoiseBuffer();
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
      // Crackle: bright band-passed noise chopped by a fast LFO; body: low rumble.
      const crackleGain = context.createGain(); crackleGain.gain.value = 0.55; crackleGain.connect(sputterGain); nodes.push(crackleGain);
      const band = context.createBiquadFilter(); band.type = 'bandpass'; band.frequency.value = 1500; band.Q.value = 0.8; band.connect(crackleGain); nodes.push(band);
      const chop = context.createOscillator(); chop.type = 'sawtooth'; chop.frequency.value = 17.3;
      const chopDepth = context.createGain(); chopDepth.gain.value = 0.45; chop.connect(chopDepth); chopDepth.connect(crackleGain.gain);
      nodes.push(chop, chopDepth); sources.push(chop);
      const body = context.createBiquadFilter(); body.type = 'lowpass'; body.frequency.value = 280; body.Q.value = 0.7; nodes.push(body);
      const bodyGain = context.createGain(); bodyGain.gain.value = 0.9; body.connect(bodyGain); bodyGain.connect(sputterGain); nodes.push(bodyGain);
      const noiseSources: AudioBufferSourceNode[] = [];
      for (const target of [band, body]) {
        const s = context.createBufferSource(); s.buffer = buffer; s.loop = true; s.connect(target);
        nodes.push(s); sources.push(s); noiseSources.push(s);
      }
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
      chop.start(now);
      noiseSources.forEach((source, i) => source.start(now, Math.random() * (NOISE_BUFFER_SECONDS - 0.1) * (i ? 0.5 : 1)));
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
    return calculateSpatialAudioMix(position, this.listener);
  }

  private heartbeat(level: number, delay: number): void {
    const gain = AUDIO_TUNING.heartbeatGain * (0.35 + 0.65 * level);
    this.playTone({ frequency: 62, duration: 0.15, gain, attack: 0.006, endFrequency: 40, delay });
    this.playNoise({ duration: 0.08, gain: 0.05 * level, center: 90, filterType: 'lowpass', q: 0.7, attack: 0.004, delay });
    const dub = delay + 0.13 + 0.08 * (1 - level);
    this.playTone({ frequency: 55, duration: 0.13, gain: gain * 0.7, attack: 0.006, endFrequency: 38, delay: dub });
  }

  private ambientEvent(mapId: AmbienceMap): void {
    const spatial: SpatialAudioMix = { pan: this.randomBetween(-0.9, 0.9), attenuation: this.randomBetween(0.35, 0.85), distance: 15, lowpass: this.randomBetween(1200, 3200) };
    const bus: Bus = 'ambient';
    const pick = Math.floor(Math.random() * 3);
    if (mapId === 'hollow-lane') {
      if (pick === 0) {
        this.playNoise({ duration: 0.04, gain: 0.07, center: 3400, q: 1, attack: 0.002, spatial, bus });
        this.playNoise({ duration: 0.03, gain: 0.04, center: 2800, q: 1, attack: 0.002, delay: 0.07, spatial, bus });
      } else if (pick === 1) {
        this.playTone({ frequency: 520, duration: 3, gain: 0.03, attack: 1, endFrequency: 390, spatial, bus });
        this.playTone({ frequency: 527, duration: 2.6, gain: 0.015, attack: 1.1, endFrequency: 380, spatial, bus });
      } else {
        this.playTone({ frequency: 330, duration: 1.4, gain: 0.025, type: 'sawtooth', attack: 0.3, endFrequency: 250, spatial, bus, lowpass: 1400 });
      }
    } else if (mapId === 'ashgrove-manor') {
      if (pick === 0) {
        this.playTone({ frequency: 150, duration: 1.1, gain: 0.04, type: 'sawtooth', attack: 0.2, endFrequency: 118, spatial, bus, lowpass: 900 });
      } else if (pick === 1) {
        for (const delay of [0, 0.42, 0.84]) {
          this.playTone({ frequency: 90, duration: 0.12, gain: 0.12, attack: 0.002, endFrequency: 70, delay, spatial, bus });
          this.playNoise({ duration: 0.06, gain: 0.03, center: 400, attack: 0.002, delay, spatial, bus });
        }
      } else {
        this.playTone({ frequency: 523, duration: 3, gain: 0.025, type: 'triangle', attack: 0.004, spatial, bus });
        this.playTone({ frequency: 659, duration: 2.6, gain: 0.015, attack: 0.004, delay: 0.02, spatial, bus });
      }
    } else {
      if (pick === 0) {
        this.playTone({ frequency: 180, duration: 0.5, gain: 0.06, type: 'square', attack: 0.002, endFrequency: 90, spatial, bus, lowpass: 1600 });
        this.playNoise({ duration: 0.1, gain: 0.05, center: 2200, attack: 0.002, spatial, bus });
      } else if (pick === 1) {
        this.playTone({ frequency: 72, duration: 2.8, gain: 0.07, type: 'sawtooth', attack: 0.8, endFrequency: 54, spatial, bus, lowpass: 400 });
      } else {
        for (const delay of [0, 0.09, 0.21]) this.playNoise({ duration: 0.15, gain: 0.04, center: 5200, q: 3, attack: 0.002, delay, spatial, bus });
      }
    }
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

      if (graph.mapId === 'hollow-lane') {
        // Open-air dusk: gusting wind, a faint whistle, a sub drone underneath.
        const wind = filter('bandpass', 520, 0.9, gainNode(0.5, output));
        noiseLoop(wind);
        lfo(0.07, 320, wind.frequency);
        const gust = gainNode(0.55, output);
        const gustBand = filter('bandpass', 1500, 3, gust);
        noiseLoop(gustBand);
        lfo(0.11, 0.5, gust.gain);
        const drone = filter('lowpass', 140, 0.7, output);
        osc('sine', 41.2, 0.5, drone);
        osc('triangle', 61.9, 0.18, drone);
        lfo(0.03, 40, drone.frequency);
      } else if (graph.mapId === 'ashgrove-manor') {
        // Old house: a minor, beating organ-like drone and dusty room tone.
        const drone = filter('lowpass', 300, 0.8, output);
        osc('sine', 65.41, 0.38, drone);
        osc('sine', 65.8, 0.25, drone);
        osc('sine', 77.78, 0.22, drone);
        osc('triangle', 98, 0.07, drone);
        lfo(0.03, 110, drone.frequency);
        const room = filter('lowpass', 260, 0.7, gainNode(0.32, output));
        noiseLoop(room);
      } else {
        // Research facility: mains hum, ventilation, a flickering fluorescent buzz.
        const hum = filter('lowpass', 170, 0.7, output);
        osc('sawtooth', 50, 0.32, hum);
        osc('sine', 100, 0.14, hum);
        osc('triangle', 54.7, 0.22, hum);
        lfo(0.035, 60, hum.frequency);
        const vent = filter('lowpass', 420, 0.6, gainNode(0.4, output));
        noiseLoop(vent);
        lfo(0.05, 140, vent.frequency);
        const buzz = gainNode(0.012, output);
        osc('square', 120, 1, filter('bandpass', 2400, 8, buzz));
        lfo(0.6, 0.008, buzz.gain);
      }

      // Shared dread layer: two close sines beating ~7 Hz, driven by setTension.
      const tension = gainNode(0, output);
      osc('sine', 233.1, 0.5, tension);
      osc('sine', 240.2, 0.5, tension);
      osc('sawtooth', 58.3, 0.25, filter('lowpass', 220, 0.7, tension));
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
      const now = context.currentTime;
      output.gain.setValueAtTime(0, now);
      output.gain.linearRampToValueAtTime(AUDIO_TUNING.ambienceBed[ambientGraph.mapId], now + AUDIO_TUNING.ambienceFadeSeconds);
      tension.gain.setValueAtTime(this.tensionLevel * this.tensionLevel * AUDIO_TUNING.tensionMax, now);
      for (const source of ambientGraph.sources) source.start(now);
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

  private playTone(voice: ToneVoice): void {
    const context = this.context;
    const spatial = voice.spatial;
    if (!context || context.state !== 'running' || !Number.isFinite(voice.frequency) || !Number.isFinite(voice.duration) || spatial?.attenuation === 0) return;
    if (this.activeGraphs.size >= MAX_VOICES) return;
    let graph: ActiveGraph | undefined;
    try {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      graph = { nodes: [oscillator, envelope], sources: [oscillator] };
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
    if (this.activeGraphs.size >= MAX_VOICES) return;
    let graph: ActiveGraph | undefined;
    try {
      const buffer = this.getNoiseBuffer();
      if (!buffer) return;
      const length = clampNumber(voice.duration, 0.02, MAX_CUE_SECONDS);
      const source = context.createBufferSource();
      const filter = context.createBiquadFilter();
      const envelope = context.createGain();
      graph = { nodes: [source, filter, envelope], sources: [source] };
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

  private connectOutput(source: AudioNode, graph: ActiveGraph, spatialMix?: SpatialAudioMix, bus?: Bus): void {
    const destination = this.busFor(bus)!;
    if (spatialMix && this.context && typeof this.context.createStereoPanner === 'function') {
      let head = source;
      if (spatialMix.lowpass !== undefined && Number.isFinite(spatialMix.lowpass) && spatialMix.lowpass < 15000) {
        const muffle = this.context.createBiquadFilter();
        muffle.type = 'lowpass';
        muffle.frequency.value = clampNumber(spatialMix.lowpass, 200, 18000);
        muffle.Q.value = 0.5;
        head.connect(muffle);
        graph.nodes.push(muffle);
        head = muffle;
      }
      const panner = this.context.createStereoPanner();
      panner.pan.value = clampNumber(spatialMix.pan, -1, 1);
      head.connect(panner);
      panner.connect(destination);
      graph.nodes.push(panner);
    } else {
      source.connect(destination);
    }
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
