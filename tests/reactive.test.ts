import { describe, expect, it, vi } from 'vitest';
import { getMap, MAP_IDS } from '../shared/maps/registry';
import { scaleMap } from '../shared/maps/scale';
import type { BlackoutState, PlayerState, RoomSnapshot } from '../shared/protocol';
import {
  REACTIVE, REACTIVE_NOISE, canSpeak, findEntry, hitReactive, isActive, powerCut, reactiveBeside, reactiveCount, reactiveInReach, reactiveInSight, reactiveObjects,
  reactivesTouched, speakThrough, startReactive, stepReactives, type ReactiveEntry, type ReactiveKind,
} from '../shared/reactive';
import { createFeelController, type FeelAudio, type FeelWorld } from '../src/feel/integration';
import { disturbLabel, resolveInteractionPrompt, resolveKeycaps } from '../src/ui/hudState';
import { powerBack, reactiveLevel } from '../src/visual/reactive';
import { looseWire } from '../src/visual/machine';

const lane = reactiveObjects('hollow-lane');
const thing = (id: string) => lane.find(o => o.id === id)!;
/** Standing `away` metres in front of a thing, looking at it. */
const before = (id: string, away: number) => {
  const o = thing(id), position = { x: o.position.x + Math.sin(o.facing) * away, y: 0, z: o.position.z + Math.cos(o.facing) * away };
  return { position, rotation: Math.atan2(position.x - o.position.x, position.z - o.position.z) };
};
const NOW = 1_000_000;

describe('reactive things', () => {
  it('anchors every one of them to something the map has, with unique ids', () => {
    for (const mapId of MAP_IDS) expect(reactiveObjects(mapId), mapId).toHaveLength(reactiveCount(mapId));
    expect(new Set(lane.map(o => o.id)).size).toBe(lane.length);
    expect(new Set(lane.map(o => o.kind))).toEqual(new Set(Object.keys(REACTIVE)));
    expect(scaleMap(getMap('hollow-lane'), 1.6)).toBeDefined();
    // Each window is one of the drawn ones: same place, same way round, lit, and on the ground floor.
    for (const o of lane.filter(o => o.kind === 'window')) {
      const drawn = getMap('hollow-lane').decor!.find(d => d.kind === 'window' && d.y === o.position.y && Math.hypot(d.x - o.position.x, d.z - o.position.z) < 0.1);
      expect(drawn?.color, o.id).toBeDefined(); expect(drawn!.turn ?? 0).toBeCloseTo(o.facing); expect(o.position.y).toBeLessThan(2.5);
    }
  });

  it('runs, rests, then can be set off again', () => {
    const car = thing('car-sedan'); let entries: ReactiveEntry[] = [];
    expect(startReactive(entries, car, NOW)).toBe(true);
    expect(startReactive(entries, car, NOW + 10)).toBe(false);
    const { runMs, restMs } = REACTIVE.carAlarm;
    entries = stepReactives(entries, lane, NOW + runMs + 1, false);
    expect(isActive(entries[0], NOW + runMs + 1)).toBe(false);
    expect(startReactive(entries, car, NOW + runMs + 1)).toBe(false);
    entries = stepReactives(entries, lane, NOW + runMs + restMs, false);
    expect(entries).toEqual([]);
    expect(startReactive(entries, car, NOW + runMs + restMs)).toBe(true);
  });

  it('breaks glass once and for the whole round', () => {
    const entries: ReactiveEntry[] = [], pane = thing('window-no9');
    startReactive(entries, pane, NOW);
    expect(hitReactive(entries, pane, NOW + 5)).toBe('broken');
    expect(hitReactive(entries, pane, NOW + 9)).toBeUndefined();
    expect(stepReactives(entries, lane, NOW + 3_600_000, false)).toEqual([{ id: pane.id, state: 'broken', startedAt: NOW + 5, endsAt: 0 }]);
    expect(startReactive(entries, pane, NOW + 99)).toBe(false);
    expect(hitReactive(entries, thing('bell-no9'), NOW)).toBeUndefined();
  });

  it('a blackout stops what is electric in it, and only until the power is back', () => {
    const car = thing('car-sedan'), dark: BlackoutState = { id: 'b', position: { ...car.position }, radius: 6, until: NOW + 8000 };
    const entries: ReactiveEntry[] = [];
    startReactive(entries, car, NOW - 500);
    hitReactive(entries, thing('tv-no9'), NOW - 400);
    powerCut(entries, lane, dark, NOW);
    expect(findEntry(entries, car.id)).toEqual({ id: car.id, state: 'out', startedAt: NOW, endsAt: NOW + 8000 });
    expect(findEntry(entries, 'tv-no9')!.state).toBe('broken');
    expect(entries.some(e => !REACTIVE[thing(e.id).kind].powered)).toBe(false);
    expect(startReactive(entries, car, NOW + 7999)).toBe(false);
    expect(stepReactives(entries, lane, NOW + 8000, false).map(e => e.id)).toEqual(['tv-no9']);
  });

  it('a television speaks over its own static, never dark or broken, and stops with the voice', () => {
    const tv = thing('tv-no7'), entries: ReactiveEntry[] = [];
    startReactive(entries, tv, NOW);
    expect(speakThrough(entries, tv, NOW + 50, NOW + 3000)).toBe(true);
    expect(entries).toHaveLength(1);
    expect(stepReactives(entries, lane, NOW + 100, true)[0].endsAt).toBe(NOW + 3000);
    expect(isActive(stepReactives(entries, lane, NOW + 100, false)[0], NOW + 100)).toBe(false);
    hitReactive(entries, tv, NOW + 200);
    expect(canSpeak(entries, tv)).toBe(false);
    expect(canSpeak([], thing('car-sedan'))).toBe(false);
  });

  it('finds what is in reach, in view, on the right side of the wall', () => {
    const at = before('bell-no7', 1);
    expect(reactiveInReach(lane, undefined, at)?.id).toBe('bell-no7');
    expect(reactiveInReach(lane, undefined, { ...at, rotation: at.rotation + Math.PI })).toBeUndefined();
    expect(reactiveInReach(lane, [{ id: 'bell-no7', state: 'on', startedAt: 0, endsAt: 1 }], at)?.id).not.toBe('bell-no7');
    const inside = before('bell-no7', -1);
    expect(reactiveInReach(lane, undefined, inside)).toBeUndefined();
    expect(reactiveInReach(lane, undefined, before('window-no4', 1))).toBeUndefined(); // no prompt for a window
    expect(reactiveInSight(lane, undefined, before('window-no9', 7))?.id).toBe('window-no9');
    expect(reactiveInSight(lane, undefined, before('window-no9', 20))?.id).not.toBe('window-no9');
    expect(reactiveBeside(lane, 'doorbell', before('bell-no9', 3).position, 4)?.id).toBe('bell-no9');
    expect(reactiveBeside(lane, 'doorbell', inside.position, 4)).toBeUndefined();
  });

  it('a shot sets off what its line touches and nothing else', () => {
    const car = thing('car-sedan'), from = { x: car.position.x + 8, y: 1.6, z: car.position.z };
    expect(reactivesTouched(lane, from, { ...from, x: car.position.x + 2.3, y: 1 }, 0.2).map(o => o.id)).toEqual(['car-sedan']);
    expect(reactivesTouched(lane, from, { ...from, x: car.position.x - 8, y: 3 }, 0.2)).toEqual([]);
  });
});

