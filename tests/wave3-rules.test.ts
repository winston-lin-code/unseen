import { describe, expect, it } from 'vitest';
import { getMap } from '../shared/maps/registry.js';
import { spaceOf } from '../shared/maps/space.js';
import { nearestWallFace } from '../shared/maps/mapRules.js';
import type { GrayboxMap } from '../shared/maps/types.js';
import {
  ALARM_REACH, BOMB_DAMAGE, BOMB_RADIUS, CAMERA_RANGE, HIT_HEIGHT, MAX_REWIND_MS, OMEN_DURATION_MS, OMEN_FIRST_MS, OMEN_GAP_MS, WEAPONS,
  type ReelMoment, type ReelMomentKind,
} from '../shared/wave3.js';
import {
  FIRE_JITTER_MS, NEAR_MISS_COOLDOWN_MS, PositionHistory, REEL_MAX_BYTES, REEL_MAX_MOMENTS, REEL_PRIORITY, ReelRecorder,
  alarmBeam, blastDamage, cameraCatches, clampPitch, clampRewind, crossesBeam, createWeaponState, decimateSamples, finishReload, firstTouched, mulberry32, omenActive,
  omenText, parseLoadout, pelletDirections, rayCylinderHit, rayWallDistance, scanBand, selectMoments, startOmenSchedule,
  startReload, stepBomb, stepOmens, strikeTarget, swapWeapon, tracePellet, tryFire, viewDirection,
} from '../shared/wave3Rules.js';

const facility = getMap('research-facility');
/** Yaw that looks from a toward b (yaw 0 faces -Z). */
const yawTo = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.atan2(-(b.x - a.x), -(b.z - a.z));
const box = (minX: number, maxX: number, minZ: number, maxZ: number) => ({ id: 'w', minX, maxX, minZ, maxZ, purpose: 'test' });
const tiny = { collisions: [box(-0.25, 0.25, -5, 5)] } as unknown as GrayboxMap;

describe('instant camera', () => {
  const eye = { x: 0, y: 1.6, z: 10 };
  it('catches an entity inside the cone with line of sight', () => {
    expect(cameraCatches({ collisions: [] }, eye, 0, 0, { x: 0, y: 0, z: 2 })).toBe(true);
    // Off to the side beyond the half-angle.
    expect(cameraCatches({ collisions: [] }, eye, 0, 0, { x: 6, y: 0, z: 6 })).toBe(false);
    // Out of range.
    expect(cameraCatches({ collisions: [] }, eye, 0, 0, { x: 0, y: 0, z: 10 - CAMERA_RANGE - 0.5 })).toBe(false);
    // Behind.
    expect(cameraCatches({ collisions: [] }, eye, 0, 0, { x: 0, y: 0, z: 14 })).toBe(false);
  });
  it('is blocked by walls and needs to tilt up for a clinging entity', () => {
    const wall = { collisions: [box(-2, 2, 5.8, 6.2)] };
    expect(cameraCatches(wall, eye, 0, 0, { x: 0, y: 0, z: 2 })).toBe(false);
    const above = { x: 0, y: 2.4 + 4, z: 8 };
    expect(cameraCatches({ collisions: [] }, eye, 0, 0, above)).toBe(false);
    expect(cameraCatches({ collisions: [] }, eye, 0, 1.2, above)).toBe(true);
  });
  it('uses the real facility LOS (wall between)', () => {
    // breakroom-east wall (8..20, z ~17) separates these two points.
    const from = { x: 16, y: 1.6, z: 19.5 };
    expect(cameraCatches(facility, from, yawTo(from, { x: 16, z: 15 }), 0, { x: 16, y: 0, z: 15 })).toBe(false);
    const open = { x: 16, y: 1.6, z: 10 };
    expect(cameraCatches(facility, open, yawTo(open, { x: 16, z: 15 }), 0, { x: 16, y: 0, z: 15 })).toBe(true);
  });
  it('bands scanner distances', () => {
    expect(scanBand(3)).toBe('near');
    expect(scanBand(12)).toBe('mid');
    expect(scanBand(500)).toBe('far');
  });
});

