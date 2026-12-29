/**
 * Bounded mono ring buffer with a tiny energy VAD. Emits the most recent `capacity`
 * samples when a speech segment ends (or when continuous speech fills the buffer).
 *
 * IMPORTANT: this class must stay self-contained (no imports, no module-scope references,
 * no class-field initializers, no static members) because its source text is stringified
 * into an AudioWorklet module via `VoiceRingCapture.toString()`.
 */
export interface RingCaptureOptions {
  /** Block RMS above this counts as voiced. */
  threshold: number;
  /** Minimum voiced audio before a segment is worth keeping. */
  minSpeechMs: number;
  /** Silence after speech that closes a segment. */
  hangoverMs: number;
}

export class VoiceRingCapture {
  ring: Float32Array;
  write: number;
  filled: number;
  speech: number;
  silence: number;
  inSpeech: boolean;
  minSpeech: number;
  hangover: number;
  threshold: number;

  constructor(capacity: number, sampleRate: number, opts: RingCaptureOptions) {
    this.ring = new Float32Array(Math.max(1, Math.floor(capacity)));
    this.write = 0;
    this.filled = 0;
    this.speech = 0;
    this.silence = 0;
    this.inSpeech = false;
    this.minSpeech = Math.floor(sampleRate * opts.minSpeechMs / 1000);
    this.hangover = Math.floor(sampleRate * opts.hangoverMs / 1000);
    this.threshold = opts.threshold;
  }

  /** Feed one block. Returns a finished clip (ordered oldest→newest) or null. */
  push(block: Float32Array): Float32Array | null {
    const n = block.length;
    if (!n) return null;
    let sum = 0;
    const ring = this.ring, cap = ring.length;
    for (let i = 0; i < n; i++) {
      const v = block[i];
      sum += v * v;
      ring[this.write] = v;
      this.write = (this.write + 1) % cap;
    }
    this.filled = Math.min(cap, this.filled + n);
    const voiced = Math.sqrt(sum / n) > this.threshold;
    if (voiced) {
      this.inSpeech = true;
      this.speech += n;
      this.silence = 0;
      if (this.speech >= cap) { this.speech = 0; return this.snapshot(); }
      return null;
    }
    if (!this.inSpeech) return null;
    this.silence += n;
    if (this.silence < this.hangover) return null;
    const keep = this.speech >= this.minSpeech;
    this.inSpeech = false;
    this.speech = 0;
    this.silence = 0;
    return keep ? this.snapshot() : null;
  }

  snapshot(): Float32Array {
    const cap = this.ring.length, len = this.filled;
    const out = new Float32Array(len);
    const start = (this.write - len + cap) % cap;
    for (let i = 0; i < len; i++) out[i] = this.ring[(start + i) % cap];
    return out;
  }

  reset(): void {
    this.ring.fill(0);
    this.write = 0;
    this.filled = 0;
    this.speech = 0;
    this.silence = 0;
    this.inSpeech = false;
  }
}

export const CAPTURE_PROCESSOR_NAME = 'unseen-voice-capture';

/** AudioWorklet module source built from the class above. */
export function captureWorkletSource(): string {
  return `const VoiceRingCapture = (${VoiceRingCapture.toString()});
class UnseenVoiceCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const p = options.processorOptions;
    this.cap = new VoiceRingCapture(p.capacity, sampleRate, p.opts);
    this.enabled = false;
    this.port.onmessage = (e) => {
      const d = e.data || {};
      if (d.reset) this.cap.reset();
      if (typeof d.enabled === 'boolean') { this.enabled = d.enabled; if (!d.enabled) this.cap.reset(); }
    };
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && this.enabled) {
      const clip = this.cap.push(ch);
      if (clip) this.port.postMessage(clip, [clip.buffer]);
    }
    return true;
  }
}
registerProcessor('${CAPTURE_PROCESSOR_NAME}', UnseenVoiceCapture);
`;
}
