// Pure HUD decisions for the ward / revive / battery / hunger / cooldown features.
// No DOM here: everything is unit-testable and safe when the server has not shipped a field yet.
import { leapCost } from '../../shared/unseenMove';
import type { Role, AbilityName, Mode, MotionBearing, PlayerState, PropState, RoomSnapshot, RoundWinner as ServerRoundWinner, WardState } from '../../shared/protocol';
import { getMap } from '../../shared/maps/registry';
import { BIND_RANGE, SPARK_CHANNEL_MS, MACHINE_RANGE, LANTERN_PICKUP_RANGE, REVIVE_RANGE, SNUFF_RANGE, WARD_RANGE } from '../../shared/features';
import { REACTIVE, reactiveInReach, reactiveInSight, reactiveObjects } from '../../shared/reactive';
import { FEED_RANGE } from '../../shared/wave3Rules';
import { BATTERY_LANTERN_BONUS_MS, CAMERA_RECHARGE_MS, MEDKIT_HEAL, OMEN_COPY, TOOL_CHARGES, WEAPONS, type OmenKind, type OmenState, type PhotoEvent, type ScanBand, type ToolKind, type WeaponKind } from '../../shared/wave3';
import { classifyRoundResult, type RoundWinner } from '../clientInput';

/** "45 s" from a tuning constant, so player-facing copy can never drift from the rules. */
export function secondsText(ms: number): string { return `${Math.round(ms / 100) / 10} s`; }

export const GRAB_RANGE = 2.1;
export const DEFAULT_CONTAINMENT_GOAL = 4;
/** Hunger at or above this reads as EMPOWERED (the next attack is boosted). */
export const EMPOWERED_HUNGER = 0.99;
/** Cooldowns shorter than this (e.g. the 250 ms flashlight toggle) do not get a ring. */
export const MIN_VISIBLE_COOLDOWN_MS = 600;

/** "Light is the weapon" fields the server is adding; read defensively until they ship. */
export interface VeilFields { veil?: number; unveiledUntil?: number; focusing?: boolean }
export const veilFields = (p: PlayerState) => p as PlayerState & VeilFields;
export const isUnveiled = (p: PlayerState | undefined, serverNow: number) => !!p && (veilFields(p).unveiledUntil ?? 0) > serverNow;

/** Tug-of-war fields the server is adding (wards regions, Binding Hour, Long Dark, echoes). */
export interface TugFields { bindingHour?: boolean | number; longDarkEndsAt?: number }
export interface EchoFields { echo?: boolean }
/** Carry the flame: a human holding a ward's flame, and lanterns dropped on the ground. */
export interface LanternFields { lantern?: boolean }
export interface DroppedLantern { id: string; position: { x: number; y: number; z: number }; gutterAt: number }
export const hasLantern = (p: PlayerState | undefined) => !!p && !!(p as PlayerState & LanternFields).lantern;
export const droppedLanterns = (snapshot: object): DroppedLantern[] => (snapshot as { lanterns?: DroppedLantern[] }).lanterns ?? [];
/** True once the server speaks "carry the flame" (otherwise wards use the older hold-to-light channel). */
export function isLanternMode(snapshot: { players: PlayerState[] }): boolean {
  return 'lanterns' in (snapshot as object) || snapshot.players.some((p) => 'lantern' in p);
}
export const isEcho = (p: PlayerState | undefined) => !!p && !!(p as PlayerState & EchoFields).echo;

/** Binding Hour accepts a boolean or an end time (server clock). */
export function isBindingHour(snapshot: object, serverNow: number): boolean {
  const v = (snapshot as TugFields).bindingHour;
  return v === true || (typeof v === 'number' && v > serverNow);
}

/** Remaining Long Dark countdown in ms, or 0 when the Long Dark is not running. */
export function longDarkRemaining(snapshot: object, serverNow: number): number {
  const end = (snapshot as TugFields).longDarkEndsAt;
  return typeof end === 'number' && end > serverNow ? end - serverNow : 0;
}

export interface LightView { lit: number; total: number; labels: Array<{ label: string; lit: boolean }> }
/** LIGHT x/n from wards; undefined when the server sends no wards. */
export function resolveLightView(wards: readonly WardState[] | undefined): LightView | undefined {
  if (!wards || !wards.length) return undefined;
  return { lit: wards.filter((w) => w.lit).length, total: wards.length, labels: wards.map((w) => ({ label: w.label, lit: w.lit })) };
}

export type PhaseBanner = { kind: 'binding' | 'longdark'; title: string; detail: string } | undefined;
export function resolvePhaseBanner(snapshot: object, role: PlayerState['role'], serverNow: number): PhaseBanner {
  const dark = longDarkRemaining(snapshot, serverNow);
  if (dark > 0) {
    const seconds = Math.ceil(dark / 1000);
    return { kind: 'longdark', title: `THE LONG DARK · ${seconds}`, detail: role === 'entity' ? 'Every ward is dark. Hold them dark and the night is yours.' : `Tap E at a dark ward and stay still for ${secondsText(SPARK_CHANNEL_MS)}. No flame needed.` };
  }
  if (isBindingHour(snapshot, serverNow)) {
    return role === 'entity'
      ? { kind: 'binding', title: 'BINDING HOUR', detail: 'A bind can end the round. Snuff any ward to stop it.' }
      : { kind: 'binding', title: 'BINDING HOUR', detail: `Burn away its veil with light. Get within ${BIND_RANGE} m and tap E to bind it.` };
  }
  return undefined;
}

