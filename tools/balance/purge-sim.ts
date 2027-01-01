// OUT OF DATE: models Purge as released in 3e668e7 (timed wall-cling, pounce damage, revives). Since then the Unseen
// climbs freely on stamina, nobody is revived and its health is lower. Run it from that commit, or re-model it first.
/**
 * Purge balance model: a fast, seeded, headless simulation of soldiers vs the Unseen.
 *
 *   npx tsx tools/balance/purge-sim.ts                          win table, sizes 2-7, mid skill
 *   npx tsx tools/balance/purge-sim.ts --preset before          the same with the pre-tuning constants
 *   npx tsx tools/balance/purge-sim.ts --mode duel              time-to-kill of a pair under sustained fire
 *   options: --rounds 60 (per map) --sizes 3,5 --skill low|mid|high --unseen low|mid|high
 *            --loadout mixed|rifle|shotgun --style normal|hide|brawl --seed 1 --jobs 9 --map research-facility
 *            --set rifle.damage=12,hpPer=140,feedHeal=0.2 (see TUNING) --assume aim=1.2,sight=0.8 (see ASSUME)
 *
 * It uses the real scaled maps, weapon/ammo/ray/pounce/flashlight/hunger rules and constants. What is
 * invented is the people: every human assumption is in SKILLS, ASSUME or a commented line below.
 * Not modelled: omens, decoys, mimic, disturb, ambush, jumping, props, mirrors, latency, voice.
 * The Unseen is assumed to know roughly where soldiers are (torches, footsteps, gunfire).
 * The result is a model for comparing constants, not a playtest.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ATTACK_COOLDOWN_MS, ATTACK_RANGE, BLACKOUT_COOLDOWN_MS, BLACKOUT_MS, BLACKOUT_RADIUS, EXPOSE_MS, FLASHLIGHT_RANGE,
  FOCUS_HALF_ANGLE, FOCUS_RANGE, HUNGER_BURST_MS, HUNGER_RANGE, REVIVE_CHANNEL_MS, REVIVE_HEALTH_FRACTION, REVIVE_RANGE,
  attackDamage, entitySpeedMultiplier, inFlashlightCone, lineOfSightClear, stepFlashlight, stepHunger, toggleFlashlight,
  type FlashlightState,
} from '../../shared/features.js';
import { MAP_IDS, getMap } from '../../shared/maps/registry.js';
import { planRoundSpawns, pointBlocked, pointInBounds } from '../../shared/maps/mapRules.js';
import type { GrayboxMap } from '../../shared/maps/types.js';
import {
  CLING_COOLDOWN_MS, CLING_HEIGHT, CLING_MAX_MS, CLING_REACH, FEED_HEAL_FRACTION, FEED_MS, 
  POUNCE_COOLDOWN_MS, POUNCE_DAMAGE, POUNCE_HIT_RADIUS, POUNCE_KNOCKDOWN_MS, POUNCE_SPEED, PURGE_ENTITY_HEALTH_BASE,
  PURGE_ENTITY_HEALTH_PER_SOLDIER, PURGE_ROUND_MS, WEAPONS, type PrimaryWeapon, type WeaponKind, type WeaponState,
} from '../../shared/wave3.js';
import {
  EYE_HEIGHT, FEED_RANGE, clingFace, createWeaponState, damageAt, finishReload, firstTouched, hashSeed, mulberry32, pelletDirections,
  pounceEnd, startReload, swapWeapon, tracePellet, tryFire,
} from '../../shared/wave3Rules.js';

// ---- Tunable game constants (weapon fields are set on WEAPONS directly, e.g. rifle.damage) ----
const TUNING = {
  hpBase: PURGE_ENTITY_HEALTH_BASE, hpPer: PURGE_ENTITY_HEALTH_PER_SOLDIER, feedMs: FEED_MS, feedHeal: FEED_HEAL_FRACTION,
  pounceDamage: POUNCE_DAMAGE, pounceCooldown: POUNCE_COOLDOWN_MS, knockdown: POUNCE_KNOCKDOWN_MS, roundMs: PURGE_ROUND_MS,
  clingReach: CLING_REACH,
};
/** Constants as they were before tuning (commit 0c6ada1). */
const BEFORE = 'rifle.damage=14,rifle.reserve=90,rifle.spread=0.012,shotgun.damage=9,shotgun.reserve=24,shotgun.spread=0.085,pistol.damage=22,hpBase=250,hpPer=160,feedMs=3000,feedHeal=0.22,pounceDamage=34,pounceCooldown=9000,knockdown=1400,roundMs=480000,clingReach=0.8';

// ---- Assumptions about people ----
type Skill = 'low' | 'mid' | 'high';
interface SkillSpec {
  /** ms from noticing to first shot / action. */ react: number;
  /** Wandering aim error (rad, 1 sigma per axis). */ aim: number;
  /** Seconds of tracking lag behind a moving target. */ lag: number;
  /** Max turn speed (rad/s). */ turn: number;
  /** Multiplier on noticing the haze. */ sight: number;
  /** Metres a soldier drifts from the squad. */ stray: number;
  /** Unseen: fraction of max health lost in one attack before it breaks off. */ nerve: number;
  /** Unseen: pounce aim error (rad). */ leap: number;
  /** Unseen: seconds of hiding between attacks (min, max). */ rest: [number, number];
}
const SKILLS: Record<Skill, SkillSpec> = {
  low: { react: 520, aim: 0.09, lag: 0.22, turn: 4, sight: 0.65, stray: 8, nerve: 0.24, leap: 0.17, rest: [14, 30] },
  mid: { react: 360, aim: 0.062, lag: 0.16, turn: 6, sight: 1, stray: 5.5, nerve: 0.15, leap: 0.1, rest: [12, 26] },
  high: { react: 250, aim: 0.035, lag: 0.1, turn: 9, sight: 1.5, stray: 4, nerve: 0.1, leap: 0.06, rest: [10, 22] },
};
/** Global multipliers for sensitivity runs. */
const ASSUME = { aim: 1, sight: 1, rest: 1, nerve: 1, stray: 1,
  /** Chance that a squad of 5+ splits into two fire teams that patrol apart and run to each other's gunfire. */ split: 0.5 };

const DT = 50;
type Flat = { x: number; z: number };
const TAU = Math.PI * 2;
const wrap = (a: number) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
const dist = (a: Flat, b: Flat) => Math.hypot(a.x - b.x, a.z - b.z);
const yawTo = (a: Flat, b: Flat) => Math.atan2(-(b.x - a.x), -(b.z - a.z));

