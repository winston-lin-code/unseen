/** Renders every sample, bed and room and prints level, brightness and cost: `npx tsx tools/audio/measure.ts`. */
import { renderBed, renderFireLoop, renderImpulse, renderSample, SAMPLE_NAMES, sampleVariants } from '../../src/soundscape/samples';

const RATE = 32000;
function report(name: string, data: Float32Array, rate: number, ms: number) {
  let peak = 0, energy = 0, diff = 0, bad = 0, at = 0;
  data.forEach((v, i) => { if (!Number.isFinite(v)) bad++; if (Math.abs(v) > peak) { peak = Math.abs(v); at = i; } energy += v * v; if (i) diff += (v - data[i - 1]) ** 2; });
  const rms = Math.sqrt(energy / data.length);
  // Mean spectral frequency from the ratio of slope energy to energy.
  const hz = rate / Math.PI * Math.asin(Math.min(1, Math.sqrt(diff / Math.max(1e-12, energy)) / 2));
  console.log(`${name.padEnd(22)} ${(data.length / rate).toFixed(2)}s peak ${peak.toFixed(2)} @${(at / rate).toFixed(3)} rms ${rms.toFixed(3)} mean ${Math.round(hz)}Hz ${ms.toFixed(1)}ms${bad ? ` BAD ${bad}` : ''}`);
}
let total = 0;
const timed = <T,>(fn: () => T): [T, number] => { const t = performance.now(); const v = fn(); const ms = performance.now() - t; total += ms; return [v, ms]; };
for (const name of SAMPLE_NAMES) for (let v = 0; v < sampleVariants(name); v++) { const [d, ms] = timed(() => renderSample(name, v, RATE)); if (v === 0 || process.argv.includes('--all')) report(`${name}#${v}`, d, RATE, ms); }
{ const [d, ms] = timed(() => renderFireLoop(RATE)); report('fireLoop', d, RATE, ms); }
for (const id of ["research-facility", "hollow-lane", "ashgrove-manor"] as const) { const [b, ms] = timed(() => renderBed(id, 24000)); report(`bed ${id}`, b[0], 24000, ms); const [r, ms2] = timed(() => renderImpulse(id, 48000)); report(`room ${id}`, r[0], 48000, ms2); }
console.log(`total render ${total.toFixed(0)} ms`);
