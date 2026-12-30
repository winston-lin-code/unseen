import { describe, expect, it } from 'vitest';
import { CAMERA_LIMITS, CameraFeel, type CameraFeelInput } from '../src/feel/camera';

function base(extra: Partial<CameraFeelInput> = {}): CameraFeelInput {
  return { dt: 1 / 60, time: 0, role: 'human', speed: 0, sprint: false, crouch: false, height: 0, alive: true, health: 100, maxHealth: 100, marked: false, threat: 0, reducedMotion: false, ...extra };
}

function run(feel: CameraFeel, frames: number, input: (i: number) => Partial<CameraFeelInput>) {
  const outputs = [];
  for (let i = 0; i < frames; i++) outputs.push(feel.update(base({ time: i / 60, ...input(i) })));
  return outputs;
}

describe('CameraFeel', () => {
  it('stays within bounds under extreme, invalid and combined inputs', () => {
    const feel = new CameraFeel();
    const outputs = run(feel, 600, i => ({
      speed: i % 7 === 0 ? 1e6 : 6.7, sprint: true, role: i < 300 ? 'human' : 'entity', threat: 5,
      health: 100 - (i % 50), marked: i % 40 < 3, height: i % 90 < 30 ? 2.5 : 0, dt: i % 11 === 0 ? NaN : 0.5,
    }));
    for (const o of outputs) {
      expect(Math.abs(o.roll)).toBeLessThanOrEqual(CAMERA_LIMITS.maxRollAlive + 1e-9);
      expect(o.fovOffset).toBeGreaterThanOrEqual(CAMERA_LIMITS.minFov);
      expect(o.fovOffset).toBeLessThanOrEqual(CAMERA_LIMITS.maxFov);
      expect(o.bobY).toBeGreaterThanOrEqual(CAMERA_LIMITS.minBobY - CAMERA_LIMITS.crouchDrop - 1e-9);
      expect(o.bobY).toBeLessThanOrEqual(CAMERA_LIMITS.maxBobY);
      expect(Math.abs(o.swayX)).toBeLessThanOrEqual(CAMERA_LIMITS.maxSway);
      expect(Math.abs(o.pitchOffset)).toBeLessThanOrEqual(CAMERA_LIMITS.maxPitch);
      expect([o.roll, o.fovOffset, o.bobY, o.swayX, o.pitchOffset].every(Number.isFinite)).toBe(true);
    }
  });

  it('bobs while walking, settles when idle, and emits footfalls at the stride rate', () => {
    const feel = new CameraFeel();
    const walking = run(feel, 120, () => ({ speed: 3.8 }));
    const bobRange = Math.max(...walking.map(o => o.bobY)) - Math.min(...walking.map(o => o.bobY));
    expect(bobRange).toBeGreaterThan(0.02);
    const steps = walking.filter(o => o.footstep).length;
    expect(steps).toBeGreaterThanOrEqual(5); // 2 s × 3.8 m/s ÷ 1.25 m ≈ 6
    expect(steps).toBeLessThanOrEqual(7);
    const idle = run(feel, 120, () => ({ speed: 0 }));
    expect(idle.some(o => o.footstep)).toBe(false);
    expect(Math.abs(idle.at(-1)!.roll)).toBeLessThan(0.002);
  });

  it('makes the entity floatier: smaller bob, fewer footfalls, wider and breathing fov', () => {
    const human = run(new CameraFeel(), 180, () => ({ speed: 5.8 }));
    const entity = run(new CameraFeel(), 180, () => ({ speed: 5.8, role: 'entity' }));
    const range = (list: typeof human) => Math.max(...list.map(o => o.bobY)) - Math.min(...list.map(o => o.bobY));
    expect(range(entity)).toBeLessThan(range(human));
    expect(entity.filter(o => o.footstep).length).toBeLessThan(human.filter(o => o.footstep).length);
    const entityFov = entity.map(o => o.fovOffset);
    expect(Math.min(...entityFov)).toBeGreaterThan(0);
    expect(Math.max(...entityFov) - Math.min(...entityFov)).toBeGreaterThan(0.5);
  });

  it('kicks on damage and marks, then recovers', () => {
    const feel = new CameraFeel();
    run(feel, 10, () => ({}));
    const hit = feel.update(base({ time: 0.2, health: 65 }));
    expect(hit.trauma).toBeGreaterThan(0.5);
    const later = run(feel, 180, i => ({ time: 0.3 + i / 60, health: 65 }));
    expect(later.at(-1)!.trauma).toBe(0);
    const marked = feel.update(base({ time: 4, health: 65, marked: true }));
    expect(marked.trauma).toBeGreaterThan(0.4);
  });

  it('dips on landing and smooths crouch and downed transitions', () => {
    const feel = new CameraFeel();
    run(feel, 30, i => ({ height: Math.sin((i / 30) * Math.PI) * 1.2 }));
    const landing = run(feel, 12, () => ({ height: 0 }));
    expect(Math.min(...landing.map(o => o.bobY))).toBeLessThan(-0.02);
    const crouch = run(feel, 30, () => ({ crouch: true }));
    expect(crouch[0].crouchBlend).toBeGreaterThan(0);
    expect(crouch[0].crouchBlend).toBeLessThan(0.5);
    expect(crouch.at(-1)!.bobY).toBeLessThan(-CAMERA_LIMITS.crouchDrop * 0.9);
    const downed = run(feel, 120, () => ({ alive: false, health: 0 }));
    expect(downed.at(-1)!.roll).toBeGreaterThan(0.15);
    expect(downed.at(-1)!.roll).toBeLessThanOrEqual(CAMERA_LIMITS.maxRollDowned);
  });

  it('kicks up on a shot and settles; full-auto holds within the limit; reduced motion ignores it', () => {
    const one = new CameraFeel();
    run(one, 5, () => ({}));
    one.addKick(0.034);
    const shot = run(one, 40, () => ({}));
    const peak = Math.max(...shot.map(o => o.pitchOffset));
    expect(peak).toBeGreaterThan(0.025);
    expect(peak).toBeLessThan(0.036);
    expect(shot.at(-1)!.pitchOffset).toBeLessThan(0.001);
    const auto = new CameraFeel();
    const burst = run(auto, 180, i => { if (i % 7 === 0) auto.addKick(0.005); return {}; });
    expect(Math.max(...burst.map(o => o.pitchOffset))).toBeLessThan(0.02);
    const still = new CameraFeel();
    still.addKick(0.034);
    expect(run(still, 20, () => ({ reducedMotion: true })).every(o => o.pitchOffset === 0)).toBe(true);
  });

  it('respects reduced motion: no roll, sway or shake and a damped fov', () => {
    const feel = new CameraFeel();
    const outputs = run(feel, 240, i => ({ reducedMotion: true, speed: 6.7, sprint: true, role: 'entity', health: 100 - i, marked: i % 30 === 0, threat: 1, alive: i < 200 }));
    for (const o of outputs) {
      expect(o.roll).toBe(0);
      expect(o.swayX).toBe(0);
      expect(o.pitchOffset).toBe(0);
      expect(Math.abs(o.fovOffset)).toBeLessThanOrEqual(4);
    }
    expect(outputs.some(o => o.footstep)).toBe(true);
  });

  it('narrows the human view as the entity approaches', () => {
    const feel = new CameraFeel();
    const far = run(feel, 120, () => ({ threat: 0 })).at(-1)!;
    const near = run(feel, 240, () => ({ threat: 1 })).at(-1)!;
    expect(near.fovOffset).toBeLessThan(far.fovOffset - 3);
  });
});
