/**
 * Deterministic end-to-end movement: real client controller, the server's movement rules, and a TCP-like
 * link with delay, jitter and lost packets (which hold up everything behind them). No timers, no sockets.
 */
import type { PlayerState, RoomSnapshot, Vec3 } from '../../shared/protocol';
import { getMap } from '../../shared/maps/registry';
import { groundAt } from '../../shared/maps/mapRules';
import { normalizeMovementIntent, type MovementIntent } from '../../shared/gameRules';
import { allowedIntent, createMoveClock, runMoveCommand, settleOnGround } from '../../shared/movement';
import { requestJump, stepVertical, type VerticalState } from '../../shared/physics';
import { createFeelController, type FeelAudio, type FeelFrameInput, type FeelWorld } from '../../src/feel/integration';

export interface Link { delay: number; jitter: number; loss: number }
export interface Keys { forward?: number; strafe?: number; sprint?: boolean; crouch?: boolean; yaw?: number; jump?: boolean }
export interface Scenario {
  map: string;
  start: Vec3;
  role?: 'human' | 'entity';
  seconds: number;
  /** Keys held at `t` ms. */
  keys(t: number): Keys;
  /** Server-side state changes at server time `t` ms since the start. */
  effects?(t: number, player: PlayerState, now: number): void;
}
export interface Frame { t: number; p: Vec3 }
export interface SimResult { local: Frame[]; remote: Frame[]; server: Frame[] }

/** What differs between client versions: the controller, and who sends inputs. */
export interface ClientKit {
  create(world: FeelWorld, audio: FeelAudio, onCommand: (c: object) => void): { onSnapshot(s: RoomSnapshot, id: string, now: number): void; frame(now: number, input: FeelFrameInput, frameTime?: number): { position: Vec3 } | undefined };
  /** Inputs on a timer instead of commands (the old client). */
  timer?: boolean;
  serverInput?(map: ReturnType<typeof getMap>, player: PlayerState, intent: MovementIntent, now: number): void;
}
const KIT: ClientKit = { create: (world, audio, onCommand) => createFeelController(world, audio, { reducedMotion: true, worldHandlesCrouch: true, onCommand }) };

