/**
 * One-stop wiring for gameplay feel: interpolated remotes/props, predicted
 * local camera, procedural camera motion, and snapshot-derived audio/effects.
 *
 * Display-only. The server stays authoritative for every position, health,
 * role, inventory and cooldown value; this controller only smooths what the
 * snapshots already say and plays cosmetic feedback.
 */
import { mapWithDoors } from '../../shared/doors';
import type { HauntKind, PhantomEvent, PhantomKind } from '../../shared/fear';
import type { AbilityName, MotionBearing, NoiseState, PlayerState, PropState, RoomSnapshot, Role, RoundWinner, ServerMessage, Vec3 } from '../../shared/protocol';
import { getMap } from '../../shared/maps/registry';
import { groundAt } from '../../shared/maps/mapRules';
import { walk } from '../../shared/movement';
import { overheadAt, spaceOf } from '../../shared/maps/space';
import { UNSEEN_HEIGHT, type UnseenMotion } from '../../shared/unseenMove';
import type { MovementIntent } from '../../shared/gameRules';
import { surfaceOf, UnseenPredictor, type UnseenMoment } from './unseenPredictor';
import { EXPOSE_MS, walkableAlong } from '../../shared/features';
import { isSoloSandbox } from '../clientInput';
import { carriedPropOffset } from '../../shared/physics';
import { CAMERA_LIMITS, CAMERA_PROFILES, CameraFeel } from './camera';
import { EVENT_THRESHOLDS, SnapshotEventDetector, bindingHourActive, lanternFields, lightFields, longDarkActive, objectiveFields, type FeelEvent } from './events';
import { evaluateProximity, type ProximityStep } from './proximity';
import { LocalMotionPredictor, RenderClock, ServerClock, SnapshotInterpolator, type CollideFn, type CommandCounter, type MoveCommand } from './interpolation';
import type { HandGesture } from '../visual/hands';
import type { CreatureMoment, CreatureMotion } from '../visual/clawHands';
import type { AudioListenerPose, AudioPosition, AudioRole, FootstepOptions, ImpactKind, RoundTransition, AudioCue, ChannelKind, FireSource } from '../audio';
import { REACTIVE_NOISE, findEntry, isActive, reactiveObjects } from '../../shared/reactive';
import { FIRE_JITTER_MS, rayWallDistance } from '../../shared/wave3Rules';
import { OMEN_COPY, OMEN_KINDS, WEAPONS, type OmenKind, type PhotoEvent, type ScanBand, type ToolKind, type WeaponKind } from '../../shared/wave3';
import { inferShotWeapon, omenEnvelope, springStep, WEAPON_FEEL } from '../visual/wave3Math';

/** Purge 'shot' event payload. */
export type ShotEventData = NonNullable<Extract<ServerMessage, { type: 'event' }>['shot']>;
export type Wave3WorldEffect = 'blast' | 'clingDust' | 'pounceLand' | 'killed' | 'feed' | 'knockdown';

export type FeelEffectKind = 'flare' | 'attack' | 'hit' | 'incapacitated' | 'reveal' | 'throw' | 'whisper' | 'disturb' | 'blackout' | 'decoy' | 'motion';

export interface CameraPoseOptions { crouching: boolean; roll: number; fovOffset: number; bobY: number }

/** Minimal world surface the controller needs; `FacilityWorld` satisfies it structurally. */
export interface FeelWorld {
  updatePlayers(players: PlayerState[], localId: string, now: number): void;
  updateProps(props: PropState[]): void;
  setCameraPosition(p: Vec3, yaw: number, pitch: number, crouching?: boolean): void;
  setCameraPose?(p: Vec3, yaw: number, pitch: number, options: CameraPoseOptions): void;
  playEffect?(kind: FeelEffectKind, position?: Vec3): void;
  /** First-person hands act out an ability. */
  playGesture?(gesture: HandGesture): void;
  /** What the local Unseen's body is doing (every frame), and what just happened to it. */
  setCreature?(motion: CreatureMotion | undefined): void;
  creatureMoment?(moment: CreatureMoment, strength?: number): void;
  /** The local player's flare leaves their hand. */
  throwFlare?(): void;
  // ---- Wave 3 (optional; FacilityWorld implements them) ----
  onShot?(shot: ShotEventData, localId: string, weapon?: WeaponKind): void;
  onPhoto?(photo: PhotoEvent, localId: string): void;
  fireLocal?(kind?: WeaponKind): void;
  playWave3Effect?(kind: Wave3WorldEffect, position?: Vec3): void;
  /** A living human was cut, shot or felled: blood, stains and a flinch. */
  wound?(wound: WoundVisual): void;
  /** A thrown bottle burst. */
  shatter?(position: Vec3, velocity?: Vec3): void;
  showHaunt?(kind: HauntKind, position: Vec3, now: number): void;
  clearHaunt?(): void;
  resetWave3?(): void;
}

export interface WoundVisual { playerId: string; position: Vec3; from?: Vec3; damage: number; local: boolean; down: boolean }

/** Minimal audio surface; `GameAudio` satisfies it structurally. */
export interface FeelAudio {
  footstep(role: AudioRole, options?: FootstepOptions): void;
  setListener(pose: AudioListenerPose | undefined): void;
  setHeartbeat(intensity: number): void;
  setTension(level: number): void;
  setAmbienceMap(mapId: RoomSnapshot['mapId']): void;
  update(): void;
  playCue(cue: AudioCue, position?: AudioPosition): void;
  impact(kind: ImpactKind | string, speed: number, position?: AudioPosition): void;
  noise(kind: string, sourcePosition?: AudioPosition): void;
  roundTransition(transition: RoundTransition): void;
  pickup(kind?: string): void;
  ui(): void;
  /** Shared path for real 'footsteps' noises and entity decoys (must stay identical). */
  footstepTrail(position: AudioPosition, steps?: number): void;
  wardPulse(position: AudioPosition, emphasis?: boolean): void;
  motionPing(bearing?: MotionBearing): void;
  containment(points: number, goal?: number, delay?: number): void;
  reviveRelief(position?: AudioPosition): void;
  roundEnd(winner: RoundWinner | undefined, localRole: Role | undefined): void;
  setChannel(kind: ChannelKind | undefined, progress?: number): void;
  setHunger(hunger: number, empowered: boolean): void;
  setExposed(active: boolean): void;
  setMuffle(amount: number): void;
  setFocus(active: boolean, burning: boolean): void;
  setPain(level: number): void;
  /** Lit-ward fraction, or undefined for a neutral bed (no wards / not playing). */
  setLightBalance(litFraction: number | undefined): void;
  setBindingHour(active: boolean): void;
  setLongDark(active: boolean): void;
  setEcho(active: boolean): void;
  setPresence(level: number, pan: number): void;
  pingBell(position: AudioPosition): void;
  snuffed(position: AudioPosition | undefined, near: boolean): void;
  /** Proximity flashlight crackle step 0–3 (see proximity.ts). */
  setFlicker(step: number): void;
  /** Flames to sonify this frame (carriers + dropped lanterns). */
  setFireSources(sources: readonly FireSource[]): void;
  // ---- Wave 3 (optional; GameAudio implements them) ----
  machineNote?(mapId: RoomSnapshot['mapId'], index: number, position: AudioPosition): number;
  machineTurn?(phase: 'running' | 'resting' | 'wrecked', position: AudioPosition): void;
  shot?(kind: WeaponKind, position?: AudioPosition): void;
  dryFire?(): void;
  reload?(kind: WeaponKind, reloadMs?: number, position?: AudioPosition): void;
  weaponSwap?(): void;
  pounce?(position?: AudioPosition): void;
  pounceLand?(position?: AudioPosition): void;
  clingScrape?(position?: AudioPosition, level?: number): void;
  land?(role: AudioRole, speed: number, position?: AudioPosition, feet?: number): void;
  blast?(position?: AudioPosition): void;
  tripAlarm?(position?: AudioPosition): void;
  stabWindup?(position?: AudioPosition): void;
  cameraFlash?(position?: AudioPosition): void;
  scanner?(band?: ScanBand): void;
  medkit?(position?: AudioPosition): void;
  batterySwap?(): void;
  feed?(position?: AudioPosition): void;
  deathWail?(position?: AudioPosition): void;
  hurt?(role: AudioRole, damage: number, position?: AudioPosition, voice?: number): void;
  moan?(position?: AudioPosition, voice?: number): void;
  landed?(damage: number): void;
  shatter?(position?: AudioPosition): void;
  bell?(position?: AudioPosition): void;
  omen?(kind: OmenKind): void;
  setOmen?(kind: OmenKind | undefined, level?: number): void;
  remoteHeart?(level: number, position: AudioPosition): void;
  phantom?(kind: PhantomKind, position: AudioPosition): void;
  /** An alarm, a bell, a television (shared/reactive.ts) begins or ends; 'sabotage': the great machine is wrecked. */
  reactive?(kind: string, phase: 'start' | 'stop' | 'sabotage', position: AudioPosition, id: string): void;
}

const PHANTOM_ID = 'phantom';

export interface FeelFrameInput { forward: number; strafe: number; sprint: boolean; crouch: boolean; yaw: number; pitch: number; jump?: boolean }

export interface FeelOptions {
  /** Sends one movement command to the server. */
  onCommand?: (command: MoveCommand) => void;
  reducedMotion?: boolean;
  /**
   * Default false: the controller smooths the crouch eye drop itself and passes
   * `crouching:false` with the drop folded into `bobY` (eye height 1.65 assumed).
   * Set true if `world.setCameraPose` applies its own (smoothed) crouch height.
   */
  worldHandlesCrouch?: boolean;
  /** Fixed delay for remotes; by default it adapts to the connection. */
  remoteDelayMs?: number;
}

export interface FeelCameraPose {
  /** Feet position (predicted); the world adds eye height. Sway already applied. */
  position: Vec3;
  yaw: number;
  pitch: number;
  roll: number;
  fovOffset: number;
  bobY: number;
  crouching: boolean;
}

export type LocalAbility = 'attack' | 'flare' | 'whisper' | 'disturb' | 'reveal' | 'motion' | 'flashlight' | 'blackout' | 'decoy' | 'ping';
export const LOCAL_ABILITIES: readonly LocalAbility[] = ['attack', 'flare', 'whisper', 'disturb', 'reveal', 'motion', 'flashlight', 'blackout', 'decoy', 'ping'];

const HUMAN_ABILITIES: ReadonlySet<LocalAbility> = new Set(['flare', 'flashlight', 'motion']);
const GESTURES: Partial<Record<LocalAbility, HandGesture>> = {
  attack: 'slash', flare: 'throw', motion: 'scan', flashlight: 'toggle', blackout: 'blackout', decoy: 'decoy', reveal: 'reveal', whisper: 'whisper', disturb: 'disturb',
};

