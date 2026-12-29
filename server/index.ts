import express from 'express';
import { createVoiceRelay } from './voice.js';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { WebSocketServer, WebSocket } from 'ws';
import type { WebSocket as WsType } from 'ws';
import type { BlackoutState, ClientMessage, DroppedLanternState, PlayerState, PropState, RoomSnapshot, NoiseState, Mode, RoomPhase, RoundWinner, ServerMessage, WardState } from '../shared/protocol.js';
import { calculateMovementDelta, ensureOneEntity, getRespawnCandidates, nextHost, normalizeMovementIntent, sanitizeChat, sanitizeName } from '../shared/gameRules.js';
import {
  ATTACK_COOLDOWN_MS, ATTACK_RANGE, BLACKOUT_COOLDOWN_MS, BLACKOUT_MS, BLACKOUT_RADIUS, CHANNEL_MOVE_LIMIT,
  BIND_CANCEL_RANGE, BIND_CHANNEL_MS, BIND_IMMUNITY_MS, BIND_PUSHBACK, BIND_RANGE, BIND_STAGGER_MS, BINDING_HOUR_VEIL_CAP,
  ECHO_SPEED, FOCUS_HALF_ANGLE, FOCUS_RANGE, PING_COOLDOWN_MS, PING_RANGE, SNUFF_CHANNEL_MS, SNUFF_RANGE,
  UNVEIL_MS, VEIL_AFTER_UNVEIL, WARD_REGION_RADIUS,
  flareVeil, initialLitWardIds, lightRegionAt, nearBurningWard, roundedPosition, stepVeil, timerWinner, updateObjectives,
  veilBurnRate, veilRegenRate, walkableAlong, type ObjectiveState, type VeilState,
  DECOY_COOLDOWN_MS, DECOY_MS, EXPOSE_MS, FLARE_COOLDOWN_MS, FLARE_RANGE, HUNGER_BURST_MS, HUNGER_RANGE, MAX_FLARES,
  MOTION_COOLDOWN_MS, MOTION_RANGE, MOTION_RECENT_MS, REVIVE_CHANNEL_MS, REVIVE_HEALTH_FRACTION, REVIVE_RANGE,
  WARD_RANGE, KINDLE_CHANNEL_MS, LANTERN_BURN_RANGE, LANTERN_GUTTER_MS, LANTERN_PICKUP_RANGE, LANTERN_SPEED,
  WARD_FLAME_COOLDOWN_MS, pickHumanUse,
  ambushReady, attackDamage, consumeAmbush, consumeFlare, containmentScore, decoyPosition, entitySpeedMultiplier,
  horizontalDistance, inFlashlightCone, insideBlackout, isAbilityName, isInteractAction, lineOfSightClear, motionBearing,
  nearest, stepFlashlight, stepHunger, toggleFlashlight, updateAmbush,
  type AmbushState, type FlashlightState,
} from '../shared/features.js';
import { getMap, isMapId } from '../shared/maps/registry.js';
import { SNAPSHOT_COMPRESSION_PARAM } from '../shared/protocol.js';
import { planRoundSpawns, pointBlocked, spawnForArrival } from '../shared/maps/mapRules.js';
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
  noises: NoiseState[];
  settings: RoomSnapshot['settings'];
  mapId: MapId;
  wards: WardState[];
  blackouts: BlackoutState[];
  /** Lanterns on the floor (gutter out after 10 s). */
  lanterns: DroppedLanternState[];
  /** Binding Hour / Long Dark state (mirrored into snapshots). */
  objective: ObjectiveState;
  /** Server time the current round started (Long Dark grace). */
  roundStartedAt: number;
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
}
const extras = new Map<string, PlayerExtra>();
function extraFor(id: string): PlayerExtra {
  let extra = extras.get(id);
  if (!extra) {
    extra = { flashlight: { wanted: true, battery: 1 }, ambush: { windowUntil: 0 }, burstUntil: 0, lastMovedAt: 0, focusHeld: false, veil: { veil: 1, lastBurnAt: 0, immuneUntil: 0 }, lastHumanBurnAt: 0, staggerUntil: 0 };
    extras.set(id, extra);
  }
  return extra;
}

