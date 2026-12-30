/**
 * Voice is part of the game: the microphone opens on the way into a room and stays open. These are
 * the few words about it. Deliberately shows no "who is speaking" information.
 */
import { RADIO_BATTERY_MS, VOICE_DISCLOSURE_TEXT, VOICE_HUD_HINTS, voiceClass, type VoicePlayerLike } from '../../shared/voiceProtocol';
import type { MicState, VoiceClient, VoiceUiState } from './VoiceClient';

/** Why there is no microphone and what to do about it. */
export const MIC_HELP: Record<Exclude<MicState, 'on'>, string> = {
  off: 'The Unseen is played with an open microphone.',
  requesting: 'Choose "Allow" when your browser asks to use the microphone.',
  denied: 'The microphone is blocked for this site. Click the icon beside the web address, allow the microphone, then try again.',
  unsupported: 'This browser cannot open a microphone here. Use an up-to-date Chrome, Edge, Firefox or Safari, and an https:// address.',
  error: 'No working microphone was found. Plug one in, close other apps that use it, then try again.',
};

export interface MicView { /** `deaf`: the mic works, but nobody can hear it. */ tone: 'open' | 'speaking' | 'radio' | 'deaf' | 'lost'; text: string }

/** Who can hear your microphone right now. A rule, never a fact about who is near: it says "anyone near", whoever is. */
export function micView(state: VoiceUiState, me: Pick<VoicePlayerLike, 'role' | 'echo'>, phase: 'lobby' | 'playing'): MicView {
  if (state.micState !== 'on') return { tone: 'lost', text: state.micState === 'requesting' ? 'Opening your mic' : 'Mic lost' };
  if (state.micAsleep) return { tone: 'lost', text: 'Click to turn sound on' };
  if (state.micSilent) return { tone: 'lost', text: 'No sound: is your mic muted?' };
  const who = voiceClass(me), tone = state.micSpeaking ? 'speaking' as const : 'open' as const;
  if (phase === 'lobby') return { tone, text: state.micSpeaking ? 'Everyone hears you' : 'Mic open' };
  if (who === 'entity') return { tone: 'deaf', text: 'Nobody hears you' };
  // The radio card is up and says the rest.
  if (state.radioTransmitting) return { tone: 'radio', text: '' };
  if (!state.micSpeaking) return { tone, text: 'Mic open' };
  return { tone, text: who === 'echo' ? 'The living hear a whisper' : 'Anyone near hears you' };
}

export const METER_BARS = '<i></i><i></i><i></i><i></i><i></i>';
export const micMarkup = (text: boolean) => `<span class="mic-icon" aria-hidden="true"></span><span class="radio-bars" aria-hidden="true">${METER_BARS}</span>${text ? '<span class="mic-text"></span>' : ''}`;
/** Five bars, tallest in the middle, for a level of 0..1. */
export function drawMicMeter(root: HTMLElement, level: number) {
  root.querySelectorAll<HTMLElement>('.radio-bars i').forEach((bar, i) => {
    const size = Math.max(0.17, Math.min(1, level * (1.25 - Math.abs(i - 2) * 0.28))).toFixed(2);
    if (bar.dataset.size !== size) { bar.dataset.size = size; bar.style.height = `${Number(size) * 100}%`; }
  });
}

export interface VoiceControlsHandle { destroy(): void }

/** Render the voice note into `container` (the lobby panel). Safe to call repeatedly with a fresh container. */
export function renderVoiceNote(container: HTMLElement, client: VoiceClient): VoiceControlsHandle {
  const root = document.createElement('div');
  root.className = 'voice-note';
  const row = document.createElement('div'), status = document.createElement('strong'), hint = document.createElement('span'), more = document.createElement('details');
  row.className = 'mic';
  row.innerHTML = micMarkup(false);
  row.append(status);
  status.setAttribute('role', 'status');
  hint.textContent = `${VOICE_HUD_HINTS.human} \u00b7 Unseen: ${VOICE_HUD_HINTS.entity}`;
  more.innerHTML = '<summary>What happens to my voice?</summary><p></p>';
  more.querySelector('p')!.textContent = VOICE_DISCLOSURE_TEXT;
  root.append(row, hint, more);
  const unsubscribe = client.onChange((s: VoiceUiState) => { status.textContent = s.micState !== 'on' ? MIC_HELP[s.micState] : s.micSilent ? 'No sound from your microphone: is it muted in your system or on the headset?' : 'Your microphone is open: everyone in this room hears you'; });
  container.appendChild(root);
  return { destroy() { unsubscribe(); root.remove(); } };
}

export interface RadioView { tone: 'live' | 'wait' | 'off'; title: string; detail: string; battery: number }

/** What holding V is doing right now, or undefined when the radio is not in hand. Never says who else is talking. */
export function radioView(state: VoiceUiState): RadioView | undefined {
  if (!state.radioHeld) return undefined;
  const battery = state.radioBattery, left = Math.ceil(battery * RADIO_BATTERY_MS / 1000);
  if (state.micState !== 'on') return { tone: 'off', title: 'Radio is dead', detail: 'Your microphone is off', battery };
  if (state.radioTransmitting && state.radioJammed) return { tone: 'off', title: 'Radio jammed', detail: 'Only static gets out of a blackout', battery };
  if (state.radioTransmitting) return { tone: 'live', title: 'On air', detail: `Everyone hears you \u00b7 ${left} s left`, battery };
  if (state.radioFlat) return { tone: 'off', title: 'Radio flat', detail: 'Let go of V to recharge', battery };
  return { tone: 'wait', title: 'Opening channel', detail: 'Keep holding V', battery };
}
