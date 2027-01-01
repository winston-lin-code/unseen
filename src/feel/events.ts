/**
 * Derives one-shot presentation events (sounds/effects) from consecutive
 * authoritative snapshots. Purely observational: nothing here is sent back
 * to the server or used for gameplay decisions.
 */
import type { BlackoutState, NoiseState, PlayerState, PropState, RoomSnapshot, Vec3 } from '../../shared/protocol';

/**
 * "Light is the weapon" fields being added server-side. Read structurally so
 * this module compiles (and stays silent) until shared/protocol.ts has them.
 */
export interface LightFields {
  /** Entity veil 0..1; focused beams and flares burn it. */
  veil?: number;
  /** Entity unveiled (visible, slowed) until this server time. */
  unveiledUntil?: number;
  /** Human is holding the focus beam. */
  focusing?: boolean;
}
/** Objective-redesign fields being added server-side (tug-of-war over light). */
export interface EchoFields {
  /** Downed human who persists as an Echo and can ping the Unseen. */
  echo?: boolean;
}
export interface ObjectiveFields {
  /** All wards lit: one bind wins. Boolean, or a non-zero server time while active. */
  bindingHour?: boolean | number;
  /** All wards dark: the Unseen wins at this server time. */
  longDarkEndsAt?: number;
}
/** "Carry the flame" fields being added server-side. */
export interface LanternState { id: string; position: Vec3; gutterAt: number }
export interface LanternFields {
  /** Human carrying a flame (truthy). */
  lantern?: unknown;
  /** Snapshot-level: dropped lanterns that gutter out at `gutterAt`. */
  lanterns?: LanternState[];
}
export function lanternFields(v: PlayerState | RoomSnapshot | undefined): LanternFields { return (v ?? {}) as LanternFields; }

export type FeelPlayer = PlayerState & LightFields & EchoFields;
export function lightFields(p: PlayerState | undefined): LightFields & EchoFields { return (p ?? {}) as LightFields & EchoFields; }
export function objectiveFields(s: RoomSnapshot | undefined): ObjectiveFields { return (s ?? {}) as ObjectiveFields; }
export function bindingHourActive(s: RoomSnapshot | undefined): boolean {
  const v = objectiveFields(s).bindingHour;
  return v === true || (typeof v === 'number' && Number.isFinite(v) && v > 0);
}
export function longDarkActive(s: RoomSnapshot | undefined, serverNow: number): boolean {
  const v = objectiveFields(s).longDarkEndsAt;
  return typeof v === 'number' && Number.isFinite(v) && v > serverNow;
}

/** Thresholds for snapshot-derived state edges. All new protocol fields are optional. */
export const EVENT_THRESHOLDS = {
  batteryLow: 0.2,
  /** Hunger at/above which the entity counts as empowered. */
  hungerEmpowered: 0.98,
  /** A !alive→alive transition that moves less than this is a revive, not a respawn. */
  reviveMaxMove: 1.5,
};

/**
 * Remembers NoiseState ids so each server noise plays exactly once even though
 * it is repeated in every 20 Hz snapshot until it expires.
 */
export class NoiseDedup {
  private readonly seen = new Map<string, number>();
  constructor(private readonly graceMs = 5000, private readonly maxEntries = 256) {}

  private key(noise: Pick<NoiseState, 'id' | 'kind'>): string { return `${noise.kind}:${noise.id}`; }

  /** Mark noises as already heard without returning them (e.g. the first snapshot after joining). */
  prime(noises: readonly NoiseState[], serverNow: number): void { for (const n of noises) this.remember(n, serverNow); }

  /** Returns only noises never returned before; prunes ids whose expiry has long passed. */
  filterNew(noises: readonly NoiseState[], serverNow: number): NoiseState[] {
    const fresh: NoiseState[] = [];
    for (const noise of noises) {
      if (!noise || typeof noise.id !== 'string') continue;
      if (this.seen.has(this.key(noise))) continue;
      this.remember(noise, serverNow);
      if (Number.isFinite(noise.expiresAt) && noise.expiresAt <= serverNow) continue;
      fresh.push(noise);
    }
    this.prune(serverNow);
    return fresh;
  }

