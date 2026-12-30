import { pointInBounds } from '../shared/maps/mapRules';
import { getMap } from '../shared/maps/registry';
import { mimicSpot } from '../src/voice/voiceHud';
import { describe, expect, it } from 'vitest';
import { inEarshot, mimicCard, mimicKeyLabel, nextVoice } from '../src/voice/mimicView';
import type { VoicePlayerLike } from '../shared/voiceProtocol';

const maya = { slot: 0, sourceId: 'm', name: 'Maya', capturedAt: 100, readyAt: 0 };
const tobias = { slot: 1, sourceId: 't', name: 'Tobias', capturedAt: 200, readyAt: 0 };

describe('which stolen voice key 2 uses', () => {
  it('whispers with none', () => {
    expect(nextVoice([], undefined, 1000)).toBeUndefined();
    expect(mimicKeyLabel(undefined)).toBe('Whisper');
  });

  it('takes the newest that is ready, else the first to recover', () => {
    expect(mimicKeyLabel(nextVoice([maya, tobias], undefined, 1000))).toBe('As Tobias');
    expect(nextVoice([maya, { ...tobias, readyAt: 5000 }], undefined, 1000)).toMatchObject({ voice: maya });
    expect(nextVoice([{ ...maya, readyAt: 9000 }, { ...tobias, readyAt: 5000 }], undefined, 1000)).toMatchObject({ voice: { name: 'Tobias' }, readyAt: 5000 });
  });

  it('prefers a friend over their own voice for a lone listener', () => {
    expect(nextVoice([maya, tobias], 't', 1000)?.voice).toBe(maya);
    expect(nextVoice([tobias], 't', 1000)?.voice).toBe(tobias);
  });

  it('waits for the voice that is playing', () => {
    expect(nextVoice([maya], undefined, 1000, 3000)?.readyAt).toBe(3000);
  });
});

describe('stolen voice card', () => {
  const player = (id: string, x: number, extra: Partial<VoicePlayerLike> = {}): VoicePlayerLike => ({ id, role: 'human', alive: true, position: { x, y: 0, z: 0 }, ...extra });

  it('counts the living humans in earshot of the voice', () => {
    expect(inEarshot([player('a', 5), player('b', 24.9), player('far', 25), player('down', 1, { alive: false }), player('ghost', 1, { alive: false, echo: true }), player('u', 0, { role: 'entity' })], { x: 0, z: 0 })).toEqual(['a', 'b']);
  });

  it('says whose voice, and who it is for', () => {
    expect(mimicCard({ kind: 'stolen', name: 'Maya' }).title).toBe('You have Maya\'s voice');
    expect(mimicCard({ kind: 'live', name: 'Maya', heard: 2 })).toMatchObject({ tone: 'live', title: 'Speaking as Maya', detail: 'Heard where you aimed \u00b7 2 humans in earshot' });
    expect(mimicCard({ kind: 'live', name: 'Maya', onlyFor: 'Tobias', heard: 0 }).detail).toBe('Only Tobias hears it');
    expect(mimicCard({ kind: 'done', name: 'Maya', heard: 0, cut: false }).detail).toBe('Nobody in earshot');
  });

  it('gives a plain reason when it cannot', () => {
    expect(mimicCard({ kind: 'refused', reason: 'recovering', name: 'Maya', seconds: 4 })).toMatchObject({ title: 'Maya\'s voice is recovering', detail: 'Ready in 4 s' });
    expect(mimicCard({ kind: 'refused', reason: 'none' }).title).toBe('No voice yet: you whisper');
    expect(mimicCard({ kind: 'refused', reason: 'none', seconds: 3 })).toMatchObject({ title: 'No voice yet', detail: 'Whisper ready in 3 s' });
  });
});

describe('where a stolen voice lands', () => {
  it('falls short of the edge of the map instead of being refused', () => {
    const map = getMap('starfall-galleria'), at = { x: 0, y: 0, z: map.bounds.minZ + 3 };
    const spot = mimicSpot('starfall-galleria', at, 0);
    expect(pointInBounds(map, spot.x, spot.z)).toBe(true);
    expect(at.z - spot.z).toBeCloseTo(2);
    expect(mimicSpot('starfall-galleria', { x: 0, y: 0, z: 0 }, 0).z).toBeCloseTo(-8);
  });
});
