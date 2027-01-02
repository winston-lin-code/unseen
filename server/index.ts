import { ChaseSounds } from './chase.js';
import { RoundDoors } from './doors.js';
import { aimDoor, DOOR_REACH } from '../shared/doors.js';
import { DISGUISE_BREAK_MS, DISGUISE_COOLDOWN_MS, DISGUISE_DURATION_MS } from '../shared/disguise.js';
import { Stalk, watched } from './stalk.js';
import { updateCrowding } from './crowding.js';
import express from 'express';
import { createVoiceRelay } from './voice.js';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { WebSocketServer, WebSocket } from 'ws';
import type { RawData, WebSocket as WsType } from 'ws';
import type { AlarmState, BlackoutState, BombState, ChannelState, ClientMessage, DroppedLanternState, MachineState, PlayerState, PropState, RoomSnapshot, NoiseState, Mode, RoomPhase, RoundWinner, ServerMessage, Vec3, WardState } from '../shared/protocol.js';
import {
  BATTERY_LANTERN_BONUS_MS, CAMERA_MARK_MS, CAMERA_RECHARGE_MS, CAMERA_VEIL_BURN, ALARM_RING_MS, BOMB_FUSE_MS, BOMB_RADIUS, BOMB_SELF_FACTOR, NEXT_ROUND_MS, PIPE_BOMBS,
  PURGE_KNOCKDOWN_MS, PURGE_POUNCE_DAMAGE, PURGE_SLASH_COOLDOWN_MS, PURGE_SLASH_DAMAGE, SENSE_COOLDOWN_MS, SENSE_MS, STAB_COOLDOWN_MS, STAB_RANGE, STAB_WINDUP_MS, TRIP_ALARMS,
  CLING_VEIL_REGEN_MULT, DEFAULT_TOOL, FEED_HEAL_FRACTION, FEED_MS, GUNFIRE_REVEAL_MS, MEDKIT_HEAL, MEDKIT_REACH,
  OMEN_DURATION_MS, POUNCE_COOLDOWN_MS, POUNCE_DAMAGE, POUNCE_HIT_RADIUS, POUNCE_KNOCKDOWN_MS,
  purgeEntityHealth, PURGE_ROUND_MS, TOOL_CHARGES, TOOL_COOLDOWN_MS, WEAPONS,
  type PhotoEvent, type ToolKind,
} from '../shared/wave3.js';
import {
  CROUCH_EYE_HEIGHT, EYE_HEIGHT, FEED_RANGE, HISTORY_MS, PositionHistory, ReelRecorder, cameraCatches, clampPitch, clampRewind,
  createWeaponState, finishReload, firstTouched, hashSeed, isWeaponKind, mulberry32, omenActive, omenText, parseLoadout,
  alarmBeam, blastDamage, crossesBeam, damageAt, pelletDirections, scanBand, stepBomb, strikeTarget, viewDirection, sightClear, startOmenSchedule, startReload, stepOmens, swapWeapon, tracePellet, tryFire,
  type BombBody, type OmenSchedule, type ShotTarget,
} from '../shared/wave3Rules.js';
import { ensureOneEntity, getRespawnCandidates, normalizeMovementIntent, sanitizeChat, sanitizeName, type MovementIntent } from '../shared/gameRules.js';
import {
  ATTACK_COOLDOWN_MS, ATTACK_RANGE, BLACKOUT_COOLDOWN_MS, BLACKOUT_MS, BLACKOUT_RADIUS, CHANNEL_MOVE_LIMIT,
  BIND_CANCEL_RANGE, BIND_CHANNEL_MS, BIND_IMMUNITY_MS, BIND_PUSHBACK, BIND_RANGE, BIND_STAGGER_MS, BINDING_HOUR_VEIL_CAP,
  FOCUS_HALF_ANGLE, FOCUS_RANGE, PING_COOLDOWN_MS, PING_RANGE, SNUFF_RANGE,
  UNVEIL_MS, VEIL_AFTER_UNVEIL, WARD_REGION_RADIUS,
  flareVeil, initialLitWardIds, lightRegionAt, nearBurningWard, roundedPosition, stepVeil, updateObjectives,
  veilBurnRate, veilRegenRate, walkableAlong, type ObjectiveState, type VeilState,
  DECOY_COOLDOWN_MS, DECOY_MS, EXPOSE_MS, FLARE_COOLDOWN_MS, FLARE_RANGE, HUNGER_BURST_MS, HUNGER_RANGE, MAX_FLARES,
  MOTION_COOLDOWN_MS, MOTION_RANGE, MOTION_RECENT_MS, REVIVE_CHANNEL_MS, REVIVE_HEALTH_FRACTION, REVIVE_RANGE,
  WARD_RANGE, LANTERN_BURN_RANGE, LANTERN_GUTTER_MS, LANTERN_PICKUP_RANGE,
  flameCooldownMs, kindleChannel, packFactor, pickHumanUse, snuffChannelMs,
  ambushReady, attackDamage, consumeAmbush, consumeFlare, containmentScore, decoyPosition,
  FLASHLIGHT_RANGE, horizontalDistance, inFlashlightCone, inMachineLight, stepMachine,
  MACHINE_BURN_PER_SECOND, MACHINE_RANGE, MACHINE_RUN_MS, MACHINE_START_MS, MACHINE_WRECKED_MS, MACHINE_WRECK_MS, insideBlackout, isAbilityName, isInteractAction, motionBearing,
  nearest, stepFlashlight, stepHunger, toggleFlashlight, updateAmbush,
  type AmbushState, type FlashlightState,
} from '../shared/features.js';
import {
  ALONE_RANGE, HAUNT_COOLDOWN_MS, hauntTarget, FEAR_SEND_MS, FEAR_SHAKEN, FEAR_TERRIFIED, PREY_RANGE, createFear, noteInput, noteShock, noteVoice, phantomDue, stepFear,
  type FearState, type PhantomEvent, type PhantomKind,
} from '../shared/fear.js';
import { roundEnding } from '../shared/outcomes.js';
import { DEFAULT_MAP_ID, getMap, isMapId } from '../shared/maps/registry.js';
import { DOOR_PROTOCOL, SNAPSHOT_COMPRESSION_PARAM } from '../shared/protocol.js';
import { propLayout } from '../shared/maps/props.js';
import { groundAt, planRoundSpawns, spawnForArrival } from '../shared/maps/mapRules.js';
import type { MapId } from '../shared/protocol.js';
import {
  DOORBELL_RANGE, REACTIVE, REACTIVE_NOISE, REACTIVE_NOISE_MS, REACTIVE_TOUCH_MS, TELEVISION_RANGE, canSpeak, hitReactive, powerCut,
  reactiveBeside, reactiveInReach, reactiveInSight, reactiveObjects, reactivesTouched, speakThrough, startReactive, stepReactives,
  type ReactiveEntry, type ReactiveObject,
} from '../shared/reactive.js';
import { MIMIC_RANGE, isVec3 } from '../shared/voiceProtocol.js';
import { allowedIntent, createMoveClock, runMoveCommand, runUnseenCommand, settleOnGround, type MoveClock } from '../shared/movement.js';
import { restingMotion, UNSEEN_HEIGHT } from '../shared/unseenMove.js';
import { spaceOf } from '../shared/maps/space.js';
import { clampPhysicsDt, requestJump, stepVertical, stepFreeProp, throwVelocity, carriedPropOffset, type VerticalState } from '../shared/physics.js';

import { PracticeRoutes, botIntent, type BotState } from './sandboxBots.js';

interface ClientSession { id: string; ws: WsType }
interface Room {
  doors: RoundDoors;
  chase: ChaseSounds;
  routes?: PracticeRoutes;
  botsPaused?: boolean;
  code: string;
  hostId: string;
  mode: Mode;
  phase: RoomPhase;
  roundEndsAt: number;
  players: Map<string, PlayerState>;
  props: PropState[];
  /** Bottles thrown and broken this round, and when each may come back. */
  brokenGlass: { id: string; at: number }[];
  noises: NoiseState[];
  settings: RoomSnapshot['settings'];
  mapId: MapId;
  wards: WardState[];
  blackouts: BlackoutState[];
  machine?: MachineState;
  /** Alarms, bells and televisions that are busy, resting, out or broken. */
  reactive: ReactiveEntry[];
  /** Lanterns on the floor (gutter out after 10 s). */
  lanterns: DroppedLanternState[];
  /** Binding Hour / Long Dark state (mirrored into snapshots). */
  objective: ObjectiveState;
  /** Server time the current round started (Long Dark grace). */
  roundStartedAt: number;
  /** Host changed roundLength by hand (switching to Purge then keeps it). */
  roundLengthCustom: boolean;
  /** Omen schedule (Hunt and Purge rounds only). */
  omens?: OmenSchedule;
  /** Reveal reel being recorded (Hunt and Purge rounds only). */
  reel?: ReelRecorder;
  /** Lag-compensation position history per player. */
  history: Map<string, PositionHistory>;
  shotSeq: number;
  /** Humans who left while down this round. The next joiners take their place, still down. */
  fallen: number;
  fearSentAt: number;
  bombs: (BombState & BombBody)[];
  alarms: (AlarmState & { ownerId: string })[];
  /** Purge: soldiers the Unseen has taken this round, who plays it next, and when that round starts by itself. */
  kills: number;
  nextEntityId?: string;
  nextRoundAt?: number;
}

/** Server-only per-player feature state. Never serialized. */
interface PlayerExtra {
  flashlight: FlashlightState;
  ambush: AmbushState;
  burstUntil: number;
  lastMovedAt: number;
  /** Human is holding the focus input. */
  focusHeld: boolean;
  /** Entity veil bookkeeping (veil value mirrored to PlayerState.veil). */
  veil: VeilState;
  channelStart?: { x: number; z: number };
  /** Entity: last time a human focus beam or flare burned the veil (cancels snuffing). */
  lastHumanBurnAt: number;
  /** Entity: staggered by a bind until this time (no movement or abilities). */
  staggerUntil: number;
  slamUntil?: number;
  /** Last input pitch (camera aim). */
  pitch: number;
  /** Purge: server time of the last accepted shot. */
  lastShotAt: number;
  /** Camera tool: next charge arrives at this time (0 = not recharging). */
  cameraRechargeAt: number;
  /** Battery tool: the next dropped lantern of this player gutters BATTERY_LANTERN_BONUS_MS later. */
  lanternBonus: boolean;
  /** Purge: fed on by the Unseen; out for the rest of the round (not revivable). */
  out: boolean;
  /** Purge: damage dealt to the Unseen this round. */
  dealt: number;
  disguiseBreakUntil?: number;
  stalk: Stalk;
  hauntReadyAt: number;
  fear: FearState;
  moveClock: MoveClock;
  /** Last fear message sent to this player (resent only when it changes). */
  fearSent: string;
}
const extras = new Map<string, PlayerExtra>();
function freshExtra(): PlayerExtra {
  return { flashlight: { wanted: true, battery: 1 }, ambush: { windowUntil: 0 }, burstUntil: 0, lastMovedAt: 0, focusHeld: false, veil: { veil: 1, lastBurnAt: 0, immuneUntil: 0 }, lastHumanBurnAt: 0, staggerUntil: 0,
    pitch: 0, lastShotAt: 0, cameraRechargeAt: 0, lanternBonus: false, out: false, dealt: 0, stalk: new Stalk(), hauntReadyAt: 0, fear: createFear(), fearSent: '', moveClock: createMoveClock() };
}
function extraFor(id: string): PlayerExtra {
  let extra = extras.get(id);
  if (!extra) {
    extra = freshExtra();
    extras.set(id, extra);
  }
  return extra;
}

/** Reset equipment, hunger and channels to round-start values. */
function initFeatures(player: PlayerState, mode: Mode) {
  extras.set(player.id, freshExtra());
  player.flashlightOn = player.role === 'human';
  player.battery = 1;
  player.flares = mode === 'purge' ? 0 : MAX_FLARES;
  // Wave 3 loadout: Hunt/Sandbox humans carry a tool, Purge soldiers a primary + pistol.
  player.tool ??= DEFAULT_TOOL;
  player.primary ??= 'rifle';
  const soldier = player.role === 'human' && mode === 'purge';
  player.toolCharges = player.role === 'human' && !soldier ? TOOL_CHARGES[player.tool] : undefined;
  player.weapon = soldier ? createWeaponState(player.primary) : undefined;
  player.maxHealth = undefined;
  player.cling = undefined;
  player.leaping = undefined;
  player.motion = player.role === 'entity' ? restingMotion() : undefined;
  player.stabAt = player.senseUntil = undefined;
  player.ruined = undefined;
  player.gadgets = mode !== 'purge' ? undefined : player.role === 'entity' ? PIPE_BOMBS : TRIP_ALARMS;
  player.knockedUntil = undefined;
  player.hunger = 0;
  player.exposedUntil = 0;
  player.channel = undefined;
  player.downedAt = undefined;
  player.veil = 1;
  player.unveiledUntil = 0;
  player.focusing = false;
  player.echo = false;
  player.lantern = false;
  player.interferenceAt = undefined;
  player.disguise = player.disguiseReadyAt = undefined;
}

/** Five wards per map; the two farthest from the entity's start begin lit. Purge has no wards. */
function makeWards(mapId: MapId, entityStart?: { x: number; z: number }, mode: Mode = 'hunt'): WardState[] {
  if (mode === 'purge') return [];
  const anchors = getMap(mapId).wards;
  const lit = new Set(entityStart ? initialLitWardIds(anchors, entityStart) : []);
  return anchors.map(w => ({ id: w.id, label: w.label, position: { ...w.position }, lit: lit.has(w.id), progress: lit.has(w.id) ? 1 : 0, region: WARD_REGION_RADIUS }));
}

const app = express();
const httpServer = createServer(app);
const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 64 * 1024, perMessageDeflate: { threshold: 512, zlibDeflateOptions: { level: 3 }, serverNoContextTakeover: false, clientNoContextTakeover: true } });
const PORT = Number(process.env.PORT ?? 8080);
const rooms = new Map<string, Room>();
const sessions = new Map<WsType, ClientSession>();
const voice = createVoiceRelay<Room>({
  send: (playerId, msg) => sendToPlayer(playerId, msg as ServerMessage),
  getRoomState: (id) => { for (const r of rooms.values()) if (r.players.has(id)) return r; return undefined; },
  preyPosition: (room, targetId) => preyPosition(room, targetId),
  onNerve: (id, level) => noteVoice(extraFor(id).fear, level, Date.now()),
  pushNoise: (room, noise) => {
    room.noises.push(noise);
    const now = Date.now(), mimic = voice.snapshotFields(room).voice.mimics.find(m => !m.onlyFor && m.until > now);
    const set = mimic && reactiveBeside(reactiveObjects(room.mapId), 'television', mimic.position, 0.5);
    if (set) speakThrough(room.reactive, set, now, mimic.until);
    // The relay only pushes noises for a validated Mimic: a reel highlight.
    room.reel?.moment(Date.now(), 'mimic', 'The Unseen spoke in a stolen voice', noise.position, entityFor(room)?.id);
  },
});
const SANDBOX_RECOVERY_MS = 1500;
const recoveryAt = new WeakMap<PlayerState, number>();

