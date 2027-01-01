/**
 * Fear: how rattled each human looks and sounds, 0..1. The server owns the value.
 *
 * It reads whip-turns and stuttering sprints, strain in the voice (a number the player's own browser
 * works out; optional), being hurt, and being alone or in the dark. Standing with a friend in the
 * light calms you. It never reads how near the Unseen is, so your own heartbeat is not a detector.
 */
import type { PlayerState, Vec3 } from './protocol.js';

/** From here the Unseen can hear the player's heart. */
export const FEAR_SHAKEN = 0.4;
/** From here the Unseen can speak to this player alone, and is told who it is. */
export const FEAR_TERRIFIED = 0.6;
/** Reach of a voice or whisper meant for one terrified player. */
export const PREY_RANGE = 30;
/** No other living human within this distance counts as alone. */
export const ALONE_RANGE = 12;
export const FEAR_SEND_MS = 500;

export type HauntKind = 'apparition' | 'jumpscare';
/** Seconds from the private scare event to the start of the mask's lunge and its sound. */
export const LUNGE_START_SECONDS = 0.13;
export const HAUNT_COOLDOWN_MS = 20000;

/** As with Disturb, walls don't stop a haunting. Choose by bearing, then distance.
 * Both the key prompt and the server use this, so a stale request can't hit a bystander. */
export function hauntTarget(origin: Vec3, yaw: number, players: Iterable<PlayerState>): PlayerState | undefined {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  let best: PlayerState | undefined, score = Math.cos(Math.PI / 12), nearest = Infinity;
  for (const p of players) {
    if (!p.alive || p.role !== 'human') continue;
    const dx = p.position.x - origin.x, dz = p.position.z - origin.z;
    const d = Math.hypot(dx, dz);
    if (d > PREY_RANGE || d < 0.001) continue;
    const aim = (dx * fx + dz * fz) / d;
    if (aim > score || (aim === score && d < nearest)) {
      best = p; score = aim; nearest = d;
    }
  }
  return best;
}

/** Private sensations, including the two powers cast deliberately by the Unseen. */
export type PhantomKind = HauntKind | 'steps' | 'whisper' | 'breath' | 'knock' | 'friend';
export interface PhantomEvent { kind: PhantomKind; position: Vec3; /** 'friend': the teammate it looks like. */ sourceId?: string }

export interface FearState {
  level: number;
  /** Highest level this round (shown after it). */
  peak: number;
  panic: number;
  voice: number;
  voiceAt: number;
  shock: number;
  yaw?: number;
  inputAt: number;
  swing: number;
  swingDir: number;
  whipDir: number;
  whipAt: number;
  sprint: boolean;
  sprintAt: number;
  phantomAt: number;
}

export function createFear(): FearState {
  return { level: 0, peak: 0, panic: 0, voice: 0, voiceAt: 0, shock: 0, inputAt: 0, swing: 0, swingDir: 0, whipDir: 0, whipAt: -Infinity, sprint: false, sprintAt: -Infinity, phantomAt: 0 };
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
/** A turn counts while it is at least this fast (rad/s) and as a whip-turn once it covers this much (rad). */
const FAST_TURN = 3, WHIP = 0.9;
const WHIP_MEMORY_MS = 1500;

/** One movement input. Calm looking around costs nothing; snapping back and forth does. */
export function noteInput(state: FearState, yaw: number, sprint: boolean, now: number): void {
  const dt = Math.max(0.02, (now - state.inputAt) / 1000);
  const turn = state.yaw === undefined || dt > 0.5 ? 0 : Math.atan2(Math.sin(yaw - state.yaw), Math.cos(yaw - state.yaw));
  state.yaw = yaw; state.inputAt = now;
  const dir = Math.abs(turn) / dt >= FAST_TURN ? Math.sign(turn) : 0;
  if (dir !== state.swingDir) { state.swing = 0; state.swingDir = dir; }
  if (dir) {
    const before = state.swing;
    state.swing += Math.abs(turn);
    if (before < WHIP && state.swing >= WHIP) {
      if (state.whipDir === -dir && now - state.whipAt < WHIP_MEMORY_MS) state.panic = clamp01(state.panic + 0.26);
      state.whipDir = dir; state.whipAt = now;
    }
  }
  if (sprint && !state.sprint) {
    if (now - state.sprintAt < 1500) state.panic = clamp01(state.panic + 0.08);
    state.sprintAt = now;
  }
  state.sprint = sprint;
}

export function noteVoice(state: FearState, level: number, now: number): void { state.voice = clamp01(level); state.voiceAt = now; }
export function noteShock(state: FearState, amount: number): void { state.shock = clamp01(state.shock + amount); }

export function stepFear(state: FearState, dt: number, now: number, ctx: { alone: boolean; dark: boolean }): number {
  state.panic = clamp01(state.panic - 0.09 * dt);
  state.shock = clamp01(state.shock - 0.06 * dt);
  if (now - state.voiceAt > 1500) state.voice = clamp01(state.voice - 0.4 * dt);
  const target = clamp01(0.6 * state.panic + 0.5 * state.voice + 0.5 * state.shock + (ctx.alone ? 0.18 : 0) + (ctx.dark ? 0.17 : 0));
  const calming = ctx.alone || ctx.dark ? 0.07 : 0.16;
  state.level = target > state.level ? Math.min(target, state.level + 0.45 * dt) : Math.max(target, state.level - calming * dt);
  state.peak = Math.max(state.peak, state.level);
  return state.level;
}

/** Is a phantom due? Frightened players get them every 16-38 s, never the moment they get scared. */
export function phantomDue(state: FearState, now: number, random: () => number): boolean {
  if (state.level < 0.5) { state.phantomAt = 0; return false; }
  if (!state.phantomAt) { state.phantomAt = now + 4000 + 5000 * random(); return false; }
  if (now < state.phantomAt) return false;
  state.phantomAt = now + (38000 - 22000 * clamp01((state.level - 0.5) * 2)) * (0.8 + 0.4 * random());
  return true;
}
