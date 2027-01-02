/**
 * Wave 3 contract: wall-cling + pounce, Purge mode, tools, omens, instant camera, mirrors,
 * sound-sight and the round-end reveal reel. Types and tuning live here so the server, the 3D
 * client and the UI agree. Server is authoritative for every value below; clients only send intent.
 * All times are server ms, distances metres (live, scaled layout), angles radians.
 */
import type { Vec3 } from './protocol.js';

// ---- Tools (Hunt humans pick one in the lobby; Purge soldiers pick a primary weapon instead) ----
export type ToolKind = 'camera' | 'scanner' | 'medkit' | 'battery';
export const TOOL_KINDS: readonly ToolKind[] = ['camera', 'scanner', 'medkit', 'battery'];
export const DEFAULT_TOOL: ToolKind = 'camera';
/** Charges per round. Camera recharges one shot every CAMERA_RECHARGE_MS up to the max. */
export const TOOL_CHARGES: Record<ToolKind, number> = { camera: 3, scanner: 4, medkit: 1, battery: 1 };
export const TOOL_COOLDOWN_MS: Record<ToolKind, number> = { camera: 6000, scanner: 9000, medkit: 0, battery: 0 };
export const CAMERA_RECHARGE_MS = 45_000;
/** Camera flash: cone half-angle and range; an entity in the cone with 2D line of sight is "caught". */
export const CAMERA_CONE = 0.45;
export const CAMERA_RANGE = 14;
/** Caught on camera: entity marked (visible to all humans) for this long, and its veil loses this much. */
export const CAMERA_MARK_MS = 3500;
export const CAMERA_VEIL_BURN = 0.2;
/** Scanner: like the motion scan but also reports a distance band; ignores blackouts. */
export type ScanBand = 'near' | 'mid' | 'far';
export const SCANNER_BANDS: Record<ScanBand, number> = { near: 8, mid: 18, far: Infinity };
/** Med kit: heals self or the nearest downed ally within reach by this amount (revives if downed). */
export const MEDKIT_HEAL = 50;
export const MEDKIT_REACH = 2.2;
/** Spare battery: refills the flashlight to 1 and the next lantern carried by this player burns this much longer. */
export const BATTERY_LANTERN_BONUS_MS = 20_000;

// ---- Wall-cling + pounce (the Unseen, Hunt and Purge) ----
/** Movement itself (leaps, grip, stamina) is in shared/unseenMove.ts. */
/** While clinging the veil regenerates this many times faster and footsteps are silent. */
export const CLING_VEIL_REGEN_MULT = 2;
/** A leap that lands on a human is a pounce. */
export const POUNCE_HIT_RADIUS = 1.1;
export const POUNCE_DAMAGE = 34;
/** Purge: the pounce only bowls them over; the knife does the killing. */
export const PURGE_POUNCE_DAMAGE = 0;
export const PURGE_KNOCKDOWN_MS = 700;
/** A pounced human is knocked down: cannot move for this long and drops a carried lantern. */
export const POUNCE_KNOCKDOWN_MS = 1400;
export const POUNCE_COOLDOWN_MS = 9_000;

export interface ClingState {
  /** Unit vector out of the wall, or (0,-1,0) under a ceiling. */
  normal: Vec3;
  since: number;
}

// ---- Purge: the Unseen's knife, stab, bombs and senses; the soldiers' alarms ----
/** Four clean slashes kill. */
export const PURGE_SLASH_DAMAGE = 30;
export const PURGE_SLASH_COOLDOWN_MS = 800;
/** Wound up loudly, then one blow kills whoever is in front. Nothing is left to feed on. */
export const STAB_WINDUP_MS = 1500;
export const STAB_RANGE = 2.6;
export const STAB_COOLDOWN_MS = 4000;
export const PIPE_BOMBS = 3;
export const BOMB_FUSE_MS = 2600;
export const BOMB_RADIUS = 6.5;
export const BOMB_DAMAGE = 95;
/** Its own bombs hurt it too. */
export const BOMB_SELF_FACTOR = 0.5;
/** Aura sight: only while it keeps still. */
export const SENSE_MS = 3500;
export const SENSE_COOLDOWN_MS = 6000;
export const TRIP_ALARMS = 1;
export const ALARM_REACH = 3;
export const ALARM_SPAN = 14;
export const ALARM_RING_MS = 4000;

// ---- Purge mode: soldiers vs a killable Unseen ----
export type WeaponKind = 'rifle' | 'shotgun' | 'pistol';
export type PrimaryWeapon = Exclude<WeaponKind, 'pistol'>;
export const PRIMARY_WEAPONS: readonly PrimaryWeapon[] = ['rifle', 'shotgun'];
export interface WeaponSpec {
  damage: number;
  pellets: number;
  /** Radians of random spread per pellet (half-angle). */
  spread: number;
  /** Minimum ms between shots. */
  interval: number;
  magazine: number;
  /** Starting reserve rounds; Infinity = unlimited. */
  reserve: number;
  reloadMs: number;
  range: number;
}
export const WEAPONS: Record<WeaponKind, WeaponSpec> = {
  rifle: { damage: 14, pellets: 1, spread: 0.012, interval: 110, magazine: 30, reserve: 90, reloadMs: 2100, range: 60 },
  shotgun: { damage: 9, pellets: 8, spread: 0.085, interval: 800, magazine: 8, reserve: 32, reloadMs: 2600, range: 22 },
  pistol: { damage: 22, pellets: 1, spread: 0.02, interval: 260, magazine: 18, reserve: 72, reloadMs: 1500, range: 40 },
};
/**
 * Unseen health in Purge. It is fragile: one rifleman who keeps it in his sights needs most of a magazine,
 * a squad needs a second. It lives by not being seen and by feeding.
 */
