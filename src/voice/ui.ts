/**
 * Minimal voice controls: mic opt-in, mimic consent, host "Mimic enabled", the disclosure text
 * and the push-to-talk hint. Deliberately shows no "who is speaking" information.
 */
import { VOICE_DISCLOSURE_TEXT, VOICE_HUD_HINTS } from '../../shared/voiceProtocol';
import type { MicState, VoiceClient, VoiceUiState } from './VoiceClient';

const MIC_STATUS: Record<MicState, string> = {
  off: 'Mic off — you can still hear others. Text chat always works.',
  requesting: 'Waiting for microphone permission…',
  on: 'Mic on. Hold V for radio.',
  denied: 'Microphone blocked by the browser. Use text chat, or allow the mic in site settings.',
  unsupported: 'Voice is not supported in this browser. Use text chat.',
  error: 'Could not open a microphone. Use text chat.',
};

export interface VoiceControlsHandle { destroy(): void }

/** Render the voice controls into `container` (e.g. the lobby panel). Safe to call repeatedly with a fresh container. */
export function renderVoiceControls(container: HTMLElement, client: VoiceClient): VoiceControlsHandle {
  const root = document.createElement('div');
  root.className = 'voice-controls';
  root.style.cssText = 'display:grid;gap:6px;margin:10px 0;padding:10px;border:1px solid rgba(255,255,255,.15);border-radius:6px;font-size:13px;line-height:1.35';
  root.innerHTML = `
    <strong>Voice</strong>
    <p class="voice-disclosure" style="margin:0;opacity:.85"></p>
    <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-voice="mic"> Use my microphone (proximity voice)</label>
    <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-voice="consent"> Allow my voice to be mimicked</label>
    <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-voice="fear"> Let the game sense when I sound scared</label>
    <label data-voice="host-row" style="display:none;gap:8px;align-items:center"><input type="checkbox" data-voice="host"> Mimic enabled for this room (host)</label>
    <span class="voice-status" data-voice="status" aria-live="polite" style="opacity:.8"></span>
    <span class="voice-hint" style="opacity:.7"></span>`;
  root.querySelector('.voice-disclosure')!.textContent = VOICE_DISCLOSURE_TEXT;
  root.querySelector('.voice-hint')!.textContent = `${VOICE_HUD_HINTS.human} · Unseen: ${VOICE_HUD_HINTS.entity}`;
  const mic = root.querySelector<HTMLInputElement>('[data-voice="mic"]')!;
  const consent = root.querySelector<HTMLInputElement>('[data-voice="consent"]')!;
  const fear = root.querySelector<HTMLInputElement>('[data-voice="fear"]')!;
  const host = root.querySelector<HTMLInputElement>('[data-voice="host"]')!;
  const hostRow = root.querySelector<HTMLElement>('[data-voice="host-row"]')!;
  const status = root.querySelector<HTMLElement>('[data-voice="status"]')!;

  mic.addEventListener('change', () => { void client.setMicEnabled(mic.checked); });
  consent.addEventListener('change', () => client.setAllowMimic(consent.checked));
  fear.addEventListener('change', () => client.setReadFear(fear.checked));
  host.addEventListener('change', () => client.setHostMimicEnabled(host.checked));

  const render = (s: VoiceUiState) => {
    mic.checked = s.micState === 'on' || s.micState === 'requesting';
    mic.disabled = s.micState === 'unsupported';
    consent.checked = s.allowMimic;
    fear.checked = s.readFear;
    hostRow.style.display = s.isHost ? 'flex' : 'none';
    host.checked = s.mimicEnabled;
    status.textContent = MIC_STATUS[s.micState] + (s.lastError && s.micState === 'on' ? ` (${s.lastError})` : '');
  };
  const unsubscribe = client.onChange(render);
  container.appendChild(root);
  return { destroy() { unsubscribe(); root.remove(); } };
}

/** One-line HUD radio readout for humans (battery only, never who is talking). */
export function radioHudText(state: VoiceUiState): string {
  if (state.micState !== 'on') return '';
  const pct = Math.round(state.radioBattery * 100);
  if (state.radioJammed) return `Radio: jammed by blackout · ${pct}%`;
  return state.radioTransmitting ? `Radio: transmitting · ${pct}%` : `Radio (hold V) · ${pct}%`;
}