// ---- Navigation and sight on a 1 m grid (lazily cached per map) ----
class Nav {
  readonly w: number; readonly h: number; readonly free: number[] = [];
  readonly open: Uint8Array;
  /** 8 neighbours per cell, -1 padded; the first 4 cost 5, the diagonals 7. */
  private links: Int16Array;
  private fields = new Map<number, { next: Int16Array; d: Float32Array }>();
  private sight: Uint8Array;
  readonly walls: number[] = [];
  /** A sparse subset of open cells (every 3 m) used as destinations, to keep the path cache small. */
  readonly spots: number[] = [];
  constructor(readonly map: GrayboxMap, reach: number) {
    this.w = Math.floor(map.bounds.maxX - map.bounds.minX); this.h = Math.floor(map.bounds.maxZ - map.bounds.minZ);
    const n = this.w * this.h;
    this.open = new Uint8Array(n); this.sight = new Uint8Array(n * n);
    for (let i = 0; i < n; i++) { const p = this.at(i); this.open[i] = pointInBounds(map, p.x, p.z) && !pointBlocked(map, p.x, p.z) ? 1 : 0; }
    this.links = new Int16Array(n * 8).fill(-1);
    const steps = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    for (let c = 0; c < n; c++) {
      if (!this.open[c]) continue;
      const cx = c % this.w, cz = Math.floor(c / this.w);
      steps.forEach(([dx, dz], i) => {
        const x = cx + dx, z = cz + dz; if (x < 0 || z < 0 || x >= this.w || z >= this.h || !this.open[z * this.w + x]) return;
        if (i > 3 && (!this.open[cz * this.w + x] || !this.open[z * this.w + cx])) return;
        this.links[c * 8 + i] = z * this.w + x;
      });
    }
    // Keep only the region connected to the first spawn.
    const seed = this.cell(map.spawns[0].position);
    const d = this.field(seed).d;
    for (let i = 0; i < n; i++) { if (d[i] === Infinity) this.open[i] = 0; else this.free.push(i); }
    this.fields.clear();
    for (const i of this.free) { const p = this.at(i); if (clingFace(map, p.x, p.z, reach)) this.walls.push(i); if (i % this.w % 3 === 0 && Math.floor(i / this.w) % 3 === 0) this.spots.push(i); }
  }
  at(i: number): Flat { return { x: this.map.bounds.minX + (i % this.w) + 0.5, z: this.map.bounds.minZ + Math.floor(i / this.w) + 0.5 }; }
  /** Nearest open cell to a point. */
  cell(p: Flat): number {
    const cx = Math.max(0, Math.min(this.w - 1, Math.floor(p.x - this.map.bounds.minX))), cz = Math.max(0, Math.min(this.h - 1, Math.floor(p.z - this.map.bounds.minZ)));
    const c = cz * this.w + cx;
    if (this.open[c]) return c;
    let best = c, bd = Infinity;
    for (let r = 1; r < 6 && bd === Infinity; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const x = cx + dx, z = cz + dz; if (x < 0 || z < 0 || x >= this.w || z >= this.h) continue;
      const i = z * this.w + x; if (!this.open[i]) continue;
      const e = dist(this.at(i), p); if (e < bd) { bd = e; best = i; }
    }
    return best;
  }
  /** Shortest paths to a goal: next cell and distance from everywhere (Dijkstra with buckets, costs 5 and 7). */
  field(goal: number) {
    let f = this.fields.get(goal); if (f) return f;
    const n = this.w * this.h; f = { next: new Int16Array(n).fill(-1), d: new Float32Array(n) };
    const { next, d: far } = f, near = this.links, d = new Int32Array(n).fill(1e9);
    d[goal] = 0; next[goal] = goal;
    const buckets: number[][] = [[goal], [], [], [], [], [], [], []];
    for (let cost = 0, idle = 0; idle < 8; cost++) {
      const b = buckets[cost & 7]; if (!b.length) { idle++; continue; } idle = 0;
      for (const c of b) {
        if (d[c] !== cost) continue;
        for (let i = 0; i < 8; i++) { const to = near[c * 8 + i], nd = cost + (i < 4 ? 5 : 7); if (to >= 0 && nd < d[to]) { d[to] = nd; next[to] = c; buckets[nd & 7].push(to); } }
      }
      b.length = 0;
    }
    for (let i = 0; i < n; i++) far[i] = d[i] === 1e9 ? Infinity : d[i] / 5;
    this.fields.set(goal, f); return f;
  }
  /** A destination cell for going towards p: exact when close, snapped to a 3 m grid when far. */
  toward(from: Flat, p: Flat): number {
    if (dist(from, p) < 7) return this.cell(p);
    const r = 3, x = this.map.bounds.minX, z = this.map.bounds.minZ;
    return this.cell({ x: x + (Math.floor((p.x - x) / r) + 0.5) * r, z: z + (Math.floor((p.z - z) / r) + 0.5) * r });
  }
  pathDist(a: Flat, b: Flat) { return this.field(this.toward(a, b)).d[this.cell(a)]; }
  /** Can a standing person at a see the body of someone at b? Uses the real shot ray (over low cover). */
  sees(a: Flat, b: Flat): boolean {
    const n = this.w * this.h, i = this.cell(a), j = this.cell(b);
    if (i === j) return true;
    const k = Math.min(i, j) * n + Math.max(i, j); let v = this.sight[k];
    if (!v) {
      const p = this.at(i), q = this.at(j), l = dist(p, q);
      const dir = { x: (q.x - p.x) / l, y: 0, z: (q.z - p.z) / l };
      v = tracePellet(this.map, { x: p.x, y: 1.45, z: p.z }, dir, l, []).distance >= l - 0.01 ? 1 : 2;
      this.sight[k] = v;
    }
    return v === 1;
  }
}
const navs = new Map<string, Nav>();
function navFor(id: string) { let n = navs.get(id); if (!n) { n = new Nav(getMap(id), TUNING.clingReach); navs.set(id, n); } return n; }