/** Compass arrow from the viewer (position + yaw, room convention: forward = (-sin, -cos)) to a point. */
export function directionToPoint(from: { x: number; z: number }, yaw: number, to: { x: number; z: number }): { bearing: MotionBearing; angle: number; distance: number } {
  const dx = to.x - from.x, dz = to.z - from.z;
  const distance = Math.hypot(dx, dz);
  // Angle of the target relative to forward, positive = to the right (clockwise on screen).
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const angle = Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz);
  const a = Math.abs(angle);
  const bearing: MotionBearing = a <= Math.PI / 4 ? 'ahead' : a >= (3 * Math.PI) / 4 ? 'behind' : angle > 0 ? 'right' : 'left';
  return { bearing, angle, distance };
}

export interface VeilView { fraction: number; unveiled: boolean; burning: boolean; show: boolean }

/**
 * The Unseen's veil bar. The Unseen always sees its own; humans see it only while the veil is
 * being burned (exposed / dropping) or gone, so the bar never gives away its position otherwise.
 */
export function resolveVeilView(entity: PlayerState | undefined, viewerRole: PlayerState['role'], serverNow: number, previousVeil?: number): VeilView | undefined {
  if (!entity) return undefined;
  const v = veilFields(entity);
  const unveiled = isUnveiled(entity, serverNow);
  if (typeof v.veil !== 'number' && !unveiled) return undefined;
  const fraction = unveiled ? 0 : Math.max(0, Math.min(1, v.veil ?? 1));
  const burning = !unveiled && ((entity.exposedUntil ?? 0) > serverNow || (previousVeil !== undefined && fraction < previousVeil - 0.0005));
  const show = viewerRole === 'entity' || unveiled || burning;
  return { fraction, unveiled, burning, show };
}

const dist2d = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

// ---------------------------------------------------------------------------------------------
// Cooldowns (server ready-at times)

export interface CooldownTrack { readyAt: number; total: number }

/**
 * Remembers the full length of a running cooldown so a ring can show the fraction left. The server
 * only sends ready-at times; the first time a new ready-at is seen its remaining time is the total.
 */
export function trackCooldown(prev: CooldownTrack | undefined, readyAt: number | undefined, serverNow: number): CooldownTrack | undefined {
  if (readyAt === undefined || !Number.isFinite(readyAt) || readyAt <= serverNow) return undefined;
  if (prev && prev.readyAt === readyAt) return prev;
  return { readyAt, total: Math.max(1, readyAt - serverNow) };
}

/** 1 = just started, 0 = ready. */
export function cooldownFraction(track: CooldownTrack | undefined, serverNow: number): number {
  if (!track) return 0;
  return Math.max(0, Math.min(1, (track.readyAt - serverNow) / track.total));
}

/** Keycap countdown text: '' when ready, one decimal under a second, whole seconds above. */
export function formatCooldown(remainingMs: number): string {
  if (!(remainingMs > 0)) return '';
  if (remainingMs < 1000) return (Math.ceil(remainingMs / 100) / 10).toFixed(1);
  return String(Math.ceil(remainingMs / 1000));
}

// ---------------------------------------------------------------------------------------------
// Motion detector bearing

const BEARING_ARROWS: Record<MotionBearing, string> = { ahead: '↑', left: '←', right: '→', behind: '↓' };
const BEARING_TEXT: Record<MotionBearing, string> = { ahead: 'ahead of you', left: 'to your left', right: 'to your right', behind: 'behind you' };

export function bearingArrow(bearing: MotionBearing): string { return BEARING_ARROWS[bearing] ?? '•'; }
export function bearingText(bearing: MotionBearing): string { return BEARING_TEXT[bearing] ?? 'nearby'; }

/** Fallback when an event arrives without a `bearing` field: reads it out of the event text. */
export function parseMotionBearing(text: string): MotionBearing | undefined {
  const t = text.toLowerCase();
  if (/\bbehind\b/.test(t)) return 'behind';
  if (/\bleft\b/.test(t)) return 'left';
  if (/\bright\b/.test(t)) return 'right';
  if (/\bahead\b|\bin front\b/.test(t)) return 'ahead';
  return undefined;
}

export interface MotionToast { arrow: string; text: string; clear: boolean }

/** Motion toast for a detector result, or undefined when the event is not a motion reading. */
export function resolveMotionToast(kind: string | undefined, text: string, bearing?: MotionBearing): MotionToast | undefined {
  const isMotion = kind === 'motion' || /^motion\b/i.test(text.trim());
  if (!isMotion) return undefined;
  const b = bearing ?? parseMotionBearing(text);
  if (b) return { arrow: bearingArrow(b), text: `Motion: ${bearingText(b)}`, clear: false };
  if (/clear|nothing|no movement/i.test(text)) return { arrow: '○', text: 'Motion: clear', clear: true };
  return { arrow: '•', text: text.trim() || 'Motion detected', clear: false };
}

// ---------------------------------------------------------------------------------------------
// Containment, round result, hunger, battery, channel

export interface ContainmentView { value: number; goal: number; source: 'containment' | 'stunHits' }

export function resolveContainment(snapshot: Pick<RoomSnapshot, 'players' | 'containment' | 'containmentGoal'>): ContainmentView {
  // Containment = lit wards + binds (server). Older servers: fall back to the entity's flare hits.
  const goal = Math.max(1, Math.round(snapshot.containmentGoal ?? DEFAULT_CONTAINMENT_GOAL));
  if (typeof snapshot.containment === 'number') return { value: Math.max(0, Math.min(goal, Math.round(snapshot.containment))), goal, source: 'containment' };
  const entity = snapshot.players.find((p) => p.role === 'entity');
  return { value: Math.max(0, Math.min(goal, entity?.stunHits ?? 0)), goal, source: 'stunHits' };
}

