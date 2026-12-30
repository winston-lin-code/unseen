/**
 * How strained a voice sounds against its own normal: louder, higher, bursting out of silence.
 * Runs in the speaker's browser on their own microphone. Only the resulting 0..1 number leaves it.
 */
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/** Fundamental in Hz by normalised autocorrelation, or 0 when there is no clear pitch. */
export function voicePitch(samples: Float32Array, sampleRate: number): number {
  const step = Math.max(1, Math.floor(sampleRate / 8000)), rate = sampleRate / step;
  const n = Math.floor(samples.length / step);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < step; k++) s += samples[i * step + k]; x[i] = s / step; }
  const from = Math.floor(rate / 600), to = Math.min(Math.floor(rate / 75), Math.floor(n / 2));
  const score = new Float32Array(to + 2);
  let best = 0;
  for (let lag = from; lag <= to; lag++) {
    let ab = 0, aa = 0, bb = 0;
    for (let i = 0; i + lag < n; i++) { ab += x[i] * x[i + lag]; aa += x[i] ** 2; bb += x[i + lag] ** 2; }
    score[lag] = ab / Math.sqrt(aa * bb || 1);
    best = Math.max(best, score[lag]);
  }
  if (best < 0.6) return 0;
  // The shortest lag that is nearly as good: the longer ones are octaves below.
  for (let lag = from + 1; lag < to; lag++) if (score[lag] >= best * 0.9 && score[lag] >= score[lag - 1] && score[lag] >= score[lag + 1]) return rate / lag;
  return 0;
}

/** Voiced frames heard before it dares to judge (about 2 s of talking at 10 frames a second). */
const LEARN_FRAMES = 20;

export class NerveMeter {
  level = 0;
  private floor = 0.004;
  private voiced = 0;
  private loud = 0;
  private pitch = 0;
  private pitched = 0;
  private quietFrames = 0;

  /** Feed one frame (about 40 ms), roughly ten times a second. Returns the current strain. */
  feed(samples: Float32Array, sampleRate: number): number {
    let sum = 0;
    for (const v of samples) sum += v * v;
    const rms = Math.sqrt(sum / Math.max(1, samples.length));
    this.floor = rms < this.floor ? rms * 0.5 + this.floor * 0.5 : Math.min(0.03, this.floor * 1.004 + 1e-6);
    if (rms < Math.max(0.01, this.floor * 3)) {
      this.quietFrames++;
      this.level = Math.max(0, this.level - 0.03);
      return this.level;
    }
    const loud = Math.log2(rms), hz = voicePitch(samples, sampleRate), pitch = hz ? Math.log2(hz) * 12 : 0;
    let strain = 0;
    if (this.voiced >= LEARN_FRAMES) {
      const louder = loud - this.loud;
      strain = 0.55 * clamp01((louder - 0.8) / 1.6);
      if (pitch && this.pitched >= 8) strain += 0.6 * clamp01((pitch - this.pitch - 3) / 7);
      if (this.quietFrames >= 5 && louder > 1) strain += 0.2;
    }
    this.quietFrames = 0;
    this.voiced++;
    // Learn the normal voice quickly at first, then slowly, and hardly at all from a scream.
    const learn = Math.max(1 / this.voiced, 0.015) * (1 - 0.9 * clamp01(strain * 1.5));
    this.loud += (loud - this.loud) * learn;
    if (pitch) { this.pitched++; this.pitch += (pitch - this.pitch) * Math.max(learn, 1 / this.pitched) * (strain > 0.3 ? 0.1 : 1); }
    strain = clamp01(strain);
    this.level += (strain - this.level) * (strain > this.level ? 0.5 : 0.05);
    return this.level;
  }
}
