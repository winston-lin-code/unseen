import { describe, expect, it, vi } from 'vitest';
import type { PlayerState, RoomSnapshot, WardState } from '../shared/protocol';
import { createFeelController, localCueReady, parseMotionBearing, FEEL_TUNING, type FeelAudio, type FeelWorld } from '../src/feel/integration';
import { SnapshotEventDetector } from '../src/feel/events';
import { CameraFeel, type CameraFeelInput } from '../src/feel/camera';

type Extra = Record<string, unknown>;
function player(id: string, extra: Partial<PlayerState> & Extra = {}): PlayerState {
  return { id, name: id, role: 'human', position: { x: 0, y: 0, z: 0 }, rotation: 0, health: 100, alive: true, crouching: false, revealUntil: 0, markedUntil: 0, stunHits: 0, ready: false, lastInputAt: 0, ...extra } as PlayerState;
}
function snapshot(serverTime: number, players: PlayerState[], extra: Partial<RoomSnapshot> & Extra = {}): RoomSnapshot {
  return { roomCode: 'ROOM01', mode: 'hunt', phase: 'playing', hostId: 'me', roundEndsAt: 0, serverTime, players, props: [], noises: [], settings: { roundLength: 900000, humanHealth: 100, respawn: false, friendlyFire: false }, mapId: 'research-facility', ...extra } as RoomSnapshot;
}
function fakes() {
  const world = { updatePlayers: vi.fn(), updateProps: vi.fn(), setCameraPosition: vi.fn(), setCameraPose: vi.fn(), playEffect: vi.fn() } satisfies FeelWorld;
  const audio = {
    footstep: vi.fn(), setListener: vi.fn(), setHeartbeat: vi.fn(), setTension: vi.fn(), setAmbienceMap: vi.fn(), update: vi.fn(),
    playCue: vi.fn(), impact: vi.fn(), noise: vi.fn(), roundTransition: vi.fn(), pickup: vi.fn(), ui: vi.fn(),
    footstepTrail: vi.fn(), wardPulse: vi.fn(), motionPing: vi.fn(), containment: vi.fn(), reviveRelief: vi.fn(), roundEnd: vi.fn(),
    setChannel: vi.fn(), setHunger: vi.fn(), setExposed: vi.fn(), setMuffle: vi.fn(), setFocus: vi.fn(), setPain: vi.fn(),
    setLightBalance: vi.fn(), setBindingHour: vi.fn(), setLongDark: vi.fn(), setEcho: vi.fn(), setPresence: vi.fn(), pingBell: vi.fn(), snuffed: vi.fn(), setFlicker: vi.fn(), setFireSources: vi.fn(),
  } satisfies FeelAudio;
  return { world, audio };
}
const idle = { forward: 0, strafe: 0, sprint: false, crouch: false, yaw: 0, pitch: 0 };
const cues = (audio: ReturnType<typeof fakes>['audio'], cue: string) => audio.playCue.mock.calls.filter(([c]) => c === cue);
const last = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1);

describe('local ability cue gating', () => {
  it('prefers the server ready-at time over the local mirror', () => {
    expect(localCueReady({ readyAt: 5000, serverNow: 4000, sinceLastCueMs: Infinity, mirrorMs: 0 })).toBe(false);
    expect(localCueReady({ readyAt: 5000, serverNow: 5000, sinceLastCueMs: Infinity, mirrorMs: 99999 })).toBe(true);
    // Echo window covers the round trip before the snapshot reports the new cooldown.
    expect(localCueReady({ readyAt: 0, serverNow: 5000, sinceLastCueMs: 100, mirrorMs: 99999 })).toBe(false);
    expect(localCueReady({ sinceLastCueMs: 500, mirrorMs: 1000 })).toBe(false);
    expect(localCueReady({ sinceLastCueMs: 1000, mirrorMs: 1000 })).toBe(true);
  });

  it('gates blackout/decoy cues with server cooldowns, mirrors otherwise, and ignores the wrong role', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    // Server clock = local + 10_000. Blackout ready at server 12_000 (local 2_000).
    feel.onSnapshot(snapshot(10_000, [player('me', { role: 'entity', cooldowns: { blackout: 12_000 } })]), 'me', 0);
    feel.onLocalAbility('blackout', 1000);
    expect(cues(audio, 'blackoutCast')).toHaveLength(0);
    feel.onLocalAbility('blackout', 2000);
    expect(cues(audio, 'blackoutCast')).toHaveLength(1);
    // No server value for decoy: local mirror applies.
    feel.onLocalAbility('decoy', 2000);
    feel.onLocalAbility('decoy', 2000 + FEEL_TUNING.localMirrorMs.decoy! - 1);
    expect(cues(audio, 'decoyCast')).toHaveLength(1);
    feel.onLocalAbility('flare', 3000);
    expect(cues(audio, 'flare')).toHaveLength(0);
  });

  it('lets only an echo ping', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(1000, [player('me')]), 'me', 0);
    feel.onLocalAbility('ping', 100);
    expect(cues(audio, 'pingCast')).toHaveLength(0);
    feel.onSnapshot(snapshot(1050, [player('me', { alive: false, echo: true })]), 'me', 50);
    feel.onLocalAbility('ping', 200);
    expect(cues(audio, 'pingCast')).toHaveLength(1);
  });
});

