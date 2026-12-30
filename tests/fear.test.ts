import { describe, expect, it } from 'vitest';
import { FEAR_SHAKEN, FEAR_TERRIFIED, createFear, noteInput, noteShock, noteVoice, phantomDue, stepFear } from '../shared/fear';
import { NerveMeter, voicePitch } from '../src/voice/nerves';

const DT = 0.05;
/** Drives `seconds` of 20 Hz input; `yawAt` is the look direction over time. */
function play(state: ReturnType<typeof createFear>, seconds: number, yawAt: (t: number) => number, ctx = { alone: false, dark: false }, from = 0, voice?: number) {
  for (let t = from; t < from + seconds; t += DT) {
    noteInput(state, yawAt(t), false, t * 1000);
    if (voice !== undefined) noteVoice(state, voice, t * 1000);
    stepFear(state, DT, t * 1000, ctx);
  }
  return state.level;
}
/** Snaps 120 degrees left and right every 0.6 s. */
const whipping = (t: number) => (Math.floor(t / 0.6) % 2 ? 1 : -1) * Math.min(1, (t % 0.6) / 0.2) * 1.05;

describe('fear', () => {
  it('ignores calm looking, slow full turns and one quick glance', () => {
    expect(play(createFear(), 10, t => Math.sin(t) * 0.8)).toBeLessThan(0.05);
    expect(play(createFear(), 10, t => t * 1.5)).toBeLessThan(0.05);
    expect(play(createFear(), 5, t => (t > 2 ? 2 : 0))).toBeLessThan(0.05);
  });

  it('rises with whip-turns, more when alone in the dark, and stays 0..1', () => {
    const together = play(createFear(), 6, whipping);
    const alone = play(createFear(), 6, whipping, { alone: true, dark: true });
    expect(together).toBeGreaterThan(FEAR_SHAKEN);
    expect(alone).toBeGreaterThan(FEAR_TERRIFIED);
    expect(alone).toBeGreaterThan(together);
    expect(alone).toBeLessThanOrEqual(1);
  });

  it('is not enough to be alone in the dark, and calms with friends and light', () => {
    expect(play(createFear(), 30, () => 0, { alone: true, dark: true })).toBeLessThan(FEAR_SHAKEN);
    const a = createFear(), b = createFear();
    for (const s of [a, b]) { noteShock(s, 1); play(s, 6, whipping); }
    const start = a.level;
    play(a, 6, () => 0, { alone: false, dark: false }, 6);
    play(b, 6, () => 0, { alone: true, dark: false }, 6);
    expect(a.level).toBeLessThan(b.level);
    expect(a.level).toBeLessThan(start);
    expect(a.peak).toBeGreaterThanOrEqual(start);
  });

  it('survives odd input: the seam at pi, floods and long gaps', () => {
    const seam = createFear();
    play(seam, 5, t => Math.PI - 0.05 + 0.1 * Math.sin(t));
    noteInput(seam, -3, true, 5000); noteInput(seam, 3, true, 5000); noteInput(seam, -3, true, 90000);
    expect(seam.level).toBeLessThan(0.05);
    expect(Number.isFinite(stepFear(seam, DT, 90000, { alone: false, dark: false }))).toBe(true);
  });

  it('a strained voice alone shakes but cannot terrify, and stops counting when it stops', () => {
    const s = createFear();
    play(s, 6, () => 0, undefined, 0, 1);
    expect(s.level).toBeGreaterThan(FEAR_SHAKEN);
    expect(s.level).toBeLessThan(FEAR_TERRIFIED);
    play(s, 12, () => 0, undefined, 6);
    expect(s.level).toBeLessThan(0.05);
  });

  it('sends phantoms only to the frightened, after a pause, at most every 12 s', () => {
    const s = createFear();
    expect(phantomDue(s, 1000, () => 0.5)).toBe(false);
    s.level = 1;
    const times: number[] = [];
    for (let t = 1000; t < 120000; t += 50) if (phantomDue(s, t, () => 0.5)) times.push(t);
    expect(times[0]).toBeGreaterThanOrEqual(5000);
    expect(times.length).toBeGreaterThan(3);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(12000);
  });
});

describe('voice strain', () => {
  const RATE = 48000, N = 2048;
  const voice = (hz: number, amp: number, seed = 0) => Float32Array.from({ length: N }, (_, i) => {
    const t = (i + seed * 977) / RATE; let v = 0;
    for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * hz * h * t) / h;
    return v * amp;
  });
  const quiet = () => new Float32Array(N).fill(0.0005);

  it('finds the pitch of a voice, not its octave, and none in noise', () => {
    for (const hz of [95, 140, 220, 330, 450]) expect(Math.abs(voicePitch(voice(hz, 0.1), RATE) / hz - 1), String(hz)).toBeLessThan(0.06);
    let x = 1; const noise = Float32Array.from({ length: N }, () => { x = (x * 16807) % 2147483647; return x / 1073741824 - 1; });
    expect(voicePitch(noise, RATE)).toBe(0);
  });

  it('stays calm for ordinary talk whatever the voice, rises for a scream, then settles', () => {
    for (const hz of [110, 210]) {
      const m = new NerveMeter();
      let top = 0;
      for (let i = 0; i < 200; i++) top = Math.max(top, m.feed(i % 10 < 7 ? voice(hz * (1 + 0.08 * Math.sin(i)), 0.05 * (1 + 0.3 * Math.sin(i * 1.7)), i) : quiet(), RATE));
      expect(top, `calm ${hz}`).toBeLessThan(0.15);
      for (let i = 0; i < 8; i++) m.feed(voice(hz * 1.9, 0.25, i), RATE);
      expect(m.level, `scream ${hz}`).toBeGreaterThan(0.6);
      for (let i = 0; i < 60; i++) m.feed(quiet(), RATE);
      expect(m.level).toBeLessThan(0.05);
    }
  });
});
