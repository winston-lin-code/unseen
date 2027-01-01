/**
 * Headless, seeded Hunt simulation: real maps, collisions, speeds and rules from shared/, simple
 * imperfect players. It is a model for comparing tunings, not a playtest.
 *
 *   npx tsx tools/balance/hunt-sim.ts                          mid skill, 2-7 humans, all maps
 *   npx tsx tools/balance/hunt-sim.ts --rounds 300 --skill low,mid,high --humans 3,5,7 --map hollow-lane
 *   npx tsx tools/balance/hunt-sim.ts --set SNUFF_CHANNEL_MS=5000 --set WARD_RANGE=3
 *   options: --seed N, --entity low|mid|high (default: same as humans), --aim X / --notice X (behaviour multipliers), --flare-reward team|carrier, --before (the old tuning),
 *            --add-ward x,z (try one more ward, authored 60x44 coordinates)
 *
 * Modelled: walking the real layout, taking/carrying/kindling flame, dropped lanterns, battery, flares,
 * focus beams with imperfect aim, veil, unveil and bind, camera/med kit/battery tools, revives, Echo
 * drift and ping, hunger, ambush, pounce, blackout, omens, Binding Hour, Long Dark, dawn.
 * Not modelled: voice, Mimic, decoys, mirrors, whisper/disturb, props, scanner, crouching, latency.
 */
import type { BlackoutState, WardState } from '../../shared/protocol.js';
import type { VeilState } from '../../shared/features.js';
import { loadGame, type Game } from './hunt-load.js';
import { Nav, type Flat } from './hunt-nav.js';
import { LEAP_SPEED } from '../../shared/unseenMove.js';

/** How far ahead (m) a player can aim a leap at somebody and expect to arrive. */
const LEAP_REACH = 8;

export type Skill = 'low' | 'mid' | 'high';
const HUMAN = {
  //      walking efficiency, share of sprinting, aim on target, noticing, reaction s, flares/s in range, helps within m, plans well, seconds spent deciding before each errand
  low:  { pace: 0.68, sprint: 0.4, aim: 0.32, notice: 0.6, react: 1.0, flare: 0.5, help: 18, plan: 0.5, dither: 5 },
  mid:  { pace: 0.80, sprint: 0.7, aim: 0.50, notice: 1.0, react: 0.6, flare: 1.1, help: 26, plan: 0.75, dither: 2.5 },
  high: { pace: 0.92, sprint: 0.9, aim: 0.68, notice: 1.5, react: 0.35, flare: 2.2, help: 36, plan: 0.93, dither: 1 },
};
const UNSEEN = {
  //      walking efficiency, swing hit chance, extra delay per swing s, pounce opener chance, pounce hit, ambush opener, blackout use, retreat at veil, decision noise
  low:  { pace: 0.75, hit: 0.62, delay: 0.6, pounce: 0.1, pounceHit: 0.4, ambush: 0.05, blackout: 0.4, retreat: 0.3, noise: 0.8 },
  mid:  { pace: 0.87, hit: 0.78, delay: 0.3, pounce: 0.3, pounceHit: 0.55, ambush: 0.12, blackout: 0.7, retreat: 0.5, noise: 0.45 },
  high: { pace: 0.95, hit: 0.9, delay: 0.1, pounce: 0.55, pounceHit: 0.7, ambush: 0.25, blackout: 0.95, retreat: 0.6, noise: 0.2 },
};
const DT = 0.1;
export type Cause = 'bind' | 'dawn-humans' | 'dawn-unseen' | 'long-dark' | 'wipe';
export interface Result { cause: Cause; seconds: number; encounters: number; lit: number; snuffed: number; downs: number; revives: number; unveils: number; binds: number; longDarks: number; escapes: number; bindingHours: number; burn: { beam: number; flare: number; camera: number; ward: number; lantern: number } }

type Channel = { kind: 'kindle' | 'ward' | 'revive' | 'bind'; target: string; endsAt: number };
interface Human extends Flat {
  id: string; yaw: number; hp: number; alive: boolean; downedAt: number; lantern: boolean; bonus: boolean; flares: number; flareAt: number;
  light: { wanted: boolean; battery: number }; on: boolean; focus: boolean; aim: boolean; awareUntil: number; actAt: number;
  channel?: Channel; tool: string; charges: number; toolAt: number; rechargeAt: number; knocked: number; pingAt: number;
  job?: { kind: 'take' | 'place' | 'guard' | 'follow' | 'spark' | 'defend'; ward?: string; next?: string; until: number }; sprints: boolean; idleUntil: number;
}
interface Unseen extends Flat {
  veil: VeilState; unveiled: number; exposed: number; marked: number; stagger: number; hunger: number; burst: number; attackAt: number; blackoutAt: number;
  pounceAt: number; burned: number; snuff?: { ward: string; from: number; endsAt: number };
  plan?: { kind: 'snuff' | 'hunt' | 'retreat' | 'lantern'; id?: string; cell?: number; until: number; opened?: boolean }; thinkAt: number;
}

export interface Tweak { aim: number; notice: number; flareReward: 'team' | 'carrier' }