describe('server event mapping', () => {
  it('maps motion bearings (field or legacy text) and the no-motion blip', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onEvent({ type: 'event', kind: 'motion', text: 'Movement', bearing: 'left' }, 0);
    feel.onEvent({ type: 'event', kind: 'motion', text: 'Nothing moving' }, 1000);
    feel.onEvent({ type: 'event', kind: 'noise', text: 'Motion detector: movement behind you' }, 2000);
    expect(audio.motionPing.mock.calls).toEqual([['left'], [undefined], ['behind']]);
    expect(parseMotionBearing('Motion: RIGHT')).toBe('right');
  });

  it('plays round-end music from the local perspective', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(1000, [player('me', { role: 'entity' })]), 'me', 0);
    feel.onEvent({ type: 'event', kind: 'roundEnd', text: 'The Unseen wins', winner: 'entity' }, 10);
    expect(last(audio.roundEnd)).toEqual(['entity', 'entity']);
    expect(last(audio.setHeartbeat)).toEqual([0]);
  });

  it('dedups snapshot- and event-derived ward/blackout/revive cues', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    const ward: WardState = { id: 'w1', label: 'A', position: { x: 2, y: 0, z: 2 }, lit: false, progress: 0, region: 6 };
    feel.onSnapshot(snapshot(1000, [player('me')], { wards: [ward], containment: 0, containmentGoal: 4 }), 'me', 0);
    feel.onEvent({ type: 'event', kind: 'ward', text: 'Ward lit' }, 20);
    feel.onSnapshot(snapshot(1050, [player('me')], { wards: [{ ...ward, lit: true }], containment: 1, containmentGoal: 4 }), 'me', 50);
    expect(cues(audio, 'wardLit')).toHaveLength(1);
    expect(audio.containment).toHaveBeenCalledTimes(1);
    expect(audio.containment.mock.calls[0][0]).toBe(1);
    expect(audio.containment.mock.calls[0][2]).toBeGreaterThan(0); // waits for the ward stinger

    feel.onSnapshot(snapshot(1100, [player('me')], { wards: [{ ...ward, lit: true }], blackouts: [{ id: 'b1', position: { x: 1, y: 0, z: 1 }, radius: 8, until: 9000 }] }), 'me', 100);
    feel.onEvent({ type: 'event', kind: 'blackout', text: 'Blackout', position: { x: 1, y: 0, z: 1 } }, 120);
    expect(cues(audio, 'blackout')).toHaveLength(1);
    expect(cues(audio, 'blackoutDistant')).toHaveLength(0);
  });

  it('plays a distant flicker for blackouts outside the radius and muffles only inside', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(1000, [player('me')]), 'me', 0);
    feel.onSnapshot(snapshot(1050, [player('me')], { blackouts: [{ id: 'b1', position: { x: 20, y: 0, z: 0 }, radius: 6, until: 9000 }] }), 'me', 50);
    expect(cues(audio, 'blackoutDistant')).toHaveLength(1);
    feel.frame(60, idle);
    expect(last(audio.setMuffle)).toEqual([0]);
    feel.onSnapshot(snapshot(1100, [player('me')], { blackouts: [{ id: 'b2', position: { x: 1, y: 0, z: 0 }, radius: 6, until: 9000 }] }), 'me', 3000);
    feel.frame(3010, idle);
    expect(last(audio.setMuffle)![0]).toBeGreaterThan(0);
  });

  it('steadies the heartbeat on a local revive', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(1000, [player('me', { alive: false, downedAt: 900 })]), 'me', 0);
    feel.onSnapshot(snapshot(1050, [player('me', { downedAt: 900 })]), 'me', 50);
    feel.onEvent({ type: 'event', kind: 'revive', text: 'Revived', playerId: 'me' }, 60);
    expect(audio.reviveRelief).toHaveBeenCalledTimes(1);
    expect(audio.reviveRelief).toHaveBeenCalledWith();
  });

  it('routes unveiled, bind, snuff and ping events', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(1000, [player('me'), player('ent', { role: 'entity', position: { x: 25, y: 0, z: 0 } })]), 'me', 0);
    const event = (kind: string, extra: Extra = {}, at = 0) => feel.onEvent({ type: 'event', kind, text: kind, ...extra } as never, at);
    event('unveiled', {}, 10);
    event('unveiled', {}, 20);
    expect(cues(audio, 'unveiled')).toHaveLength(1);
    event('bind', {}, 30);
    expect(cues(audio, 'bindSeal')).toHaveLength(1);
    event('snuff', { position: { x: 30, y: 0, z: 0 } }, 40);
    expect(last(audio.snuffed)).toEqual([{ x: 30, y: 0, z: 0 }, false]);
    event('ping', { position: { x: 25, y: 0, z: 0 } }, 50);
    expect(audio.pingBell).toHaveBeenCalledWith({ x: 25, y: 0, z: 0 });
  });

  it('does not ring echo pings for the Unseen', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(1000, [player('me', { role: 'entity' })]), 'me', 0);
    feel.onEvent({ type: 'event', kind: 'ping', text: 'ping', position: { x: 1, y: 0, z: 1 } } as never, 10);
    expect(audio.pingBell).not.toHaveBeenCalled();
  });
});