/** Tuning for dread, remote footsteps and cosmetic cue gating. */
export const FEEL_TUNING = {
  /** Legacy continuous proximity curve (kept for `threatFromDistance`; drives nothing). */
  threatNear: 2,
  threatFar: 16,
  remoteFootstepEntityGain: 0.55,
  /** Cosmetic throttles used only when the server has not reported a cooldown for that ability. */
  localAttackThrottleMs: 1200,
  localFlareThrottleMs: 8000,
  localMirrorMs: { attack: 1200, flare: 8000, blackout: 15000, decoy: 9000, flashlight: 250, ping: 6000, motion: 2500, whisper: 7000, disturb: 6000, reveal: 12000 } as Partial<Record<LocalAbility, number>>,
  /** With server cooldowns: minimum gap covering the round trip before the snapshot echoes the new ready-at. */
  serverCooldownEchoMs: 400,
  /** Accept a local cue this early (ms) before the server ready-at (clock jitter). */
  cooldownToleranceMs: 80,
  /** Window in which a snapshot-derived cue and its server event count as the same occurrence. */
  dedupWindowMs: 1500,
  hitDedupWindowMs: 350,
  /** One mouth cries out at most this often, however fast it is being hit. */
  cryGapMs: { human: 450, entity: 900 },
  /** The wounded moan now and then for a while after going down, then fall quiet. */
  moanFirstMs: 3500,
  moanGapMs: 6500,
  moanForMs: 45_000,
  /** Default blackout radius if only the event (no snapshot entry) is known. */
  blackoutDefaultRadius: 9,
  blackoutMuffle: 0.7,
  blackoutTension: 0.35,
  /** Exposure sting for the human whose beam likely caught the entity. */
  exposeStingRange: 16,
  exposeStingCone: 0.82,
  /** Battery low flicker interval (ms) at 20 % and at 0 %. */
  batteryFlickerSlowMs: 4200,
  batteryFlickerFastMs: 1400,
  /** Dropped lanterns gutter this long (ms) after being dropped; sputter ramps over this window. */
  lanternGutterMs: 10_000,
  /** Veil burn rate (veil/s) that maps to full entity pain. */
  veilBurnFullRate: 0.35,
  /** How long (ms) a burn observation keeps pain/sizzle alive without a new snapshot drop. */
  veilBurnHoldMs: 260,
  /** Minimum gap between sizzle one-shots. */
  sizzleIntervalMs: 140,
  /** Wave 3: a server 'shot' by the local player within this window of a predicted local shot is the same shot. */
  localShotEchoMs: 450,
  /** Metres crawled between two scrapes of the claws. */
  crawlStride: 0.95,
  clingSway: 0.025,
  /** The eye is carried on into a surface it catches by at most this far (m), and comes straight back. */
  brace: 0.06,
  braceRate: 15,
  /** Speed (m/s) at which a catch or a landing is as hard as it gets. */
  hardImpact: 14,
  /** Pounce FOV kick (deg) at launch; knockdown eye drop (m), roll (rad) and pitch-up (rad). */
  pounceFov: 14,
  knockDrop: 1.15,
  knockRoll: 0.3,
  knockPitch: 0.22,
  /** Pounce landings within this distance shake the local camera. */
  pounceShakeRange: 5,
  /** The Unseen's own pounding pulse while unveiled (not a proximity signal). */
  unveiledHeartbeat: 0.75,
  /** How long a false friend stands there if you never check. */
  friendMs: 8000,
  /** Snuff heard as the close choking hiss within this distance; beyond it, a map-wide thud. */
  snuffNearRange: 12,
  /** Extra tension when every ward is dark (scaled by the dark fraction). */
  darkTension: 0.25,
  bindingHourTension: 0.2,
  longDarkTension: 0.35,
  /** Long Dark clock ticks during the final N ms. */
  longDarkTickMs: 15000,
  /** Echo presence: quantized to 3 levels inside `AUDIO_TUNING.presenceRange` (18 m). */
  presenceRange: 18,
  /** Smoothing time constant (s) for remote speed estimates used by flicker suppression. */
  remoteSpeedTau: 0.25,
};

/** One-shot cue de-duplication across snapshot-derived and event-derived sources. */
export class CueDedup {
  private readonly last = new Map<string, number>();
  /** Returns true (and records) if `key` was not claimed within `windowMs`. */
  claim(key: string, now: number, windowMs: number): boolean {
    const at = this.last.get(key);
    if (at !== undefined && now - at < windowMs) return false;
    this.last.set(key, now);
    if (this.last.size > 128) for (const [k, t] of this.last) if (now - t > 10_000) this.last.delete(k);
    return true;
  }
  lastAt(key: string): number { return this.last.get(key) ?? -Infinity; }
  clear(): void { this.last.clear(); }
}

/** Parse a bearing out of legacy motion-detector text when the event has no `bearing` field. */
export function parseMotionBearing(text: string): MotionBearing | undefined {
  const m = /\b(ahead|left|right|behind)\b/i.exec(text ?? '');
  return m ? (m[1].toLowerCase() as MotionBearing) : undefined;
}

/**
 * Whether a cosmetic local ability cue may play. Uses the server-owned
 * ready-at time when the latest snapshot carries one (plus a short echo
 * window for the round trip), otherwise the local mirror throttle.
 */
export function localCueReady(options: {
  readyAt?: number; serverNow?: number; sinceLastCueMs: number; mirrorMs: number;
}): boolean {
  const { readyAt, serverNow, sinceLastCueMs, mirrorMs } = options;
  if (typeof readyAt === 'number' && Number.isFinite(readyAt) && typeof serverNow === 'number' && Number.isFinite(serverNow)) {
    return serverNow >= readyAt - FEEL_TUNING.cooldownToleranceMs && sinceLastCueMs >= FEEL_TUNING.serverCooldownEchoMs;
  }
  return sinceLastCueMs >= mirrorMs;
}

export function createMapCollider(mapId: string, map = getMap(mapId)): CollideFn {
  return (from, dx, dz) => { const { x, z } = walk(map, { x: from.x, y: from.y ?? 0, z: from.z }, dx, dz); return { x, z }; };
}

export function threatFromDistance(distance: number): number {
  if (!Number.isFinite(distance)) return 0;
  return Math.max(0, Math.min(1, 1 - (distance - FEEL_TUNING.threatNear) / (FEEL_TUNING.threatFar - FEEL_TUNING.threatNear)));
}

/** How high a player's voice sits, 0..1: always the same for the same player. */
function voiceOf(id: string): number {
  let h = 7;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return (h % 101) / 100;
}

export class FeelController {
  private readonly clock = new ServerClock();
  private readonly interpolator = new SnapshotInterpolator();
  /** One numbering for both predictors: changing sides never sends the server an old number. */
  private readonly commands: CommandCounter = { seq: 0 };
  private readonly predictor = new LocalMotionPredictor(undefined, undefined, this.commands);
  private readonly unseen = new UnseenPredictor(this.commands);
  /** Eye height over the feet, easing between standing, hanging and flying. */
  private eye = 1.65;
  private leapFov = 0;
  private reaches = 0;
  private brace = 0;
  private braceSpeed = 0;
  private braceAlong: Vec3 = { x: 0, y: 0, z: 0 };
  private foreseen?: { at: number; hit: ReturnType<UnseenPredictor['foresee']> };
  private crawled = 0;
  /** Highest point of the feet in the current human jump or fall. */
  private jumpTop?: number;
  private lastFall = 0;
  /** Dead in Purge: whose shoulder the camera is at. */
  watching?: string;
  private readonly remoteLeaps = new Map<string, { leaping: boolean; x: number; y: number; z: number; crawled: number }>();
  private readonly camera = new CameraFeel();
  private readonly detector = new SnapshotEventDetector();
  private readonly dedup = new CueDedup();
  private machinePhase?: 'ready' | 'running' | 'resting' | 'wrecked';
  private machineStep = 0;
  /** Reactive things making their sound now. */
  private readonly sounding = new Map<string, { since: number; kind: string; position: Vec3 }>();
  private nextMachineNoteAt = 0;
  private readonly remoteSteps = new Map<string, { x: number; z: number; travelled: number }>();
  private readonly remoteSpeed = new Map<string, { x: number; z: number; speed: number }>();
  private readonly lastLocalCue = new Map<LocalAbility, number>();
  private snapshot?: RoomSnapshot;
  private map = getMap(undefined);
  get collisionMap() { return this.map; }
  private localId = '';
  private roomKey = '';
  private lastFrameAt = 0;
  private lastLocalAlive?: boolean;
  private lastYaw = 0;
  private lastPredicted?: Vec3;
  private proximityDistanceStep: ProximityStep = 0;
  private flicker: ProximityStep = 0;
  private nextFlickerAt = 0;
  private burnRate = 0;
  private burnSeenAt = -Infinity;
  /** Local human's beam is burning the entity (for the burning whine). */
  private beamBurningAt = -Infinity;
  private lastTickSecond = -1;
  // ---- Wave 3 ----
  private readonly reloads = new Map<string, number>();
  /** Who felled whom (event), until the snapshot shows the fall. */
  private readonly felledBy = new Map<string, string | undefined>();
  private readonly nextMoan = new Map<string, number>();
  private knock = 0;
  private wasKnocked = false;
  private lastLocalFireAt = -Infinity;
  private lastLocalReloadCueAt = -Infinity;
  private lastLocalSwapCueAt = -Infinity;
  private lastEquipped?: WeaponKind;
  private omenKey = '';
  private reducedMotion: boolean;
  private readonly worldHandlesCrouch: boolean;
  private readonly renderClock: RenderClock;
  /** Wall time minus frame time: turns even frame times into the wall times snapshots are stamped with. */
  private wallOffset?: number;

  constructor(private readonly world: FeelWorld, private readonly audio: FeelAudio, options: FeelOptions = {}) {
    this.reducedMotion = !!options.reducedMotion;
    this.worldHandlesCrouch = !!options.worldHandlesCrouch;
    this.renderClock = new RenderClock(undefined, options.remoteDelayMs);
    this.predictor.onCommand = this.unseen.onCommand = options.onCommand;
    this.unseen.onMoment = moment => this.moved(moment);
  }

  /** Server time the other players are drawn at right now (for lag compensation). */
  get viewTime(): number | undefined { return this.renderClock.now; }

  setReducedMotion(value: boolean): void { this.reducedMotion = value; }

  /**
   * Current proximity flicker step 0–3 for the local human's flashlight (0 for
   * the Unseen, echoes, or a light that is off). The world can read this each
   * frame to drive its visual flicker in lockstep with the audio crackle.
   */
  get flickerStep(): ProximityStep { return this.flicker; }

