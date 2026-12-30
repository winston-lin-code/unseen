import { describe, expect, it } from 'vitest';
import { getMap } from '../shared/maps/registry';
import {
  LOS_GAIN, RADIO_ENTITY_OVERHEAR_RANGE, VOICE_ECHO_WHISPER_RANGE, VOICE_ENTITY_RANGE, VOICE_HUMAN_RANGE,
  isPolitePeer, mayCaptureVoice, mimicTargetFromAim, mimicVoiceMix, proximityVoiceMix, radioReception,
  segmentHitsBox, shouldSendVoice, voiceClass, voiceFalloff, voiceLineBlocked,
  type VoiceClass, type VoiceMixMode,
} from '../shared/voiceProtocol';

type Row = [VoiceClass, VoiceClass, number, boolean, VoiceMixMode];
describe('proximity audibility matrix (listener × speaker × distance × LOS)', () => {
  const rows: Row[] = [
    // listener, speaker, distance, LOS blocked, expected mode
    ['human', 'human', 5, false, 'spatial'],
    ['human', 'human', 24, false, 'spatial'],
    ['human', 'human', VOICE_HUMAN_RANGE, false, 'silent'],
    ['human', 'human', 5, true, 'spatial'],
    ['echo', 'human', 20, false, 'spatial'],
    ['entity', 'human', 10, false, 'spatial'],
    ['entity', 'human', 14, true, 'spatial'],
    ['entity', 'human', VOICE_ENTITY_RANGE + 0.1, false, 'silent'],
    ['human', 'entity', 1, false, 'silent'],
    ['echo', 'entity', 1, false, 'silent'],
    ['entity', 'entity', 1, false, 'silent'],
    ['echo', 'echo', 500, true, 'flat'],
    ['human', 'echo', 6, false, 'whisper'],
    ['human', 'echo', VOICE_ECHO_WHISPER_RANGE + 0.1, false, 'silent'],
    ['entity', 'echo', 2, false, 'silent'],
  ];
  it.each(rows)('%s hears %s at %s m (blocked=%s) as %s', (listener, speaker, d, blocked, mode) => {
    expect(proximityVoiceMix(listener, speaker, d, blocked).mode).toBe(mode);
  });

  it('muffles blocked line of sight with a gain drop and lowpass', () => {
    const clear = proximityVoiceMix('human', 'human', 8, false);
    const blocked = proximityVoiceMix('human', 'human', 8, true);
    expect(blocked.gain).toBeCloseTo(clear.gain * LOS_GAIN);
    expect(blocked.lowpass).toBeLessThan(1000);
    expect(blocked.muffled).toBe(true);
    expect(clear.lowpass).toBeGreaterThan(3000);
  });

  it('falls off monotonically to exact silence at range', () => {
    let prev = 1;
    for (let d = 0; d <= 26; d += 0.5) { const g = voiceFalloff(d, 25); expect(g).toBeLessThanOrEqual(prev); prev = g; }
    expect(voiceFalloff(1, 25)).toBe(1);
    expect(voiceFalloff(25, 25)).toBe(0);
  });

  it('keeps Echo whispers faint', () => {
    expect(proximityVoiceMix('human', 'echo', 2, false).gain).toBeLessThanOrEqual(0.25);
  });

  it('lobby: living humans are flat for everyone, so is whoever plays the Unseen next', () => {
    expect(proximityVoiceMix('human', 'human', 200, true, 'lobby').mode).toBe('flat');
    expect(proximityVoiceMix('entity', 'human', 200, true, 'lobby').mode).toBe('flat');
    expect(proximityVoiceMix('human', 'entity', 1, false, 'lobby').mode).toBe('flat');
    expect(proximityVoiceMix('human', 'entity', 1, false, 'playing').mode).toBe('silent');
  });

  it('mimic plays as a human voice at the mimic origin, never to the Unseen itself', () => {
    expect(mimicVoiceMix('human', 10, false).mode).toBe('spatial');
    expect(mimicVoiceMix('echo', 10, false).mode).toBe('spatial');
    expect(mimicVoiceMix('human', 30, false).mode).toBe('silent');
    expect(mimicVoiceMix('entity', 1, false).mode).toBe('silent');
  });

  it('classifies players', () => {
    expect(voiceClass({ role: 'entity', echo: true })).toBe('entity');
    expect(voiceClass({ role: 'human', echo: true })).toBe('echo');
    expect(voiceClass({ role: 'human' })).toBe('human');
  });
});