describe('snapshot-driven feature feel', () => {
  it('routes decoy and real footsteps noises through the same trail call', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(1000, [player('me')]), 'me', 0);
    const pos = { x: 3, y: 0, z: 3 };
    feel.onSnapshot(snapshot(1050, [player('me')], { noises: [{ id: 'd1', kind: 'decoy', position: pos, expiresAt: 5000 }, { id: 'f1', kind: 'footsteps', position: pos, expiresAt: 5000 }] }), 'me', 50);
    expect(audio.footstepTrail.mock.calls).toEqual([[pos], [pos]]);
    expect(audio.noise).not.toHaveBeenCalled();
    expect(world.playEffect).not.toHaveBeenCalled();
  });

  it('plays ward pulses with emphasis for the entity only', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    const pulse = { id: 'p1', kind: 'ward' as const, position: { x: 9, y: 0, z: 0 }, expiresAt: 5000 };
    feel.onSnapshot(snapshot(1000, [player('me', { role: 'entity' })]), 'me', 0);
    feel.onSnapshot(snapshot(1050, [player('me', { role: 'entity' })], { noises: [pulse] }), 'me', 50);
    expect(last(audio.wardPulse)).toEqual([pulse.position, true]);
  });

  it('drives channel, hunger, exposure, pain, focus and objective layers each frame', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    const wards = [true, false, false, false].map((lit, i): WardState => ({ id: `w${i}`, label: `${i}`, position: { x: 0, y: 0, z: 0 }, lit, progress: 0, region: 6 }));
    feel.onSnapshot(snapshot(10_000, [player('me', { channel: { kind: 'ward', targetId: 'w1', startedAt: 9_000, endsAt: 15_000 } })], { wards, longDarkEndsAt: 0 }), 'me', 0);
    feel.frame(0, idle);
    const [kind, progress] = last(audio.setChannel)!;
    expect(kind).toBe('ward');
    expect(progress).toBeGreaterThan(0.1);
    expect(progress).toBeLessThan(0.3);
    expect(last(audio.setLightBalance)).toEqual([0.25]);

    feel.onSnapshot(snapshot(10_050, [player('me', { role: 'entity', hunger: 1, exposedUntil: 12_000, veil: 1 })], { wards, longDarkEndsAt: 20_000 }), 'me', 50);
    feel.onSnapshot(snapshot(10_100, [player('me', { role: 'entity', hunger: 1, exposedUntil: 12_000, veil: 0.97 })], { wards, longDarkEndsAt: 20_000 }), 'me', 100);
    feel.frame(110, idle);
    expect(last(audio.setHunger)).toEqual([1, true]);
    expect(last(audio.setExposed)).toEqual([true]);
    expect(last(audio.setPain)![0]).toBeGreaterThan(0.5);
    expect(last(audio.setLongDark)).toEqual([true]);
    expect(last(audio.setChannel)).toEqual([undefined]);
    expect(cues(audio, 'veilSizzle')).toHaveLength(1);
  });

  it('suppresses the flashlight flicker for a crouched, stationary Unseen and restores it when it moves (no heartbeat)', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    for (let i = 0; i <= 12; i++) {
      feel.onSnapshot(snapshot(1000 + i * 50, [player('me'), player('ent', { role: 'entity', crouching: true, position: { x: 3, y: 0, z: 0 } })]), 'me', i * 50);
      feel.frame(i * 50 + 10, idle);
    }
    expect(last(audio.setFlicker)).toEqual([0]);
    for (let i = 13; i <= 30; i++) {
      feel.onSnapshot(snapshot(1000 + i * 50, [player('me'), player('ent', { role: 'entity', crouching: false, position: { x: 3, y: 0, z: (i - 13) * 0.15 } })]), 'me', i * 50);
      feel.frame(i * 50 + 10, idle);
    }
    expect(last(audio.setFlicker)).toEqual([3]);
    expect(feel.flickerStep).toBe(3);
    expect(audio.setHeartbeat.mock.calls.every(([v]) => v === 0)).toBe(true);
  });

  it('gives an echo a muffled world and a coarse panned presence within 18 m', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(1000, [player('me', { alive: false, echo: true }), player('ent', { role: 'entity', position: { x: 10, y: 0, z: 0 } })]), 'me', 0);
    feel.frame(10, idle);
    expect(last(audio.setEcho)).toEqual([true]);
    const [level, pan] = last(audio.setPresence)!;
    expect(level).toBe(0.66);
    expect(pan).toBeGreaterThan(0.9);
    expect(last(audio.setHeartbeat)).toEqual([0]);
  });

  it('ticks the clock once per second in the final 15 s of the Long Dark', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(10_000, [player('me')], { longDarkEndsAt: 20_000 }), 'me', 0);
    for (let t = 0; t <= 3000; t += 100) feel.frame(t, idle);
    expect(cues(audio, 'clockTick').length).toBeGreaterThanOrEqual(3);
    expect(cues(audio, 'clockTick').length).toBeLessThanOrEqual(4);
  });
});