/** Reset equipment, hunger and channels to round-start values. */
function initFeatures(player: PlayerState) {
  extras.set(player.id, { flashlight: { wanted: true, battery: 1 }, ambush: { windowUntil: 0 }, burstUntil: 0, lastMovedAt: 0, focusHeld: false, veil: { veil: 1, lastBurnAt: 0, immuneUntil: 0 }, lastHumanBurnAt: 0, staggerUntil: 0 });
  player.flashlightOn = player.role === 'human';
  player.battery = 1;
  player.flares = MAX_FLARES;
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

/** Five wards per map; the two farthest from the entity's start begin lit. */
function makeWards(mapId: MapId, entityStart?: { x: number; z: number }): WardState[] {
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
  pushNoise: (room, noise) => { room.noises.push(noise); },
});
const SANDBOX_RECOVERY_MS = 1500;
const recoveryAt = new WeakMap<PlayerState, number>();

app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));
if (existsSync('dist')) {
  app.use(express.static('dist'));
  app.use((_req, res) => res.sendFile(`${process.cwd()}/dist/index.html`));
}

const propKinds = ['chair','crate','barrier','bottle','case'] as const;
const propPositions: [number,number,number,string][] = [
  [-18,0,10,'chair'],[-14,0,12,'crate'],[-8,0,14,'barrier'],[-4,0,10,'bottle'],
  [2,0,12,'case'],[8,0,14,'chair'],[14,0,10,'crate'],[20,0,16,'bottle'],
  [-20,0,-10,'barrier'],[-12,0,-14,'chair'],[-4,0,-16,'crate'],[4,0,-12,'bottle'],
  [12,0,-14,'case'],[20,0,-8,'chair']
];

function makeProps(mapId: MapId = 'research-facility'): PropState[] {
  let positions: [number,number,number,string][] = propPositions;
  if(mapId==='hollow-lane') positions=[[-26.5,0,3,'barrier'],[-21.5,0,-10,'chair'],[-5.5,0,-14.5,'crate'],[-1,0,6,'bottle'],[10,0,3,'case'],[-23.5,0,10,'chair'],[10,0,-19.5,'barrier'],[25.6,0,-20.2,'crate'],[-8.5,0,14,'bottle'],[5.5,0,15.5,'chair'],[16,0,15,'case'],[17,0,7.5,'barrier'],[-13,0,20.5,'bottle'],[-15.5,0,-19.5,'crate']];
  if(mapId==='ashgrove-manor') positions=[[-15,0,-3,'chair'],[-11,0,-11,'chair'],[-26.2,0,-8,'crate'],[-4,0,9,'bottle'],[10,0,-15,'case'],[-1,0,-1,'chair'],[3.5,0,4.8,'barrier'],[7,0,13.8,'crate'],[13.5,0,9.5,'bottle'],[-22,0,18.2,'barrier'],[22.8,0,-6.4,'case'],[24,0,9,'bottle'],[-19,0,13,'chair'],[-26.2,0,9,'crate']];
  return positions.map(([x,y,z,kind], i) => ({ id:`prop-${i+1}`, kind: kind as typeof propKinds[number], position:{x,y,z}, rotation:i*0.71, velocity:{x:0,y:0,z:0} }));
}

function newRoom(code: string, hostId: string): Room {
  return { code, hostId, mode:'hunt', mapId:'research-facility', phase:'lobby', roundEndsAt:0, players:new Map(), props:makeProps(), noises:[], settings:{roundLength:900000,humanHealth:100,respawn:false,friendlyFire:false}, wards:makeWards('research-facility'), blackouts:[], lanterns:[], objective:{bindingHour:false}, roundStartedAt:0 };
}