/** Prefers the server's explicit winner; falls back to reading the round-end text. */
export function resolveRoundWinner(winner: ServerRoundWinner | undefined, text: string): RoundWinner {
  if (winner === 'humans') return 'human';
  if (winner === 'entity') return 'entity';
  if (winner === 'none') return 'neutral';
  return classifyRoundResult(text);
}

export function hungerState(hunger: number | undefined): { fraction: number; empowered: boolean } | undefined {
  if (typeof hunger !== 'number' || !Number.isFinite(hunger)) return undefined;
  const fraction = Math.max(0, Math.min(1, hunger));
  return { fraction, empowered: fraction >= EMPOWERED_HUNGER };
}

export type BatteryLevel = 'ok' | 'low' | 'empty';
export function batteryLevel(battery: number): BatteryLevel {
  if (battery <= 0.02) return 'empty';
  if (battery < 0.2) return 'low';
  return 'ok';
}

export function channelProgress(channel: { startedAt: number; endsAt: number } | undefined, serverNow: number): number {
  if (!channel) return 0;
  const span = channel.endsAt - channel.startedAt;
  if (!(span > 0)) return 1;
  return Math.max(0, Math.min(1, (serverNow - channel.startedAt) / span));
}

/** Text for the bar under the crosshair while the local player channels. */
export function channelLabel(local: PlayerState, snapshot: Pick<RoomSnapshot, 'players' | 'wards' | 'machine'>): string {
  const channel = local.channel;
  if (!channel) return '';
  if (channel.kind === 'ward') {
    const ward = snapshot.wards?.find((w) => w.id === channel.targetId);
    return `Lighting ward${ward ? ` ${ward.label}` : ''}… stay close`;
  }
  const target = snapshot.players.find((p) => p.id === channel.targetId);
  if ((channel.kind as string) === 'bind') return 'Binding the Unseen… stay close';
  if ((channel.kind as string) === 'kindle') {
    const ward = snapshot.wards?.find((w) => w.id === channel.targetId);
    return `Placing the flame${ward ? ` at ${ward.label}` : ''}…`;
  }
  if (channel.kind === 'machine' || channel.kind === 'wreck') return `${channel.kind === 'machine' ? 'Starting' : 'Wrecking'} the ${snapshot.machine?.label ?? 'machine'}… stay close`;
  if (channel.kind === 'feed') return `Feeding${target ? ` on ${target.name}` : ''}… stay close`;
  if ((channel.kind as string) === 'snuff') {
    const ward = snapshot.wards?.find((w) => w.id === channel.targetId);
    return `Snuffing ward${ward ? ` ${ward.label}` : ''}… stay close`;
  }
  return `Reviving${target ? ` ${target.name}` : ''}… stay close`;
}

/** The ally currently reviving `playerId`, if any. */
export function findReviver(players: PlayerState[], playerId: string): PlayerState | undefined {
  return players.find((p) => p.id !== playerId && p.channel?.kind === 'revive' && p.channel.targetId === playerId);
}

/** A downed human can be revived when the server tracks downs and another human is still up. */
export function isRevivable(local: PlayerState, snapshot: Pick<RoomSnapshot, 'mode' | 'players'> & Partial<Pick<RoomSnapshot, 'settings'>>): boolean {
  if (local.alive || local.role !== 'human' || snapshot.mode === 'sandbox' || snapshot.mode === 'purge' || local.downedAt === undefined) return false;
  // Hunt with respawn on: the server brings the fallen back itself and refuses revives.
  if (snapshot.mode === 'hunt' && snapshot.settings?.respawn) return false;
  return snapshot.players.some((p) => p.id !== local.id && p.role === 'human' && p.alive);
}

/**
 * Stable keys for the opposing side's ward channels, for alerts: the Unseen hears about kindling
 * (humans, kind 'ward'), humans hear about snuffing (the Unseen, kind 'snuff').
 */
export function activeWardChannels(snapshot: Pick<RoomSnapshot, 'players' | 'wards'>, opponents: PlayerState['role'] = 'human'): Array<{ key: string; label: string }> {
  const out: Array<{ key: string; label: string }> = [];
  for (const p of snapshot.players) {
    const c = p.channel;
    const k = c?.kind as string | undefined;
    const match = opponents === 'human' ? k === 'ward' || k === 'kindle' : k === 'snuff';
    if (p.role !== opponents || !c || !match) continue;
    const ward = snapshot.wards?.find((w) => w.id === c.targetId);
    out.push({ key: `${p.id}:${c.targetId}:${c.startedAt}`, label: ward?.label ?? 'a ward' });
  }
  return out;
}

export type WardDisplayState = 'lit' | 'snuffing' | 'channeling' | 'dark';
export function wardDisplayState(ward: WardState, players: PlayerState[]): WardDisplayState {
  if (ward.lit) return players.some((p) => (p.channel?.kind as string | undefined) === 'snuff' && p.channel!.targetId === ward.id) ? 'snuffing' : 'lit';
  if (ward.progress > 0 || players.some((p) => (p.channel?.kind === 'ward' || (p.channel?.kind as string | undefined) === 'kindle') && p.channel!.targetId === ward.id)) return 'channeling';
  return 'dark';
}

// ---------------------------------------------------------------------------------------------
// Context prompt (E)