export function random(seed: number): () => number {
  let a = seed;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function pipe<T>(link: Link, rnd: () => number, deliver: (at: number, item: T) => void) {
  const queue: Array<{ at: number; item: T }> = []; let last = 0;
  return {
    send(now: number, item: T) {
      last = Math.max(last, now + link.delay + rnd() * link.jitter + (rnd() < link.loss ? 200 : 0));
      queue.push({ at: last, item });
    },
    flush(now: number) { while (queue.length && queue[0].at <= now) { const m = queue.shift()!; deliver(m.at, m.item); } },
  };
}

const silent = <T>() => new Proxy({}, { get: () => () => undefined }) as T;

export function simulate(scenario: Scenario, fps: number, link: Link, kit: ClientKit = KIT, seed = 7): SimResult {
  const rnd = random(seed), map = getMap(scenario.map), epoch = 1_000_000, skew = 5_000_000;
  const player: PlayerState = { id: 'me', name: 'me', role: scenario.role ?? 'human', position: { ...scenario.start }, rotation: 0, health: 100, alive: true, crouching: false,
    revealUntil: 0, markedUntil: 0, stunHits: 0, ready: false, lastInputAt: 0 };
  const watcher: PlayerState = { ...player, id: 'watcher', role: player.role === 'human' ? 'entity' : 'human', position: { ...scenario.start } };
  const vertical: VerticalState = { velocityY: 0, grounded: true, jumpHeld: false, lastStepAt: 0 }, clock = createMoveClock();
  const local: Frame[] = [], remote: Frame[] = [], server: Frame[] = [];
  let seen: PlayerState[] = [];
  const up = pipe<string>(link, rnd, at => { const msg = JSON.parse(pending.shift()!) as Record<string, unknown>; receive(msg, epoch + Math.floor(at)); });
  const pending: string[] = [];
  const upload = (t: number, msg: object) => { const text = JSON.stringify(msg); pending.push(text); up.send(t, text); };
  const receive = (msg: Record<string, unknown>, now: number) => {
    const intent = normalizeMovementIntent(msg);
    if (kit.serverInput) kit.serverInput(map, player, intent, now);
    else {
      const speed = { ...player }, allowed = allowedIntent(speed, intent);
      player.rotation = intent.yaw;
      runMoveCommand(map, player, clock, msg, allowed, speed, now);
      player.movedAt = clock.movedAt;
      settleOnGround(map, player.position, vertical);
    }
    const ground = groundAt(map, player.position.x, player.position.z);
    if (player.position.y <= ground + 0.001) vertical.grounded = true;
    requestJump(vertical, intent.jump, player.role, player.position.y, ground);
  };
  const world = { ...silent<FeelWorld>() } as FeelWorld;
  const make = (onCommand: (c: object) => void, players: (p: PlayerState[]) => void) => kit.create(
    new Proxy(world, { get: (_, key) => key === 'updatePlayers' ? players : () => undefined }), silent<FeelAudio>(), onCommand);
  let time = 0;
  const mine = make(c => upload(time, { type: 'input', ...c }), () => undefined), theirs = make(() => undefined, p => { seen = p; });
  const wall = (t: number) => skew + Math.floor(t);
  const down = pipe<string>(link, rnd, (at, text) => mine.onSnapshot(JSON.parse(text) as RoomSnapshot, 'me', wall(at)));
  const across = pipe<string>(link, rnd, (at, text) => theirs.onSnapshot(JSON.parse(text) as RoomSnapshot, 'watcher', wall(at)));
  let nextFrame = 0, nextInput = 13, nextTick = 21, frames = 0, queuedJump = false, jumpWas = false;
  for (let t = 0; t <= scenario.seconds * 1000; t++) {
    time = t;
    scenario.effects?.(t, player, epoch + t);
    up.flush(t);
    if (t >= nextTick) {
      // Timers never fire early, but often a little late.
      nextTick += 50 + Math.floor(rnd() * 2);
      const snapshot = { roomCode: 'A', mode: 'hunt', mapId: scenario.map, phase: 'playing', hostId: 'me', roundEndsAt: 0, serverTime: epoch + t, players: [player, watcher], props: [], noises: [],
        settings: { roundLength: 0, humanHealth: 100, respawn: false, friendlyFire: false } };
      const grain = kit.timer ? 100 : 1000;
      const text = JSON.stringify(snapshot, (key, v) => typeof v === 'number' && 'xyz'.includes(key) && key ? Math.round(v * grain) / grain : v);
      down.send(t, text); across.send(t, text);
      player.position.y = stepVertical(vertical, player.position.y, 0.05, groundAt(map, player.position.x, player.position.z)).y;
      server.push({ t, p: { ...player.position } });
    }
    down.flush(t); across.flush(t);
    const held = scenario.keys(t), jump = !!held.jump;
    if (jump && !jumpWas) queuedJump = true;
    jumpWas = jump;
    const input: FeelFrameInput = { forward: held.forward ?? 0, strafe: held.strafe ?? 0, sprint: !!held.sprint, crouch: !!held.crouch, yaw: held.yaw ?? 0, pitch: 0 };
    if (kit.timer && t >= nextInput) { nextInput += 50 + Math.floor(rnd() * 2); upload(t, { type: 'input', ...input, jump: queuedJump }); queuedJump = false; }
    if (t >= nextFrame) {
      // Frames are shown evenly; the script runs up to 3 ms into them.
      const vsync = ++frames * 1000 / fps; nextFrame = vsync + rnd() * 3;
      const at = vsync - 1000 / fps, late = Math.max(at, t);
      const pose = mine.frame(wall(late), kit.timer ? input : { ...input, jump: queuedJump }, kit.timer ? undefined : at);
      if (!kit.timer) queuedJump = false;
      theirs.frame(wall(late), { forward: 0, strafe: 0, sprint: false, crouch: false, yaw: 0, pitch: 0 }, kit.timer ? undefined : at);
      if (pose) local.push({ t: at, p: { ...pose.position } });
      const other = seen.find(p => p.id === 'me');
      if (other) remote.push({ t: at, p: { ...other.position } });
    }
  }
  return { local, remote, server };
}

const span = (frames: Frame[], from: number, to: number) => frames.filter(f => f.t >= from && f.t <= to);
/** Frame-to-frame change of horizontal velocity (m/s): RMS and worst. 0 is perfectly smooth. */
export function velocityJitter(all: Frame[], from: number, to: number): { rms: number; worst: number; mean: number } {
  const f = span(all, from, to), v = f.slice(1).map((b, i) => { const dt = (b.t - f[i].t) / 1000; return { x: (b.p.x - f[i].p.x) / dt, z: (b.p.z - f[i].p.z) / dt }; });
  const jumps = v.slice(1).map((b, i) => Math.hypot(b.x - v[i].x, b.z - v[i].z));
  return { rms: Math.sqrt(jumps.reduce((s, j) => s + j * j, 0) / jumps.length), worst: Math.max(...jumps), mean: v.reduce((s, a) => s + Math.hypot(a.x, a.z), 0) / v.length };
}
/** Furthest the view travels back along `dir` after being furthest forward (m). */
export function pullBack(all: Frame[], from: number, to: number, dir: { x: number; z: number }): number {
  let furthest = -Infinity, worst = 0;
  for (const f of span(all, from, to)) { const d = f.p.x * dir.x + f.p.z * dir.z; furthest = Math.max(furthest, d); worst = Math.max(worst, furthest - d); }
  return worst;
}
/** Largest change of vertical velocity between two frames (m/s). */
export function verticalJolt(all: Frame[], from: number, to: number): number {
  const f = span(all, from, to), v = f.slice(1).map((b, i) => (b.p.y - f[i].p.y) / (b.t - f[i].t) * 1000);
  return Math.max(...v.slice(1).map((b, i) => Math.abs(b - v[i])));
}