// ---- People ----
interface Soldier {
  id: number; x: number; z: number; yaw: number; pitch: number; hp: number; alive: boolean; out: boolean; knocked: number;
  weapon: WeaponState; lastShot: number; nextShot: number; light: FlashlightState; lightOn: boolean; focus: boolean;
  tracking: boolean; readyAt: number; seen?: { x: number; y: number; z: number; t: number }; lastHit: number; team: number;
  alert?: { x: number; z: number; t: number }; ex: number; ey: number; look: number; lookUntil: number;
  revive?: { target: Soldier; until: number }; offX: number; offZ: number; offUntil: number; strafe: number; strafeUntil: number;
  hits: number; shots: number; dmg: number;
}
type Plan = 'stalk' | 'wall' | 'cling' | 'pounce' | 'melee' | 'flee' | 'feed';
interface Unseen {
  x: number; y: number; z: number; hp: number; max: number; exposed: number; hunger: number; burst: number; plan: Plan; target?: Soldier;
  attackAt: number; pounceAt: number; clingAt: number; blackoutAt: number; ready: number; engaged: number; engageHp: number; planAt: number;
  goal?: number; actAt: number; leap?: { from: Flat; to: Flat; start: number; end: number }; feedUntil: number; feedHp: number; moving: boolean; thinkAt: number; spin: number;
}
export interface Round {
  humans: boolean; end: 'kill' | 'wipe' | 'time'; sec: number; under: number; downs: number; revives: number; feeds: number; pounces: number; slashes: number;
  shots: Record<WeaponKind, number>; hits: Record<WeaponKind, number>; dmg: Record<WeaponKind, number>; dry: number; perSoldier: { w: PrimaryWeapon; dmg: number }[];
}

/** How quickly someone notices the Unseen (events per second) given it is in view with a clear line. */
function noticeRate(d: number, exposed: boolean, moving: boolean, clinging: boolean, skill: SkillSpec) {
  if (exposed) return 9 * Math.min(1, 24 / d);
  // The haze: obvious at arm's length, a guess at 8 m, nothing past 16 m.
  if (d > 16) return 0;
  return skill.sight * ASSUME.sight * 2.6 * Math.min(1, (3 / d) ** 2) * (moving ? 1 : 0.35) * (clinging ? 0.6 : 1);
}

const click: Record<WeaponKind, number> = { rifle: 0, shotgun: 70, pistol: 90 };

function aimStep(s: Soldier, p: { x: number; y: number; z: number }, sk: SkillSpec, rng: () => number, moving: boolean) {
  const dt = DT / 1000, d = Math.max(0.5, dist(s, p));
  const ty = yawTo(s, p), tp = Math.atan2(p.y + 1.05 - EYE_HEIGHT, d);
  const step = (e: number) => { const v = e * Math.min(1, dt / sk.lag); const m = sk.turn * dt; return Math.max(-m, Math.min(m, v)); };
  const err = wrap(ty - s.yaw);
  s.yaw = wrap(s.yaw + step(err)); s.pitch += step(tp - s.pitch);
  // Ornstein-Uhlenbeck wander, about a third of a second of memory.
  const g = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(TAU * rng());
  const k = dt / 0.35, sig = sk.aim * ASSUME.aim * (moving ? 1.2 : 1) * Math.sqrt(2 * k);
  s.ex += -s.ex * k + g() * sig; s.ey += -s.ey * k + g() * sig * 0.7;
  return Math.abs(err);
}

function newSoldier(id: number, p: Flat, yaw: number, primary: PrimaryWeapon, hp: number): Soldier {
  return { id, x: p.x, z: p.z, yaw, pitch: 0, hp, alive: true, out: false, knocked: 0, weapon: createWeaponState(primary), lastShot: -1e9, nextShot: 0,
    light: { wanted: true, battery: 1 }, lightOn: true, focus: false, tracking: false, readyAt: 0, lastHit: -1e9, team: 0, ex: 0, ey: 0, look: yaw, lookUntil: 0,
    offX: 0, offZ: 0, offUntil: 0, strafe: 1, strafeUntil: 0, hits: 0, shots: 0, dmg: 0 };
}

/** Pull the trigger as often as the weapon and a finger allow during this step. */
function shoot(s: Soldier, u: Unseen, map: GrayboxMap, t: number, rng: () => number, tally: Pick<Round, 'shots' | 'hits' | 'dmg'>) {
  const kind = s.weapon.equipped, spec = WEAPONS[kind];
  s.nextShot = Math.max(s.nextShot, t);
  while (s.nextShot < t + DT && u.hp > 0) {
    const at = s.nextShot, refusal = tryFire(s.weapon, kind, at, s.lastShot);
    if (refusal === 'tooSoon') { s.nextShot = s.lastShot + spec.interval; continue; }
    if (refusal) return;
    s.lastShot = at; s.nextShot = at + spec.interval + click[kind] * (0.5 + rng());
    let dealt = 0;
    for (const dir of pelletDirections(s.yaw + s.ex, s.pitch + s.ey, spec, rng)) {
      const r = tracePellet(map, { x: s.x, y: EYE_HEIGHT, z: s.z }, dir, spec.range, [{ id: 'u', base: { x: u.x, y: u.y, z: u.z } }]);
      if (r.targetId) dealt += damageAt(spec, r.distance);
    }
    dealt = Math.round(dealt); tally.shots[kind]++; s.shots++;
    if (dealt > 0) { tally.hits[kind]++; tally.dmg[kind] += Math.min(u.hp, dealt); s.dmg += Math.min(u.hp, dealt); s.hits++; u.hp -= dealt; s.lastHit = t; }
  }
}

function manageWeapon(s: Soldier, t: number, contact: number | undefined) {
  const w = s.weapon; finishReload(w, t);
  if (w.reloadUntil !== undefined) return;
  const primary = w.ammo[w.primary]!, inHand = w.ammo[w.equipped]!;
  const primaryDry = primary.mag === 0 && primary.reserve === 0;
  if (w.equipped === 'pistol') {
    if (!primaryDry && (contact === undefined || (w.primary === 'shotgun' ? contact < 9 && primary.mag > 0 : primary.mag > 0))) { swapWeapon(w, t); s.nextShot = t + 350; return; }
    if (inHand.mag === 0 || (contact === undefined && inHand.mag < 8)) startReload(w, t);
    return;
  }
  if (primaryDry) { swapWeapon(w, t); s.nextShot = t + 350; return; }
  // Shotgun out of its reach: use the sidearm.
  if (w.primary === 'shotgun' && contact !== undefined && contact > 14) { swapWeapon(w, t); s.nextShot = t + 350; return; }
  if (primary.mag === 0) {
    // Unseen on top of you with an empty gun: draw the pistol instead of reloading.
    if (contact !== undefined && contact < 7 && w.ammo.pistol!.mag > 0) { swapWeapon(w, t); s.nextShot = t + 350; } else startReload(w, t);
  } else if (contact === undefined && primary.mag <= WEAPONS[w.primary].magazine * 0.6) startReload(w, t);
}