export function playRound(game: Game, nav: Nav, humansN: number, seed: number, hs: Skill, es: Skill, tweak: Tweak = { aim: 1, notice: 1, flareReward: 'carrier' }): Result {
  const F = game.features, W3 = game.wave3, R3 = game.wave3Rules, map = nav.map;
  const rng = R3.mulberry32(seed);
  const pack = F.packFactor(humansN);
  const HS = HUMAN[hs], ES = UNSEEN[es];
  const chance = (perSecond: number) => rng() < 1 - Math.exp(-perSecond * DT);
  const dist = F.horizontalDistance;
  const speedOf = (role: 'human' | 'entity', sprint: boolean) => {
    const d = game.gameRules.calculateMovementDelta({ forward: 1, strafe: 0, sprint, crouch: false, jump: false, yaw: 0 }, role, 1000, 1100);
    return Math.hypot(d.dx, d.dz) / d.dtSeconds;
  };
  const WALK = speedOf('human', false), RUN = speedOf('human', true), PROWL = speedOf('entity', true);

  // Real spawn rules.
  const roster = [{ role: 'entity' as const }, ...Array.from({ length: humansN }, () => ({ role: 'human' as const }))];
  const plan = game.mapRules.planRoundSpawns(map, roster)!;
  const start = plan[0].spawn.position;
  const litIds = new Set(F.initialLitWardIds(map.wards, start));
  const wards: WardState[] = map.wards.map(w => ({ id: w.id, label: w.label, position: { ...w.position }, lit: litIds.has(w.id), progress: 0, region: F.WARD_REGION_RADIUS, flameReadyAt: 0 }));
  const ward = (id: string | undefined) => wards.find(w => w.id === id)!;
  const wardCell = new Map(wards.map(w => [w.id, nav.cellAt(w.position)]));
  const walkTo = (p: Flat, id: string) => nav.between(nav.cellAt(p), wardCell.get(id)!);

  const humans: Human[] = plan.slice(1).map((p, i) => {
    const tool = W3.TOOL_KINDS[Math.floor(rng() * W3.TOOL_KINDS.length)];
    return { id: `h${i}`, x: p.spawn.position.x, z: p.spawn.position.z, yaw: p.spawn.facing, hp: 100, alive: true, downedAt: 0, lantern: false, bonus: false,
      flares: F.MAX_FLARES, flareAt: 0, light: { wanted: true, battery: 1 }, on: true, focus: false, aim: false, awareUntil: 0, actAt: 0, tool, charges: W3.TOOL_CHARGES[tool],
      toolAt: 0, rechargeAt: 0, knocked: 0, pingAt: 0, sprints: true, idleUntil: 0 };
  });
  const e: Unseen = { x: start.x, z: start.z, veil: { veil: 1, lastBurnAt: 0, immuneUntil: 0 }, unveiled: 0, exposed: 0, marked: 0, stagger: 0, hunger: 0, burst: 0,
    attackAt: 0, blackoutAt: 0, pounceAt: 0, burned: -1, thinkAt: 0 };
  let blackouts: BlackoutState[] = [];
  let lanterns: Array<Flat & { id: number; gutterAt: number }> = [];
  let lanternSeq = 0;
  const objective: import('../../shared/features.js').ObjectiveState = { bindingHour: false };
  const omens = R3.startOmenSchedule(0);
  const r: Result = { cause: 'dawn-unseen', seconds: 0, encounters: 0, lit: 0, snuffed: 0, downs: 0, revives: 0, unveils: 0, binds: 0, longDarks: 0, escapes: 0, bindingHours: 0, burn: { beam: 0, flare: 0, camera: 0, ward: 0, lantern: 0 } };
  let lastContact = -1e9;
  const contact = (now: number) => { if (now - lastContact > 10_000) r.encounters++; lastContact = now; };
  const los = (a: Flat, b: Flat) => F.lineOfSightClear(map, a, b);

  /** Move `m` metres along the shortest path to a cell. */
  const go = (p: Flat, cell: number, m: number) => {
    let at = nav.cellAt(p);
    for (let guard = 0; m > 0 && at !== cell && guard < 12; guard++) {
      const n = nav.next(at, cell);
      if (n === at) return;
      const c = nav.center(n), d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d > m) { p.x += (c.x - p.x) / d * m; p.z += (c.z - p.z) / d * m; return; }
      p.x = c.x; p.z = c.z; m -= d; at = n;
    }
  };
  /** Move straight away from a threat, sliding along walls like the server. */
  const backOff = (p: Flat, from: Flat, m: number) => {
    const d = dist(p, from) || 1, x = p.x + (p.x - from.x) / d * m, z = p.z + (p.z - from.z) / d * m;
    if (game.mapRules.pointInBounds(map, x, p.z) && !game.mapRules.pointBlocked(map, x, p.z)) p.x = x;
    if (game.mapRules.pointInBounds(map, p.x, z) && !game.mapRules.pointBlocked(map, p.x, z)) p.z = z;
  };
  const face = (h: Human, to: Flat) => { h.yaw = Math.atan2(-(to.x - h.x), -(to.z - h.z)); };
  const drop = (h: Human, now: number) => {
    if (!h.lantern) return;
    h.lantern = false;
    lanterns.push({ id: ++lanternSeq, x: h.x, z: h.z, gutterAt: now + F.LANTERN_GUTTER_MS + (h.bonus ? W3.BATTERY_LANTERN_BONUS_MS : 0) });
    h.bonus = false;
  };
  const hurt = (h: Human, damage: number, now: number) => {
    h.hp -= damage; h.channel = undefined; drop(h, now);
    h.awareUntil = now + 5000; h.actAt = Math.max(h.actAt, now + HS.react * 500);
    contact(now);
    if (h.hp > 0) return;
    h.hp = 0; h.alive = false; h.downedAt = now; h.focus = false; h.job = undefined; r.downs++;
  };
  const revive = (h: Human, hp: number) => { h.alive = true; h.hp = hp; h.light.wanted = true; r.revives++; };
  const unveil = (now: number) => {
    e.veil.veil = 0; e.unveiled = now + F.UNVEIL_MS; e.snuff = undefined; e.plan = undefined; r.unveils++;
    for (const h of humans) if (h.alive && dist(h, e) < HS.help) h.awareUntil = Math.max(h.awareUntil, now + F.UNVEIL_MS);
  };

  const step = (h: Human, cell: number, now: number, hurry = false) => {
    const sprint = !h.lantern && (hurry || h.sprints);
    const before = { x: h.x, z: h.z };
    go(h, cell, (sprint ? RUN : WALK) * (h.lantern ? F.LANTERN_SPEED : 1) * (hurry ? Math.min(1, HS.pace + 0.1) : HS.pace) * DT);
    if (dist(before, h) > 1e-3) h.yaw = Math.atan2(-(h.x - before.x), -(h.z - before.z));
  };

  const chooseJob = (h: Human, now: number) => {
    h.sprints = rng() < HS.sprint;
    const until = now + 25_000;
    const dark = wards.filter(w => !w.lit), lit = wards.filter(w => w.lit);
    const taken = new Set(humans.filter(o => o !== h && o.alive && o.job && (o.job.kind === 'place' || o.job.kind === 'take' || o.job.kind === 'spark')).map(o => o.job!.next ?? o.job!.ward));
    const good = rng() < HS.plan;
    const open = good ? dark.filter(w => !taken.has(w.id)) : dark;
    const closest = (list: WardState[]) => [...list].sort((a, b) => walkTo(h, a.id) - walkTo(h, b.id))[good || list.length < 2 ? 0 : Math.floor(rng() * list.length)];
    if (h.lantern && dark.length) { h.job = { kind: 'place', ward: closest(open.length ? open : dark).id, until: now + 45_000 }; return; }
    if (objective.longDarkEndsAt !== undefined && sparkMs > 0) { h.job = { kind: 'spark', ward: closest(open.length ? open : dark).id, until: objective.longDarkEndsAt }; return; }
    if (open.length && lit.length) {
      // Best (source, destination) round trip; a poor planner just takes the nearest flame.
      let best = { cost: Infinity, a: lit[0], b: open[0] };
      for (const a of lit) for (const b of open) {
        const cost = walkTo(h, a.id) / RUN + (good ? walkTo(b.position, a.id) / (WALK * F.LANTERN_SPEED) : 0) + rng();
        if (cost < best.cost) best = { cost, a, b };
      }
      h.job = { kind: 'take', ward: best.a.id, next: best.b.id, until };
      return;
    }
    const carrier = humans.find(o => o !== h && o.alive && o.lantern);
    if (carrier && rng() < 0.5) { h.job = { kind: 'follow', ward: carrier.id, until: now + 12_000 }; return; }
    const guarded = new Set(humans.filter(o => o !== h && o.job?.kind === 'guard').map(o => o.job!.ward));
    const post = lit.filter(w => !guarded.has(w.id));
    const pick = (post.length ? post : wards)[Math.floor(rng() * (post.length || wards.length))];
    h.job = { kind: 'guard', ward: pick.id, until: now + 12_000 };
  };

  const sparkMs = F.SPARK_CHANNEL_MS;

  const humanTurn = (h: Human, now: number) => {
    h.focus = false;
    if (h.knocked > now) return;
    if (!h.alive) {
      // Echo: after a moment, drift to the nearest standing teammate and ping when it can help.
      if (now - h.downedAt < 3000 / HS.plan) return;
      const mate = F.nearest(h, humans.filter(o => o.alive), o => o, Infinity);
      if (mate && dist(h, mate) > 1.5) go(h, nav.cellAt(mate), RUN * F.ECHO_SPEED * HS.pace * DT);
      if (now >= h.pingAt && dist(h, e) <= F.PING_RANGE && chance(0.5)) {
        h.pingAt = now + F.PING_COOLDOWN_MS;
        for (const o of humans) if (o.alive && dist(o, e) < 25) o.awareUntil = Math.max(o.awareUntil, now + 2500);
      }
      return;
    }
    const d = dist(h, e), unveiled = e.unveiled > now;
    const see = d < 24 && los(h, e);
    const aware = h.awareUntil > now && now >= h.actAt;

    if (h.channel) {
      const c = h.channel;
      if (c.kind === 'bind' && (!unveiled || d > F.BIND_CANCEL_RANGE)) h.channel = undefined;
      else if (c.kind === 'revive' && humans.find(o => o.id === c.target)!.alive) h.channel = undefined;
      else if ((c.kind === 'kindle' || c.kind === 'ward') && ward(c.target).lit) h.channel = undefined;
      else if (c.kind === 'ward' && objective.longDarkEndsAt === undefined) h.channel = undefined;
      else if (c.kind === 'bind') { if (d > F.BIND_RANGE - 0.6) go(h, nav.cellAt(e), RUN * HS.pace * DT); return; }
      else return;
    }
    // 1. Bind an unveiled Unseen.
    if (unveiled && now >= h.actAt && d < 20) {
      if (d <= F.BIND_RANGE - 0.4) { if (chance(3)) h.channel = { kind: 'bind', target: 'e', endsAt: now + F.BIND_CHANNEL_MS }; }
      else if ((d - 2.5) / RUN * 1000 + F.BIND_CHANNEL_MS < e.unveiled - now + 1500) {
        if (h.lantern && d < 10) drop(h, now);
        step(h, nav.cellAt(e), now, true);
      }
      return;
    }
    // 2. Fight or run.
    if (aware && !unveiled && (see || d < 7)) {
      const allies = humans.filter(o => o !== h && o.alive && dist(o, h) < 14);
      if (h.lantern && d < 8 && chance(1.2 * HS.plan)) drop(h, now);
      if (see && d < F.FLARE_RANGE * 0.95 && h.flares > 0 && now >= h.flareAt && chance(HS.flare)) {
        h.flares--; h.flareAt = now + F.FLARE_COOLDOWN_MS;
        e.marked = now + 5000; e.burned = now; contact(now);
        if (now >= e.veil.immuneUntil) { r.burn.flare += Math.min(e.veil.veil, F.FLARE_VEIL_DAMAGE * pack); }
        if (F.flareVeil(e.veil, now, pack)) unveil(now);
        return;
      }
      // Nervous flares thrown just out of range are wasted.
      if (d >= F.FLARE_RANGE && d < 9 && h.flares > 0 && now >= h.flareAt && chance(HS.flare * 0.15)) { h.flares--; h.flareAt = now + F.FLARE_COOLDOWN_MS; return; }
      if (h.tool === 'camera' && see && d < W3.CAMERA_RANGE && h.charges > 0 && now >= h.toolAt && chance(0.6 * HS.notice)) {
        h.charges--; h.toolAt = now + W3.TOOL_COOLDOWN_MS.camera; if (!h.rechargeAt) h.rechargeAt = now + W3.CAMERA_RECHARGE_MS;
        if (rng() < (e.exposed > now || e.marked > now ? 0.9 : 0.35 + 0.4 * HS.aim)) {
          e.marked = Math.max(e.marked, now + W3.CAMERA_MARK_MS); contact(now);
          if (now >= e.veil.immuneUntil) {
            e.burned = now; e.veil.lastBurnAt = now; r.burn.camera += Math.min(e.veil.veil, W3.CAMERA_VEIL_BURN * pack);
            e.veil.veil = Math.max(0, e.veil.veil - W3.CAMERA_VEIL_BURN * pack * (R3.omenActive(omens, 'bloodMoon', now) ? 2 : 1));
            if (e.veil.veil <= 0) unveil(now);
          }
        }
        return;
      }
      if (h.tool === 'medkit' && h.charges > 0 && h.hp < 45 && chance(1)) { h.charges--; h.hp = Math.min(100, h.hp + W3.MEDKIT_HEAL); return; }
      const canBurn = h.on && !h.lantern && h.light.battery > 0.05 && see;
      const brave = allies.length > 0 || h.hp > 40 || e.veil.veil < 0.45;
      if (canBurn && brave) {
        face(h, e); h.focus = true;
        // Flicker says it is near, not where: an unlit Unseen has to be found by sweeping the beam first.
        if (chance(3)) h.aim = rng() < Math.min(0.95, HS.aim * tweak.aim * (e.exposed > now || e.marked > now ? 1.15 : 0.35));
        if (d < 6) backOff(h, e, WALK * DT);
        else if (d > F.FOCUS_RANGE * 0.8) step(h, nav.cellAt(e), now);
        if (d > 6) face(h, e);
        return;
      }
      if (!h.lantern || d < 5) {
        const refuge = allies[0] ?? F.nearest(h, wards.filter(w => w.lit && dist(w.position, e) > dist(w.position, h)), w => w.position, 60)?.position;
        if (refuge && dist(refuge, h) > 3) step(h, nav.cellAt(refuge), now, true); else backOff(h, e, RUN * HS.pace * DT);
        return;
      }
    }
    // 3. Pick up a fallen friend.
    const fallen = F.nearest(h, humans.filter(o => !o.alive), o => o, 60);
    if (fallen && !h.lantern) {
      const mine = humans.every(o => o === h || !o.alive || o.lantern || dist(o, fallen) >= dist(h, fallen));
      if (mine || dist(h, fallen) < 6) {
        if (dist(h, fallen) <= F.REVIVE_RANGE * 0.9) {
          if (h.tool === 'medkit' && h.charges > 0) { h.charges--; revive(fallen, W3.MEDKIT_HEAL); }
          else h.channel = { kind: 'revive', target: fallen.id, endsAt: now + F.REVIVE_CHANNEL_MS };
        } else step(h, nav.cellAt(fallen), now, true);
        return;
      }
    }
    // 4. Rescue a dropped lantern.
    if (!h.lantern) {
      const spill = F.nearest(h, lanterns.filter(l => dist(l, h) / WALK * 1000 < l.gutterAt - now), l => l, 14);
      if (spill && (!aware || d > 8)) {
        if (dist(spill, h) <= F.LANTERN_PICKUP_RANGE * 0.9) { lanterns = lanterns.filter(l => l !== spill); h.lantern = true; h.job = undefined; }
        else step(h, nav.cellAt(spill), now, true);
        return;
      }
    }
    // 5. Objective.
    if (e.snuff && h.job?.kind !== 'defend' && !h.lantern) {
      const w = ward(e.snuff.ward), m = dist(h, w.position);
      if (m < 32 && chance(m < 14 ? 1.2 * HS.notice : 0.35 * HS.notice)) h.job = { kind: 'defend', ward: w.id, until: now + 9000 };
    }
    if (h.job?.kind === 'place' && !h.lantern) h.job = undefined;
    if (h.job?.kind === 'place' && ward(h.job.ward).lit) h.job = undefined;
    if (h.job?.kind === 'take' && (h.lantern || !ward(h.job.ward).lit)) h.job = undefined;
    if (h.job?.kind === 'spark' && objective.longDarkEndsAt === undefined) h.job = undefined;
    if (objective.longDarkEndsAt !== undefined && sparkMs > 0 && h.job?.kind !== 'spark' && !h.lantern && chance(1 / HS.react)) h.job = undefined;
    if (!h.job || now >= h.job.until) {
      chooseJob(h, now);
      // People stop, read the ward list and look around before setting off; the round start takes twice as long.
      if (h.job!.kind !== 'spark') h.idleUntil = now - Math.log(1 - rng()) * HS.dither * (now < 1000 ? 2000 : 1000);
    }
    if (now < h.idleUntil) return;
    const job = h.job!;
    if (job.kind === 'follow') {
      const mate = humans.find(o => o.id === job.ward)!;
      if (!mate.alive || !mate.lantern) { h.job = undefined; return; }
      if (dist(h, mate) > 4) step(h, nav.cellAt(mate), now);
      return;
    }
    const w = ward(job.ward), near = dist(h, w.position) <= F.WARD_RANGE * 0.9;
    if (job.kind === 'take') {
      if (!near) { step(h, wardCell.get(w.id)!, now); return; }
      if (now >= (w.flameReadyAt ?? 0) && chance(3)) { w.flameReadyAt = now + F.flameCooldownMs(humansN); h.lantern = true; h.job = { kind: 'place', ward: job.next, until: now + 60_000 }; }
    } else if (job.kind === 'place') {
      if (!near) step(h, wardCell.get(w.id)!, now);
      else if (chance(3)) h.channel = { kind: 'kindle', target: w.id, endsAt: now + F.KINDLE_CHANNEL_MS };
    } else if (job.kind === 'spark') {
      if (!near) step(h, wardCell.get(w.id)!, now, true);
      else if (chance(3)) h.channel = { kind: 'ward', target: w.id, endsAt: now + sparkMs };
    } else if (dist(h, w.position) > (job.kind === 'defend' ? 3 : 4.5)) step(h, wardCell.get(w.id)!, now, job.kind === 'defend');
    else h.yaw += (rng() - 0.5) * 1.2;
  };

  const retreat = (now: number) => {
    let best = nav.cellAt(e), score = -Infinity;
    const here = nav.cellAt(e);
    for (let i = 0; i < 24; i++) {
      const c = Math.floor(rng() * nav.free.length);
      if (!nav.free[c]) continue;
      const away = nav.between(c, here);
      if (away > 45) continue;
      const p = nav.center(c);
      const s = Math.min(30, ...humans.filter(h => h.alive).map(h => dist(h, p))) - away * 0.25 - (F.lightRegionAt(p, wards) === 'lit' ? 10 : 0);
      if (s > score) { score = s; best = c; }
    }
    e.snuff = undefined;
    e.plan = { kind: 'retreat', cell: best, until: now + 15_000 };
  };

  const think = (now: number) => {
    e.thinkAt = now + 2000;
    const alive = humans.filter(h => h.alive);
    const noise = () => (rng() - 0.5) * 2 * ES.noise;
    const known = alive.filter(h => { const d = dist(h, e); return d < 16 || (d < (h.lantern ? 45 : 32) && los(h, e)); });
    const crowd = (p: Flat, r2: number) => known.filter(h => dist(h, p) < r2).length;
    const litCount = wards.filter(w => w.lit).length;
    let best: Unseen['plan'], score = -Infinity;
    const offer = (s: number, p: NonNullable<Unseen['plan']>) => { if (s > score) { score = s; best = p; } };
    for (const l of lanterns) if (dist(l, e) < 15) offer(1.3 + noise() * 0.5 - crowd(l, 6) * 0.3, { kind: 'lantern', id: String(l.id), until: now + 4000 });
    for (const w of wards) if (w.lit) {
      let s = 1 + noise() - walkTo(e, w.id) / PROWL / 22 - 0.4 * crowd(w.position, 10);
      if (litCount <= 2) s += 0.4;
      if (objective.bindingHour) s += 3; else if (litCount >= wards.length - 1) s += 0.6;
      if (e.plan?.id === w.id) s += 0.35;
      offer(s, { kind: 'snuff', id: w.id, until: now + 30_000 });
    }
    for (const h of known) {
      let s = 1 + noise() - dist(h, e) / PROWL / 10 + (h.lantern ? 0.8 : 0) + (1 - h.hp / 100) * 0.6 + (e.hunger >= 1 ? 0.35 : 0)
        - 0.55 * alive.filter(o => o !== h && dist(o, h) < 10).length;
      if (h.channel?.kind === 'ward') s += 2;
      if (objective.bindingHour) s -= 1;
      if (e.plan?.id === h.id) s += 0.35;
      offer(s, { kind: 'hunt', id: h.id, until: now + 12_000, opened: e.plan?.id === h.id && e.plan.opened });
    }
    if (!best) {
      // Nothing lit and nobody in sight: prowl the dark wards, where the humans have to come.
      const w = wards[Math.floor(rng() * wards.length)];
      best = { kind: 'retreat', cell: wardCell.get(w.id), until: now + 9000 };
      e.thinkAt = now + 1000;
    }
    if (best.id !== e.plan?.id) e.snuff = undefined;
    e.plan = best;
  };

  const unseenTurn = (now: number) => {
    if (e.stagger > now) return;
    const speed = PROWL * ES.pace * F.entitySpeedMultiplier(now, e.exposed, e.burst, e.unveiled) * DT;
    const alive = humans.filter(h => h.alive);
    if (e.unveiled > now) {
      const n = F.nearest(e, alive, h => h, 30);
      if (n) { if (!e.plan || e.plan.kind !== 'retreat') retreat(now); go(e, e.plan!.cell!, speed); }
      return;
    }
    const pressed = now - e.burned < 1500;
    const floor = ES.retreat * (objective.bindingHour ? F.BINDING_HOUR_VEIL_CAP : 1);
    if (e.veil.veil < floor && !e.snuff && e.plan?.kind !== 'retreat') {
      if (pressed && now >= e.blackoutAt && rng() < ES.blackout) cast(now);
      retreat(now);
    }
    if (e.plan?.kind === 'retreat' && e.plan.cell !== undefined) {
      const healed = e.veil.veil >= (objective.bindingHour ? F.BINDING_HOUR_VEIL_CAP * 0.95 : 0.9);
      if (now >= e.plan.until || (healed && now >= e.thinkAt)) think(now);
      else { go(e, e.plan.cell, speed); if (!pressed) return; }
    }
    if (!e.plan || now >= e.plan.until || (now >= e.thinkAt && !e.snuff && e.plan.kind !== 'retreat')) think(now);
    const p = e.plan!;
    if (p.kind === 'lantern') {
      const l = lanterns.find(o => String(o.id) === p.id);
      if (!l) { think(now); return; }
      if (dist(l, e) <= F.LANTERN_PICKUP_RANGE * 0.9) { lanterns = lanterns.filter(o => o !== l); think(now); } else go(e, nav.cellAt(l), speed);
    } else if (p.kind === 'snuff') {
      const w = ward(p.id);
      if (!w.lit) { e.snuff = undefined; think(now); return; }
      if (e.snuff) return;
      const d = dist(e, w.position);
      if (d < 8 && now >= e.blackoutAt && rng() < ES.blackout * 0.4) cast(now);
      // Too thin a veil to stand in ward light: wait for the blackout or for the veil.
      if (d < 9 && !F.insideBlackout(w.position, blackouts, now) && e.veil.veil < F.WARD_BURN_PER_SECOND * (F.snuffChannelMs(humansN) / 1000 + 1) + 0.05 && rng() < ES.blackout) {
        if (d < 7.5) backOff(e, w.position, speed);
        return;
      }
      if (d <= F.SNUFF_RANGE * 0.9) e.snuff = { ward: w.id, from: now, endsAt: now + F.snuffChannelMs(humansN) };
      else go(e, wardCell.get(w.id)!, speed);
    } else if (p.kind === 'hunt') {
      const h = humans.find(o => o.id === p.id)!;
      if (!h.alive) { think(now); return; }
      const d = dist(e, h);
      const beams = alive.filter(o => o.focus && dist(o, e) < F.FOCUS_RANGE).length;
      if (beams > 0 && d < 9 && now >= e.blackoutAt && chance(ES.blackout * beams)) cast(now);
      if (!p.opened && d < LEAP_REACH * 0.9) {
        p.opened = true;
        if (now >= e.pounceAt && rng() < ES.pounce && los(e, h) && game.mapRules.nearestWallFace(map, e.x, e.z, 3)) {
          e.pounceAt = now + W3.POUNCE_COOLDOWN_MS;
          e.attackAt = Math.max(e.attackAt, now + d / LEAP_SPEED * 1000 + 400);
          if (rng() < ES.pounceHit) { e.x += (h.x - e.x) * 0.8; e.z += (h.z - e.z) * 0.8; hurt(h, W3.POUNCE_DAMAGE, now); if (h.alive) h.knocked = now + W3.POUNCE_KNOCKDOWN_MS; }
          contact(now);
          return;
        }
      }
      if (d > F.ATTACK_RANGE * 0.85) go(e, nav.cellAt(h), speed);
      if (dist(e, h) < F.ATTACK_RANGE && now >= e.attackAt) {
        e.attackAt = now + F.ATTACK_COOLDOWN_MS + ES.delay * 1000 * rng() * 2;
        contact(now);
        if (rng() < ES.hit) {
          const hungry = e.hunger >= 1, ambush = h.awareUntil < now && rng() < ES.ambush;
          const damage = F.attackDamage(hungry, ambush);
          for (const t of alive) if (dist(t, e) < F.ATTACK_RANGE) hurt(t, damage, now);
          if (hungry) { e.hunger = 0; e.burst = now + F.HUNGER_BURST_MS; }
        } else h.awareUntil = Math.max(h.awareUntil, now + 4000);
      }
    }
  };
  const cast = (now: number) => {
    e.blackoutAt = now + F.BLACKOUT_COOLDOWN_MS;
    blackouts.push({ id: `b${now}`, position: { x: e.x, y: 0, z: e.z }, radius: F.BLACKOUT_RADIUS, until: now + F.BLACKOUT_MS });
    for (const h of humans) if (h.lantern && dist(h, e) <= F.BLACKOUT_RADIUS) drop(h, now);
  };

  for (let now = 0; ; now += DT * 1000) {
    R3.stepOmens(omens, now, rng);
    const blood = R3.omenActive(omens, 'bloodMoon', now) ? 2 : 1, flicker = R3.omenActive(omens, 'flicker', now);
    blackouts = blackouts.filter(b => b.until > now);
    if (R3.omenActive(omens, 'coldWind', now)) for (const l of lanterns) l.gutterAt -= DT * 2000;
    lanterns = lanterns.filter(l => l.gutterAt > now);

    for (const h of humans) {
      if (h.rechargeAt && now >= h.rechargeAt) { h.charges++; h.rechargeAt = h.charges < W3.TOOL_CHARGES.camera ? now + W3.CAMERA_RECHARGE_MS : 0; }
      if (h.tool === 'battery' && h.charges > 0 && h.light.battery < 0.15) { h.charges--; h.light.battery = 1; h.bonus = true; }
      if (h.awareUntil < now) { if (h.light.battery < 0.25) h.light.wanted = false; else if (h.light.battery > 0.7) h.light.wanted = true; }
      else if (!h.light.wanted && h.light.battery > F.BATTERY_RELIGHT_MIN) h.light.wanted = true;
      const before = h.light.battery;
      h.on = F.stepFlashlight(h.light, DT, F.insideBlackout(h, blackouts, now), h.alive, h.focus, F.lightRegionAt(h, wards));
      if (flicker) h.light.battery = Math.max(before, h.light.battery);
      // Noticing the Unseen: torch flicker inside 12 m, plain sight when lit up, shouts from friends.
      if (h.alive && h.awareUntil < now + 1000) {
        const d = dist(h, e);
        let rate = d < 4 ? 3 : d < 8 ? 1 : d < 12 ? 0.35 : 0;
        if (!h.on) rate *= 0.3;
        if (d < 24 && (e.exposed > now || e.marked > now) && los(h, e)) rate += 1.5;
        if (d < HS.help && humans.some(o => o !== h && o.alive && o.awareUntil > now && dist(o, e) < 14)) rate += 0.4 * HS.plan;
        if (rate > 0 && chance(rate * HS.notice * tweak.notice)) {
          if (h.awareUntil < now) h.actAt = now + HS.react * 1000 * (0.6 + 0.8 * rng());
          h.awareUntil = now + 4000;
        }
      }
    }
    for (const h of humans) humanTurn(h, now);
    unseenTurn(now);

    // Light on the Unseen (server/index.ts updateFeatures + updateVeil).
    const standing = humans.filter(h => h.alive);
    const beams = standing.filter(h => h.focus && h.on && h.aim && dist(h, e) <= F.FOCUS_RANGE && los(h, e)).length;
    if (beams > 0 || objective.bindingHour || standing.some(h => h.on && F.inFlashlightCone(h, h.yaw, e, F.FLASHLIGHT_RANGE * blood) && los(h, e))) e.exposed = now + F.EXPOSE_MS;
    if (beams > 0) contact(now);
    if (e.unveiled > now) e.veil.veil = 0;
    else {
      if (e.unveiled > 0) { e.unveiled = 0; e.veil.veil = F.VEIL_AFTER_UNVEIL; e.veil.lastBurnAt = now; e.plan = undefined; }
      if (beams > 0 && now >= e.veil.immuneUntil) e.burned = now;
      const carriers = standing.filter(h => h.lantern && dist(h, e) <= F.LANTERN_BURN_RANGE && !F.insideBlackout(h, blackouts, now)).length;
      const burn = F.veilBurnRate(beams, F.nearBurningWard(e, wards, blackouts, now), carriers, pack) * blood;
      if (now >= e.veil.immuneUntil) {
        r.burn.beam += beams * F.VEIL_BURN_PER_BEAM * pack * blood * DT; r.burn.lantern += carriers * F.LANTERN_BURN_PER_SECOND * pack * blood * DT;
        if (F.nearBurningWard(e, wards, blackouts, now)) r.burn.ward += F.WARD_BURN_PER_SECOND * blood * DT;
      }
      const regen = F.veilRegenRate(F.insideBlackout(e, blackouts, now), F.lightRegionAt(e, wards));
      if (F.stepVeil(e.veil, burn, DT, now, regen, objective.bindingHour ? F.BINDING_HOUR_VEIL_CAP : 1)) unveil(now);
    }
    e.hunger = F.stepHunger(e.hunger, DT, { nearHuman: standing.some(h => dist(h, e) <= F.HUNGER_RANGE), exposed: e.exposed > now, marked: e.marked > now, revealed: false });

    if (e.snuff) {
      const w = ward(e.snuff.ward);
      if (!w.lit || e.unveiled > now || e.stagger > now || e.burned >= e.snuff.from) { e.snuff = undefined; e.thinkAt = now; }
      else if (now >= e.snuff.endsAt) { w.lit = false; e.snuff = undefined; e.plan = undefined; r.snuffed++; }
    }
    for (const h of humans) {
      const c = h.channel;
      if (!c || now < c.endsAt || !h.alive) continue;
      h.channel = undefined;
      if (c.kind === 'kindle' || c.kind === 'ward') {
        const w = ward(c.target);
        w.lit = true; w.flameReadyAt = now; h.lantern = false; h.job = undefined; r.lit++;
        for (const o of tweak.flareReward === 'team' ? humans : [h]) o.flares = Math.min(F.MAX_FLARES, o.flares + 1);
      } else if (c.kind === 'revive') { const t = humans.find(o => o.id === c.target)!; if (!t.alive) revive(t, Math.round(100 * F.REVIVE_HEALTH_FRACTION)); }
      else {
        r.binds++;
        for (const o of humans) if (o.channel?.kind === 'bind') o.channel = undefined;
        if (objective.bindingHour) return done('bind', now);
        const pushed = F.walkableAlong(map, { x: e.x, y: 0, z: e.z }, { x: e.x - h.x, z: e.z - h.z }, F.BIND_PUSHBACK);
        e.x = pushed.x; e.z = pushed.z;
        e.veil = { veil: 1, immuneUntil: now + F.BIND_IMMUNITY_MS, lastBurnAt: now }; e.stagger = now + F.BIND_STAGGER_MS; e.unveiled = 0; e.plan = undefined;
        for (const o of humans) o.flares = Math.min(F.MAX_FLARES, o.flares + 1);
      }
    }
    const result = F.updateObjectives(objective, wards, 'hunt', now, 0, lanterns.length + humans.filter(h => h.lantern).length);
    for (const ev of result.events) { if (ev === 'bindingHourStart') r.bindingHours++; if (ev === 'longDarkStart') r.longDarks++; if (ev === 'longDarkCancel') r.escapes++; }
    if (result.winner) return done('long-dark', now);
    if (now >= game.roundMs) return done(F.timerWinner(wards.filter(w => w.lit).length) === 'humans' ? 'dawn-humans' : 'dawn-unseen', now);
    if (humans.every(h => !h.alive)) return done('wipe', now);
  }
  function done(cause: Cause, now: number): Result { r.cause = cause; r.seconds = now / 1000; return r; }
}