  /** Call for every `snapshot` message. */
  onSnapshot(snapshot: RoomSnapshot, localId: string, localNow = Date.now()): void {
    const key = `${snapshot.roomCode}:${snapshot.mapId}`;
    const changed = key !== this.roomKey || localId !== this.localId;
    if (changed || this.snapshot?.doors !== snapshot.doors) {
      this.map = mapWithDoors(snapshot.mapId,snapshot.doors);
      this.unseen.setMap(this.map);
      this.predictor.setCollision(createMapCollider(snapshot.mapId,this.map), (x, z) => groundAt(this.map, x, z));
    }
    if (changed) {
      this.interpolator.clear();
      this.predictor.reset();
      this.unseen.reset();
      this.remoteLeaps.clear();
      this.remoteSteps.clear();
      this.remoteSpeed.clear();
      this.interpolator.ground = (x, z) => groundAt(this.map, x, z);
      this.renderClock.reset();
      this.audio.setAmbienceMap(snapshot.mapId);
      if (snapshot.roomCode !== this.roomKey.split(':')[0]) this.detector.reset();
      this.roomKey = key;
      this.lastLocalAlive = undefined;
      this.proximityDistanceStep = 0;
    }
    this.localId = localId;
    this.clock.observe(snapshot.serverTime, localNow);
    this.renderClock.observe(this.clock.serverNow(localNow) - snapshot.serverTime);
    this.interpolator.push(snapshot);
    const local = snapshot.players.find(p => p.id === localId);
    if (local) {
      const lifeChanged = this.lastLocalAlive !== undefined && this.lastLocalAlive !== local.alive;
      const phaseChanged = !!this.snapshot && this.snapshot.phase !== snapshot.phase;
      // Under a beam the server renews the slow-down with every snapshot: until one says otherwise, it lasts.
      const exposedUntil = (local.exposedUntil ?? 0) - snapshot.serverTime > EXPOSE_MS - 60 ? Infinity : local.exposedUntil;
      this.predictor.setRules({ speed: { ...local, exposedUntil }, frozenUntil: local.knockedUntil }, this.clock.offsetMs);
      this.predictor.reconcile(local.position, localNow, lifeChanged || phaseChanged, local.ack);
      if (local.role === 'entity' && local.motion) {
        this.unseen.setRules({ ...local, exposedUntil }, this.clock.offsetMs);
        this.unseen.reconcile(local.position, local.motion, localNow, lifeChanged || phaseChanged, local.ack);
      } else this.unseen.reset();
      this.lastLocalAlive = local.alive;
    }
    this.wave3Snapshot(snapshot, local, localNow);
    this.moans(snapshot);
    this.reactiveSounds(snapshot);
    this.snapshot = snapshot;
    for (const event of this.detector.process(snapshot, localId)) this.handle(event, localNow);
  }

  /** Call for every `event` message. Replaces main.ts's per-event audio calls. */
  onEvent(msg: Extract<ServerMessage, { type: 'event' }>, localNow = Date.now()): void {
    const local = this.localPlayer();
    switch (msg.kind) {
      case 'roundStart':
        this.audio.roundTransition(msg.text === 'Room restarted' ? 'restart' : 'start');
        this.camera.reset();
        this.startle = undefined;
        this.audio.setHeartbeat(0);
        this.world.resetWave3?.();
        this.remoteLeaps.clear();
        this.reloads.clear();
        this.felledBy.clear();
        this.nextMoan.clear();
        break;
      case 'shot':
        if (msg.shot) this.shot(msg.shot, localNow);
        break;
      case 'pounce': {
        const at = msg.position ?? this.playerPosition(msg.playerId);
        // Our own leaps were heard the moment we made them; only a body bowled over is news.
        if (msg.targetId) {
          if (!this.dedup.claim(`bowled:${msg.targetId}`,localNow,600)) break;
          this.audio.pounceLand?.(msg.targetId === this.localId ? undefined : at);
          // Purge knocks a soldier over without sending a damage event.
          if (this.snapshot?.mode==='purge') this.cry(msg.targetId,'human',25,localNow);
          if (at) this.world.playWave3Effect?.('pounceLand',at);
          if (msg.playerId===this.localId) this.camera.addTrauma(0.25);
          break;
        }
        if (msg.playerId !== this.localId) this.audio.pounce?.(at);
        break;
      }
      case 'cling': {
        const at = msg.position ?? this.playerPosition(msg.playerId);
        if (msg.playerId === this.localId) break;
        this.audio.clingScrape?.(at);
        if (at) this.world.playWave3Effect?.('clingDust', at);
        break;
      }
      case 'stab':
        this.audio.stabWindup?.(msg.playerId === this.localId ? undefined : msg.position);
        if (msg.playerId === this.localId) this.world.playGesture?.('windup');
        break;
      case 'blast': {
        if (!msg.position) break;
        this.audio.blast?.(msg.position);
        this.world.playWave3Effect?.('blast', msg.position);
        const me = this.playerPosition(this.localId), d = me ? Math.hypot(msg.position.x - me.x, msg.position.z - me.z) : Infinity;
        if (d < 18) this.camera.addTrauma(0.6 * (1 - d / 18));
        break;
      }
      case 'alarm':
        if (msg.targetId) this.audio.tripAlarm?.(msg.position);
        break;
      case 'feed': {
        const at = msg.position ?? this.playerPosition(msg.playerId);
        if (!this.dedup.claim('feed', localNow, FEEL_TUNING.dedupWindowMs)) break;
        this.audio.feed?.(at);
        if (at) this.world.playWave3Effect?.('feed', at);
        break;
      }
      case 'killed': {
        const at = msg.position ?? this.playerPosition(msg.playerId);
        const victim = msg.playerId ? this.snapshot?.players.find(p => p.id === msg.playerId) : undefined;
        if (!this.dedup.claim(`killed:${msg.playerId ?? '?'}`, localNow, FEEL_TUNING.dedupWindowMs)) break;
        if (!victim || victim.role === 'entity') {
          this.audio.deathWail?.(at);
          if (at) this.world.playWave3Effect?.('killed', at);
          this.camera.addTrauma(0.35);
        } else this.audio.playCue('remoteIncapacitated', at);
        break;
      }
      case 'omen': {
        const kind = this.snapshot?.omen?.kind ?? omenFromText(msg.text);
        if (kind) this.omenStinger(kind, localNow);
        break;
      }
      case 'tool': {
        const tool = (msg.playerId ? this.snapshot?.players.find(p => p.id === msg.playerId)?.tool : undefined) ?? toolFromText(msg.text);
        const own = msg.playerId === this.localId;
        const at = own ? undefined : msg.position ?? this.playerPosition(msg.playerId);
        // Camera cues come with the 'photo' message; the scanner's own result with 'scan'.
        if (tool === 'medkit') this.audio.medkit?.(at);
        else if (tool === 'battery' && own) this.audio.batterySwap?.();
        break;
      }
      case 'scan':
        if (this.dedup.claim('scan', localNow, 300)) this.audio.scanner?.(msg.band);
        break;
      case 'roundEnd':
        if (msg.winner) this.audio.roundEnd(msg.winner, local?.role);
        else this.audio.roundTransition('end');
        this.silenceStates();
        break;
      case 'noise':
        // Legacy: server text is the only discriminator for flashlight/motion pings.
        if (/motion/i.test(msg.text)) {
          if (this.dedup.claim('motion', localNow, 300)) {
            if (/clear|no motion|nothing/i.test(msg.text)) this.audio.motionPing(undefined);
            else if (parseMotionBearing(msg.text)) this.audio.motionPing(parseMotionBearing(msg.text));
            else this.audio.playCue('motion');
          }
        } else if (/flashlight/i.test(msg.text)) {
          if (localNow - (this.lastLocalCue.get('flashlight') ?? -Infinity) > 1000) this.audio.playCue('flashlight');
        }
        break;
      case 'motion':
        if (this.dedup.claim('motion', localNow, 300)) this.audio.motionPing(msg.bearing ?? parseMotionBearing(msg.text));
        break;
      case 'ward':
        this.wardLit(localNow);
        break;
      case 'revive':
        this.revived(msg.playerId, msg.position, localNow);
        break;
      case 'blackout':
        this.blackout(msg.position, undefined, localNow);
        break;
      case 'hit': {
        const id = msg.playerId ?? '?';
        if (!this.dedup.claim(`hit:${id}`, localNow, FEEL_TUNING.hitDedupWindowMs)) break;
        this.struck(id, msg.damage ?? 25, msg.by, localNow);
        break;
      }
      case 'flare':
        // The local thrower already heard their own cue in onLocalAbility.
        if (msg.playerId !== this.localId && msg.position && this.dedup.claim(`flare:${msg.playerId ?? '?'}`, localNow, 600)) {
          this.audio.playCue('flare', msg.position);
          this.world.playEffect?.('flare', msg.position);
        }
        break;
      case 'shatter':
        if (!msg.position) break;
        this.audio.shatter?.(msg.position);
        this.world.shatter?.(msg.position, msg.velocity);
        break;
      case 'joined': case 'left': case 'role':
        this.audio.ui();
        break;
      case 'incapacitated':
        // The fall itself comes from the snapshot; here it is only known who did it.
        if (msg.playerId) this.felledBy.set(msg.playerId, msg.by);
        if (msg.by === this.localId && local?.role === 'entity') { this.audio.landed?.(60); this.world.creatureMoment?.('catch'); }
        break;
      // 'propMove' is derived from snapshots (with positions).
      default: {
        // Kinds the server is adding ("light is the weapon"); compared as strings until protocol.ts has them.
        const kind = msg.kind as string;
        if (kind === 'unveiled') this.unveiled(localNow);
        else if (kind === 'snuff') this.snuffed(msg.position, localNow);
        else if (kind === 'bindingHour') { if (this.dedup.claim('bindingHour', localNow, 5000)) this.audio.playCue('bindingHour'); }
        else if (kind === 'longDark') { if (this.dedup.claim('longDark', localNow, 5000)) this.audio.playCue('longDark'); }
        else if (kind === 'ping') {
          // Echo ping: humans (and echoes) hear a bell at the pinged location; the Unseen hears nothing.
          if (msg.position && local?.role === 'human' && this.dedup.claim('ping', localNow, 300)) this.audio.pingBell(msg.position);
        }
        else if (kind === 'bind' && this.dedup.claim('bind', localNow, FEEL_TUNING.dedupWindowMs)) {
          this.audio.playCue('bindSeal');
          this.camera.addTrauma(0.25);
        }
        break;
      }
    }
  }