function code(): string { return Math.random().toString(36).slice(2,8).toUpperCase().padEnd(6,'X'); }

function send(ws: WsType, message: unknown) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}

function sendToPlayer(playerId: string, message: ServerMessage) {
  for (const [ws, session] of sessions) if (session.id === playerId) send(ws, message);
}

function broadcast(room: Room, message: unknown) {
  for (const player of room.players.values()) {
    const session = [...sessions.entries()].find(([, s]) => s.id === player.id)?.[0];
    if (session) send(session, message);
  }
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
    if (!member || ws.readyState !== WebSocket.OPEN) continue;
    const payload = member.role === 'entity' ? entityPayload : masked;
    if (compressedSockets.has(ws)) ws.send(pack(payload), { binary: true, compress: false });
    else ws.send(payload);
  }
}

function snapshot(room: Room): RoomSnapshot {
  return { roomCode:room.code, mode:room.mode, mapId:room.mapId, phase:room.phase, hostId:room.hostId, roundEndsAt:room.roundEndsAt, serverTime:Date.now(), players:[...room.players.values()].map(p=>({...p,cooldowns:cooldownsFor(p.id)})), props:room.props, noises:room.noises, settings:room.settings,
    wards:room.wards, blackouts:room.blackouts, containment:containmentScore(room.wards), containmentGoal:room.wards.length,
    bindingHour:room.objective.bindingHour, longDarkEndsAt:room.objective.longDarkEndsAt, lanterns:room.lanterns, ...voice.snapshotFields(room) };
}

function clampPlayer(room: Room, player: PlayerState, dx: number, dz: number) {
  const map=getMap(room.mapId);
  const nx = Math.max(map.bounds.minX+0.38, Math.min(map.bounds.maxX-0.38, player.position.x + dx));
  const nz = Math.max(map.bounds.minZ+0.38, Math.min(map.bounds.maxZ-0.38, player.position.z + dz));
  if (!pointBlocked(map,nx, player.position.z)) player.position.x = nx;
  if (!pointBlocked(map,player.position.x, nz)) player.position.z = nz;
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
    initFeatures(player);
    resetVerticalState(player.id);
  }
  room.props = makeProps(room.mapId); room.noises=[];
  const entityStart = plan.find(({ player }) => player.role === 'entity')?.spawn.position;
  room.wards = makeWards(room.mapId, entityStart); room.blackouts=[]; room.lanterns=[];
  room.objective = { bindingHour: false }; room.roundStartedAt = 0;
  return true;
}

function entityFor(room: Room) { return [...room.players.values()].find(p => p.role==='entity'); }

function placeHeldProp(prop: PropState, carrier: PlayerState) {
  const offset = carriedPropOffset(carrier.rotation);
  prop.position = { x: carrier.position.x + offset.x, y: 1.1, z: carrier.position.z + offset.z };
}

