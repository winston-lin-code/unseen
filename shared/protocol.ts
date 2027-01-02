import type { DreadKind } from './stalk.js';
import type { HauntKind, PhantomEvent } from './fear.js';
import type { ClientVoiceMessage, ServerVoiceMessage, VoiceSnapshotFields } from './voiceProtocol.js';
import type { UnseenMotion } from './unseenMove.js';
import type { ReactiveEntry } from './reactive.js';
import type { ClingState, OmenState, PhotoEvent, PrimaryWeapon, RoundReel, ScanBand, ToolKind, WeaponKind, WeaponState } from './wave3.js';
export type Role = 'human' | 'entity';
/** purge: soldiers with guns vs a killable Unseen (see shared/wave3.ts). */
export type Mode = 'hunt' | 'sandbox' | 'purge';
export type RoomPhase = 'lobby' | 'playing';
export type MapId = 'starfall-galleria' | 'grand-aspen' | 'merriweather-pier' | 'hollow-lane' | 'ashgrove-manor' | 'sterling-house' | 'orpheum-theatre' | 'halcyon-ferry' | 'research-facility';

export interface Vec3 { x: number; y: number; z: number }
export interface PlayerState {
  bot?: boolean;
  id: string;
  name: string;
  role: Role;
  position: Vec3;
  rotation: number;
  health: number;
  alive: boolean;
  crouching: boolean;
  carrying?: string;
  /** Cosmetic copy for the Unseen. Times use the server clock. */
  disguise?: { sourceId: string; until: number };
  disguiseReadyAt?: number;
  revealUntil: number;
  markedUntil: number;
  stunHits: number;
  ready: boolean;
  lastInputAt: number;
  /** Server-owned ready-at times (server clock ms) per ability. Display only. */
  cooldowns?: Partial<Record<AbilityName, number>>;
  /** Human flashlight state, owned by the server (toggled via the 'flashlight' ability). */
  flashlightOn?: boolean;
  /** Human flashlight battery 0..1; drains while on, recharges while off. */
  battery?: number;
  /** Human stun-flare charges remaining. */
  flares?: number;
  /** Entity hunger 0..1; builds while stalking unseen near humans, empowers the next attack. */
  hunger?: number;
  /** Entity is caught in a human flashlight beam until this server time (more visible). */
  exposedUntil?: number;
  /** Active channel (ward lighting or reviving a downed ally). */
  channel?: ChannelState;
  /** Server time the player was incapacitated, if down. */
  downedAt?: number;
  /** Entity veil 0..1 (default 1). Focused beams and flares burn it; at 0 the entity is unveiled. */
  veil?: number;
  /** Entity is unveiled (fully visible, slowed, cannot attack/blackout/decoy, bindable) until this server time. */
  unveiledUntil?: number;
  /** Human focus beam is on (focus held, flashlight lit). Server-owned. */
  focusing?: boolean;
  /** Downed human in Hunt with respawn off: a ghostly Echo (alive=false) that can move and 'ping' until revived. */
  echo?: boolean;
  /** Human is carrying a ward flame (lantern): a visible beacon that kindles unlit wards. */
  lantern?: boolean;
  /** Hunt server time when staying in a tight group starts costing extra battery. */
  interferenceAt?: number;
  // ---- Wave 3 (shared/wave3.ts) ----
  /** Lobby choice (Hunt humans). Server-validated. */
  tool?: ToolKind;
  toolCharges?: number;
  /** Lobby choice (Purge soldiers). */
  primary?: PrimaryWeapon;
  /** Purge soldiers only. */
  weapon?: WeaponState;
  /** Purge entity: max health at round start (health is the usual field). */
  maxHealth?: number;
  /** Entity holding on to a wall or ceiling. */
  cling?: ClingState;
  /** Entity in flight from a leap. */
  leaping?: boolean;
  /** Entity: leaps, grip and stamina, for its own prediction (shared/unseenMove.ts). */
  motion?: UnseenMotion;
  /** Entity (Purge): winding up the one-blow stab that lands at this server time. */
  stabAt?: number;
  /** Entity (Purge): sees soldiers through walls until this server time. */
  senseUntil?: number;
  /** Entity (Purge): pipe bombs left. Soldiers: trip alarms left. */
  gadgets?: number;
  /** Downed for good with nothing left to feed on. */
  ruined?: boolean;
  /** Human knocked down by a pounce until this time (no movement). */
  knockedUntil?: number;
  /** Entity speed changes the client must predict: hunger burst and bind stagger, until these server times. */
  burstUntil?: number;
  staggerUntil?: number;
  /** `seq` of the last movement command the server ran: `position` includes everything up to it. */
  ack?: number;
  /** Server time this position belongs to on the player's own timeline (commands arrive unevenly). */
  movedAt?: number;
}
export type AbilityName = 'attack'|'whisper'|'disturb'|'reveal'|'flare'|'flashlight'|'motion'|'blackout'|'decoy'|'ping'|'pounce'|'stab'|'bomb'|'sense'|'alarm'|'tool'|'reload'|'swap';
export interface ChannelState { kind: 'ward'|'revive'|'bind'|'snuff'|'kindle'|'feed'|'machine'|'wreck'; targetId: string; startedAt: number; endsAt: number }
/** `region` is the radius (m) of the ward's light region: lit regions recharge flashlights and weaken veil regen. */
export interface WardState {
  id: string; label: string; position: Vec3; lit: boolean;
  /** Lit 1 / unlit 0; while the Unseen snuffs a lit ward it drains from 1 toward 0. */
  progress: number;
  region: number;
  /** Server time a lit ward can hand out its next flame (one per 8 s). */
  flameReadyAt?: number;
}
/** A lantern dropped on the floor. It gutters out at `gutterAt` unless a human picks it up. */
export interface DroppedLanternState { id: string; position: Vec3; gutterAt: number }
/** The map's one great machine (carousel, chandelier...). Running, its light exposes and burns the Unseen; `until` ends the phase. */
export interface MachineState { id: string; label: string; phase: 'ready'|'running'|'resting'|'wrecked'; until: number }
export interface BlackoutState { id: string; position: Vec3; radius: number; until: number }
export interface BombState { id: string; position: Vec3; explodesAt: number }
/** A beam from a wall to whatever is opposite. It shrieks while `trippedUntil` is ahead. */
export interface AlarmState { id: string; from: Vec3; to: Vec3; trippedUntil: number }
export type RoundWinner = 'humans'|'entity'|'none';
export type MotionBearing = 'ahead'|'left'|'right'|'behind';
export interface PropState {
  id: string;
  kind: 'chair' | 'crate' | 'barrier' | 'bottle' | 'case';
  position: Vec3;
  rotation: number;
  velocity: Vec3;
  carrierId?: string;
}
export interface NoiseState { id: string; position: Vec3; kind: 'whisper' | 'footsteps' | 'disturb' | 'decoy' | 'ward' | 'gunfire' | 'bell' | 'voice'; expiresAt: number; /** One sprint pulse. No source for an imitation. */ stride?: true; /** Who made it, when known (sound-sight colouring). */ sourceId?: string }
export interface RoomSnapshot {
  /** Per-frame closed, swung or smashed state in doorsFor(mapId) order. */
  doors?: string;
  botsPaused?: boolean;
  roomCode: string;
  mode: Mode;
  phase: RoomPhase;
  hostId: string;
  roundEndsAt: number;
  serverTime: number;
  players: PlayerState[];
  props: PropState[];
  noises: NoiseState[];
  settings: {
    roundLength: number;
    humanHealth: number;
    respawn: boolean;
    friendlyFire: boolean;
  };
  mapId: MapId;
  /** Voice roster (consent), radio state and active mimics. Merged by the voice relay. */
  voice?: VoiceSnapshotFields;
  /** Ward anchors humans can light (Hunt). Each lit ward counts as one containment point. */
  wards?: WardState[];
  machine?: MachineState;
  /** Active entity blackouts: map lights and flashlights fail inside the radius. */
  blackouts?: BlackoutState[];
  /** HUD only: number of lit wards (containment) out of the map's ward count (containmentGoal). Not a win condition. */
  containment?: number;
  containmentGoal?: number;
  /** All wards lit: entity veil capped at 0.5 and it stays exposed; one bind wins the Hunt for humans. */
  bindingHour?: boolean;
  /** Every ward is dark: if none is relit before this server time, the Unseen wins. Absent when not running. */
  longDarkEndsAt?: number;
  /** Dropped lanterns waiting to be picked up (or snuffed by the Unseen). */
  lanterns?: DroppedLanternState[];
  /** Car alarms, doorbells, televisions... that are not at rest now (shared/reactive.ts). Absent when all are. */
  reactive?: ReactiveEntry[];
  /** Purge: pipe bombs in flight or lying armed. */
  bombs?: BombState[];
  /** Purge: soldiers' trip alarms. */
  alarms?: AlarmState[];
  /** Purge, between rounds: the next one starts by itself at this server time. */
  nextRoundAt?: number;
  /** Purge: who plays the Unseen in it. */
  nextEntityId?: string;
  /** Active omen, if any. */
  omen?: OmenState;
  /** Server time the next omen starts (display only; absent outside rounds). */
  nextOmenAt?: number;
}