describe('line of sight against map collision footprints', () => {
  it('segment-vs-AABB', () => {
    const box = { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
    expect(segmentHitsBox({ x: -5, z: 0 }, { x: 5, z: 0 }, box)).toBe(true);
    expect(segmentHitsBox({ x: -5, z: 2 }, { x: 5, z: 2 }, box)).toBe(false);
    expect(segmentHitsBox({ x: -5, z: -5 }, { x: -2, z: -2 }, box)).toBe(false);
    expect(segmentHitsBox({ x: 0, z: -5 }, { x: 0, z: 5 }, box)).toBe(true);
  });

  it('uses the real map registry footprints', () => {
    const map = getMap('research-facility');
    const wall = map.collisions[0];
    const cz = (wall.minZ + wall.maxZ) / 2, cx = (wall.minX + wall.maxX) / 2;
    const wide = wall.maxX - wall.minX > wall.maxZ - wall.minZ;
    const a = wide ? { x: cx, z: wall.minZ - 3 } : { x: wall.minX - 3, z: cz };
    const b = wide ? { x: cx, z: wall.maxZ + 3 } : { x: wall.maxX + 3, z: cz };
    expect(voiceLineBlocked(map.collisions, a, b)).toBe(true);
    expect(voiceLineBlocked([], a, b)).toBe(false);
  });
});

describe('radio reception', () => {
  const now = 10_000;
  const blackout = [{ id: 'b', position: { x: 0, y: 0, z: 0 }, radius: 5, until: now + 1000 }];
  const tx = { id: 't', position: { x: 50, y: 0, z: 0 }, jammed: false };
  const at = (x: number) => ({ x, y: 0, z: 0 });

  it('humans receive map-wide; Echoes and the transmitter do not', () => {
    expect(radioReception({ id: 'h', role: 'human', position: at(-200) }, tx, [], now).mode).toBe('radio');
    expect(radioReception({ id: 'g', role: 'human', echo: true, position: at(49) }, tx, [], now).mode).toBe('none');
    expect(radioReception({ id: 't', role: 'human', position: at(50) }, tx, [], now).mode).toBe('none');
  });

  it('jams (static only) when either end is inside an active blackout', () => {
    expect(radioReception({ id: 'h', role: 'human', position: at(1) }, tx, blackout, now).mode).toBe('static');
    expect(radioReception({ id: 'h', role: 'human', position: at(-30) }, { ...tx, jammed: true }, [], now).mode).toBe('static');
    expect(radioReception({ id: 'h', role: 'human', position: at(-30) }, { ...tx, position: at(2) }, blackout, now).mode).toBe('static');
    expect(radioReception({ id: 'h', role: 'human', position: at(1) }, tx, blackout, now + 2000).mode).toBe('radio');
  });

  it('the Unseen overhears squelch + muffled copy only within 20 m', () => {
    expect(radioReception({ id: 'e', role: 'entity', position: at(50 - 15) }, tx, [], now).mode).toBe('overheard');
    expect(radioReception({ id: 'e', role: 'entity', position: at(50 - RADIO_ENTITY_OVERHEAR_RANGE - 0.1) }, tx, [], now).mode).toBe('none');
    expect(radioReception({ id: 'e', role: 'entity', position: at(45) }, { ...tx, jammed: true }, [], now).mode).toBe('static');
  });
});

describe('sender-side gating', () => {
  const base = { phase: 'playing' as const, radioTransmitting: false, mimicActive: false, currentlySending: false };
  it('the Unseen only sends during a granted mimic, and never to itself', () => {
    expect(shouldSendVoice({ ...base, speaker: 'entity', receiver: 'human', distance: 1 })).toBe(false);
    expect(shouldSendVoice({ ...base, speaker: 'entity', receiver: 'human', distance: 100, mimicActive: true })).toBe(true);
    expect(shouldSendVoice({ ...base, speaker: 'entity', receiver: 'entity', distance: 1, mimicActive: true })).toBe(false);
  });
  it('humans send to the Unseen only near enough for it to hear (with hysteresis)', () => {
    expect(shouldSendVoice({ ...base, speaker: 'human', receiver: 'entity', distance: 17 })).toBe(true);
    expect(shouldSendVoice({ ...base, speaker: 'human', receiver: 'entity', distance: 19 })).toBe(false);
    expect(shouldSendVoice({ ...base, speaker: 'human', receiver: 'entity', distance: 20, currentlySending: true })).toBe(true);
    expect(shouldSendVoice({ ...base, speaker: 'human', receiver: 'entity', distance: 22, radioTransmitting: true })).toBe(true);
    expect(shouldSendVoice({ ...base, speaker: 'human', receiver: 'entity', distance: 30, radioTransmitting: true })).toBe(false);
  });
  it('radio opens the gate to every human map-wide', () => {
    expect(shouldSendVoice({ ...base, speaker: 'human', receiver: 'human', distance: 200 })).toBe(false);
    expect(shouldSendVoice({ ...base, speaker: 'human', receiver: 'human', distance: 200, radioTransmitting: true })).toBe(true);
  });
  it('Echoes send freely to Echoes, near humans only, never the Unseen', () => {
    expect(shouldSendVoice({ ...base, speaker: 'echo', receiver: 'echo', distance: 500 })).toBe(true);
    expect(shouldSendVoice({ ...base, speaker: 'echo', receiver: 'human', distance: 12 })).toBe(true);
    expect(shouldSendVoice({ ...base, speaker: 'echo', receiver: 'human', distance: 20 })).toBe(false);
    expect(shouldSendVoice({ ...base, speaker: 'echo', receiver: 'entity', distance: 1 })).toBe(false);
  });
});

describe('capture eligibility and helpers', () => {
  const ok = { localClass: 'entity' as const, phase: 'playing' as const, mimicEnabled: true, sourceClass: 'human' as const, consent: true, distance: 10 };
  it('captures only consenting humans within 15 m, in a round, with Mimic enabled, on the Unseen', () => {
    expect(mayCaptureVoice(ok)).toBe(true);
    expect(mayCaptureVoice({ ...ok, consent: false })).toBe(false);
    expect(mayCaptureVoice({ ...ok, mimicEnabled: false })).toBe(false);
    expect(mayCaptureVoice({ ...ok, phase: 'lobby' })).toBe(false);
    expect(mayCaptureVoice({ ...ok, localClass: 'human' })).toBe(false);
    expect(mayCaptureVoice({ ...ok, sourceClass: 'echo' })).toBe(false);
    expect(mayCaptureVoice({ ...ok, distance: 15.5 })).toBe(false);
  });
  it('polite peer is decided by id order, exactly one side per pair', () => {
    expect(isPolitePeer('p-a', 'p-b')).toBe(true);
    expect(isPolitePeer('p-b', 'p-a')).toBe(false);
  });
  it('mimic aim target stays inside the 14 m range along the yaw convention', () => {
    const t = mimicTargetFromAim({ x: 0, y: 0, z: 0 }, 0, 50);
    expect(t.x).toBeCloseTo(0);
    expect(t.z).toBeCloseTo(-13.5);
  });
});
