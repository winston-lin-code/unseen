import { describe, expect, it } from 'vitest';
import { StolenVoiceStore, type ReconcileInput } from '../src/voice/clipStore';
import { VoiceRingCapture, captureWorkletSource } from '../src/voice/ringCapture';
import { MIMIC_SLOTS } from '../shared/voiceProtocol';

const SR = 1000; // tiny sample rate keeps the tests fast
const clip = (v = 0.5, n = 3500) => new Float32Array(n).fill(v);
const base = (over: Partial<ReconcileInput> = {}): ReconcileInput => ({
  localRole: 'entity', phase: 'playing', roundKey: 'playing:1', mimicEnabled: true,
  presentIds: new Set(['a', 'b', 'c', 'd']), consentingIds: new Set(['a', 'b', 'c', 'd']), ...over,
});
const filled = () => {
  const s = new StolenVoiceStore();
  s.reconcile(base());
  s.put('a', 'Ann', clip(), SR, 1);
  s.put('b', 'Bo', clip(), SR, 2);
  return s;
};

describe('stolen voice store', () => {
  it('holds at most 3 clips, one per human; newest replaces oldest', () => {
    const s = new StolenVoiceStore();
    s.put('a', 'Ann', clip(), SR, 1);
    s.put('b', 'Bo', clip(), SR, 2);
    s.put('c', 'Cy', clip(), SR, 3);
    expect(s.size).toBe(MIMIC_SLOTS);
    s.put('b', 'Bo', clip(0.2), SR, 4); // same human: replaced in place
    expect(s.list().map(c => c.sourceId)).toEqual(['a', 'b', 'c']);
    s.put('d', 'Di', clip(), SR, 5); // new human: evicts the oldest (a)
    expect(s.list().map(c => c.sourceId).sort()).toEqual(['b', 'c', 'd']);
    expect(s.list().find(c => c.sourceId === 'd')).toMatchObject({ name: 'Di', durationMs: 3500, slot: 0 });
  });

  it('purges everything at round end (phase leaves playing or a new round starts)', () => {
    let s = filled();
    s.reconcile(base({ phase: 'lobby', roundKey: 'lobby:0' }));
    expect(s.size).toBe(0);
    expect(s.purges).toContain('round-end');
    s = filled();
    s.reconcile(base({ roundKey: 'playing:2' }));
    expect(s.size).toBe(0);
  });

  it('purges on role change', () => {
    const s = filled();
    s.reconcile(base({ localRole: 'human' }));
    expect(s.size).toBe(0);
    expect(s.purges).toEqual(['role-change']);
  });

  it('purges a single source when they leave or revoke consent', () => {
    let s = filled();
    s.reconcile(base({ presentIds: new Set(['b']) }));
    expect(s.list().map(c => c.sourceId)).toEqual(['b']);
    expect(s.purges).toEqual(['source-left']);
    s = filled();
    s.reconcile(base({ consentingIds: new Set(['a']) }));
    expect(s.list().map(c => c.sourceId)).toEqual(['a']);
    expect(s.purges).toEqual(['consent-revoked']);
  });

  it('purges when the host disables Mimic, on room leave, and zeroes the audio', () => {
    let s = filled();
    const held = s.get(0)!.samples;
    s.reconcile(base({ mimicEnabled: false }));
    expect(s.size).toBe(0);
    expect(held.every(v => v === 0)).toBe(true);
    s = filled();
    s.purgeAll('room-leave');
    expect(s.size).toBe(0);
    expect(s.purges).toEqual(['room-leave']);
  });

  it('keeps per-clip cooldowns across a re-capture of the same human', () => {
    const s = filled();
    s.setReadyAt('a', 9000);
    s.put('a', 'Ann', clip(), SR, 10);
    expect(s.list().find(c => c.sourceId === 'a')!.readyAt).toBe(9000);
  });
});

describe('ring capture with voice activity detection', () => {
  const opts = { threshold: 0.02, minSpeechMs: 700, hangoverMs: 400 };
  const block = (v: number, n = 100) => new Float32Array(n).fill(v);

  it('emits the most recent 3.5 s when a long-enough utterance ends', () => {
    const cap = new VoiceRingCapture(3500, SR, opts);
    for (let i = 0; i < 20; i++) expect(cap.push(block(0.001))).toBeNull(); // 2 s of room tone
    for (let i = 0; i < 15; i++) expect(cap.push(block(0.3))).toBeNull();   // 1.5 s speech
    let out: Float32Array | null = null;
    for (let i = 0; i < 4 && !out; i++) out = cap.push(block(0.001));
    expect(out).not.toBeNull();
    expect(out!.length).toBe(3500); // 3.9 s pushed; only the newest 3.5 s are kept
    expect(out![out!.length - 1]).toBeCloseTo(0.001); // ends with the hangover silence
    expect(out!.some(v => v === Math.fround(0.3))).toBe(true);
  });

  it('ignores short blips and keeps memory bounded', () => {
    const cap = new VoiceRingCapture(3500, SR, opts);
    cap.push(block(0.3, 200)); // 0.2 s blip
    for (let i = 0; i < 10; i++) expect(cap.push(block(0))).toBeNull();
    for (let i = 0; i < 1000; i++) cap.push(block(0));
    expect(cap.ring.length).toBe(3500);
    expect(cap.filled).toBe(3500);
  });

  it('emits periodically during continuous speech and orders samples oldest→newest', () => {
    const cap = new VoiceRingCapture(1000, SR, opts);
    let out: Float32Array | null = null;
    for (let i = 0; i < 10 && !out; i++) out = cap.push(Float32Array.from({ length: 100 }, (_, k) => 0.1 + (i * 100 + k) / 10000));
    expect(out).not.toBeNull();
    expect(out!.length).toBe(1000);
    for (let i = 1; i < out!.length; i++) expect(out![i]).toBeGreaterThan(out![i - 1]);
  });

  it('builds a self-contained AudioWorklet module', () => {
    const src = captureWorkletSource();
    expect(src).toContain("registerProcessor('unseen-voice-capture'");
    // The stringified class must evaluate standalone (no outer references).
    const Ctor = new Function(`return (${VoiceRingCapture.toString()});`)() as typeof VoiceRingCapture;
    const cap = new Ctor(10, SR, opts);
    expect(cap.push(block(0.5, 5))).toBeNull();
    expect(cap.snapshot().length).toBe(5);
  });
});
