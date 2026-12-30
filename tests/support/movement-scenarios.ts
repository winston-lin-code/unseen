import { pullBack, velocityJitter, verticalJolt, type Scenario, type SimResult } from './movement-sim';

const EAST = -Math.PI / 2, NORTH = 0;
/** A 57 m corridor and flat floor. */
const lane = { map: 'research-facility', start: { x: -26, y: 0, z: -19 } };
const held = (from: number, to: number, t: number) => t >= from && t < to ? 1 : 0;

export interface Measured {
  scenario: Scenario;
  /** Keys are steady from `from` to `to`, released (or changed) at `to`. */
  from: number; to: number;
  /** Speed the server should give (m/s). */
  speed?: number;
  dir?: { x: number; z: number };
}
const east = { x: 1, z: 0 };
export const SCENARIOS: Record<string, Measured> = {
  walk: { scenario: { ...lane, seconds: 4.5, keys: t => ({ forward: held(500, 3500, t), yaw: EAST }) }, from: 1000, to: 3500, speed: 3.8, dir: east },
  sprint: { scenario: { ...lane, seconds: 4.5, keys: t => ({ forward: held(500, 3500, t), sprint: true, yaw: EAST }) }, from: 1000, to: 3500, speed: 5.4, dir: east },
  lantern: { scenario: { ...lane, seconds: 4.5, keys: t => ({ forward: held(500, 3500, t), sprint: true, yaw: EAST }), effects: (_, p) => { p.lantern = true; } }, from: 1000, to: 3500, speed: 3.8 * 0.9, dir: east },
  exposed: { scenario: { ...lane, role: 'entity', seconds: 4.5, keys: t => ({ forward: held(500, 3500, t), sprint: true, yaw: EAST }), effects: (_, p, now) => { p.exposedUntil = now + 400; } }, from: 1000, to: 3500, speed: 6.7 * 0.8, dir: east },
  burst: { scenario: { ...lane, role: 'entity', seconds: 4.5, keys: t => ({ forward: held(500, 3500, t), sprint: true, yaw: EAST }), effects: (_, p, now) => { p.burstUntil = now + 400; } }, from: 1000, to: 3500, speed: 6.7 * 1.25, dir: east },
  unveiled: { scenario: { ...lane, role: 'entity', seconds: 4.5, keys: t => ({ forward: held(500, 3500, t), yaw: EAST }), effects: (_, p, now) => { p.unveiledUntil = now + 5000; } }, from: 1000, to: 3500, speed: 5.8 * 0.6, dir: east },
  /** A beam finds the Unseen mid-sprint, then loses it: slower and faster, never backwards. */
  caught: { scenario: { ...lane, role: 'entity', seconds: 4.5, keys: t => ({ forward: held(500, 3500, t), sprint: true, yaw: EAST }), effects: (t, p, now) => { if (t > 1700 && t < 2500) p.exposedUntil = now + 400; } }, from: 1000, to: 3500, dir: east },
  /** Left-right-left every 400 ms, and turning throughout. */
  strafe: { scenario: { ...lane, start: { x: 0, y: 0, z: -19 }, seconds: 4.5, keys: t => ({ strafe: t < 500 || t >= 3700 ? 0 : Math.floor((t - 500) / 400) % 2 ? -1 : 1, yaw: NORTH }) }, from: 500, to: 3700 },
  turning: { scenario: { ...lane, start: { x: 0, y: 0, z: -19 }, seconds: 4.5, keys: t => ({ forward: held(500, 3500, t), yaw: t / 1000 * 3.6 }) }, from: 1000, to: 3500, speed: 3.8 },
  /** Pressed diagonally into the north wall. */
  wall: { scenario: { ...lane, seconds: 4.5, keys: t => ({ forward: held(500, 3500, t), sprint: true, yaw: EAST + Math.PI / 4 }) }, from: 1500, to: 3500, speed: 5.4 * Math.SQRT1_2, dir: east },
  /** Up the slide's steps, over the platform, down the chute. */
  stairs: { scenario: { map: 'hollow-lane', start: { x: -29, y: 0, z: 18.1 }, seconds: 4, keys: t => ({ forward: held(500, 3000, t), yaw: EAST }) }, from: 1000, to: 3000, speed: 3.8, dir: east },
  kerb: { scenario: { map: 'merriweather-pier', start: { x: -5.5, y: 0, z: -1.4 }, seconds: 3.5, keys: t => ({ forward: held(500, 2500, t), yaw: EAST }) }, from: 900, to: 2500, speed: 3.8, dir: east },
  jump: { scenario: { ...lane, seconds: 4, keys: t => ({ forward: held(500, 2800, t), jump: t > 1500 && t < 1600, yaw: EAST }) }, from: 1000, to: 2800, speed: 3.8, dir: east },
};

export function measure(m: Measured, r: SimResult) {
  const end = m.scenario.seconds * 1000, steady = m.to > m.from ? velocityJitter(r.local, m.from, m.to - 20) : undefined;
  const seen = m.to > m.from ? velocityJitter(r.remote, m.from + 700, m.to) : undefined;
  const last = r.local.at(-1)!.p, truth = r.server.at(-1)!.p;
  return {
    jitter: steady?.rms ?? 0, worst: steady?.worst ?? 0, speedError: steady && m.speed ? Math.abs(steady.mean - m.speed) / m.speed : 0,
    back: m.dir ? pullBack(r.local, m.from, end, m.dir) : 0, settle: Math.hypot(last.x - truth.x, last.z - truth.z),
    remoteJitter: seen?.rms ?? 0, remoteWorst: seen?.worst ?? 0,
    jolt: verticalJolt(r.local, m.from, end), remoteJolt: verticalJolt(r.remote, m.from, end),
  };
}
