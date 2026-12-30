/** Renders the sound library off the main thread; each clip is transferred as soon as it is ready. */
import type { SoundPlace } from '../../shared/maps/registry';
import { renderBed, renderFireLoop, renderImpulse, renderSample, type SampleName } from './samples';

export type RenderJob =
  | { key: string; type: 'sample'; name: SampleName; variant: number; rate: number }
  | { key: string; type: 'fire'; rate: number }
  | { key: string; type: 'bed' | 'room'; mapId: SoundPlace; rate: number };
export interface RenderResult { key: string; rate: number; channels: Float32Array[] }

export function runJob(job: RenderJob): RenderResult {
  const channels = job.type === 'sample' ? [renderSample(job.name, job.variant, job.rate)]
    : job.type === 'fire' ? [renderFireLoop(job.rate)]
      : job.type === 'bed' ? renderBed(job.mapId, job.rate) : renderImpulse(job.mapId, job.rate);
  return { key: job.key, rate: job.rate, channels };
}

// Also imported by the bank for its synchronous fallback, so only listen when really in a worker.
if (typeof document === 'undefined' && typeof self !== 'undefined' && typeof (self as unknown as { postMessage?: unknown }).postMessage === 'function') {
  const scope = self as unknown as { onmessage: ((event: MessageEvent<RenderJob[]>) => void) | null; postMessage(message: RenderResult, transfer: Transferable[]): void };
  scope.onmessage = (event) => {
    for (const job of event.data) {
      const result = runJob(job);
      scope.postMessage(result, result.channels.map((channel) => channel.buffer as ArrayBuffer));
    }
  };
}