  /** Immediate cosmetic feedback when the local player sends an ability. Gated by server cooldowns when known. */
  onLocalAbility(ability: LocalAbility, localNow = Date.now()): void {
    const local = this.localPlayer();
    if (!local || this.snapshot?.phase !== 'playing') return;
    // The first strike only tears away the disguise. Don't play a slash or predict a hit.
    if (local.disguise && ability==='attack') return;
    const echo = !!lightFields(local).echo;
    if (ability === 'ping' ? !echo : !local.alive) return;
    const role = local.role;
    const relevant = HUMAN_ABILITIES.has(ability) ? role === 'human' : ability === 'ping' || role === 'entity';
    if (!relevant || !this.cueReady(local, ability, localNow)) return;
    if (ability === 'flare' && typeof local.flares === 'number' && local.flares <= 0) return;
    // Unveiled, the Unseen can only run: the server refuses these.
    if ((ability === 'attack' || ability === 'blackout' || ability === 'decoy') && (lightFields(local).unveiledUntil ?? 0) > (this.clock.ready ? this.clock.serverNow(localNow) : localNow)) return;
    this.lastLocalCue.set(ability, localNow);
    const at = this.predictor.position ?? local.position;
    const gesture = GESTURES[ability];
    if (gesture) this.world.playGesture?.(gesture);
    switch (ability) {
      case 'attack':
        this.audio.playCue('attack');
        this.world.playEffect?.('attack', at);
        this.camera.addTrauma(0.12);
        break;
      case 'flare':
        this.audio.playCue('flare');
        this.world.throwFlare?.();
        break;
      case 'motion':
        this.audio.playCue('flashlight');
        this.world.playEffect?.('motion', at);
        break;
      case 'blackout':
        this.audio.playCue('blackoutCast');
        this.world.playEffect?.('blackout', at);
        this.camera.addTrauma(0.08);
        break;
      case 'decoy':
        this.audio.playCue('decoyCast');
        this.world.playEffect?.('decoy', at);
        break;
      case 'flashlight':
        this.audio.playCue('flashlight');
        break;
      case 'ping':
        this.audio.playCue('pingCast');
        break;
      // Whisper, disturb and reveal sound and show from the server's own answer, a moment later.
    }
  }

  /** Call for every `photo` message: world flash + shutter/flash audio. Returns nothing; polaroids are `world.renderPolaroid(photo)`. */
  onPhoto(photo: PhotoEvent, localNow = Date.now()): void {
    if (!photo || !photo.position || !this.dedup.claim(`photo:${photo.id}`, localNow, 5000)) return;
    this.world.onPhoto?.(photo, this.localId);
    this.audio.cameraFlash?.(photo.byId === this.localId ? undefined : photo.position);
    if (photo.caught && this.localPlayer()?.role === 'entity') { this.audio.playCue('exposedHiss'); this.camera.addTrauma(0.2); }
  }

  /**
   * Immediate cosmetic feedback for a local trigger pull (Purge). Returns false when the snapshot
   * says the shot cannot happen (empty magazine: dry click; reloading; faster than the weapon's
   * interval) — still send 'fire' to the server either way if you like; it decides.
   */
  onLocalFire(weapon?: WeaponKind, localNow = Date.now()): boolean {
    const local = this.localPlayer();
    const state = local?.weapon;
    if (!local || !local.alive || !state || this.snapshot?.phase !== 'playing') return false;
    const kind = weapon ?? state.equipped;
    const serverNow = this.clock.ready ? this.clock.serverNow(localNow) : undefined;
    if (serverNow !== undefined && (state.reloadUntil ?? 0) > serverNow) return false;
    const mag = state.ammo?.[kind]?.mag;
    if (typeof mag === 'number' && mag <= 0) {
      if (this.dedup.claim('dryFire', localNow, 250)) this.audio.dryFire?.();
      return false;
    }
    // Keep the server's cadence across a burst. Allow half a frame of early
    // input, leaving the rest of the server's jitter allowance for the network.
    const next = this.lastLocalFireAt + WEAPONS[kind].interval;
    if (localNow < next - Math.min(8, FIRE_JITTER_MS)) return false;
    this.lastLocalFireAt = Math.max(localNow, next);
    this.world.fireLocal?.(kind);
    this.audio.shot?.(kind);
    this.kickCamera(kind);
    return true;
  }

  private kickCamera(kind: WeaponKind): void {
    this.camera.addTrauma(WEAPON_FEEL[kind].trauma * (this.reducedMotion ? 0.3 : 1));
    this.camera.addKick(WEAPON_FEEL[kind].climb);
  }

  /** Immediate foley when the local soldier asks to reload or swap (the snapshot confirms it). */
  onLocalWeaponAction(action: 'reload' | 'swap', localNow = Date.now()): void {
    const state = this.localPlayer()?.weapon;
    if (!state) return;
    if (action === 'reload') {
      const ammo = state.ammo?.[state.equipped];
      if (ammo && (ammo.mag >= WEAPONS[state.equipped].magazine || ammo.reserve <= 0)) return;
      this.lastLocalReloadCueAt = localNow;
      this.audio.reload?.(state.equipped, WEAPONS[state.equipped].reloadMs);
    } else {
      this.lastLocalSwapCueAt = localNow;
      this.audio.weaponSwap?.();
    }
  }

