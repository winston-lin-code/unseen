// The texts that say who wins, checked against the function the server ends rounds with.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { timerWinner, TIMER_WIN_LIT_WARDS } from '../shared/features';
import { clockRule, roundEnding, winSentence } from '../shared/outcomes';
import type { Mode, Role } from '../shared/protocol';
import { NEXT_ROUND_MS, PURGE_ROUND_MS } from '../shared/wave3';
import { getObjectiveShortText, getObjectiveText, getRoleBrief, getRoleCopy, MODE_COPY, renderHudMarkup, renderIntroMarkup, renderResultMarkup } from '../src/ui/markup';

const source = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const hud = (mode: Mode, role: Role) => renderHudMarkup({ roomCode: 'AB12CD', mode, mapName: 'x', role, isHost: false, respawn: false, controlsCollapsed: false, pointerLocked: false });
const everyText = (mode: Mode, role: Role) => [getObjectiveText(mode, role, false), getObjectiveShortText(mode, role), getRoleBrief(mode, role).goal, getRoleCopy(role, mode).line, MODE_COPY[mode].hint, clockRule(mode)];
const CLOCK = /\b(clock|time[- ](is up|runs out|out)|before time|dawn)\b/i;

describe('Who wins, in rule and in words', () => {
  it('gives the clock to the Unseen in Purge and to the wards in Hunt', () => {
    expect(roundEnding('purge', 'clock', 5)).toMatchObject({ winner: 'entity', text: expect.stringMatching(/Unseen survived/) });
    for (let lit = 0; lit <= 6; lit++) {
      const end = roundEnding('hunt', 'clock', lit);
      expect(end.winner).toBe(timerWinner(lit));
      expect(end.winner).toBe(lit >= TIMER_WIN_LIT_WARDS ? 'humans' : 'entity');
      expect(end.text).toMatch(end.winner === 'humans' ? /humans held/ : /The Unseen wins/);
    }
    expect(roundEnding('purge', 'killed').winner).toBe('humans');
    for (const mode of ['hunt', 'purge'] as const) expect(roundEnding(mode, 'allDown').winner).toBe('entity');
  });

  it('never ends a round with a winner the shared rule did not decide', () => {
    const server = source('server/index.ts');
    const calls = [...server.matchAll(/endRound\(room, ?(.*?)\);/g)].map((m) => m[1]).filter((args) => !args.startsWith('text: string'));
    expect(calls.length).toBeGreaterThan(6);
    for (const args of calls) expect(args).not.toMatch(/'(humans|entity)'/);
    expect(server).toContain("room.mode!=='sandbox' && room.roundEndsAt>0 && now>=room.roundEndsAt) { const end=roundEnding(room.mode,'clock'");
  });

  it('credits the clock to the same side in every Purge text', () => {
    expect(winSentence('purge', 'humans')).toBe('The soldiers win by killing the Unseen.');
    expect(winSentence('purge', 'entity')).toBe('The Unseen wins by taking every soldier or outlasting the clock.');
    expect(clockRule('purge')).toBe('When time runs out, the Unseen wins.');
    let mentions = 0;
    for (const role of ['human', 'entity'] as const) for (const text of everyText('purge', role)) for (const sentence of text.split(/(?<=\.)\s/)) {
      if (!CLOCK.test(sentence)) continue;
      mentions++;
      // Soldiers race the clock ("before"); only the Unseen outlasts it.
      expect(sentence).toMatch(/Kill the Unseen before time runs out|^(Take every soldier|The Unseen wins).*(outlast|survive)|^When time runs out, the Unseen wins/);
    }
    expect(mentions).toBeGreaterThan(5);
    expect(MODE_COPY.purge.hint).toContain(winSentence('purge', 'entity'));
  });

  it('states all of Hunt: binding, the wards at time-out, the Long Dark, everyone down', () => {
    const humans = winSentence('hunt', 'humans'), unseen = winSentence('hunt', 'entity');
    expect(humans).toMatch(new RegExp(`binding.*${TIMER_WIN_LIT_WARDS}\\+ lit wards when time runs out`));
    expect(unseen).toMatch(new RegExp(`dark for 45 s, taking every human, or leaving fewer than ${TIMER_WIN_LIT_WARDS} lit when time runs out`));
    expect(winSentence('hunt', 'entity', true)).not.toMatch(/every human/);
    expect(MODE_COPY.hunt.hint).toBe(`${humans} ${unseen}`);
    expect(winSentence('sandbox', 'humans')).toBe('');
  });

  it('repeats the same sentences on the first screen, the clock and in the README', () => {
    const intro = renderIntroMarkup({ name: 'A', code: '', invited: false }), readme = source('README.md');
    for (const mode of ['hunt', 'purge'] as const) for (const side of ['humans', 'entity'] as const) {
      expect(intro).toContain(winSentence(mode, side));
      expect(readme).toContain(winSentence(mode, side));
    }
    for (const mode of ['hunt', 'purge'] as const) for (const role of ['human', 'entity'] as const) expect(hud(mode, role)).toContain(clockRule(mode));
  });

  it('keeps the newer Purge rules in the copy: length, no revives, who is next, the pause between rounds', () => {
    const intro = renderIntroMarkup({ name: 'A', code: '', invited: false }), readme = source('README.md');
    for (const text of [intro, readme]) {
      expect(text).toContain(`${NEXT_ROUND_MS / 1000} s`);
      expect(text).toMatch(/Nobody is revived/);
      expect(text).toMatch(/Whoever kills the Unseen plays it next/);
    }
    expect(readme).toContain(`${PURGE_ROUND_MS / 60_000} minutes`);
    // The host can change the length, so no lobby or HUD text may state one.
    for (const role of ['human', 'entity'] as const) for (const text of everyText('purge', role)) expect(text).not.toMatch(/minute|revive the/i);
  });

  it('names the winning side by what it was called in that mode', () => {
    expect(renderResultMarkup('x', 'humans', 'purge')).toContain('THE SOLDIERS WIN');
    expect(renderResultMarkup('x', 'humans', 'hunt')).toContain('THE HUMANS WIN');
    expect(renderResultMarkup('x', 'entity', 'purge')).toContain('THE UNSEEN WINS');
  });
});