app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));
if (existsSync('dist')) {
  // Fetch the current entry point for both home and invite links. Bundled assets have hashed names.
  app.use(express.static('dist', { index:false, setHeaders(res,path) {
    if (path.endsWith('.html')) res.setHeader('Cache-Control','no-store');
  } }));
  app.use((_req, res) => res.set('Cache-Control','no-store').sendFile(`${process.cwd()}/dist/index.html`));
}

/** Something in the street answers back. Nobody is told who did it: that is for the players to work out. */
function setOff(room: Room, object: ReactiveObject | undefined, now: number): boolean {
  if (!object || !startReactive(room.reactive, object, now)) return false;
  if (REACTIVE[object.kind].loud) reactiveNoise(room, object, now);
  return true;
}
function reactiveNoise(room: Room, object: ReactiveObject, now: number) {
  room.noises.push({ id: `${REACTIVE_NOISE}${object.id}-${now}`, position: { ...object.position }, kind: 'disturb', expiresAt: now + REACTIVE_NOISE_MS });
}
/** Bullets, thrown props and blasts: whatever lies along the line from `a` to `b`. */
function strikeReactives(room: Room, a: Vec3, b: Vec3, pad: number, now: number) {
  for (const object of reactivesTouched(reactiveObjects(room.mapId), a, b, pad)) if (hitReactive(room.reactive, object, now)) reactiveNoise(room, object, now);
}
/** Last thing E can mean: never beside a ward or the machine, where a hand means something else. */
function touchReactive(room: Room, player: PlayerState, now: number) {
  if (player.lantern || (player.knockedUntil ?? 0) > now || player.motion?.air || (player.unveiledUntil ?? 0) > now || isStaggered(player, now)) return;
  const at = room.doors.map.machine?.position;
  if ((at && horizontalDistance(player.position, at) <= MACHINE_RANGE) || room.wards.some(w => horizontalDistance(player.position, w.position) <= WARD_RANGE)) return;
  const object = reactiveInReach(reactiveObjects(room.mapId), room.reactive, player);
  if (object && checkCooldown(player.id, 'touch', REACTIVE_TOUCH_MS, now)) setOff(room, object, now);
}
/** A voice thrown beside a working television comes out of the television. The relay checks the request as always. */
function throughTelevision(room: Room, player: PlayerState, msg: ClientMessage): ClientMessage {
  if (msg.type !== 'voice-mimic' || msg.targetId !== undefined || player.role !== 'entity' || room.phase !== 'playing' || !isVec3(msg.position)) return msg;
  const set = reactiveBeside(reactiveObjects(room.mapId), 'television', msg.position, TELEVISION_RANGE);
  if (!set || !canSpeak(room.reactive, set) || horizontalDistance(player.position, msg.position) > MIMIC_RANGE || horizontalDistance(player.position, set.position) > MIMIC_RANGE) return msg;
  return { ...msg, position: { ...msg.position, x: set.position.x, z: set.position.z } };
}

function makeMachine(mapId: MapId): MachineState | undefined {
  const m = getMap(mapId).machine;
  return m && { id: m.id, label: m.label, phase: 'ready', until: 0 };
}

/** Bottles in the air after a throw (glass that was only dropped or knocked about survives). */
const thrownGlass = new WeakSet<PropState>();
/** A new bottle stands where the broken one started, once this long has passed and nobody is close enough to see it appear. */
const GLASS_RETURNS_MS = 30_000;
const GLASS_RETURN_CLEAR = 9;
function shatterProp(room: Room, prop: PropState, velocity: Vec3, now: number) {
  room.props = room.props.filter(p => p !== prop);
  room.brokenGlass.push({ id: prop.id, at: now + GLASS_RETURNS_MS });
  broadcast(room, { type:'event', kind:'shatter', text:'', position:{ ...prop.position }, velocity });
}
function returnGlass(room: Room, now: number) {
  if (!room.brokenGlass.length) return;
  const fresh = makeProps(room.mapId);
  room.brokenGlass = room.brokenGlass.filter(({ id, at }) => {
    const prop = fresh.find(p => p.id === id);
    if (!prop) return false;
    if (now < at || [...room.players.values()].some(p => p.alive && distance(p.position, prop.position) < GLASS_RETURN_CLEAR)) return true;
    room.props.push(prop);
    return false;
  });
}

function makeProps(mapId: MapId = DEFAULT_MAP_ID): PropState[] {
  return propLayout(mapId).map(({ x, y, z, kind }, i) => ({ id:`prop-${i+1}`, kind, position:{x,y,z}, rotation:i*0.71, velocity:{x:0,y:0,z:0} }));
}

const HUNT_ROUND_MS = 900000;
/** New rooms open in Purge: short rounds, squad against one hunter. */
const OPENING_MODE: Mode = process.env.UNSEEN_OPENING_MODE === 'hunt' ? 'hunt' : 'purge';
function newRoom(code: string, hostId: string): Room {
  return { code, hostId, chase:new ChaseSounds(), doors:new RoundDoors(DEFAULT_MAP_ID), mode:OPENING_MODE, bombs:[], alarms:[], kills:0, mapId:DEFAULT_MAP_ID, phase:'lobby', roundEndsAt:0, players:new Map(), props:makeProps(), brokenGlass:[], noises:[], reactive:[], settings:{roundLength:OPENING_MODE==='purge' ? PURGE_ROUND_MS : HUNT_ROUND_MS,humanHealth:100,respawn:false,friendlyFire:false}, wards:makeWards('research-facility'), blackouts:[], lanterns:[], objective:{bindingHour:false}, roundStartedAt:0,
    roundLengthCustom:false, history:new Map(), shotSeq:0, fallen:0, fearSentAt:0 };
}

function code(): string { return Math.random().toString(36).slice(2,8).toUpperCase().padEnd(6,'X'); }

function send(ws: WsType, message: unknown) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}

function sendToPlayer(playerId: string, message: ServerMessage) {
  for (const [ws, session] of sessions) if (session.id === playerId) send(ws, message);
}

function broadcast(room: Room, message: unknown) {
  const text=JSON.stringify(message);
  for (const [ws, session] of sessions) if (room.players.has(session.id) && ws.readyState === WebSocket.OPEN) ws.send(text);
}

/** Positions keep millimetres: whole centimetres are a visible shiver at 20 snapshots a second. */
const round2 = (key: string, value: unknown) => {
  if (typeof value !== 'number' || Number.isInteger(value)) return value;
  const grain = key === 'x' || key === 'y' || key === 'z' ? 1000 : key === 'stamina' ? 10000 : 100;
  return Math.round(value * grain) / grain;
};
/** Serialize once per audience: humans see decoys as ordinary footsteps; only the entity sees 'decoy'. */
function sendRoomSnapshot(room: Room) {
  const snap = snapshot(room);
  const entityPayload = JSON.stringify({ type: 'snapshot', snapshot: snap }, round2);
  const masked = snap.noises.some(n => n.kind === 'decoy')
    ? JSON.stringify({ type: 'snapshot', snapshot: { ...snap, noises: snap.noises.map(n => n.kind === 'decoy' ? { ...n, kind: 'footsteps' } : n) } }, round2)
    : entityPayload;
  const packed = new Map<string, Buffer>();
  const pack = (text: string) => { let b = packed.get(text); if (!b) { b = deflateRawSync(text, { level: 6 }); packed.set(text, b); } return b; };
  for (const [ws, session] of sessions) {
    const member = room.players.get(session.id);
    if (!member || ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > MAX_BACKLOG_BYTES) continue;
    const payload = member.role === 'entity' ? entityPayload : masked;
    if (compressedSockets.has(ws)) ws.send(pack(payload), { binary: true, compress: false });
    else ws.send(payload);
  }
}

function snapshotPlayer(p: PlayerState): PlayerState {
  const extra=extraFor(p.id), now=Date.now();
  return {...p,cooldowns:cooldownsFor(p.id),movedAt:extra.moveClock.movedAt||undefined,
    burstUntil:extra.burstUntil>now ? extra.burstUntil : undefined,staggerUntil:extra.staggerUntil>now ? extra.staggerUntil : undefined};
}

function snapshot(room: Room): RoomSnapshot {
  return { doors:room.doors.state, botsPaused:room.botsPaused, roomCode:room.code, mode:room.mode, mapId:room.mapId, phase:room.phase, hostId:room.hostId, roundEndsAt:room.roundEndsAt, serverTime:Date.now(), players:[...room.players.values()].map(snapshotPlayer), props:room.props, noises:room.noises, settings:room.settings,
    wards:room.wards, machine:room.machine, blackouts:room.blackouts, containment:containmentScore(room.wards), containmentGoal:room.wards.length,
    bindingHour:room.objective.bindingHour, longDarkEndsAt:room.objective.longDarkEndsAt, lanterns:room.lanterns,
    reactive:room.reactive.length ? room.reactive : undefined,
    bombs:room.bombs.map(({id,position,explodesAt})=>({id,position,explodesAt})), alarms:room.alarms.map(({id,from,to,trippedUntil})=>({id,from,to,trippedUntil})),
    nextRoundAt:room.nextRoundAt, nextEntityId:room.nextEntityId,
    omen:room.phase==='playing' ? room.omens?.current : undefined, nextOmenAt:room.phase==='playing' ? room.omens?.nextAt : undefined, ...voice.snapshotFields(room) };
}

/** Runs one movement command for the server time it may claim. */
function runCommand(room: Room, player: PlayerState, msg: ClientMessage, intent: MovementIntent, now: number, frozen=false) {
  const extra=extraFor(player.id);
  const x=player.position.x, z=player.position.z;
  runMoveCommand(room.doors.map,player,extra.moveClock,msg as {seq?:unknown;dt?:unknown},intent,
    {...player,burstUntil:extra.burstUntil,staggerUntil:extra.staggerUntil},now,frozen);
  const p=player.position;
  const loud=!frozen && intent.sprint && !intent.crouch && !omenActive(room.omens,'hush',now)
    && p.y-groundAt(room.doors.map,p.x,p.z)<0.3;
  const step=room.chase.run(player,Math.hypot(p.x-x,p.z-z),loud,now);
  if (step) room.noises.push(step);
}

function distance(a: {x:number,y:number,z:number}, b:{x:number,y:number,z:number}) {
  return Math.hypot(a.x-b.x, a.y-b.y, a.z-b.z);
}

function resetRoom(room: Room, mapId = room.mapId): boolean {
  const plan = planRoundSpawns(getMap(mapId), [...room.players.values()]);
  if (!plan) {
    broadcast(room, {type:'event', kind:'role', text:'No safe starting positions. Choose another map.'});
    return false;
  }
  room.routes = undefined; room.botsPaused = undefined;
  room.mapId = mapId;
  room.doors = new RoundDoors(mapId);
  room.chase = new ChaseSounds();
  for (const { player, spawn } of plan) {
    recoveryAt.delete(player);
    player.position = { ...spawn.position }; player.rotation = spawn.facing; player.health=room.settings.humanHealth; player.alive=true;
    player.carrying=undefined; player.revealUntil=0; player.markedUntil=0; player.stunHits=0; player.lastInputAt=0;
    initFeatures(player, room.mode);
    resetVerticalState(player.id);
  }
  room.props = makeProps(room.mapId); room.brokenGlass=[]; room.noises=[];
  const entityStart = plan.find(({ player }) => player.role === 'entity')?.spawn.position;
  room.wards = makeWards(room.mapId, entityStart, room.mode); room.blackouts=[]; room.lanterns=[]; room.machine = makeMachine(room.mapId);
  room.objective = { bindingHour: false }; room.roundStartedAt = 0;
  room.omens = undefined; room.reel = undefined; room.history.clear(); room.fallen = 0;
  room.bombs = []; room.alarms = []; room.reactive = []; room.kills = 0;
  if (room.mode === 'purge') {
    const soldiers = [...room.players.values()].filter(p => p.role === 'human').length;
    const entity = entityFor(room);
    if (entity) { entity.maxHealth = purgeEntityHealth(soldiers); entity.health = entity.maxHealth; }
  }
  return true;
}

/** Humans in the round, downed ones included (packFactor input). */
function humanCount(room: Room) { let n=0; for (const p of room.players.values()) if (p.role==='human') n++; return n; }

function entityFor(room: Room) { return [...room.players.values()].find(p => p.role==='entity'); }

function announceThrow(room: Room, prop: PropState, player: PlayerState) {
  broadcast(room,{type:'propThrow',propId:prop.id,byId:player.id,kind:prop.kind,position:prop.position,velocity:prop.velocity});
}

function placeHeldProp(prop: PropState, carrier: PlayerState) {
  const offset = carriedPropOffset(carrier.rotation);
  prop.position = { x: carrier.position.x + offset.x, y: carrier.position.y + 1.1, z: carrier.position.z + offset.z };
}

function releaseCarriedProp(room: Room, player: PlayerState) {
  const prop=player.carrying ? room.props.find(candidate=>candidate.id===player.carrying) : undefined;
  if(prop){
    prop.carrierId=undefined;
    prop.position={...prop.position,y:groundAt(room.doors.map,prop.position.x,prop.position.z)};
    prop.velocity={x:0,y:0,z:0};
  }
  player.carrying=undefined;
}

const cooldowns = new Map<string, number>();
let noiseSeq = 0;
function checkCooldown(id: string, ability: string, ms: number, now: number) {
  const key = `${id}:${ability}`; const until=cooldowns.get(key) ?? 0;
  if (now < until) return false;
  cooldowns.set(key, now+ms); return true;
}

function cooldownReady(id: string, ability: string, now: number) {
  return now >= (cooldowns.get(`${id}:${ability}`) ?? 0);
}

const COOLDOWN_ABILITIES = ['attack','whisper','disturb','reveal','flare','flashlight','motion','blackout','decoy','ping','pounce','stab','bomb','sense','tool'] as const;
function cooldownsFor(id: string): PlayerState['cooldowns'] {
  const out: NonNullable<PlayerState['cooldowns']> = {};
  for (const ability of COOLDOWN_ABILITIES) { const until=cooldowns.get(`${id}:${ability}`); if (until) out[ability]=until; }
  return out;
}

function endRound(room: Room, text: string, winner: RoundWinner = 'none') {
  const now=Date.now();
  room.phase='lobby'; room.roundEndsAt=0;
  for (const player of room.players.values()) {
    player.channel=undefined;
    player.cling=undefined; player.leaping=undefined; player.stabAt=player.senseUntil=undefined;
    player.knockedUntil=undefined;
    player.disguise=player.disguiseReadyAt=undefined;
  }
  room.lanterns=[];
  room.blackouts=[];
  room.omens=undefined; room.bombs=[]; room.alarms=[]; room.reactive=[];
  if (room.mode==='purge') planNextRound(room,winner,now);
  const rattled=[...room.players.values()].filter(p=>p.role==='human').map(p=>({id:p.id,name:p.name,peak:Math.round(extraFor(p.id).fear.peak*100)/100}))
    .sort((a,b)=>b.peak-a.peak)[0];
  broadcast(room,{type:'event',kind:'roundEnd',text,winner,...(room.mode!=='sandbox' && rattled && rattled.peak>=FEAR_TERRIFIED ? {rattled} : {})});
  const recorder=room.reel; room.reel=undefined;
  if (recorder) {
    recorder.sample(now,reelSubjects(room),true);
    broadcast(room,{type:'reel',reel:recorder.finish(now,winner)});
  }
}