  /**
   * Call once per animation frame. Updates remote/prop meshes and the camera,
   * drives footsteps/flicker/listener/state layers, and returns the pose it applied.
   * `frameTime` (requestAnimationFrame's) paces all motion: wall time is whole milliseconds and
   * read whenever the script happens to run, which shows as uneven steps.
   */
  frame(wallNow: number, input: FeelFrameInput, frameTime = wallNow): FeelCameraPose | undefined {
    if (this.wallOffset === undefined || Math.abs(wallNow - frameTime - this.wallOffset) > 50) this.wallOffset = wallNow - frameTime;
    const localNow = frameTime + this.wallOffset;
    const dt = this.lastFrameAt ? Math.max(0, Math.min(0.1, (frameTime - this.lastFrameAt) / 1000)) : 0;
    this.lastFrameAt = frameTime;
    const snapshot = this.snapshot;
    if (!snapshot) { this.audio.update(); return undefined; }
    const serverNow = this.clock.serverNow(localNow);
    const renderTime = this.renderClock.advance(serverNow, dt * 1000);
    const sampled = this.interpolator.sample(renderTime);
    const local = snapshot.players.find(p => p.id === this.localId);
    const playing = snapshot.phase === 'playing';
    const climber = !!local && local.role === 'entity' && !!local.motion && this.unseen.ready;
    const body = climber ? this.unseen.motion : undefined;
    const clinging = !!local && local.alive && !!body?.grip;
    const knocked = !!local && local.alive && (local.knockedUntil ?? 0) > serverNow;
    const canMove = !!local && local.alive && playing && !knocked;
    const crouch = canMove && input.crouch && !clinging && !body?.air;
    const sprint = canMove && input.sprint && !crouch && !local?.lantern;
    // The server hears us (at least where we look) for as long as we are in the round.
    const listening = !!local && playing && (local.alive || !!local.echo);
    const role: Role = local?.role ?? 'human';
    const intent = { forward: input.forward, strafe: input.strafe, sprint: input.sprint, crouch: input.crouch, jump: !!input.jump, yaw: input.yaw };
    const predicted = local
      ? climber ? this.unseen.step(localNow, dt, listening ? { ...intent, pitch: input.pitch } : undefined) ?? local.position
        : this.predictor.step(localNow, dt, { canMove: listening, frozen: !canMove && !local.echo, role, intent }) ?? local.position
      : undefined;

    const players = sampled.players.filter(p => p.id !== this.localId);
    if (local && predicted) players.push({ ...local, ...(body ? { cling: body.grip ? { normal: body.grip, since: local.cling?.since ?? 0 } : undefined, leaping: body.leaping } : {}), position: predicted, rotation: canMove ? input.yaw : local.rotation, crouching: crouch });
    const props = sampled.props.map(prop => {
      if (!predicted || prop.carrierId !== this.localId) return prop;
      const offset = carriedPropOffset(input.yaw);
      return { ...prop, position: { x: predicted.x + offset.x, y: 1.1, z: predicted.z + offset.z }, rotation: prop.rotation };
    });
    const friend = this.falseFriend(predicted, input.yaw, !!local?.flashlightOn, localNow, dt);
    this.world.updatePlayers(friend ? [...players, friend] : players, this.localId, localNow);
    this.world.updateProps(props);
    this.remoteFootsteps(players, dt);
    this.trackRemoteSpeed(players, dt);

    if (!local || !predicted) { this.silenceStates(); this.audio.update(); return undefined; }
    this.lastYaw = input.yaw;
    this.lastPredicted = predicted;
    const alive = playing && local.alive;

    // Coarse proximity warning (see proximity.ts): flashlight crackle only — no heartbeat, no FOV squeeze.
    let flicker: ProximityStep = 0;
    if (playing && role === 'human') {
      let nearest: PlayerState | undefined;
      let nearestDistance = Infinity;
      for (const other of players) {
        if (other.id === this.localId || !other.alive || other.role === role) continue;
        const d = Math.hypot(other.position.x - predicted.x, other.position.z - predicted.z);
        if (d < nearestDistance) { nearestDistance = d; nearest = other; }
      }
      const result = evaluateProximity({
        distance: nearestDistance, entityCrouching: nearest?.crouching, entitySpeed: nearest ? this.remoteSpeed.get(nearest.id)?.speed : 0,
        entityHunger: nearest?.hunger, previousDistanceStep: this.proximityDistanceStep,
      });
      this.proximityDistanceStep = result.distanceStep;
      flicker = result.step;
    } else this.proximityDistanceStep = 0;

    const insideBlackout = alive && (snapshot.blackouts ?? []).some(b => b.until > serverNow && Math.hypot(b.position.x - predicted.x, b.position.z - predicted.z) <= b.radius);
    const exposed = alive && role === 'entity' && (local.exposedUntil ?? 0) > serverNow;
    const hunger = role === 'entity' && typeof local.hunger === 'number' ? local.hunger : 0;
    const empowered = alive && role === 'entity' && hunger >= EVENT_THRESHOLDS.hungerEmpowered;
    const channel = alive && local.channel && local.channel.endsAt > serverNow ? local.channel : undefined;
    const light = lightFields(local);
    const burning = alive && role === 'entity' && localNow - this.burnSeenAt < FEEL_TUNING.veilBurnHoldMs;
    const unveiled = alive && role === 'entity' && (light.unveiledUntil ?? 0) > serverNow;
    const focusing = alive && role === 'human' && !!light.focusing && local.flashlightOn !== false;
    const echo = playing && !!light.echo;
    const wards = snapshot.wards ?? [];
    const litFraction = wards.length ? wards.filter(w => w.lit).length / wards.length : undefined;
    const bindingHour = playing && bindingHourActive(snapshot);
    const longDark = playing && longDarkActive(snapshot, serverNow);
    const objectiveTension = !playing || litFraction === undefined ? 0
      : (1 - litFraction) * FEEL_TUNING.darkTension + (bindingHour ? FEEL_TUNING.bindingHourTension : 0) + (longDark ? FEEL_TUNING.longDarkTension : 0);

    this.remoteClimbs(players, predicted);
    this.knock += ((knocked ? 1 : 0) - this.knock) * Math.min(1, dt * (knocked ? 9 : 3));
    if (knocked && !this.wasKnocked) { this.camera.addTrauma(0.45); this.world.playWave3Effect?.('knockdown', predicted); }
    this.wasKnocked = knocked;

    const velocity = climber ? this.unseen.velocity : this.predictor.velocity;
    if (clinging) {
      // Claws finding their next hold.
      this.crawled += Math.hypot(velocity.x, velocity.y, velocity.z) * dt;
      // A hand comes down (and is heard) at every whole reach.
      if (this.crawled > FEEL_TUNING.crawlStride) { this.crawled -= FEEL_TUNING.crawlStride; this.reaches++; this.audio.clingScrape?.(undefined, 0.45); }
    }
    this.creature(body, intent, velocity, crouch, localNow);
    if (body?.air) this.lastFall = Math.min(this.lastFall, velocity.y);
    const airHeight = body ? (body.air ? Math.max(0, predicted.y - groundAt(this.map, predicted.x, predicted.z)) : 0) : this.predictor.airHeight;
    if (role === 'human') {
      if (airHeight > 0.05) this.jumpTop = Math.max(this.jumpTop ?? predicted.y, predicted.y);
      else if (this.jumpTop !== undefined) {
        if (canMove) this.audio.land?.('human', Math.sqrt(19.6 * Math.max(0, this.jumpTop - predicted.y)), undefined, predicted.y);
        this.jumpTop = undefined;
      }
    } else this.jumpTop = undefined;
    const feel = this.camera.update({
      dt, time: localNow / 1000, role, speed: clinging || body?.air ? 0 : Math.hypot(velocity.x, velocity.z), sprint, crouch, height: airHeight,
      alive: local.alive, health: local.health, maxHealth: snapshot.settings.humanHealth || 100,
      marked: role === 'entity' && local.markedUntil > serverNow, threat: 0, reducedMotion: this.reducedMotion,
      dread: insideBlackout ? 1 : 0, exposed: exposed || burning || unveiled, empowered, channeling: !!channel,
    });
    if (feel.footstep && canMove && !clinging && !body?.air) this.audio.footstep(local.disguise?'human':role, { sprint, crouch, feet: predicted.y });

    [this.brace, this.braceSpeed] = springStep(this.brace, this.braceSpeed, FEEL_TUNING.braceRate, dt);
    const brace = this.reducedMotion ? 0 : Math.min(FEEL_TUNING.brace, this.brace);
    const position = {
      x: predicted.x + Math.cos(input.yaw) * feel.swayX - this.braceAlong.x * brace,
      y: predicted.y - this.braceAlong.y * brace,
      z: predicted.z - Math.sin(input.yaw) * feel.swayX - this.braceAlong.z * brace,
    };
    let bobY = this.worldHandlesCrouch ? feel.bobY + feel.crouchBlend * CAMERA_LIMITS.crouchDrop : feel.bobY;
    let roll = feel.roll, fovOffset = feel.fovOffset, pitchOffset = feel.pitchOffset;
    if (body && local.alive) {
      const grip = body.grip;
      const height = grip ? (grip.y ? UNSEEN_HEIGHT - 0.3 : 0.95) : 1.65;
      this.eye += (height - this.eye) * (1 - Math.exp(-dt * 11));
      // Never through the ceiling.
      const over = overheadAt(spaceOf(this.map), predicted.x, predicted.z, predicted.y + UNSEEN_HEIGHT - 0.05);
      const eye = Math.min(this.eye, over === undefined ? Infinity : Math.max(0.5, over - predicted.y - 0.25));
      bobY = (clinging || body.air ? 0 : bobY) + eye - 1.65;
      const motion = this.reducedMotion ? 0 : 1;
      // The body leans off the wall it hangs on, so you always feel which side it is.
      if (grip && !grip.y) roll += motion * 0.07 * (grip.x * Math.cos(input.yaw) - grip.z * Math.sin(input.yaw));
      if (clinging) pitchOffset = motion * FEEL_TUNING.clingSway * 0.5 * Math.sin(localNow / 1000 * 0.53);
      this.leapFov += ((body.leaping ? 1 : 0) - this.leapFov) * (1 - Math.exp(-dt * (body.leaping ? 14 : 5)));
      fovOffset += motion * FEEL_TUNING.pounceFov * this.leapFov;
    } else this.eye = 1.65;
    if (this.knock > 0.001) {
      // Reduced motion keeps a short drop (it says "you are down") without the tilt.
      bobY -= (this.reducedMotion ? 0.5 : 1) * FEEL_TUNING.knockDrop * this.knock;
      if (!this.reducedMotion) {
        roll += FEEL_TUNING.knockRoll * this.knock;
        pitchOffset += FEEL_TUNING.knockPitch * this.knock;
      }
    }
    const watched = this.watchFrom(players, local, playing, input);
    if (watched) { bobY = -1.65; roll = 0; fovOffset = 0; pitchOffset = 0; }
    const pose: FeelCameraPose = {
      position: watched ?? position, yaw: input.yaw, pitch: Math.max(-1.5, Math.min(1.5, input.pitch + pitchOffset)),
      roll, fovOffset, bobY, crouching: this.worldHandlesCrouch ? crouch && !clinging : false,
    };
    if (this.world.setCameraPose) {
      this.world.setCameraPose(pose.position, pose.yaw, pose.pitch, { crouching: pose.crouching, roll: pose.roll, fovOffset: pose.fovOffset, bobY: pose.bobY });
    } else {
      this.world.setCameraPosition({ x: position.x, y: position.y + bobY, z: position.z }, pose.yaw, pose.pitch, pose.crouching);
    }

    const eyeY = predicted.y + (this.worldHandlesCrouch && crouch && !clinging ? 1.05 : 1.65) + bobY;
    this.audio.setListener({ position: { x: predicted.x, y: eyeY, z: predicted.z }, yaw: input.yaw });
    this.flicker = alive && role === 'human' && local.flashlightOn !== false ? flicker : 0;
    this.audio.setFlicker(this.flicker);
    // Your own fear (what you did and how you sounded), never how near the Unseen is.
    const ownFear = alive && role === 'human' ? Math.max(0, Math.min(1, (this.fear - 0.30) / 0.60)) : 0;
    // A private reaction to a scare. Use one pulse even if the victim is already panicking.
    let startle = 0;
    if (this.startle) {
      const { at, peak, preview } = this.startle;
      const age = localNow - at;
      if (!alive || age >= 8000 || (preview ? !isSoloSandbox(snapshot) : role !== 'human')) this.startle = undefined;
      else startle = peak * Math.min(1, (8000 - age) / 5600);
    }
    this.audio.setHeartbeat(Math.max(ownFear, startle, unveiled ? FEEL_TUNING.unveiledHeartbeat : 0));
    if (alive && role === 'entity') this.preyHearts(players, localNow);
    this.audio.setTension(alive || echo ? Math.min(1, (insideBlackout ? FEEL_TUNING.blackoutTension : 0) + objectiveTension) : 0);
    this.audio.setFireSources(this.fireSources(snapshot, players, serverNow));
    this.machineSound(playing ? snapshot.machine : undefined, localNow);
    this.audio.setLightBalance(playing ? litFraction : undefined);
    this.audio.setBindingHour(bindingHour);
    this.audio.setLongDark(longDark);
    this.longDarkClock(longDark ? (objectiveFields(snapshot).longDarkEndsAt ?? 0) - serverNow : Infinity);
    this.audio.setEcho(echo);
    this.echoPresence(echo, players, predicted, input.yaw);
    this.audio.setMuffle(insideBlackout ? FEEL_TUNING.blackoutMuffle : 0);
    this.audio.setExposed(exposed);
    this.audio.setPain(burning ? Math.min(1, this.burnRate / FEEL_TUNING.veilBurnFullRate) : 0);
    this.audio.setFocus(focusing, focusing && localNow - this.beamBurningAt < FEEL_TUNING.veilBurnHoldMs);
    this.audio.setHunger(alive && role === 'entity' ? hunger : 0, empowered);
    if (channel) {
      const span = Math.max(1, channel.endsAt - channel.startedAt);
      this.audio.setChannel(channel.kind === 'machine' ? 'kindle' : channel.kind === 'wreck' ? 'snuff' : channel.kind, (serverNow - channel.startedAt) / span);
    } else this.audio.setChannel(undefined);
    this.batteryFlicker(local, alive, localNow);
    const omen = playing ? snapshot.omen : undefined;
    this.audio.setOmen?.(omen?.kind, omen ? omenEnvelope(omen.startedAt, omen.endsAt, serverNow) : 0);
    this.audio.update();
    return pose;
  }

  /** Server fear report: our own level, or (the Unseen) every frightened human's. */
  setFear(self: number, prey: ReadonlyArray<{ id: string; level: number }>): void { this.fear = self; this.prey = prey; }

  /** A local rehearsal. Never send a cast or consume the multiplayer cooldown. */
  previewHaunt(kind: HauntKind, yaw: number, localNow = Date.now()): string | undefined {
    const room = this.snapshot, me = this.localPlayer();
    if (!room || !isSoloSandbox(room) || !me?.alive) return;
    const origin = this.lastPredicted ?? me.position;
    const position = walkableAlong(this.map, origin, { x: -Math.sin(yaw), z: -Math.cos(yaw) }, 6);
    if ((kind === 'apparition' || this.reducedMotion) && Math.hypot(position.x-origin.x, position.z-origin.z) < 1) {
      return 'Face an open space to preview the apparition';
    }
    this.playHaunt(kind, position, localNow, true);
    if (kind === 'jumpscare' && this.reducedMotion) return 'For the lunge, set Camera motion to Full';
  }

  private playHaunt(requested: HauntKind, position: Vec3, now: number, preview = false) {
    const kind = this.reducedMotion ? 'apparition' : requested;
    this.startle = { at: now, peak: kind === 'jumpscare' ? 1 : 0.72, preview };
    this.world.showHaunt?.(kind, position, now);
    this.audio.phantom?.(kind, position);
  }

  /** Something only we hear or see. */
  onPhantom(phantom: PhantomEvent, localNow = Date.now()): void {
    if (phantom.kind === 'apparition' || phantom.kind === 'jumpscare') {
      const me = this.localPlayer();
      if (this.snapshot?.phase !== 'playing' || me?.role !== 'human' || !me.alive) return;
      this.playHaunt(phantom.kind, phantom.position, localNow);
      return;
    }
    const source = phantom.kind === 'friend' ? this.snapshot?.players.find(p => p.id === phantom.sourceId) : undefined;
    const at = this.lastPredicted;
    if (phantom.kind === 'friend') {
      if (!source || !at) return;
      const p = phantom.position;
      this.friend = {
        until: localNow + FEEL_TUNING.friendMs, lit: 0,
        player: { ...source, id: PHANTOM_ID, position: { ...p }, rotation: Math.atan2(p.x - at.x, p.z - at.z), alive: true, crouching: false, flashlightOn: false, focusing: false, lantern: false, carrying: undefined, channel: undefined },
      };
    } else this.audio.phantom?.(phantom.kind, phantom.position);
  }

