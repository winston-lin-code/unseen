/**
 * Voice is part of the game: the microphone opens on the way into a room and stays open. These are
 * the few words about it. Deliberately shows no "who is speaking" information.
 */
import { VOICE_DISCLOSURE_TEXT, VOICE_HUD_HINTS } from '../../shared/voiceProtocol';
import type { MicState, VoiceClient, VoiceUiState } from './VoiceClient';

/** Why there is no microphone and what to do about it. */
export const MIC_HELP: Record<Exclude<MicState, 'on'>, string> = {
  off: 'The Unseen is played with an open microphone.',
  requesting: 'Choose "Allow" when your browser asks to use the microphone.',
  denied: 'The microphone is blocked for this site. Click the icon beside the web address, allow the microphone, then try again.',
  unsupported: 'This browser cannot open a microphone here. Use an up-to-date Chrome, Edge, Firefox or Safari, and an https:// address.',
  error: 'No working microphone was found. Plug one in, close other apps that use it, then try again.',
};

export interface VoiceControlsHandle { destroy(): void }

/** Render the voice note into `container` (the lobby panel). Safe to call repeatedly with a fresh container. */
export function renderVoiceNote(container: HTMLElement, client: VoiceClient): VoiceControlsHandle {
  const root = document.createElement('div');
  root.className = 'voice-note';
  const status = document.createElement('strong'), hint = document.createElement('span'), more = document.createElement('details');
  status.setAttribute('role', 'status');
  hint.textContent = `${VOICE_HUD_HINTS.human} \u00b7 Unseen: ${VOICE_HUD_HINTS.entity}`;
  more.innerHTML = '<summary>What happens to my voice?</summary><p></p>';
  more.querySelector('p')!.textContent = VOICE_DISCLOSURE_TEXT;
  root.append(status, hint, more);
  const unsubscribe = client.onChange((s: VoiceUiState) => { status.textContent = s.micState === 'on' ? 'Your microphone is open' : MIC_HELP[s.micState]; });
  container.appendChild(root);
  return { destroy() { unsubscribe(); root.remove(); } };
}

/** One-line HUD radio readout for humans (battery only, never who is talking). */
export function radioHudText(state: VoiceUiState): string {
  if (state.micState !== 'on') return '';
  const pct = Math.round(state.radioBattery * 100);
  if (state.radioJammed) return `Radio: jammed by blackout \u00b7 ${pct}%`;
  return state.radioTransmitting ? `Radio: transmitting \u00b7 ${pct}%` : `Radio (hold V) \u00b7 ${pct}%`;
}
