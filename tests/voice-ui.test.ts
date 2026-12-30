import { describe, expect, it } from 'vitest';
import type { VoiceUiState } from '../src/voice/VoiceClient';
import { micView, radioView } from '../src/voice/ui';

const state = (extra: Partial<VoiceUiState>) => ({ micState: 'on', radioHeld: true, radioFlat: false, radioTransmitting: false, radioJammed: false, radioBattery: 1, ...extra }) as VoiceUiState;

describe('walkie-talkie readout', () => {
  it('is only there while the key is held', () => {
    expect(radioView(state({ radioHeld: false, radioTransmitting: true }))).toBeUndefined();
  });

  it('says on air only when the server is really passing it on', () => {
    expect(radioView(state({}))).toMatchObject({ tone: 'wait' });
    expect(radioView(state({ radioTransmitting: true, radioBattery: 0.5 }))).toMatchObject({ tone: 'live', title: 'On air', detail: expect.stringContaining('15 s left') });
  });

  it('says why nobody hears you', () => {
    expect(radioView(state({ radioTransmitting: true, radioJammed: true }))).toMatchObject({ tone: 'off', title: 'Radio jammed' });
    expect(radioView(state({ radioFlat: true, radioBattery: 0 }))).toMatchObject({ tone: 'off', title: 'Radio flat' });
    expect(radioView(state({ micState: 'off' }))).toMatchObject({ tone: 'off', title: 'Radio is dead' });
  });
});

describe('own microphone readout', () => {
  const human = { role: 'human' as const }, echo = { role: 'human' as const, echo: true }, unseen = { role: 'entity' as const };
  const mic = (extra: Partial<VoiceUiState> = {}) => state({ radioHeld: false, ...extra });

  it('says open, then who hears you once you speak', () => {
    expect(micView(mic(), human, 'playing')).toEqual({ tone: 'open', text: 'Mic open' });
    expect(micView(mic({ micSpeaking: true }), human, 'playing')).toEqual({ tone: 'speaking', text: 'Anyone near hears you' });
    expect(micView(mic({ micSpeaking: true }), echo, 'playing').text).toBe('The living hear a whisper');
    expect(micView(mic({ micSpeaking: true }), unseen, 'lobby').text).toBe('Everyone hears you');
  });

  it('tells the Unseen its own voice goes nowhere in a round', () => {
    for (const micSpeaking of [true, false]) expect(micView(mic({ micSpeaking }), unseen, 'playing')).toEqual({ tone: 'deaf', text: 'Nobody hears you' });
  });

  it('leaves the words to the radio card only while that is really sending', () => {
    expect(micView(mic({ radioHeld: true, radioTransmitting: true, micSpeaking: true }), human, 'playing')).toEqual({ tone: 'radio', text: '' });
    expect(micView(mic({ radioHeld: true, radioFlat: true, micSpeaking: true }), human, 'playing').text).toBe('Anyone near hears you');
  });

  it('puts a dead microphone before everything else', () => {
    expect(micView(mic({ micSilent: true }), unseen, 'playing')).toMatchObject({ tone: 'lost', text: expect.stringContaining('muted') });
    expect(micView(mic({ micAsleep: true, micSilent: true }), human, 'playing')).toMatchObject({ tone: 'lost', text: expect.stringContaining('Click') });
    expect(micView(mic({ micState: 'error' }), human, 'playing')).toEqual({ tone: 'lost', text: 'Mic lost' });
  });
});