export type InteractionPrompt =
  | { kind: 'door'; verb: 'Open'|'Close'|'Slam'; remote: boolean; smash: boolean }
  | { kind: 'none' }
  | { kind: 'drop'; item: PropState['kind'] }
  | { kind: 'bind'; targetId: string }
  | { kind: 'revive'; targetId: string; name: string }
  | { kind: 'ward'; wardId: string; label: string }
  | { kind: 'snuff'; wardId: string; label: string }
  | { kind: 'take'; wardId: string; label: string }
  | { kind: 'place'; wardId: string; label: string }
  | { kind: 'pickup'; lanternId: string }
  | { kind: 'snuffLantern'; lanternId: string }
  | { kind: 'needFlame'; wardId: string; label: string }
  /** The nearest lit ward handed out a flame moments ago: `seconds` until it can again. */
  | { kind: 'flameWait'; wardId: string; label: string; seconds: number }
  | { kind: 'grab'; propId: string; item: PropState['kind'] }
  /** The place's great machine: humans start it, the Unseen wrecks it. `machineWait`: it cannot be started yet. */
  | { kind: 'machine'; label: string }
  | { kind: 'wreck'; label: string }
  | { kind: 'machineWait'; label: string; wrecked: boolean; seconds: number }
  /** Purge: the Unseen over a downed soldier (hold E). */
  | { kind: 'feed'; targetId: string; name: string }
  /** A thing in the street that can be set off, when E has nothing better to do. */
  | { kind: 'reactive'; id: string; verb: string; noun: string };

/**
 * One prompt at a time, in the server's E priority. Humans: drop > bind (unveiled / Binding Hour) >
 * revive > place flame > take flame > pick up lantern > start the machine > grab > set something off. The Unseen: drop > feed > snuff > wreck > grab > set something off. Nobody gets a prompt for something the server would refuse.
 */
export function resolveInteractionPrompt(local: PlayerState, snapshot: Pick<RoomSnapshot, 'players' | 'props' | 'wards' | 'machine' | 'reactive'> & { mapId?: RoomSnapshot['mapId']; mode?: Mode; settings?: Partial<RoomSnapshot['settings']> }, localId: string, serverNow = Date.now()): InteractionPrompt {
  const carrying = snapshot.props.find((prop) => prop.carrierId === localId);
  if (!local.alive || isEcho(local)) return { kind: 'none' };
  if (local.cling || local.motion?.air || local.channel || knockedRemaining(local, serverNow) > 0) return { kind: 'none' };
  if (carrying) return { kind: 'drop', item: carrying.kind };
  let fallback: InteractionPrompt | undefined;
  const switchAt = snapshot.machine && getMap(snapshot.mapId).machine?.position;
  const machine = switchAt && dist2d(switchAt, local.position) <= MACHINE_RANGE ? snapshot.machine : undefined;
  const start: InteractionPrompt | undefined = machine?.phase === 'ready' ? { kind: 'machine', label: machine.label } : undefined;
  if (local.role === 'human') {
    const entity = snapshot.mode === 'purge' ? undefined : snapshot.players.find((p) => p.role === 'entity' && p.alive && isUnveiled(p, serverNow));
    if (entity && dist2d(entity.position, local.position) <= BIND_RANGE) return { kind: 'bind', targetId: entity.id };
    let best: PlayerState | undefined;
    let bestDistance = REVIVE_RANGE;
    const revives = !(snapshot.mode === 'sandbox' || snapshot.mode === 'purge' || snapshot.settings?.respawn);
    for (const p of revives ? snapshot.players : []) {
      if (p.id === localId || p.role !== 'human' || p.alive || p.downedAt === undefined) continue;
      const d = dist2d(p.position, local.position);
      if (d <= bestDistance) { bestDistance = d; best = p; }
    }
    if (best) return { kind: 'revive', targetId: best.id, name: best.name };
    const nearestWard = (lit: boolean, ready = false) => {
      let found: WardState | undefined;
      let range = WARD_RANGE;
      for (const w of snapshot.wards ?? []) {
        if (w.lit !== lit || (ready && (w.flameReadyAt ?? 0) > serverNow)) continue;
        const d = dist2d(w.position, local.position);
        if (d <= range) { range = d; found = w; }
      }
      return found;
    };
    if (isLanternMode(snapshot)) {
      if (hasLantern(local)) {
        const dark = nearestWard(false);
        if (dark) return { kind: 'place', wardId: dark.id, label: dark.label };
        return start ?? { kind: 'none' }; // Both hands are on the lantern: props cannot be grabbed.
      } else {
        const dark = nearestWard(false);
        if (dark && longDarkRemaining(snapshot, serverNow) > 0) return { kind: 'ward', wardId: dark.id, label: dark.label };
        const lit = nearestWard(true, true) ?? nearestWard(true);
        const wait = lit ? Math.max(0, (lit.flameReadyAt ?? 0) - serverNow) : 0;
        if (lit && wait <= 0) return { kind: 'take', wardId: lit.id, label: lit.label };
        const lantern = nearestLantern(snapshot, local);
        if (lantern) return { kind: 'pickup', lanternId: lantern.id };
        if (start) return start;
        if (lit) fallback = { kind: 'flameWait', wardId: lit.id, label: lit.label, seconds: Math.ceil(wait / 1000) };
        else if (dark) fallback = { kind: 'needFlame', wardId: dark.id, label: dark.label };
      }
    } else {
      const ward = nearestWard(false);
      if (ward) return { kind: 'ward', wardId: ward.id, label: ward.label };
      if (start) return start;
    }
  } else {
    if (isUnveiled(local, serverNow) || (local.staggerUntil ?? 0) > serverNow) return { kind: 'none' };
    if (snapshot.mode === 'purge') {
      let prey: PlayerState | undefined;
      let preyDistance = FEED_RANGE;
      for (const p of snapshot.players) {
        if (p.role !== 'human' || p.alive || p.ruined || p.downedAt === undefined) continue;
        const d = dist2d(p.position, local.position);
        if (d <= preyDistance) { preyDistance = d; prey = p; }
      }
      if (prey) return { kind: 'feed', targetId: prey.id, name: prey.name };
    }
    const lantern = nearestLantern(snapshot, local);
    if (lantern) return { kind: 'snuffLantern', lanternId: lantern.id };
    let ward: WardState | undefined;
    let wardDistance = SNUFF_RANGE;
    for (const w of snapshot.wards ?? []) {
      if (!w.lit) continue;
      const d = dist2d(w.position, local.position);
      if (d <= wardDistance) { wardDistance = d; ward = w; }
    }
    if (ward) return { kind: 'snuff', wardId: ward.id, label: ward.label };
    if (machine && machine.phase !== 'wrecked') return { kind: 'wreck', label: machine.label };
  }
  // The server grabs the first free prop in reach, including height in the distance.
  const prop = snapshot.props.find(p => p.carrierId === undefined &&
    Math.hypot(dist2d(p.position, local.position), p.position.y - local.position.y) < GRAB_RANGE);
  if (prop) return { kind: 'grab', propId: prop.id, item: prop.kind };
  if (fallback) return fallback;
  if (machine && local.role === 'human' && (machine.phase === 'resting' || machine.phase === 'wrecked')) return { kind: 'machineWait', label: machine.label, wrecked: machine.phase === 'wrecked', seconds: Math.max(0, Math.ceil((machine.until - serverNow) / 1000)) };
  // Never beside a ward or the machine: a hand means something else there.
  if (!machine && !(snapshot.wards ?? []).some((w) => dist2d(w.position, local.position) <= WARD_RANGE)) {
    const thing = reactiveInReach(reactiveObjects(snapshot.mapId), snapshot.reactive, local), use = thing && REACTIVE[thing.kind].use;
    if (thing && use) return { kind: 'reactive', id: thing.id, verb: use[0], noun: use[1] };
  }
  return { kind: 'none' };
}