/** Kill the Unseen and you play it next. It keeps the part as long as it takes at least one soldier a round. */
function planNextRound(room: Room, winner: RoundWinner, now: number) {
  const entity=entityFor(room), soldiers=[...room.players.values()].filter(p=>p.role==='human');
  const best=soldiers.reduce<PlayerState|undefined>((a,b)=>(!a || extraFor(b.id).dealt>extraFor(a.id).dealt ? b : a),undefined);
  const heir=best && extraFor(best.id).dealt>0 ? best : soldiers[Math.floor(Math.random()*soldiers.length)];
  if (winner==='humans') room.nextEntityId??=heir?.id;
  else room.nextEntityId=entity && room.kills>0 ? entity.id : heir?.id;
  room.nextRoundAt=room.players.size>1 && winner!=='none' ? now+NEXT_ROUND_MS : undefined;
}

// Breaking cover always gives the victim the same tell, even on expiry,
// cancellation or a manual X immediately followed by an attack.
function breakDisguise(entity: PlayerState, now: number) {
  if (!entity.disguise) return;
  entity.disguise = undefined;
  const until = now + DISGUISE_BREAK_MS;
  extraFor(entity.id).disguiseBreakUntil = until;
  entity.revealUntil = Math.max(entity.revealUntil, until);
  const key = entity.id + ':attack';
  cooldowns.set(key, Math.max(cooldowns.get(key) ?? 0, until));
}

function toggleDisguise(room: Room, entity: PlayerState, now: number) {
  if (entity.role !== 'entity') return;
  if (entity.disguise) return breakDisguise(entity, now);
  if ((entity.disguiseReadyAt ?? 0) > now || entity.markedUntil > now || entity.revealUntil > now ||
      (entity.unveiledUntil ?? 0) > now || isStaggered(entity,now) || entity.stabAt || entity.channel ||
      entity.motion?.air || entity.cling || room.objective.bindingHour) return;
  const humans = [...room.players.values()].filter(p => p.role === 'human' && p.alive && !p.echo);
  const source = watched(room.doors.map,entity,extraFor(entity.id).pitch,humans) ??
    nearest(entity.position,humans,p=>p.position,Infinity) ??
    (room.mode === 'sandbox' && room.players.size === 1 ? entity : undefined);
  if (!source) return;
  entity.disguise = { sourceId: source.id, until: now + DISGUISE_DURATION_MS };
  entity.disguiseReadyAt = now + DISGUISE_COOLDOWN_MS;
}

function slash(room: Room, player: PlayerState, now: number) {
  const extra = extraFor(player.id);
  if ((player.unveiledUntil ?? 0) > now || isStaggered(player,now)) return;
  if(!player.stabAt && checkCooldown(player.id,'attack',room.mode==='purge'?PURGE_SLASH_COOLDOWN_MS:ATTACK_COOLDOWN_MS,now)) {
    extra.stalk.interrupt();
    // One blow, one body: whoever it is facing, and never through a wall.
    const target=strikeTarget(room.doors.map,player.position,player.rotation,extra.pitch,[...room.players.values()].filter(p=>p.role==='human' && p.alive),ATTACK_RANGE);
    if (!target) room.doors.smash(player,extra.pitch,now);
    if (target && room.mode==='purge') damageHuman(room,target,PURGE_SLASH_DAMAGE,now,player,`${target.name} was slashed`);
    else if (target) {
      const hungry=(player.hunger??0)>=1;
      const ambush=ambushReady(extra.ambush,now);
      const damage=attackDamage(hungry,ambush);
      damageHuman(room,target,damage,now,player,`${target.name} was struck${hungry?' by a starving lunge':ambush?' from ambush':''}`);
      if (hungry) { player.hunger=0; extra.burstUntil=now+HUNGER_BURST_MS; }
      if (ambush) consumeAmbush(extra.ambush,now);
    }
  }
}

const botNames = ['Ash', 'Finch', 'Juno', 'Moss', 'Pip', 'Nova', 'Scout'];
const botStates = new WeakMap<PlayerState, BotState>();
let botSerial = 0;
function resetBot(p: PlayerState, now: number) {
  botStates.set(p, { panicUntil: 0, attackAt: now + 4000, hauntAt: now + 2000, scares: 0 });
}

function forgetPlayer(room: Room, p: PlayerState) {
  recoveryAt.delete(p);
  room.players.delete(p.id);
  room.history.delete(p.id);
  verticalStates.delete(p.id);
  extras.delete(p.id);
  for (const ability of [...COOLDOWN_ABILITIES,'swap','touch']) cooldowns.delete(`${p.id}:${ability}`);
}

/** Only a host in the Sandbox lobby can change the roster. No connections or voice identities for bots. */
function setBots(room: Room, count: number) {
  const roster = [...room.players.values()], bots = roster.filter(p => p.bot);
  if (count === bots.length || !Number.isInteger(count) || count < 0 || count > 8 - (roster.length - bots.length)) return;
  for (const bot of bots.slice(count)) forgetPlayer(room, bot);
  for (let n = bots.length; n < count; n++) {
    const id = 'bot-' + ++botSerial;
    const bot: PlayerState = { id, bot: true, name: 'Bot ' + botNames[n], role: 'human',
      position: { x: 0, y: 0, z: 0 }, rotation: 0, health: room.settings.humanHealth, alive: true,
      crouching: false, revealUntil: 0, markedUntil: 0, stunHits: 0, ready: true, lastInputAt: 0 };
    room.players.set(id, bot);
  }
  ensureOneEntity([...room.players.values()]);
  resetRoom(room);
}

function startPractice(room: Room, now: number) {
  const roster = [...room.players.values()], bots = roster.filter(p => p.bot);
  if (!bots.length) return;
  const routes = room.routes = new PracticeRoutes(getMap(room.mapId));
  const people = roster.filter(p => !p.bot);
  const placed: PlayerState[] = [];
  for (const bot of bots) {
    resetBot(bot, now);
    if (people.length === 1) {
      const player = people[0];
      routes.follow(player.position, now);
      const spot = routes.nearby(player, placed, room.doors.map);
      if (spot) bot.position = spot;
      bot.rotation = Math.atan2(bot.position.x - player.position.x, bot.position.z - player.position.z);
      placed.push(bot);
    }
  }
}

function updatePractice(room: Room, now: number) {
  const routes = room.routes;
  if (!routes) return;
  const roster = [...room.players.values()];
  const bots = roster.filter(p => p.bot);
  const target = roster.find(p => !p.bot && p.alive && p.role === 'entity') ?? roster.find(p => !p.bot && p.alive);
  const active = target && !room.botsPaused && now >= room.roundStartedAt + 900;
  if (active) routes.follow(target.position, now);
  for (const [index, bot] of bots.entries()) {
    const extra = extraFor(bot.id);
    extra.focusHeld = false;
    if (!active || !bot.alive || (bot.knockedUntil ?? 0) > now) continue;
    const map = room.doors.map;
    const state = botStates.get(bot)!;
    const { input, visible, range } = botIntent(map, routes, bot, target, bots, index, state, now, room.noises);
    const command = { type: 'input' as const, ...input, pitch: 0 };
    const facing = {...bot,rotation:input.yaw};
    const door = aimDoor(map,room.doors.state,facing,0,now);
    if (door?.closed && door.distance<=DOOR_REACH && input.forward>0)
      room.doors.swing(facing,0,now,door.door.index,roster,room.props);
    if (bot.role === 'human') {
      noteInput(extra.fear, input.yaw, input.sprint, now);
      extra.focusHeld = !!input.focus;
      bot.rotation = input.yaw;
      runCommand(room, bot, command, input, now);
      settleOnGround(map, bot.position, getVerticalState(bot.id));
    } else {
      moveUnseen(room, bot, command, input, now);
      if (!visible || isStaggered(bot, now) || (bot.unveiledUntil ?? 0) > now) continue;
      if (now >= state.hauntAt && hauntTarget(bot.position, bot.rotation, roster) === target) {
        haunt(room, bot, { type: 'haunt', kind: state.scares++ % 2 ? 'jumpscare' : 'apparition', targetId: target.id }, now);
        state.hauntAt = now + HAUNT_COOLDOWN_MS;
      }
      if (range < ATTACK_RANGE && now >= state.attackAt) {
        slash(room, bot, now);
        state.attackAt = now + 3200;
      }
    }
  }
}

function startRound(room: Room) {
  const next=room.nextEntityId ? room.players.get(room.nextEntityId) : undefined;
  if (next && room.mode==='purge') for (const p of room.players.values()) p.role=p===next ? 'entity' : 'human';
  room.nextEntityId=undefined; room.nextRoundAt=undefined;
  ensureOneEntity([...room.players.values()]);
  if (!resetRoom(room)) return;
  const startedAt=Date.now();
  if (room.mode === 'sandbox') startPractice(room, startedAt);
  room.phase='playing'; room.roundStartedAt=startedAt; room.roundEndsAt=room.mode==='sandbox'?0:startedAt+room.settings.roundLength;
  if (room.mode!=='sandbox') { room.omens=startOmenSchedule(startedAt); room.reel=new ReelRecorder(room.mapId,startedAt); room.reel.sample(startedAt,reelSubjects(room),true); }
  broadcast(room,{type:'event',kind:'roundStart',text:room.mode==='hunt'?'The Hunt begins.':room.mode==='purge'?'The Purge begins.':'Sandbox is open.'});
}

function reelSubjects(room: Room) {
  return [...room.players.values()].map(p=>({id:p.id,name:p.name,role:p.role,position:p.position,alive:p.alive,clinging:!!p.cling,lantern:!!p.lantern}));
}

const OBJECTIVE_TEXT = {
  bindingHourStart: 'The Binding Hour! Every ward burns. Bind the Unseen to win',
  bindingHourEnd: 'A ward was snuffed. The Binding Hour ends',
  longDarkStart: 'The Long Dark: relight any ward by hand (E) within 45 s',
  longDarkCancel: 'A ward is relit. The Long Dark lifts',
} as const;

function checkObjectives(room: Room, now: number) {
  if (room.phase!=='playing') return;
  const flames=[...room.players.values()].filter(p=>p.lantern).length+room.lanterns.length;
  const result=updateObjectives(room.objective,room.wards,room.mode,now,room.roundStartedAt,flames);
  for (const event of result.events) {
    broadcast(room,{type:'event',kind:event.startsWith('binding')?'bindingHour':'longDark',text:OBJECTIVE_TEXT[event]});
  }
  if (result.winner==='entity') { const end=roundEnding(room.mode,'longDark'); endRound(room,end.text,end.winner); }
}

function isStaggered(player: PlayerState, now: number) {
  return player.role==='entity' && now < extraFor(player.id).staggerUntil;
}

function flashlightEffective(room: Room, player: PlayerState, now: number): boolean {
  const light=extraFor(player.id).flashlight;
  return player.role==='human' && player.alive && light.wanted && light.battery>0 && !insideBlackout(player.position,room.blackouts,now);
}

function beginChannel(player: PlayerState, kind: ChannelState['kind'], targetId: string, now: number, ms: number) {
  breakDisguise(player,now);
  player.channel={kind,targetId,startedAt:now,endsAt:now+ms};
  extraFor(player.id).channelStart={x:player.position.x,z:player.position.z};
}

let lanternSeq=0;
/** Put a carried lantern on the floor; it gutters out in 10 s unless picked up. */
function dropLantern(room: Room, player: PlayerState, now: number) {
  if (!player.lantern) return;
  player.lantern=false;
  if (player.channel?.kind==='kindle') player.channel=undefined;
  const extra=extraFor(player.id);
  const bonus=extra.lanternBonus ? BATTERY_LANTERN_BONUS_MS : 0;
  extra.lanternBonus=false;
  room.lanterns.push({id:`l-${now}-${++lanternSeq}`,position:{x:player.position.x,y:groundAt(room.doors.map,player.position.x,player.position.z),z:player.position.z},gutterAt:now+LANTERN_GUTTER_MS+bonus});
}

function wardNoise(room: Room, ward: WardState, now: number) {
  room.noises.push({id:`n-${now}-${++noiseSeq}`,position:{...ward.position},kind:'ward',expiresAt:now+1500});
}

/**
 * 'use'. Humans: bind > revive > place lantern (kindle) > take flame > pick up dropped lantern > grab.
 * In the Long Dark humans can also light a dark ward by hand (slower, no flame needed).
 * Entity: snuff a dropped lantern (instant) > snuff a lit ward (channel) > grab.
 * Returns false if nothing applies (caller falls back to grab).
 */
function handleUse(room: Room, player: PlayerState, now: number): boolean {
  if (player.carrying) return false;
  const machine=room.machine;
  const atMachine=!!machine && horizontalDistance(player.position,room.doors.map.machine!.position)<=MACHINE_RANGE;
  if (player.role==='entity') {
    if ((player.unveiledUntil??0)>now || isStaggered(player,now) || player.cling || player.motion?.air) return false;
    if (room.mode==='purge') {
      const prey=nearest(player.position,[...room.players.values()].filter(p=>edible(room,p)),p=>p.position,FEED_RANGE);
      if (prey) { beginChannel(player,'feed',prey.id,now,FEED_MS); return true; }
    }
    const dropped=nearest(player.position,room.lanterns,l=>l.position,LANTERN_PICKUP_RANGE);
    if (dropped) {
      breakDisguise(player,now);
      room.lanterns=room.lanterns.filter(l=>l!==dropped);
      broadcast(room,{type:'event',kind:'snuff',text:'The Unseen snuffed a dropped lantern',position:{...dropped.position},playerId:player.id});
      return true;
    }
    const ward=nearest(player.position,room.wards.filter(w=>w.lit),w=>w.position,SNUFF_RANGE);
    if (!ward && atMachine && machine.phase!=='wrecked') { beginChannel(player,'wreck',machine.id,now,MACHINE_WRECK_MS); return true; }
    if (!ward) return false;
    beginChannel(player,'snuff',ward.id,now,snuffChannelMs(humanCount(room)));
    return true;
  }
  const entity=entityFor(room);
  const bindable=entity && entity.alive && (entity.unveiledUntil??0)>now && horizontalDistance(player.position,entity.position)<=BIND_RANGE ? entity : undefined;
  const echo=nearest(player.position,[...room.players.values()].filter(p=>p.id!==player.id && revivable(room,p)),p=>p.position,REVIVE_RANGE);
  const kindling=kindleChannel(!!player.lantern,room.objective.longDarkEndsAt!==undefined);
  const unlit=kindling ? nearest(player.position,room.wards.filter(w=>!w.lit),w=>w.position,WARD_RANGE) : undefined;
  const source=!player.lantern ? nearest(player.position,room.wards.filter(w=>w.lit && now>=(w.flameReadyAt??0)),w=>w.position,WARD_RANGE) : undefined;
  const dropped=!player.lantern ? nearest(player.position,room.lanterns,l=>l.position,LANTERN_PICKUP_RANGE) : undefined;
  switch (pickHumanUse({ bind:!!bindable, revive:!!echo, kindle:!!unlit, takeFlame:!!source, pickUp:!!dropped })) {
    case 'bind': beginChannel(player,'bind',bindable!.id,now,BIND_CHANNEL_MS); return true;
    case 'revive': beginChannel(player,'revive',echo!.id,now,REVIVE_CHANNEL_MS); return true;
    case 'kindle': beginChannel(player,kindling!.kind,unlit!.id,now,kindling!.ms); return true;
    case 'takeFlame':
      player.lantern=true; source!.flameReadyAt=now+flameCooldownMs(humanCount(room)); player.focusing=false;
      return true;
    case 'pickUp':
      room.lanterns=room.lanterns.filter(l=>l!==dropped); player.lantern=true; player.focusing=false;
      return true;
    default:
      if (atMachine && machine.phase==='ready') { beginChannel(player,'machine',machine.id,now,MACHINE_START_MS); return true; }
      return !!player.lantern; // Lantern carriers have no free hand for props.
  }
}

