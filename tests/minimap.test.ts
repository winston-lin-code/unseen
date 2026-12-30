import { describe, expect, it } from 'vitest';
import type { NoiseState, PlayerState, RoomSnapshot } from '../shared/protocol';
import { getMap, MAP_IDS } from '../shared/maps/registry';
import { HeardNoises, MINIMAP_SIZES, nextMinimapSize, planShape, projectToMap, resolveMinimapMarks, resolveMinimapSignal } from '../src/minimap';
import { getControlEntries, renderHudMarkup } from '../src/ui/markup';

function mk(id: string, role: 'human' | 'entity', x = 0, z = 0, extra: Partial<PlayerState> = {}): PlayerState {
  return { id, name: id, role, position: { x, y: 0, z }, rotation: 0, health: 100, alive: true, crouching: false, revealUntil: 0, markedUntil: 0, stunHits: 0, ready: false, lastInputAt: 0, ...extra };
}
function snap(players: PlayerState[], extra: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return { roomCode: 'AB12CD', mode: 'hunt', phase: 'playing', hostId: 'me', roundEndsAt: 0, serverTime: 0, players, props: [], noises: [], settings: { roundLength: 1, humanHealth: 100, respawn: false, friendlyFire: false }, mapId: 'hollow-lane', ...extra };
}
/** An Unseen whose every field but id and role throws when read. */
function untouchable(): PlayerState {
  return new Proxy(mk('u', 'entity'), { get(target, key) { if (key === 'id' || key === 'role') return target[key]; throw new Error(`minimap read the Unseen's ${String(key)}`); } });
}
const noise = (id: string, kind: NoiseState['kind'], x: number, z: number, extra: Partial<NoiseState> = {}): NoiseState => ({ id, kind, position: { x, y: 0, z }, expiresAt: 5000, ...extra });
const wards = [
  { id: 'a', label: 'A', position: { x: 5, y: 0, z: 5 }, lit: true, progress: 1, region: 14 },
  { id: 'b', label: 'B', position: { x: -5, y: 0, z: 5 }, lit: false, progress: 0, region: 14 },
];

describe('minimap fairness: humans never learn where the Unseen is', () => {
  const humans = [mk('me', 'human'), mk('h', 'human', 3, 4), mk('d', 'human', 8, 8, { alive: false })];
  for (const mode of ['hunt', 'purge', 'sandbox'] as const) {
    it(`reads nothing of the Unseen but its role (${mode})`, () => {
      const marks = resolveMinimapMarks(snap([...humans, untouchable()], { mode, wards }), 'me');
      expect(marks.map((m) => m.kind)).toEqual(['ward', 'ward', 'mate', 'downed']);
    });
  }
  it('draws the same map wherever the Unseen is and whatever state it is in', () => {
    const base = resolveMinimapMarks(snap([...humans, mk('u', 'entity', 1, 1)], { wards }), 'me');
    const exposed = mk('u', 'entity', -20, 14, { revealUntil: 9e9, markedUntil: 9e9, exposedUntil: 9e9, unveiledUntil: 9e9, alive: false, channel: { kind: 'snuff', targetId: 'a', startedAt: 0, endsAt: 1 } });
    expect(resolveMinimapMarks(snap([...humans, exposed], { wards }), 'me')).toEqual(base);
  });
  it('ignores everything the Unseen causes: noises, decoys, blackouts, props, a draining ward', () => {
    const clean = resolveMinimapMarks(snap(humans, { wards }), 'me');
    const traces = snap(humans, {
      wards: [{ ...wards[0], progress: 0.4 }, wards[1]],
      noises: [noise('1', 'footsteps', 2, 2), noise('2', 'decoy', 3, 3), noise('3', 'whisper', 4, 4), noise('4', 'bell', 5, 5)],
      blackouts: [{ id: 'x', position: { x: 9, y: 0, z: 9 }, radius: 9, until: 9e9 }],
      props: [{ id: 'p', kind: 'crate', position: { x: 1, y: 1, z: 1 }, rotation: 0, velocity: { x: 9, y: 0, z: 0 }, carrierId: 'u' }],
    });
    expect(resolveMinimapMarks(traces, 'me')).toEqual(clean);
  });
  it('keeps noises from humans, alive or down', () => {
    const heard = new HeardNoises();
    for (const me of [mk('me', 'human'), mk('me', 'human', 0, 0, { alive: false, echo: true })]) {
      heard.ingest(snap([me, untouchable()], { noises: [noise('1', 'footsteps', 1, 1), noise('2', 'decoy', 1, 1)] }), 'me', 0);
      expect(heard.heard.size).toBe(0);
    }
  });
  it('shows nothing to a viewer the server does not list', () => {
    expect(resolveMinimapMarks(snap([mk('u', 'entity')], { wards }), 'ghost')).toEqual([]);
  });
});