function nearestLantern(snapshot: object, local: PlayerState): DroppedLantern | undefined {
  let found: DroppedLantern | undefined;
  let range = LANTERN_PICKUP_RANGE;
  for (const l of droppedLanterns(snapshot)) {
    const d = dist2d(l.position, local.position);
    if (d <= range) { range = d; found = l; }
  }
  return found;
}

/** Keycap ability for each HUD key (E and other non-ability keys are absent). */
export function abilityForKey(role: PlayerState['role'], key: string, mode?: Mode): AbilityName | undefined {
  const map: Record<string, AbilityName> = role === 'entity'
    ? { '1': 'attack', '2': 'whisper', '3': 'disturb', F: 'blackout', Q: 'decoy', ...(mode === 'purge' ? { RMB: 'stab', G: 'bomb', R: 'sense' } as const : { R: 'reveal' } as const) }
    : mode === 'purge'
      ? { R: 'reload', Q: 'swap', F: 'flashlight', G: 'alarm' }
      : { R: 'flare', F: 'flashlight', Q: 'motion', G: 'tool' };
  return map[key];
}

// ---------------------------------------------------------------------------------------------
// Wave 3: tools, weapons (Purge), omens, cling / pounce, photos. All pure and null-safe.

export const isPurge = (mode: Mode | undefined) => mode === 'purge';

/** Side names: humans are Soldiers in Purge. */
export function roleDisplayName(role: PlayerState['role'], mode?: Mode): string {
  if (role === 'entity') return 'The Unseen';
  return mode === 'purge' ? 'Soldier' : 'Human';
}

export const TOOL_COPY: Record<ToolKind, { name: string; key: string; charges: string; line: string }> = {
  camera: { name: 'Instant camera', key: 'Camera', charges: `${TOOL_CHARGES.camera} shots · +1 every ${secondsText(CAMERA_RECHARGE_MS)}`, line: 'Photograph the Unseen to reveal it and weaken its veil.' },
  scanner: { name: 'Scanner', key: 'Scan+', charges: `${TOOL_CHARGES.scanner} scans`, line: 'Find the Unseen’s direction and rough distance.' },
  medkit: { name: 'Med kit', key: 'Medkit', charges: `${TOOL_CHARGES.medkit} use`, line: `Revive a nearby ally or recover up to ${MEDKIT_HEAL} HP.` },
  battery: { name: 'Spare battery', key: 'Battery', charges: `${TOOL_CHARGES.battery} use`, line: `Refill your flashlight. Your next dropped lantern lasts ${secondsText(BATTERY_LANTERN_BONUS_MS)} longer.` },
};

export function toolBlurb(tool: ToolKind, mode: Mode, respawn = false): string {
  if (tool === 'medkit' && (mode === 'sandbox' || respawn)) return `Heal yourself for up to ${MEDKIT_HEAL} HP.`;
  return TOOL_COPY[tool].line;
}