/** A dead soldier with something left on the bones. */
function edible(room: Room, p: PlayerState): boolean { return room.mode==='purge' && p.role==='human' && !p.alive && !p.ruined; }

/** Downed human that teammates can revive: Hunt Echoes (no respawn). In Purge the dead stay dead. */
function revivable(room: Room, p: PlayerState): boolean {
  if (p.role!=='human' || p.alive || extraFor(p.id).out) return false;
  return room.mode==='hunt' && !room.settings.respawn;
}

function channelStillValid(room: Room, player: PlayerState, now: number): boolean {
  const channel=player.channel; const extra=extraFor(player.id); const start=extra.channelStart;
  if (!channel || !start || !player.alive || player.carrying) return false;
  if (channel.kind==='snuff') {
    const ward=room.wards.find(w=>w.id===channel.targetId);
    return player.role==='entity' && !!ward && ward.lit && (player.unveiledUntil??0)<=now && !isStaggered(player,now)
      && extra.lastHumanBurnAt<channel.startedAt && horizontalDistance(start,player.position)<=CHANNEL_MOVE_LIMIT;
  }
  if (channel.kind==='wreck') return player.role==='entity' && !!room.machine && room.machine.phase!=='wrecked' && (player.unveiledUntil??0)<=now && !isStaggered(player,now)
    && !player.cling && !player.motion?.air && horizontalDistance(start,player.position)<=CHANNEL_MOVE_LIMIT;
  if (channel.kind==='feed') {
    const prey=room.players.get(channel.targetId);
    return player.role==='entity' && !!prey && edible(room,prey) && !player.cling && !player.motion?.air
      && horizontalDistance(start,player.position)<=CHANNEL_MOVE_LIMIT && horizontalDistance(player.position,prey.position)<=FEED_RANGE+0.5;
  }
  if (player.role!=='human') return false;
  if (channel.kind==='bind') {
    const entity=room.players.get(channel.targetId);
    return !!entity && entity.role==='entity' && entity.alive && (entity.unveiledUntil??0)>now
      && horizontalDistance(player.position,entity.position)<=BIND_CANCEL_RANGE;
  }
  if (horizontalDistance(start,player.position) > CHANNEL_MOVE_LIMIT) return false;
  if (channel.kind==='machine') return room.machine?.phase==='ready';
  if (channel.kind==='kindle') {
    const ward=room.wards.find(w=>w.id===channel.targetId);
    return !!player.lantern && !!ward && !ward.lit;
  }
  if (channel.kind==='ward') return room.objective.longDarkEndsAt!==undefined && room.wards.some(w=>w.id===channel.targetId && !w.lit);
  const target=room.players.get(channel.targetId);
  return !!target && revivable(room,target);
}

function unveil(room: Room, entity: PlayerState, now: number) {
  breakDisguise(entity,now);
  dropCling(entity,now);
  entity.veil=0;
  entity.unveiledUntil=now+UNVEIL_MS;
  broadcast(room,{type:'event',kind:'unveiled',text:'The Unseen is unveiled! Get close and press E to bind it',playerId:entity.id,position:{...entity.position}});
}

function updateVeil(room: Room, entity: PlayerState, beams: number, dt: number, now: number, flooded = false) {
  const extra=extraFor(entity.id); const state=extra.veil;
  const until=entity.unveiledUntil??0;
  if (until>now) { state.veil=0; entity.veil=0; return; }
  if (until>0) { // Unveil expired without a bind.
    entity.unveiledUntil=0;
    state.veil=VEIL_AFTER_UNVEIL;
    state.lastBurnAt=now;
  }
  if (beams>0 && now>=state.immuneUntil) extra.lastHumanBurnAt=now;
  const carriers=[...room.players.values()].filter(p=>p.role==='human' && p.alive && p.lantern
    && horizontalDistance(p.position,entity.position)<=LANTERN_BURN_RANGE && !insideBlackout(p.position,room.blackouts,now)).length;
  const burn=veilBurnRate(beams,nearBurningWard(entity.position,room.wards,room.blackouts,now),carriers,packFactor(humanCount(room)))*(omenActive(room.omens,'bloodMoon',now)?2:1)+(flooded?MACHINE_BURN_PER_SECOND:0);
  const regen=veilRegenRate(insideBlackout(entity.position,room.blackouts,now),lightRegionAt(entity.position,room.wards))*(entity.cling?CLING_VEIL_REGEN_MULT:1);
  const cap=room.objective.bindingHour ? BINDING_HOUR_VEIL_CAP : 1;
  if (stepVeil(state,burn,dt,now,regen,cap)) unveil(room,entity,now);
  entity.veil=state.veil;
}

/** A bind in the Binding Hour wins the Hunt. Otherwise: stagger 3 s, veil reset, +1 flare for every human. */
function completeBind(room: Room, binder: PlayerState, entity: PlayerState, now: number) {
  for (const p of room.players.values()) if (p.channel?.kind==='bind') p.channel=undefined;
  const winning=room.mode==='hunt' && room.objective.bindingHour;
  broadcast(room,{type:'event',kind:'bind',text:winning?`${binder.name} bound the Unseen in the Binding Hour`:`${binder.name} bound the Unseen. It staggers`,playerId:binder.id,position:{...entity.position}});
  room.reel?.moment(now,'bind',`${binder.name} bound the Unseen`,entity.position,binder.id);
  if (winning) { const end=roundEnding(room.mode,'bound'); endRound(room,end.text,end.winner); return; }
  const extra=extraFor(entity.id); const state=extra.veil;
  state.veil=1; state.immuneUntil=now+BIND_IMMUNITY_MS; state.lastBurnAt=now;
  extra.staggerUntil=now+BIND_STAGGER_MS;
  dropCling(entity,now);
  entity.veil=room.objective.bindingHour ? BINDING_HOUR_VEIL_CAP : 1; entity.unveiledUntil=0; entity.channel=undefined;
  const pushed=walkableAlong(room.doors.map,entity.position,{x:entity.position.x-binder.position.x,z:entity.position.z-binder.position.z},BIND_PUSHBACK);
  entity.position={...pushed,y:entity.position.y};
  for (const p of room.players.values()) if (p.role==='human') p.flares=Math.min(MAX_FLARES,(p.flares??0)+1);
}

let lastFeatureStepAt=0;
/** Per-tick equipment, exposure, hunger, blackout and channel rules. Runs only while playing. */
function updateFeatures(room: Room, now: number, dt: number) {
  room.blackouts=room.blackouts.filter(b=>b.until>now);
  // Cold Wind: dropped lanterns gutter 3x faster (two extra milliseconds per elapsed one).
  if (omenActive(room.omens,'coldWind',now)) for (const l of room.lanterns) l.gutterAt-=dt*2000;
  room.lanterns=room.lanterns.filter(l=>l.gutterAt>now);
  const map=room.doors.map;
  const players=[...room.players.values()];
  const humans=players.filter(p=>p.role==='human');
  const flicker=omenActive(room.omens,'flicker',now);
  if (room.reactive.length) room.reactive=stepReactives(room.reactive,reactiveObjects(room.mapId),now,voice.snapshotFields(room).voice.mimics.some(m=>!m.onlyFor));
  if (room.machine) room.machine=stepMachine(room.machine,now);
  const machineLit=(p: PlayerState)=>inMachineLight(map,room.machine,p.position,room.blackouts,now);
  updateCrowding(map, room.mode, humans, now);
  for (const human of humans) {
    const extra=extraFor(human.id);
    const focusing=extra.focusHeld && !!human.flashlightOn && !human.lantern;
    const before=extra.flashlight.battery;
    const interference=!flicker && (human.interferenceAt ?? Infinity)<=now;
    human.flashlightOn=stepFlashlight(extra.flashlight,dt,insideBlackout(human.position,room.blackouts,now),human.alive,focusing,
      machineLit(human) ? 'lit' : lightRegionAt(human.position,room.wards),interference);
    // The Lights Stutter: flashlights cost nothing while it lasts (recharge still applies).
    if (flicker) extra.flashlight.battery=Math.max(before,extra.flashlight.battery);
    human.battery=extra.flashlight.battery;
    human.focusing=extra.focusHeld && human.flashlightOn && !human.lantern;
  }
  const entity=entityFor(room);
  if (entity && entity.alive) {
    entity.flashlightOn=false; entity.focusing=false;
    const sees=(h: PlayerState)=>sightClear(map,{x:h.position.x,y:h.position.y+(h.crouching?CROUCH_EYE_HEIGHT:EYE_HEIGHT),z:h.position.z},entity.position,entity.crouching);
    const lit=humans.filter(h=>h.alive && h.flashlightOn);
    const beams=lit.filter(h=>h.focusing && inFlashlightCone(h.position,h.rotation,entity.position,FOCUS_RANGE,FOCUS_HALF_ANGLE) && sees(h)).length;
    // Blood Moon: the Unseen is exposed twice as easily (beam reach doubled).
    const exposeRange=FLASHLIGHT_RANGE*(omenActive(room.omens,'bloodMoon',now)?2:1);
    const exposed=beams>0 || lit.some(h=>inFlashlightCone(h.position,h.rotation,entity.position,exposeRange) && sees(h));
    const flooded=machineLit(entity);
    if (exposed || flooded || room.objective.bindingHour) entity.exposedUntil=now+EXPOSE_MS;
    if (entity.disguise) {
      const source = room.players.get(entity.disguise.sourceId);
      if (now >= entity.disguise.until || !source?.alive || (source === entity ? room.players.size > 1 : source.role !== 'human') ||
          beams || flooded || room.objective.bindingHour || entity.markedUntil > now || entity.revealUntil > now ||
          (entity.unveiledUntil ?? 0) > now || isStaggered(entity,now)) breakDisguise(entity,now);
    }
    // Purge: no veil/unveil; the light only exposes.
    if (room.mode!=='purge') updateVeil(room,entity,beams,dt,now,flooded);
    entity.hunger=stepHunger(entity.hunger??0,dt,{
      nearHuman: humans.some(h=>h.alive && horizontalDistance(h.position,entity.position)<=HUNGER_RANGE),
      exposed: (entity.exposedUntil??0)>now || beams>0,
      marked: entity.markedUntil>now,
      revealed: entity.revealUntil>now,
    });
  }

  for (const player of players) if (player.channel && !channelStillValid(room,player,now)) {
    if (player.channel.kind==='snuff') { const ward=room.wards.find(w=>w.id===player.channel!.targetId); if (ward?.lit) ward.progress=1; }
    player.channel=undefined;
  }
  // Snuffing: a lit ward's progress visibly drains from 1 to 0 over the channel.
  if (entity?.channel?.kind==='snuff') {
    const channel=entity.channel;
    const ward=room.wards.find(w=>w.id===channel.targetId)!;
    ward.progress=Math.max(0,Math.min(1,(channel.endsAt-now)/Math.max(1,channel.endsAt-channel.startedAt)));
    if (now>=channel.endsAt) {
      ward.lit=false; ward.progress=0; entity.channel=undefined;
      ward.flameReadyAt=undefined;
      wardNoise(room,ward,now);
      broadcast(room,{type:'event',kind:'snuff',text:`The ${ward.label} ward was snuffed`,position:{...ward.position},playerId:entity.id});
      room.reel?.moment(now,'snuff',`The ${ward.label} ward was snuffed`,ward.position,entity.id);
    }
  }
  for (const human of humans) {
    const channel=human.channel;
    if ((channel?.kind!=='kindle' && channel?.kind!=='ward') || now<channel.endsAt) continue;
    const ward=room.wards.find(w=>w.id===channel.targetId)!;
    ward.lit=true; ward.progress=1; ward.flameReadyAt=now;
    human.lantern=false; human.channel=undefined;
    // The one who lit it earns a flare (paying the whole team kept everyone topped up).
    human.flares=Math.min(MAX_FLARES,(human.flares??0)+1);
    wardNoise(room,ward,now);
    broadcast(room,{type:'event',kind:'ward',text:`${human.name} lit the ${ward.label} ward`,position:{...ward.position},playerId:human.id});
    room.reel?.moment(now,'ward',`${human.name} lit the ${ward.label} ward`,ward.position,human.id);
  }
  for (const human of humans) {
    const channel=human.channel;
    if (channel?.kind!=='bind' || now<channel.endsAt || !entity) continue;
    completeBind(room,human,entity,now);
    if (room.phase!=='playing') return;
    break;
  }
  for (const human of humans) {
    const channel=human.channel;
    if (channel?.kind!=='revive' || now<channel.endsAt) continue;
    const target=room.players.get(channel.targetId)!;
    reviveHuman(room,target,Math.round(room.settings.humanHealth*REVIVE_HEALTH_FRACTION),`${human.name} revived ${target.name}`);
  }
  const starter=humans.find(h=>h.channel?.kind==='machine' && now>=h.channel.endsAt);
  if (starter && room.machine) {
    for (const h of humans) if (h.channel?.kind==='machine') h.channel=undefined;
    room.machine={...room.machine,phase:'running',until:now+MACHINE_RUN_MS};
    const at={...map.machine!.center};
    broadcast(room,{type:'event',kind:'machine',text:`${starter.name} started the ${room.machine.label}`,position:at,playerId:starter.id});
    room.reel?.moment(now,'ward',`${starter.name} started the ${room.machine.label}`,at,starter.id);
  }
  if (entity?.channel?.kind==='wreck' && now>=entity.channel.endsAt && room.machine) {
    entity.channel=undefined;
    room.machine={...room.machine,phase:'wrecked',until:now+MACHINE_WRECKED_MS};
    broadcast(room,{type:'event',kind:'machine',text:`The Unseen wrecked the ${room.machine.label}`,position:{...map.machine!.position},playerId:entity.id});
  }
  if (entity?.channel?.kind==='feed' && now>=entity.channel.endsAt) completeFeed(room,entity,now);
  checkObjectives(room,now);
}

function reviveHuman(room: Room, target: PlayerState, health: number, text: string) {
  target.alive=true;
  target.echo=false;
  target.health=Math.max(1,Math.min(room.settings.humanHealth,health));
  target.downedAt=undefined;
  target.crouching=false;
  target.knockedUntil=undefined;
  extraFor(target.id).flashlight.wanted=true;
  resetVerticalState(target.id);
  for (const other of room.players.values()) if (other.channel?.kind==='revive' && other.channel.targetId===target.id) other.channel=undefined;
  broadcast(room,{type:'event',kind:'revive',text,playerId:target.id,position:{...target.position}});
}