export interface Summary { n: number; burn: Result['burn']; human: number; causes: Record<Cause, number>; p25: number; p50: number; p75: number; every: number; avg: Record<'lit' | 'snuffed' | 'downs' | 'revives' | 'unveils' | 'binds' | 'longDarks' | 'escapes' | 'bindingHours', number> }
export function summarize(results: Result[]): Summary {
  const n = results.length, share = (c: Cause) => results.filter(x => x.cause === c).length / n;
  const causes = Object.fromEntries((['bind', 'dawn-humans', 'dawn-unseen', 'long-dark', 'wipe'] as Cause[]).map(c => [c, share(c)])) as Record<Cause, number>;
  const t = results.map(x => x.seconds / 60).sort((a, b) => a - b), q = (p: number) => t[Math.min(n - 1, Math.floor(p * n))];
  const sum = (k: Exclude<keyof Result, 'cause' | 'burn'>) => results.reduce((a, x) => a + x[k], 0);
  const avg = Object.fromEntries((['lit', 'snuffed', 'downs', 'revives', 'unveils', 'binds', 'longDarks', 'escapes', 'bindingHours'] as const).map(k => [k, sum(k) / n])) as Summary['avg'];
  const burn = Object.fromEntries((['beam', 'flare', 'camera', 'ward', 'lantern'] as const).map(k => [k, results.reduce((a, x) => a + x.burn[k], 0) / n])) as Result['burn'];
  return { n, burn, human: causes.bind + causes['dawn-humans'], causes, p25: q(0.25), p50: q(0.5), p75: q(0.75), every: sum('seconds') / Math.max(1, sum('encounters')), avg };
}