describe('carry the flame', () => {
  it('sonifies carriers and dropped lanterns with sputter rising toward gutterAt', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    feel.onSnapshot(snapshot(10_000, [player('me', { lantern: true }), player('ally', { lantern: true, position: { x: 5, y: 0, z: 0 } })], {
      lanterns: [{ id: 'l1', position: { x: -4, y: 0, z: 0 }, gutterAt: 11_000 }, { id: 'l2', position: { x: 3, y: 0, z: 3 }, gutterAt: 19_500 }],
    }), 'me', 0);
    feel.frame(10, idle);
    const fires = last(audio.setFireSources)![0] as Array<{ id: string; local?: boolean; sputter?: number }>;
    expect(fires.map(f => f.id).sort()).toEqual(['l:l1', 'l:l2', 'p:ally', 'p:me']);
    expect(fires.find(f => f.id === 'p:me')!.local).toBe(true);
    expect(fires.find(f => f.id === 'l:l1')!.sputter!).toBeGreaterThan(fires.find(f => f.id === 'l:l2')!.sputter!);
  });

  it('whooshes on take, swells on placement, and chokes out on gutter', () => {
    const { world, audio } = fakes();
    const feel = createFeelController(world, audio);
    const lantern = { id: 'l1', position: { x: 4, y: 0, z: 0 }, gutterAt: 1_100 };
    feel.onSnapshot(snapshot(1000, [player('me'), player('ally', { position: { x: 3, y: 0, z: 0 } })], { lanterns: [lantern] }), 'me', 0);
    feel.onSnapshot(snapshot(1050, [player('me', { lantern: true }), player('ally', { position: { x: 3, y: 0, z: 0 } })], { lanterns: [lantern] }), 'me', 50);
    expect(audio.playCue).toHaveBeenCalledWith('lanternTake', undefined);
    feel.onSnapshot(snapshot(1100, [player('me', { lantern: true, channel: { kind: 'kindle', targetId: 'w1', startedAt: 1100, endsAt: 2100 } }), player('ally', { position: { x: 3, y: 0, z: 0 } })]), 'me', 100);
    expect(audio.playCue).toHaveBeenCalledWith('gutter', lantern.position);
    feel.frame(110, idle);
    expect(last(audio.setChannel)![0]).toBe('kindle');
    feel.onSnapshot(snapshot(2150, [player('me'), player('ally', { position: { x: 3, y: 0, z: 0 } })]), 'me', 1150);
    expect(audio.playCue).toHaveBeenCalledWith('lanternPlace', undefined);
  });

  it('does not treat an early lantern pickup as guttering', () => {
    const d = new SnapshotEventDetector();
    d.process(snapshot(1000, [player('me')], { lanterns: [{ id: 'l1', position: { x: 0, y: 0, z: 0 }, gutterAt: 9000 }] }), 'me');
    expect(d.process(snapshot(1050, [player('me', { lantern: true })], { lanterns: [] }), 'me').map(e => e.kind)).toEqual(['lanternTake']);
  });
});