  /** A teammate who is not there: it stands and watches, and is gone once you light it or come close. */
  private falseFriend(at: Vec3 | undefined, yaw: number, light: boolean, localNow: number, dt: number): PlayerState | undefined {
    const friend = this.friend;
    if (!friend) return undefined;
    const p = friend.player.position;
    const dx = p.x - (at?.x ?? 0), dz = p.z - (at?.z ?? 0), distance = Math.hypot(dx, dz);
    const aim = (-Math.sin(yaw) * dx - Math.cos(yaw) * dz) / Math.max(0.01, distance);
    if (light && distance < 18 && aim > 0.985) friend.lit += dt;
    if (!at || localNow > friend.until || distance < 5 || friend.lit > 0.45 || this.snapshot?.phase !== 'playing') {
      this.friend = undefined;
      if (at) this.audio.phantom?.('friend', p);
      return undefined;
    }
    return friend.player;
  }

  /**
   * The Unseen hears the three most frightened hearts, faster the more afraid they are, but only
   * while it stands still: under its own steps the beats sound like a second set of footfalls.
   */
  private preyHearts(players: readonly PlayerState[], localNow: number): void {
    const { x, z } = (this.snapshot?.players.find(p => p.id === this.localId)?.role === 'entity' ? this.unseen : this.predictor).velocity;
    if (Math.hypot(x, z) > 0.5) return;
    for (const { id, level } of this.prey.slice(0, 3)) {
      const player = players.find(p => p.id === id);
      if (!player?.alive || localNow < (this.nextHeart.get(id) ?? 0)) continue;
      this.nextHeart.set(id, localNow + 1150 - 700 * level);
      this.audio.remoteHeart?.(level, player.position);
    }
  }

  /** Clear all state (leave room / connection lost). */
  reset(): void {
    for (const [id, sound] of this.sounding) this.audio.reactive?.(sound.kind, 'stop', sound.position, id);
    this.world.clearHaunt?.();
    this.sounding.clear();
    this.setFear(0, []);
    this.friend = undefined;
    this.nextHeart.clear();
    this.interpolator.clear();
    this.predictor.reset();
    this.unseen.reset();
    this.camera.reset();
    this.detector.reset();
    this.dedup.clear();
    this.clock.reset();
    this.renderClock.reset();
    this.remoteSteps.clear();
    this.remoteSpeed.clear();
    this.lastLocalCue.clear();
    this.snapshot = undefined;
    this.localId = '';
    this.roomKey = '';
    this.lastFrameAt = 0;
    this.lastLocalAlive = undefined;
    this.lastPredicted = undefined;
    this.proximityDistanceStep = 0;
    this.flicker = 0;
    this.nextFlickerAt = 0;
    this.burnRate = 0;
    this.burnSeenAt = -Infinity;
    this.beamBurningAt = -Infinity;
    this.lastTickSecond = -1;
    this.remoteLeaps.clear();
    this.reloads.clear();
    this.knock = 0;
    this.wasKnocked = false;
    this.lastLocalFireAt = -Infinity;
    this.lastEquipped = undefined;
    this.omenKey = '';
    this.silenceStates();
    this.audio.setListener(undefined);
  }

  private startle?: { at: number; peak: number; preview: boolean };
  private fear = 0;
  private prey: ReadonlyArray<{ id: string; level: number }> = [];
  private friend?: { until: number; lit: number; player: PlayerState };
  private readonly nextHeart = new Map<string, number>();

  private localPlayer(): PlayerState | undefined { return this.snapshot?.players.find(p => p.id === this.localId); }

  private silenceStates(): void {
    this.startle = undefined;
    this.audio.setHeartbeat(0);
    this.audio.setFlicker(0);
    this.audio.setFireSources([]);
    this.audio.setTension(0);
    this.audio.setMuffle(0);
    this.audio.setExposed(false);
    this.audio.setHunger(0, false);
    this.audio.setChannel(undefined);
    this.audio.setFocus(false, false);
    this.audio.setPain(0);
    this.audio.setBindingHour(false);
    this.audio.setLongDark(false);
    this.audio.setEcho(false);
    this.audio.setPresence(0, 0);
    this.audio.setLightBalance(undefined);
    this.audio.setOmen?.(undefined);
  }

  // ---- Wave 3 helpers ----

  private playerPosition(id: string | undefined): Vec3 | undefined {
    if (!id) return undefined;
    if (id === this.localId && this.lastPredicted) return this.lastPredicted;
    return this.snapshot?.players.find(p => p.id === id)?.position;
  }

  /** Remote players mid-pounce follow the arc (interpolation alone would slide them along the floor). */
  /** Somebody was hurt and is still standing: the blow, the cry, the blood. */
  private struck(id: string, damage: number, by: string | undefined, localNow: number): void {
    const victim = this.snapshot?.players.find(p => p.id === id);
    const own = id === this.localId;
    const at = own ? undefined : this.playerPosition(id);
    if (!own && !at) return;
    this.cry(id, victim?.role ?? 'human', damage, localNow);
    // Gunfire already shows its own hits on the Unseen (world.onShot).
    if (victim?.role === 'entity' && !own) return;
    if (own) { this.audio.playCue('hit'); this.world.playEffect?.('hit'); this.camera.addTrauma(0.3); }
    else { this.audio.playCue('hit', at); this.world.playEffect?.('hit', at); }
    if (victim?.role !== 'human') return;
    this.bleed(id, damage, by, false);
    if (by === this.localId && this.localPlayer()?.role === 'entity') { this.audio.landed?.(damage); this.camera.addTrauma(0.12); this.world.creatureMoment?.('catch'); }
  }

  private cry(id: string, role: Role, damage: number, localNow: number): void {
    if (!this.dedup.claim(`cry:${id}`, localNow, FEEL_TUNING.cryGapMs[role])) return;
    this.audio.hurt?.(role, damage, id === this.localId ? undefined : this.playerPosition(id), voiceOf(id));
  }

  private bleed(id: string, damage: number, by: string | undefined, down: boolean): void {
    const position = this.playerPosition(id);
    if (position) this.world.wound?.({ playerId: id, position: { ...position }, from: this.playerPosition(by), damage, local: id === this.localId, down });
  }

  /** The wounded are heard now and then, which is also how a friend finds them in the dark. */
  private moans(snapshot: RoomSnapshot): void {
    if (snapshot.phase !== 'playing') { this.nextMoan.clear(); return; }
    for (const p of snapshot.players) {
      if (p.role !== 'human' || p.alive || p.id === this.localId || typeof p.downedAt !== 'number') { this.nextMoan.delete(p.id); continue; }
      const down = snapshot.serverTime - p.downedAt;
      const next = this.nextMoan.get(p.id) ?? p.downedAt + FEEL_TUNING.moanFirstMs;
      if (down > FEEL_TUNING.moanForMs || snapshot.serverTime < next) { this.nextMoan.set(p.id, next); continue; }
      this.audio.moan?.(p.position, voiceOf(p.id));
      this.nextMoan.set(p.id, snapshot.serverTime + FEEL_TUNING.moanGapMs * (0.8 + 0.7 * Math.random()));
    }
  }

  private shot(shot: ShotEventData, localNow: number): void {
    const shooter = this.snapshot?.players.find(p => p.id === shot.by);
    const kind = inferShotWeapon(shooter?.weapon?.equipped, Array.isArray(shot.to) ? shot.to.length : 1);
    this.world.onShot?.(shot, this.localId, kind);
    if (shot.hit) {
      const entity = this.snapshot?.players.find(p => p.role === 'entity');
      if (shot.by === this.localId) this.audio.landed?.(shot.damage ?? 15);
      if (entity) this.cry(entity.id, 'entity', shot.damage ?? 15, localNow);
    }
    if (shot.by === this.localId) {
      // Already heard and felt when the trigger was pulled (onLocalFire), unless that was missed.
      if (localNow - this.lastLocalFireAt > FEEL_TUNING.localShotEchoMs) {
        this.audio.shot?.(kind);
        this.kickCamera(kind);
      }
    } else if (shot.from) this.audio.shot?.(kind, shot.from);
  }

  private omenStinger(kind: OmenKind, localNow: number): void {
    if (this.dedup.claim(`omen:${kind}`, localNow, 8000)) this.audio.omen?.(kind);
  }

  /** Snapshot-derived wave-3 cues: omen start, reload foley (all soldiers), local weapon swaps. */
  private wave3Snapshot(snapshot: RoomSnapshot, local: PlayerState | undefined, localNow: number): void {
    const omen = snapshot.phase === 'playing' ? snapshot.omen : undefined;
    const key = omen ? `${omen.kind}:${omen.startedAt}` : '';
    if (key && key !== this.omenKey && snapshot.serverTime - omen!.startedAt < 3000) this.omenStinger(omen!.kind, localNow);
    this.omenKey = key;
    for (const p of snapshot.players) {
      const w = p.weapon;
      const until = w?.reloadUntil ?? 0;
      const before = this.reloads.get(p.id) ?? 0;
      if (until > snapshot.serverTime && until !== before && w) {
        const remaining = until - snapshot.serverTime;
        if (p.id === this.localId) {
          if (localNow - this.lastLocalReloadCueAt > 800) this.audio.reload?.(w.equipped, remaining);
        } else this.audio.reload?.(w.equipped, remaining, p.position);
      }
      if (w) this.reloads.set(p.id, until); else this.reloads.delete(p.id);
    }
    const equipped = local?.alive ? local.weapon?.equipped : undefined;
    if (equipped && this.lastEquipped && equipped !== this.lastEquipped && localNow - this.lastLocalSwapCueAt > 800) this.audio.weaponSwap?.();
    this.lastEquipped = equipped;
  }

  /** Carriers (interpolated/predicted positions) and dropped lanterns, as fire loops. */
  private fireSources(snapshot: RoomSnapshot, players: PlayerState[], serverNow: number): FireSource[] {
    if (snapshot.phase !== 'playing') return [];
    const out: FireSource[] = [];
    for (const p of players) {
      if (!p.alive || !lanternFields(p).lantern) continue;
      out.push({ id: `p:${p.id}`, position: { x: p.position.x, y: p.position.y + 1.1, z: p.position.z }, local: p.id === this.localId });
    }
    for (const l of lanternFields(snapshot).lanterns ?? []) {
      if (!l || typeof l.id !== 'string' || !l.position) continue;
      const remaining = typeof l.gutterAt === 'number' ? l.gutterAt - serverNow : FEEL_TUNING.lanternGutterMs;
      if (remaining <= 0) continue;
      const sputter = Math.pow(Math.max(0, Math.min(1, 1 - remaining / FEEL_TUNING.lanternGutterMs)), 1.5);
      out.push({ id: `l:${l.id}`, position: { x: l.position.x, y: l.position.y + 0.3, z: l.position.z }, sputter });
    }
    return out;
  }

  private longDarkClock(remainingMs: number): void {
    if (!(remainingMs > 0) || remainingMs > FEEL_TUNING.longDarkTickMs) { this.lastTickSecond = -1; return; }
    const second = Math.ceil(remainingMs / 1000);
    if (second !== this.lastTickSecond) {
      this.lastTickSecond = second;
      this.audio.playCue('clockTick');
    }
  }