const player = (extra: Partial<PlayerState> = {}): PlayerState => ({ id: 'me', name: 'me', role: 'human', position: { x: 0, y: 0, z: 0 }, rotation: 0, health: 100, alive: true, crouching: false, revealUntil: 0, markedUntil: 0, stunHits: 0, ready: false, lastInputAt: 0, ...extra });
const room = (serverTime: number, me: PlayerState, extra: Partial<RoomSnapshot> = {}): RoomSnapshot => ({ roomCode: 'ROOM01', mode: 'hunt', phase: 'playing', hostId: 'me', roundEndsAt: 0, serverTime, players: [me], props: [], noises: [], wards: [], settings: { roundLength: 1, humanHealth: 100, respawn: false, friendlyFire: false }, mapId: 'hollow-lane', ...extra });

describe('reactive prompts', () => {
  it('offers E last of all: props, wards and a lantern come first', () => {
    const me = player(before('bell-no7', 1)), ask = (extra: Partial<RoomSnapshot> = {}, who = me) => resolveInteractionPrompt(who, room(NOW, who, extra), 'me', NOW).kind;
    expect(ask()).toBe('reactive');
    expect(ask({}, { ...me, role: 'entity' })).toBe('reactive');
    expect(ask({ props: [{ id: 'p', kind: 'chair', position: { ...me.position }, rotation: 0, velocity: { x: 0, y: 0, z: 0 } }] })).toBe('grab');
    expect(ask({ wards: [{ id: 'w', label: 'W', position: { ...me.position }, lit: false, progress: 0, region: 14 }] })).not.toBe('reactive');
    expect(ask({}, { ...me, lantern: true })).toBe('none');
    const busy = room(NOW, me, { reactive: [{ id: 'bell-no7', state: 'on', startedAt: NOW, endsAt: NOW + 9 }] });
    expect(resolveInteractionPrompt(me, busy, 'me', NOW)).not.toMatchObject({ id: 'bell-no7' }); // already ringing: the mailbox beside it, perhaps
  });

  it('names on the keys what would happen', () => {
    const me = player({ ...before('car-sedan', 7), role: 'entity' }), snap = room(NOW, me);
    expect(disturbLabel(me, snap)).toBe('Car alarm');
    expect(disturbLabel(me)).toBe('Disturb');
    expect(resolveKeycaps(me, 'hunt', { kind: 'reactive', id: 'x', verb: 'Ring', noun: 'doorbell' }, NOW, snap)).toMatchObject({ use: { label: 'Ring', usable: true }, disturb: { label: 'Car alarm' } });
  });
});