  get size(): number { return this.seen.size; }
  clear(): void { this.seen.clear(); }

  private remember(noise: NoiseState, serverNow: number): void {
    const expiry = Number.isFinite(noise.expiresAt) ? noise.expiresAt : serverNow;
    this.seen.set(this.key(noise), Math.max(expiry, serverNow) + this.graceMs);
  }

  private prune(serverNow: number): void {
    for (const [key, until] of this.seen) if (until < serverNow) this.seen.delete(key);
    while (this.seen.size > this.maxEntries) {
      const oldest = this.seen.keys().next().value;
      if (oldest === undefined) break;
      this.seen.delete(oldest);
    }
  }
}

export type FeelEvent =
  | { kind: 'localHit'; amount: number }
  | { kind: 'localIncapacitated' }
  | { kind: 'localRespawned' }
  | { kind: 'remoteHit'; playerId: string; position: Vec3 }
  | { kind: 'remoteIncapacitated'; playerId: string; position: Vec3 }
  | { kind: 'localMarked' }
  | { kind: 'entityMarked'; position: Vec3 }
  | { kind: 'reveal'; position: Vec3; local: boolean }
  | { kind: 'pickup'; propId: string; propKind: PropState['kind'] }
  | { kind: 'throw'; propId: string; position: Vec3; local: boolean }
  | { kind: 'impact'; propId: string; propKind: PropState['kind']; position: Vec3; speed: number }
  | { kind: 'noise'; noise: NoiseState }
  | { kind: 'wardLit'; wardId: string; position: Vec3 }
  | { kind: 'containment'; points: number; goal: number }
  | { kind: 'blackoutStart'; blackout: BlackoutState }
  | { kind: 'revived'; playerId: string; position: Vec3; local: boolean }
  | { kind: 'exposed'; playerId: string; position: Vec3; local: boolean }
  | { kind: 'empowered'; playerId: string; local: boolean }
  | { kind: 'veilBurn'; playerId: string; position: Vec3; local: boolean; rate: number; drop: number }
  | { kind: 'unveiled'; playerId: string; position: Vec3; local: boolean }
  | { kind: 'wardSnuffed'; wardId: string; position: Vec3 }
  | { kind: 'bindingHourStart' }
  | { kind: 'lanternTake'; playerId: string; position: Vec3; local: boolean }
  | { kind: 'lanternPlace'; playerId: string; position: Vec3; local: boolean }
  | { kind: 'lanternGutter'; lanternId: string; position: Vec3 }
  | { kind: 'longDarkStart' }
  | { kind: 'batteryLow' }
  | { kind: 'batteryDead' };

/** Compares each snapshot with the previous one and emits presentation events. */
export class SnapshotEventDetector {
  private previous?: RoomSnapshot;
  private readonly noises = new NoiseDedup();
  private readonly fallSpeed = new Map<string, number>();

  reset(): void { this.previous = undefined; this.noises.clear(); this.fallSpeed.clear(); }