  /** Echo-only: the nearest Unseen within 18 m as a faint, coarse (3-step), panned low presence. */
  private echoPresence(echo: boolean, players: PlayerState[], me: Vec3, yaw: number): void {
    if (!echo) { this.audio.setPresence(0, 0); return; }
    let best: PlayerState | undefined, bestD = Infinity;
    for (const p of players) {
      if (p.role !== 'entity' || !p.alive) continue;
      const d = Math.hypot(p.position.x - me.x, p.position.z - me.z);
      if (d < bestD) { bestD = d; best = p; }
    }
    if (!best || bestD > FEEL_TUNING.presenceRange) { this.audio.setPresence(0, 0); return; }
    const level = bestD <= 6 ? 1 : bestD <= 12 ? 0.66 : 0.33;
    const dx = best.position.x - me.x, dz = best.position.z - me.z;
    const pan = bestD > 0.01 ? Math.max(-1, Math.min(1, (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / bestD)) : 0;
    this.audio.setPresence(level, pan);
  }

  private snuffed(position: Vec3 | undefined, localNow: number): void {
    if (!this.dedup.claim('snuff', localNow, FEEL_TUNING.dedupWindowMs)) return;
    const local = this.localPlayer();
    const me = this.lastPredicted ?? local?.position;
    const channeling = (local?.channel?.kind as string | undefined) === 'snuff';
    const near = channeling || (!!position && !!me && Math.hypot(position.x - me.x, position.z - me.z) <= FEEL_TUNING.snuffNearRange);
    this.audio.snuffed(position, near);
  }

  private unveiled(localNow: number): void {
    if (!this.dedup.claim('unveiled', localNow, FEEL_TUNING.dedupWindowMs)) return;
    this.audio.playCue('unveiled');
    this.camera.addTrauma(this.localPlayer()?.role === 'entity' ? 0.4 : 0.15);
  }

  private cueReady(local: PlayerState, ability: LocalAbility, localNow: number): boolean {
    const readyAt = local.cooldowns?.[ability as AbilityName];
    return localCueReady({
      readyAt,
      serverNow: this.clock.ready ? this.clock.serverNow(localNow) : undefined,
      sinceLastCueMs: localNow - (this.lastLocalCue.get(ability) ?? -Infinity),
      mirrorMs: FEEL_TUNING.localMirrorMs[ability] ?? 0,
    });
  }

  private batteryFlicker(local: PlayerState, alive: boolean, localNow: number): void {
    const battery = local.battery;
    if (!alive || local.role !== 'human' || typeof battery !== 'number' || local.flashlightOn === false
      || battery >= EVENT_THRESHOLDS.batteryLow || battery <= 0) { this.nextFlickerAt = 0; return; }
    const t = battery / EVENT_THRESHOLDS.batteryLow;
    const interval = FEEL_TUNING.batteryFlickerFastMs + (FEEL_TUNING.batteryFlickerSlowMs - FEEL_TUNING.batteryFlickerFastMs) * t;
    if (this.nextFlickerAt === 0) { this.nextFlickerAt = localNow + interval * 0.5; return; }
    if (localNow >= this.nextFlickerAt) {
      this.audio.playCue('batteryLow');
      this.nextFlickerAt = localNow + interval * (0.75 + Math.random() * 0.5);
    }
  }

  private trackRemoteSpeed(players: PlayerState[], dt: number): void {
    const seen = new Set<string>();
    for (const p of players) {
      if (p.id === this.localId) continue;
      seen.add(p.id);
      const state = this.remoteSpeed.get(p.id);
      if (!state) { this.remoteSpeed.set(p.id, { x: p.position.x, z: p.position.z, speed: 0 }); continue; }
      if (dt <= 0) continue;
      const moved = Math.hypot(p.position.x - state.x, p.position.z - state.z);
      state.x = p.position.x; state.z = p.position.z;
      const instant = moved > 2 ? 0 : moved / dt;
      state.speed += (instant - state.speed) * (1 - Math.exp(-dt / FEEL_TUNING.remoteSpeedTau));
    }
    for (const id of [...this.remoteSpeed.keys()]) if (!seen.has(id)) this.remoteSpeed.delete(id);
  }

  /** What is sounding in the street, from the snapshot alone: a late joiner hears the alarm already ringing. */
  private reactiveSounds(snapshot: RoomSnapshot): void {
    if (!snapshot.reactive?.length && !this.sounding.size) return;
    const objects = reactiveObjects(snapshot.mapId), now = snapshot.serverTime;
    for (const [id, sound] of this.sounding) {
      const entry = findEntry(snapshot.reactive, id);
      if (entry?.state === 'on' && entry.startedAt === sound.since && isActive(entry, now)) continue;
      this.sounding.delete(id);
      this.audio.reactive?.(sound.kind, 'stop', sound.position, id);
    }
    for (const entry of snapshot.reactive ?? []) {
      const object = objects.find(o => o.id === entry.id);
      if (!object || !isActive(entry, now)) continue;
      if (entry.state === 'on' && !this.sounding.has(entry.id)) {
        this.sounding.set(entry.id, { since: entry.startedAt, kind: object.kind, position: object.position });
        this.audio.reactive?.(object.kind, 'start', object.position, entry.id);
      } else if (entry.state === 'broken' && now - entry.startedAt < 1000 && this.dedup.claim(`broken:${entry.id}:${entry.startedAt}`, Date.now(), 3000)) {
        this.audio.shatter?.(object.position);
        this.world.shatter?.(object.position, { x: Math.sin(object.facing) * 1.5, y: 0, z: Math.cos(object.facing) * 1.5 });
      }
    }
  }

  /** The machine is heard where it stands: its tune while it runs, and every change of state. */
  private machineSound(machine: RoomSnapshot['machine'], localNow: number): void {
    const at = this.map.machine?.position;
    const phase = machine?.phase;
    if (at && phase !== this.machinePhase) {
      if (phase === 'wrecked') this.audio.reactive?.('machine', 'sabotage', at, this.map.machine!.id);
      else if (this.machinePhase === 'wrecked') this.audio.reactive?.('machine', 'stop', at, this.map.machine!.id);
      if (this.machinePhase && phase && phase !== 'ready') this.audio.machineTurn?.(phase, at);
      this.machineStep = 0; this.nextMachineNoteAt = localNow + 700;
    }
    this.machinePhase = phase;
    if (!at || phase !== 'running' || localNow < this.nextMachineNoteAt) return;
    this.nextMachineNoteAt = Math.max(localNow - 60, this.nextMachineNoteAt) + 1000 * (this.audio.machineNote?.(this.map.id as RoomSnapshot['mapId'], this.machineStep++, at) ?? 1);
  }

  /** Out of a Purge round: the camera follows a soldier still standing, over the shoulder. */
  private watchFrom(players: readonly PlayerState[], local: PlayerState, playing: boolean, input: FeelFrameInput): Vec3 | undefined {
    if (!playing || local.alive || local.role !== 'human' || this.snapshot?.mode !== 'purge') return undefined;
    const mate = players.find(p => p.id === this.watching && p.alive) ?? players.find(p => p.role === 'human' && p.alive && p.id !== local.id);
    this.watching = mate?.id;
    if (!mate) return undefined;
    const c = Math.cos(input.pitch), back = { x: Math.sin(input.yaw) * c, y: -Math.sin(input.pitch), z: Math.cos(input.yaw) * c };
    const head = { x: mate.position.x, y: mate.position.y + 1.7, z: mate.position.z }, reach = Math.max(0.3, rayWallDistance(this.map, head, back, 2.6) - 0.25);
    return { x: head.x + back.x * reach, y: head.y + back.y * reach, z: head.z + back.z * reach };
  }

  /** The local Unseen leapt, caught hold or came down. */
  private moved(moment: UnseenMoment): void {
    if (moment === 'leap') { this.lastFall = 0; this.foreseen = undefined; this.audio.pounce?.(undefined); this.world.creatureMoment?.('leap'); return; }
    if (moment === 'grip') {
      // No shake: the weight goes on into the surface for a moment, and the arms take it up.
      const n = this.unseen.motion.grip, hard = Math.min(1, this.unseen.impact / FEEL_TUNING.hardImpact);
      this.audio.clingScrape?.(undefined);
      if (n) { this.braceAlong = { ...n }; this.braceSpeed += FEEL_TUNING.brace * hard * Math.E * FEEL_TUNING.braceRate; }
      this.world.creatureMoment?.('grip', hard);
      this.lastFall = 0;
      return;
    }
    // The dip of the eye on landing is the camera's own (camera.ts), scaled by the fall.
    this.world.creatureMoment?.('land', Math.max(0.2, Math.min(1, -this.lastFall / FEEL_TUNING.hardImpact)));
    if (this.lastFall < -5) this.audio.pounceLand?.(undefined);
    this.lastFall = 0;
  }

  /** Tells the hands what the body does. A leap also looks ahead, now and then, for what it is about to catch. */
  private creature(body: UnseenMotion | undefined, intent: MovementIntent & { pitch?: number }, velocity: Vec3, crouch: boolean, localNow: number): void {
    const at = this.unseen.body;
    if (!body || !at) { this.world.setCreature?.(undefined); return; }
    if (!body.leaping) this.foreseen = undefined;
    else if (!this.foreseen || localNow - this.foreseen.at > 70) this.foreseen = { at: localNow, hit: this.unseen.foresee({ ...intent, pitch: intent.pitch ?? 0 }) };
    const hit = this.foreseen?.hit;
    this.world.setCreature?.({
      velocity, air: body.air, leaping: body.leaping, crouch, stamina: body.stamina,
      reaches: this.reaches + this.crawled / FEEL_TUNING.crawlStride,
      grip: body.grip && surfaceOf(at, body.grip),
      ahead: hit && { ...hit, seconds: Math.max(0, hit.seconds - (localNow - this.foreseen!.at) / 1000) },
    });
  }

  /** What others hear of the Unseen's climbing: claws overhead, and the thud when it comes down. */
  private remoteClimbs(players: readonly PlayerState[], me: Vec3 | undefined): void {
    for (const p of players) {
      if (p.role !== 'entity' || p.id === this.localId) continue;
      const was = this.remoteLeaps.get(p.id);
      const { x, y, z } = p.position;
      if (!was) { this.remoteLeaps.set(p.id, { leaping: !!p.leaping, x, y, z, crawled: 0 }); continue; }
      const step = Math.hypot(x - was.x, y - was.y, z - was.z);
      if (p.cling && p.alive && step < 1) {
        was.crawled += step;
        if (was.crawled > FEEL_TUNING.crawlStride) { was.crawled = 0; this.audio.clingScrape?.(p.position, 0.6); }
      }
      if (was.leaping && !p.leaping && !p.cling && p.alive) {
        this.audio.pounceLand?.(p.position); this.world.playWave3Effect?.('pounceLand', p.position);
        const d = me ? Math.hypot(x - me.x, z - me.z) : Infinity;
        if (d < FEEL_TUNING.pounceShakeRange) this.camera.addTrauma(0.2 * (1 - d / FEEL_TUNING.pounceShakeRange));
      }
      Object.assign(was, { leaping: !!p.leaping, x, y, z });
    }
  }

  private remoteFootsteps(players: PlayerState[], dt: number): void {
    const seen = new Set<string>();
    const playing = this.snapshot?.phase === 'playing';
    for (const p of players) {
      if (p.id === this.localId) continue;
      seen.add(p.id);
      const state = this.remoteSteps.get(p.id);
      if (!state) { this.remoteSteps.set(p.id, { x: p.position.x, z: p.position.z, travelled: 0 }); continue; }
      const moved = Math.hypot(p.position.x - state.x, p.position.z - state.z);
      state.x = p.position.x; state.z = p.position.z;
      if (moved > 2 || !p.alive || !playing || p.position.y - groundAt(this.map, p.position.x, p.position.z) > 0.3) { state.travelled = 0; continue; }
      state.travelled += moved;
      // Matched to the steps the bodies visibly take (humanAvatar.ts).
      const soundRole = p.disguise ? 'human' : p.role;
      const stride = soundRole === 'entity' ? CAMERA_PROFILES.entity.stepLength : p.crouching ? 0.75 : moved / Math.max(0.001, dt) > 4 ? 1.7 : 1.3;
      if (state.travelled >= stride) {
        state.travelled -= stride;
        this.audio.footstep(soundRole, {
          position: p.position, crouch: p.crouching, sprint: soundRole==='human' && stride===1.7,
          gain: soundRole === 'entity' ? FEEL_TUNING.remoteFootstepEntityGain : 1,
        });
      }
    }
    for (const id of [...this.remoteSteps.keys()]) if (!seen.has(id)) this.remoteSteps.delete(id);
  }

  private wardLit(localNow: number): void {
    if (this.dedup.claim('ward', localNow, FEEL_TUNING.dedupWindowMs)) this.audio.playCue('wardLit');
  }

  private revived(playerId: string | undefined, position: Vec3 | undefined, localNow: number): void {
    if (!this.dedup.claim('revive', localNow, FEEL_TUNING.dedupWindowMs)) return;
    if (playerId && playerId === this.localId) {
      this.audio.reviveRelief();
    } else {
      const at = position ?? (playerId ? this.snapshot?.players.find(p => p.id === playerId)?.position : undefined);
      this.audio.reviveRelief(at ?? this.lastPredicted ?? { x: 0, y: 0, z: 0 });
    }
  }

  private blackout(position: Vec3 | undefined, radius: number | undefined, localNow: number): void {
    if (!this.dedup.claim('blackout', localNow, FEEL_TUNING.dedupWindowMs)) return;
    // The caster already heard and felt their own as they pressed the key.
    if (localNow - (this.lastLocalCue.get('blackout') ?? -Infinity) < 1500) return;
    if (position) this.world.playEffect?.('blackout', position);
    const me = this.lastPredicted ?? this.localPlayer()?.position;
    const r = radius ?? FEEL_TUNING.blackoutDefaultRadius;
    if (!position || !me || Math.hypot(position.x - me.x, position.z - me.z) <= r) {
      this.audio.playCue('blackout');
      this.camera.addTrauma(0.12);
    } else this.audio.playCue('blackoutDistant', position);
  }

  /** Whether the local human is plausibly the one whose beam exposed the entity at `position`. */
  private localBeamOn(position: Vec3): boolean {
    const local = this.localPlayer();
    const me = this.lastPredicted ?? local?.position;
    if (!local || !me || local.role !== 'human' || !local.alive || local.flashlightOn === false) return false;
    const dx = position.x - me.x, dz = position.z - me.z;
    const d = Math.hypot(dx, dz);
    if (d > FEEL_TUNING.exposeStingRange) return false;
    if (d < 0.5) return true;
    const facing = (-Math.sin(this.lastYaw) * dx - Math.cos(this.lastYaw) * dz) / d;
    return facing >= FEEL_TUNING.exposeStingCone;
  }

  private handle(event: FeelEvent, localNow: number): void {
    const effect = this.world.playEffect?.bind(this.world);
    switch (event.kind) {
      case 'localHit':
        if (!this.dedup.claim(`hit:${this.localId}`, localNow, FEEL_TUNING.hitDedupWindowMs)) break;
        this.struck(this.localId, event.amount, undefined, localNow);
        break;
      case 'remoteHit':
        if (!this.dedup.claim(`hit:${event.playerId}`, localNow, FEEL_TUNING.hitDedupWindowMs)) break;
        this.struck(event.playerId, 25, undefined, localNow);
        break;
      case 'localIncapacitated':
        this.audio.setHeartbeat(0);
        this.audio.playCue('incapacitated');
        if (this.localPlayer()?.role === 'human') this.audio.hurt?.('human', 60, undefined, voiceOf(this.localId));
        effect?.('incapacitated');
        this.bleed(this.localId, 60, this.felledBy.get(this.localId), true);
        break;
      case 'remoteIncapacitated':
        this.audio.playCue('remoteIncapacitated', event.position);
        effect?.('incapacitated', event.position);
        if (this.snapshot?.players.find(p=>p.id===event.playerId)?.role === 'human') this.audio.hurt?.('human', 60, event.position, voiceOf(event.playerId));
        this.bleed(event.playerId, 60, this.felledBy.get(event.playerId), true);
        break;
      case 'localRespawned':
        this.camera.reset();
        break;
      case 'localMarked':
        this.audio.playCue('marked');
        effect?.('flare', this.predictor.position);
        break;
      case 'entityMarked':
        this.audio.playCue('marked', event.position);
        effect?.('flare', event.position);
        break;
      case 'reveal':
        this.audio.playCue('reveal', event.local ? undefined : event.position);
        effect?.('reveal', event.position);
        break;
      case 'pickup':
        this.audio.pickup(event.propKind);
        break;
      case 'throw':
        // Release audio comes from propThrow, including grabs thrown between snapshots.
        effect?.('throw', event.position);
        break;
      case 'impact':
        this.audio.impact(event.propKind, event.speed, event.position);
        break;
      case 'noise':
        this.noise(event.noise);
        break;
      case 'wardLit':
        this.wardLit(localNow);
        break;
      case 'containment': {
        // Let a simultaneous ward stinger breathe before the toll.
        const sinceWard = localNow - this.dedup.lastAt('ward');
        this.audio.containment(event.points, event.goal, sinceWard < 1400 ? (1400 - sinceWard) / 1000 : 0);
        break;
      }
      case 'blackoutStart':
        this.blackout(event.blackout.position, event.blackout.radius, localNow);
        break;
      case 'revived':
        this.revived(event.playerId, event.position, localNow);
        break;
      case 'exposed':
        if (event.local) { this.audio.playCue('exposedHiss'); }
        else if (this.localBeamOn(event.position)) this.audio.playCue('exposeSting');
        break;
      case 'empowered':
        if (event.local) this.audio.playCue('empowered');
        break;
      case 'veilBurn':
        if (event.local) {
          this.burnRate = event.rate;
          this.burnSeenAt = localNow;
          if (this.dedup.claim('sizzle', localNow, FEEL_TUNING.sizzleIntervalMs)) this.audio.playCue('veilSizzle');
        } else {
          const local = this.localPlayer();
          if (local && lightFields(local).focusing && this.localBeamOn(event.position)) {
            this.beamBurningAt = localNow;
            if (this.dedup.claim('sizzle', localNow, FEEL_TUNING.sizzleIntervalMs)) this.audio.playCue('veilSizzle', event.position);
          }
        }
        break;
      case 'unveiled':
        this.unveiled(localNow);
        break;
      case 'wardSnuffed':
        this.snuffed(event.position, localNow);
        break;
      case 'lanternTake':
        this.audio.playCue('lanternTake', event.local ? undefined : event.position);
        break;
      case 'lanternPlace':
        this.audio.playCue('lanternPlace', event.local ? undefined : event.position);
        break;
      case 'lanternGutter':
        this.audio.playCue('gutter', event.position);
        break;
      case 'bindingHourStart':
        if (this.dedup.claim('bindingHour', localNow, 5000)) this.audio.playCue('bindingHour');
        break;
      case 'longDarkStart':
        if (this.dedup.claim('longDark', localNow, 5000)) this.audio.playCue('longDark');
        break;
      case 'batteryLow':
        this.audio.playCue('batteryLow');
        break;
      case 'batteryDead':
        this.audio.playCue('batteryDead');
        break;
    }
  }

  private noise(noise: NoiseState): void {
    const role = this.localPlayer()?.role;
    if (noise.stride) {
      // Real steps already come from avatar movement. A thrown lure has no walking body.
      if (!noise.sourceId && role==='entity' && this.localPlayer()?.alive) {
        this.audio.footstep('human',{position:noise.position,sprint:true});
        this.audio.footstep('human',{position:noise.position,sprint:true,delay:0.255});
      }
      return;
    }
    if (noise.id.startsWith(REACTIVE_NOISE)) return; // It has a voice of its own (reactiveSounds).
    switch (noise.kind) {
      case 'footsteps':
      case 'decoy':
        // One shared path: a decoy must never sound different from a real human walking.
        this.audio.footstepTrail(noise.position);
        break;
      case 'ward': {
        const local = this.localPlayer();
        const me = this.lastPredicted ?? local?.position;
        // The channeler hears their own choir instead of their own pulse.
        if (local?.channel?.kind === 'ward' && me && Math.hypot(noise.position.x - me.x, noise.position.z - me.z) < 2.5) break;
        this.audio.wardPulse(noise.position, role === 'entity');
        break;
      }
      case 'bell':
        // Bell omen: one deep toll from where the Unseen stood, heard map-wide.
        if (this.dedup.claim('bell', Date.now(), 2500)) this.audio.bell ? this.audio.bell(noise.position) : this.audio.pingBell(noise.position);
        break;
      case 'gunfire':
      case 'voice':
        // Gunfire is heard from the 'shot' event; voice is the voice module's. Sound-sight draws both.
        break;
      default:
        this.audio.noise(noise.kind, noise.position);
        if (noise.kind === 'whisper' || noise.kind === 'disturb') this.world.playEffect?.(noise.kind, noise.position);
        break;
    }
  }
}

function omenFromText(text: string | undefined): OmenKind | undefined {
  const t = (text ?? '').toLowerCase();
  for (const kind of OMEN_KINDS) if (t.includes(OMEN_COPY[kind].title.toLowerCase()) || t.includes(kind.toLowerCase())) return kind;
  return undefined;
}

function toolFromText(text: string | undefined): ToolKind | undefined {
  const t = (text ?? '').toLowerCase();
  if (/med/.test(t)) return 'medkit';
  if (/batter/.test(t)) return 'battery';
  if (/scan/.test(t)) return 'scanner';
  if (/camera|photo/.test(t)) return 'camera';
  return undefined;
}

export function createFeelController(world: FeelWorld, audio: FeelAudio, options?: FeelOptions): FeelController {
  return new FeelController(world, audio, options);
}