export const PURGE_ENTITY_HEALTH_BASE = 160;
export const PURGE_ENTITY_HEALTH_PER_SOLDIER = 50;
export const purgeEntityHealth = (soldiers: number) => PURGE_ENTITY_HEALTH_BASE + PURGE_ENTITY_HEALTH_PER_SOLDIER * Math.max(1, soldiers);
/** Feeding: hold E on a downed soldier; on completion the Unseen heals and the soldier is out for good. */
export const FEED_MS = 2500;
/** Large enough that a meal pays for the shots taken while feeding, so an unguarded body is a real loss. */
export const FEED_HEAL_FRACTION = 0.35;
/** Every shot is heard: a 'gunfire' noise at the shooter, and the shooter is marked for the Unseen this long. */
export const GUNFIRE_REVEAL_MS = 1200;
/** Lag compensation: the server rewinds the target to the client's view time, at most this far back. */
export const MAX_REWIND_MS = 250;
/** Player hit cylinder for hitscan. */
export const HIT_RADIUS = 0.45;
export const HIT_HEIGHT = 1.9;
/** Purge default round length (shorter and louder than Hunt). */
export const PURGE_ROUND_MS = 240_000;
/** Purge rounds follow one another: time to read the result and pick a weapon. */
export const NEXT_ROUND_MS = 15_000;

export interface WeaponState {
  primary: PrimaryWeapon;
  /** Weapon in hand. */
  equipped: WeaponKind;
  ammo: Partial<Record<WeaponKind, { mag: number; reserve: number }>>;
  /** Reloading until this server time. */
  reloadUntil?: number;
}

// ---- Omens: shared random events (Hunt and Purge), one at a time ----
export type OmenKind = 'flicker' | 'bloodMoon' | 'coldWind' | 'hush' | 'bell';
export const OMEN_KINDS: readonly OmenKind[] = ['flicker', 'bloodMoon', 'coldWind', 'hush', 'bell'];
/** First omen after this long, then a random gap in [min, max]. */
export const OMEN_FIRST_MS = 90_000;
export const OMEN_GAP_MS: [number, number] = [70_000, 120_000];
export const OMEN_DURATION_MS: Record<OmenKind, number> = { flicker: 12_000, bloodMoon: 20_000, coldWind: 20_000, hush: 18_000, bell: 4_000 };
/** What each omen does (server rules; client shows the banner + matching visuals/audio):
 * flicker   – map lights stutter; flashlights drain 0 battery while it lasts (a gift to humans).
 * bloodMoon – the Unseen is exposed twice as easily (exposure and veil burn x2).
 * coldWind  – dropped lanterns gutter 3x faster and carried lanterns flicker (cosmetic).
 * hush      – footstep noises are not emitted (both sides move silently).
 * bell      – tolls once: every human hears the bell from the Unseen's position (one noise at its position). */
export const OMEN_COPY: Record<OmenKind, { title: string; line: string }> = {
  flicker: { title: 'The Lights Stutter', line: 'Power surges. Flashlights cost nothing for a moment.' },
  bloodMoon: { title: 'Blood Moon', line: 'Light burns the Unseen twice as fast.' },
  coldWind: { title: 'Cold Wind', line: 'Dropped lanterns die quickly. Hold on to the flame.' },
  hush: { title: 'The Hush', line: 'No footsteps can be heard.' },
  bell: { title: 'The Bell', line: 'A bell tolls where the Unseen stands.' },
};
export interface OmenState { kind: OmenKind; startedAt: number; endsAt: number }

// ---- Instant camera photo (broadcast so every client can show the polaroid) ----
export interface PhotoEvent {
  id: string;
  byId: string;
  /** Photographer eye position and yaw/pitch at the shot. */
  position: Vec3;
  yaw: number;
  pitch: number;
  /** Server decided the Unseen was in frame; its position at that moment if so. */
  caught: boolean;
  entityPosition?: Vec3;
  at: number;
}

// ---- Round-end reveal reel ----
/** Server samples every player this often during a round (positions rounded to 0.1 m). */
export const REEL_SAMPLE_MS = 1000;
export interface ReelTrack { id: string; name: string; role: 'human' | 'entity'; /** Flattened [t, x, z, flags] where t = seconds since round start and flags bit0 alive, bit1 clinging, bit2 lantern. */ samples: number[] }
export type ReelMomentKind = 'nearMiss' | 'down' | 'ward' | 'snuff' | 'photo' | 'bind' | 'feed' | 'kill' | 'mimic' | 'pounce' | 'slam';
export interface ReelMoment { t: number; kind: ReelMomentKind; text: string; position: { x: number; z: number }; playerId?: string }
export interface RoundReel {
  mapId: string;
  durationSec: number;
  winner: 'humans' | 'entity' | 'none';
  tracks: ReelTrack[];
  /** Highlights, at most 12, chronological. nearMiss = a human within 3 m of the Unseen without it being exposed. */
  moments: ReelMoment[];
}

// ---- Mirrors (map data; client-only effect: a mirror shows the Unseen as a solid shape) ----
export interface MapMirror { id: string; position: Vec3; /** Facing of the glass, like MapLabel. */ facing: 'north' | 'south' | 'east' | 'west'; width: number; height: number }
