// Pure HUD decisions for the ward / revive / battery / hunger / cooldown features.
// No DOM here: everything is unit-testable and safe when the server has not shipped a field yet.
import type { AbilityName, MotionBearing, PlayerState, PropState, RoomSnapshot, RoundWinner as ServerRoundWinner, WardState } from '../../shared/protocol';
import { classifyRoundResult, type RoundWinner } from '../clientInput';

export const REVIVE_RANGE = 2;
export const BIND_RANGE = 3;
export const WARD_RANGE = 2.2;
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
    return { kind: 'longdark', title: `THE LONG DARK · ${seconds}`, detail: role === 'entity' ? 'Every ward is dark. Hold them dark and the night is yours.' : 'Every ward is dark. Kindle one (E) before it ends or the Unseen wins.' };
  }
  if (isBindingHour(snapshot, serverNow)) {
    return role === 'entity'
      ? { kind: 'binding', title: 'YOU ARE BOUND — HIDE', detail: 'Every ward burns. You are visible and capped. One bind ends you.' }
      : { kind: 'binding', title: 'BINDING HOUR — BIND THE UNSEEN!', detail: 'Every ward burns. Get within 3 m and hold E.' };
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
export function channelLabel(local: PlayerState, snapshot: Pick<RoomSnapshot, 'players' | 'wards'>): string {
  const channel = local.channel;
  if (!channel) return '';
  if (channel.kind === 'ward') {
    const ward = snapshot.wards?.find((w) => w.id === channel.targetId);
    return `Lighting ward${ward ? ` ${ward.label}` : ''}… stay close`;
  }
  const target = snapshot.players.find((p) => p.id === channel.targetId);
  if ((channel.kind as string) === 'bind') return 'Binding the Unseen… hold on';
  if ((channel.kind as string) === 'kindle') {
    const ward = snapshot.wards?.find((w) => w.id === channel.targetId);
    return `Placing the flame${ward ? ` at ${ward.label}` : ''}…`;
  }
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
export function isRevivable(local: PlayerState, snapshot: Pick<RoomSnapshot, 'mode' | 'players'>): boolean {
  if (local.alive || local.role !== 'human' || snapshot.mode !== 'hunt' || local.downedAt === undefined) return false;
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
  | { kind: 'grab'; propId: string; item: PropState['kind'] };

/**
 * Mirrors the server's E priority. Humans: drop > bind (unveiled / Binding Hour) > revive > kindle ward > grab.
 * The Unseen: drop > snuff a lit ward > grab. Echoes and the downed get no prompt.
 */
export function resolveInteractionPrompt(local: PlayerState, snapshot: Pick<RoomSnapshot, 'players' | 'props' | 'wards'>, localId: string, serverNow = Date.now()): InteractionPrompt {
  const carrying = snapshot.props.find((prop) => prop.carrierId === localId);
  if (!local.alive || isEcho(local)) return { kind: 'none' };
  if (carrying) return { kind: 'drop', item: carrying.kind };
  if (local.channel) return { kind: 'none' };
  if (local.role === 'human') {
    const binding = isBindingHour(snapshot, serverNow);
    const entity = snapshot.players.find((p) => p.role === 'entity' && (binding || isUnveiled(p, serverNow)));
    if (entity && dist2d(entity.position, local.position) <= BIND_RANGE) return { kind: 'bind', targetId: entity.id };
    let best: PlayerState | undefined;
    let bestDistance = REVIVE_RANGE;
    for (const p of snapshot.players) {
      if (p.id === localId || p.role !== 'human' || p.alive || p.downedAt === undefined) continue;
      const d = dist2d(p.position, local.position);
      if (d <= bestDistance) { bestDistance = d; best = p; }
    }
    if (best) return { kind: 'revive', targetId: best.id, name: best.name };
    const nearestWard = (lit: boolean) => {
      let found: WardState | undefined;
      let range = WARD_RANGE;
      for (const w of snapshot.wards ?? []) {
        if (w.lit !== lit) continue;
        const d = dist2d(w.position, local.position);
        if (d <= range) { range = d; found = w; }
      }
      return found;
    };
    if (isLanternMode(snapshot)) {
      if (hasLantern(local)) {
        const dark = nearestWard(false);
        if (dark) return { kind: 'place', wardId: dark.id, label: dark.label };
      } else {
        const lantern = nearestLantern(snapshot, local);
        if (lantern) return { kind: 'pickup', lanternId: lantern.id };
        const lit = nearestWard(true);
        if (lit) return { kind: 'take', wardId: lit.id, label: lit.label };
        const dark = nearestWard(false);
        if (dark) return { kind: 'needFlame', wardId: dark.id, label: dark.label };
      }
    } else {
      const ward = nearestWard(false);
      if (ward) return { kind: 'ward', wardId: ward.id, label: ward.label };
    }
  } else {
    const lantern = nearestLantern(snapshot, local);
    if (lantern) return { kind: 'snuffLantern', lanternId: lantern.id };
    let ward: WardState | undefined;
    let wardDistance = WARD_RANGE;
    for (const w of snapshot.wards ?? []) {
      if (!w.lit) continue;
      const d = dist2d(w.position, local.position);
      if (d <= wardDistance) { wardDistance = d; ward = w; }
    }
    if (ward) return { kind: 'snuff', wardId: ward.id, label: ward.label };
  }
  let prop: PropState | undefined;
  let propDistance = GRAB_RANGE;
  for (const p of snapshot.props) {
    if (p.carrierId !== undefined) continue;
    const d = dist2d(p.position, local.position);
    if (d < propDistance) { propDistance = d; prop = p; }
  }
  if (prop) return { kind: 'grab', propId: prop.id, item: prop.kind };
  return { kind: 'none' };
}

function nearestLantern(snapshot: object, local: PlayerState): DroppedLantern | undefined {
  let found: DroppedLantern | undefined;
  let range = GRAB_RANGE;
  for (const l of droppedLanterns(snapshot)) {
    const d = dist2d(l.position, local.position);
    if (d <= range) { range = d; found = l; }
  }
  return found;
}

/** Keycap ability for each HUD key (E and other non-ability keys are absent). */
export function abilityForKey(role: PlayerState['role'], key: string): AbilityName | undefined {
  const map: Record<string, AbilityName> = role === 'entity'
    ? { '1': 'attack', '2': 'whisper', '3': 'disturb', F: 'blackout', Q: 'decoy', R: 'reveal' }
    : { R: 'flare', F: 'flashlight', Q: 'motion' };
  return map[key];
}
