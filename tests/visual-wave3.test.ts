import { describe, expect, it } from 'vitest';
import type { MapMirror, PhotoEvent, PounceState } from '../shared/wave3';
import { CAMERA_CONE, CAMERA_RANGE, WEAPONS } from '../shared/wave3';
import {
  MuzzleHeat, SlotPool, SOUND_SIGHT, WEAPON_FEEL, drawsTracer, flashFalloff, inferShotWeapon, mirrorFrame, mirrorNormal, mirrorReflectionStrength, mirrorSignedDistance,
  mirrorWallFace, omenEnvelope, omenGrade, omenStutter, polaroidSubjectPosition, pounceArc, pounceProgress, projectToPolaroid,
  reflectAcrossMirror, reflectYaw, RELOAD_MARKS, reloadMotion, reloadPhase, soundSightAlpha, soundSightColor, soundSightEligible, viewForward,
} from '../src/visual/wave3Math';

const mirror = (facing: MapMirror['facing'], x = 0, z = 0): MapMirror => ({ id: 'm', position: { x, y: 1.6, z }, facing, width: 1.2, height: 1.6 });

describe('slot pool (tracers, flashes, rings, decals)', () => {
  it('reuses expired slots first and steals the oldest when full', () => {
    const pool = new SlotPool(3);
    expect([pool.acquire(0, 100), pool.acquire(10, 100), pool.acquire(20, 100)]).toEqual([0, 1, 2]);
    expect(pool.activeCount(50)).toBe(3);
    // Full: the oldest (slot 0) is stolen.
    expect(pool.acquire(30, 100)).toBe(0);
    // Slot 1 expires at 110.
    expect(pool.acquire(115, 100)).toBe(1);
    expect(pool.progress(1, 165)).toBeCloseTo(0.5, 5);
    expect(pool.active(2, 200)).toBe(false);
    pool.clear();
    expect(pool.activeCount(0)).toBe(0);
    expect(pool.progress(0, 0)).toBe(-1);
  });

  it('never grows: a long burst of rifle fire stays within the pool', () => {
    const pool = new SlotPool(32);
    for (let t = 0; t < 10_000; t += 110) pool.acquire(t, 120);
    expect(pool.activeCount(10_000)).toBeLessThanOrEqual(32);
    expect(pool.bornAt.length).toBe(32);
  });
});

describe('gunfire stays readable', () => {
  it('gives a lone shot its full light and dims a held trigger', () => {
    const heat = new MuzzleHeat();
    expect(heat.fire(1000)).toBe(1);
    let gain = 1;
    for (let i = 1; i <= 30; i++) gain = heat.fire(1000 + i * WEAPONS.rifle.interval);
    expect(gain).toBeLessThan(0.5);
    expect(gain).toBeGreaterThan(0.2);
    // A breath later the next shot is bright again.
    expect(heat.fire(1000 + 30 * WEAPONS.rifle.interval + 2000)).toBeGreaterThan(0.99);
    heat.reset();
    expect(heat.fire(5000)).toBe(1);
  });

  it('barely dims the slow shotgun', () => {
    const heat = new MuzzleHeat();
    let gain = 1;
    for (let i = 0; i < 6; i++) gain = heat.fire(i * WEAPONS.shotgun.interval);
    expect(gain).toBeGreaterThan(0.9);
  });

  it('keeps every gun far dimmer than the torch (38)', () => {
    for (const [kind, feel] of Object.entries(WEAPON_FEEL)) expect(feel.flashLight, kind).toBeLessThan(38 / 4);
  });

  it('spaces tracers out, more so for the shooter', () => {
    const count = (own: boolean) => Array.from({ length: 24 }, (_, i) => drawsTracer('rifle', own, i, 0)).filter(Boolean).length;
    expect(count(true)).toBe(6);
    expect(count(false)).toBe(12);
    const pellets = Array.from({ length: WEAPONS.shotgun.pellets }, (_, i) => drawsTracer('shotgun', true, 0, i)).filter(Boolean).length;
    expect(pellets).toBe(2);
  });
});