const reserveText = (n: number) => (Number.isFinite(n) ? String(n) : 'unlimited');
export const WEAPON_COPY: Record<WeaponKind, { name: string; mag: string; line: string }> = {
  rifle: { name: 'Rifle', mag: `${WEAPONS.rifle.magazine}-round mag · ${reserveText(WEAPONS.rifle.reserve)} spare`, line: 'Fast and accurate at range. Keep up steady pressure.' },
  shotgun: { name: 'Shotgun', mag: `${WEAPONS.shotgun.magazine} shells · ${reserveText(WEAPONS.shotgun.reserve)} spare`, line: `${WEAPONS.shotgun.pellets} pellets. Brutal up close, useless past ${WEAPONS.shotgun.range} m.` },
  pistol: { name: 'Pistol', mag: `${WEAPONS.pistol.magazine}-round mag · ${reserveText(WEAPONS.pistol.reserve)} spare`, line: 'Always carried. Q swaps to it.' },
};

/** Loadout label for the roster ("Camera", "Shotgun"), or '' for the Unseen / unknown. */
export function loadoutLabel(p: Pick<PlayerState, 'role' | 'tool' | 'primary'>, mode: Mode): string {
  if (p.role !== 'human') return '';
  if (mode === 'purge') return WEAPON_COPY[p.primary ?? 'rifle']?.name ?? '';
  return p.tool ? TOOL_COPY[p.tool]?.name ?? '' : '';
}

export type AmmoState = 'ok' | 'low' | 'empty' | 'dry';
export interface AmmoView {
  weapon: WeaponKind;
  name: string;
  mag: number;
  magSize: number;
  /** null = unlimited (pistol; JSON turns Infinity into null). */
  reserve: number | null;
  reloading: boolean;
  /** 0..1 while reloading. */
  reloadProgress: number;
  state: AmmoState;
  /** Short call to action under the counter ('' when none). */
  hint: string;
  /** What Q swaps to. */
  swapTo: WeaponKind;
}

/** Purge soldier ammo counter. Undefined for anyone without a weapon. */
export function resolveAmmoView(local: PlayerState | undefined, serverNow: number): AmmoView | undefined {
  const w = local?.weapon;
  if (!w) return undefined;
  const weapon: WeaponKind = WEAPONS[w.equipped] ? w.equipped : w.primary;
  const spec = WEAPONS[weapon];
  const ammo = w.ammo?.[weapon];
  const mag = Math.max(0, Math.round(ammo?.mag ?? 0));
  const rawReserve = ammo?.reserve as number | null | undefined;
  // Infinity (pistol) arrives as null over JSON.
  const reserve = rawReserve === null || rawReserve === Infinity ? null : Math.max(0, Math.round(Number(rawReserve) || 0));
  const reloading = (w.reloadUntil ?? 0) > serverNow;
  const reloadProgress = reloading ? Math.max(0, Math.min(1, 1 - (w.reloadUntil! - serverNow) / spec.reloadMs)) : 0;
  const hasReserve = reserve === null || reserve > 0;
  const state: AmmoState = mag === 0 ? (hasReserve ? 'empty' : 'dry') : mag <= Math.max(1, Math.floor(spec.magazine * 0.25)) ? 'low' : 'ok';
  const swapTo: WeaponKind = weapon === 'pistol' ? w.primary : 'pistol';
  let hint = '';
  if (reloading) hint = 'Reloading…';
  else if (state === 'empty') hint = 'EMPTY · R to reload';
  else if (state === 'dry') hint = `OUT OF AMMO · Q ${WEAPON_COPY[swapTo].name}`;
  else if (state === 'low' && hasReserve) hint = 'Low · R to reload';
  return { weapon, name: WEAPON_COPY[weapon].name, mag, magSize: spec.magazine, reserve, reloading, reloadProgress, state, hint, swapTo };
}

export function formatAmmo(view: Pick<AmmoView, 'mag' | 'reserve'>): string {
  return `${view.mag} / ${view.reserve === null ? '∞' : view.reserve}`;
}

export interface BossView { health: number; max: number; fraction: number; self: boolean; label: string; critical: boolean }

/** Purge: the Unseen's health, the objective for everyone. */
export function resolveBossView(snapshot: Pick<RoomSnapshot, 'mode' | 'players'>, localId: string): BossView | undefined {
  if (snapshot.mode !== 'purge') return undefined;
  const entity = snapshot.players.find((p) => p.role === 'entity');
  if (!entity) return undefined;
  const max = Math.max(1, entity.maxHealth ?? entity.health ?? 1);
  const health = Math.max(0, Math.min(max, entity.health));
  const fraction = health / max;
  const self = entity.id === localId;
  return { health, max, fraction, self, label: self ? 'Health' : 'The Unseen', critical: fraction <= 0.25 };
}

/** Purge: soldiers still on their feet. */
export function soldiersStanding(snapshot: Pick<RoomSnapshot, 'players'>): { standing: number; total: number } {
  const humans = snapshot.players.filter((p) => p.role === 'human');
  return { standing: humans.filter((p) => p.alive).length, total: humans.length };
}

export interface ToolView { tool: ToolKind; name: string; key: string; charges: number; max: number; empty: boolean }

/** Hunt / Sandbox human tool (G). */
export function resolveToolView(local: PlayerState | undefined, mode: Mode): ToolView | undefined {
  if (!local || local.role !== 'human' || mode === 'purge' || !local.tool || !TOOL_COPY[local.tool]) return undefined;
  const max = TOOL_CHARGES[local.tool];
  const charges = Math.max(0, Math.round(local.toolCharges ?? max));
  return { tool: local.tool, name: TOOL_COPY[local.tool].name, key: TOOL_COPY[local.tool].key, charges, max, empty: charges <= 0 };
}

const BAND_TEXT: Record<ScanBand, string> = { near: 'near', mid: 'mid-range', far: 'far' };
const BEARING_SHORT: Record<MotionBearing, string> = { ahead: 'ahead', left: 'left', right: 'right', behind: 'behind' };

