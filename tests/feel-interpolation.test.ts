import { describe, expect, it } from 'vitest';
import type { PlayerState, PropState } from '../shared/protocol';
import { INTERPOLATION_TUNING, PREDICTION_TUNING, LocalMotionPredictor, RenderClock, ServerClock, SnapshotInterpolator, lerpAngle, type MoveCommand } from '../src/feel/interpolation';
import { createMapCollider } from '../src/feel/integration';

function player(id: string, x: number, z: number, extra: Partial<PlayerState> = {}): PlayerState {
  return { id, name: id, role: 'human', position: { x, y: 0, z }, rotation: 0, health: 100, alive: true, crouching: false, revealUntil: 0, markedUntil: 0, stunHits: 0, ready: false, lastInputAt: 0, ...extra };
}
function prop(id: string, x: number, y: number, z: number): PropState {
  return { id, kind: 'crate', position: { x, y, z }, rotation: 0, velocity: { x: 0, y: 0, z: 0 } };
}
function snap(serverTime: number, players: PlayerState[], props: PropState[] = []) {
  return { serverTime, players, props };
}

describe('SnapshotInterpolator', () => {
  it('interpolates between bracketing snapshots regardless of arrival order', () => {
    const buffer = new SnapshotInterpolator();
    buffer.push(snap(1100, [player('a', 1, 0)], [prop('p', 0, 1, 0)]));
    buffer.push(snap(1000, [player('a', 0, 0)], [prop('p', 0, 0, 0)]));
    buffer.push(snap(1050, [player('a', 0.5, 0)], [prop('p', 0, 0.5, 0)]));
    expect(buffer.size).toBe(3);
    const mid = buffer.sample(1025);
    expect(mid.players[0].position.x).toBeCloseTo(0.25);
    expect(mid.props[0].position.y).toBeCloseTo(0.25);
    expect(buffer.sample(1075).players[0].position.x).toBeCloseTo(0.75);
    // Before the buffer: hold the oldest state.
    expect(buffer.sample(900).players[0].position.x).toBe(0);
  });

  it('replaces duplicate timestamps and prunes old frames', () => {
    const buffer = new SnapshotInterpolator();
    buffer.push(snap(1000, [player('a', 0, 0)]));
    buffer.push(snap(1000, [player('a', 5, 0)]));
    expect(buffer.size).toBe(1);
    for (let t = 1050; t <= 5000; t += 50) buffer.push(snap(t, [player('a', 0, 0)]));
    expect(buffer.size).toBeLessThanOrEqual(INTERPOLATION_TUNING.maxFrames);
    expect(buffer.sample(0).sampledTime).toBeGreaterThanOrEqual(5000 - INTERPOLATION_TUNING.bufferMs);
  });

  it('extrapolates past the newest snapshot but clamps the projection', () => {
    const buffer = new SnapshotInterpolator();
    buffer.push(snap(1000, [player('a', 0, 0)]));
    buffer.push(snap(1050, [player('a', 0.3, 0)]));
    expect(buffer.sample(1075).players[0].position.x).toBeCloseTo(0.45);
    const limit = 0.3 + 0.3 * (INTERPOLATION_TUNING.maxExtrapolationMs / 50);
    expect(buffer.sample(1050 + 5000).players[0].position.x).toBeCloseTo(limit);
  });

  it('snaps instead of sliding across teleports and respawns', () => {
    const buffer = new SnapshotInterpolator();
    buffer.push(snap(1000, [player('a', 0, 0)]));
    buffer.push(snap(1050, [player('a', 20, 0)]));
    expect(buffer.sample(1010).players[0].position.x).toBe(0);
    expect(buffer.sample(1040).players[0].position.x).toBe(20);
    expect(buffer.sample(1090).players[0].position.x).toBe(20); // no extrapolation through a teleport

    const life = new SnapshotInterpolator();
    life.push(snap(1000, [player('a', 0, 0)]));
    life.push(snap(1050, [player('a', 1, 0, { alive: false })]));
    const sampled = life.sample(1010).players[0];
    expect(sampled.alive).toBe(false);
    expect(sampled.position.x).toBe(1);
  });

  it('handles added and removed ids', () => {
    const buffer = new SnapshotInterpolator();
    buffer.push(snap(1000, [player('a', 0, 0), player('gone', 3, 3)], [prop('p1', 0, 0, 0)]));
    buffer.push(snap(1050, [player('a', 0.5, 0), player('new', 7, 7)], [prop('p2', 1, 0, 1)]));
    const sample = buffer.sample(1025);
    expect(sample.players.map(p => p.id).sort()).toEqual(['a', 'new']);
    expect(sample.players.find(p => p.id === 'new')!.position.x).toBe(7);
    expect(sample.props.map(p => p.id)).toEqual(['p2']);
  });

  it('interpolates rotation along the shortest arc', () => {
    expect(lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5)).toBeCloseTo(Math.PI);
    const buffer = new SnapshotInterpolator();
    buffer.push(snap(1000, [player('a', 0, 0, { rotation: 3 })]));
    buffer.push(snap(1050, [player('a', 0, 0, { rotation: -3 })]));
    const r = buffer.sample(1025).players[0].rotation;
    expect(Math.abs(Math.abs(r) - Math.PI)).toBeLessThan(0.01);
  });

  it('never returns outputs that alias buffered snapshot objects', () => {
    const buffer = new SnapshotInterpolator();
    const original = player('a', 1, 1);
    buffer.push(snap(1000, [original]));
    const out = buffer.sample(1000).players[0];
    out.position.x = 99;
    expect(original.position.x).toBe(1);
  });
});