export function simulate(mapId: string, size: number, skill: Skill, uSkill: Skill, loadout: string, style: string, seed: number): Round {
  const rng = mulberry32(seed), nav = navFor(mapId), map = nav.map, sk = SKILLS[skill], uk = SKILLS[uSkill];
  const HP = 100, max = TUNING.hpBase + TUNING.hpPer * size, dt = DT / 1000;
  const plan = planRoundSpawns(map, Array.from({ length: size + 1 }, (_, i) => ({ role: (i ? 'human' : 'entity') as 'human' | 'entity', i })))!;
  const men: Soldier[] = []; let start: Flat = { x: 0, z: 0 };
  const flip = Math.floor(rng() * 2);
  for (const { player, spawn: sp } of plan) {
    if (!player.i) { start = sp.position; continue; }
    const primary: PrimaryWeapon = loadout === 'mixed' ? ((player.i + flip) % 2 ? 'rifle' : 'shotgun') : loadout as PrimaryWeapon;
    men.push(newSoldier(player.i, sp.position, sp.facing, primary, HP));
  }
  const u: Unseen = { x: start.x, y: 0, z: start.z, hp: max, max, exposed: -1, hunger: 0, burst: 0, plan: 'stalk', attackAt: 0, pounceAt: 0, clingAt: 0,
    blackoutAt: 0, ready: 8000 + rng() * 10000, engaged: 0, engageHp: max, planAt: 0, actAt: 0, feedUntil: 0, feedHp: 0, moving: false, thinkAt: 0, spin: 1 };
  const out: Round = { humans: false, end: 'time', sec: 0, under: 0, downs: 0, revives: 0, feeds: 0, pounces: 0, slashes: 0,
    shots: { rifle: 0, shotgun: 0, pistol: 0 }, hits: { rifle: 0, shotgun: 0, pistol: 0 }, dmg: { rifle: 0, shotgun: 0, pistol: 0 }, dry: 0, perSoldier: [] };
  const blackouts: { id: string; position: { x: number; y: number; z: number }; radius: number; until: number }[] = [];
  const patrols = [0, 1].map(() => nav.spots[Math.floor(rng() * nav.spots.length)]);
  if (size >= 5 && rng() < ASSUME.split) men.forEach((s, i) => { s.team = i % 2; });
  const pick = (a: number, b: number) => a + rng() * (b - a);

  const go = (p: Flat, goal: number, speed: number) => {
    let left = speed * dt; const f = nav.field(goal);
    while (left > 1e-6) {
      const c = nav.cell(p); if (c === goal) return false;
      const n = f.next[c]; if (n < 0) return false;
      const q = nav.at(n), d = dist(p, q);
      if (d < 0.05) { p.x = q.x; p.z = q.z; const n2 = f.next[n]; const q2 = nav.at(n2); const d2 = dist(p, q2) || 1; const m = Math.min(left, d2); p.x += (q2.x - p.x) / d2 * m; p.z += (q2.z - p.z) / d2 * m; return true; }
      const m = Math.min(left, d); p.x += (q.x - p.x) / d * m; p.z += (q.z - p.z) / d * m; left -= m;
    }
    return true;
  };
  const slide = (p: Flat, dx: number, dz: number) => {
    if (pointInBounds(map, p.x + dx, p.z) && !pointBlocked(map, p.x + dx, p.z)) p.x += dx;
    if (pointInBounds(map, p.x, p.z + dz) && !pointBlocked(map, p.x, p.z + dz)) p.z += dz;
  };
  const hurt = (s: Soldier, dmg: number, t: number) => {
    s.hp -= dmg; s.revive = undefined;
    if (s.hp <= 0) { s.alive = false; s.hp = 0; s.tracking = false; s.lightOn = false; s.weapon.reloadUntil = undefined; out.downs++; }
    // Being hit (or watching a mate get hit) gives the position away.
    for (const o of men) if (o.alive && (o === s || (dist(o, s) < 14 && nav.sees(o, s)))) o.alert = { x: u.x, z: u.z, t: t + (o === s ? 0 : sk.react * 0.5) };
  };
  const cancelLeap = () => { u.leap = undefined; u.y = 0; };
  const flee = (t: number) => {
    u.plan = 'flee'; u.planAt = t; u.goal = undefined; u.y = 0;
    const caution = u.hp < u.max * 0.3 ? 1.4 : 1;
    u.ready = t + pick(uk.rest[0], uk.rest[1]) * 1000 * ASSUME.rest * caution * (style === 'brawl' ? 0.4 : 1);
  };

  let t = 0;
  for (; t < TUNING.roundMs; t += DT) {
    const alive = men.filter(s => s.alive);
    if (!alive.length) { out.end = 'wipe'; break; }

    // -- lights and exposure (server rules) --
    let exposedNow = false;
    for (const s of men) {
      const dark = blackouts.some(b => b.until > t && dist(b.position, s) <= b.radius);
      if (s.alive && !s.light.wanted && s.light.battery > 0.6) toggleFlashlight(s.light);
      s.lightOn = stepFlashlight(s.light, dt, dark, s.alive, s.focus, 'dark');
      if (!s.lightOn) continue;
      const cone = inFlashlightCone(s, s.yaw, u) || (s.focus && inFlashlightCone(s, s.yaw, u, FOCUS_RANGE, FOCUS_HALF_ANGLE));
      if (cone && dist(s, u) <= FOCUS_RANGE && lineOfSightClear(map, s, u)) exposedNow = true;
    }
    if (exposedNow) u.exposed = t + EXPOSE_MS;
    const exposed = u.exposed > t;
    u.hunger = stepHunger(u.hunger, dt, { nearHuman: alive.some(s => dist(s, u) <= HUNGER_RANGE), exposed, marked: false, revealed: false });

    // -- soldiers --
    const leaders = [0, 1].map(k => alive.find(s => s.team === k));
    leaders.forEach((l, k) => {
      if (!l || dist(l, nav.at(patrols[k])) >= 2.5) return;
      for (let i = 0; i < 8; i++) { patrols[k] = nav.spots[Math.floor(rng() * nav.spots.length)]; const d = dist(l, nav.at(patrols[k])); if (d > 14 && d < 45) break; }
    });
    // A team worn down to one rejoins the other.
    for (const k of [0, 1]) if (alive.filter(s => s.team === k).length === 1 && alive.length > 1) alive.forEach(s => { s.team = 1 - k; });
    let firing = 0;
    for (const s of alive) {
      const leader = leaders[s.team] ?? s, patrol = patrols[s.team];
      const d = dist(s, u), off = Math.abs(wrap(yawTo(s, u) - s.yaw));
      const inView = off < 0.85 && nav.sees(s, u);
      const clinging = u.plan === 'cling';
      if (s.tracking) {
        const fade = exposed ? 0 : 0.14 * (d / 4) ** 2 / (sk.sight * ASSUME.sight) * (t - s.lastHit < 500 ? 0.4 : 1);
        if (inView && rng() > fade * dt) s.seen = { x: u.x, y: u.y, z: u.z, t };
        else if (!inView && s.seen && t - s.seen.t < 350 && nav.sees(s, u)) { /* still turning after it */ }
        else s.tracking = false;
      } else if (inView) {
        // A torch flicker (within 12 m) or a fresh callout makes people look harder.
        const primed = s.alert && t >= s.alert.t && t - s.alert.t < 3500 ? 3 : d < 12 && s.lightOn ? 1.3 : 1;
        if (rng() < noticeRate(d, exposed, u.moving, clinging, sk) * primed * dt) {
          s.tracking = true; s.seen = { x: u.x, y: u.y, z: u.z, t }; s.readyAt = t + sk.react * pick(0.75, 1.35) * (primed === 3 ? 0.7 : 1);
          // Callout: mates turn to where it was.
          for (const o of alive) if (o !== s && !o.tracking && dist(o, s) < 22) o.alert = { x: u.x + pick(-1.5, 1.5), z: u.z + pick(-1.5, 1.5), t: t + 500 + rng() * 500 };
        }
      }
      const suppress = !s.tracking && s.seen && t - s.seen.t < 500 && t > s.readyAt;
      const contact = s.tracking || suppress ? dist(s, s.seen!) : undefined;
      manageWeapon(s, t, contact);
      const spec = WEAPONS[s.weapon.equipped];
      s.focus = s.tracking && d > FLASHLIGHT_RANGE * 0.9 && d < FOCUS_RANGE && s.light.battery > 0.2 && skill !== 'low';

      let moving = false;
      if (contact !== undefined) {
        const err = aimStep(s, s.seen!, sk, rng, true);
        if (t >= s.readyAt && err < 0.16 && contact < spec.range * 0.85) { shoot(s, u, map, t, rng, out); firing++; }
        if (u.hp <= 0) break;
      } else {
        const alert = s.alert && t >= s.alert.t && t - s.alert.t < 3500 ? s.alert : undefined;
        if (alert) aimStep(s, { x: alert.x, y: 0, z: alert.z }, sk, rng, true);
        else {
          if (t > s.lookUntil) { s.lookUntil = t + pick(900, 2600); s.look = rng() < 0.28 ? pick(-Math.PI, Math.PI) : pick(-0.9, 0.9); }
          const heading = s.look + (dist(s, nav.at(patrol)) > 0.5 ? yawTo(s, nav.at(nav.field(patrol).next[nav.cell(s)] ?? patrol)) : s.yaw);
          s.yaw = wrap(s.yaw + Math.max(-2.6 * dt, Math.min(2.6 * dt, wrap(heading - s.yaw)))); s.pitch *= 0.9;
        }
      }
      if (t < s.knocked) continue;

      // Revive: finish it unless the Unseen is right here.
      if (s.revive) {
        const m = s.revive.target;
        if (m.alive || m.out || (s.tracking && d < 7)) s.revive = undefined;
        else { if (t >= s.revive.until) { m.alive = true; m.hp = Math.round(HP * REVIVE_HEALTH_FRACTION); m.knocked = 0; m.light.wanted = true; m.readyAt = t; m.yaw = s.yaw; m.seen = undefined; s.revive = undefined; out.revives++; } continue; }
      }
      const hurtMate = men.filter(m => !m.alive && !m.out && !alive.some(o => o !== s && o.revive?.target === m)).sort((a, b) => dist(a, s) - dist(b, s))[0];
      if (s.tracking) {
        // Fight: back off when it is close, close in when it is far, strafe otherwise.
        const want = s.weapon.primary === 'shotgun' ? 6 : 10, f = yawTo(s, u);
        if (t > s.strafeUntil) { s.strafe = rng() < 0.5 ? -1 : 1; s.strafeUntil = t + pick(500, 1300); }
        const along = d < want * 0.6 ? -1 : d > want * 1.4 ? 1 : 0, v = 3.8 * dt;
        const fx = -Math.sin(f), fz = -Math.cos(f), rx = Math.cos(f), rz = -Math.sin(f), n = along ? 0.75 : 0.6;
        slide(s, (fx * along * n + rx * s.strafe * 0.5) * v, (fz * along * n + rz * s.strafe * 0.5) * v); moving = true;
      } else if (hurtMate && (nav.pathDist(s, hurtMate) < 45)) {
        const near = dist(s, hurtMate) < REVIVE_RANGE * 0.9;
        const closest = !alive.some(o => o !== s && !o.tracking && dist(o, hurtMate) < dist(s, hurtMate));
        if (near && closest) s.revive = { target: hurtMate, until: t + REVIVE_CHANNEL_MS };
        else if (closest || dist(s, hurtMate) > 4) moving = go(s, nav.toward(s, hurtMate), 5.4);
      } else if (s.alert && t >= s.alert.t && t - s.alert.t < 3000 && dist(s, s.alert) > 9) moving = go(s, nav.toward(s, s.alert), 5.4);
      else if (s === leader) moving = go(s, patrol, 3.4);
      else {
        if (t > s.offUntil) { s.offUntil = t + pick(4000, 11000); const a = rng() * TAU, r = sk.stray * ASSUME.stray * Math.sqrt(rng()) * (rng() < 0.12 ? 2.2 : 1); s.offX = Math.cos(a) * r; s.offZ = Math.sin(a) * r; }
        const g = { x: leader.x + s.offX, z: leader.z + s.offZ }, dd = dist(s, g);
        if (dd > 1.2) moving = go(s, nav.toward(s, g), dd > 8 ? 5.4 : 3.8);
      }
      void moving;
    }
    if (firing) out.under += dt;
    if (u.hp <= 0) { out.end = 'kill'; out.humans = true; break; }

    // -- the Unseen --
    const live = men.filter(s => s.alive);
    const speed = 6.7 * entitySpeedMultiplier(t, u.exposed, u.burst);
    const px = u.x, pz = u.z;
    const trackers = live.filter(s => s.tracking).length;
    const lost = (u.engageHp - u.hp) / u.max;
    const slash = () => {
      if (t < u.attackAt) return;
      const reach = live.filter(s => s.alive && dist(s, u) < ATTACK_RANGE * 0.95); if (!reach.length) return;
      u.attackAt = t + ATTACK_COOLDOWN_MS + pick(20, uk.react * 0.6);
      const hungry = u.hunger >= 1, dmg = attackDamage(hungry, false);
      for (const s of reach) hurt(s, dmg, t);
      if (hungry) { u.hunger = 0; u.burst = t + HUNGER_BURST_MS; }
      out.slashes++;
    };
    const blackout = () => {
      if (t < u.blackoutAt || uSkill === 'low' || rng() > 0.7) return;
      u.blackoutAt = t + BLACKOUT_COOLDOWN_MS; blackouts.length = 0; blackouts.push({ id: 'b', position: { x: u.x, y: 0, z: u.z }, radius: BLACKOUT_RADIUS, until: t + BLACKOUT_MS });
    };
    /** Is this spot in front of anyone's eyes? */
    const watched = (p: Flat) => live.some(s => Math.abs(wrap(yawTo(s, p) - s.yaw)) < 0.85 && dist(s, p) < 16 && nav.sees(s, p));
    const engage = () => { u.engaged = t; u.engageHp = u.hp; };
    /** A body nobody is guarding. */
    const meal = () => {
      const safe = { low: 5, mid: 8, high: 9 }[uSkill];
      return men.filter(m => !m.alive && !m.out && !live.some(s => dist(s, m) < safe && nav.sees(s, m))).sort((a, b) => dist(a, u) - dist(b, u))[0];
    };

    /** Is a meal worth it under fire? Expected damage over the channel against the health gained. */
    const worthIt = (m: Soldier) => {
      const guns = live.filter(s => s.alive && dist(s, m) < 16 && nav.sees(s, m)).length;
      const expected = guns * 45 * WEAPONS.rifle.damage / 14 * (TUNING.feedMs / 1000 + 0.4);
      return uSkill !== 'low' && expected < TUNING.feedHeal * u.max * 0.8 && u.hp - expected > u.max * 0.12;
    };
    switch (u.plan) {
      case 'stalk': {
        if (style === 'hide') { // Never fights: keeps away from everyone for the whole round.
          const near = live.slice().sort((a, b) => dist(a, u) - dist(b, u))[0];
          if (dist(near, u) < 16) flee(t);
          break;
        }
        if (t >= u.thinkAt) {
          u.thinkAt = t + 400;
          const food = meal() ?? men.find(m => !m.alive && !m.out && dist(m, u) < 15 && worthIt(m));
          if (food && (!trackers || worthIt(food)) && nav.pathDist(u, food) < 40) { u.target = food; u.plan = 'feed'; u.feedUntil = 0; engage(); break; }
          // Prefer the soldier with the fewest friends around and the least health.
          const guards = (s: Soldier) => live.filter(o => o !== s && dist(o, s) < 8 && nav.sees(o, s)).length;
          u.target = live.slice().sort((a, b) => (guards(a) * 5 + a.hp / 25 + dist(a, u) / 8) - (guards(b) * 5 + b.hp / 25 + dist(b, u) / 8))[0];
          const g = guards(u.target), waited = (t - u.ready) / 1000;
          // Patience: takes a lone target at once, a covered one only after waiting.
          if (t >= u.ready && waited >= g * (style === 'brawl' ? 0 : 5) && trackers === 0 && (uSkill === 'low' || !watched(u) || waited > 25)) { u.plan = 'wall'; u.planAt = t; u.goal = undefined; engage(); break; }
        }
        if (trackers) { flee(t); u.ready = Math.min(u.ready, t + 6000); break; }
        // Shadow the squad from 13-20 m, keeping out of sight when possible.
        const near = u.target?.alive ? dist(u.target, u) : 99;
        if (near > 18) go(u, nav.toward(u, u.target!), 5.8); else if (near < 11) { flee(t); u.ready = Math.min(u.ready, t + 3000); }
        break;
      }
      case 'wall': { // Approach: find a wall within leaping distance, else simply rush.
        const v = u.target!; if (!v.alive) { u.plan = 'stalk'; break; }
        // Caught in the open on the way in: only a careless Unseen keeps coming.
        if (lost > uk.nerve * ASSUME.nerve || (uSkill !== 'low' && style !== 'brawl' && trackers && dist(v, u) > 5)) { flee(t); u.ready = Math.min(u.ready, t + 7000); break; }
        const canPounce = t >= u.pounceAt && t >= u.clingAt && t - u.planAt < 9000;
        if (dist(v, u) < 3.2 || !canPounce) { u.plan = 'melee'; engage(); blackout(); break; }
        if (t >= u.thinkAt) {
          u.thinkAt = t + 350; let bd = Infinity; u.goal = undefined;
          for (const c of nav.walls) { const p = nav.at(c), dv = dist(p, v); if (dv < 2.5 || dv > 6.5 || !nav.sees(p, v)) continue; const cost = dist(p, u) + dv * 0.5 + (uSkill !== 'low' && watched(p) ? 8 : 0); if (cost < bd) { bd = cost; u.goal = c; } }
          if (bd > 30) u.goal = undefined;
        }
        if (u.goal === undefined) { go(u, nav.toward(u, v), speed); break; }
        if (nav.cell(u) === u.goal || (dist(u, v) < 7 && dist(u, v) > 2.5 && clingFace(map, u.x, u.z, TUNING.clingReach) && nav.sees(u, v))) {
          u.plan = 'cling'; u.planAt = t; u.y = CLING_HEIGHT; u.actAt = t + uk.react * pick(0.8, 1.5); blackout();
        } else go(u, u.goal, speed);
        break;
      }
      case 'cling': {
        const v = u.target!, d = dist(u, v);
        if (!v.alive || d > 10 || t - u.planAt > Math.min(6000, CLING_MAX_MS) || lost > uk.nerve * ASSUME.nerve) { u.y = 0; u.clingAt = t + CLING_COOLDOWN_MS; if (lost > 0.03 || !v.alive) flee(t); else u.plan = 'stalk'; break; }
        if (t < u.actAt || d > 7.6) break;
        const g = Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(TAU * rng());
        const to = pounceEnd(map, u, yawTo(u, v) + g * uk.leap);
        u.leap = { from: { x: u.x, z: u.z }, to, start: t, end: t + Math.max(50, dist(u, to) / POUNCE_SPEED * 1000) };
        u.plan = 'pounce'; u.pounceAt = t + TUNING.pounceCooldown; u.clingAt = t + CLING_COOLDOWN_MS; out.pounces++;
        break;
      }
      case 'pounce': {
        const l = u.leap!, k = Math.min(1, (t - l.start) / (l.end - l.start)), prev = { x: u.x, z: u.z };
        u.x = l.from.x + (l.to.x - l.from.x) * k; u.z = l.from.z + (l.to.z - l.from.z) * k; u.y = CLING_HEIGHT * (1 - k);
        const v = firstTouched(prev, u, live, s => s, POUNCE_HIT_RADIUS);
        if (v) { hurt(v, TUNING.pounceDamage, t); if (v.alive) v.knocked = t + TUNING.knockdown; u.target = v; }
        if (v || k >= 1) { cancelLeap(); u.plan = 'melee'; u.engaged = t; u.attackAt = Math.max(u.attackAt, t + uk.react * 0.5); }
        break;
      }
      case 'melee': {
        slash();
        const v = u.target!;
        if (!v.alive) {
          const next = live.filter(s => s.alive).sort((a, b) => dist(a, u) - dist(b, u))[0];
          if (!next) break;
          if (!v.out && ((!trackers && meal() === v) || worthIt(v))) { u.plan = 'feed'; u.feedUntil = 0; engage(); break; }
          // Keep going only if it is winning: one soldier left, or a hurt one in reach.
          if ((live.length <= 2 && lost < uk.nerve * ASSUME.nerve) || (next.hp <= 40 && dist(next, u) < 5 && lost < uk.nerve * 0.6)) { u.target = next; u.engaged = t; } else { flee(t); break; }
        }
        // The last soldier standing decides the round: the Unseen accepts twice the punishment.
        const nerve = uk.nerve * ASSUME.nerve * (live.length === 1 ? 2 : 1) * (style === 'brawl' ? 2 : 1);
        if (lost > nerve || t - u.engaged > 6500) { flee(t); break; }
        const w = u.target!, d = dist(u, w);
        // Circles its victim: the hardest thing to keep a gun on.
        if (d <= 2.1) { const a = Math.atan2(u.z - w.z, u.x - w.x) + u.spin * speed * 0.8 * dt / 1.7; slide(u, w.x + Math.cos(a) * 1.7 - u.x, w.z + Math.sin(a) * 1.7 - u.z); if (rng() < dt * 0.7) u.spin = -u.spin; }
        else { if (nav.sees(u, w) && d < 5) slide(u, (w.x - u.x) / d * Math.min(d, speed * dt), (w.z - u.z) / d * Math.min(d, speed * dt)); else go(u, nav.toward(u, w), speed); }
        break;
      }
      case 'flee': {
        slash(); // Swipes at anyone in the way.
        if (u.goal === undefined || (t >= u.thinkAt && nav.cell(u) === u.goal && live.some(s => dist(s, u) < 13 || nav.sees(s, u)))) {
          u.thinkAt = t + 500;
          const spots = Array.from({ length: 40 }, () => nav.spots[Math.floor(rng() * nav.spots.length)]).map(c => {
            const p = nav.at(c), du = dist(p, u); if (du < 5 || du > 34) return { c, score: -Infinity };
            return { c, score: Math.min(Math.min(...live.map(s => dist(s, p))), 22) - live.filter(s => nav.sees(s, p)).length * 7 - du * 0.3 };
          }).sort((a, b) => b.score - a.score).slice(0, 6);
          // Of the best hiding spots, take the one whose way out passes furthest from the guns and breaks line of sight soonest.
          for (const spot of spots) {
            const f = nav.field(spot.c); let c = nav.cell(u), inSight = 0, close = 0;
            for (let i = 0; i < 18 && c !== spot.c && f.next[c] >= 0; i++) { c = f.next[c]; const p = nav.at(c); if (live.some(s => nav.sees(s, p))) inSight++; close += live.filter(s => dist(s, p) < 6).length; }
            spot.score -= inSight * 1.2 + close * 1.5;
          }
          u.goal = spots.sort((a, b) => b.score - a.score)[0].c;
        }
        if (u.goal !== undefined) go(u, u.goal, speed);
        if (style !== 'hide' && t >= u.ready - 3000 && trackers === 0) u.plan = 'stalk';
        if (style !== 'hide' && !trackers && t - u.planAt > 2500 && meal()) u.plan = 'stalk';
        break;
      }
      case 'feed': {
        const m = u.target!;
        if (m.alive || m.out) { u.plan = 'stalk'; break; }
        if (u.feedUntil) {
          if (u.feedHp - u.hp > u.max * TUNING.feedHeal || u.hp < u.max * 0.08) { flee(t); break; } // Shot off the body.
          if (t >= u.feedUntil) { m.out = true; u.hp = Math.min(u.max, Math.round(u.hp + TUNING.feedHeal * u.max)); out.feeds++; flee(t); }
        } else if (lost > uk.nerve * 0.8) flee(t);
        else if (dist(u, m) < FEED_RANGE * 0.85) { u.feedUntil = t + TUNING.feedMs; u.feedHp = u.hp; } else go(u, nav.toward(u, m), speed);
        break;
      }
    }
    u.moving = dist({ x: px, z: pz }, u) > 0.02;
  }
  out.sec = Math.min(t, TUNING.roundMs) / 1000;
  out.dry = men.filter(s => { const a = s.weapon.ammo[s.weapon.primary]!; return a.mag + a.reserve === 0; }).length / size;
  out.perSoldier = men.map(s => ({ w: s.weapon.primary, dmg: s.dmg }));
  return out;
}