describe('mirror reflection math', () => {
  it('uses the wall-sign facing convention for the glass normal', () => {
    expect(mirrorNormal('north')).toEqual({ x: 0, z: 1 });
    expect(mirrorNormal('south')).toEqual({ x: 0, z: -1 });
    expect(mirrorNormal('east')).toEqual({ x: 1, z: 0 });
    expect(mirrorNormal('west')).toEqual({ x: -1, z: 0 });
  });

  it('reflects positions across the glass plane and keeps height', () => {
    const f = mirrorFrame(mirror('east', 2, 5));
    const out = { x: 0, y: 0, z: 0 };
    reflectAcrossMirror(f, { x: 5, y: 2.4, z: 6 }, out);
    expect(out).toEqual({ x: -1, y: 2.4, z: 6 });
    // Reflecting twice is the identity.
    const back = reflectAcrossMirror(f, out, { x: 0, y: 0, z: 0 });
    expect(back.x).toBeCloseTo(5, 9); expect(back.z).toBeCloseTo(6, 9);
    expect(mirrorSignedDistance(f, 5, 0)).toBeCloseTo(3, 9);
    expect(mirrorSignedDistance(f, -1, 0)).toBeCloseTo(-3, 9);
  });

  it('mirrors facing: walking toward the glass, the reflection walks toward you', () => {
    const f = mirrorFrame(mirror('north'));
    // Facing the mirror (toward -z, yaw 0) from the +z room side.
    const reflected = reflectYaw(f, 0);
    const fx = -Math.sin(reflected), fz = -Math.cos(reflected);
    expect(fx).toBeCloseTo(0, 6);
    expect(fz).toBeCloseTo(1, 6);
    // Parallel to the glass is unchanged.
    const side = reflectYaw(f, Math.PI / 2);
    expect(-Math.sin(side)).toBeCloseTo(-1, 6);
  });

  it('shows the Unseen only in front of the glass and close enough', () => {
    const f = mirrorFrame(mirror('north'));
    expect(mirrorReflectionStrength(f, { x: 0, z: 3 })).toBe(1);
    expect(mirrorReflectionStrength(f, { x: 0, z: -3 })).toBe(0);
    expect(mirrorReflectionStrength(f, { x: 0, z: 20 })).toBe(0);
    expect(mirrorReflectionStrength(f, { x: 30, z: 2 })).toBe(0);
    const fading = mirrorReflectionStrength(f, { x: 0, z: 8.2 });
    expect(fading).toBeGreaterThan(0);
    expect(fading).toBeLessThan(1);
  });

  it('finds the wall face a mirror hangs on (facing must point away from the wall)', () => {
    const wall = { id: 'w', minX: -3, maxX: 3, minZ: -0.2, maxZ: 0.2, purpose: 'wall' };
    expect(mirrorWallFace([wall], { ...mirror('north', 0, 0.23) })).toBe(wall);
    expect(mirrorWallFace([wall], { ...mirror('south', 0, -0.23) })).toBe(wall);
    expect(mirrorWallFace([wall], { ...mirror('south', 0, 0.23) })).toBeUndefined();
    expect(mirrorWallFace([wall], { ...mirror('north', 0, 0.6) })).toBeUndefined();
    expect(mirrorWallFace([wall], { ...mirror('north', 2.8, 0.23) })).toBeUndefined();
  });
});

describe('sound-sight ring filtering', () => {
  const viewer = { x: 0, z: 0 };
  const noise = (kind: string, x = 5, sourceId?: string) => ({ kind: kind as never, position: { x, y: 0, z: 0 }, sourceId });

  it('rings for audible kinds within range only', () => {
    for (const kind of ['footsteps', 'gunfire', 'ward', 'voice', 'bell']) expect(soundSightEligible(noise(kind), viewer, 'me'), kind).toBe(true);
    for (const kind of ['whisper', 'disturb', 'decoy']) expect(soundSightEligible(noise(kind), viewer, 'me'), kind).toBe(false);
    expect(soundSightEligible(noise('gunfire', SOUND_SIGHT.range + 0.5), viewer, 'me')).toBe(false);
    expect(soundSightEligible(noise('gunfire', SOUND_SIGHT.range - 0.5), viewer, 'me')).toBe(true);
  });

  it('never shows its own sounds or silent (crouched) movement', () => {
    expect(soundSightEligible(noise('footsteps', 3, 'me'), viewer, 'me')).toBe(false);
    const players = [{ id: 'sneak', crouching: true, alive: true }, { id: 'walker', crouching: false, alive: true }];
    expect(soundSightEligible(noise('footsteps', 3, 'sneak'), viewer, 'me', players)).toBe(false);
    expect(soundSightEligible(noise('footsteps', 3, 'walker'), viewer, 'me', players)).toBe(true);
    // A crouched shooter still makes gunfire.
    expect(soundSightEligible(noise('gunfire', 3, 'sneak'), viewer, 'me', players)).toBe(true);
  });

  it('fades softly over its life at low alpha with distinct colours', () => {
    expect(soundSightAlpha(-0.1)).toBe(0);
    expect(soundSightAlpha(1)).toBe(0);
    const peak = Math.max(...Array.from({ length: 50 }, (_, i) => soundSightAlpha(i / 50)));
    expect(peak).toBeLessThanOrEqual(0.35);
    expect(soundSightAlpha(0.9)).toBeLessThan(soundSightAlpha(0.2));
    const colors = new Set(['footsteps', 'gunfire', 'ward', 'voice', 'bell'].map(soundSightColor));
    expect(colors.size).toBe(5);
  });
});