describe('wall faces', () => {
  it('finds the nearest face and its outward normal', () => {
    const face = nearestWallFace(tiny, 0.8, 0, 0.8)!;
    expect(face.normal).toEqual({ x: 1, z: 0 });
    expect(face.distance).toBeCloseTo(0.55);
    expect(nearestWallFace(tiny, -0.7, 1, 0.8)!.normal).toEqual({ x: -1, z: 0 });
    expect(nearestWallFace(tiny, 0, 5.5, 0.8)!.normal).toEqual({ x: 0, z: 1 });
    expect(nearestWallFace(tiny, 2, 0, 0.8)).toBeUndefined();
    expect(nearestWallFace(tiny, 0, 0, 0.8)).toBeUndefined(); // inside the footprint
  });
  it('detects the security wall next to the facility entity spawn', () => {
    const face = nearestWallFace(facility, 16, 16, 0.8)!;
    expect(face.collisionId).toBe('breakroom-east');
    expect(face.normal).toEqual({ x: 0, z: -1 });
    expect(nearestWallFace(facility, 16, 10, 0.8)).toBeUndefined();
  });
});

describe('the Unseen strikes one body', () => {
  const from = { x: 0, y: 0, z: 0 }, at = (x: number, z: number, y = 0) => ({ position: { x, y, z } });
  it('takes the nearest in front, never behind or through a wall', () => {
    const near = at(0, -1.2), far = at(0.2, -1.9), behind = at(0, 1.2);
    expect(strikeTarget({ collisions: [] }, from, 0, 0, [far, near, behind], 2.2)).toBe(near);
    expect(strikeTarget({ collisions: [] }, from, 0, 0, [behind], 2.2)).toBeUndefined();
    expect(strikeTarget({ collisions: [box(-2, 2, -0.8, -0.6)] }, from, 0, 0, [near], 2.2)).toBeUndefined();
  });
  it('reaches down from above when it looks down', () => {
    const below = at(0, -0.5);
    expect(strikeTarget({ collisions: [] }, { x: 0, y: 2.5, z: 0 }, 0, -1.3, [below], 2.6)).toBe(below);
  });
});

describe('pipe bombs and trip alarms', () => {
  it('hurts most close in and not at all at the edge', () => {
    expect(blastDamage(1)).toBe(BOMB_DAMAGE);
    expect(blastDamage(4)).toBeLessThan(BOMB_DAMAGE);
    expect(blastDamage(BOMB_RADIUS)).toBe(0);
  });
  it('bounces a bomb off the floor and brings it to rest', () => {
    const bomb = { position: { x: 16, y: 1.4, z: 13 }, velocity: { x: 0, y: 2, z: 6 } };
    for (let i = 0; i < 60; i++) stepBomb(spaceOf(facility), bomb, 0.05);
    expect(bomb.position.y).toBeLessThan(0.2);
    expect(bomb.position.y).toBeGreaterThan(0);
    expect(bomb.position.z).toBeLessThan(16.9);
    expect(Math.hypot(bomb.velocity.x, bomb.velocity.z)).toBeLessThan(0.5);
  });
  it('sets an alarm only on a wall in reach, and hears what crosses the beam', () => {
    const eye = { x: 16, y: 1.6, z: 15.5 };
    expect(alarmBeam(facility, { ...eye, z: 16.7 - ALARM_REACH - 1.5 }, Math.PI, 0)).toBeUndefined();
    const beam = alarmBeam(facility, eye, Math.PI, -0.5)!;
    expect(beam.to.z).toBeLessThan(beam.from.z - 1);
    const mid = { x: beam.from.x, y: 0, z: (beam.from.z + beam.to.z) / 2 };
    expect(crossesBeam(beam, mid, 1.1)).toBe(true);
    expect(crossesBeam(beam, { ...mid, y: 2.5 }, 1.1)).toBe(false);
    expect(crossesBeam(beam, { ...mid, x: mid.x + 1 }, 1.1)).toBe(false);
  });
});

describe('swept paths', () => {
  it('hits the first target swept by the leap', () => {
    const targets = [{ id: 'far', p: { x: 0, z: -6 } }, { id: 'near', p: { x: 0.9, z: -2 } }, { id: 'wide', p: { x: 3, z: -1 } }];
    expect(firstTouched({ x: 0, z: 0 }, { x: 0, z: -8 }, targets, t => t.p, 1.1)?.id).toBe('near');
    expect(firstTouched({ x: 0, z: 0 }, { x: 0, z: -1 }, targets, t => t.p, 1.1)).toBeUndefined();
  });
});

