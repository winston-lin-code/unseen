import { describe, expect, it } from 'vitest';
import { calculateMovementDelta, normalizeMovementIntent } from '../shared/gameRules';
import { getMap } from '../shared/maps/registry';
import { pointBlocked, pointInBounds } from '../shared/maps/mapRules';
import type { WardState } from '../shared/protocol';
import {
  AMBUSH_STILL_MS, BASE_ATTACK_DAMAGE, BATTERY_DRAIN_SECONDS, BATTERY_RECHARGE_SECONDS, DECOY_RANGE,
  HUNGER_RISE_PER_SECOND, MAX_FLARES, LANTERN_BURN_PER_SECOND, pickHumanUse,
  BIND_CHANNEL_MS, FLARE_VEIL_DAMAGE, KINDLE_CHANNEL_MS, PACK_SIZE, SNUFF_CHANNEL_MIN_MS, SNUFF_CHANNEL_MS, SPARK_CHANNEL_MS, UNVEIL_MS, VEIL_BURN_PER_BEAM,
  WARD_FLAME_COOLDOWN_MS, flameCooldownMs, kindleChannel, packFactor, snuffChannelMs,
  BINDING_HOUR_VEIL_CAP, DARK_BATTERY_DRAIN_MULTIPLIER, FOCUS_DRAIN_MULTIPLIER, FOCUS_HALF_ANGLE, FOCUS_RANGE,
  LIT_REGION_BATTERY_GAIN_PER_SECOND, LONG_DARK_GRACE_MS, LONG_DARK_MS, VEIL_AFTER_UNVEIL, VEIL_REGEN_DELAY_MS,
  VEIL_REGEN_PER_SECOND, WARD_BURN_PER_SECOND, WARD_REGION_RADIUS,
  flareVeil, initialLitWardIds, lightRegionAt, nearBurningWard, roundedPosition, stepVeil, timerWinner, updateObjectives,
  veilBurnRate, veilRegenRate, walkableAlong, type ObjectiveState, type VeilState,
  ambushReady, attackDamage, consumeAmbush, consumeFlare, containmentScore, decoyPosition, entitySpeedMultiplier,
  inFlashlightCone, insideBlackout, isAbilityName, isInteractAction, lineOfSightClear, motionBearing, segmentHitsBox,
  stepFlashlight, stepHunger, toggleFlashlight, updateAmbush, yawForward,
  type AmbushState, type FlashlightState,
} from '../shared/features';

describe('motion detector bearing', () => {
  it('matches the movement yaw convention', () => {
    const intent = normalizeMovementIntent({ forward: 1, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0.7 });
    const move = calculateMovementDelta(intent, 'human', 1000, 1050);
    const f = yawForward(0.7);
    expect(move.dx / Math.hypot(move.dx, move.dz)).toBeCloseTo(f.x);
    expect(move.dz / Math.hypot(move.dx, move.dz)).toBeCloseTo(f.z);
    const right = calculateMovementDelta({ ...intent, forward: 0, strafe: 1 }, 'human', 1000, 1050);
    expect(motionBearing({ x: 0, z: 0 }, 0.7, { x: right.dx * 100, z: right.dz * 100 })).toBe('right');
  });

  it.each([
    [0, { x: 0, z: -5 }, 'ahead'], [0, { x: 0, z: 5 }, 'behind'], [0, { x: 5, z: 0 }, 'right'], [0, { x: -5, z: 0 }, 'left'],
    [Math.PI / 2, { x: -5, z: 0 }, 'ahead'], [Math.PI / 2, { x: 0, z: -5 }, 'right'], [Math.PI, { x: 0, z: 5 }, 'ahead'],
  ] as const)('yaw %s sees %o as %s', (yaw, target, bearing) => {
    expect(motionBearing({ x: 0, z: 0 }, yaw, target)).toBe(bearing);
  });
});

