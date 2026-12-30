import { describe, expect, it } from 'vitest';
import type { NoiseState, PlayerState, PropState, RoomSnapshot } from '../shared/protocol';
import { NoiseDedup, SnapshotEventDetector } from '../src/feel/events';

function noise(id: string, kind: NoiseState['kind'] = 'whisper', expiresAt = 5000): NoiseState {
  return { id, kind, position: { x: 1, y: 0, z: 2 }, expiresAt };
}
function player(id: string, extra: Partial<PlayerState> = {}): PlayerState {
  return { id, name: id, role: 'human', position: { x: 0, y: 0, z: 0 }, rotation: 0, health: 100, alive: true, crouching: false, revealUntil: 0, markedUntil: 0, stunHits: 0, ready: false, lastInputAt: 0, ...extra };
}
function prop(id: string, extra: Partial<PropState> = {}): PropState {
  return { id, kind: 'bottle', position: { x: 0, y: 0, z: 0 }, rotation: 0, velocity: { x: 0, y: 0, z: 0 }, ...extra };
}
function snapshot(serverTime: number, players: PlayerState[], props: PropState[] = [], noises: NoiseState[] = []): RoomSnapshot {
  return { roomCode: 'ABC123', mode: 'hunt', phase: 'playing', hostId: 'a', roundEndsAt: 0, serverTime, players, props, noises, settings: { roundLength: 900000, humanHealth: 100, respawn: false, friendlyFire: false }, mapId: 'research-facility' };
}

describe('NoiseDedup', () => {
  it('returns each noise id once across repeated snapshots', () => {
    const dedup = new NoiseDedup();
    expect(dedup.filterNew([noise('n-1')], 1000)).toHaveLength(1);
    expect(dedup.filterNew([noise('n-1')], 1050)).toHaveLength(0);
    expect(dedup.filterNew([noise('n-1'), noise('n-2', 'disturb')], 1100).map(n => n.id)).toEqual(['n-2']);
  });

  it('treats the same id with a different kind as a distinct noise', () => {
    const dedup = new NoiseDedup();
    expect(dedup.filterNew([noise('n-1', 'whisper'), noise('n-1', 'disturb')], 1000)).toHaveLength(2);
  });

  it('prime suppresses noises already in progress when joining', () => {
    const dedup = new NoiseDedup();
    dedup.prime([noise('n-1')], 1000);
    expect(dedup.filterNew([noise('n-1')], 1050)).toHaveLength(0);
  });

  it('skips already-expired noises and prunes memory', () => {
    const dedup = new NoiseDedup(100, 8);
    expect(dedup.filterNew([noise('old', 'whisper', 500)], 1000)).toHaveLength(0);
    dedup.filterNew([noise('n-1', 'whisper', 1100)], 1000);
    dedup.filterNew([], 10_000);
    expect(dedup.size).toBe(0);
    for (let i = 0; i < 20; i++) dedup.filterNew([noise(`x-${i}`, 'whisper', 50_000)], 20_000);
    expect(dedup.size).toBeLessThanOrEqual(8);
  });
});

describe('SnapshotEventDetector', () => {
  it('emits nothing on the first snapshot and primes its noises', () => {
    const detector = new SnapshotEventDetector();
    expect(detector.process(snapshot(1000, [player('me')], [], [noise('n-1')]), 'me')).toEqual([]);
    expect(detector.process(snapshot(1050, [player('me')], [], [noise('n-1')]), 'me')).toEqual([]);
  });

  it('detects hits, incapacitation, marks, reveals, pickup, throw, impact and new noises', () => {
    const detector = new SnapshotEventDetector();
    detector.process(snapshot(1000,
      [player('me'), player('other'), player('ent', { role: 'entity' })],
      [prop('held', { carrierId: 'me', position: { x: 0, y: 1.1, z: 0 } }), prop('free'), prop('falling', { position: { x: 0, y: 0.6, z: 0 } })]), 'me');
    const events = detector.process(snapshot(1050,
      [player('me', { health: 65 }), player('other', { alive: false, health: 0 }), player('ent', { role: 'entity', markedUntil: 6000, revealUntil: 3000 })],
      [prop('held', { position: { x: 0, y: 1.3, z: -1 }, velocity: { x: 0, y: 4, z: -7 } }), prop('free', { carrierId: 'me' }), prop('falling', { position: { x: 0, y: 0, z: 0 } })],
      [noise('n-9', 'disturb')]), 'me');
    const kinds = events.map(e => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(['localHit', 'remoteIncapacitated', 'entityMarked', 'reveal', 'pickup', 'throw', 'impact', 'noise']));
    expect(events.find(e => e.kind === 'localHit')).toMatchObject({ amount: 35 });
    expect(events.find(e => e.kind === 'throw')).toMatchObject({ local: true });
    expect(events.find(e => e.kind === 'impact')).toMatchObject({ propKind: 'bottle' });
  });

  it('hears things land upstairs and hit walls, once each', () => {
    const detector = new SnapshotEventDetector(), impacts: number[] = [];
    const flight: [number, number, number][] = [[3, 2, 7], [2.7, -4, 7], [2.5, -5, -2.4], [2.2, -6, -2.3], [2, 0, 0], [2, 0, 0], [2, 0, 0]];
    flight.forEach(([y, vy, vx], i) => {
      const events = detector.process(snapshot(1000 + i * 50, [player('me')], [prop('chair', { kind: 'chair', position: { x: 0, y, z: 0 }, velocity: { x: vx, y: vy, z: 0 } })]), 'me');
      if (events.some(e => e.kind === 'impact')) impacts.push(i);
    });
    expect(impacts).toEqual([2, 4]);
  });

  it('distinguishes local incapacitation/marks and ignores drops', () => {
    const detector = new SnapshotEventDetector();
    detector.process(snapshot(1000, [player('me', { role: 'entity' })], [prop('held', { carrierId: 'me', position: { x: 0, y: 1.1, z: 0 } })]), 'me');
    const marked = detector.process(snapshot(1050, [player('me', { role: 'entity', markedUntil: 9000 })], [prop('held', { position: { x: 0, y: 0, z: 0 } })]), 'me');
    expect(marked.map(e => e.kind)).toEqual(['localMarked']);
    detector.reset();
    detector.process(snapshot(2000, [player('me')]), 'me');
    expect(detector.process(snapshot(2050, [player('me', { alive: false, health: 0 })]), 'me').map(e => e.kind)).toEqual(['localIncapacitated']);
    expect(detector.process(snapshot(2100, [player('me')]), 'me').map(e => e.kind)).toEqual(['localRespawned']);
  });
});