/** Feeding completes: the Unseen heals and the soldier is out for good. */
function completeFeed(room: Room, entity: PlayerState, now: number) {
  const prey=room.players.get(entity.channel!.targetId);
  entity.channel=undefined;
  if (!prey) return;
  const max=entity.maxHealth ?? entity.health;
  entity.health=Math.min(max,Math.round(entity.health+FEED_HEAL_FRACTION*max));
  extraFor(prey.id).out=true; prey.ruined=true;
  prey.alive=false; prey.echo=false; prey.channel=undefined;
  for (const other of room.players.values()) if (other.channel?.targetId===prey.id) other.channel=undefined;
  const text=`The Unseen fed on ${prey.name}`;
  broadcast(room,{type:'event',kind:'feed',text,playerId:entity.id,targetId:prey.id,position:{...prey.position}});
  room.reel?.moment(now,'feed',text,prey.position,prey.id);
}

function updateRecovery(room: Room, now: number) {
  const sandbox = room.mode === 'sandbox';
  // A downed Sandbox human can inherit the entity role before recovery.
  const participants = [...room.players.values()].filter(p => sandbox || p.role === 'human');
  const canRespawn = sandbox || (room.settings.respawn && room.mode === 'hunt');
  // Nobody left standing means nobody can be reviving either.
  if (!canRespawn && participants.length > 0 && participants.every(p => !p.alive)) {
    const end=roundEnding(room.mode,'allDown'); endRound(room,end.text,end.winner);
    return;
  }
  for (const player of getRespawnCandidates(participants, canRespawn)) {
    if (sandbox && now < (recoveryAt.get(player) ?? 0)) continue;
    // Account for earlier arrivals in this tick. Never force a blocked start.
    const spawn = spawnForArrival(room.doors.map, player.role, room.players.values());
    if (!spawn) continue;
    player.position = { ...spawn.position };
    player.rotation = spawn.facing;
    player.health = room.settings.humanHealth;
    if (player.bot && room.routes) {
      resetBot(player, now);
      const people = participants.filter(p => !p.bot);
      if (people.length === 1 && people[0].alive) {
        const spot = room.routes.nearby(people[0], participants.filter(p => p.bot && p.alive));
        if (spot) player.position = spot;
      }
    }
    player.alive = true;
    player.crouching = false;
    player.lastInputAt = 0;
    player.downedAt = undefined;
    player.echo = false;
    extraFor(player.id).flashlight.wanted = true;
    resetVerticalState(player.id);
    recoveryAt.delete(player);
  }
}

function handleEcho(room: Room, player: PlayerState, msg: ClientMessage) {
  const now=Date.now();
  if (msg.type==='input') {
    const intent=allowedIntent(player,normalizeMovementIntent(msg));
    player.rotation=intent.yaw; player.crouching=false;
    runCommand(room,player,msg,intent,now);
    player.position.y=groundAt(room.doors.map,player.position.x,player.position.z);
    return;
  }
  if (msg.type==='ability' && msg.ability==='ping' && checkCooldown(player.id,'ping',PING_COOLDOWN_MS,now)) {
    const entity=entityFor(room);
    if (entity && horizontalDistance(player.position,entity.position)<=PING_RANGE) {
      const event: ServerMessage={type:'event',kind:'ping',text:`${player.name}'s Echo marks the Unseen`,playerId:player.id,position:roundedPosition(entity.position)};
      for (const human of room.players.values()) if (human.role==='human') sendToPlayer(human.id,event);
    } else sendToPlayer(player.id,{type:'event',kind:'ping',text:'Your Echo senses nothing within 18 m',playerId:player.id});
  }
}

// ---------------------------------------------------------------------------------------------
// Wave 3: loadouts, tools, wall-cling + pounce, Purge weapons, feeding, omens, reveal reel.
// ---------------------------------------------------------------------------------------------

// ---- Fear and paranoia (shared/fear.ts) ----

const yawAhead=(yaw: number)=>({x:-Math.sin(yaw),z:-Math.cos(yaw)});
const frightened=(room: Room)=>[...room.players.values()].filter(p=>p.role==='human' && p.alive && extraFor(p.id).fear.level>=FEAR_SHAKEN)
  .sort((a,b)=>extraFor(b.id).fear.level-extraFor(a.id).fear.level);

/** Just behind a terrified human in reach of the Unseen, or undefined. */
function preyPosition(room: Room, targetId: string): Vec3 | undefined {
  const target=room.players.get(targetId), entity=entityFor(room);
  if (!entity || !target || target.role!=='human' || !target.alive || extraFor(targetId).fear.level<FEAR_TERRIFIED
    || horizontalDistance(entity.position,target.position)>PREY_RANGE) return undefined;
  return walkableAlong(room.doors.map,target.position,yawAhead(target.rotation+Math.PI),2.5);
}

// Only the observer gets the meter. The target hears and sees the cues without
// receiving the Unseen's position. Re-check live aim on T between simulation ticks.
function updateStalk(room: Room, entity: PlayerState | undefined, now: number, cast = false) {
  if (!entity || entity.role !== 'entity' || entity.bot) return;
  const { stalk, pitch } = extraFor(entity.id);
  if (!entity.alive || (entity.unveiledUntil ?? 0) > now || isStaggered(entity, now) || entity.stabAt) {
    stalk.interrupt();
  } else {
    const target = stalk.aim(room.doors.map, entity, pitch, room.players, now);
    const cue = cast ? stalk.spend(room.players, target, room.mode, now) : stalk.tick(room.players, target, now);
    if (target && cue) {
      if (cast) breakDisguise(entity,now);
      const fear = extraFor(target.id).fear;
      fear.phantomAt = Math.max(fear.phantomAt, now + 9000);
      const bot = botStates.get(target);
      if (bot) {
        noteShock(fear, cast ? 1 : 0.35);
        bot.panicUntil = now + (cue.kind === 'reveal' ? 3500 : cast ? 2000 : 550);
      } else sendToPlayer(target.id, cue);
    }
  }
  const status = stalk.status();
  if (status) sendToPlayer(entity.id, status);
}

function haunt(room: Room, caster: PlayerState, msg: Extract<ClientMessage, {type:'haunt'}>, now: number) {
  if (caster.role !== 'entity' || (msg.kind !== 'apparition' && msg.kind !== 'jumpscare')) return;
  const extra = extraFor(caster.id);
  if (now < extra.hauntReadyAt) return;
  if ((caster.unveiledUntil ?? 0) > now || isStaggered(caster, now)) {
    sendToPlayer(caster.id, {type:'error', text:'Wait until you recover to haunt'});
    return;
  }
  const target = hauntTarget(caster.position, caster.rotation, room.players.values());
  if (!target || target.id !== msg.targetId) {
    sendToPlayer(caster.id, {type:'error', text:'Keep your target in sight and try again'});
    return;
  }
  // Try both edges of the victim's view, then the centre and sides in tight rooms.
  const side = Math.random() < 0.5 ? -1 : 1;
  let position = target.position;
  for (const offset of [side * 0.36, -side * 0.36, 0, side, -side, Math.PI]) {
    const p = walkableAlong(room.doors.map, target.position, yawAhead(target.rotation + offset), 6);
    if (horizontalDistance(p, target.position) > horizontalDistance(position, target.position)) position = p;
    if (horizontalDistance(position, target.position) >= 3) break;
  }
  breakDisguise(caster,now);
  extra.hauntReadyAt = now + HAUNT_COOLDOWN_MS;
  // Let this play out without layering an automatic phantom over it.
  const fear = extraFor(target.id).fear;
  fear.phantomAt = Math.max(fear.phantomAt, now + 9000);
  const mind = botStates.get(target);
  if (mind) {
    noteShock(fear, 1);
    mind.panicUntil = now + (msg.kind === 'jumpscare' ? 1800 : 1100);
  }
  sendToPlayer(target.id, {type:'phantom', phantom:{kind:msg.kind, position}});
  sendToPlayer(caster.id, {type:'haunted', targetId:target.id, readyAt:extra.hauntReadyAt});
}

/** A trick for one player's senses, placed where it could really have happened. */
function makePhantom(room: Room, victim: PlayerState): PhantomEvent | undefined {
  const map=room.doors.map;
  const at=(turn: number, reach: number)=>walkableAlong(map,victim.position,yawAhead(victim.rotation+turn),reach);
  const friends=[...room.players.values()].filter(p=>p.id!==victim.id && p.role==='human' && p.alive && horizontalDistance(p.position,victim.position)>=ALONE_RANGE);
  const kinds: PhantomKind[]=['steps','steps','whisper','breath','knock'];
  // In Purge soldiers would shoot at it, so nobody gets a false friend there.
  if (friends.length && room.mode!=='purge') kinds.push('friend','friend');
  const kind=kinds[Math.floor(Math.random()*kinds.length)];
  const side=Math.random()<0.5 ? -1 : 1;
  if (kind==='friend') {
    const friend=friends[Math.floor(Math.random()*friends.length)];
    const position=at(side*(0.35+0.4*Math.random()),13);
    if (horizontalDistance(position,victim.position)>=8) return {kind,position,sourceId:friend.id};
    return {kind:'steps',position:at(Math.PI,9)};
  }
  return {kind,position:kind==='steps' ? at(Math.PI+side*0.4,9) : kind==='knock' ? at(side*(1.2+Math.random()),9) : at(Math.PI+side*0.5,1.6)};
}

function updateFear(room: Room, now: number, dt: number) {
  const humans=[...room.players.values()].filter(p=>p.role==='human');
  for (const human of humans) {
    const fear=extraFor(human.id).fear;
    if (!human.alive) { fear.level=0; fear.panic=0; fear.voice=0; fear.phantomAt=0; continue; }
    const alone=!humans.some(p=>p.id!==human.id && p.alive && horizontalDistance(p.position,human.position)<=ALONE_RANGE);
    const lit=!!human.flashlightOn || !!human.lantern || lightRegionAt(human.position,room.wards);
    stepFear(fear,dt,now,{alone,dark:!lit || insideBlackout(human.position,room.blackouts,now)});
  }
  const scared=frightened(room);
  for (const human of humans) if (phantomDue(extraFor(human.id).fear,now,Math.random) && human===scared[0]) {
    const phantom=makePhantom(room,human);
    if (phantom) sendToPlayer(human.id,{type:'phantom',phantom});
  }
  if (now-room.fearSentAt<FEAR_SEND_MS) return;
  room.fearSentAt=now;
  const level=(p: PlayerState)=>Math.round(extraFor(p.id).fear.level*20)/20;
  for (const player of room.players.values()) {
    const message: ServerMessage=player.role==='human' ? {type:'fear',self:level(player)} : {type:'fear',prey:scared.map(p=>({id:p.id,level:level(p)}))};
    const text=JSON.stringify(message), extra=extraFor(player.id);
    if (text!==extra.fearSent) { extra.fearSent=text; sendToPlayer(player.id,message); }
  }
}

/** Damage a living human; at 0 they go down (Echo in Hunt, out for the round in Purge). Returns true if downed. */
/** Tells the room either way, so everyone near hears and sees it land. */
function damageHuman(room: Room, target: PlayerState, damage: number, now: number, by: PlayerState, text=''): boolean {
  target.health=Math.max(0,target.health-damage);
  target.channel=undefined;
  noteShock(extraFor(target.id).fear,0.7);
  dropLantern(room,target,now);
  if (target.health>0) { broadcast(room,{type:'event',kind:'hit',text,playerId:target.id,by:by.id,damage}); return false; }
  target.alive=false;
  const observer = entityFor(room);
  if (observer?.disguise?.sourceId === target.id) breakDisguise(observer,now);
  target.downedAt=now;
  for (const other of room.players.values()) if (other.role==='human' && other.alive) noteShock(extraFor(other.id).fear,0.35);
  target.echo=room.mode==='hunt' && !room.settings.respawn;
  if (by.role==='entity') room.kills+=1;
  target.flashlightOn=false;
  target.knockedUntil=undefined;
  if (target.weapon) target.weapon.reloadUntil=undefined;
  releaseCarriedProp(room,target);
  if (room.mode==='sandbox') recoveryAt.set(target,now+SANDBOX_RECOVERY_MS);
  broadcast(room,{type:'event',kind:'incapacitated',text:by.role==='entity'?`${target.name} was taken by the Unseen`:`${target.name} was shot down by ${by.name}`,playerId:target.id,by:by.id,damage});
  room.reel?.moment(now,'down',`${target.name} went down`,target.position,target.id);
  return true;
}

function handleLoadout(room: Room, player: PlayerState, msg: unknown) {
  if (room.phase!=='lobby' && room.mode!=='sandbox') { sendToPlayer(player.id,{type:'error',text:'Loadouts can only change in the lobby'}); return; }
  const loadout=parseLoadout(msg);
  if (!loadout) { sendToPlayer(player.id,{type:'error',text:'Invalid loadout'}); return; }
  if (loadout.primary) player.primary=loadout.primary;
  if (loadout.tool && loadout.tool!==player.tool) {
    player.tool=loadout.tool;
    // Sandbox: the new tool arrives fully charged.
    if (player.role==='human' && room.mode!=='purge') { player.toolCharges=TOOL_CHARGES[loadout.tool]; extraFor(player.id).cameraRechargeAt=0; }
  }
  if (room.phase==='lobby') {
    // Keep the lobby preview of equipment in step with the choice.
    const soldier=player.role==='human' && room.mode==='purge';
    player.weapon=soldier ? createWeaponState(player.primary ?? 'rifle') : undefined;
    player.toolCharges=player.role==='human' && !soldier ? TOOL_CHARGES[player.tool ?? DEFAULT_TOOL] : undefined;
  }
}

function dropCling(player: PlayerState, _now: number) {
  player.cling=undefined; player.leaping=undefined;
  if (player.motion) { const air=player.motion.air || !!player.motion.grip; player.motion={...player.motion,grip:undefined,onward:undefined,leaping:false,air,velocity:{x:0,y:0,z:0}}; }
}

/** One command of the Unseen: running, leaping, crawling over walls and ceilings (shared/unseenMove.ts). */
function moveUnseen(room: Room, entity: PlayerState, msg: unknown, raw: MovementIntent, now: number, pitch=extraFor(entity.id).pitch) {
  const extra=extraFor(entity.id), before={...entity.position};
  const intent={...allowedIntent(entity,raw),pitch};
  entity.rotation=intent.yaw;
  const event=runUnseenCommand(room.doors.map,entity,extra.moveClock,msg as {seq?:unknown;dt?:unknown},intent,{...entity,burstUntil:extra.burstUntil,staggerUntil:extra.staggerUntil},now);
  const motion=entity.motion!;
  if (!motion.grip) entity.cling=undefined;
  else if (!entity.cling || entity.cling.normal.x!==motion.grip.x || entity.cling.normal.y!==motion.grip.y || entity.cling.normal.z!==motion.grip.z) entity.cling={normal:{...motion.grip},since:entity.cling?.since ?? now};
  entity.leaping=motion.leaping || undefined;
  entity.crouching=intent.crouch && !motion.grip && !motion.air;
  if ((motion.grip || motion.air) && entity.channel) entity.channel=undefined;
  const moved=distance(before,entity.position);
  if (moved>0.001) extra.lastMovedAt=now;
  updateAmbush(extra.ambush,intent.crouch,Math.hypot(intent.forward,intent.strafe)>0.1 || intent.jump,now);
  if (event==='leap') broadcast(room,{type:'event',kind:'pounce',text:'',playerId:entity.id,position:before});
  if (event==='grip') broadcast(room,{type:'event',kind:'cling',text:'',playerId:entity.id,position:{...entity.position}});
  if (motion.air || motion.grip || event) breakDisguise(entity,now);
  if ((motion.leaping || event) && (extra.disguiseBreakUntil ?? 0) <= now) pounceOn(room,entity,before,now);
}