describe('flashlight line of sight and cone', () => {
  const box = { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
  it('detects segment vs box intersections', () => {
    expect(segmentHitsBox({ x: -5, z: 0 }, { x: 5, z: 0 }, box)).toBe(true);
    expect(segmentHitsBox({ x: -5, z: 2 }, { x: 5, z: 2 }, box)).toBe(false);
    expect(segmentHitsBox({ x: -5, z: -5 }, { x: -2, z: -2 }, box)).toBe(false);
    expect(segmentHitsBox({ x: 0, z: -5 }, { x: 0, z: 5 }, box)).toBe(true);
    expect(lineOfSightClear({ collisions: [{ id: 'w', purpose: '', ...box }] }, { x: -5, z: 0 }, { x: 5, z: 0 })).toBe(false);
  });

  it('blocks exposure through facility walls', () => {
    const map = getMap('research-facility');
    // reception-south wall spans x -26..-18 at z 7.
    expect(lineOfSightClear(map, { x: -22, z: 10 }, { x: -22, z: 4 })).toBe(false);
    expect(lineOfSightClear(map, { x: -22, z: 4 }, { x: -22, z: 0 })).toBe(true);
  });

  it('uses a ~22 degree cone out to 9 m', () => {
    expect(inFlashlightCone({ x: 0, z: 0 }, 0, { x: 0, z: -8.9 })).toBe(true);
    expect(inFlashlightCone({ x: 0, z: 0 }, 0, { x: 0, z: -9.5 })).toBe(false);
    expect(inFlashlightCone({ x: 0, z: 0 }, 0, { x: Math.tan(0.3), z: -1 })).toBe(true); // ~17 deg
    expect(inFlashlightCone({ x: 0, z: 0 }, 0, { x: Math.tan(0.45), z: -1 })).toBe(false); // ~26 deg
    expect(inFlashlightCone({ x: 0, z: 0 }, 0, { x: 0, z: 3 })).toBe(false);
  });
});

describe('flashlight battery', () => {
  it('drains in ~90 s on, recharges in ~45 s off, and dies at zero', () => {
    const light: FlashlightState = { wanted: true, battery: 1 };
    expect(stepFlashlight(light, BATTERY_DRAIN_SECONDS / 2, false)).toBe(true);
    expect(light.battery).toBeCloseTo(0.5);
    expect(stepFlashlight(light, BATTERY_DRAIN_SECONDS, false)).toBe(false);
    expect(light).toEqual({ wanted: false, battery: 0 });
    // Cannot relight until the battery passes 15%.
    stepFlashlight(light, BATTERY_RECHARGE_SECONDS * 0.1, false);
    expect(toggleFlashlight(light)).toBe(false);
    expect(light.wanted).toBe(false);
    stepFlashlight(light, BATTERY_RECHARGE_SECONDS * 0.1, false);
    expect(toggleFlashlight(light)).toBe(true);
    expect(light.wanted).toBe(true);
    expect(light.battery).toBeCloseTo(0.2);
  });

  it('is forced off without drain inside a blackout and while downed', () => {
    const light: FlashlightState = { wanted: true, battery: 0.5 };
    expect(stepFlashlight(light, 1, true)).toBe(false);
    expect(light.wanted).toBe(true);
    expect(light.battery).toBeGreaterThanOrEqual(0.5);
    expect(stepFlashlight(light, 1, false, false)).toBe(false);
    expect(stepFlashlight(light, 1, false)).toBe(true);
  });

  it('checks blackout radius and expiry', () => {
    const blackouts = [{ id: 'b', position: { x: 0, y: 0, z: 0 }, radius: 10, until: 1000 }];
    expect(insideBlackout({ x: 9, z: 0 }, blackouts, 500)).toBe(true);
    expect(insideBlackout({ x: 11, z: 0 }, blackouts, 500)).toBe(false);
    expect(insideBlackout({ x: 1, z: 0 }, blackouts, 1000)).toBe(false);
  });
});

describe('flare charges', () => {
  it('consumes three Hunt charges and refuses the fourth; Sandbox is unlimited', () => {
    let flares: number | undefined = MAX_FLARES;
    for (let i = 0; i < 3; i++) {
      const use = consumeFlare(flares, 'hunt');
      expect(use.ok).toBe(true);
      flares = use.flares;
    }
    expect(flares).toBe(0);
    expect(consumeFlare(flares, 'hunt')).toEqual({ ok: false, flares: 0 });
    expect(consumeFlare(0, 'sandbox').ok).toBe(true);
  });
});

describe('hunger, ambush and attack damage', () => {
  const near = { nearHuman: true, exposed: false, marked: false, revealed: false };
  it('rises only while stalking unseen near humans and drains while exposed', () => {
    expect(stepHunger(0, 10, near)).toBeCloseTo(10 * HUNGER_RISE_PER_SECOND);
    expect(stepHunger(0, 10, { ...near, nearHuman: false })).toBe(0);
    expect(stepHunger(0.5, 10, { ...near, marked: true })).toBe(0.5);
    expect(stepHunger(0.5, 10, { ...near, revealed: true })).toBe(0.5);
    expect(stepHunger(0.5, 1, { ...near, exposed: true })).toBeLessThan(0.5);
    expect(stepHunger(0.99, 100, near)).toBe(1);
    expect(stepHunger(Number.NaN, 1, near)).toBeGreaterThan(0);
  });

  it('doubles damage when starving and adds 50% from ambush', () => {
    expect(attackDamage(false, false)).toBe(BASE_ATTACK_DAMAGE);
    expect(attackDamage(true, false)).toBe(BASE_ATTACK_DAMAGE * 2);
    expect(attackDamage(false, true)).toBe(Math.round(BASE_ATTACK_DAMAGE * 1.5));
    expect(attackDamage(true, true)).toBe(BASE_ATTACK_DAMAGE * 3);
  });

  it('arms ambush after 2 s crouched and still, for 1 s after standing', () => {
    const state: AmbushState = { windowUntil: 0 };
    updateAmbush(state, true, false, 1000);
    expect(ambushReady(state, 1000 + AMBUSH_STILL_MS - 1)).toBe(false);
    expect(ambushReady(state, 1000 + AMBUSH_STILL_MS)).toBe(true);
    updateAmbush(state, false, false, 3500);
    expect(ambushReady(state, 4500)).toBe(true);
    expect(ambushReady(state, 4501)).toBe(false);
    // A short crouch or moving while crouched does not arm it.
    const brief: AmbushState = { windowUntil: 0 };
    updateAmbush(brief, true, false, 0);
    updateAmbush(brief, true, true, 1000);
    updateAmbush(brief, false, false, 2500);
    expect(ambushReady(brief, 2600)).toBe(false);
    // Consuming clears the window.
    updateAmbush(state, true, false, 10_000);
    updateAmbush(state, false, false, 12_500);
    consumeAmbush(state, 12_600);
    expect(ambushReady(state, 12_700)).toBe(false);
  });

  it('slows an exposed entity and boosts the starving burst', () => {
    expect(entitySpeedMultiplier(100, 200, 0)).toBeCloseTo(0.8);
    expect(entitySpeedMultiplier(100, 0, 200)).toBeCloseTo(1.25);
    expect(entitySpeedMultiplier(300, 200, 200)).toBe(1);
  });
});

describe('decoy placement', () => {
  it('lands up to 10 m ahead on open floor', () => {
    const map = getMap('research-facility');
    const open = decoyPosition(map, { x: -16.5, y: 0, z: 13 }, 0); // north through the open hall
    expect(open.z).toBeCloseTo(13 - DECOY_RANGE);
    expect(open.x).toBeCloseTo(-16.5);
  });

  it('stops short of walls and bounds', () => {
    const map = getMap('research-facility');
    const blocked = decoyPosition(map, { x: -22, y: 0, z: 10 }, 0); // reception-south wall at z 7
    expect(blocked.z).toBeGreaterThan(7);
    expect(pointBlocked(map, blocked.x, blocked.z)).toBe(false);
    const edge = decoyPosition(map, { x: 28, y: 0, z: 0 }, -Math.PI / 2); // facing +X into the shell
    expect(pointInBounds(map, edge.x, edge.z)).toBe(true);
    expect(pointBlocked(map, edge.x, edge.z)).toBe(false);
  });
});

describe('wards, lanterns and containment', () => {
  it('reports HUD containment as the lit ward count', () => {
    expect(containmentScore([{ lit: true }, { lit: false }, { lit: true }])).toBe(2);
    expect(containmentScore(undefined)).toBe(0);
  });

  it('orders human use: bind > revive > kindle > take flame > pick up > grab', () => {
    const all = { bind: true, revive: true, kindle: true, takeFlame: true, pickUp: true, grab: true };
    expect(pickHumanUse(all)).toBe('bind');
    expect(pickHumanUse({ ...all, bind: false })).toBe('revive');
    expect(pickHumanUse({ ...all, bind: false, revive: false })).toBe('kindle');
    expect(pickHumanUse({ takeFlame: true, pickUp: true, grab: true })).toBe('takeFlame');
    expect(pickHumanUse({ pickUp: true, grab: true })).toBe('pickUp');
    expect(pickHumanUse({ grab: true })).toBe('grab');
    expect(pickHumanUse({})).toBeUndefined();
  });

  it('burns the entity 0.10/s per nearby lantern carrier, stacking with beams and ward light', () => {
    expect(veilBurnRate(0, false, 1)).toBeCloseTo(LANTERN_BURN_PER_SECOND);
    expect(veilBurnRate(0, false, 2)).toBeCloseTo(2 * LANTERN_BURN_PER_SECOND);
    expect(veilBurnRate(1, true, 1)).toBeCloseTo(VEIL_BURN_PER_BEAM + WARD_BURN_PER_SECOND + LANTERN_BURN_PER_SECOND);
  });
});

describe('client field validation', () => {
  it('accepts only known ability and interact names', () => {
    for (const name of ['attack', 'blackout', 'decoy', 'flashlight', 'motion', 'flare']) expect(isAbilityName(name)).toBe(true);
    for (const name of ['heal', '', 'constructor', '__proto__', 1, null, undefined, {}]) expect(isAbilityName(name)).toBe(false);
    for (const action of ['grab', 'drop', 'throw', 'use']) expect(isInteractAction(action)).toBe(true);
    for (const action of ['revive', 'toString', 2, null]) expect(isInteractAction(action)).toBe(false);
  });
});

const W = (id: string, x: number, z: number, lit: boolean): WardState =>
  ({ id, label: id, position: { x, y: 0, z }, lit, progress: lit ? 1 : 0, region: WARD_REGION_RADIUS });

describe('veil, focus beam and binding', () => {
  const fresh = (): VeilState => ({ veil: 1, lastBurnAt: 0, immuneUntil: 0 });

  it('narrows the focused beam to ~10 degrees and reaches 14 m', () => {
    const narrow = (t: { x: number; z: number }) => inFlashlightCone({ x: 0, z: 0 }, 0, t, FOCUS_RANGE, FOCUS_HALF_ANGLE);
    expect(narrow({ x: 0, z: -13.9 })).toBe(true);
    expect(narrow({ x: 0, z: -14.5 })).toBe(false);
    expect(narrow({ x: Math.tan(0.15), z: -1 })).toBe(true); // ~8.6 deg
    expect(narrow({ x: Math.tan(0.3), z: -1 })).toBe(false); // ~17 deg: normal beam only
  });

  it('drains the battery 4x while focusing', () => {
    const normal: FlashlightState = { wanted: true, battery: 1 };
    const focused: FlashlightState = { wanted: true, battery: 1 };
    stepFlashlight(normal, 5, false, true, false);
    stepFlashlight(focused, 5, false, true, true);
    expect(1 - focused.battery).toBeCloseTo((1 - normal.battery) * FOCUS_DRAIN_MULTIPLIER);
  });

  it('stacks burn across focused beams (three burn three times as fast); unfocused beams do nothing', () => {
    const solo = fresh();
    expect(stepVeil(solo, veilBurnRate(1, false), 1, 10_000)).toBe(false);
    expect(solo.veil).toBeCloseTo(1 - VEIL_BURN_PER_BEAM);
    const trio = fresh();
    let unveiled = false, t = 10_000;
    for (let i = 0; i < 200 && !unveiled; i++) { t += 50; unveiled = stepVeil(trio, veilBurnRate(3, false), 0.05, t); }
    expect(unveiled).toBe(true);
    const expectedMs = 1000 / (3 * VEIL_BURN_PER_BEAM);
    expect(t - 10_000).toBeGreaterThanOrEqual(Math.floor(expectedMs));
    expect(t - 10_000).toBeLessThanOrEqual(expectedMs + 100);
    const unfocused = fresh();
    expect(veilBurnRate(0, false)).toBe(0);
    expect(stepVeil(unfocused, veilBurnRate(0, false), 5, 10_000)).toBe(false);
    expect(unfocused.veil).toBe(1);
  });

  it('regenerates only after 3 s without burns; blackout, lit regions and the dark scale it', () => {
    const v: VeilState = { veil: 0.5, lastBurnAt: 10_000, immuneUntil: 0 };
    stepVeil(v, 0, 1, 10_000 + VEIL_REGEN_DELAY_MS - 1);
    expect(v.veil).toBe(0.5);
    stepVeil(v, 0, 1, 10_000 + VEIL_REGEN_DELAY_MS);
    expect(v.veil).toBeCloseTo(0.58);
    expect(veilRegenRate(false, 'none')).toBeCloseTo(VEIL_REGEN_PER_SECOND);
    expect(veilRegenRate(true, 'none')).toBeCloseTo(0.15);
    expect(veilRegenRate(false, 'lit')).toBeCloseTo(0.04);
    expect(veilRegenRate(false, 'dark')).toBeCloseTo(0.12);
    stepVeil(v, 0, 1, 20_000, veilRegenRate(true, 'none'));
    expect(v.veil).toBeCloseTo(0.73);
    stepVeil(v, 0, 100, 30_000);
    expect(v.veil).toBe(1);
    // A burn resets the delay.
    stepVeil(v, veilBurnRate(1, false), 0.5, 31_000);
    stepVeil(v, 0, 1, 32_000);
    expect(v.veil).toBeCloseTo(1 - VEIL_BURN_PER_BEAM / 2);
  });

  it('flares burn a fixed share of the veil and respect post-bind immunity', () => {
    const v = fresh();
    expect(flareVeil(v, 1000)).toBe(false);
    expect(v.veil).toBeCloseTo(1 - FLARE_VEIL_DAMAGE);
    const needed = Math.ceil(1 / FLARE_VEIL_DAMAGE);
    for (let i = 2; i < needed; i++) expect(flareVeil(v, 1000 + i)).toBe(false);
    expect(flareVeil(v, 1200)).toBe(true);
    expect(v.veil).toBe(0);
    const immune: VeilState = { veil: 1, lastBurnAt: 0, immuneUntil: 5000 };
    expect(flareVeil(immune, 4000)).toBe(false);
    expect(stepVeil(immune, veilBurnRate(3, true), 1, 4000)).toBe(false);
    expect(immune.veil).toBe(1);
    expect(VEIL_AFTER_UNVEIL).toBeGreaterThan(0);
  });

  it('slows the unveiled entity to 60% regardless of other effects', () => {
    expect(entitySpeedMultiplier(100, 0, 200, 500)).toBeCloseTo(0.6);
    expect(entitySpeedMultiplier(600, 0, 0, 500)).toBe(1);
  });

  it('pushes back along walkable floor only', () => {
    const map = getMap('research-facility');
    const pushed = walkableAlong(map, { x: -22, y: 0, z: 9 }, { x: 0, z: -1 }, 3); // wall at z 7
    expect(pushed.z).toBeGreaterThan(7);
    expect(walkableAlong(map, { x: 0, y: 0, z: 0 }, { x: 0, z: 0 }, 3)).toMatchObject({ x: 0, z: 0 });
  });
});

describe('ward light: burn, snuff and regional batteries', () => {
  const wards = [W('a', 0, 0, true), W('b', 30, 0, false)];

  it('burns the entity near a lit ward unless the ward sits in an active blackout', () => {
    expect(nearBurningWard({ x: 5, z: 0 }, wards, [], 0)).toBe(true);
    expect(nearBurningWard({ x: 7, z: 0 }, wards, [], 0)).toBe(false);
    expect(nearBurningWard({ x: 30, z: 1 }, wards, [], 0)).toBe(false); // unlit ward
    const blackout = [{ id: 'b', position: { x: 4, y: 0, z: 0 }, radius: 10, until: 1000 }];
    expect(nearBurningWard({ x: 5, z: 0 }, wards, blackout, 500)).toBe(false);
    expect(nearBurningWard({ x: 5, z: 0 }, wards, blackout, 1000)).toBe(true); // expired
    expect(veilBurnRate(0, true)).toBeCloseTo(WARD_BURN_PER_SECOND);
    // A full snuff in the light costs veil but never unveils on its own.
    const v: VeilState = { veil: 1, lastBurnAt: 0, immuneUntil: 0 };
    for (let t = 50; t <= SNUFF_CHANNEL_MS; t += 50) stepVeil(v, veilBurnRate(0, true), 0.05, t);
    expect(v.veil).toBeCloseTo(1 - SNUFF_CHANNEL_MS / 1000 * WARD_BURN_PER_SECOND, 2);
    expect(v.veil).toBeGreaterThan(0.4);
  });

  it('classifies lit regions by ward radius', () => {
    expect(lightRegionAt({ x: 13, z: 0 }, wards)).toBe('lit');
    expect(lightRegionAt({ x: 15, z: 0 }, wards)).toBe('dark');
    expect(lightRegionAt({ x: 30, z: 0 }, wards)).toBe('dark'); // unlit ward gives no light
  });

  it('trickle-charges a lit flashlight in a lit region and drains 1.5x in the dark', () => {
    const lit: FlashlightState = { wanted: true, battery: 0.5 };
    expect(stepFlashlight(lit, 10, false, true, false, 'lit')).toBe(true);
    expect(lit.battery).toBeCloseTo(0.5 + 10 * LIT_REGION_BATTERY_GAIN_PER_SECOND);
    const dark: FlashlightState = { wanted: true, battery: 0.5 };
    const plain: FlashlightState = { wanted: true, battery: 0.5 };
    stepFlashlight(dark, 10, false, true, false, 'dark');
    stepFlashlight(plain, 10, false, true, false, 'none');
    expect(0.5 - dark.battery).toBeCloseTo((0.5 - plain.battery) * DARK_BATTERY_DRAIN_MULTIPLIER);
    // Focusing in a lit region still drains.
    const focus: FlashlightState = { wanted: true, battery: 0.5 };
    stepFlashlight(focus, 1, false, true, true, 'lit');
    expect(focus.battery).toBeLessThan(0.5);
  });

  it('starts with the two wards farthest from the entity lit', () => {
    const five = [W('w1', -20, 0, false), W('w2', 0, 0, false), W('w3', 20, 0, false), W('w4', -20, -20, false), W('w5', 20, 20, false)];
    expect(initialLitWardIds(five, { x: 18, z: 18 }).sort()).toEqual(['w1', 'w4']);
  });
});

describe('team size and relighting', () => {
  it('is 1 for the reference team, helps a pair, and shrinks steadily for bigger teams', () => {
    expect(packFactor(PACK_SIZE)).toBe(1);
    expect(packFactor(2)).toBeGreaterThan(1);
    // Nobody or one human counts as a pair, so the factor stays finite.
    expect(packFactor(1)).toBe(packFactor(2));
    expect(packFactor(0)).toBe(packFactor(2));
    for (let n = PACK_SIZE + 1; n <= 7; n++) expect(packFactor(n)).toBeLessThan(packFactor(n - 1));
    expect(packFactor(7)).toBeGreaterThan(0.1);
  });

  it('applies the team factor to human light, flame supply and snuffing, but not to ward light', () => {
    const k = packFactor(7);
    expect(veilBurnRate(2, true, 1, k)).toBeCloseTo((2 * VEIL_BURN_PER_BEAM + LANTERN_BURN_PER_SECOND) * k + WARD_BURN_PER_SECOND);
    const v: VeilState = { veil: 1, lastBurnAt: 0, immuneUntil: 0 };
    flareVeil(v, 1000, k);
    expect(v.veil).toBeCloseTo(1 - FLARE_VEIL_DAMAGE * k);
    expect(flameCooldownMs(3)).toBe(WARD_FLAME_COOLDOWN_MS);
    expect(flameCooldownMs(7)).toBeCloseTo(WARD_FLAME_COOLDOWN_MS / k, -1);
    expect(snuffChannelMs(3)).toBe(SNUFF_CHANNEL_MS);
    expect(snuffChannelMs(1)).toBe(SNUFF_CHANNEL_MS);
    expect(snuffChannelMs(7)).toBeGreaterThanOrEqual(SNUFF_CHANNEL_MIN_MS);
  });

  it('lets humans relight a ward by hand only in the Long Dark, with time to spare', () => {
    expect(kindleChannel(true, false)).toEqual({ kind: 'kindle', ms: KINDLE_CHANNEL_MS });
    expect(kindleChannel(true, true)).toEqual({ kind: 'kindle', ms: KINDLE_CHANNEL_MS });
    expect(kindleChannel(false, false)).toBeUndefined();
    expect(kindleChannel(false, true)).toEqual({ kind: 'ward', ms: SPARK_CHANNEL_MS });
    expect(SPARK_CHANNEL_MS).toBeLessThan(LONG_DARK_MS / 2);
  });

  it('leaves time to reach and bind an unveiled Unseen', () => {
    expect(UNVEIL_MS - BIND_CHANNEL_MS).toBeGreaterThanOrEqual(2000);
  });
});

describe('objectives: Binding Hour, Long Dark and dawn', () => {
  const lit = (n: number, total = 5) => Array.from({ length: total }, (_, i) => ({ lit: i < n }));

  it('opens the Binding Hour when every ward is lit and closes it on a snuff', () => {
    const state: ObjectiveState = { bindingHour: false };
    expect(updateObjectives(state, lit(4), 'hunt', 100_000, 0).events).toEqual([]);
    expect(updateObjectives(state, lit(5), 'hunt', 100_000, 0).events).toEqual(['bindingHourStart']);
    expect(state.bindingHour).toBe(true);
    expect(updateObjectives(state, lit(5), 'hunt', 100_050, 0).events).toEqual([]);
    expect(updateObjectives(state, lit(4), 'hunt', 100_100, 0).events).toEqual(['bindingHourEnd']);
    expect(state.bindingHour).toBe(false);
  });

  it('caps the veil during the Binding Hour, even while regenerating', () => {
    const v: VeilState = { veil: 1, lastBurnAt: 0, immuneUntil: 0 };
    stepVeil(v, 0, 1, 10_000, VEIL_REGEN_PER_SECOND, BINDING_HOUR_VEIL_CAP);
    expect(v.veil).toBe(BINDING_HOUR_VEIL_CAP);
    stepVeil(v, 0, 100, 20_000, VEIL_REGEN_PER_SECOND, BINDING_HOUR_VEIL_CAP);
    expect(v.veil).toBe(BINDING_HOUR_VEIL_CAP);
  });

  it('starts the Long Dark only after the 60 s grace, cancels on relight, and lets the entity win on expiry', () => {
    const state: ObjectiveState = { bindingHour: false };
    expect(updateObjectives(state, lit(0), 'hunt', LONG_DARK_GRACE_MS - 1, 0).events).toEqual([]);
    expect(state.longDarkEndsAt).toBeUndefined();
    expect(updateObjectives(state, lit(0), 'hunt', LONG_DARK_GRACE_MS, 0).events).toEqual(['longDarkStart']);
    expect(state.longDarkEndsAt).toBe(LONG_DARK_GRACE_MS + LONG_DARK_MS);
    expect(updateObjectives(state, lit(1), 'hunt', LONG_DARK_GRACE_MS + 1000, 0).events).toEqual(['longDarkCancel']);
    expect(state.longDarkEndsAt).toBeUndefined();
    updateObjectives(state, lit(0), 'hunt', 200_000, 0);
    expect(updateObjectives(state, lit(0), 'hunt', 200_000 + LONG_DARK_MS - 1, 0).winner).toBeUndefined();
    expect(updateObjectives(state, lit(0), 'hunt', 200_000 + LONG_DARK_MS, 0).winner).toBe('entity');
  });

  it('holds off the Long Dark while any lantern is carried or dropped', () => {
    const state: ObjectiveState = { bindingHour: false };
    expect(updateObjectives(state, lit(0), 'hunt', 100_000, 0, 1).events).toEqual([]);
    expect(state.longDarkEndsAt).toBeUndefined();
    expect(updateObjectives(state, lit(0), 'hunt', 100_000, 0, 0).events).toEqual(['longDarkStart']);
    // A flame picked back up (or still burning on the floor) lifts it.
    expect(updateObjectives(state, lit(0), 'hunt', 101_000, 0, 1).events).toEqual(['longDarkCancel']);
  });

  it('never runs the Long Dark in Sandbox', () => {
    const state: ObjectiveState = { bindingHour: false };
    const result = updateObjectives(state, lit(0), 'sandbox', 10 * LONG_DARK_GRACE_MS, 0);
    expect(result).toEqual({ events: [] });
    expect(state.longDarkEndsAt).toBeUndefined();
  });

  it('resolves dawn by lit wards: 3+ humans, otherwise the Unseen', () => {
    expect(timerWinner(5)).toBe('humans');
    expect(timerWinner(3)).toBe('humans');
    expect(timerWinner(2)).toBe('entity');
    expect(timerWinner(0)).toBe('entity');
  });

  it('rounds echo pings to whole metres', () => {
    expect(roundedPosition({ x: 3.4, y: 1.2, z: -7.6 })).toEqual({ x: 3, y: 0, z: -8 });
  });
});