export interface InputIntent {
  type: 'input';
  forward: number;
  strafe: number;
  sprint: boolean;
  crouch: boolean;
  jump: boolean;
  yaw: number;
  /** Movement commands: running number, and how many ms of movement this one covers (0..100, checked by the server). */
  seq?: number;
  dt?: number;
  /** Human focus beam held (right mouse). Anything but `true` is treated as false. */
  focus?: boolean;
  /** Camera pitch (radians, up positive, clamped to ±1.45). Used for hitscan and camera aim. */
  pitch?: number;
}
export type ClientMessage =
  | { type: 'door'; index: number }
  | { type: 'join'; name: string; roomCode?: string }
  | { type: 'create'; name: string }
  | { type: 'setBots'; count: number }
  | { type: 'pauseBots'; paused: boolean }
  | { type: 'setRole'; targetId: string; role: Role }
  | { type: 'setMode'; mode: Mode }
  | { type: 'setMap'; mapId: MapId }
  | { type: 'setSetting'; key: 'roundLength'|'humanHealth'|'respawn'|'friendlyFire'; value: number|boolean }
  | { type: 'startRound' }
  | { type: 'restartRound' }
  | { type: 'leave' }
  | InputIntent
  | { type: 'interact'; action: 'grab'|'drop'|'throw'|'use'; propId?: string }
  | { type: 'ability'; ability: AbilityName }
  | { type: 'disguise' }
  | { type: 'stalk' }
  | { type: 'haunt'; kind: HauntKind; targetId: string }
  | { type: 'chat'; text: string }
  /** Lobby loadout (any player, own choice only). */
  | { type: 'setLoadout'; tool?: ToolKind; primary?: PrimaryWeapon }
  /** Purge: one trigger pull. `viewTime` = the server time the client was rendering (for lag compensation). */
  | { type: 'fire'; yaw: number; pitch: number; viewTime: number; weapon: WeaponKind }
  | ClientVoiceMessage;