/** A leap that lands on somebody bowls them over. */
function pounceOn(room: Room, entity: PlayerState, from: Vec3, now: number) {
  if (!cooldownReady(entity.id,'pounce',now)) return;
  const near=[...room.players.values()].filter(p=>p.role==='human' && p.alive && Math.abs(p.position.y+0.9-entity.position.y-UNSEEN_HEIGHT/2)<1.4);
  const victim=firstTouched(from,entity.position,near,p=>p.position,POUNCE_HIT_RADIUS);
  if (!victim || !sightClear(room.doors.map,{...entity.position,y:entity.position.y+UNSEEN_HEIGHT/2},victim.position,victim.crouching)
      || !checkCooldown(entity.id,'pounce',POUNCE_COOLDOWN_MS,now)) return;
  extraFor(entity.id).stalk.interrupt();
  const purge=room.mode==='purge', text=`The Unseen pounced on ${victim.name}`;
  broadcast(room,{type:'event',kind:'pounce',text,playerId:entity.id,targetId:victim.id,position:{...victim.position}});
  room.reel?.moment(now,'pounce',text,victim.position,victim.id);
  const damage=purge ? PURGE_POUNCE_DAMAGE : POUNCE_DAMAGE;
  if (damage>0 && damageHuman(room,victim,damage,now,entity)) return;
  victim.knockedUntil=now+(purge ? PURGE_KNOCKDOWN_MS : POUNCE_KNOCKDOWN_MS); victim.crouching=false;
  if (!damage) dropLantern(room,victim,now);
}

/** 'tool' ability: camera, scanner, med kit or spare battery (Hunt/Sandbox humans). */
function useTool(room: Room, player: PlayerState, now: number) {
  if (room.mode==='purge' || !cooldownReady(player.id,'tool',now)) return;
  const tool: ToolKind=player.tool ?? DEFAULT_TOOL;
  const charges=player.toolCharges ?? 0;
  if (charges<=0) {
    cooldowns.set(`${player.id}:tool`,now+250);
    sendToPlayer(player.id,{type:'event',kind:'tool',text:'No charges left',playerId:player.id});
    return;
  }
  const used=tool==='camera' ? useCamera(room,player,now) : tool==='scanner' ? useScanner(room,player,now)
    : tool==='medkit' ? useMedkit(room,player) : useBattery(player);
  cooldowns.set(`${player.id}:tool`,now+(used ? Math.max(250,TOOL_COOLDOWN_MS[tool]) : 250));
  if (!used) return;
  if (room.mode!=='sandbox') player.toolCharges=charges-1;
  const extra=extraFor(player.id);
  if (tool==='camera' && (player.toolCharges ?? 0)<TOOL_CHARGES.camera && !extra.cameraRechargeAt) extra.cameraRechargeAt=now+CAMERA_RECHARGE_MS;
}

let photoSeq=0;
function useCamera(room: Room, player: PlayerState, now: number): boolean {
  const extra=extraFor(player.id);
  const eye: Vec3={x:player.position.x,y:player.position.y+(player.crouching?CROUCH_EYE_HEIGHT:EYE_HEIGHT),z:player.position.z};
  const entity=entityFor(room);
  const caught=!!entity && entity.alive && cameraCatches(room.doors.map,eye,player.rotation,extra.pitch,entity.position,undefined,undefined,entity.crouching);
  const photo: PhotoEvent={id:`ph-${now}-${++photoSeq}`,byId:player.id,position:eye,yaw:player.rotation,pitch:extra.pitch,caught,at:now,
    ...(caught && entity ? {entityPosition:{...entity.position}} : {})};
  if (caught && entity) {
    breakDisguise(entity,now);
    entity.markedUntil=Math.max(entity.markedUntil,now+CAMERA_MARK_MS);
    const veil=extraFor(entity.id).veil;
    if ((entity.unveiledUntil??0)<=now && now>=veil.immuneUntil && room.mode!=='purge') {
      extraFor(entity.id).lastHumanBurnAt=now;
      veil.veil=Math.max(0,veil.veil-CAMERA_VEIL_BURN*packFactor(humanCount(room))*(omenActive(room.omens,'bloodMoon',now)?2:1));
      veil.lastBurnAt=now;
      entity.veil=veil.veil;
      if (veil.veil<=0) unveil(room,entity,now);
    }
    room.reel?.moment(now,'photo',`${player.name} caught the Unseen on film`,entity.position,player.id);
  }
  broadcast(room,{type:'photo',photo});
  broadcast(room,{type:'event',kind:'tool',text:caught?`${player.name}'s photo caught the Unseen`:`${player.name} took a photo`,playerId:player.id,position:{...player.position}});
  return true;
}

function useScanner(room: Room, player: PlayerState, now: number): boolean {
  void now;
  const entity=entityFor(room);
  if (!entity || !entity.alive) { sendToPlayer(player.id,{type:'event',kind:'scan',text:'Scanner: no signal',playerId:player.id}); return true; }
  // Like the motion scan (coarse bearing only), plus a distance band; works inside blackouts.
  const bearing=motionBearing(player.position,player.rotation,entity.position);
  const band=scanBand(horizontalDistance(player.position,entity.position));
  sendToPlayer(player.id,{type:'event',kind:'scan',text:`Scanner: the Unseen is ${band}, ${bearing}`,bearing,band,playerId:player.id});
  return true;
}

function useMedkit(room: Room, player: PlayerState): boolean {
  const downed=nearest(player.position,[...room.players.values()].filter(p=>p.id!==player.id && revivable(room,p)),p=>p.position,MEDKIT_REACH);
  if (downed) {
    reviveHuman(room,downed,MEDKIT_HEAL,`${player.name} revived ${downed.name} with a med kit`);
    return true;
  }
  if (player.health>=room.settings.humanHealth) {
    sendToPlayer(player.id,{type:'event',kind:'tool',text:'Nothing to heal',playerId:player.id});
    return false;
  }
  player.health=Math.min(room.settings.humanHealth,player.health+MEDKIT_HEAL);
  sendToPlayer(player.id,{type:'event',kind:'tool',text:'You patch yourself up',playerId:player.id});
  return true;
}

function useBattery(player: PlayerState): boolean {
  const extra=extraFor(player.id);
  extra.flashlight.battery=1;
  player.battery=1;
  extra.lanternBonus=true;
  sendToPlayer(player.id,{type:'event',kind:'tool',text:'Fresh battery. Your next dropped lantern burns 20 s longer',playerId:player.id});
  return true;
}

function killUnseen(room: Room, entity: PlayerState, by: PlayerState, now: number) {
  entity.health=0; entity.alive=false; entity.channel=undefined; entity.cling=undefined; entity.leaping=undefined; entity.stabAt=undefined;
  const own=by===entity;
  const text=own ? 'The Unseen blew itself up' : `${by.name} killed the Unseen`;
  broadcast(room,{type:'event',kind:'killed',text,playerId:by.id,targetId:entity.id,position:{...entity.position}});
  room.reel?.moment(now,'kill',text,entity.position,by.id);
  room.nextEntityId=own ? undefined : by.id;
  endRound(room,text,roundEnding(room.mode,'killed').winner);
}

/** The Unseen's own extras in Purge: the stab, pipe bombs and aura sight. */
function usePurgeAbility(room: Room, entity: PlayerState, ability: string, now: number) {
  if (ability==='stab' && !entity.stabAt && checkCooldown(entity.id,'stab',STAB_COOLDOWN_MS,now)) {
    extraFor(entity.id).stalk.interrupt();
    entity.stabAt=now+STAB_WINDUP_MS; entity.channel=undefined;
    broadcast(room,{type:'event',kind:'stab',text:'',playerId:entity.id,position:{...entity.position}});
  }
  if (ability==='bomb' && (entity.gadgets??0)>0 && checkCooldown(entity.id,'bomb',700,now)) {
    extraFor(entity.id).stalk.interrupt();
    entity.gadgets!-=1;
    const look=viewDirection(entity.rotation,extraFor(entity.id).pitch), y=entity.position.y+(entity.cling ? 0.5 : 1.3);
    room.bombs.push({id:`bomb-${now}`,position:{x:entity.position.x,y,z:entity.position.z},velocity:{x:look.x*13,y:look.y*13+3,z:look.z*13},explodesAt:now+BOMB_FUSE_MS});
    broadcast(room,{type:'event',kind:'noise',text:'',position:{...entity.position,y}});
  }
  // It must hold still to feel for them.
  if (ability==='sense' && (entity.cling || now-extraFor(entity.id).lastMovedAt>250) && checkCooldown(entity.id,'sense',SENSE_COOLDOWN_MS,now)) entity.senseUntil=now+SENSE_MS;
}

/** A soldier sticks a trip alarm on the wall in front of them. */
function placeAlarm(room: Room, soldier: PlayerState, now: number) {
  if (room.mode!=='purge' || !(soldier.gadgets!>0)) return;
  const eye={x:soldier.position.x,y:soldier.position.y+(soldier.crouching?CROUCH_EYE_HEIGHT:EYE_HEIGHT),z:soldier.position.z};
  const beam=alarmBeam(room.doors.map,eye,soldier.rotation,extraFor(soldier.id).pitch);
  if (!beam) { sendToPlayer(soldier.id,{type:'event',kind:'alarm',text:'Point at a wall within reach'}); return; }
  soldier.gadgets!-=1;
  room.alarms.push({id:`alarm-${soldier.id}-${now}`,ownerId:soldier.id,...beam,trippedUntil:0});
  sendToPlayer(soldier.id,{type:'event',kind:'alarm',text:'Trip alarm set',playerId:soldier.id,position:beam.from});
}

/** Per-tick Purge rules: the stab lands, bombs fly and burst, alarms watch. */
function updatePurge(room: Room, now: number, dt: number) {
  const entity=entityFor(room), map=room.doors.map;
  if (entity?.alive && entity.stabAt && now>=entity.stabAt) {
    entity.stabAt=undefined;
    const prey=strikeTarget(map,entity.position,entity.rotation,extraFor(entity.id).pitch,[...room.players.values()].filter(p=>p.role==='human' && p.alive),STAB_RANGE);
    if (prey) { prey.ruined=true; damageHuman(room,prey,Math.max(prey.health,1),now,entity,`${prey.name} was run through`); }
  }
  for (const alarm of room.alarms) if (entity?.alive && now>=alarm.trippedUntil && crossesBeam(alarm,entity.position,UNSEEN_HEIGHT)) {
    alarm.trippedUntil=now+ALARM_RING_MS;
    broadcast(room,{type:'event',kind:'alarm',text:'A trip alarm is ringing',position:alarm.from,targetId:alarm.id});
  }
  for (const bomb of room.bombs) stepBomb(spaceOf(map),bomb,dt);
  const due=room.bombs.filter(b=>now>=b.explodesAt);
  if (!due.length) return;
  room.bombs=room.bombs.filter(b=>now<b.explodesAt);
  for (const bomb of due) {
    const at={...bomb.position,y:bomb.position.y+0.25};
    broadcast(room,{type:'event',kind:'blast',text:'',position:at,playerId:entity?.id});
    for (const p of [...room.players.values()]) {
      const reach=distance(at,{...p.position,y:p.position.y+0.8});
      if (!p.alive || reach>=BOMB_RADIUS || !sightClear(map,at,p.position,true)) continue;
      const damage=blastDamage(reach);
      if (damage<=0) continue;
      if (p.role==='human') { if (entity) { const gone=damage>=p.health; if (gone) p.ruined=true; damageHuman(room,p,damage,now,entity,`${p.name} was caught in the blast`); } }
      else {
        breakDisguise(p,now);
        p.health=Math.max(0,p.health-Math.round(damage*BOMB_SELF_FACTOR));
        if (p.health<=0) { killUnseen(room,p,p,now); return; }
      }
    }
    strikeReactives(room,at,at,BOMB_RADIUS,now);
    for (const prop of room.props) { const d=distance(at,prop.position); if (!prop.carrierId && d<BOMB_RADIUS) { const k=6*(1-d/BOMB_RADIUS)/Math.max(0.4,d); prop.velocity={x:(prop.position.x-at.x)*k,y:4*(1-d/BOMB_RADIUS),z:(prop.position.z-at.z)*k}; } }
  }
}

/** Purge trigger pull: validated, lag-compensated hitscan. */
function handleFire(room: Room, shooter: PlayerState, msg: Extract<ClientMessage,{type:'fire'}>, now: number) {
  const state=shooter.weapon;
  if (room.mode!=='purge' || shooter.role!=='human' || !shooter.alive || !state) return;
  if (!isWeaponKind(msg.weapon) || typeof msg.yaw!=='number' || !Number.isFinite(msg.yaw)) return;
  const extra=extraFor(shooter.id);
  if (tryFire(state,msg.weapon,now,extra.lastShotAt)) return;
  const spec=WEAPONS[msg.weapon];
  // Early (jittered) shots are allowed, but the time is owed: the average rate never beats the interval.
  extra.lastShotAt=Math.max(now,extra.lastShotAt+spec.interval);
  const pitch=clampPitch(msg.pitch);
  const origin: Vec3={x:shooter.position.x,y:shooter.position.y+(shooter.crouching?CROUCH_EYE_HEIGHT:EYE_HEIGHT),z:shooter.position.z};
  const at=clampRewind(msg.viewTime,now);
  const rewound=(p: PlayerState): Vec3 => room.history.get(p.id)?.at(at,now,p.position) ?? { ...p.position };
  const entity=entityFor(room);
  const targets: ShotTarget[]=[];
  if (entity && entity.alive) targets.push({id:entity.id,base:rewound(entity)});
  if (room.settings.friendlyFire) for (const p of room.players.values()) if (p.id!==shooter.id && p.role==='human' && p.alive) targets.push({id:p.id,base:rewound(p)});
  const rng=mulberry32(hashSeed(`${room.code}:${shooter.id}:${++room.shotSeq}:${now}`));
  const map=room.doors.map;
  const to: Vec3[]=[];
  let surfaceMask=0;
  let entityDamage=0;
  const friendly=new Map<string,number>();
  for (const dir of pelletDirections(msg.yaw,pitch,spec,rng)) {
    const result=tracePellet(map,origin,dir,spec.range,targets);
    // Preserve the hit kind before rounding the endpoints for the network.
    if (!result.targetId && result.distance < spec.range) surfaceMask |= 1 << to.length;
    to.push({x:Math.round(result.point.x*100)/100,y:Math.round(result.point.y*100)/100,z:Math.round(result.point.z*100)/100});
    strikeReactives(room,origin,result.point,0.2,now);
    if (!result.targetId) continue;
    const dealt=damageAt(spec,result.distance);
    if (result.targetId===entity?.id) entityDamage+=dealt;
    else friendly.set(result.targetId,(friendly.get(result.targetId)??0)+dealt);
  }
  entityDamage=Math.round(entityDamage);
  for (const [id,d] of friendly) friendly.set(id,Math.round(d));
  broadcast(room,{type:'event',kind:'shot',text:'',playerId:shooter.id,shot:{by:shooter.id,from:origin,to,surfaceMask,hit:entityDamage>0,...(entityDamage>0?{damage:entityDamage}:{})}});
  // One gunfire noise per shooter, refreshed rather than stacked (snapshot size).
  const existing=room.noises.find(n=>n.kind==='gunfire' && n.sourceId===shooter.id);
  if (existing) { existing.position={x:shooter.position.x,y:0,z:shooter.position.z}; existing.expiresAt=now+GUNFIRE_REVEAL_MS; }
  else room.noises.push({id:`n-${now}-${++noiseSeq}`,position:{x:shooter.position.x,y:0,z:shooter.position.z},kind:'gunfire',expiresAt:now+GUNFIRE_REVEAL_MS,sourceId:shooter.id});
  shooter.markedUntil=Math.max(shooter.markedUntil,now+GUNFIRE_REVEAL_MS);
  for (const [id,damage] of friendly) { const mate=room.players.get(id); if (mate?.alive) damageHuman(room,mate,damage,now,shooter,`${mate.name} was hit by ${shooter.name}`); }
  if (entity && entityDamage>0 && entity.alive) {
    breakDisguise(entity,now);
    extra.dealt+=entityDamage;
    entity.health=Math.max(0,entity.health-entityDamage);
    if (entity.health<=0) {
      killUnseen(room,entity,shooter,now);
    }
  }
}