const argv = process.argv.slice(2);
const opts = (name: string) => argv.flatMap((a, i) => a === `--${name}` ? [argv[i + 1]] : []);
const opt = (name: string, fallback: string) => opts(name).at(-1) ?? fallback;
/** Values before the retune of 2026-12-29. The Long Dark could not be escaped then (SPARK 0 = no relighting by hand). */
const BEFORE = { WARD_FLAME_COOLDOWN_MS: '8000', KINDLE_CHANNEL_MS: '1000', SPARK_CHANNEL_MS: '0', PACK_EXPONENT: '0', WARD_BURN_PER_SECOND: '0.12', BINDING_HOUR_VEIL_CAP: '0.5',
  VEIL_BURN_PER_BEAM: '0.22', FLARE_VEIL_DAMAGE: '0.45', BLACKOUT_COOLDOWN_MS: '20000' };
const before = argv.includes('--before');
const overrides = { ...(before ? BEFORE : {}), ...Object.fromEntries(opts('set').map(s => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)])) };
const game = await loadGame(overrides);
const maps = opt('map', game.registry.MAP_IDS.join(',')).split(',');
const rounds = Number(opt('rounds', '200')), seed = Number(opt('seed', '1'));
const tweak: Tweak = { aim: Number(opt('aim', '1')), notice: Number(opt('notice', '1')), flareReward: opt('flare-reward', before ? 'team' : 'carrier') as Tweak['flareReward'] };
const pct = (v: number) => `${Math.round(v * 100)}`.padStart(3);
if (Object.keys(overrides).length) console.log('overrides', JSON.stringify(overrides));
console.log('map             skill    humans | human% | bind dawnH dawnU longD wipe | min p25/50/75   | s/enc | lit snuf down rev unv bind LD(esc) BH | veil burnt by beam/flare/camera/ward/lantern');
for (const skill of opt('skill', 'mid').split(',') as Skill[]) for (const id of maps) {
  const layout = game.registry.getMap(id);
  const map = { ...layout, wards: [...layout.wards, ...opts('add-ward').map((v, i) => { const [x, z] = v.split(',').map(n => Number(n) * (layout.layoutScale ?? 1)); return { id: `extra-${i}`, label: 'Extra', position: { x, y: 0, z } }; })] };
  const nav = new Nav(game, map, 1);
  for (const n of opt('humans', '2,3,4,5,6,7').split(',').map(Number)) {
    const entity = opt('entity', skill) as Skill;
    const s = summarize(Array.from({ length: rounds }, (_, i) => playRound(game, nav, n, seed * 100_003 + i * 7919 + n, skill, entity, tweak)));
    const a = s.avg;
    console.log(`${id.padEnd(17).slice(0, 17)} ${`${skill}/${entity}`.padEnd(9)} ${n} |  ${pct(s.human)}  | ${pct(s.causes.bind)}  ${pct(s.causes['dawn-humans'])}   ${pct(s.causes['dawn-unseen'])}   ${pct(s.causes['long-dark'])}  ${pct(s.causes.wipe)} | ${s.p25.toFixed(1)}/${s.p50.toFixed(1)}/${s.p75.toFixed(1)}`.padEnd(88)
      + ` | ${s.every.toFixed(0).padStart(4)}  | ${[a.lit, a.snuffed, a.downs, a.revives, a.unveils, a.binds].map(v => v.toFixed(1)).join(' ')} ${a.longDarks.toFixed(2)}(${a.escapes.toFixed(2)}) ${a.bindingHours.toFixed(1)} | ${Object.values(s.burn).map(v => v.toFixed(1)).join('/')}`);
  }
}
