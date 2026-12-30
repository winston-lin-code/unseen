import { describe, expect, it } from 'vitest';
import type { VoiceUiState } from '../src/voice/VoiceClient';
import { radioView } from '../src/voice/ui';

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