function releaseCarriedProp(room: Room, player: PlayerState) {
  const prop=player.carrying ? room.props.find(candidate=>candidate.id===player.carrying) : undefined;
  if(prop){
    prop.carrierId=undefined;
    prop.position={...prop.position,y:0};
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

const COOLDOWN_ABILITIES = ['attack','whisper','disturb','reveal','flare','flashlight','motion','blackout','decoy','ping'] as const;
function cooldownsFor(id: string): PlayerState['cooldowns'] {
  const out: NonNullable<PlayerState['cooldowns']> = {};
  for (const ability of COOLDOWN_ABILITIES) { const until=cooldowns.get(`${id}:${ability}`); if (until) out[ability]=until; }
  return out;
}

function endRound(room: Room, text: string, winner: RoundWinner = 'none') {
  room.phase='lobby'; room.roundEndsAt=0;
  for (const player of room.players.values()) player.channel=undefined;
  room.lanterns=[];
  room.blackouts=[];
  broadcast(room,{type:'event',kind:'roundEnd',text,winner});
}

const OBJECTIVE_TEXT = {
  bindingHourStart: 'The Binding Hour! Every ward burns. Bind the Unseen to win',
  bindingHourEnd: 'A ward was snuffed. The Binding Hour ends',
  longDarkStart: 'The Long Dark: relight a ward within 45 s',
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

function beginChannel(player: PlayerState, kind: 'ward'|'revive'|'bind'|'snuff'|'kindle', targetId: string, now: number, ms: number) {
  player.channel={kind,targetId,startedAt:now,endsAt:now+ms};
  extraFor(player.id).channelStart={x:player.position.x,z:player.position.z};
}

let lanternSeq=0;
/** Put a carried lantern on the floor; it gutters out in 10 s unless picked up. */
function dropLantern(room: Room, player: PlayerState, now: number) {
  if (!player.lantern) return;
  player.lantern=false;
  if (player.channel?.kind==='kindle') player.channel=undefined;
  room.lanterns.push({id:`l-${now}-${++lanternSeq}`,position:{x:player.position.x,y:0,z:player.position.z},gutterAt:now+LANTERN_GUTTER_MS});
}

function wardNoise(room: Room, ward: WardState, now: number) {
  room.noises.push({id:`n-${now}-${++noiseSeq}`,position:{...ward.position},kind:'ward',expiresAt:now+1500});
}

/**
 * 'use'. Humans: bind > revive > place lantern (kindle) > take flame > pick up dropped lantern > grab.
 * Entity: snuff a dropped lantern (instant) > snuff a lit ward (4 s) > grab.
 * Returns false if nothing applies (caller falls back to grab).
 */
function handleUse(room: Room, player: PlayerState, now: number): boolean {
  if (player.carrying) return false;
  if (player.role==='entity') {
    if ((player.unveiledUntil??0)>now || isStaggered(player,now)) return false;
    const dropped=nearest(player.position,room.lanterns,l=>l.position,LANTERN_PICKUP_RANGE);
    if (dropped) {
      room.lanterns=room.lanterns.filter(l=>l!==dropped);
      broadcast(room,{type:'event',kind:'snuff',text:'The Unseen snuffed a dropped lantern',position:{...dropped.position},playerId:player.id});
      return true;
    }
    const ward=nearest(player.position,room.wards.filter(w=>w.lit),w=>w.position,SNUFF_RANGE);
    if (!ward) return false;
    beginChannel(player,'snuff',ward.id,now,SNUFF_CHANNEL_MS);
    return true;
  }
  const entity=entityFor(room);
  const bindable=entity && entity.alive && (entity.unveiledUntil??0)>now && horizontalDistance(player.position,entity.position)<=BIND_RANGE ? entity : undefined;
  const echo=room.mode==='hunt' && !room.settings.respawn
    ? nearest(player.position,[...room.players.values()].filter(p=>p.id!==player.id && p.role==='human' && !p.alive),p=>p.position,REVIVE_RANGE) : undefined;
  const unlit=player.lantern ? nearest(player.position,room.wards.filter(w=>!w.lit),w=>w.position,WARD_RANGE) : undefined;
  const source=!player.lantern ? nearest(player.position,room.wards.filter(w=>w.lit && now>=(w.flameReadyAt??0)),w=>w.position,WARD_RANGE) : undefined;
  const dropped=!player.lantern ? nearest(player.position,room.lanterns,l=>l.position,LANTERN_PICKUP_RANGE) : undefined;
  switch (pickHumanUse({ bind:!!bindable, revive:!!echo, kindle:!!unlit, takeFlame:!!source, pickUp:!!dropped })) {
    case 'bind': beginChannel(player,'bind',bindable!.id,now,BIND_CHANNEL_MS); return true;
    case 'revive': beginChannel(player,'revive',echo!.id,now,REVIVE_CHANNEL_MS); return true;
    case 'kindle': beginChannel(player,'kindle',unlit!.id,now,KINDLE_CHANNEL_MS); return true;
    case 'takeFlame':
      player.lantern=true; source!.flameReadyAt=now+WARD_FLAME_COOLDOWN_MS; player.focusing=false;
      return true;
    case 'pickUp':
      room.lanterns=room.lanterns.filter(l=>l!==dropped); player.lantern=true; player.focusing=false;
      return true;
    default: return !!player.lantern; // Lantern carriers have no free hand for props.
  }
}

function channelStillValid(room: Room, player: PlayerState, now: number): boolean {
  const channel=player.channel; const extra=extraFor(player.id); const start=extra.channelStart;
  if (!channel || !start || !player.alive || player.carrying) return false;
  if (channel.kind==='snuff') {
    const ward=room.wards.find(w=>w.id===channel.targetId);
    return player.role==='entity' && !!ward && ward.lit && (player.unveiledUntil??0)<=now && !isStaggered(player,now)
      && extra.lastHumanBurnAt<channel.startedAt && horizontalDistance(start,player.position)<=CHANNEL_MOVE_LIMIT;
  }
  if (player.role!=='human') return false;
  if (channel.kind==='bind') {
    const entity=room.players.get(channel.targetId);
    return !!entity && entity.role==='entity' && entity.alive && (entity.unveiledUntil??0)>now
      && horizontalDistance(player.position,entity.position)<=BIND_CANCEL_RANGE;
  }
  if (horizontalDistance(start,player.position) > CHANNEL_MOVE_LIMIT) return false;
  if (channel.kind==='kindle') {
    const ward=room.wards.find(w=>w.id===channel.targetId);
    return !!player.lantern && !!ward && !ward.lit;
  }
  if (channel.kind==='ward') return false;
  const target=room.players.get(channel.targetId);
  return !!target && target.role==='human' && !target.alive && room.mode==='hunt' && !room.settings.respawn;
}

function unveil(room: Room, entity: PlayerState, now: number) {
  entity.veil=0;
  entity.unveiledUntil=now+UNVEIL_MS;
  broadcast(room,{type:'event',kind:'unveiled',text:'The Unseen is unveiled! Get close and press E to bind it',playerId:entity.id,position:{...entity.position}});
}

function updateVeil(room: Room, entity: PlayerState, beams: number, dt: number, now: number) {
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
  const burn=veilBurnRate(beams,nearBurningWard(entity.position,room.wards,room.blackouts,now),carriers);
  const regen=veilRegenRate(insideBlackout(entity.position,room.blackouts,now),lightRegionAt(entity.position,room.wards));
  const cap=room.objective.bindingHour ? BINDING_HOUR_VEIL_CAP : 1;
  if (stepVeil(state,burn,dt,now,regen,cap)) unveil(room,entity,now);
  entity.veil=state.veil;
}

/** A bind in the Binding Hour wins the Hunt. Otherwise: stagger 3 s, veil reset, +1 flare for every human. */
function completeBind(room: Room, binder: PlayerState, entity: PlayerState, now: number) {
  for (const p of room.players.values()) if (p.channel?.kind==='bind') p.channel=undefined;
  const winning=room.mode==='hunt' && room.objective.bindingHour;
  broadcast(room,{type:'event',kind:'bind',text:winning?`${binder.name} bound the Unseen in the Binding Hour`:`${binder.name} bound the Unseen. It staggers`,playerId:binder.id,position:{...entity.position}});
  if (winning) { endRound(room,'The humans bound the Unseen in the Binding Hour','humans'); return; }
  const extra=extraFor(entity.id); const state=extra.veil;
  state.veil=1; state.immuneUntil=now+BIND_IMMUNITY_MS; state.lastBurnAt=now;
  extra.staggerUntil=now+BIND_STAGGER_MS;
  entity.veil=room.objective.bindingHour ? BINDING_HOUR_VEIL_CAP : 1; entity.unveiledUntil=0; entity.channel=undefined;
  const pushed=walkableAlong(getMap(room.mapId),entity.position,{x:entity.position.x-binder.position.x,z:entity.position.z-binder.position.z},BIND_PUSHBACK);
  entity.position={...pushed,y:entity.position.y};
  for (const p of room.players.values()) if (p.role==='human') p.flares=Math.min(MAX_FLARES,(p.flares??0)+1);
}

let lastFeatureStepAt=0;
/** Per-tick equipment, exposure, hunger, blackout and channel rules. Runs only while playing. */
function updateFeatures(room: Room, now: number, dt: number) {
  room.blackouts=room.blackouts.filter(b=>b.until>now);
  room.lanterns=room.lanterns.filter(l=>l.gutterAt>now);
  const map=getMap(room.mapId);
  const players=[...room.players.values()];
  const humans=players.filter(p=>p.role==='human');
  for (const human of humans) {
    const extra=extraFor(human.id);
    const focusing=extra.focusHeld && !!human.flashlightOn && !human.lantern;
    human.flashlightOn=stepFlashlight(extra.flashlight,dt,insideBlackout(human.position,room.blackouts,now),human.alive,focusing,lightRegionAt(human.position,room.wards));
    human.battery=extra.flashlight.battery;
    human.focusing=extra.focusHeld && human.flashlightOn && !human.lantern;
  }
  const entity=entityFor(room);
  if (entity && entity.alive) {
    entity.flashlightOn=false; entity.focusing=false;
    const sees=(h: PlayerState)=>lineOfSightClear(map,h.position,entity.position);
    const lit=humans.filter(h=>h.alive && h.flashlightOn);
    const beams=lit.filter(h=>h.focusing && inFlashlightCone(h.position,h.rotation,entity.position,FOCUS_RANGE,FOCUS_HALF_ANGLE) && sees(h)).length;
    const exposed=beams>0 || lit.some(h=>inFlashlightCone(h.position,h.rotation,entity.position) && sees(h));
    if (exposed || room.objective.bindingHour) entity.exposedUntil=now+EXPOSE_MS;
    updateVeil(room,entity,beams,dt,now);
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
    ward.progress=Math.max(0,Math.min(1,(channel.endsAt-now)/SNUFF_CHANNEL_MS));
    if (now>=channel.endsAt) {
      ward.lit=false; ward.progress=0; entity.channel=undefined;
      ward.flameReadyAt=undefined;
      wardNoise(room,ward,now);
      broadcast(room,{type:'event',kind:'snuff',text:`The ${ward.label} ward was snuffed`,position:{...ward.position},playerId:entity.id});
    }
  }
  for (const human of humans) {
    const channel=human.channel;
    if (channel?.kind!=='kindle' || now<channel.endsAt) continue;
    const ward=room.wards.find(w=>w.id===channel.targetId)!;
    ward.lit=true; ward.progress=1; ward.flameReadyAt=now;
    human.lantern=false; human.channel=undefined;
    for (const h of humans) h.flares=Math.min(MAX_FLARES,(h.flares??0)+1);
    wardNoise(room,ward,now);
    broadcast(room,{type:'event',kind:'ward',text:`${human.name} lit the ${ward.label} ward`,position:{...ward.position},playerId:human.id});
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
    target.alive=true;
    target.echo=false;
    target.health=Math.max(1,Math.round(room.settings.humanHealth*REVIVE_HEALTH_FRACTION));
    target.downedAt=undefined;
    target.crouching=false;
    extraFor(target.id).flashlight.wanted=true;
    resetVerticalState(target.id);
    for (const other of humans) if (other.channel?.kind==='revive' && other.channel.targetId===target.id) other.channel=undefined;
    broadcast(room,{type:'event',kind:'revive',text:`${human.name} revived ${target.name}`,playerId:target.id,position:{...target.position}});
  }
  checkObjectives(room,now);
}

function updateRecovery(room: Room, now: number) {
  const sandbox = room.mode === 'sandbox';
  // A downed Sandbox human can inherit the entity role before recovery.
  const participants = [...room.players.values()].filter(p => sandbox || p.role === 'human');
  const canRespawn = sandbox || room.settings.respawn;
  if (!canRespawn && participants.length > 0 && participants.every(p => !p.alive)) {
    endRound(room, 'The Unseen caught every human', 'entity');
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

const compressedSockets = new WeakSet<WsType>();
wss.on('connection', (ws, req) => {
  if (new URL(req.url ?? '/', 'http://local').searchParams.get(SNAPSHOT_COMPRESSION_PARAM) === '1') compressedSockets.add(ws);
  ws.on('message', (data) => {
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
      let roomCode = msg.type==='create' ? code() : String(msg.roomCode||'').trim().toUpperCase();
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
      initFeatures(player);
      room.players.set(id,player); resetVerticalState(id); sessions.set(ws,{id,ws});
      if (!room.hostId || !room.players.has(room.hostId)) room.hostId=id;
      send(ws,{type:'welcome',id});
      voice.onJoin(id);
      broadcast(room,{type:'event',kind:'joined',text:`${name} entered the facility`});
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

    if (session.id===room.hostId) {
      if (msg.type==='setRole') {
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
      if (msg.type==='setMode' && room.phase==='lobby' && (msg.mode==='hunt' || msg.mode==='sandbox')) { room.mode=msg.mode; }
      if (msg.type==='setMap') {
        if(room.phase==='lobby' && isMapId(msg.mapId)){
          if (!resetRoom(room,msg.mapId)) return;
          broadcast(room,{type:'event',kind:'role',text:`Map changed to ${getMap(room.mapId).name}`});
        }
      }
      if (msg.type==='setSetting') {
        if (msg.key==='roundLength' && typeof msg.value==='number' && Number.isFinite(msg.value)) room.settings.roundLength=Math.max(60000,Math.min(1800000,msg.value));
        if (msg.key==='humanHealth' && typeof msg.value==='number' && Number.isFinite(msg.value)) room.settings.humanHealth=Math.round(Math.max(25,Math.min(200,msg.value)));
        if (msg.key==='respawn' && typeof msg.value==='boolean') room.settings.respawn=msg.value;
        if (msg.key==='friendlyFire' && typeof msg.value==='boolean') room.settings.friendlyFire=msg.value;
      }
      if (msg.type==='startRound') {
        if (room.players.size===0) return;
        ensureOneEntity([...room.players.values()]);
        if (!resetRoom(room)) return;
        room.phase='playing'; room.roundStartedAt=Date.now(); room.roundEndsAt=room.mode==='sandbox'?0:Date.now()+room.settings.roundLength;
        broadcast(room,{type:'event',kind:'roundStart',text:room.mode==='hunt'?'The Hunt begins.':'Sandbox is open.'});
      }
      if (msg.type==='restartRound' && resetRoom(room)) { room.phase='lobby'; room.roundEndsAt=0; broadcast(room,{type:'event',kind:'roundStart',text:'Room restarted'}); }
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
      if (player.lantern) intent.sprint=false;
      const movement=calculateMovementDelta(intent,player.role,player.lastInputAt,now);
      const extra=extraFor(player.id);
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
      if(player.position.y<=0.001) vertical.grounded=true;
      requestJump(vertical,intent.jump,player.role,player.position.y);
    }

    if (msg.type==='interact' && isInteractAction(msg.action)) {
      const carrying=player.carrying ? room.props.find(p=>p.id===player.carrying) : undefined;
      const now=Date.now();
      const tryGrab=()=>{
        if (player.lantern) return;
        const prop=room!.props.find(p=>p.carrierId===undefined && distance(player.position,p.position)<2.1);
        if (prop && !carrying) { prop.carrierId=player.id; player.carrying=prop.id; prop.velocity={x:0,y:0,z:0}; player.channel=undefined; }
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
              const unveiled=flareVeil(veil,now);
              entity.veil=veil.veil;
              if (unveiled) unveil(room,entity,now);
            }
          }
        }
      }
      const unveiled=player.role==='entity' && ((player.unveiledUntil??0)>now || isStaggered(player,now));
      if (player.role==='entity') {
        if(msg.ability==='attack' && !unveiled && checkCooldown(player.id,'attack',ATTACK_COOLDOWN_MS,now)) {
          const targets=[...room.players.values()].filter(target=>target.role==='human' && target.alive && distance(player.position,target.position)<ATTACK_RANGE);
          if (targets.length) {
            const hungry=(player.hunger??0)>=1;
            const ambush=ambushReady(extra.ambush,now);
            const damage=attackDamage(hungry,ambush);
            for(const target of targets) {
              target.health = Math.max(0, target.health - damage);
              target.channel = undefined;
              dropLantern(room, target, now);
              if (target.health <= 0) {
                target.alive = false;
                target.downedAt = now;
                target.echo = room.mode==='hunt' && !room.settings.respawn;
                target.flashlightOn = false;
                releaseCarriedProp(room, target);
                if (room.mode === 'sandbox') recoveryAt.set(target, now + SANDBOX_RECOVERY_MS);
                broadcast(room,{type:'event',kind:'incapacitated',text:`${target.name} was taken by the Unseen`,playerId:target.id});
              } else {
                broadcast(room,{type:'event',kind:'hit',text:`${target.name} was struck${hungry?' by a starving lunge':ambush?' from ambush':''}`,playerId:target.id});
              }
            }
            if (hungry) { player.hunger=0; extra.burstUntil=now+HUNGER_BURST_MS; }
            if (ambush) consumeAmbush(extra.ambush,now);
          }
        }
        if(msg.ability==='whisper' && checkCooldown(player.id,'whisper',7000,now)) {
          const angle=player.rotation; const p={x:player.position.x-Math.sin(angle)*8,y:0,z:player.position.z-Math.cos(angle)*8};
          room.noises.push({id:`n-${now}-${++noiseSeq}`,position:p,kind:'whisper',expiresAt:now+4000});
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
  });

  ws.on('close', () => {
    const session=sessions.get(ws);
    if (!session) return;
    sessions.delete(ws);
    for (const room of rooms.values()) {
      const departing=room.players.get(session.id);
      if (departing) {
        releaseCarriedProp(room, departing);
        dropLantern(room, departing, Date.now());
        recoveryAt.delete(departing);
        room.players.delete(session.id);
        voice.onLeave(session.id);
        verticalStates.delete(session.id);
        extras.delete(session.id);
        // Revives aimed at the departing player end; their own channel leaves with them.
        for (const other of room.players.values()) if (other.channel?.targetId===session.id) other.channel=undefined;
        if(room.hostId===session.id) room.hostId=nextHost(room.players,session.id);
        broadcast(room,{type:'event',kind:'left',text:`${departing.name} left the facility`});
        if(room.players.size===0){rooms.delete(room.code);continue;}
        ensureOneEntity([...room.players.values()].map(p=>p));
        if(room.phase==='playing' && room.mode==='hunt' && departing.role==='entity') endRound(room,'The Unseen left the facility');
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
      stepFreeProp(prop, map, propDt);
    }
    room.noises=room.noises.filter(n=>n.expiresAt>now);
    if (room.phase === 'playing') updateFeatures(room, now, featureDt);
    if(room.phase==='playing' && room.mode==='hunt' && room.roundEndsAt>0 && now>=room.roundEndsAt) {
      const lit=room.wards.filter(w=>w.lit).length;
      const winner=timerWinner(lit);
      endRound(room,winner==='humans'?`Dawn: the humans held ${lit} wards`:`Dawn: only ${lit} ward${lit===1?'':'s'} still burn. The Unseen wins`,winner);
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
      if(player.alive){
        const stepped=stepVertical(vertical,player.position.y,physicsDt);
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
