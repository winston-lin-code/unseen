/** Full screen: every `[data-fullscreen]` button and the P key. Hidden where the browser has none (iPhone). */
import { isTypingTarget } from './dom';

type KeyboardLock = { lock?(codes: string[]): Promise<void>; unlock?(): void };
const keyboard = () => (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard;

export async function toggleFullscreen(): Promise<void> {
  try {
    if (document.fullscreenElement) { await document.exitFullscreen(); return; }
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    // Where allowed, a tap of Esc then only frees the mouse; holding it (or P) leaves full screen.
    await keyboard()?.lock?.(['Escape']).catch(() => undefined);
  } catch { /* refused: stay as we are */ }
}

/** `releaseMouse`: with Esc held back from the browser, the game has to free the pointer itself. */
export function installFullscreen(releaseMouse: () => void): void {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-fullscreen]')];
  if (!document.fullscreenEnabled) { for (const b of buttons) b.remove(); return; }
  const sync = () => {
    const on = !!document.fullscreenElement;
    if (!on) keyboard()?.unlock?.();
    for (const b of buttons) b.innerHTML = `${on ? 'Exit full screen' : 'Full screen'} <kbd>P</kbd>`;
  };
  for (const b of buttons) b.addEventListener('click', () => { b.blur(); void toggleFullscreen(); });
  document.addEventListener('fullscreenchange', sync);
  addEventListener('keydown', (e) => {
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || isTypingTarget(e.target)) return;
    if (e.code === 'KeyP') void toggleFullscreen();
    if (e.code === 'Escape' && document.fullscreenElement) releaseMouse();
  });
  sync();
}
