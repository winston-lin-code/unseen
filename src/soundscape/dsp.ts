/**
 * Small offline synthesis kit. Pure math on Float32Arrays (no Web Audio, no DOM), so every sound the
 * game renders from it can be measured in Node. Nothing here runs per audio frame: clips are rendered
 * once into buffers and then played like recorded samples.
 */
export type Rng = () => number;
export type FilterKind = 'low' | 'band' | 'high';
/** Piecewise-linear contour over 0..1. */
export type Contour = number | ReadonlyArray<readonly [number, number]>;

export function seededRng(seed: number): Rng {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function contourAt(contour: Contour, u: number): number {
  if (typeof contour === 'number') return contour;
  if (u <= contour[0][0]) return contour[0][1];
  for (let i = 1; i < contour.length; i++) {
    const [u1, v1] = contour[i];
    if (u > u1) continue;
    const [u0, v0] = contour[i - 1];
    return v0 + (v1 - v0) * ((u - u0) / Math.max(1e-6, u1 - u0));
  }
  return contour[contour.length - 1][1];
}

/** Zero-delay state-variable filter with a moving cutoff; stable under fast sweeps. */
export function filterInPlace(x: Float32Array, rate: number, kind: FilterKind, cutoff: Contour, q = 0.7): Float32Array {
  let ic1 = 0, ic2 = 0, a1 = 0, a2 = 0, a3 = 0;
  const k = 1 / Math.max(0.05, q);
  const moving = typeof cutoff !== 'number';
  for (let i = 0; i < x.length; i++) {
    if (i === 0 || (moving && (i & 15) === 0)) {
      const f = Math.max(10, Math.min(rate * 0.45, contourAt(cutoff, i / x.length)));
      const g = Math.tan(Math.PI * f / rate);
      a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2;
    }
    const v3 = x[i] - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
    x[i] = kind === 'low' ? v2 : kind === 'band' ? k * v1 : x[i] - k * v1 - v2;
  }
  return x;
}

export interface NoiseSpec {
  at?: number; dur: number; gain: number; kind?: FilterKind; freq: Contour; q?: number;
  attack?: number;
  /** Exponential decay time constant (s). Omit for a bell-shaped swell over the whole duration. */
  tau?: number;
}
export interface ToneSpec {
  at?: number; dur: number; gain: number; freq: Contour; attack?: number; tau?: number;
  shape?: 'sine' | 'saw' | 'triangle'; vibrato?: number; vibratoHz?: number;
}
export interface VoiceSpec {
  at?: number; dur: number; gain: number;
  /** Fundamental contour (Hz). */
  pitch: Contour;
  /** Formant centres (contours), widths as Q, and levels. */
  formants: ReadonlyArray<readonly [Contour, number, number]>;
  /** 0 clean .. 1 torn: random period and amplitude jitter plus subharmonics. */
  rough: number;
  /** Aspiration noise relative to the voiced source. */
  breath: number;
  level: Contour;
  vibrato?: number;
}

/** A mono clip being built up from layered events. */
export class Clip {
  readonly data: Float32Array;
  constructor(readonly rate: number, seconds: number, readonly rng: Rng) {
    this.data = new Float32Array(Math.max(8, Math.ceil(rate * seconds)));
  }

  between(min: number, max: number): number { return min + (max - min) * this.rng(); }

  private mix(part: Float32Array, at: number, gain: number): void {
    const start = Math.max(0, Math.round(at * this.rate));
    const n = Math.min(part.length, this.data.length - start);
    for (let i = 0; i < n; i++) this.data[start + i] += part[i] * gain;
  }

  private envelope(part: Float32Array, dur: number, attack: number, tau?: number): void {
    const n = part.length;
    const a = Math.max(1, attack * this.rate);
    const release = Math.max(1, Math.min(n * 0.2, 0.012 * this.rate));
    for (let i = 0; i < n; i++) {
      let e: number;
      if (tau === undefined) { const s = Math.sin(Math.PI * i / n); e = s * s; }
      else e = i < a ? i / a : Math.exp(-((i - a) / this.rate) / tau);
      if (tau !== undefined && n - i < release) e *= (n - i) / release;
      part[i] *= e;
    }
  }

  noise(spec: NoiseSpec): this {
    const part = new Float32Array(Math.max(4, Math.ceil(spec.dur * this.rate)));
    for (let i = 0; i < part.length; i++) part[i] = this.rng() * 2 - 1;
    filterInPlace(part, this.rate, spec.kind ?? 'band', spec.freq, spec.q ?? 0.8);
    this.envelope(part, spec.dur, spec.attack ?? 0.001, spec.tau);
    this.mix(part, spec.at ?? 0, spec.gain);
    return this;
  }

  tone(spec: ToneSpec): this {
    const part = new Float32Array(Math.max(4, Math.ceil(spec.dur * this.rate)));
    let phase = this.rng() * 0.02;
    for (let i = 0; i < part.length; i++) {
      const t = i / this.rate;
      let f = contourAt(spec.freq, i / part.length);
      if (spec.vibrato) f *= 1 + spec.vibrato * Math.sin(2 * Math.PI * (spec.vibratoHz ?? 5) * t);
      phase += f / this.rate;
      const p = phase - Math.floor(phase);
      part[i] = spec.shape === 'saw' ? 1 - 2 * p : spec.shape === 'triangle' ? 1 - 4 * Math.abs(p - 0.5) : Math.sin(2 * Math.PI * p);
    }
    this.envelope(part, spec.dur, spec.attack ?? 0.002, spec.tau);
    this.mix(part, spec.at ?? 0, spec.gain);
    return this;
  }

  /** A struck object: decaying partials [Hz, decay s, level], detuned a little on every strike. */
  strike(at: number, gain: number, modes: ReadonlyArray<readonly [number, number, number]>, detune = 0.03): this {
    const start = Math.round(at * this.rate);
    const shift = 1 + (this.rng() * 2 - 1) * detune;
    for (const [freq, tau, level] of modes) {
      const f = freq * shift * (1 + (this.rng() * 2 - 1) * detune * 0.4);
      if (f > this.rate * 0.45) continue;
      const w = 2 * Math.PI * f / this.rate;
      const decay = Math.exp(-1 / (tau * this.rate));
      const n = Math.min(this.data.length - start, Math.ceil(tau * 7 * this.rate));
      const amp = level * gain * (0.75 + 0.5 * this.rng());
      // Resonator recurrence: far cheaper than a sine per sample.
      const c = 2 * Math.cos(w) * decay, d = decay * decay;
      let y1 = 0, y2 = -amp * Math.sin(w) / decay;
      for (let i = 0; i < n; i++) {
        const y = c * y1 - d * y2;
        this.data[start + i] += y;
        y2 = y1; y1 = y;
      }
    }
    return this;
  }

  /** Scattered tiny bursts: grit, leaves, glass dust, fire crackle. */
  grains(at: number, dur: number, count: number, gain: number, low: number, high: number, tau = 0.004, shape: (u: number) => number = (u) => 1 - u): this {
    for (let i = 0; i < count; i++) {
      const u = this.rng();
      const level = gain * shape(u) * (0.3 + 0.7 * this.rng());
      if (level <= 0) continue;
      this.noise({ at: at + u * dur, dur: tau * 6, gain: level, freq: low * Math.pow(high / low, this.rng()), q: 1.6, attack: 0.0004, tau });
    }
    return this;
  }

  /** Stick-slip friction (creaks, groans): irregular impulses ringing a resonant body. */
  creak(at: number, dur: number, gain: number, slipRate: Contour, body: ReadonlyArray<readonly [number, number, number]>, irregular = 0.25): this {
    const n = Math.ceil(dur * this.rate);
    const source = new Float32Array(n);
    let next = 0;
    while (next < n) {
      const u = next / n;
      source[Math.floor(next)] = (0.5 + 0.5 * this.rng()) * Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.02)), 0.7);
      next += this.rate / Math.max(2, contourAt(slipRate, u)) * (1 + (this.rng() * 2 - 1) * irregular);
    }
    const out = new Float32Array(n);
    for (const [freq, q, level] of body) {
      const ring = filterInPlace(Float32Array.from(source), this.rate, 'band', freq, q);
      for (let i = 0; i < n; i++) out[i] += ring[i] * level * q;
    }
    this.mix(out, at, gain);
    return this;
  }

  /** A throat: jittered glottal pulses plus breath, through moving formants. */
  voice(spec: VoiceSpec): this {
    const n = Math.ceil(spec.dur * this.rate);
    const source = new Float32Array(n);
    let phase = 0, cycleGain = 1, cycleRate = 1, odd = false;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const wobble = spec.vibrato ? 1 + spec.vibrato * Math.sin(2 * Math.PI * 5.4 * i / this.rate) : 1;
      phase += contourAt(spec.pitch, u) * cycleRate * wobble / this.rate;
      if (phase >= 1) {
        phase -= 1; odd = !odd;
        cycleGain = 1 - spec.rough * (odd ? 0.55 : 0.1) - spec.rough * 0.35 * this.rng();
        cycleRate = 1 + (this.rng() * 2 - 1) * spec.rough * 0.22;
      }
      const pulse = (Math.pow(1 - phase, 3) - 0.25) * 1.6 * cycleGain;
      const air = (this.rng() * 2 - 1) * spec.breath * (0.45 + 0.55 * (1 - phase));
      source[i] = (pulse + air) * contourAt(spec.level, u);
    }
    const out = new Float32Array(n);
    for (const [freq, q, level] of spec.formants) {
      const band = filterInPlace(Float32Array.from(source), this.rate, 'band', freq, q);
      for (let i = 0; i < n; i++) out[i] += band[i] * level;
    }
    this.mix(out, spec.at ?? 0, spec.gain);
    return this;
  }

  /** Soft saturation: glues layers and adds the harmonics small speakers need to hear bass. */
  drive(amount: number): this {
    const norm = Math.tanh(amount);
    this.normalize(1);
    for (let i = 0; i < this.data.length; i++) this.data[i] = Math.tanh(this.data[i] * amount) / norm;
    return this;
  }

  filter(kind: FilterKind, cutoff: Contour, q = 0.7): this { filterInPlace(this.data, this.rate, kind, cutoff, q); return this; }

  normalize(peak = 1): this {
    let top = 0;
    for (const v of this.data) top = Math.max(top, Math.abs(v));
    if (top > 1e-9) for (let i = 0; i < this.data.length; i++) this.data[i] *= peak / top;
    return this;
  }

  /** Remove rumble and DC, normalise, and fade both ends so nothing clicks. */
  finish(): Float32Array {
    filterInPlace(this.data, this.rate, 'high', Math.min(24, this.rate * 0.1), 0.7);
    this.normalize(1);
    const head = Math.min(this.data.length, Math.ceil(this.rate * 0.0005));
    const tail = Math.min(this.data.length, Math.ceil(this.rate * 0.02));
    for (let i = 0; i < head; i++) this.data[i] *= i / head;
    for (let i = 0; i < tail; i++) this.data[this.data.length - 1 - i] *= i / tail;
    return this.data;
  }

  /** Fold the last `overlap` seconds into the start (equal power) for a seamless loop. */
  loop(overlap: number): Float32Array {
    const x = Math.min(Math.floor(this.data.length / 2), Math.ceil(overlap * this.rate));
    const out = this.data.slice(0, this.data.length - x);
    for (let i = 0; i < x; i++) {
      const u = i / x;
      out[i] = this.data[i] * Math.sin(u * Math.PI / 2) + this.data[out.length + i] * Math.cos(u * Math.PI / 2);
    }
    return out;
  }
}

/** Slow periodic drift 0..1 that repeats exactly over `period` seconds. */
export function drift(t: number, period: number, rng: readonly number[]): number {
  const w = 2 * Math.PI / period;
  return 0.5 + 0.5 * (0.5 * Math.sin(w * t + rng[0] * 6.28) + 0.3 * Math.sin(2 * w * t + rng[1] * 6.28) + 0.2 * Math.sin(5 * w * t + rng[2] * 6.28));
}
