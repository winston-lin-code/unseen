/**
 * Preloaded into the server process by room-load.mjs (`node --import`). Never used in production.
 * Wraps the 50 ms setInterval loops to record how late each tick starts and how long it runs, and
 * reports that with CPU and memory use over IPC. The server source itself is not changed.
 */
import { Session } from 'node:inspector';
import { performance } from 'node:perf_hooks';

const TICK_MS = 50;
let lateness = [];
let durations = [];
let since = performance.now();
let cpu = process.cpuUsage();

const realSetInterval = globalThis.setInterval;
let loops = 0;
let profiler;
globalThis.setInterval = function (fn, ms, ...args) {
  if (ms !== TICK_MS || typeof fn !== 'function') return realSetInterval(fn, ms, ...args);
  const main = loops++ === 0; // The first 50 ms loop is the game tick and snapshot; the second is player physics.
  let previous = 0;
  return realSetInterval(function (...a) {
    const start = performance.now();
    if (main && previous) lateness.push(start - previous - TICK_MS);
    previous = start;
    fn.apply(this, a);
    if (main) durations.push(performance.now() - start);
  }, ms, ...args);
};

process.on('message', message => {
  if (message === 'reset') {
    lateness = []; durations = []; since = performance.now(); cpu = process.cpuUsage();
    process.send('reset-done');
  }
  // CPU profile of the steady state only (a --cpu-prof run would mostly show tsx compiling at startup).
  if (message === 'profile-start') {
    profiler = new Session(); profiler.connect();
    profiler.post('Profiler.enable', () => profiler.post('Profiler.start', () => process.send('profiling')));
  }
  if (message === 'profile-stop') profiler.post('Profiler.stop', (_error, { profile }) => process.send({ profile }));
  if (message === 'gc') { globalThis.gc?.(); process.send('gc-done'); }
  if (message === 'report') {
    const used = process.cpuUsage(cpu);
    process.send({ report: {
      wallMs: performance.now() - since, cpuMs: (used.user + used.system) / 1000,
      lateness, durations, memory: process.memoryUsage(),
    } });
  }
  if (message === 'quit') process.exit(0);
});
process.on('disconnect', () => process.exit(0));