/** Scanner result toast: "The Unseen · left · near" (it finds the Unseen even when it stands still). */
export function resolveScanToast(bearing: MotionBearing | undefined, band: ScanBand | undefined, text = ''): MotionToast & { band?: ScanBand } {
  if (!bearing && !band) {
    if (/nothing|clear|no movement|no signal/i.test(text)) return { arrow: '○', text: 'Scanner · no signal', clear: true };
    return { arrow: '•', text: text.trim() || 'Scanner · no reading', clear: false };
  }
  const parts = ['The Unseen'];
  if (bearing) parts.push(BEARING_SHORT[bearing] ?? bearing);
  if (band) parts.push(BAND_TEXT[band] ?? band);
  return { arrow: bearing ? bearingArrow(bearing) : '•', text: parts.join(' · '), clear: false, band };
}

export interface GripView { cost: number; clinging: boolean; stamina: number; /** Too little left for another leap. */ low: boolean; text: string }

/** The Unseen's grip: how much it has left, and what the two keys do while it hangs. */
export function resolveGripView(local: PlayerState | undefined): GripView {
  const motion = local?.role === 'entity' && local.alive ? local.motion : undefined;
  const stamina = motion ? Math.max(0, Math.min(1, motion.stamina)) : 1;
  const clinging = !!motion?.grip;
  const cost = leapCost(motion);
  const action = motion?.chainWindow && stamina >= cost ? 'Space chain' : 'Space leap';
  return { clinging, cost, stamina, low: stamina < cost, text: clinging ? `${action} · C let go` : '' };
}

/** Keycaps by HUD slot (`data-slot`): what the key does this moment, and whether it would do anything. */
export type KeycapSlot = 'click' | 'space' | 'use' | 'focus' | 'reload' | 'blackout' | 'decoy' | 'disturb';
export interface KeycapState { label: string; usable: boolean }

const USE_VERBS: Record<InteractionPrompt['kind'], string> = {
  none: '', door:'', drop: 'Drop', bind: 'Bind', revive: 'Revive', ward: 'Light', snuff: 'Snuff', take: 'Take', place: 'Place', pickup: 'Pick up',
  snuffLantern: 'Snuff', needFlame: '', flameWait: '', grab: 'Grab', feed: 'Feed', machine: 'Start', wreck: 'Wreck', machineWait: '', reactive: 'Use',
};

/**
 * One key, one meaning at a time: Click is Slash, or Throw with a prop in hand; E
 * takes the verb of the prompt on screen. Keys that would do nothing now stay visible but dim.
 */
export function resolveKeycaps(local: PlayerState, mode: Mode, prompt: InteractionPrompt, serverNow: number, snapshot?: Pick<RoomSnapshot, 'mapId' | 'reactive'>): Partial<Record<KeycapSlot, KeycapState>> {
  const verb = prompt.kind === 'reactive' || prompt.kind === 'door' ? prompt.verb : USE_VERBS[prompt.kind];
  const carrying = !!local.carrying;
  if (local.role === 'entity') {
    const unveiled = isUnveiled(local, serverNow);
    return {
      click: { label: carrying ? 'Throw' : prompt.kind==='door' && prompt.smash ? 'Smash' : 'Slash', usable: carrying || !unveiled },
      space: { label: 'Leap', usable: !unveiled && !resolveGripView(local).low },
      use: { label: verb || (mode === 'purge' ? 'Feed' : 'Snuff'), usable: !!verb },
      blackout: { label: 'Blackout', usable: !unveiled },
      decoy: { label: 'Decoy', usable: !unveiled },
      disturb: { label: disturbLabel(local, snapshot), usable: true },
    };
  }
  const use = { label: verb || 'Use', usable: !!verb };
  if (mode === 'purge') {
    const ammo = resolveAmmoView(local, serverNow);
    return {
      click: { label: carrying ? 'Throw' : 'Fire', usable: carrying || (!!ammo && ammo.mag > 0 && !ammo.reloading) },
      reload: { label: 'Reload', usable: !!ammo && !ammo.reloading && ammo.mag < ammo.magSize && ammo.reserve !== 0 },
      use,
    };
  }
  return {
    click: { label: carrying ? 'Throw' : 'Flare', usable: carrying || (local.flares ?? 1) > 0 },
    focus: { label: 'Focus', usable: !hasLantern(local) && (local.flashlightOn ?? true) },
    use,
  };
}

/** The Disturb key names what it would set off from here; with nothing in view it flings a prop. */
export function disturbLabel(local: Pick<PlayerState, 'position' | 'rotation'>, snapshot?: Pick<RoomSnapshot, 'mapId' | 'reactive'>): string {
  const thing = snapshot && reactiveInSight(reactiveObjects(snapshot.mapId), snapshot.reactive, local);
  return thing ? REACTIVE[thing.kind].name : 'Disturb';
}

/** The Unseen's one-line state, worst news first. */
export function entityStateText(local: PlayerState, serverNow: number): string {
  if (isUnveiled(local, serverNow)) return 'Unveiled: everyone sees you';
  if (local.markedUntil > serverNow) return 'Marked: humans see you';
  if ((local.exposedUntil ?? 0) > serverNow) return 'In the light: leave it';
  if (local.revealUntil > serverNow) return 'Revealed: you are slowed';
  return 'Nearly invisible';
}

/** feed: news. alert: news you may have to act on. note: an answer to your own key press, shown by the prompt. */
export type EventPlace = 'feed' | 'alert' | 'note' | 'none';

