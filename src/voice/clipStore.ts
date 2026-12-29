/**
 * In-memory store of "stolen voices" held by the Unseen's browser. Never uploaded or persisted.
 * At most MIMIC_SLOTS clips, at most one per human (a newer clip of the same human replaces it in
 * place; a new human replaces the oldest slot). `reconcile()` applies every purge trigger.
 */
import { MIMIC_SLOTS } from '../../shared/voiceProtocol';

export interface StolenVoice {
  slot: number;
  sourceId: string;
  name: string;
  samples: Float32Array;
  sampleRate: number;
  capturedAt: number;
  /** Server-clock ms when this clip may be replayed again (0 = ready). */
  readyAt: number;
}
export interface StolenVoiceInfo { slot: number; sourceId: string; name: string; durationMs: number; capturedAt: number; readyAt: number }

export type PurgeReason = 'round-end' | 'room-leave' | 'role-change' | 'source-left' | 'consent-revoked' | 'mimic-disabled' | 'dispose';

export interface ReconcileInput {
  localRole: 'human' | 'entity' | undefined;
  phase: 'lobby' | 'playing';
  /** Changes whenever a new round starts (e.g. `${phase}:${roundEndsAt}`). */
  roundKey: string;
  mimicEnabled: boolean;
  /** Player ids currently in the room. */
  presentIds: ReadonlySet<string>;
  /** Ids that currently consent to being mimicked (server roster). */
  consentingIds: ReadonlySet<string>;
}

export class StolenVoiceStore {
  private slots: (StolenVoice | undefined)[] = new Array(MIMIC_SLOTS).fill(undefined);
  private lastRole: ReconcileInput['localRole'];
  private lastRoundKey?: string;
  private lastPhase?: ReconcileInput['phase'];
  /** Last purge reasons (diagnostics / tests). */
  readonly purges: PurgeReason[] = [];

  put(sourceId: string, name: string, samples: Float32Array, sampleRate: number, now: number): number {
    let slot = this.slots.findIndex(c => c?.sourceId === sourceId);
    const keepReady = slot >= 0 ? this.slots[slot]!.readyAt : 0;
    if (slot < 0) slot = this.slots.findIndex(c => !c);
    if (slot < 0) {
      slot = 0;
      for (let i = 1; i < this.slots.length; i++) if (this.slots[i]!.capturedAt < this.slots[slot]!.capturedAt) slot = i;
    }
    this.slots[slot] = { slot, sourceId, name, samples, sampleRate, capturedAt: now, readyAt: keepReady };
    return slot;
  }

  get(slot: number): StolenVoice | undefined { return this.slots[slot]; }
  setReadyAt(sourceId: string, readyAt: number) { for (const c of this.slots) if (c?.sourceId === sourceId) c.readyAt = readyAt; }
  list(): StolenVoiceInfo[] {
    return this.slots.filter((c): c is StolenVoice => !!c).map(c => ({
      slot: c.slot, sourceId: c.sourceId, name: c.name, durationMs: Math.round(c.samples.length / c.sampleRate * 1000), capturedAt: c.capturedAt, readyAt: c.readyAt,
    }));
  }
  get size(): number { return this.slots.filter(Boolean).length; }

  purgeAll(reason: PurgeReason) {
    if (this.size) this.purges.push(reason);
    for (const c of this.slots) c?.samples.fill(0);
    this.slots = new Array(MIMIC_SLOTS).fill(undefined);
  }
  purgeSource(sourceId: string, reason: PurgeReason) {
    this.slots = this.slots.map(c => {
      if (c?.sourceId !== sourceId) return c;
      c.samples.fill(0);
      this.purges.push(reason);
      return undefined;
    });
  }

  /** Apply every purge trigger for the current room state. */
  reconcile(input: ReconcileInput) {
    const roleChanged = this.lastRole !== undefined && input.localRole !== this.lastRole;
    const roundEnded = this.lastPhase === 'playing' && input.phase !== 'playing';
    const roundChanged = this.lastRoundKey !== undefined && input.roundKey !== this.lastRoundKey;
    this.lastRole = input.localRole;
    this.lastPhase = input.phase;
    this.lastRoundKey = input.roundKey;
    if (roleChanged || input.localRole !== 'entity') return this.purgeAll('role-change');
    if (roundEnded || roundChanged) return this.purgeAll('round-end');
    if (!input.mimicEnabled) return this.purgeAll('mimic-disabled');
    for (const c of [...this.slots]) {
      if (!c) continue;
      if (!input.presentIds.has(c.sourceId)) this.purgeSource(c.sourceId, 'source-left');
      else if (!input.consentingIds.has(c.sourceId)) this.purgeSource(c.sourceId, 'consent-revoked');
    }
  }

  /** Forget reconcile history (new room). */
  resetHistory() { this.lastRole = undefined; this.lastRoundKey = undefined; this.lastPhase = undefined; }
}
