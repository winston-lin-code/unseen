import { describe, expect, it } from 'vitest';
import { getMap, MAP_IDS } from '../shared/maps/registry.js';
import { ceilingHeight, overheadAt, solidAt, spaceOf } from '../shared/maps/space.js';
import { createMoveClock, runUnseenCommand } from '../shared/movement.js';
import { LEAP_COST, UNSEEN_HEIGHT, restingMotion, stepUnseen, type UnseenIntent, type UnseenMotion } from '../shared/unseenMove.js';
import { mulberry32 } from '../shared/wave3Rules.js';
import type { PlayerState, Vec3 } from '../shared/protocol.js';
import { UnseenPredictor } from '../src/feel/unseenPredictor.js';
import { beamDim } from '../src/visual/quality.js';

const facility = getMap('research-facility'), space = spaceOf(facility);
const idle: UnseenIntent = { forward: 0, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0, pitch: 0 };
const rules = { speed: 1, able: true };
const body = (x: number, z: number): { p: Vec3; m: UnseenMotion } => ({ p: { x, y: 0, z }, m: restingMotion() });
const run = (b: { p: Vec3; m: UnseenMotion }, input: Partial<UnseenIntent>, seconds: number, until?: () => boolean) => {
  for (let t = 0; t < seconds; t += 0.02) { stepUnseen(space, b.p, b.m, { ...idle, ...input }, rules, 0.02); if (until?.()) return true; }
  return false;
};
/** In the corridor south of the breakroom wall, looking at it (+Z). */
const atWall = () => { const b = body(16, 15); run(b, { yaw: Math.PI, pitch: 0.3, jump: true }, 1, () => !!b.m.grip); return b; };

describe('the Unseen climbs', () => {
  it('leaps where it looks and sticks to the wall it hits', () => {
    const b = atWall();
    expect(b.m.grip).toEqual({ x: 0, y: 0, z: -1 });
    expect(b.p.y).toBeGreaterThan(0.2);
    expect(b.m.stamina).toBeCloseTo(1 - LEAP_COST, 1);
    const hung = { ...b.p };
    run(b, { yaw: Math.PI }, 1);
    expect(b.p).toEqual(hung);
  });
  it('climbs from wall to ceiling with forward alone, and keeps going', () => {
    const b = atWall();
    expect(run(b, { yaw: Math.PI, forward: 1 }, 4, () => !!b.m.grip?.y)).toBe(true);
    expect(b.p.y + UNSEEN_HEIGHT).toBeCloseTo(overheadAt(space, b.p.x, b.p.z, 1)!, 1);
    const from = b.p.z;
    run(b, { yaw: Math.PI, forward: 1 }, 0.6);
    expect(b.m.grip).toEqual({ x: 0, y: -1, z: 0 });
    expect(from - b.p.z).toBeGreaterThan(1);
  });
  it('leaps straight up onto a ceiling, and crouch lets go', () => {
    const b = body(16, 14.6);
    expect(run(b, { pitch: 1.4, jump: true }, 1.5, () => !!b.m.grip)).toBe(true);
    expect(b.m.grip!.y).toBe(-1);
    run(b, { crouch: true }, 2);
    expect(b.m.grip).toBeUndefined();
    expect(b.m.air).toBe(false);
    expect(b.p.y).toBeCloseTo(0, 3);
  });
  it('runs out of breath: no sixth leap, and the grip fails', () => {
    const b = atWall();
    b.m.stamina = 0.02;
    run(b, { yaw: Math.PI }, 3);
    expect(b.m.grip).toBeUndefined();
    b.m.stamina = 0; b.m.held = false;
    stepUnseen(space, b.p, b.m, { ...idle, jump: true }, rules, 0.02);
    expect(b.m.leaping).toBe(false);
  });
  it('cannot hold on while stunned', () => {
    const b = atWall();
    stepUnseen(space, b.p, b.m, idle, { speed: 1, able: false }, 0.02);
    expect(b.m.grip).toBeUndefined();
  });
  it('banks a quick second tap for the ceiling and links once, even after releasing Space', () => {
    const b = body(16, 14.6);
    run(b, { pitch: 1.4, jump: true }, 0.02);
    const lid = overheadAt(space, b.p.x, b.p.z, 1)!;
    expect(run(b, {}, 1, () => b.p.y + UNSEEN_HEIGHT > lid - 0.55)).toBe(true);
    run(b, { jump: true }, 0.02);
    run(b, { pitch: -1 }, 0.08);
    expect(b.m.chain).toBe(1);
    expect(b.m.velocity.y).toBeLessThan(0);
    expect(b.m.stamina).toBeCloseTo(0.64);
    run(b, {}, 1);
    expect(b.m.chain).toBeUndefined();
    expect(b.m.air).toBe(false);
  });
  it('lets a timed grip save stamina but keeps an ordinary leap after waiting', () => {
    const b = atWall();
    run(b, {}, 0.3);
    const start = b.m.stamina;
    run(b, { jump: true }, 0.02);
    expect(start - b.m.stamina).toBeCloseTo(0.16);
    const c = atWall();
    run(c, {}, 0.7);
    const afterWait = c.m.stamina;
    run(c, { jump: true }, 0.02);
    expect(afterWait - c.m.stamina).toBeCloseTo(LEAP_COST);
    expect(c.m.chain).toBeUndefined();
  });
  it('saves a slightly early landing tap but never jumps again from holding or a stale tap', () => {
    for (const action of ['tap', 'hold', 'stale', 'cancel']) {
      const b = body(16, 14.6);
      b.p.y = action === 'stale' ? 1.2 : 0.25;
      b.m.air = true; b.m.velocity.y = -3; b.m.held = action === 'hold';
      run(b, { jump: true }, 0.02);
      run(b, { crouch: action === 'cancel', jump: action === 'hold' }, 0.32);
      expect(b.m.leaping).toBe(action === 'tap');
    }
  });
  it('permits one late launch after walking off a ledge, never a midair double leap', () => {
    for (const wait of [0.04, 0.14]) {
      const b = body(16, 14.6);
      b.p.y = 1;
      run(b, { forward: 1 }, 0.02);
      expect(b.m.ledgeGrace).toBeDefined();
      run(b, {}, wait);
      run(b, { jump: true }, 0.02);
      expect(b.m.leaping).toBe(wait < 0.1);
      run(b, {}, 0.02);
      run(b, { jump: true }, 0.02);
      expect(b.m.stamina).toBeCloseTo(wait < 0.1 ? 1 - LEAP_COST : 1);
    }
  });
  it('never ends up inside anything, on any map, whatever keys are mashed', () => {
    for (const id of MAP_IDS) {
      const map = getMap(id), s = spaceOf(map), rng = mulberry32(id.length * 977);
      for (const spawn of map.spawns) {
        const p = { ...spawn.position }, m = restingMotion();
        let input = { ...idle };
        for (let i = 0; i < 900; i++) {
          if (i % 12 === 0) input = { forward: rng() < 0.75 ? 1 : 0, strafe: Math.round(rng() * 2 - 1), sprint: rng() < 0.5, crouch: rng() < 0.05, jump: rng() < 0.4, yaw: rng() * 6.283, pitch: rng() * 2.8 - 1.4 };
          m.stamina = Math.max(m.stamina, 0.3);
          stepUnseen(s, p, m, input, rules, 0.03);
          expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
          if (solidAt(s, p.x, p.y + 0.55, p.z, 0.3)) throw new Error(`${id}: inside something at ${JSON.stringify(p)} ${JSON.stringify(m)}`);
        }
      }
    }
  }, 20_000);
});

