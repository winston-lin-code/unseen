import { describe, expect, it } from 'vitest';
import type { PlayerState, PropState } from '../shared/protocol';
import { INTERPOLATION_TUNING, PREDICTION_TUNING, LocalMotionPredictor, ServerClock, SnapshotInterpolator, lerpAngle } from '../src/feel/interpolation';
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

describe('LocalMotionPredictor', () => {
  const intent = { forward: 1, strafe: 0, sprint: false, crouch: false, jump: false, yaw: 0 };

  it('responds to input immediately and stays within the lead clamp of the server', () => {
    const predictor = new LocalMotionPredictor();
    predictor.reconcile({ x: 0, y: 0, z: 0 }, 0);
    let p = predictor.step(16, 0.016, { intent, role: 'human', canMove: true })!;
    expect(p.z).toBeLessThan(0); // yaw 0 forward is -Z
    // Server never confirms movement: display must not run away.
    for (let t = 32; t < 3000; t += 16) p = predictor.step(t, 0.016, { intent, role: 'human', canMove: true })!;
    expect(Math.abs(p.z)).toBeLessThanOrEqual(PREDICTION_TUNING.maxLeadDistance + 1e-9);
  });

  it('converges on the authoritative position when input stops', () => {
    const predictor = new LocalMotionPredictor();
    predictor.reconcile({ x: 0, y: 0, z: 0 }, 0);
    for (let t = 16; t < 300; t += 16) predictor.step(t, 0.016, { intent, role: 'human', canMove: true });
    predictor.reconcile({ x: 2, y: 0, z: -1 }, 300);
    let p = predictor.position!;
    for (let t = 316; t < 2500; t += 16) {
      if (t % 48 === 28) predictor.reconcile({ x: 2, y: 0, z: -1 }, t);
      p = predictor.step(t, 0.016, { role: 'human', canMove: false })!;
    }
    expect(p.x).toBeCloseTo(2, 2);
    expect(p.z).toBeCloseTo(-1, 2);
  });

  it('tracks steady server motion smoothly (no 20 Hz stepping)', () => {
    const predictor = new LocalMotionPredictor();
    const speed = 3.8;
    predictor.reconcile({ x: 0, y: 0, z: 0 }, 0);
    const deltas: number[] = [];
    let last = 0;
    for (let frame = 1; frame <= 120; frame++) {
      const t = frame * 1000 / 60;
      if (Math.floor(t / 50) !== Math.floor((t - 1000 / 60) / 50)) predictor.reconcile({ x: 0, y: 0, z: -speed * (Math.floor(t / 50) * 50 - 60) / 1000 }, t);
      const z = predictor.step(t, 1 / 60, { intent, role: 'human', canMove: true })!.z;
      if (frame > 60) deltas.push(last - z);
      last = z;
    }
    const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length;
    const worst = Math.max(...deltas.map(d => Math.abs(d - mean)));
    expect(mean).toBeCloseTo(speed / 60, 2);
    expect(worst).toBeLessThan(mean * 0.35);
  });

  it('does not rubber-band at start or stop under steady network latency', () => {
    for (const latencyMs of [40, 100, 180]) {
      const predictor = new LocalMotionPredictor();
      const speed = 5.4;
      const serverZ = (t: number) => -speed * Math.max(0, Math.min(1000, t - latencyMs)) / 1000;
      predictor.reconcile({ x: 0, y: 0, z: 0 }, 0);
      let last = 0;
      let minMovingStep = Infinity;
      let maxBackward = 0;
      for (let frame = 1; frame <= 150; frame++) {
        const t = frame * 1000 / 60;
        if (Math.floor(t / 50) !== Math.floor((t - 1000 / 60) / 50)) predictor.reconcile({ x: 0, y: 0, z: serverZ(Math.floor(t / 50) * 50) }, t);
        const moving = t <= 1000;
        const z = predictor.step(t, 1 / 60, { intent: { ...intent, sprint: true }, role: 'human', canMove: moving })!.z;
        const step = last - z;
        if (moving && frame > 1) minMovingStep = Math.min(minMovingStep, step);
        if (!moving) maxBackward = Math.max(maxBackward, -step);
        last = z;
      }
      expect(minMovingStep).toBeGreaterThan(speed / 60 * 0.8);
      expect(maxBackward).toBeLessThan(0.01);
      expect(last).toBeCloseTo(-speed, 1);
      expect(predictor.latency * 1000).toBeGreaterThan(latencyMs - 30);
      expect(predictor.latency * 1000).toBeLessThan(latencyMs + 60);
    }
  });

  it('stays bounded when the server refuses to move, then settles on it', () => {
    const predictor = new LocalMotionPredictor();
    predictor.reconcile({ x: 0, y: 0, z: 0 }, 0);
    let p = predictor.position!;
    for (let frame = 1; frame <= 120; frame++) {
      const t = frame * 1000 / 60;
      if (Math.floor(t / 50) !== Math.floor((t - 1000 / 60) / 50)) predictor.reconcile({ x: 0, y: 0, z: 0 }, t);
      p = predictor.step(t, 1 / 60, { intent, role: 'human', canMove: frame <= 60 })!;
      expect(Math.abs(p.z)).toBeLessThanOrEqual(PREDICTION_TUNING.maxLeadDistance + 1e-9);
    }
    expect(Math.abs(p.z)).toBeLessThan(0.1);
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