describe('minimap for the Unseen: objectives and what it hears', () => {
  const me = mk('me', 'entity');
  it('never draws humans', () => {
    const marks = resolveMinimapMarks(snap([me, mk('h', 'human', 2, 2), mk('d', 'human', 3, 3, { alive: false })], { wards, lanterns: [{ id: 'l', position: { x: 1, y: 0, z: 1 }, gutterAt: 9 }] }), 'me');
    expect(marks.map((m) => m.kind)).toEqual(['ward', 'ward', 'lantern']);
  });
  it('hears only what sound-sight hears, for as long', () => {
    const heard = new HeardNoises();
    const sneaking = mk('h', 'human', 2, 2, { crouching: true });
    const s = snap([me, sneaking], { noises: [noise('near', 'footsteps', 4, 4), noise('far', 'gunfire', 40, 0), noise('soft', 'footsteps', 2, 2, { sourceId: 'h' }), noise('own', 'footsteps', 1, 1, { sourceId: 'me' }), noise('fake', 'decoy', 1, 1)] });
    heard.ingest(s, 'me', 0);
    expect([...heard.heard.keys()]).toEqual(['near']);
    // Walking up to an old sound does not make it heard.
    heard.ingest({ ...s, players: [mk('me', 'entity', 38, 0), sneaking] }, 'me', 100);
    expect(heard.heard.has('far')).toBe(false);
    heard.ingest(s, 'me', 2000);
    expect(heard.heard.size).toBe(0);
  });
});

describe('minimap drawing rules', () => {
  it('keeps objectives and the fallen on the rim, not the living', () => {
    const marks = resolveMinimapMarks(snap([mk('me', 'human'), mk('h', 'human', 1, 1, { lantern: true }), mk('d', 'human', 2, 2, { alive: false })], { wards }), 'me');
    expect(marks.map((m) => !!m.pin)).toEqual([true, true, false, true]);
    expect(marks[2].lit).toBe(true);
  });
  it('turns the map so forward is up', () => {
    const out = { x: 0, y: 0 };
    for (const yaw of [0, 1, Math.PI / 2, -2.4]) {
      projectToMap(-Math.sin(yaw) * 10, -Math.cos(yaw) * 10, yaw, 2, out);
      expect(out.x).toBeCloseTo(0); expect(out.y).toBeCloseTo(-20);
      projectToMap(Math.cos(yaw) * 10, -Math.sin(yaw) * 10, yaw, 2, out);
      expect(out.x).toBeCloseTo(20); expect(out.y).toBeCloseTo(0);
    }
    projectToMap(3, 4, 0, 1, out);
    expect(out).toEqual({ x: 3, y: 4 });
  });
  it('goes to static for a human in a blackout or with a dead battery', () => {
    const dark = [{ id: 'b', position: { x: 0, y: 0, z: 0 }, radius: 9, until: 100 }];
    expect(resolveMinimapSignal(mk('me', 'human'), dark, 50)).toBe('faint');
    expect(resolveMinimapSignal(mk('me', 'human'), dark, 150)).toBe('clear');
    expect(resolveMinimapSignal(mk('me', 'human', 20), dark, 50)).toBe('clear');
    expect(resolveMinimapSignal(mk('me', 'human', 0, 0, { battery: 0 }), undefined, 0)).toBe('faint');
    expect(resolveMinimapSignal(mk('me', 'entity'), dark, 50)).toBe('clear');
  });
  it('inks walls or buildings on every map', () => {
    for (const id of MAP_IDS) {
      const map = getMap(id), boxes = new Map(map.geometry.map((b) => [b.collisionId, b]));
      expect(map.collisions.filter((c) => planShape(c, boxes.get(c.id)) !== 'cover').length, id).toBeGreaterThan(20);
    }
  });
  it('cycles small, large, off, and M is documented for every role', () => {
    expect(MINIMAP_SIZES.map(nextMinimapSize)).toEqual(['large', 'off', 'small']);
    for (const role of ['human', 'entity'] as const) for (const mode of ['hunt', 'purge', 'sandbox'] as const) {
      expect(getControlEntries(role, { mode }).some((c) => c.keys[0] === 'M' && /map/i.test(c.action))).toBe(true);
      expect(renderHudMarkup({ roomCode: 'A', mode, mapName: 'x', role, isHost: false, respawn: false, controlsCollapsed: true, pointerLocked: true })).toContain('id="minimap"');
    }
  });
});