describe('hitscan', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  it('ray vs cylinder respects radius and height', () => {
    const forward = viewDirection(0, 0);
    expect(rayCylinderHit(eye, forward, 60, { x: 0, y: 0, z: -10 })).toBeCloseTo(10 - 0.45);
    expect(rayCylinderHit(eye, forward, 60, { x: 0.6, y: 0, z: -10 })).toBeUndefined();
    expect(rayCylinderHit(eye, forward, 5, { x: 0, y: 0, z: -10 })).toBeUndefined(); // out of range
    // Ray passes over a body standing lower than the eye line minus height.
    expect(rayCylinderHit(eye, forward, 60, { x: 0, y: -1, z: -10 })).toBeUndefined();
    // Clinging body (y 2.4) is above a level shot but hit when aiming up.
    expect(rayCylinderHit(eye, forward, 60, { x: 0, y: 2.4, z: -6 })).toBeUndefined();
    expect(rayCylinderHit(eye, viewDirection(0, Math.atan2(1.5, 6)), 60, { x: 0, y: 2.4, z: -6 })).toBeDefined();
    expect(HIT_HEIGHT).toBeGreaterThan(1.6);
  });
  it('walls and the floor stop the ray before the target', () => {
    const map = { collisions: [box(-2, 2, -5.2, -4.8)] };
    const forward = viewDirection(0, 0);
    expect(rayWallDistance(map, eye, forward, 60)).toBeCloseTo(4.8);
    const shot = tracePellet(map, eye, forward, 60, [{ id: 'e', base: { x: 0, y: 0, z: -10 } }]);
    expect(shot.targetId).toBeUndefined();
    expect(shot.point.z).toBeCloseTo(-4.8);
    const clear = tracePellet({ collisions: [] }, eye, forward, 60, [{ id: 'e', base: { x: 0, y: 0, z: -10 } }]);
    expect(clear.targetId).toBe('e');
    const down = viewDirection(0, -Math.PI / 4);
    expect(rayWallDistance({ collisions: [] }, eye, down, 60)).toBeCloseTo(1.6 * Math.SQRT2);
    expect(tracePellet({ collisions: [] }, eye, forward, 20, []).distance).toBe(20);
  });
  it('rewinds no further than MAX_REWIND_MS and interpolates history', () => {
    expect(clampRewind(1000 - 5000, 1000)).toBe(1000 - MAX_REWIND_MS);
    expect(clampRewind(1200, 1000)).toBe(1000);
    expect(clampRewind('x', 1000)).toBe(1000);
    expect(clampRewind(900, 1000)).toBe(900);
    const h = new PositionHistory(1000);
    for (let t = 0; t <= 3000; t += 50) h.push(t, { x: t / 100, y: 0, z: 0 });
    expect(h.size).toBeLessThanOrEqual(23);
    expect(h.at(2975)!.x).toBeCloseTo(29.75);
    expect(h.at(0)!.x).toBeCloseTo(h.at(1900)!.x); // clamped to the oldest kept sample
    expect(h.at(3025, 3050, { x: 31, y: 0, z: 0 })!.x).toBeCloseTo(30.5);
  });
  it('seeded spread stays inside the weapon cone and is deterministic', () => {
    const a = pelletDirections(0.3, 0.1, WEAPONS.shotgun, mulberry32(7));
    const b = pelletDirections(0.3, 0.1, WEAPONS.shotgun, mulberry32(7));
    expect(a).toHaveLength(WEAPONS.shotgun.pellets);
    expect(a).toEqual(b);
    const center = viewDirection(0.3, 0.1);
    for (const d of a) {
      const cos = d.x * center.x + d.y * center.y + d.z * center.z;
      expect(Math.acos(Math.min(1, cos))).toBeLessThanOrEqual(WEAPONS.shotgun.spread * 1.05);
    }
    expect(clampPitch(9)).toBe(1.45);
    expect(clampPitch(Number.NaN)).toBe(0);
  });
});