/** Already on screen (banner, toast, bar, chip) or plain to see and hear in the world. */
const SHOWN_ELSEWHERE = new Set(['noise', 'propMove', 'omen', 'motion', 'scan', 'roundStart', 'roundEnd', 'killed', 'unveiled', 'bindingHour', 'longDark', 'blackout', 'pounce', 'cling', 'hit']);

/**
 * Where a server event's text goes. The feed is for news: nobody is told what they just did
 * themselves, or what another part of the HUD or the world already shows.
 */
export function placeEvent(event: { kind?: string; text: string; playerId?: string; targetId?: string; position?: unknown }, view: { localId: string; playing: boolean; actorRole?: Role }): EventPlace {
  const { kind } = event;
  if (!event.text.trim() || (kind && SHOWN_ELSEWHERE.has(kind))) return 'none';
  const own = event.playerId === view.localId;
  switch (kind) {
    case 'incapacitated': return own ? 'none' : 'alert';
    // Refusals and private results carry no position; the same kind with one is an act everybody sees.
    case 'alarm': return !event.position ? 'note' : event.targetId ? 'alert' : 'none';
    case 'tool': case 'ping': return event.position ? 'none' : 'note';
    case 'flare': return event.playerId ? 'none' : 'note';
    // A running machine has its own line under the map; a wrecked one is news.
    case 'machine': return !own && view.actorRole === 'entity' ? 'feed' : 'none';
    case 'snuff': case 'ward': case 'feed': case 'revive': return own ? 'none' : 'feed';
    // Who came and who plays what was settled in the lobby.
    case 'role': case 'joined': case 'left': return view.playing ? 'feed' : 'none';
    default: return 'feed';
  }
}

export interface FeedEntry { text: string; tone: '' | 'alert' | 'chat'; at: number; count: number }

/** Adds a line to the news. The same words while they still show become one line with a count, back on top. */
export function addFeedEntry(history: FeedEntry[], text: string, tone: FeedEntry['tone'], now: number, lifetimeMs: number): FeedEntry {
  const same = history.findIndex((e) => e.text === text && now - e.at < lifetimeMs);
  const entry = { text, tone, at: now, count: same < 0 ? 1 : history.splice(same, 1)[0].count + 1 };
  history.push(entry);
  if (history.length > 30) history.shift();
  return entry;
}

/** How a channel that was running a moment ago came to its end (80 ms: one snapshot and a little). */
export function channelOutcome(channel: { endsAt: number }, serverNow: number): 'done' | 'broken' {
  return serverNow >= channel.endsAt - 80 ? 'done' : 'broken';
}

export interface OmenView { kind: OmenKind; title: string; line: string; remainingMs: number; chip: string; key: string }

export const OMEN_BANNER_MS = 3500;

export function resolveOmenView(omen: OmenState | undefined, serverNow: number): OmenView | undefined {
  if (!omen || !OMEN_COPY[omen.kind] || omen.endsAt <= serverNow) return undefined;
  const copy = OMEN_COPY[omen.kind];
  const remainingMs = Math.max(0, omen.endsAt - serverNow);
  return { kind: omen.kind, title: copy.title, line: copy.line, remainingMs, chip: `${copy.title} · ${Math.ceil(remainingMs / 1000)} s`, key: `${omen.kind}:${omen.startedAt}` };
}

/** How long the big omen banner should still show (0 once it has had its moment). */
export function omenBannerRemaining(omen: OmenState | undefined, serverNow: number, bannerMs = OMEN_BANNER_MS): number {
  if (!omen || omen.endsAt <= serverNow) return 0;
  const age = serverNow - omen.startedAt;
  return age >= bannerMs ? 0 : bannerMs - Math.max(0, age);
}

/** Pounced human: ms left on the knockdown (0 when standing). */
export function knockedRemaining(local: PlayerState | undefined, serverNow: number): number {
  const until = local?.knockedUntil ?? 0;
  return local?.alive && until > serverNow ? until - serverNow : 0;
}

/** Polaroid caption for an instant-camera photo. */
export function photoCaption(photo: Pick<PhotoEvent, 'byId' | 'caught'>, players: Array<Pick<PlayerState, 'id' | 'name'>>, localId: string): string {
  const name = photo.byId === localId ? 'You' : players.find((p) => p.id === photo.byId)?.name ?? 'Someone';
  return photo.caught ? `${name} caught it on camera` : 'Nothing there… or was it?';
}

/**
 * The local player's own blow landing on the other side (hit marker): a shot on the Unseen, or the
 * Unseen's claws on a human. Shooting a friend is not one.
 */
export function ownBlow(event: { kind: string; by?: string; playerId?: string; targetId?: string; damage?: number; shot?: { by: string; hit: boolean; damage?: number } }, localId: string, localRole?: Role): { damage?: number; down: boolean } | undefined {
  if (event.kind === 'shot') return isOwnHit(event.shot, localId) ? { damage: event.shot?.damage, down: false } : undefined;
  if (event.kind === 'killed') return event.playerId === localId && event.targetId !== localId ? { down: true } : undefined;
  if ((event.kind === 'hit' || event.kind === 'incapacitated') && localRole === 'entity' && event.by === localId) return { damage: event.damage, down: event.kind === 'incapacitated' };
  return undefined;
}

/** True when a 'shot' event is the local player's own hit on the Unseen (hit marker). */
export function isOwnHit(shot: { by: string; hit: boolean } | undefined, localId: string): boolean {
  return !!shot && shot.by === localId && !!shot.hit;
}