  process(snapshot: RoomSnapshot, localId: string): FeelEvent[] {
    const prev = this.previous;
    this.previous = snapshot;
    const now = snapshot.serverTime;
    if (!prev || prev.roomCode !== snapshot.roomCode) {
      this.noises.prime(snapshot.noises ?? [], now);
      this.fallSpeed.clear();
      return [];
    }
    const events: FeelEvent[] = [];
    const prevPlayers = new Map(prev.players.map(p => [p.id, p]));
    for (const player of snapshot.players) {
      const before = prevPlayers.get(player.id);
      if (!before) continue;
      this.diffPlayer(before, player, player.id === localId, events, prev.serverTime, now);
    }

    // A round (re)start resets wards/containment in place; those are not gameplay transitions.
    const sameRound = prev.phase === snapshot.phase && prev.roundEndsAt === snapshot.roundEndsAt;
    const prevWards = new Map((sameRound ? prev.wards ?? [] : []).map(w => [w.id, w]));
    for (const ward of snapshot.wards ?? []) {
      const before = prevWards.get(ward.id);
      if (before && !before.lit && ward.lit) events.push({ kind: 'wardLit', wardId: ward.id, position: { ...ward.position } });
      if (before && before.lit && !ward.lit) events.push({ kind: 'wardSnuffed', wardId: ward.id, position: { ...ward.position } });
    }
    // Dropped lanterns that vanish at/after their gutter time guttered out (earlier removal = picked up).
    const nowLanterns = new Set((lanternFields(snapshot).lanterns ?? []).map(l => l.id));
    for (const l of lanternFields(prev).lanterns ?? []) {
      if (!nowLanterns.has(l.id) && typeof l.gutterAt === 'number' && now >= l.gutterAt - 400) {
        events.push({ kind: 'lanternGutter', lanternId: l.id, position: { ...l.position } });
      }
    }
    if (bindingHourActive(snapshot) && !bindingHourActive(prev)) events.push({ kind: 'bindingHourStart' });
    if (longDarkActive(snapshot, now) && !longDarkActive(prev, prev.serverTime)) events.push({ kind: 'longDarkStart' });
    if (sameRound && typeof snapshot.containment === 'number' && typeof prev.containment === 'number' && snapshot.containment > prev.containment) {
      events.push({ kind: 'containment', points: snapshot.containment, goal: snapshot.containmentGoal ?? prev.containmentGoal ?? 4 });
    }
    const prevBlackouts = new Set((prev.blackouts ?? []).map(b => b.id));
    for (const blackout of snapshot.blackouts ?? []) {
      if (!prevBlackouts.has(blackout.id) && blackout.until > now) events.push({ kind: 'blackoutStart', blackout: { ...blackout, position: { ...blackout.position } } });
    }

    const prevProps = new Map(prev.props.map(p => [p.id, p]));
    const dt = Math.max(0.001, (snapshot.serverTime - prev.serverTime) / 1000);
    for (const prop of snapshot.props) {
      const before = prevProps.get(prop.id);
      if (!before) continue;
      if (prop.carrierId === localId && before.carrierId !== localId) events.push({ kind: 'pickup', propId: prop.id, propKind: prop.kind });
      if (before.carrierId && !prop.carrierId && (prop.position.y > 0.05 || Math.hypot(prop.velocity.x, prop.velocity.z) > 1)) {
        events.push({ kind: 'throw', propId: prop.id, position: { ...prop.position }, local: before.carrierId === localId });
      }
      if (!prop.carrierId) {
        const vy = (prop.position.y - before.position.y) / dt;
        const still = !prop.velocity.x && !prop.velocity.y && !prop.velocity.z;
        const ran = Math.hypot(before.velocity.x, before.velocity.z);
        // Turned back by a wall.
        if (!before.carrierId && ran > 2 && before.velocity.x * prop.velocity.x + before.velocity.z * prop.velocity.z < 0) {
          events.push({ kind: 'impact', propId: prop.id, propKind: prop.kind, position: { ...prop.position }, speed: ran });
        }
        if (prop.position.y > 0.02) this.fallSpeed.set(prop.id, Math.max(this.fallSpeed.get(prop.id) ?? 0, -vy, 0));
        // On the ground floor, or come to rest on a raised one.
        const fell = this.fallSpeed.get(prop.id) ?? 0;
        if (!before.carrierId && ((before.position.y > 0.02 && prop.position.y <= 0.02) || (still && prop.position.y > 0.02 && fell > 0.5))) {
          const horizontal = Math.hypot(prop.position.x - before.position.x, prop.position.z - before.position.z) / dt;
          const speed = Math.max(this.fallSpeed.get(prop.id) ?? 0, -vy, horizontal);
          this.fallSpeed.delete(prop.id);
          events.push({ kind: 'impact', propId: prop.id, propKind: prop.kind, position: { ...prop.position }, speed });
        }
      } else this.fallSpeed.delete(prop.id);
    }

    for (const noise of this.noises.filterNew(snapshot.noises ?? [], now)) events.push({ kind: 'noise', noise });
    return events;
  }

