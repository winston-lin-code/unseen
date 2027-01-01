/** New takes cut from recordings already in the library, so they stay real sounds. Pure math, run once when the recordings load. */
import type { SampleName } from './samples';

/** A struck object's ringing partials: [Hz, decay s, level]. */
type Modes = ReadonlyArray<readonly [number, number, number]>;

const GRATING: Modes = [[287, 0.05, 0.8], [734, 0.055, 1], [1216, 0.04, 0.7], [2130, 0.028, 0.5], [3475, 0.016, 0.3]];

function fit(x: Float32Array, rate: number, head: number, tail: number): Float32Array {
  let top = 0;
  for (const v of x) top = Math.max(top, Math.abs(v));
  const a = Math.max(1, head * rate), b = Math.max(1, tail * rate);
  for (let i = 0; i < x.length; i++) x[i] *= 0.95 / Math.max(1e-6, top) * Math.min(1, i / a, (x.length - 1 - i) / b);
  return x;
}

/** The take heard through something that rings: still one strike, with the metal answering it. */
export function ring(take: Float32Array, rate: number, modes: Modes, wet: number, tail: number, pitch = 1): Float32Array {
  const out = new Float32Array(take.length + Math.ceil(tail * rate));
  const raw = new Float32Array(out.length);
  for (const [hz, tau, level] of modes) {
    const w = 2 * Math.PI * hz * pitch / rate, decay = Math.exp(-1 / (tau * rate)), c = 2 * Math.cos(w) * decay, d = decay * decay, drive = level * Math.sin(w);
    let y1 = 0, y2 = 0;
    for (let i = 0; i < raw.length; i++) { const y = (take[i] ?? 0) * drive + c * y1 - d * y2; raw[i] += y; y2 = y1; y1 = y; }
  }
  let dry = 0, rung = 0;
  for (let i = 0; i < out.length; i++) { dry = Math.max(dry, Math.abs(take[i] ?? 0)); rung = Math.max(rung, Math.abs(raw[i])); }
  for (let i = 0; i < out.length; i++) out[i] = (take[i] ?? 0) * (1 - wet) + raw[i] * wet * dry / Math.max(1e-6, rung);
  return fit(out, rate, 0.0005, 0.03);
}

/** Only the strongest scrape of a take: a short way into it and a quick release, dying away by `tau` so nothing in it strikes twice. */
export function mainHit(take: Float32Array, rate: number, before: number, after: number, tau = Infinity): Float32Array {
  const hop = Math.max(1, Math.round(rate * 0.01));
  let best = 0, at = 0;
  for (let i = 0; i < take.length; i += hop) {
    let e = 0;
    for (let k = i; k < Math.min(take.length, i + hop); k++) e += take[k] * take[k];
    if (e > best) { best = e; at = i; }
  }
  const from = Math.max(0, at - Math.round(before * rate)), out = take.slice(from, at + Math.round(after * rate)), peak = at - from + hop;
  for (let i = peak; i < out.length; i++) out[i] *= Math.exp(-(i - peak) / rate / tau);
  return fit(out, rate, before * 0.7, after * 0.5);
}

export const DERIVED: ReadonlyArray<{ name: SampleName; from: SampleName; make: (take: Float32Array, rate: number, index: number) => Float32Array }> = [
  { name: 'stepMetal', from: 'stepStone', make: (take, rate, i) => ring(take, rate, GRATING, 0.72, 0.16, 1 + 0.05 * ((i * 2) % 5 - 2) / 2) },
  // The gravel recordings are long scrunches with stones still falling: one foot needs the first bite only.
  { name: 'stepCrunch', from: 'stepGravel', make: (take, rate) => mainHit(take, rate, 0.012, 0.11, 0.017) },
  { name: 'clawPlant', from: 'claws', make: (take, rate) => mainHit(take, rate, 0.02, 0.12, 0.06) },
];

/** Some recordings were imported twice: playing both would repeat the same take back to back. */
export function distinct<T extends { length: number; getChannelData(channel: number): Float32Array }>(takes: readonly T[]): T[] {
  const same = (a: T, b: T) => {
    if (Math.abs(a.length - b.length) > 64) return false;
    const x = a.getChannelData(0), y = b.getChannelData(0), n = Math.min(x.length, y.length);
    let dot = 0, ex = 0, ey = 0;
    for (let i = 0; i < n; i += 3) { dot += x[i] * y[i]; ex += x[i] * x[i]; ey += y[i] * y[i]; }
    return dot > 0.995 * Math.sqrt(ex * ey) && ex > 0;
  };
  return takes.filter((take, i) => !takes.slice(0, i).some((earlier) => same(earlier, take)));
}