/** Per-tick wave-3 rules for a playing room. */
function updateWave3(room: Room, now: number) {
  const players=[...room.players.values()];
  for (const p of players) {
    if (p.knockedUntil!==undefined && now>=p.knockedUntil) p.knockedUntil=undefined;
    if (p.weapon) finishReload(p.weapon,now);
    const extra=extraFor(p.id);
    if (extra.cameraRechargeAt && now>=extra.cameraRechargeAt) {
      if (p.role==='human' && p.tool==='camera' && room.mode!=='purge') p.toolCharges=Math.min(TOOL_CHARGES.camera,(p.toolCharges??0)+1);
      extra.cameraRechargeAt=p.role==='human' && p.tool==='camera' && (p.toolCharges??0)<TOOL_CHARGES.camera ? now+CAMERA_RECHARGE_MS : 0;
    }
    let history=room.history.get(p.id);
    if (!history) { history=new PositionHistory(HISTORY_MS); room.history.set(p.id,history); }
    history.push(now,p.position);
  }
  if (room.omens) {
    const { started }=stepOmens(room.omens,now);
    if (started) {
      broadcast(room,{type:'event',kind:'omen',text:omenText(started.kind)});
      const entity=entityFor(room);
      // The Bell: one noise where the Unseen stands, identical for every audience.
      if (started.kind==='bell' && entity && entity.alive)
        room.noises.push({id:`n-${now}-${++noiseSeq}`,position:{x:entity.position.x,y:0,z:entity.position.z},kind:'bell',expiresAt:now+OMEN_DURATION_MS.bell});
    }
  }
  if (room.reel) {
    room.reel.sample(now,reelSubjects(room));
    const entity=entityFor(room);
    if (entity && entity.alive && (entity.exposedUntil??0)<=now && entity.markedUntil<=now)
      for (const h of players) if (h.role==='human' && h.alive) room.reel.nearMiss(now,h,entity);
  }
}

const compressedSockets = new WeakSet<WsType>();
const MESSAGE_BURST = 150, MESSAGES_PER_SECOND = 100;
const HEARTBEAT_MS = 15_000, MAX_BACKLOG_BYTES = 256 * 1024;
const alive = new WeakSet<WsType>();
setInterval(() => { for (const ws of wss.clients) { if (!alive.has(ws)) { ws.terminate(); continue; } alive.delete(ws); ws.ping(); } }, HEARTBEAT_MS);
wss.on('connection', (ws, req) => {
  const params = new URL(req.url ?? '/', 'http://local').searchParams;
  if (params.get(SNAPSHOT_COMPRESSION_PARAM) === '1') compressedSockets.add(ws);
  // A tab opened before doors existed ignores their state, predicts free movement and
  // gets pushed back by the server. Non-browser simulation peers have no renderer.
  const outdatedRenderer = req.headers.origin !== undefined && params.get('doors') !== DOOR_PROTOCOL;
  ws.on('error', () => ws.terminate());
  alive.add(ws); ws.on('pong', () => alive.add(ws));
  const bucket = { tokens: MESSAGE_BURST, at: Date.now() };
  ws.on('message', (data) => { try { onMessage(data); } catch (error) { console.error('Message handler failed', error); } });
  const onMessage = (data: RawData) => {
    const at=Date.now();
    bucket.tokens=Math.min(MESSAGE_BURST,bucket.tokens+(at-bucket.at)/1000*MESSAGES_PER_SECOND); bucket.at=at;
    if (bucket.tokens<1) return;
    bucket.tokens-=1;
    let msg: ClientMessage;
    try {
      const parsed: unknown=JSON.parse(String(data));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Message must be an object');
      msg=parsed as ClientMessage;
    } catch { send(ws,{type:'error',text:'Invalid message'}); return; }
    const session=sessions.get(ws);

    if (msg.type==='create' || msg.type==='join') {
      if (outdatedRenderer) {
        send(ws,{type:'error',text:'This tab needs the latest door update. Refresh the page and rejoin so you can see and open doors.'});
        return;
      }
      if (session) { send(ws,{type:'error',text:'Already joined'}); return; }
      const name=sanitizeName(msg.name);
      let roomCode = msg.type==='create' ? code() : (typeof msg.roomCode==='string'?msg.roomCode:'').trim().toUpperCase();
      if(msg.type==='join' && !/^[A-Z0-9]{6}$/.test(roomCode)){send(ws,{type:'error',text:'Invalid room code'});return;}
      if(msg.type==='create') while(rooms.has(roomCode)) roomCode=code();
      let room=rooms.get(roomCode);
      if (msg.type==='join' && !room) { send(ws,{type:'error',text:'Room not found'}); return; }
      if (msg.type==='join' && room && room.players.size>=8) { send(ws,{type:'error',text:'Room is full'}); return; }
      const id=`p-${Math.random().toString(36).slice(2,10)}`;
      if (!room) room=newRoom(roomCode,id);
      const role=room.players.size===0?'entity':'human';
      const spawn=spawnForArrival(room.doors.map,role,room.players.values());
      if (!spawn) { send(ws,{type:'error',text:'No safe spawn available. Try joining again shortly.'}); return; }
      if (msg.type==='create') rooms.set(roomCode,room);
      const player: PlayerState={id,name,role,position:{...spawn.position},rotation:spawn.facing,health:room.settings.humanHealth,alive:true,crouching:false,revealUntil:0,markedUntil:0,stunHits:0,ready:false,lastInputAt:0};
      initFeatures(player, room.mode);
      if (room.phase==='playing' && role==='human' && room.fallen>0) { room.fallen-=1; player.alive=false; player.health=0; player.flashlightOn=false; player.downedAt=Date.now(); player.echo=room.mode==='hunt'; }
      room.players.set(id,player); resetVerticalState(id); sessions.set(ws,{id,ws});
      if (!room.hostId || !room.players.has(room.hostId)) room.hostId=id;
      send(ws,{type:'welcome',id});
      voice.onJoin(id);
      broadcast(room,{type:'event',kind:'joined',text:`${name} slipped in`});
      broadcast(room,{type:'snapshot',snapshot:snapshot(room)});
      return;
    }

    if (!session) { send(ws,{type:'error',text:'Join a room first'}); return; }
    let room: Room|undefined;
    for (const candidate of rooms.values()) if (candidate.players.has(session.id)) { room=candidate; break; }
    if (!room) return;
    const player=room.players.get(session.id)!;
    if (voice.handle(session.id, throughTelevision(room, player, msg) as never)) return;

    if (msg.type==='leave') { ws.close(); return; }
    if (msg.type==='chat') {
      const text=sanitizeChat(msg.text);
      if (text) broadcast(room,{type:'chat',id:player.id,name:player.name,text});
      return;
    }

    if (msg.type==='setLoadout') { handleLoadout(room, player, msg); return; }

    if (session.id===room.hostId) {
      if (msg.type==='setBots' && room.mode==='sandbox' && room.phase==='lobby') {
        setBots(room, msg.count);
        return;
      }
      if (msg.type==='pauseBots' && room.routes && typeof msg.paused==='boolean') {
        room.botsPaused = msg.paused;
        return;
      }
      if (msg.type==='setRole' && (room.phase==='lobby' || room.mode==='sandbox')) {
        const target=room.players.get(msg.targetId);
        if(target && (msg.role==='human' || msg.role==='entity')){
          room.nextEntityId=undefined;
          // Sandbox permits a mid-round handoff. A former Unseen cannot bank progress.
          const previous = entityFor(room);
          const replacement = !target.bot && target.role==='entity' && msg.role==='human' && room.phase==='lobby'
            ? [...room.players.values()].find(p => p.bot && p!==target) : undefined;
          if (replacement) replacement.role='entity';
          target.role=msg.role;
          if (msg.role==='entity') {
            for (const candidate of room.players.values()) if (candidate.id!==target.id && candidate.role==='entity') candidate.role='human';
          } else {
            ensureOneEntity([...room.players.values()]);
          }
          if (previous && previous !== entityFor(room)) {
            previous.disguise = previous.disguiseReadyAt = undefined;
            const { stalk } = extraFor(previous.id);
            stalk.interrupt();
            const status = stalk.status();
            if (status) sendToPlayer(previous.id, status);
          }
          broadcast(room,{type:'event',kind:'role',text:`${target.name} is now ${target.role==='entity'?'the Unseen':'human'}`});
        }
      }
      if (msg.type==='setMode' && room.phase==='lobby' && (msg.mode==='hunt' || msg.mode==='sandbox' || msg.mode==='purge') && msg.mode!==room.mode) {
        if (room.mode==='sandbox' && [...room.players.values()].some(p=>p.bot)) setBots(room,0);
        room.mode=msg.mode; room.nextRoundAt=undefined; room.nextEntityId=undefined;
        if (!room.roundLengthCustom) room.settings.roundLength=msg.mode==='purge' ? PURGE_ROUND_MS : HUNT_ROUND_MS;
        room.wards=makeWards(room.mapId,undefined,room.mode); room.machine=makeMachine(room.mapId);
        for (const p of room.players.values()) initFeatures(p,room.mode);
      }
      if (msg.type==='setMap') {
        if(room.phase==='lobby' && isMapId(msg.mapId)){
          if (!resetRoom(room,msg.mapId)) return;
          broadcast(room,{type:'event',kind:'role',text:`Map changed to ${room.doors.map.name}`});
        }
      }
      if (msg.type==='setSetting') {
        if (msg.key==='roundLength' && typeof msg.value==='number' && Number.isFinite(msg.value)) { room.settings.roundLength=Math.max(60000,Math.min(1800000,msg.value)); room.roundLengthCustom=true; }
        if (msg.key==='humanHealth' && typeof msg.value==='number' && Number.isFinite(msg.value)) room.settings.humanHealth=Math.round(Math.max(25,Math.min(200,msg.value)));
        if (msg.key==='respawn' && typeof msg.value==='boolean') room.settings.respawn=msg.value;
        if (msg.key==='friendlyFire' && typeof msg.value==='boolean') room.settings.friendlyFire=msg.value;
      }
      if (msg.type==='startRound') {
        if (room.players.size===0) return;
        startRound(room);
      }
      if (msg.type==='restartRound') {
        // A host-ended round still gets its reveal reel (endRound sends it), then the room resets.
        if (room.phase==='playing' && room.reel) endRound(room,'The host ended the round','none');
        room.nextRoundAt=undefined;
        if (resetRoom(room)) { room.phase='lobby'; room.roundEndsAt=0; broadcast(room,{type:'event',kind:'roundStart',text:'Room restarted'}); }
      }
    }

    if(room.phase!=='playing') return;
    // Echoes (downed, Hunt without respawn) may only drift and ping.
    if (!player.alive) {
      if (player.echo) handleEcho(room, player, msg);
      return;
    }

    if (msg.type==='door') {
      if (isStaggered(player,at) || !Number.isInteger(msg.index) || !checkCooldown(player.id,'door',300,at)) return;
      const result=room.doors.swing(player,extraFor(player.id).pitch,at,msg.index,room.players.values(),room.props);
      if (result==='slammed') {
        const entity=entityFor(room)!;
        const extra=extraFor(entity.id);
        room.reel?.moment(at,'slam',`${player.name} slammed the door on the Unseen`,player.position,player.id);
        extra.slamUntil=at+950;
        extra.staggerUntil=Math.max(extra.staggerUntil,extra.slamUntil);
        extra.stalk.interrupt();
        entity.stabAt=undefined;
        entity.channel=undefined;
        dropCling(entity,at);
        breakDisguise(entity,at);
        entity.revealUntil=Math.max(entity.revealUntil,at+1500);
        sendToPlayer(player.id,{type:'event',kind:'tool',text:'Door slam · The Unseen is staggered'});
        sendToPlayer(entity.id,{type:'event',kind:'tool',text:'Door slam · Staggered for 1 second'});
      }
      if (result==='blocked') sendToPlayer(player.id,{type:'event',kind:'tool',text:'Doorway blocked',playerId:player.id});
      if (result==='swung' && player.role==='entity') extraFor(player.id).stalk.interrupt();
      return;
    }
    if (msg.type==='disguise') { toggleDisguise(room,player,at); return; }
    if (msg.type==='stalk') { updateStalk(room,player,at,true); return; }
    if (msg.type==='haunt') { haunt(room,player,msg,Date.now()); return; }

    if (msg.type==='input' && player.alive) {
      const now=Date.now();
      let intent=normalizeMovementIntent(msg);
      const extra=extraFor(player.id);
      extra.pitch=clampPitch((msg as { pitch?: unknown }).pitch);
      if (player.role==='human') noteInput(extra.fear,intent.yaw,intent.sprint,now);
      if (player.role==='entity') { moveUnseen(room,player,msg,intent,now); return; }
      // Knocked down: aim only, no movement or jumps.
      if ((player.knockedUntil??0)>now) {
        runCommand(room,player,msg,intent,now,true); player.rotation=intent.yaw; player.crouching=false;
        if (player.role==='human') { extra.focusHeld=intent.focus===true; player.focusing=extra.focusHeld && !!player.flashlightOn && !player.lantern; }
        return;
      }
      intent=allowedIntent(player,intent);
      player.rotation=intent.yaw; player.crouching=intent.crouch;
      if (player.role==='human') { extra.focusHeld=intent.focus===true; player.focusing=extra.focusHeld && !!player.flashlightOn && !player.lantern; }
      const before={x:player.position.x,z:player.position.z};
      runCommand(room,player,msg,intent,now);
      if (horizontalDistance(before,player.position)>0.001) extra.lastMovedAt=now;
      const vertical=getVerticalState(player.id);
      settleOnGround(room.doors.map,player.position,vertical);
      const ground=groundAt(room.doors.map,player.position.x,player.position.z);
      if(player.position.y<=ground+0.001) vertical.grounded=true;
      requestJump(vertical,intent.jump,player.role,player.position.y,ground);
    }

    // A bind still permits reveal. Only the short door stun interrupts every ability.
    if ((msg.type==='ability' || msg.type==='interact') && (extraFor(player.id).slamUntil??0)>at) return;
    if (msg.type==='interact' && isInteractAction(msg.action) && !player.cling) {
      const carrying=player.carrying ? room.props.find(p=>p.id===player.carrying) : undefined;
      const now=Date.now();
      const tryGrab=()=>{
        if (player.lantern) return false;
        const prop=room!.props.find(p=>p.carrierId===undefined && distance(player.position,p.position)<2.1);
        if (prop && !carrying) { room.chase.cancel(prop); thrownGlass.delete(prop); prop.carrierId=player.id; player.carrying=prop.id; prop.velocity={x:0,y:0,z:0}; player.channel=undefined; return true; }
        return false;
      };
      if (msg.action==='grab') tryGrab();
      if (msg.action==='use') {
        if (carrying) releaseCarriedProp(room, player);
        else if (!player.channel && !handleUse(room, player, now) && !tryGrab()) touchReactive(room, player, now);
      }
      if (msg.action==='drop' && carrying) releaseCarriedProp(room, player);
      else if (msg.action==='drop' && player.lantern) dropLantern(room, player, now);
      if (msg.action==='throw' && carrying) {
        // Grab and throw can both arrive before the next carry update.
        placeHeldProp(carrying, player);
        carrying.carrierId=undefined; player.carrying=undefined;
        const force=player.role==='entity'?10:7;
        carrying.velocity=throwVelocity(player.rotation,force);
        if (player.role==='human') room.chase.thrown(carrying,player);
        if (carrying.kind==='bottle') thrownGlass.add(carrying);
        breakDisguise(player,now);
        announceThrow(room, carrying, player);
        broadcast(room,{type:'event',kind:'propMove',text:`${player.name} sent ${carrying.kind} flying`});
      }
    }

    if (msg.type==='ability' && isAbilityName(msg.ability)) {
      const now=Date.now();
      const extra=extraFor(player.id);
      if (msg.ability==='flashlight' && player.role==='human') {
        if(checkCooldown(player.id,'flashlight',250,now) && toggleFlashlight(extra.flashlight)) {
          player.flashlightOn=flashlightEffective(room,player,now);
          broadcast(room,{type:'event',kind:'noise',text:`${player.name} toggled their flashlight`});
        }
      }
      if (msg.ability==='motion' && player.role==='human') {
        if(checkCooldown(player.id,'motion',MOTION_COOLDOWN_MS,now)) {
          const signals: Array<{x:number;z:number}> = [];
          for (const other of room.players.values()) {
            if (other.role==='entity' && other.alive && now-extraFor(other.id).lastMovedAt<=MOTION_RECENT_MS) signals.push(other.position);
          }
          for (const noise of room.noises) if (noise.kind==='decoy' && noise.expiresAt>now) signals.push(noise.position);
          const signal=nearest(player.position,signals,p=>p,MOTION_RANGE);
          if (signal) {
            const bearing=motionBearing(player.position,player.rotation,signal);
            sendToPlayer(player.id,{type:'event',kind:'motion',text:`Motion ${bearing}`,bearing});
          } else sendToPlayer(player.id,{type:'event',kind:'motion',text:'No motion'});
        }
      }
      if (msg.ability==='flare' && player.role==='human' && cooldownReady(player.id,'flare',now)) {
        const charge=consumeFlare(player.flares,room.mode);
        if (!charge.ok) sendToPlayer(player.id,{type:'event',kind:'flare',text:'No flares left'});
        else {
          checkCooldown(player.id,'flare',FLARE_COOLDOWN_MS,now);
          player.flares=charge.flares;
          const entity=entityFor(room);
          if (entity && entity.alive && distance(player.position,entity.position) < FLARE_RANGE) {
            breakDisguise(entity,now);
            entity.markedUntil = now + 5000;
            if (room.mode === 'hunt') entity.stunHits += 1;
            broadcast(room,{type:'event',kind:'flare',text:`${player.name} flared the Unseen`,playerId:player.id});
            if ((entity.unveiledUntil??0)<=now) {
              const veil=extraFor(entity.id).veil;
              if (now>=veil.immuneUntil) extraFor(entity.id).lastHumanBurnAt=now;
              const unveiled=flareVeil(veil,now,packFactor(humanCount(room)));
              entity.veil=veil.veil;
              if (unveiled) unveil(room,entity,now);
            }
          }
        }
      }
      if (player.role==='human') {
        if (msg.ability==='tool') useTool(room,player,now);
        if (msg.ability==='reload' && player.weapon && room.mode==='purge') startReload(player.weapon,now);
        if (msg.ability==='swap' && player.weapon && room.mode==='purge' && checkCooldown(player.id,'swap',250,now)) swapWeapon(player.weapon,now);
      }
      const unveiled=player.role==='entity' && ((player.unveiledUntil??0)>now || isStaggered(player,now));
      if (player.role==='human' && msg.ability==='alarm') placeAlarm(room,player,now);
      if (player.role==='entity') {
        const strike = msg.ability==='attack' || (room.mode==='purge' && (msg.ability==='stab' || msg.ability==='bomb'));
        if (strike || ['disturb','whisper','blackout','decoy','reveal'].includes(msg.ability)) breakDisguise(player,now);
        if (strike && (extra.disguiseBreakUntil ?? 0) > now) return;
      }
      if (player.role==='entity' && room.mode==='purge') usePurgeAbility(room,player,msg.ability,now);
      if (player.role==='entity') {
        if(msg.ability==='attack') slash(room,player,now);
        if(msg.ability==='whisper' && checkCooldown(player.id,'whisper',7000,now)) {
          // A terrified human in reach hears it at their back, and nobody else hears it at all.
          const prey=frightened(room)[0], behind=prey && preyPosition(room,prey.id);
          if (behind) sendToPlayer(prey.id,{type:'phantom',phantom:{kind:'whisper',position:behind}});
          else {
            const angle=player.rotation; const p={x:player.position.x-Math.sin(angle)*8,y:0,z:player.position.z-Math.cos(angle)*8};
            room.noises.push({id:`n-${now}-${++noiseSeq}`,position:p,kind:'whisper',expiresAt:now+4000});
          }
        }
        // Disturb wakes the thing it is looking at. With nothing there it flings the nearest prop.
        if(msg.ability==='disturb' && checkCooldown(player.id,'disturb',6000,now) && !setOff(room,reactiveInSight(reactiveObjects(room.mapId),room.reactive,player),now)) {
          const prop=room.props.filter(p=>p.carrierId===undefined).sort((a,b)=>distance(player.position,a.position)-distance(player.position,b.position))[0];
          if (prop && distance(player.position,prop.position)<12) {
            room.chase.cancel(prop);
            prop.velocity={x:(Math.random()-0.5)*8,y:3,z:(Math.random()-0.5)*8};
            announceThrow(room, prop, player);
            room.noises.push({id:`n-${now}-${++noiseSeq}`,position:prop.position,kind:'disturb',expiresAt:now+3000});
          }
        }
        if(msg.ability==='reveal' && room.mode!=='purge' && checkCooldown(player.id,'reveal',12000,now)) player.revealUntil=now+2200;
        if(msg.ability==='blackout' && !unveiled && checkCooldown(player.id,'blackout',BLACKOUT_COOLDOWN_MS,now)) {
          const position={x:player.position.x,y:0,z:player.position.z};
          const dark={id:`b-${now}-${++noiseSeq}`,position,radius:BLACKOUT_RADIUS,until:now+BLACKOUT_MS};
          room.blackouts.push(dark); powerCut(room.reactive,reactiveObjects(room.mapId),dark,now);
          // Lanterns caught in the blackout as it falls are dropped.
          for (const human of room.players.values()) if (human.lantern && horizontalDistance(human.position,position)<=BLACKOUT_RADIUS) dropLantern(room,human,now);
          for (const human of room.players.values()) if (human.role==='human') human.flashlightOn=flashlightEffective(room,human,now);
          broadcast(room,{type:'event',kind:'blackout',text:'The lights die nearby',position});
        }
        if(msg.ability==='decoy' && !unveiled && checkCooldown(player.id,'decoy',DECOY_COOLDOWN_MS,now)) {
          const position=decoyPosition(room.doors.map,player.position,player.rotation);
          room.noises.push({id:`n-${now}-${++noiseSeq}`,position,kind:'decoy',expiresAt:now+DECOY_MS});
          // Footsteps that end at a front door ring the bell.
          setOff(room,reactiveBeside(reactiveObjects(room.mapId),'doorbell',position,DOORBELL_RANGE),now);
        }
      }
    }

    if (msg.type==='fire') handleFire(room,player,msg,Date.now());
  };

  ws.on('close', () => {
    const session=sessions.get(ws);
    if (!session) return;
    sessions.delete(ws);
    for (const room of rooms.values()) {
      const departing=room.players.get(session.id);
      if (departing) {
        if (room.phase==='playing' && departing.role==='human' && !departing.alive && (room.mode==='purge' || (room.mode==='hunt' && !room.settings.respawn))) room.fallen+=1;
        releaseCarriedProp(room, departing);
        dropLantern(room, departing, Date.now());
        const observer = entityFor(room);
        if (observer?.disguise?.sourceId === departing.id) breakDisguise(observer,Date.now());
        forgetPlayer(room, departing);
        voice.onLeave(session.id);
        // Revives aimed at the departing player end; their own channel leaves with them.
        for (const other of room.players.values()) if (other.channel?.targetId===session.id) other.channel=undefined;
        if (room.hostId===session.id) {
          room.botsPaused = undefined;
          room.hostId = [...room.players.values()].find(p => !p.bot)?.id ?? '';
          if (!room.hostId) for (const bot of room.players.values()) forgetPlayer(room, bot);
        }
        broadcast(room,{type:'event',kind:'left',text:`${departing.name} is gone`});
        if(room.players.size===0){rooms.delete(room.code);continue;}
        ensureOneEntity([...room.players.values()]);
        if(room.phase==='playing' && (room.mode==='hunt' || room.mode==='purge') && departing.role==='entity') endRound(room,'The Unseen left');
        else if(room.phase==='playing' && (room.mode==='purge' || (room.mode==='hunt' && !room.settings.respawn)) && humanCount(room)===0) endRound(room,'Every human left');
      }
    }
  });
});