  private diffPlayer(before: PlayerState, player: PlayerState, local: boolean, events: FeelEvent[], prevNow: number, now: number): void {
    // A new role has a new health pool: that is not a wound.
    if (player.role === before.role && player.health < before.health && player.alive) {
      events.push(local ? { kind: 'localHit', amount: before.health - player.health } : { kind: 'remoteHit', playerId: player.id, position: { ...player.position } });
    }
    if (before.alive && !player.alive) {
      events.push(local ? { kind: 'localIncapacitated' } : { kind: 'remoteIncapacitated', playerId: player.id, position: { ...player.position } });
    }
    if (!before.alive && player.alive) {
      const moved = Math.hypot(player.position.x - before.position.x, player.position.z - before.position.z);
      // Revive (vs respawn): the server reported a downed time and the player got up where they fell.
      if (typeof before.downedAt === 'number' && moved < EVENT_THRESHOLDS.reviveMaxMove) events.push({ kind: 'revived', playerId: player.id, position: { ...player.position }, local });
      if (local) events.push({ kind: 'localRespawned' });
    }
    const wasExposed = (before.exposedUntil ?? 0) > prevNow;
    if (player.role === 'entity' && player.alive && (player.exposedUntil ?? 0) > now && !wasExposed) {
      events.push({ kind: 'exposed', playerId: player.id, position: { ...player.position }, local });
    }
    const hadFlame = !!lanternFields(before).lantern, hasFlame = !!lanternFields(player).lantern;
    if (!hadFlame && hasFlame) events.push({ kind: 'lanternTake', playerId: player.id, position: { ...player.position }, local });
    // Flame placed: the carrier finished a kindle channel (or a ward lit under them) and no longer carries it.
    if (hadFlame && !hasFlame && player.alive && (before.channel?.kind as string | undefined) === 'kindle') {
      events.push({ kind: 'lanternPlace', playerId: player.id, position: { ...player.position }, local });
    }
    const lb = lightFields(before), lp = lightFields(player);
    if (player.role === 'entity' && typeof lp.veil === 'number' && typeof lb.veil === 'number' && lb.veil - lp.veil > 0.0005) {
      const drop = lb.veil - lp.veil;
      events.push({ kind: 'veilBurn', playerId: player.id, position: { ...player.position }, local, drop, rate: drop / Math.max(0.001, (now - prevNow) / 1000) });
    }
    if (player.role === 'entity' && (lp.unveiledUntil ?? 0) > now && !((lb.unveiledUntil ?? 0) > prevNow)) {
      events.push({ kind: 'unveiled', playerId: player.id, position: { ...player.position }, local });
    }
    if (player.role === 'entity' && typeof player.hunger === 'number' && player.hunger >= EVENT_THRESHOLDS.hungerEmpowered
      && (before.hunger ?? 0) < EVENT_THRESHOLDS.hungerEmpowered) {
      events.push({ kind: 'empowered', playerId: player.id, local });
    }
    if (local && typeof player.battery === 'number' && typeof before.battery === 'number') {
      if (before.battery > 0 && player.battery <= 0) events.push({ kind: 'batteryDead' });
      else if (before.battery >= EVENT_THRESHOLDS.batteryLow && player.battery < EVENT_THRESHOLDS.batteryLow) events.push({ kind: 'batteryLow' });
    }
    // Soldiers refresh markedUntil by firing. Only a marked Unseen was caught by a flare/camera.
    if (player.role === 'entity' && player.markedUntil > before.markedUntil && player.markedUntil > 0) {
      events.push(local ? { kind: 'localMarked' } : { kind: 'entityMarked', position: { ...player.position } });
    }
    if (player.revealUntil > before.revealUntil && player.revealUntil > 0) {
      events.push({ kind: 'reveal', position: { ...player.position }, local });
    }
  }
}