describe('ammo, reload and fire interval', () => {
  it('starts full, consumes, enforces interval and refuses the wrong weapon', () => {
    const w = createWeaponState('rifle');
    expect(w.ammo.rifle).toEqual({ mag: 30, reserve: 90 });
    expect(w.ammo.pistol).toEqual({ mag: 18, reserve: 72 });
    expect(tryFire(w, 'pistol', 1000, 0)).toBe('notEquipped');
    expect(tryFire(w, 'rifle', 1000, 0)).toBeUndefined();
    expect(tryFire(w, 'rifle', 1000 + WEAPONS.rifle.interval - FIRE_JITTER_MS - 1, 1000)).toBe('tooSoon');
    expect(tryFire(w, 'rifle', 1000 + WEAPONS.rifle.interval, 1000)).toBeUndefined();
    expect(w.ammo.rifle!.mag).toBe(28);
  });
  it('reloads from reserve after reloadMs, refuses when full, and swap cancels', () => {
    const w = createWeaponState('shotgun');
    expect(startReload(w, 0)).toBe(false); // full
    let t = 0;
    for (let i = 0; i < WEAPONS.shotgun.magazine; i++) { expect(tryFire(w, 'shotgun', t, t - 1000)).toBeUndefined(); t += 1000; }
    t -= 1000; // The final round starts the reload.
    expect(w.reloadUntil).toBe(t + WEAPONS.shotgun.reloadMs);
    expect(startReload(w, t)).toBe(false);
    expect(tryFire(w, 'shotgun', t + 100, 0)).toBe('reloading');
    expect(finishReload(w, t + WEAPONS.shotgun.reloadMs - 1)).toBe(false);
    expect(finishReload(w, t + WEAPONS.shotgun.reloadMs)).toBe(true);
    expect(w.ammo.shotgun).toEqual({ mag: 8, reserve: 24 });
    tryFire(w, 'shotgun', t + 5000, 0);
    expect(startReload(w, t + 5000)).toBe(true);
    expect(swapWeapon(w, t + 5100)).toBe('pistol');
    expect(w.reloadUntil).toBeUndefined();
    expect(w.ammo.shotgun!.mag).toBe(7);
    expect(swapWeapon(w, t + 5100)).toBe('shotgun');
  });
  it('pistol reloads from its own clips and an empty primary reserve cannot reload', () => {
    const w = createWeaponState('rifle');
    swapWeapon(w, 0);
    w.ammo.pistol!.mag = 0;
    expect(startReload(w, 0)).toBe(true);
    finishReload(w, WEAPONS.pistol.reloadMs);
    expect(w.ammo.pistol).toEqual({ mag: 18, reserve: 54 });
    swapWeapon(w, 10000);
    w.ammo.rifle = { mag: 0, reserve: 0 };
    expect(startReload(w, 10_000)).toBe(false);
  });
  it('restarts a cancelled empty reload on re-equip and respects the final reserve round', () => {
    const w = createWeaponState('rifle');
    w.ammo.rifle = { mag: 1, reserve: 1 };
    expect(tryFire(w, 'rifle', 1000, 0)).toBeUndefined();
    expect(w.reloadUntil).toBe(1000 + WEAPONS.rifle.reloadMs);
    swapWeapon(w, 1200);
    expect(w.reloadUntil).toBeUndefined();
    swapWeapon(w, 1600);
    const ready = 1600 + WEAPONS.rifle.reloadMs;
    expect(w.reloadUntil).toBe(ready);
    expect(tryFire(w, 'rifle', ready, 1000)).toBeUndefined();
    expect(w.ammo.rifle).toEqual({ mag: 0, reserve: 0 });
    expect(w.reloadUntil).toBeUndefined();
    expect(tryFire(w, 'rifle', ready + 500, ready)).toBe('empty');
  });
  it('validates loadouts', () => {
    expect(parseLoadout({ type: 'setLoadout', tool: 'scanner' })).toEqual({ tool: 'scanner' });
    expect(parseLoadout({ type: 'setLoadout', primary: 'shotgun', tool: 'medkit' })).toEqual({ tool: 'medkit', primary: 'shotgun' });
    for (const bad of [{ tool: 'bazooka' }, { primary: 'pistol' }, { tool: 'camera', primary: 'minigun' }, {}, { tool: '__proto__' }, null])
      expect(parseLoadout(bad)).toBeUndefined();
  });
});