describe('reactive sound and light', () => {
  const controller = () => {
    const reactive = vi.fn(), noise = vi.fn(), shatter = vi.fn();
    const audio = new Proxy({ reactive, noise, shatter } as Record<string, unknown>, { get: (t, k: string) => t[k] ??= vi.fn() }) as unknown as FeelAudio;
    const world = { updatePlayers: vi.fn(), updateProps: vi.fn(), setCameraPosition: vi.fn(), shatter: vi.fn() } satisfies FeelWorld;
    return { feel: createFeelController(world, audio), reactive, noise, shatter };
  };
  const entry: ReactiveEntry = { id: 'car-sedan', state: 'on', startedAt: NOW - 4000, endsAt: NOW + 7000 };

  it('starts for a late joiner, stops once, and never doubles the usual noise', () => {
    const { feel, reactive, noise } = controller(), at = thing('car-sedan').position;
    const noises = [{ id: `${REACTIVE_NOISE}car-sedan-1`, kind: 'disturb' as const, position: at, expiresAt: NOW + 3000 }];
    feel.onSnapshot(room(NOW, player(), { reactive: [entry], noises }), 'me', 0);
    feel.onSnapshot(room(NOW + 50, player(), { reactive: [entry], noises }), 'me', 50);
    expect(reactive.mock.calls).toEqual([['carAlarm', 'start', at, 'car-sedan']]);
    feel.onSnapshot(room(NOW + 7001, player(), { reactive: [entry] }), 'me', 7001); // at rest
    feel.onSnapshot(room(NOW + 7050, player()), 'me', 7050);
    expect(reactive.mock.calls.slice(1)).toEqual([['carAlarm', 'stop', at, 'car-sedan']]);
    expect(noise).not.toHaveBeenCalled();
  });

  it('falls silent when the round or the power goes; old breakage makes no sound', () => {
    const { feel, reactive, shatter } = controller();
    feel.onSnapshot(room(NOW, player(), { reactive: [entry, { id: 'window-no9', state: 'broken', startedAt: NOW - 60_000, endsAt: 0 }] }), 'me', 0);
    feel.onSnapshot(room(NOW + 50, player(), { reactive: [{ ...entry, state: 'out', startedAt: NOW + 50 }] }), 'me', 50);
    expect(reactive.mock.calls.map(c => c[1])).toEqual(['start', 'stop']);
    expect(shatter).not.toHaveBeenCalled();
    feel.onSnapshot(room(NOW + 100, player(), { reactive: [{ id: 'window-no7', state: 'broken', startedAt: NOW + 90, endsAt: 0 }] }), 'me', 100);
    feel.onSnapshot(room(NOW + 150, player(), { reactive: [{ id: 'window-no7', state: 'broken', startedAt: NOW + 90, endsAt: 0 }] }), 'me', 150);
    expect(shatter).toHaveBeenCalledTimes(1);
  });

  it('a television lends its picture to a stolen voice but not its static', () => {
    const { feel, reactive } = controller();
    feel.onSnapshot(room(NOW, player(), { reactive: [{ id: 'tv-no7', state: 'voice', startedAt: NOW, endsAt: NOW + 2000 }] }), 'me', 0);
    expect(reactive).not.toHaveBeenCalled();
  });

  it('keeps every look bounded and dark at both ends', () => {
    for (const kind of Object.keys(REACTIVE) as ReactiveKind[]) {
      const run = REACTIVE[kind].runMs / 1000;
      expect(reactiveLevel(kind, -0.1, run)).toBe(0);
      expect(reactiveLevel(kind, run, 0)).toBe(0);
      let peak = 0;
      for (let t = 0; t < run; t += 0.02) { const v = reactiveLevel(kind, t, run - t, 0.4); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1.6); peak = Math.max(peak, v); }
      expect(peak, kind).toBeGreaterThan(0.5);
    }
    expect(powerBack(5, 0.3)).toBe(1);
    expect(powerBack(0, 0.3)).toBeLessThan(0.5);
    const live = Array.from({ length: 2000 }, (_, i) => looseWire(i * 0.016)).reduce((a, b) => a + b) / 2000;
    expect(live).toBeGreaterThan(0.03); expect(live).toBeLessThan(0.5);
  });
});

it('lets players activate the Galleria kiosk TV from the aisle and the Unseen disturb it from afar',()=>{
  const sets=reactiveObjects('starfall-galleria');
  const tv=sets.find(o=>o.id==='tv-rewind')!;
  const facing=(dz:number)=>({position:{x:tv.position.x,y:0,z:tv.position.z+dz},rotation:0});
  expect(reactiveInReach(sets,[],facing(1.1))).toBe(tv);
  expect(reactiveInSight(sets,[],facing(7))).toBe(tv);
  expect(reactiveInReach(sets,[],facing(7))).toBeUndefined();
});