/** A pair with a clear view of an exposed Unseen that keeps dodging 6-13 m away in the open. */
export function duel(size: number, skill: Skill, loadout: string, seed: number) {
  const rng = mulberry32(seed), sk = SKILLS[skill];
  const map = { collisions: [], geometry: [], bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 } } as unknown as GrayboxMap;
  const kinds: PrimaryWeapon[] = loadout === 'mixed' ? ['rifle', 'shotgun'] : [loadout as PrimaryWeapon, loadout as PrimaryWeapon];
  const men = kinds.map((k, i) => newSoldier(i, { x: i * 3 - 1.5, z: 0 }, 0, k, 100));
  const max = TUNING.hpBase + TUNING.hpPer * size;
  const u = { x: 0, y: 0, z: -9, hp: max, max } as Unseen;
  const tally = { shots: { rifle: 0, shotgun: 0, pistol: 0 }, hits: { rifle: 0, shotgun: 0, pistol: 0 }, dmg: { rifle: 0, shotgun: 0, pistol: 0 } };
  let dir = 0, until = 0, t = 0;
  for (; t < 120_000 && u.hp > 0; t += DT) {
    if (t >= until) { until = t + 400 + rng() * 900; dir = rng() * TAU; }
    const r = Math.hypot(u.x, u.z), v = 6.7 * entitySpeedMultiplier(t, t + 1, 0) * DT / 1000;
    if (r < 6) dir = Math.atan2(u.z, u.x) + (rng() - 0.5); else if (r > 13) dir = Math.atan2(-u.z, -u.x) + (rng() - 0.5);
    u.x += Math.cos(dir) * v; u.z += Math.sin(dir) * v;
    for (const s of men) {
      manageWeapon(s, t, dist(s, u));
      const err = aimStep(s, u, sk, rng, true);
      if (t > sk.react && err < 0.16) shoot(s, u, map, t, rng, tally);
    }
  }
  return { sec: t / 1000, tally };
}