describe('omens', () => {
  it('schedules the first omen, one at a time, then a gap in range', () => {
    const s = startOmenSchedule(0);
    expect(s.nextAt).toBe(OMEN_FIRST_MS);
    expect(stepOmens(s, OMEN_FIRST_MS - 1, () => 0).started).toBeUndefined();
    const first = stepOmens(s, OMEN_FIRST_MS, () => 0).started!;
    expect(first.kind).toBe('flicker');
    expect(first.endsAt).toBe(OMEN_FIRST_MS + OMEN_DURATION_MS.flicker);
    expect(s.nextAt).toBe(first.endsAt + OMEN_GAP_MS[0]);
    expect(omenActive(s, 'flicker', OMEN_FIRST_MS + 1)).toBe(true);
    expect(omenActive(s, 'hush', OMEN_FIRST_MS + 1)).toBe(false);
    // No second omen while one runs, even if nextAt were due.
    expect(stepOmens(s, first.endsAt - 1, () => 0).started).toBeUndefined();
    const end = stepOmens(s, first.endsAt, () => 0);
    expect(end.ended?.kind).toBe('flicker');
    expect(end.started).toBeUndefined();
    const second = stepOmens(s, s.nextAt, () => 0).started!;
    expect(second.kind).not.toBe('flicker');
    const gaps: number[] = [];
    const rng = mulberry32(3);
    const t = startOmenSchedule(0);
    let now = 0;
    for (let i = 0; i < 40; i++) {
      now = t.nextAt; const started = stepOmens(t, now, rng).started!;
      gaps.push(t.nextAt - started.endsAt);
      now = started.endsAt; stepOmens(t, now, rng);
    }
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(OMEN_GAP_MS[0]);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(OMEN_GAP_MS[1]);
    expect(omenText('bell')).toBe('The Bell: A bell tolls where the Unseen stands.');
  });
});

