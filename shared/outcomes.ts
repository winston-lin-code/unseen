// Who wins a round, and why. The server ends every won round through `roundEnding`, and the lobby,
// HUD and how-to copy is written from the same function, so no text can promise another winner.
import type { Mode, RoundWinner } from './protocol.js';
import { LONG_DARK_MS, TIMER_WIN_LIT_WARDS, timerWinner } from './features.js';

/** clock: time ran out. allDown: nobody is left standing. killed / bound: the Unseen lost. longDark: Hunt's countdown ran out. */
export type EndCause = 'clock' | 'allDown' | 'killed' | 'bound' | 'longDark';
export interface RoundEnding { winner: RoundWinner; text: string }

/** `litWards` only matters when the clock runs out in Hunt. In Purge the clock always belongs to the Unseen. */
export function roundEnding(mode: Mode, cause: EndCause, litWards = 0): RoundEnding {
  const purge = mode === 'purge';
  switch (cause) {
    case 'killed': return { winner: 'humans', text: 'The soldiers killed the Unseen' };
    case 'bound': return { winner: 'humans', text: 'The humans bound the Unseen in the Binding Hour' };
    case 'longDark': return { winner: 'entity', text: 'The Long Dark swallowed the humans' };
    case 'allDown': return { winner: 'entity', text: purge ? 'The Unseen took every soldier' : 'The Unseen caught every human' };
    case 'clock': {
      if (purge) return { winner: 'entity', text: 'Time is up. The Unseen survived the Purge' };
      const winner = timerWinner(litWards);
      return { winner, text: winner === 'humans' ? `Dawn: the humans held ${litWards} wards` : `Dawn: only ${litWards} ward${litWards === 1 ? '' : 's'} still burn. The Unseen wins` };
    }
  }
}

/** Every way a round of this mode can be won. Hunt's clock is listed once per side that can win on it. */
function waysToWin(mode: Mode, respawn: boolean): Array<{ winner: RoundWinner; by: string }> {
  const way = (cause: EndCause, by: string, litWards = 0) => ({ winner: roundEnding(mode, cause, litWards).winner, by });
  if (mode === 'purge') return [way('killed', 'killing the Unseen'), way('allDown', 'taking every soldier'), way('clock', 'outlasting the clock')];
  if (mode === 'hunt') return [
    way('bound', 'binding the Unseen while every ward is lit'),
    way('clock', `holding ${TIMER_WIN_LIT_WARDS}+ lit wards when time runs out`, TIMER_WIN_LIT_WARDS),
    way('longDark', `keeping every ward dark for ${LONG_DARK_MS / 1000} s`),
    ...(respawn ? [] : [way('allDown', 'taking every human')]),
    way('clock', `leaving fewer than ${TIMER_WIN_LIT_WARDS} lit when time runs out`, TIMER_WIN_LIT_WARDS - 1),
  ];
  return [];
}

/** "The Unseen wins by taking every soldier or outlasting the clock." One sentence per side, '' in Sandbox. */
export function winSentence(mode: Mode, side: 'humans' | 'entity', respawn = false): string {
  const ways = waysToWin(mode, respawn).filter((w) => w.winner === side).map((w) => w.by);
  if (!ways.length) return '';
  const list = ways.length > 2 ? `${ways.slice(0, -1).join(', ')}, or ${ways.at(-1)}` : ways.join(' or ');
  return `${side === 'entity' ? 'The Unseen wins' : mode === 'purge' ? 'The soldiers win' : 'The humans win'} by ${list}.`;
}

/** What the clock means, for the timer's label. */
export function clockRule(mode: Mode): string {
  if (mode === 'sandbox') return '';
  if (mode === 'hunt') return `When time runs out, ${TIMER_WIN_LIT_WARDS} or more lit wards win it for the humans. Fewer, and the Unseen wins.`;
  return roundEnding(mode, 'clock').winner === 'entity' ? 'When time runs out, the Unseen wins.' : 'When time runs out, the soldiers win.';
}
