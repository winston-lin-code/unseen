import express from 'express';
import { createVoiceRelay } from './voice.js';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { WebSocketServer, WebSocket } from 'ws';
import type { RawData, WebSocket as WsType } from 'ws';
import type { BlackoutState, ChannelState, ClientMessage, DroppedLanternState, MachineState, PlayerState, PropState, RoomSnapshot, NoiseState, Mode, RoomPhase, RoundWinner, ServerMessage, Vec3, WardState } from '../shared/protocol.js';
import {
  BATTERY_LANTERN_BONUS_MS, CAMERA_MARK_MS, CAMERA_RECHARGE_MS, CAMERA_VEIL_BURN, CLING_COOLDOWN_MS, CLING_HEIGHT, CLING_MAX_MS,
  CLING_VEIL_REGEN_MULT, DEFAULT_TOOL, FEED_HEAL_FRACTION, FEED_MS, GUNFIRE_REVEAL_MS, MEDKIT_HEAL, MEDKIT_REACH,
  OMEN_DURATION_MS, POUNCE_COOLDOWN_MS, POUNCE_DAMAGE, POUNCE_HIT_RADIUS, POUNCE_KNOCKDOWN_MS, POUNCE_SPEED,
  purgeEntityHealth, PURGE_ROUND_MS, TOOL_CHARGES, TOOL_COOLDOWN_MS, WEAPONS,
  type PhotoEvent, type ToolKind,
} from '../shared/wave3.js';
import {
  CROUCH_EYE_HEIGHT, EYE_HEIGHT, FEED_RANGE, HISTORY_MS, PositionHistory, ReelRecorder, cameraCatches, clampPitch, clampRewind,
  createWeaponState, finishReload, firstTouched, hashSeed, isWeaponKind, mulberry32, omenActive, omenText, parseLoadout,
  clingFace, damageAt, pelletDirections, pounceEnd, scanBand, sightClear, startOmenSchedule, startReload, stepOmens, swapWeapon, tracePellet, tryFire,
  type OmenSchedule, type ShotTarget,
} from '../shared/wave3Rules.js';
import { calculateMovementDelta, ensureOneEntity, getRespawnCandidates, nextHost, normalizeMovementIntent, sanitizeChat, sanitizeName } from '../shared/gameRules.js';
import {
  ATTACK_COOLDOWN_MS, ATTACK_RANGE, BLACKOUT_COOLDOWN_MS, BLACKOUT_MS, BLACKOUT_RADIUS, CHANNEL_MOVE_LIMIT,
  BIND_CANCEL_RANGE, BIND_CHANNEL_MS, BIND_IMMUNITY_MS, BIND_PUSHBACK, BIND_RANGE, BIND_STAGGER_MS, BINDING_HOUR_VEIL_CAP,
  ECHO_SPEED, FOCUS_HALF_ANGLE, FOCUS_RANGE, PING_COOLDOWN_MS, PING_RANGE, SNUFF_RANGE,
  UNVEIL_MS, VEIL_AFTER_UNVEIL, WARD_REGION_RADIUS,
  flareVeil, initialLitWardIds, lightRegionAt, nearBurningWard, roundedPosition, stepVeil, timerWinner, updateObjectives,
  veilBurnRate, veilRegenRate, walkableAlong, type ObjectiveState, type VeilState,
  DECOY_COOLDOWN_MS, DECOY_MS, EXPOSE_MS, FLARE_COOLDOWN_MS, FLARE_RANGE, HUNGER_BURST_MS, HUNGER_RANGE, MAX_FLARES,
  MOTION_COOLDOWN_MS, MOTION_RANGE, MOTION_RECENT_MS, REVIVE_CHANNEL_MS, REVIVE_HEALTH_FRACTION, REVIVE_RANGE,
  WARD_RANGE, LANTERN_BURN_RANGE, LANTERN_GUTTER_MS, LANTERN_PICKUP_RANGE, LANTERN_SPEED,
  flameCooldownMs, kindleChannel, packFactor, pickHumanUse, snuffChannelMs,
  ambushReady, attackDamage, consumeAmbush, consumeFlare, containmentScore, decoyPosition, entitySpeedMultiplier,
  FLASHLIGHT_RANGE, horizontalDistance, inFlashlightCone, inMachineLight, stepMachine,
  MACHINE_BURN_PER_SECOND, MACHINE_RANGE, MACHINE_RUN_MS, MACHINE_START_MS, MACHINE_WRECKED_MS, MACHINE_WRECK_MS, insideBlackout, isAbilityName, isInteractAction, motionBearing,
  nearest, stepFlashlight, stepHunger, toggleFlashlight, updateAmbush,
  type AmbushState, type FlashlightState,
} from '../shared/features.js';
import {
  ALONE_RANGE, FEAR_SEND_MS, FEAR_SHAKEN, FEAR_TERRIFIED, PREY_RANGE, createFear, noteInput, noteShock, noteVoice, phantomDue, stepFear,
  type FearState, type PhantomEvent, type PhantomKind,
} from '../shared/fear.js';
import { DEFAULT_MAP_ID, getMap, isMapId } from '../shared/maps/registry.js';
import { SNAPSHOT_COMPRESSION_PARAM } from '../shared/protocol.js';
import { propLayout } from '../shared/maps/props.js';
import { canStandAt, groundAt, planRoundSpawns, spawnForArrival } from '../shared/maps/mapRules.js';
import type { MapId } from '../shared/protocol.js';
import { clampPhysicsDt, requestJump, stepVertical, stepFreeProp, throwVelocity, carriedPropOffset, type VerticalState } from '../shared/physics.js';