const HOST=String(process.env.HOST||'0.0.0.0').trim()||'0.0.0.0';
httpServer.listen(PORT, HOST, () => {
  const address = httpServer.address();
  const port = address && typeof address !== 'string' ? address.port : PORT;
  console.log(`Listening on http://${HOST}:${port}`);
});
let lastPropStepAt = 0;
/** A prop flying at least this fast (m/s) sets off or breaks what it runs into. */
const REACTIVE_HIT_SPEED = 2.5;
setInterval(() => {
  const now=Date.now();
  const propDt = clampPhysicsDt(lastPropStepAt, now);
  lastPropStepAt = now;
  const featureDt = clampPhysicsDt(lastFeatureStepAt, now);
  lastFeatureStepAt = now;
  for (const room of rooms.values()) {
    const map = room.doors.map;
    for (const prop of room.props) {
      const carrier = prop.carrierId && room.players.get(prop.carrierId);
      if (carrier) {
        placeHeldProp(prop, carrier);
        continue;
      }
      prop.carrierId = undefined;
      const velocity = { ...prop.velocity };
      const met = stepFreeProp(prop, map, propDt);
      const speed = Math.hypot(velocity.x, velocity.z);
      if (met && room.phase === 'playing' && speed > REACTIVE_HIT_SPEED) {
        // A blocked prop stays where it was a step ago, short of what it hit: look on along its flight.
        const ahead = 0.6 / speed, p = prop.position;
        strikeReactives(room, p, { x: p.x + velocity.x * ahead, y: p.y, z: p.z + velocity.z * ahead }, 0.5, now);
      }
      if (met && room.phase==='playing') {
        const thrower=room.chase.impact(prop,velocity,now);
        if (thrower && !omenActive(room.omens,'hush',now))
          sendToPlayer(thrower,{type:'event',kind:'tool',text:'Fake footsteps started'});
      }
      if (met && thrownGlass.delete(prop)) shatterProp(room, prop, velocity, now);
    }
    returnGlass(room, now);
    room.noises=room.noises.filter(n=>n.expiresAt>now);
    if (room.phase==='playing') room.chase.tick(map,room.noises,now,omenActive(room.omens,'hush',now));
    if (room.phase === 'playing' && room.routes) updatePractice(room, now);
    if (room.phase === 'playing') updateFeatures(room, now, featureDt);
    if (room.phase === 'playing') updateWave3(room, now);
    if (room.phase === 'playing' && room.mode === 'purge') updatePurge(room, now, propDt);
    if (room.phase === 'playing') {
      updateStalk(room, entityFor(room), now);
      updateFear(room, now, featureDt);
    }
    if (room.phase === 'lobby' && room.nextRoundAt && now >= room.nextRoundAt) { if (room.players.size > 1) startRound(room); else room.nextRoundAt = undefined; }
    if(room.phase==='playing' && room.mode!=='sandbox' && room.roundEndsAt>0 && now>=room.roundEndsAt) {
      const end=roundEnding(room.mode,'clock',room.wards.filter(w=>w.lit).length);
      endRound(room,end.text,end.winner);
    }
    if (room.phase === 'playing') updateRecovery(room, now);
    for(const player of room.players.values()) if(player.markedUntil<now) player.markedUntil=0;
    voice.tick(room, now);
    sendRoomSnapshot(room);
  }
},50);

let lastPhysicsStepAt=0;
setInterval(() => {
  const now=Date.now();
  const physicsDt=clampPhysicsDt(lastPhysicsStepAt,now);
  lastPhysicsStepAt=now;
  for (const room of rooms.values()) {
    for(const player of room.players.values()){
      const vertical=getVerticalState(player.id);
      if (player.role==='entity' && player.alive) {
        // A client that has gone quiet still falls and lands (and nobody hangs in the air by pulling the plug).
        const extra=extraFor(player.id);
        if (player.motion && (player.motion.air || player.cling) && now-player.lastInputAt>400)
          moveUnseen(room,player,{dt:50},{forward:0,strafe:0,sprint:false,crouch:true,jump:false,yaw:player.rotation},now,extra.pitch);
        continue;
      }
      if(player.alive){
        const stepped=stepVertical(vertical,player.position.y,physicsDt,groundAt(room.doors.map,player.position.x,player.position.z));
        player.position.y=stepped.y;
      }
    }
  }
},50);

const verticalStates = new Map<string, VerticalState>();

function getVerticalState(id: string): VerticalState {
  let state=verticalStates.get(id);
  if(!state){state={velocityY:0,grounded:true,jumpHeld:false,lastStepAt:0};verticalStates.set(id,state);}
  return state;
}

function resetVerticalState(id: string): void {
  verticalStates.set(id,{velocityY:0,grounded:true,jumpHeld:false,lastStepAt:0});
}