describe('ServerClock', () => {
  it('tracks the fastest arrivals and ignores jitter spikes', () => {
    const clock = new ServerClock();
    clock.observe(10_000, 9_000);
    expect(clock.offsetMs).toBe(1000);
    clock.observe(10_050, 9_150); // late packet: offset 900
    expect(clock.offsetMs).toBeGreaterThan(990);
    clock.observe(10_100, 9_090); // early packet: offset 1010
    expect(clock.offsetMs).toBeGreaterThan(1000);
    clock.observe(90_000, 9_200); // huge jump: resync
    expect(clock.offsetMs).toBe(80_800);
  });
});

describe('RenderClock', () => {
  it('stays behind late snapshots and changes its delay without a jump', () => {
    const clock = new RenderClock();
    let last = clock.advance(1000, 0);
    expect(1000 - last).toBeLessThanOrEqual(80);
    for (let t = 1016; t < 6000; t += 16) {
      if (t > 2000) clock.observe(t % 400 < 16 ? 120 : 0);
      const now = clock.advance(t, 16);
      expect(now - last).toBeGreaterThan(16 * 0.9);
      expect(now - last).toBeLessThan(16 * 1.1);
      last = now;
    }
    expect(clock.delayMs).toBeGreaterThan(150);
  });
});

describe('LocalMotionPredictor', () => {
  const intent = { forward: 1, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0 };

  const step = (p: LocalMotionPredictor, t: number, moving = true, extra = {}) => p.step(t, 0.016, { intent: { ...intent, forward: moving ? 1 : 0, ...extra }, role: 'human', canMove: true })!;

  it('answers a key within the frame, sends it at once, and is at full speed in a tenth of a second', () => {
    const predictor = new LocalMotionPredictor();
    const sent: MoveCommand[] = [];
    predictor.onCommand = c => sent.push(c);
    predictor.reconcile({ x: 0, y: 0, z: 0 }, 0);
    step(predictor, 16, false); sent.length = 0;
    expect(step(predictor, 32).z).toBeLessThan(0); // yaw 0 forward is -Z
    expect(sent).toHaveLength(1);
    let before = 0;
    for (let t = 48; t <= 144; t += 16) { before = predictor.position!.z; step(predictor, t); }
    expect(before - predictor.position!.z).toBeCloseTo(3.8 * 0.016, 4);
  });

  it('stands still when nothing it sends is confirmed any more', () => {
    const predictor = new LocalMotionPredictor();
    predictor.reconcile({ x: 0, y: 0, z: 0 }, 0, false, 0);
    for (let t = 16; t < 6000; t += 16) step(predictor, t);
    expect(-predictor.position!.z).toBeLessThan(3.8 * (PREDICTION_TUNING.maxPendingMs + 150) / 1000);
  });

  it('replays exactly the commands a snapshot does not include yet', () => {
    const predictor = new LocalMotionPredictor();
    const sent: MoveCommand[] = [];
    predictor.onCommand = c => sent.push(c);
    predictor.reconcile({ x: 0, y: 0, z: 0 }, 0, false, 0);
    for (let t = 16; t < 500; t += 16) step(predictor, t);
    const shown = predictor.position!;
    const acked = sent[4], at = sent.slice(0, 5).reduce((z, c) => z - c.forward * 3.8 * c.dt / 1000, 0);
    predictor.reconcile({ x: 0, y: 0, z: at }, 500, false, acked.seq);
    for (let t = 500; t < 900; t += 16) predictor.step(t, 0, { intent, role: 'human', canMove: true });
    expect(predictor.position!.z).toBeCloseTo(shown.z, 3);
  });

  it('converges on the authoritative position when input stops', () => {
    const predictor = new LocalMotionPredictor();
    predictor.reconcile({ x: 0, y: 0, z: 0 }, 0);
    for (let t = 16; t < 300; t += 16) step(predictor, t);
    for (let t = 300; t < 2500; t += 16) {
      if (t % 48 === 12) predictor.reconcile({ x: 2, y: 0, z: -1 }, t);
      predictor.step(t, 0.016, { role: 'human', canMove: false });
    }
    expect(predictor.position!.x).toBeCloseTo(2, 2);
    expect(predictor.position!.z).toBeCloseTo(-1, 2);
  });

  it('jumps once per press, at once, like the server', () => {
    const predictor = new LocalMotionPredictor();
    predictor.reconcile({ x: 0, y: 0, z: 0 }, 0);
    step(predictor, 16, false);
    let top = 0, landings = 0, air = false;
    for (let t = 32; t < 2000; t += 16) {
      step(predictor, t, false, { jump: true });
      top = Math.max(top, predictor.position!.y);
      if (air && predictor.airHeight === 0) landings++;
      air = predictor.airHeight > 0;
      if (t === 48) expect(predictor.position!.y).toBeGreaterThan(0.1);
    }
    expect(top).toBeCloseTo(1.27, 1);
    expect(landings).toBe(1);
  });

  it('snaps on respawn-sized corrections and when forced', () => {
    const predictor = new LocalMotionPredictor();
    predictor.reconcile({ x: 0, y: 0, z: 0 }, 0);
    predictor.reconcile({ x: 10, y: 0, z: 0 }, 50);
    expect(predictor.position!.x).toBe(10);
    predictor.reconcile({ x: 10.5, y: 0, z: 0 }, 100, true);
    expect(predictor.position!.x).toBe(10.5);
  });

  it('follows jumps ballistically between snapshots and never sinks below the floor', () => {
    const predictor = new LocalMotionPredictor();
    predictor.reconcile({ x: 0, y: 0, z: 0 }, 0);
    predictor.reconcile({ x: 0, y: 0.34, z: 0 }, 50);
    let y = 0;
    for (let t = 66; t <= 100; t += 16) y = predictor.step(t, 0.016, { role: 'human', canMove: false })!.y;
    expect(y).toBeGreaterThan(0.1);
    predictor.reconcile({ x: 0, y: 0, z: 0 }, 1000);
    for (let t = 1016; t < 1400; t += 16) y = predictor.step(t, 0.016, { role: 'human', canMove: false })!.y;
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y).toBeLessThan(0.01);
  });

  it('uses the map collider so prediction does not tunnel through walls', () => {
    const collide = createMapCollider('research-facility');
    // Bounds clamp at minZ + 0.38 for the facility (-22).
    const next = collide({ x: 0, y: 0, z: -21.5 }, 0, -5);
    expect(next.z).toBeGreaterThanOrEqual(-22 + 0.38 - 1e-9);
    const predictor = new LocalMotionPredictor(undefined, collide);
    predictor.reconcile({ x: 0, y: 0, z: -21.5 }, 0);
    let p = predictor.position!;
    for (let t = 16; t < 1000; t += 16) p = predictor.step(t, 0.016, { intent, role: 'entity', canMove: true })!;
    expect(p.z).toBeGreaterThanOrEqual(-22 + 0.38 - 1e-9);
  });
});
