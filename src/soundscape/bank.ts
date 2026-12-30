/**
 * Holds the rendered sound library for one AudioContext. A worker fills it in the background; anything
 * asked for early is rendered on the spot, except the long beds and rooms, which arrive when ready.
 * Recordings load alongside and take over a sound once all its takes are in; if one fails, the
 * synthesised version simply stays.
 */
import type { SoundPlace } from '../../shared/maps/registry';
import { RECORDINGS } from './recordings';
import { runJob, type RenderJob, type RenderResult } from './renderWorker';
import { SAMPLE_NAMES, SAMPLE_RATE_MAX, sampleVariants, type SampleName } from './samples';

const BED_RATE_MAX = 24000;
/** Heard first or most, so rendered first; everything else follows in library order. */
const FIRST: readonly SampleName[] = ['click', 'braam', 'boom', 'heart', 'stepConcrete', 'stepWood', 'stepStone', 'stepGrass', 'stepGravel', 'stepEntity', 'attack', 'hit', 'flesh', 'grunt', 'beastHurt', 'ignite', 'rifle', 'pistol', 'shotgun', 'shotFar'];

const rank = (name: SampleName): number => { const i = FIRST.indexOf(name); return i < 0 ? FIRST.length : i; };

export class SoundBank {
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly lastVariant = new Map<SampleName, number>();
  private readonly rate: number;
  private readonly recorded = new Map<SampleName, AudioBuffer[]>();
  private worker?: Worker;
  private disposed = false;

  constructor(private readonly context: AudioContext, private readonly onReady: (key: string) => void) {
    this.rate = Math.min(SAMPLE_RATE_MAX, context.sampleRate);
  }

  /** Render the whole library in the background, the current map's bed and room first. */
  warm(mapId: SoundPlace, maps: readonly SoundPlace[]): void {
    if (this.worker || typeof Worker === 'undefined') return;
    try {
      const worker = new Worker(new URL('./renderWorker.ts', import.meta.url), { type: 'module' });
      const names = [...FIRST, ...SAMPLE_NAMES.filter((name) => !FIRST.includes(name))];
      const jobs: RenderJob[] = [
        this.placeJob('room', mapId), this.placeJob('bed', mapId),
        ...names.flatMap((name) => Array.from({ length: sampleVariants(name) }, (_, variant) => this.sampleJob(name, variant))),
        this.fireJob(),
        ...maps.filter((id) => id !== mapId).flatMap((id) => [this.placeJob('room', id), this.placeJob('bed', id)]),
      ];
      const last = jobs[jobs.length - 1].key;
      worker.onmessage = (event: MessageEvent<RenderResult>) => {
        if (!this.buffers.has(event.data.key)) this.store(event.data);
        this.onReady(event.data.key);
        if (event.data.key === last) this.stopWorker();
      };
      worker.onerror = () => { this.stopWorker(); this.onReady(''); };
      worker.postMessage(jobs);
      this.worker = worker;
    } catch { this.worker = undefined; }
  }

  /** Fetch the recordings a few at a time, most heard first. */
  async loadRecordings(): Promise<void> {
    if (typeof fetch !== 'function' || typeof this.context.decodeAudioData !== 'function') return;
    const queue = [...RECORDINGS].sort(([a], [b]) => rank(a) - rank(b));
    const next = async (): Promise<void> => {
      for (let job = queue.shift(); job && !this.disposed; job = queue.shift()) {
        const [name, urls] = job;
        try {
          const takes = await Promise.all(urls.map(async (url) => {
            const response = await fetch(url);
            if (!response.ok) throw new Error(String(response.status));
            return this.context.decodeAudioData(await response.arrayBuffer());
          }));
          if (!this.disposed) this.recorded.set(name, takes);
        } catch { /* keep the synthesised takes */ }
      }
    };
    await Promise.all([next(), next(), next()]);
  }

  /** A clip of this sound, never the same take twice in a row. */
  sample(name: SampleName): AudioBuffer | undefined {
    const recorded = this.recorded.get(name);
    const count = recorded?.length ?? sampleVariants(name);
    let variant = Math.floor(Math.random() * count) % count;
    if (count > 1 && variant === this.lastVariant.get(name)) variant = (variant + 1) % count;
    this.lastVariant.set(name, variant);
    return recorded?.[variant] ?? this.get(this.sampleJob(name, variant));
  }

  fire(): AudioBuffer | undefined { return this.get(this.fireJob()); }
  /** Undefined while the worker still owes it (see `onReady`). */
  bed(mapId: SoundPlace): AudioBuffer | undefined { return this.get(this.placeJob('bed', mapId), true); }
  room(mapId: SoundPlace): AudioBuffer | undefined { return this.get(this.placeJob('room', mapId), true); }

  dispose(): void { this.disposed = true; this.stopWorker(); this.buffers.clear(); this.recorded.clear(); }

  private stopWorker(): void { this.worker?.terminate(); this.worker = undefined; }

  private get(job: RenderJob, canWait = false): AudioBuffer | undefined {
    const ready = this.buffers.get(job.key);
    if (ready || (canWait && this.worker)) return ready;
    return this.store(runJob(job));
  }

  private store(result: RenderResult): AudioBuffer {
    const buffer = this.context.createBuffer(result.channels.length, result.channels[0].length, result.rate);
    result.channels.forEach((data, i) => buffer.getChannelData(i).set(data));
    this.buffers.set(result.key, buffer);
    return buffer;
  }

  private sampleJob(name: SampleName, variant: number): RenderJob { return { key: `${name}#${variant}`, type: 'sample', name, variant, rate: this.rate }; }
  private fireJob(): RenderJob { return { key: 'fire', type: 'fire', rate: this.rate }; }
  private placeJob(type: 'bed' | 'room', mapId: SoundPlace): RenderJob {
    // A convolver only accepts responses at the context's own rate.
    return { key: `${type}:${mapId}`, type, mapId, rate: type === 'bed' ? Math.min(BED_RATE_MAX, this.context.sampleRate) : this.context.sampleRate };
  }
}