interface ClientSession { id: string; ws: WsType }
interface Room {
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
  fear: FearState;
  /** Last fear message sent to this player (resent only when it changes). */
  fearSent: string;
}
const extras = new Map<string, PlayerExtra>();
function freshExtra(): PlayerExtra {
  return { flashlight: { wanted: true, battery: 1 }, ambush: { windowUntil: 0 }, burstUntil: 0, lastMovedAt: 0, focusHeld: false, veil: { veil: 1, lastBurnAt: 0, immuneUntil: 0 }, lastHumanBurnAt: 0, staggerUntil: 0,
    pitch: 0, lastShotAt: 0, cameraRechargeAt: 0, lanternBonus: false, out: false, fear: createFear(), fearSent: '' };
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
  player.pounce = undefined;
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
    // The relay only pushes noises for a validated Mimic: a reel highlight.
    room.reel?.moment(Date.now(), 'mimic', 'The Unseen spoke in a stolen voice', noise.position, entityFor(room)?.id);
  },
});
const SANDBOX_RECOVERY_MS = 1500;
const recoveryAt = new WeakMap<PlayerState, number>();

app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));
if (existsSync('dist')) {
  app.use(express.static('dist'));
  app.use((_req, res) => res.sendFile(`${process.cwd()}/dist/index.html`));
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
function newRoom(code: string, hostId: string): Room {
  return { code, hostId, mode:'hunt', mapId:DEFAULT_MAP_ID, phase:'lobby', roundEndsAt:0, players:new Map(), props:makeProps(), brokenGlass:[], noises:[], settings:{roundLength:HUNT_ROUND_MS,humanHealth:100,respawn:false,friendlyFire:false}, wards:makeWards('research-facility'), blackouts:[], lanterns:[], objective:{bindingHour:false}, roundStartedAt:0,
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

const round2 = (key: string, value: unknown) => typeof value === 'number' && !Number.isInteger(value) ? Math.round(value * 100) / 100 : value;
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

function snapshot(room: Room): RoomSnapshot {
  return { roomCode:room.code, mode:room.mode, mapId:room.mapId, phase:room.phase, hostId:room.hostId, roundEndsAt:room.roundEndsAt, serverTime:Date.now(), players:[...room.players.values()].map(p=>({...p,cooldowns:cooldownsFor(p.id)})), props:room.props, noises:room.noises, settings:room.settings,
    wards:room.wards, machine:room.machine, blackouts:room.blackouts, containment:containmentScore(room.wards), containmentGoal:room.wards.length,
    bindingHour:room.objective.bindingHour, longDarkEndsAt:room.objective.longDarkEndsAt, lanterns:room.lanterns,
    omen:room.phase==='playing' ? room.omens?.current : undefined, nextOmenAt:room.phase==='playing' ? room.omens?.nextAt : undefined, ...voice.snapshotFields(room) };
}

function clampPlayer(room: Room, player: PlayerState, dx: number, dz: number) {
  const map=getMap(room.mapId);
  const nx = Math.max(map.bounds.minX+0.38, Math.min(map.bounds.maxX-0.38, player.position.x + dx));
  const nz = Math.max(map.bounds.minZ+0.38, Math.min(map.bounds.maxZ-0.38, player.position.z + dz));
  if (canStandAt(map,nx, player.position.z, player.position.y)) player.position.x = nx;
  if (canStandAt(map,player.position.x, nz, player.position.y)) player.position.z = nz;
  // Feet never sink into a stair between physics ticks.
  player.position.y = Math.max(player.position.y, groundAt(map,player.position.x,player.position.z));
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
  room.mapId = mapId;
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

function placeHeldProp(prop: PropState, carrier: PlayerState) {
  const offset = carriedPropOffset(carrier.rotation);
  prop.position = { x: carrier.position.x + offset.x, y: carrier.position.y + 1.1, z: carrier.position.z + offset.z };
}

function releaseCarriedProp(room: Room, player: PlayerState) {
  const prop=player.carrying ? room.props.find(candidate=>candidate.id===player.carrying) : undefined;
  if(prop){
    prop.carrierId=undefined;
    prop.position={...prop.position,y:groundAt(getMap(room.mapId),prop.position.x,prop.position.z)};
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

const COOLDOWN_ABILITIES = ['attack','whisper','disturb','reveal','flare','flashlight','motion','blackout','decoy','ping','cling','pounce','tool'] as const;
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
    if (player.cling || player.pounce) { player.cling=undefined; player.pounce=undefined; const v=getVerticalState(player.id); v.velocityY=0; v.grounded=false; }
    player.knockedUntil=undefined;
  }
  room.lanterns=[];
  room.blackouts=[];
  room.omens=undefined;
  const rattled=[...room.players.values()].filter(p=>p.role==='human').map(p=>({id:p.id,name:p.name,peak:Math.round(extraFor(p.id).fear.peak*100)/100}))
    .sort((a,b)=>b.peak-a.peak)[0];
  broadcast(room,{type:'event',kind:'roundEnd',text,winner,...(room.mode!=='sandbox' && rattled && rattled.peak>=FEAR_TERRIFIED ? {rattled} : {})});
  const recorder=room.reel; room.reel=undefined;
  if (recorder) {
    recorder.sample(now,reelSubjects(room),true);
    broadcast(room,{type:'reel',reel:recorder.finish(now,winner)});
  }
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
  if (result.winner==='entity') endRound(room,'The Long Dark swallowed the humans','entity');
}

function isStaggered(player: PlayerState, now: number) {
  return player.role==='entity' && now < extraFor(player.id).staggerUntil;
}

function flashlightEffective(room: Room, player: PlayerState, now: number): boolean {
  const light=extraFor(player.id).flashlight;
  return player.role==='human' && player.alive && light.wanted && light.battery>0 && !insideBlackout(player.position,room.blackouts,now);
}

function beginChannel(player: PlayerState, kind: ChannelState['kind'], targetId: string, now: number, ms: number) {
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
  room.lanterns.push({id:`l-${now}-${++lanternSeq}`,position:{x:player.position.x,y:groundAt(getMap(room.mapId),player.position.x,player.position.z),z:player.position.z},gutterAt:now+LANTERN_GUTTER_MS+bonus});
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
  const atMachine=!!machine && horizontalDistance(player.position,getMap(room.mapId).machine!.position)<=MACHINE_RANGE;
  if (player.role==='entity') {
    if ((player.unveiledUntil??0)>now || isStaggered(player,now) || player.cling || player.pounce) return false;
    if (room.mode==='purge') {
      const prey=nearest(player.position,[...room.players.values()].filter(p=>revivable(room,p)),p=>p.position,FEED_RANGE);
      if (prey) { beginChannel(player,'feed',prey.id,now,FEED_MS); return true; }
    }
    const dropped=nearest(player.position,room.lanterns,l=>l.position,LANTERN_PICKUP_RANGE);
    if (dropped) {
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

/** Downed human that teammates can revive: Hunt Echoes (no respawn) and downed Purge soldiers not yet fed on. */
function revivable(room: Room, p: PlayerState): boolean {
  if (p.role!=='human' || p.alive || extraFor(p.id).out) return false;
  return room.mode==='purge' || (room.mode==='hunt' && !room.settings.respawn);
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
    && !player.cling && !player.pounce && horizontalDistance(start,player.position)<=CHANNEL_MOVE_LIMIT;
  if (channel.kind==='feed') {
    const prey=room.players.get(channel.targetId);
    return player.role==='entity' && !!prey && revivable(room,prey) && room.mode==='purge' && !player.cling && !player.pounce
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
  if (winning) { endRound(room,'The humans bound the Unseen in the Binding Hour','humans'); return; }
  const extra=extraFor(entity.id); const state=extra.veil;
  state.veil=1; state.immuneUntil=now+BIND_IMMUNITY_MS; state.lastBurnAt=now;
  extra.staggerUntil=now+BIND_STAGGER_MS;
  dropCling(entity,now);
  entity.veil=room.objective.bindingHour ? BINDING_HOUR_VEIL_CAP : 1; entity.unveiledUntil=0; entity.channel=undefined;
  const pushed=walkableAlong(getMap(room.mapId),entity.position,{x:entity.position.x-binder.position.x,z:entity.position.z-binder.position.z},BIND_PUSHBACK);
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
  const map=getMap(room.mapId);
  const players=[...room.players.values()];
  const humans=players.filter(p=>p.role==='human');
  const flicker=omenActive(room.omens,'flicker',now);
  if (room.machine) room.machine=stepMachine(room.machine,now);
  const machineLit=(p: PlayerState)=>inMachineLight(map,room.machine,p.position,room.blackouts,now);
  for (const human of humans) {
    const extra=extraFor(human.id);
    const focusing=extra.focusHeld && !!human.flashlightOn && !human.lantern;
    const before=extra.flashlight.battery;
    human.flashlightOn=stepFlashlight(extra.flashlight,dt,insideBlackout(human.position,room.blackouts,now),human.alive,focusing,machineLit(human) ? 'lit' : lightRegionAt(human.position,room.wards));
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
  extraFor(prey.id).out=true;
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
    endRound(room, room.mode === 'purge' ? 'The Unseen took every soldier' : 'The Unseen caught every human', 'entity');
    return;
  }
  for (const player of getRespawnCandidates(participants, canRespawn)) {
    if (sandbox && now < (recoveryAt.get(player) ?? 0)) continue;
    // Account for earlier arrivals in this tick. Never force a blocked start.
    const spawn = spawnForArrival(getMap(room.mapId), player.role, room.players.values());
    if (!spawn) continue;
    player.position = { ...spawn.position };
    player.rotation = spawn.facing;
    player.health = room.settings.humanHealth;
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
    const intent=normalizeMovementIntent(msg);
    const movement=calculateMovementDelta({...intent,crouch:false},'human',player.lastInputAt,now);
    player.lastInputAt=now;
    player.rotation=intent.yaw; player.crouching=false;
    clampPlayer(room,player,movement.dx*ECHO_SPEED,movement.dz*ECHO_SPEED);
    player.position.y=groundAt(getMap(room.mapId),player.position.x,player.position.z);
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
  return walkableAlong(getMap(room.mapId),target.position,yawAhead(target.rotation+Math.PI),2.5);
}

/** A trick for one player's senses, placed where it could really have happened. */
function makePhantom(room: Room, victim: PlayerState): PhantomEvent | undefined {
  const map=getMap(room.mapId);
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

/** Damage a living human; at 0 they go down (Echo in Hunt, revivable soldier in Purge). Returns true if downed. */
/** Tells the room either way, so everyone near hears and sees it land. */
function damageHuman(room: Room, target: PlayerState, damage: number, now: number, by: PlayerState, text=''): boolean {
  target.health=Math.max(0,target.health-damage);
  target.channel=undefined;
  noteShock(extraFor(target.id).fear,0.7);
  dropLantern(room,target,now);
  if (target.health>0) { broadcast(room,{type:'event',kind:'hit',text,playerId:target.id,by:by.id,damage}); return false; }
  target.alive=false;
  target.downedAt=now;
  for (const other of room.players.values()) if (other.role==='human' && other.alive) noteShock(extraFor(other.id).fear,0.35);
  target.echo=room.mode==='hunt' && !room.settings.respawn;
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

function dropCling(player: PlayerState, now: number) {
  if (!player.cling) return;
  player.cling=undefined;
  cooldowns.set(`${player.id}:cling`,now+CLING_COOLDOWN_MS);
  const vertical=getVerticalState(player.id);
  vertical.velocityY=0; vertical.grounded=false;
}

function toggleCling(room: Room, entity: PlayerState, now: number) {
  if (entity.cling) {
    dropCling(entity,now);
    sendToPlayer(entity.id,{type:'event',kind:'cling',text:'You let go of the wall',playerId:entity.id,position:{...entity.position}});
    return;
  }
  if ((entity.unveiledUntil??0)>now || isStaggered(entity,now) || entity.channel || entity.carrying) return;
  if (!cooldownReady(entity.id,'cling',now)) return;
  const face=clingFace(getMap(room.mapId),entity.position.x,entity.position.z);
  if (!face) { sendToPlayer(entity.id,{type:'event',kind:'cling',text:'No wall close enough to cling to',playerId:entity.id}); return; }
  entity.cling={normal:face.normal,since:now,until:now+CLING_MAX_MS};
  entity.position.y=groundAt(getMap(room.mapId),entity.position.x,entity.position.z)+CLING_HEIGHT;
  entity.crouching=false;
  const vertical=getVerticalState(entity.id); vertical.velocityY=0; vertical.grounded=false;
  // Private: humans only learn what the snapshot already shows.
  sendToPlayer(entity.id,{type:'event',kind:'cling',text:'You cling to the wall. Click to pounce',playerId:entity.id,position:{...entity.position}});
}

function startPounce(room: Room, entity: PlayerState, now: number) {
  if (!entity.cling || !checkCooldown(entity.id,'pounce',POUNCE_COOLDOWN_MS,now)) return;
  const from={...entity.position};
  const end=pounceEnd(getMap(room.mapId),from,entity.rotation);
  const length=horizontalDistance(from,end);
  dropCling(entity,now);
  entity.pounce={from,to:{x:end.x,y:groundAt(getMap(room.mapId),end.x,end.z),z:end.z},startedAt:now,endsAt:now+Math.max(50,Math.round(length/POUNCE_SPEED*1000))};
  sendToPlayer(entity.id,{type:'event',kind:'pounce',text:'You pounce',playerId:entity.id,position:from});
}

function endPounce(entity: PlayerState) {
  entity.pounce=undefined;
  const vertical=getVerticalState(entity.id); vertical.velocityY=0; vertical.grounded=false;
}

/** Server-simulated leap: move along the path, hit the first living human it sweeps through. */
function stepPounce(room: Room, entity: PlayerState, now: number) {
  const pounce=entity.pounce!;
  const span=pounce.endsAt-pounce.startedAt;
  const k=span>0 ? Math.min(1,Math.max(0,(now-pounce.startedAt)/span)) : 1;
  const prev={x:entity.position.x,z:entity.position.z};
  const next={x:pounce.from.x+(pounce.to.x-pounce.from.x)*k,z:pounce.from.z+(pounce.to.z-pounce.from.z)*k};
  entity.position={x:next.x,y:pounce.from.y+(pounce.to.y-pounce.from.y)*k,z:next.z};
  const victims=[...room.players.values()].filter(p=>p.role==='human' && p.alive);
  const victim=firstTouched(prev,next,victims,p=>p.position,POUNCE_HIT_RADIUS);
  if (victim) {
    endPounce(entity);
    const text=`The Unseen pounced on ${victim.name}`;
    broadcast(room,{type:'event',kind:'pounce',text,playerId:entity.id,targetId:victim.id,position:{...victim.position}});
    room.reel?.moment(now,'pounce',text,victim.position,victim.id);
    if (!damageHuman(room,victim,POUNCE_DAMAGE,now,entity)) { victim.knockedUntil=now+POUNCE_KNOCKDOWN_MS; victim.crouching=false; }
    return;
  }
  if (k>=1) endPounce(entity);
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
  const caught=!!entity && entity.alive && cameraCatches(getMap(room.mapId),eye,player.rotation,extra.pitch,entity.position,undefined,undefined,entity.crouching);
  const photo: PhotoEvent={id:`ph-${now}-${++photoSeq}`,byId:player.id,position:eye,yaw:player.rotation,pitch:extra.pitch,caught,at:now,
    ...(caught && entity ? {entityPosition:{...entity.position}} : {})};
  if (caught && entity) {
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
  const map=getMap(room.mapId);
  const to: Vec3[]=[];
  let entityDamage=0;
  const friendly=new Map<string,number>();
  for (const dir of pelletDirections(msg.yaw,pitch,spec,rng)) {
    const result=tracePellet(map,origin,dir,spec.range,targets);
    to.push({x:Math.round(result.point.x*100)/100,y:Math.round(result.point.y*100)/100,z:Math.round(result.point.z*100)/100});
    if (!result.targetId) continue;
    const dealt=damageAt(spec,result.distance);
    if (result.targetId===entity?.id) entityDamage+=dealt;
    else friendly.set(result.targetId,(friendly.get(result.targetId)??0)+dealt);
  }
  entityDamage=Math.round(entityDamage);
  for (const [id,d] of friendly) friendly.set(id,Math.round(d));
  broadcast(room,{type:'event',kind:'shot',text:'',playerId:shooter.id,shot:{by:shooter.id,from:origin,to,hit:entityDamage>0,...(entityDamage>0?{damage:entityDamage}:{})}});
  // One gunfire noise per shooter, refreshed rather than stacked (snapshot size).
  const existing=room.noises.find(n=>n.kind==='gunfire' && n.sourceId===shooter.id);
  if (existing) { existing.position={x:shooter.position.x,y:0,z:shooter.position.z}; existing.expiresAt=now+GUNFIRE_REVEAL_MS; }
  else room.noises.push({id:`n-${now}-${++noiseSeq}`,position:{x:shooter.position.x,y:0,z:shooter.position.z},kind:'gunfire',expiresAt:now+GUNFIRE_REVEAL_MS,sourceId:shooter.id});
  shooter.markedUntil=Math.max(shooter.markedUntil,now+GUNFIRE_REVEAL_MS);
  for (const [id,damage] of friendly) { const mate=room.players.get(id); if (mate?.alive) damageHuman(room,mate,damage,now,shooter,`${mate.name} was hit by ${shooter.name}`); }
  if (entity && entityDamage>0 && entity.alive) {
    entity.health=Math.max(0,entity.health-entityDamage);
    if (entity.health<=0) {
      entity.alive=false; entity.channel=undefined; entity.cling=undefined; entity.pounce=undefined;
      const text=`${shooter.name} killed the Unseen`;
      broadcast(room,{type:'event',kind:'killed',text,playerId:shooter.id,targetId:entity.id,position:{...entity.position}});
      room.reel?.moment(now,'kill',text,entity.position,shooter.id);
      endRound(room,'The soldiers purged the Unseen','humans');
    }
  }
}

/** Per-tick wave-3 rules for a playing room. */
function updateWave3(room: Room, now: number) {
  const players=[...room.players.values()];
  for (const p of players) {
    if (p.cling && (now>=p.cling.until || !p.alive)) {
      dropCling(p,now);
      sendToPlayer(p.id,{type:'event',kind:'cling',text:'Your grip gives out',playerId:p.id,position:{...p.position}});
    }
    if (p.cling) p.position.y=CLING_HEIGHT;
    if (p.pounce) { if (p.alive) stepPounce(room,p,now); else endPounce(p); }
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
  if (new URL(req.url ?? '/', 'http://local').searchParams.get(SNAPSHOT_COMPRESSION_PARAM) === '1') compressedSockets.add(ws);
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
      const spawn=spawnForArrival(getMap(room.mapId),role,room.players.values());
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
    if (voice.handle(session.id, msg as never)) return;

    if (msg.type==='leave') { ws.close(); return; }
    if (msg.type==='chat') {
      const text=sanitizeChat(msg.text);
      if (text) broadcast(room,{type:'chat',id:player.id,name:player.name,text});
      return;
    }

    if (msg.type==='setLoadout') { handleLoadout(room, player, msg); return; }

    if (session.id===room.hostId) {
      if (msg.type==='setRole' && (room.phase==='lobby' || room.mode==='sandbox')) {
        const target=room.players.get(msg.targetId);
        if(target && (msg.role==='human' || msg.role==='entity')){
          target.role=msg.role;
          if (msg.role==='entity') {
            for (const candidate of room.players.values()) if (candidate.id!==target.id && candidate.role==='entity') candidate.role='human';
          } else {
            ensureOneEntity([...room.players.values()]);
          }
          broadcast(room,{type:'event',kind:'role',text:`${target.name} is now ${target.role==='entity'?'the Unseen':'human'}`});
        }
      }
      if (msg.type==='setMode' && room.phase==='lobby' && (msg.mode==='hunt' || msg.mode==='sandbox' || msg.mode==='purge') && msg.mode!==room.mode) {
        room.mode=msg.mode;
        if (!room.roundLengthCustom) room.settings.roundLength=msg.mode==='purge' ? PURGE_ROUND_MS : HUNT_ROUND_MS;
        room.wards=makeWards(room.mapId,undefined,room.mode); room.machine=makeMachine(room.mapId);
        for (const p of room.players.values()) initFeatures(p,room.mode);
      }
      if (msg.type==='setMap') {
        if(room.phase==='lobby' && isMapId(msg.mapId)){
          if (!resetRoom(room,msg.mapId)) return;
          broadcast(room,{type:'event',kind:'role',text:`Map changed to ${getMap(room.mapId).name}`});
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
        ensureOneEntity([...room.players.values()]);
        if (!resetRoom(room)) return;
        const startedAt=Date.now();
        room.phase='playing'; room.roundStartedAt=startedAt; room.roundEndsAt=room.mode==='sandbox'?0:startedAt+room.settings.roundLength;
        if (room.mode!=='sandbox') { room.omens=startOmenSchedule(startedAt); room.reel=new ReelRecorder(room.mapId,startedAt); room.reel.sample(startedAt,reelSubjects(room),true); }
        broadcast(room,{type:'event',kind:'roundStart',text:room.mode==='hunt'?'The Hunt begins.':room.mode==='purge'?'The Purge begins. Hunt the Unseen down.':'Sandbox is open.'});
      }
      if (msg.type==='restartRound') {
        // A host-ended round still gets its reveal reel (endRound sends it), then the room resets.
        if (room.phase==='playing' && room.reel) endRound(room,'The host ended the round','none');
        if (resetRoom(room)) { room.phase='lobby'; room.roundEndsAt=0; broadcast(room,{type:'event',kind:'roundStart',text:'Room restarted'}); }
      }
    }

    if(room.phase!=='playing') return;
    // Echoes (downed, Hunt without respawn) may only drift and ping.
    if (!player.alive) {
      if (player.echo) handleEcho(room, player, msg);
      return;
    }

    if (msg.type==='input' && player.alive) {
      const now=Date.now();
      const intent=normalizeMovementIntent(msg);
      const extra=extraFor(player.id);
      extra.pitch=clampPitch((msg as { pitch?: unknown }).pitch);
      if (player.role==='human') noteInput(extra.fear,intent.yaw,intent.sprint,now);
      // Clinging, mid-pounce or knocked down: aim only, no movement or jumps.
      if (player.cling || player.pounce || (player.knockedUntil??0)>now) {
        player.lastInputAt=now; player.rotation=intent.yaw; player.crouching=false;
        if (player.role==='human') { extra.focusHeld=intent.focus===true; player.focusing=extra.focusHeld && !!player.flashlightOn && !player.lantern; }
        return;
      }
      if (player.lantern) intent.sprint=false;
      const movement=calculateMovementDelta(intent,player.role,player.lastInputAt,now);
      const speed=player.role!=='entity' ? (player.lantern ? LANTERN_SPEED : 1) : isStaggered(player,now) ? 0
        : entitySpeedMultiplier(now,player.exposedUntil??0,extra.burstUntil,player.unveiledUntil??0);
      player.lastInputAt=now;
      player.rotation=intent.yaw; player.crouching=intent.crouch;
      if (player.role==='human') { extra.focusHeld=intent.focus===true; player.focusing=extra.focusHeld && !!player.flashlightOn && !player.lantern; }
      const before={x:player.position.x,z:player.position.z};
      clampPlayer(room,player,movement.dx*speed,movement.dz*speed);
      if (horizontalDistance(before,player.position)>0.001) extra.lastMovedAt=now;
      if (player.role==='entity') updateAmbush(extra.ambush,intent.crouch,Math.hypot(intent.forward,intent.strafe)>0.1 || intent.jump,now);
      const vertical=getVerticalState(player.id);
      const ground=groundAt(getMap(room.mapId),player.position.x,player.position.z);
      if(player.position.y<=ground+0.001) vertical.grounded=true;
      requestJump(vertical,intent.jump,player.role,player.position.y,ground);
    }

    if (msg.type==='interact' && isInteractAction(msg.action) && !player.cling && !player.pounce) {
      const carrying=player.carrying ? room.props.find(p=>p.id===player.carrying) : undefined;
      const now=Date.now();
      const tryGrab=()=>{
        if (player.lantern) return;
        const prop=room!.props.find(p=>p.carrierId===undefined && distance(player.position,p.position)<2.1);
        if (prop && !carrying) { thrownGlass.delete(prop); prop.carrierId=player.id; player.carrying=prop.id; prop.velocity={x:0,y:0,z:0}; player.channel=undefined; }
      };
      if (msg.action==='grab') tryGrab();
      if (msg.action==='use') {
        if (carrying) releaseCarriedProp(room, player);
        else if (!player.channel && !handleUse(room, player, now)) tryGrab();
      }
      if (msg.action==='drop' && carrying) releaseCarriedProp(room, player);
      else if (msg.action==='drop' && player.lantern) dropLantern(room, player, now);
      if (msg.action==='throw' && carrying) {
        // Grab and throw can both arrive before the next carry update.
        placeHeldProp(carrying, player);
        carrying.carrierId=undefined; player.carrying=undefined;
        const force=player.role==='entity'?10:7;
        carrying.velocity=throwVelocity(player.rotation,force);
        if (carrying.kind==='bottle') thrownGlass.add(carrying);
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
        if (msg.ability==='swap' && player.weapon && room.mode==='purge' && checkCooldown(player.id,'swap',250,now)) swapWeapon(player.weapon);
      }
      const unveiled=player.role==='entity' && ((player.unveiledUntil??0)>now || isStaggered(player,now));
      // Mid-leap the Unseen can do nothing else; while clinging, attack means pounce.
      if (player.role==='entity' && player.pounce) return;
      if (player.role==='entity' && msg.ability==='cling') toggleCling(room,player,now);
      else if (player.role==='entity' && player.cling && (msg.ability==='pounce' || msg.ability==='attack')) { if (!unveiled) startPounce(room,player,now); }
      else if (player.role==='entity') {
        if(msg.ability==='attack' && !unveiled && checkCooldown(player.id,'attack',ATTACK_COOLDOWN_MS,now)) {
          const targets=[...room.players.values()].filter(target=>target.role==='human' && target.alive && distance(player.position,target.position)<ATTACK_RANGE);
          if (targets.length) {
            const hungry=(player.hunger??0)>=1;
            const ambush=ambushReady(extra.ambush,now);
            const damage=attackDamage(hungry,ambush);
            for(const target of targets) damageHuman(room,target,damage,now,player,`${target.name} was struck${hungry?' by a starving lunge':ambush?' from ambush':''}`);
            if (hungry) { player.hunger=0; extra.burstUntil=now+HUNGER_BURST_MS; }
            if (ambush) consumeAmbush(extra.ambush,now);
          }
        }
        if(msg.ability==='whisper' && checkCooldown(player.id,'whisper',7000,now)) {
          // A terrified human in reach hears it at their back, and nobody else hears it at all.
          const prey=frightened(room)[0], behind=prey && preyPosition(room,prey.id);
          if (behind) sendToPlayer(prey.id,{type:'phantom',phantom:{kind:'whisper',position:behind}});
          else {
            const angle=player.rotation; const p={x:player.position.x-Math.sin(angle)*8,y:0,z:player.position.z-Math.cos(angle)*8};
            room.noises.push({id:`n-${now}-${++noiseSeq}`,position:p,kind:'whisper',expiresAt:now+4000});
          }
        }
        if(msg.ability==='disturb' && checkCooldown(player.id,'disturb',6000,now)) {
          const prop=room.props.filter(p=>p.carrierId===undefined).sort((a,b)=>distance(player.position,a.position)-distance(player.position,b.position))[0];
          if(prop && distance(player.position,prop.position)<12){prop.velocity={x:(Math.random()-0.5)*8,y:3,z:(Math.random()-0.5)*8};room.noises.push({id:`n-${now}-${++noiseSeq}`,position:prop.position,kind:'disturb',expiresAt:now+3000});}
        }
        if(msg.ability==='reveal' && checkCooldown(player.id,'reveal',12000,now)) player.revealUntil=now+2200;
        if(msg.ability==='blackout' && !unveiled && checkCooldown(player.id,'blackout',BLACKOUT_COOLDOWN_MS,now)) {
          const position={x:player.position.x,y:0,z:player.position.z};
          room.blackouts.push({id:`b-${now}-${++noiseSeq}`,position,radius:BLACKOUT_RADIUS,until:now+BLACKOUT_MS});
          // Lanterns caught in the blackout as it falls are dropped.
          for (const human of room.players.values()) if (human.lantern && horizontalDistance(human.position,position)<=BLACKOUT_RADIUS) dropLantern(room,human,now);
          for (const human of room.players.values()) if (human.role==='human') human.flashlightOn=flashlightEffective(room,human,now);
          broadcast(room,{type:'event',kind:'blackout',text:'The lights die nearby',position});
        }
        if(msg.ability==='decoy' && !unveiled && checkCooldown(player.id,'decoy',DECOY_COOLDOWN_MS,now)) {
          room.noises.push({id:`n-${now}-${++noiseSeq}`,position:decoyPosition(getMap(room.mapId),player.position,player.rotation),kind:'decoy',expiresAt:now+DECOY_MS});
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
        recoveryAt.delete(departing);
        room.players.delete(session.id);
        voice.onLeave(session.id);
        verticalStates.delete(session.id);
        extras.delete(session.id);
        for (const ability of [...COOLDOWN_ABILITIES,'swap']) cooldowns.delete(`${session.id}:${ability}`);
        // Revives aimed at the departing player end; their own channel leaves with them.
        for (const other of room.players.values()) if (other.channel?.targetId===session.id) other.channel=undefined;
        if(room.hostId===session.id) room.hostId=nextHost(room.players,session.id);
        broadcast(room,{type:'event',kind:'left',text:`${departing.name} is gone`});
        if(room.players.size===0){rooms.delete(room.code);continue;}
        ensureOneEntity([...room.players.values()].map(p=>p));
        room.history.delete(session.id);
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
setInterval(() => {
  const now=Date.now();
  const propDt = clampPhysicsDt(lastPropStepAt, now);
  lastPropStepAt = now;
  const featureDt = clampPhysicsDt(lastFeatureStepAt, now);
  lastFeatureStepAt = now;
  for (const room of rooms.values()) {
    const map = getMap(room.mapId);
    for (const prop of room.props) {
      const carrier = prop.carrierId && room.players.get(prop.carrierId);
      if (carrier) {
        placeHeldProp(prop, carrier);
        continue;
      }
      prop.carrierId = undefined;
      const velocity = { ...prop.velocity };
      if (stepFreeProp(prop, map, propDt) && thrownGlass.delete(prop)) shatterProp(room, prop, velocity, now);
    }
    returnGlass(room, now);
    room.noises=room.noises.filter(n=>n.expiresAt>now);
    if (room.phase === 'playing') updateFeatures(room, now, featureDt);
    if (room.phase === 'playing') updateWave3(room, now);
    if (room.phase === 'playing') updateFear(room, now, featureDt);
    if(room.phase==='playing' && room.mode==='hunt' && room.roundEndsAt>0 && now>=room.roundEndsAt) {
      const lit=room.wards.filter(w=>w.lit).length;
      const winner=timerWinner(lit);
      endRound(room,winner==='humans'?`Dawn: the humans held ${lit} wards`:`Dawn: only ${lit} ward${lit===1?'':'s'} still burn. The Unseen wins`,winner);
    }
    if(room.phase==='playing' && room.mode==='purge' && room.roundEndsAt>0 && now>=room.roundEndsAt) endRound(room,'Time is up. The Unseen survived the Purge','entity');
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
      if(player.alive && !player.cling && !player.pounce){
        const stepped=stepVertical(vertical,player.position.y,physicsDt,groundAt(getMap(room.mapId),player.position.x,player.position.z));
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