describe('climbing is predicted', () => {
  it('lands the client exactly where the server puts it', () => {
    const predictor = new UnseenPredictor({ seq: 0 });
    const server = { position: { x: 16, y: 0, z: 15 }, motion: restingMotion(), lastInputAt: 0 } as Pick<PlayerState, 'position' | 'motion' | 'lastInputAt' | 'ack'>;
    const clock = createMoveClock(); clock.movedAt = 1000;
    let now = 1000;
    predictor.setMap(facility); predictor.setRules({ role: 'entity' }, 0);
    predictor.onCommand = (c) => { runUnseenCommand(facility, server, clock, c, { ...c, pitch: c.pitch ?? 0 }, { role: 'entity' }, now); apart = Math.max(apart, gap((predictor as unknown as { base: Vec3 }).base, server.position)); };
    const gap = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    let apart = 0;
    predictor.reconcile(server.position, server.motion!, now, true, 0);
    let top = 0;
    for (let i = 0; i < 330; i++) {
      now += 1000 / 60;
      predictor.step(now, 1 / 60, { ...idle, yaw: Math.PI, pitch: 0.3, forward: 1, jump: i > 20 && i < 30, crouch: i > 200 });
      top = Math.max(top, server.position.y);
      if (i % 3 === 0) predictor.reconcile(server.position, server.motion!, now, false, server.ack);
    }
    expect(top).toBeGreaterThan(1.5);
    expect(apart).toBeLessThan(1e-3);
    expect(gap(predictor.position!, server.position)).toBeLessThan(0.02);
  });
});

describe('tall rooms and a torch that stays a torch', () => {
  it('gives every real map high walls', () => {
    for (const id of MAP_IDS) expect(ceilingHeight(getMap(id)), id).toBeGreaterThanOrEqual(5);
  });
  it('never turns the beam into NaN beside a ledge', () => {
    for (const d of [-3, -0.1, 0, 0.4, 2, 50]) { const k = beamDim(d, 1.6); expect(k).toBeGreaterThanOrEqual(0); expect(k).toBeLessThanOrEqual(1); }
  });
});
