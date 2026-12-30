/** Loudest 60 ms of each synthesised clip, so a recording can replace it without upsetting the mix. */
import { writeFileSync } from 'node:fs';
import { SAMPLE_NAMES, renderSample, sampleVariants } from '../../src/soundscape/samples';

const RATE = 32000;
const loudest = (x: Float32Array): number => {
  const n = Math.floor(RATE * 0.06); let sum = 0, best = 0;
  for (let i = 0; i < x.length; i++) { sum += x[i] ** 2; if (i >= n) sum -= x[i - n] ** 2; best = Math.max(best, sum); }
  return Math.sqrt(best / n);
};
const out = Object.fromEntries(SAMPLE_NAMES.map((name) => {
  const count = Math.min(3, sampleVariants(name));
  return [name, +(Array.from({ length: count }, (_, v) => loudest(renderSample(name, v, RATE))).reduce((a, b) => a + b, 0) / count).toFixed(4)];
}));
writeFileSync(new URL('./targets.json', import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
console.log(JSON.stringify(out));