describe('polaroid camera framing', () => {
  const photo = (yaw: number, pitch = 0): PhotoEvent => ({ id: 'p1', byId: 'me', position: { x: 0, y: 1.65, z: 0 }, yaw, pitch, caught: true, at: 0 });

  it('uses the world view convention (yaw 0 looks toward -z)', () => {
    const f = viewForward(0, 0);
    expect(f.x).toBeCloseTo(0, 9); expect(f.z).toBeCloseTo(-1, 9);
    const right = viewForward(-Math.PI / 2, 0);
    expect(right.x).toBeCloseTo(1, 9);
  });

  it('frames anything inside the server camera cone and range', () => {
    for (const yaw of [0, 1, -2.4]) {
      const p = photo(yaw);
      for (const off of [-CAMERA_CONE * 0.95, 0, CAMERA_CONE * 0.95]) {
        for (const dist of [2, 7, CAMERA_RANGE - 0.5]) {
          const a = yaw + off;
          const target = { x: -Math.sin(a) * dist, y: 1.65, z: -Math.cos(a) * dist };
          const proj = projectToPolaroid(p, target);
          expect(proj.inFrame, `yaw ${yaw} off ${off} d ${dist}`).toBe(true);
        }
      }
    }
    const behind = projectToPolaroid(photo(0), { x: 0, y: 1.65, z: 5 });
    expect(behind.inFrame).toBe(false);
  });

  it('centres the optical axis and puts up at the top', () => {
    const centre = projectToPolaroid(photo(0), { x: 0, y: 1.65, z: -5 });
    expect(centre.u).toBeCloseTo(0.5, 6); expect(centre.v).toBeCloseTo(0.5, 6);
    const above = projectToPolaroid(photo(0), { x: 0, y: 2.6, z: -5 });
    expect(above.v).toBeLessThan(0.5);
    const right = projectToPolaroid(photo(0), { x: 1, y: 1.65, z: -5 });
    expect(right.u).toBeGreaterThan(0.5);
  });

  it('nudges a caught subject just outside the frame back into the picture', () => {
    const p = { ...photo(0), entityPosition: { x: 0, y: 0, z: -4 } };
    expect(polaroidSubjectPosition(p)).toEqual({ x: 0, y: 0, z: -4 });
    const edge = { ...photo(0), entityPosition: { x: 6, y: 0, z: -3 } };
    const nudged = polaroidSubjectPosition(edge)!;
    expect(Math.abs(nudged.x)).toBeLessThan(6);
    expect(polaroidSubjectPosition({ ...photo(0), entityPosition: undefined })).toBeUndefined();
  });

  it('flash falls off toward the corners', () => {
    expect(flashFalloff(0.5, 0.48)).toBeGreaterThan(flashFalloff(0.02, 0.02));
    expect(flashFalloff(0, 0)).toBeGreaterThanOrEqual(0.18);
  });
});