describe('reveal reel', () => {
  const subject = (id: string, x: number, z: number, alive = true) => ({ id, name: id, role: 'human' as const, position: { x, z }, alive, clinging: false, lantern: false });
  it('samples every REEL_SAMPLE_MS, rounds to 0.1 m, packs flags and skips unchanged samples', () => {
    const r = new ReelRecorder('research-facility', 10_000);
    expect(r.sample(10_000, [subject('a', 1.234, -2.06), { ...subject('e', 0, 0), role: 'entity' as const, clinging: true }])).toBe(true);
    expect(r.sample(10_500, [subject('a', 5, 5)])).toBe(false);
    expect(r.sample(11_000, [subject('a', 1.234, -2.06), { ...subject('e', 0, 0), role: 'entity' as const, clinging: true }])).toBe(true);
    r.sample(12_000, [{ ...subject('a', 2, 2, false), lantern: true }, { ...subject('e', 0, 0), role: 'entity' as const }]);
    const reel = r.finish(13_000, 'humans');
    const a = reel.tracks.find(t => t.id === 'a')!, e = reel.tracks.find(t => t.id === 'e')!;
    expect(a.samples).toEqual([0, 1.2, -2.1, 1, 2, 2, 2, 4]);
    expect(e.samples).toEqual([0, 0, 0, 3, 2, 0, 0, 1]);
    expect(reel).toMatchObject({ mapId: 'research-facility', durationSec: 3, winner: 'humans' });
  });
  it('keeps the 12 highest-priority moments in chronological order', () => {
    const kinds: ReelMomentKind[] = ['nearMiss', 'ward', 'snuff', 'photo', 'mimic', 'pounce', 'down', 'bind', 'feed', 'kill'];
    const moments: ReelMoment[] = [];
    for (let i = 0; i < 40; i++) moments.push({ t: i, kind: kinds[i % kinds.length], text: `${i}`, position: { x: 0, z: 0 } });
    const picked = selectMoments(moments);
    expect(picked).toHaveLength(REEL_MAX_MOMENTS);
    expect(picked.map(m => m.t)).toEqual([...picked.map(m => m.t)].sort((x, y) => x - y));
    const minPicked = Math.min(...picked.map(m => REEL_PRIORITY[m.kind]));
    expect(picked.filter(m => m.kind === 'kill')).toHaveLength(4);
    expect(moments.filter(m => REEL_PRIORITY[m.kind] > minPicked).every(m => picked.includes(m))).toBe(true);
  });
  it('throttles near misses per human', () => {
    const r = new ReelRecorder('m', 0);
    const human = { id: 'h', name: 'Ann', position: { x: 0, z: 0 } };
    expect(r.nearMiss(1000, human, { position: { x: 2, z: 0 } })).toBe(true);
    expect(r.nearMiss(2000, human, { position: { x: 2, z: 0 } })).toBe(false);
    expect(r.nearMiss(1000 + NEAR_MISS_COOLDOWN_MS, human, { position: { x: 4, z: 0 } })).toBe(false);
    expect(r.nearMiss(1000 + NEAR_MISS_COOLDOWN_MS, human, { position: { x: 1, z: 1 } })).toBe(true);
    expect(r.finish(60_000, 'none').moments.map(m => m.kind)).toEqual(['nearMiss', 'nearMiss']);
  });
  it('stays under the size cap for a 15 minute, 8 player round', () => {
    const r = new ReelRecorder('ashgrove-manor', 0);
    const rng = mulberry32(11);
    const pos = Array.from({ length: 8 }, () => ({ x: (rng() - 0.5) * 90, z: (rng() - 0.5) * 66 }));
    for (let t = 0; t <= 15 * 60_000; t += 1000) {
      for (const p of pos) { p.x += (rng() - 0.5) * 9; p.z += (rng() - 0.5) * 9; }
      r.sample(t, pos.map((p, i) => ({ ...subject(`p-${i}abcdefg`, p.x - 0.0123, p.z + 0.0456), role: i ? 'human' as const : 'entity' as const, lantern: rng() < 0.3 })));
      if (t % 7000 === 0) r.moment(t, 'nearMiss', 'Someone passed within reach of the Unseen', pos[1], 'p-1');
    }
    const reel = r.finish(15 * 60_000, 'entity');
    const bytes = JSON.stringify(reel).length;
    expect(bytes).toBeLessThanOrEqual(REEL_MAX_BYTES);
    expect(reel.tracks).toHaveLength(8);
    expect(reel.tracks.every(t => t.samples.length % 4 === 0 && t.samples.length >= 4 * 300)).toBe(true);
    expect(reel.moments.length).toBeLessThanOrEqual(REEL_MAX_MOMENTS);
    expect(decimateSamples([0, 1, 1, 1, 1, 2, 2, 1, 2, 3, 3, 1], 2)).toEqual([0, 1, 1, 1, 2, 3, 3, 1]);
  });
});

describe('shots and cover height', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const footprint = { id: 'c', minX: -1, maxX: 1, minZ: -5, maxZ: -4, purpose: 'cover' };
  const box = (y: number, h: number) => ({ id: 'c-box', kind: 'cover' as const, position: { x: 0, y, z: -4.5 }, size: { x: 2, y: h, z: 1 }, color: 0, collisionId: 'c' });
  const target = [{ id: 'e', base: { x: 0, y: 0, z: -10 } }];

  it('flies over low cover but stops at a full wall', () => {
    expect(tracePellet({ collisions: [footprint], geometry: [box(0.5, 1)] }, eye, forward, 60, target).targetId).toBe('e');
    expect(tracePellet({ collisions: [footprint], geometry: [box(2, 4)] }, eye, forward, 60, target).targetId).toBeUndefined();
    // No visual box: the footprint counts as full height.
    expect(rayWallDistance({ collisions: [footprint] }, eye, forward, 60)).toBeCloseTo(4);
  });

  it('a downward shot hits the top of low cover', () => {
    const down = viewDirection(0, -Math.atan(0.6 / 4.5));
    const d = rayWallDistance({ collisions: [footprint], geometry: [box(0.5, 1)] }, eye, down, 60);
    expect(eye.y + down.y * d).toBeCloseTo(1, 1);
  });

  it('falls off with distance, never below half', async () => {
    const { damageAt } = await import('../shared/wave3Rules');
    const rifle = { damage: 14, range: 60 };
    expect(damageAt(rifle, 10)).toBe(14);
    expect(damageAt(rifle, 60)).toBe(7);
    expect(damageAt(rifle, 40)).toBeGreaterThan(7);
    expect(damageAt(rifle, 40)).toBeLessThan(14);
  });
});