/** One Purge trigger pull. Bit i of surfaceMask means pellet i stopped on
 * geometry, not a player or its range limit. Older recordings may omit it. */
export interface ShotVisual {
  by: string; from: Vec3; to: Vec3[]; hit: boolean; damage?: number; surfaceMask?: number;
}

export type ServerMessage =
  | { type: 'welcome'; id: string }
  | { type: 'snapshot'; snapshot: RoomSnapshot }
  | { type: 'propThrow'; propId: string; byId: string; kind: PropState['kind']; position: Vec3; velocity: Vec3 }
  | { type: 'chat'; id: string; name: string; text: string }
  | { type: 'event'; kind: 'joined'|'left'|'role'|'roundStart'|'roundEnd'|'incapacitated'|'propMove'|'noise'|'ward'|'revive'|'blackout'|'motion'|'hit'|'flare'|'unveiled'|'bind'|'snuff'|'ping'|'bindingHour'|'longDark'|'omen'|'cling'|'pounce'|'shot'|'feed'|'killed'|'tool'|'scan'|'machine'|'shatter'|'stab'|'blast'|'alarm'; text: string; winner?: RoundWinner; bearing?: MotionBearing; playerId?: string; position?: Vec3;
      /** 'shot': shooter, muzzle and impact points, whether the Unseen was hit (and damage). */
      shot?: ShotVisual;
      /** 'scan' (scanner tool): private to the scanner's owner. */
      band?: ScanBand;
      targetId?: string;
      /** 'hit' / 'incapacitated': who dealt it and how much (`playerId` is who was hurt). */
      by?: string; damage?: number;
      /** 'shatter': a thrown bottle burst at `position`, travelling like this. */
      velocity?: Vec3;
      /** 'roundEnd': who was the most frightened. */
      rattled?: { id: string; name: string; peak: number } }
  /** Private, twice a second while it changes. Humans get their own fear, the Unseen every frightened human. */
  | { type: 'fear'; self?: number; prey?: Array<{ id: string; level: number }> }
  /** Private Stalk progress for the Unseen, and a private cue for the prey. */
  | { type: 'stalk'; targetId?: string; seconds: number; readyAt: number }
  | { type: 'dread'; kind: DreadKind; sourceId?: string }
  /** Cast confirmation and shared cooldown, private to the Unseen. */
  | { type: 'haunted'; targetId: string; readyAt: number }
  /** Private: something only this player hears or sees. */
  | { type: 'phantom'; phantom: PhantomEvent }
  /** Instant camera shot, broadcast to the room. */
  | { type: 'photo'; photo: PhotoEvent }
  /** Sent once at round end to every player in the room. */
  | { type: 'reel'; reel: RoundReel }
  | { type: 'error'; text: string }
  | ServerVoiceMessage;

export const FACILITY_BOUNDS = { minX: -30, maxX: 30, minZ: -22, maxZ: 22 };
export const SNAPSHOT_INTERVAL = 50;
/** Browser renderers must understand the server's solid scenery and ordered door states before joining. */
export const DOOR_PROTOCOL = '3';
/**
 * Snapshot compression. Some hosts (Render's Cloudflare edge) strip WebSocket permessage-deflate,
 * so a client that connects to `/ws?z=1` receives each snapshot as a binary frame holding the
 * raw-DEFLATE (RFC 1951) bytes of the same JSON text message. All other messages stay JSON text.
 */
export const SNAPSHOT_COMPRESSION_PARAM = 'z';