describe('pounce, weapons and omens', () => {
  const pounce: PounceState = { from: { x: 0, y: 2.4, z: 0 }, to: { x: 8, y: 0, z: 0 }, startedAt: 1000, endsAt: 1600 };

  it('arcs from the wall to the landing point', () => {
    const out = { x: 0, y: 0, z: 0 };
    expect(pounceArc(pounce, 900, out)).toEqual({ x: 0, y: 2.4, z: 0 });
    pounceArc(pounce, 1300, out);
    expect(out.x).toBeCloseTo(4, 6);
    expect(out.y).toBeGreaterThan(1.2);
    pounceArc(pounce, 2000, out);
    expect(out).toEqual({ x: 8, y: 0, z: 0 });
    expect(pounceProgress(pounce, 1150)).toBeCloseTo(0.25, 6);
    expect(pounceProgress({ startedAt: 5, endsAt: 5 }, 0)).toBe(1);
  });

  it('derives reload phase from the server deadline', () => {
    expect(reloadPhase(1000, undefined, 2000)).toBe(-1);
    expect(reloadPhase(1000, 900, 2000)).toBe(-1);
    expect(reloadPhase(1000, 3000, 2000)).toBeCloseTo(0, 6);
    expect(reloadPhase(2000, 3000, 2000)).toBeCloseTo(0.5, 6);
  });

  it('works every reload by hand and ends exactly where it began', () => {
    for (const kind of ['rifle', 'shotgun', 'pistol'] as const) {
      const rest = reloadMotion(kind, -1);
      expect(rest).toMatchObject({ hand: 'support', at: [0, 0, 0], shift: [0, 0, 0], turn: [0, 0, 0], magShown: true, action: 0 });
      expect(reloadMotion(kind, 1)).toEqual(rest);
      let last = reloadMotion(kind, 0), pulled = 0;
      const used = new Set<string>();
      for (let i = 1; i < 400; i++) {
        const now = reloadMotion(kind, i / 400);
        used.add(now.hand);
        pulled = Math.max(pulled, now.action);
        // A hand only turns into another below the view, never in front of the player's eyes.
        if (now.hand !== last.hand && !(kind === 'pistol' && now.hand !== 'mag' && last.hand === 'action')) expect(Math.hypot(...last.at), `${kind} ${i / 400}`).toBeGreaterThan(0.18);
        else if (now.hand === last.hand && i > 1 && !(now.inHand && !last.inHand)) expect(Math.hypot(now.at[0] - last.at[0], now.at[1] - last.at[1], now.at[2] - last.at[2]), `${kind} ${i / 400}`).toBeLessThan(0.08);
        last = now;
      }
      expect(used).toContain('mag');
      expect(pulled).toBeGreaterThan(0.9);
    }
    // The magazine is out in between, travels in the hand, and is home when it clicks.
    for (const kind of ['rifle', 'pistol'] as const) {
      const m = RELOAD_MARKS[kind], before = reloadMotion(kind, m.in - 0.04), home = reloadMotion(kind, m.in + 0.001);
      expect(before).toMatchObject({ hand: 'mag', inHand: true });
      expect(before.mag).toEqual(before.at);
      expect(Math.hypot(...before.mag)).toBeGreaterThan(0.02);
      expect(Math.hypot(...home.mag)).toBeLessThan(0.001);
    }
  });

  it('infers shotguns from pellet counts when the shooter is unknown', () => {
    expect(inferShotWeapon(undefined, 8)).toBe('shotgun');
    expect(inferShotWeapon(undefined, 1)).toBe('rifle');
    expect(inferShotWeapon('pistol', 1)).toBe('pistol');
  });

  it('grades omens with a soft envelope and a strong stutter', () => {
    expect(omenEnvelope(0, 10_000, -1)).toBe(0);
    expect(omenEnvelope(0, 10_000, 5000)).toBe(1);
    expect(omenEnvelope(0, 10_000, 750)).toBeCloseTo(0.5, 6);
    expect(omenEnvelope(0, 10_000, 10_000)).toBe(0);
    const g = omenGrade({ kind: 'bloodMoon', startedAt: 0, endsAt: 20_000 }, 8000);
    expect(g).toEqual({ stutter: 0, blood: 1, wind: 0, hush: 0 });
    expect(omenGrade(undefined, 0)).toEqual({ stutter: 0, blood: 0, wind: 0, hush: 0 });
    expect(omenStutter(1.2, 0.3, 0)).toBe(1);
    const samples = Array.from({ length: 400 }, (_, i) => omenStutter(i * 0.013, 0.42, 1));
    expect(Math.min(...samples)).toBeLessThan(0.1);
    expect(Math.max(...samples)).toBeGreaterThan(1);
  });
});