// ---- Command line ----
const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) args.set(process.argv[i].slice(2), process.argv[i + 1]?.startsWith('--') || process.argv[i + 1] === undefined ? '1' : process.argv[++i]);
const opt = (k: string, d: string) => args.get(k) ?? d;
function apply(spec: string, target: Record<string, number>) {
  for (const part of spec.split(',').filter(Boolean)) {
    const [key, raw] = part.split('='), value = Number(raw), [a, b] = key.split('.');
    if (!Number.isFinite(value)) throw new Error(`Bad value in "${part}"`);
    if (b && a in WEAPONS && b in WEAPONS[a as WeaponKind]) (WEAPONS[a as WeaponKind] as unknown as Record<string, number>)[b] = value;
    else if (key in target) target[key] = value;
    else throw new Error(`Unknown setting "${key}"`);
  }
}
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / (v.length || 1);

async function main() {
  if (opt('preset', '') === 'before') apply(BEFORE, TUNING);
  apply(opt('set', ''), TUNING); apply(opt('assume', ''), ASSUME);
  const rounds = Number(opt('rounds', '60')), sizes = opt('sizes', '2,3,4,5,6,7').split(',').map(Number), seed = Number(opt('seed', '1'));
  const skill = opt('skill', 'mid') as Skill, uSkill = opt('unseen', skill) as Skill, loadout = opt('loadout', 'mixed'), style = opt('style', 'normal');
  const maps = args.has('map') ? [opt('map', '')] : [...MAP_IDS];
  if (opt('mode', 'rounds') === 'duel') {
    console.log(`Pair under sustained fire, ${skill} skill (median seconds to kill; p10-p90)`);
    for (const size of sizes) console.log(`  squad ${size} (${TUNING.hpBase + TUNING.hpPer * size} HP): ` + ['rifle', 'shotgun', 'mixed'].map(l => {
      const r = Array.from({ length: 400 }, (_, i) => duel(size, skill, l, hashSeed(`${seed}:${l}:${i}`))), s = r.map(x => x.sec).sort((a, b) => a - b);
      const w = l === 'mixed' ? 'rifle' : l as WeaponKind;
      return `${l} ${median(s).toFixed(1)} (${s[40].toFixed(1)}-${s[360].toFixed(1)}), ${Math.round(100 * mean(r.map(x => x.tally.hits[w])) / mean(r.map(x => x.tally.shots[w])))}% ${w} hits`;
    }).join(' | '));
    return;
  }
  const shard = args.get('shard');
  const jobs = Math.max(1, Number(opt('jobs', '9')));
  const tasks: [number, string, number][] = [];
  for (const size of sizes) for (const map of maps) for (let i = 0; i < rounds; i++) tasks.push([size, map, i]);
  let results: { size: number; map: string; r: Round }[] = [];
  if (shard !== undefined || jobs === 1) {
    const [k, n] = (shard ?? '0/1').split('/').map(Number);
    // Shard by map so each worker mostly builds one navigation cache.
    tasks.sort((a, b) => a[1].localeCompare(b[1])).forEach(([size, map, i], idx) => { if (Math.floor(idx * n / tasks.length) === k) results.push({ size, map, r: simulate(map, size, skill, uSkill, loadout, style, hashSeed(`${seed}:${map}:${size}:${i}`)) }); });
    if (shard !== undefined) { process.stdout.write(JSON.stringify(results)); return; }
  } else {
    const self = fileURLToPath(import.meta.url);
    results = (await Promise.all(Array.from({ length: jobs }, (_, k) => new Promise<typeof results>((resolve, reject) => {
      const child = spawn(process.execPath, ['--import', 'tsx', self, ...process.argv.slice(2), '--shard', `${k}/${jobs}`], { stdio: ['ignore', 'pipe', 'inherit'] });
      let text = ''; child.stdout.on('data', c => { text += c; });
      child.on('error', reject); child.on('close', code => code ? reject(new Error(`worker ${k} exited ${code}`)) : resolve(JSON.parse(text)));
    })))).flat();
  }
  console.log(`${skill} soldiers vs ${uSkill} Unseen, ${loadout} loadout, ${style} style, ${rounds} rounds x ${maps.length} maps per size, seed ${seed}`);
  console.log('size  HP    win%  +/-  min(med)  min(p10-p90) kill/wipe/time%  fire s/kill  downs revive feed | rifle hit% shotgun pistol | dry% | dmg share per rifle:shotgun soldier | win% by map');
  for (const size of sizes) {
    const all = results.filter(x => x.size === size), r = all.map(x => x.r), n = r.length, win = r.filter(x => x.humans).length / n;
    const sec = r.map(x => x.sec).sort((a, b) => a - b), pct = (e: string) => Math.round(100 * r.filter(x => x.end === e).length / n);
    const hit = (w: WeaponKind) => { const s = mean(r.map(x => x.shots[w])); return s ? Math.round(100 * mean(r.map(x => x.hits[w])) / s) : 0; };
    const per = (w: PrimaryWeapon) => Math.round(mean(r.flatMap(x => x.perSoldier.filter(p => p.w === w).map(p => p.dmg))));
    console.log([String(size).padEnd(4), String(TUNING.hpBase + TUNING.hpPer * size).padStart(4), (100 * win).toFixed(0).padStart(6), (196 * Math.sqrt(win * (1 - win) / n)).toFixed(0).padStart(5),
      (median(sec) / 60).toFixed(1).padStart(7), `${(sec[Math.floor(n * 0.1)] / 60).toFixed(1)}-${(sec[Math.floor(n * 0.9)] / 60).toFixed(1)}`.padStart(12),
      `${pct('kill')}/${pct('wipe')}/${pct('time')}`.padStart(14), median(r.filter(x => x.humans).map(x => x.under)).toFixed(1).padStart(11),
      `${mean(r.map(x => x.downs)).toFixed(1)}  ${mean(r.map(x => x.revives)).toFixed(1)}  ${mean(r.map(x => x.feeds)).toFixed(1)}`.padStart(18),
      `| ${hit('rifle')} ${hit('shotgun')} ${hit('pistol')} | ${Math.round(100 * mean(r.map(x => x.dry)))} | ${per('rifle')}:${per('shotgun')} |`,
      maps.map(m => { const q = all.filter(x => x.map === m); return Math.round(100 * q.filter(x => x.r.humans).length / q.length); }).join('/')].join(' '));
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