describe('detector feature edges', () => {
  it('emits ward, snuff, containment, blackout, exposure, unveil, empowered and battery edges once', () => {
    const d = new SnapshotEventDetector();
    const ward: WardState = { id: 'w1', label: 'A', position: { x: 0, y: 0, z: 0 }, lit: false, progress: 0, region: 6 };
    const human = (battery: number) => player('me', { battery });
    const ent = (extra: Extra) => player('ent', { role: 'entity', ...extra });
    d.process(snapshot(1000, [human(0.25), ent({ hunger: 0.5, veil: 1 })], { wards: [ward], containment: 0 }), 'me');
    const kinds = d.process(snapshot(1050, [human(0.15), ent({ hunger: 1, exposedUntil: 3000, veil: 0, unveiledUntil: 9000 })], {
      wards: [{ ...ward, lit: true }], containment: 1, blackouts: [{ id: 'b', position: { x: 0, y: 0, z: 0 }, radius: 5, until: 5000 }], bindingHour: true,
    }), 'me').map(e => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(['wardLit', 'containment', 'blackoutStart', 'exposed', 'empowered', 'veilBurn', 'unveiled', 'batteryLow', 'bindingHourStart']));
    const again = d.process(snapshot(1100, [human(0), ent({ hunger: 1, exposedUntil: 3000, veil: 0, unveiledUntil: 9000 })], {
      wards: [ward], containment: 1, blackouts: [{ id: 'b', position: { x: 0, y: 0, z: 0 }, radius: 5, until: 5000 }], bindingHour: true,
    }), 'me').map(e => e.kind);
    expect(again.sort()).toEqual(['batteryDead', 'wardSnuffed']);
  });

  it('ignores ward resets across a round restart', () => {
    const d = new SnapshotEventDetector();
    const ward: WardState = { id: 'w1', label: 'A', position: { x: 0, y: 0, z: 0 }, lit: true, progress: 1, region: 6 };
    d.process(snapshot(1000, [player('me')], { wards: [ward], roundEndsAt: 5000 }), 'me');
    expect(d.process(snapshot(1050, [player('me')], { wards: [{ ...ward, lit: false }], roundEndsAt: 99_000 }), 'me')).toEqual([]);
  });
});

describe('camera state feel', () => {
  const base: CameraFeelInput = { dt: 1 / 60, time: 0, role: 'entity', speed: 0, sprint: false, crouch: false, height: 0, alive: true, health: 100, maxHealth: 100, marked: false, threat: 0, reducedMotion: false };
  const run = (input: Partial<CameraFeelInput>, frames = 30) => {
    const cam = new CameraFeel();
    let out = cam.update({ ...base });
    for (let i = 1; i <= frames; i++) out = cam.update({ ...base, ...input, time: i / 60 });
    return out;
  };
  it('narrows the FOV and recoils on exposure, squeezes in blackouts, sways while channeling', () => {
    const calm = run({});
    expect(run({ exposed: true }, 6).fovOffset).toBeLessThan(calm.fovOffset - 1);
    expect(run({ dread: 1 }, 120).fovOffset).toBeLessThan(calm.fovOffset - 1);
    // ~quarter of the slow channel-sway period, where the sway peaks.
    const sway = run({ role: 'human', channeling: true }, 68);
    const still = run({ role: 'human' }, 68);
    expect(Math.abs(sway.swayX)).toBeGreaterThan(Math.abs(still.swayX) + 0.002);
  });
  it('respects reduced motion', () => {
    const out = run({ role: 'human', channeling: true, exposed: true, empowered: true, dread: 1, reducedMotion: true }, 140);
    expect(out.swayX).toBe(0);
    expect(out.roll).toBe(0);
    expect(out.pitchOffset).toBe(0);
  });
});
