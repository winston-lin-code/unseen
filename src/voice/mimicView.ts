/**
 * What the Unseen is told about its stolen voices: which one key 2 will use, when it is ready, what is
 * playing and who can hear it, and why it cannot. Pure, and only ever shown to the Unseen.
 */
import { VOICE_ENTITY_RANGE, VOICE_HUMAN_RANGE, horizontalDistance, voiceClass, type Flat, type VoicePlayerLike } from '../../shared/voiceProtocol';
import type { StolenVoiceInfo } from './clipStore';

type Voice = Pick<StolenVoiceInfo, 'slot' | 'sourceId' | 'name' | 'capturedAt' | 'readyAt'>;
export interface NextVoice { voice: Voice; /** Server clock; at or before now = ready. */ readyAt: number }

/**
 * The voice key 2 will use: the newest one that is ready, else the first to recover. For a lone listener a
 * friend's voice comes first, because it frightens more than your own. `busyUntil`: one voice at a time.
 */
export function nextVoice(voices: readonly Voice[], listenerId: string | undefined, now: number, busyUntil = 0): NextVoice | undefined {
  const order = [...voices].sort((a, b) => Number(a.sourceId === listenerId) - Number(b.sourceId === listenerId) || b.capturedAt - a.capturedAt);
  const voice = order.find(v => v.readyAt <= now) ?? order.sort((a, b) => a.readyAt - b.readyAt)[0];
  return voice && { voice, readyAt: Math.max(voice.readyAt, busyUntil) };
}

/** What the Mimic key is called right now. */
export const mimicKeyLabel = (next: NextVoice | undefined): string => next ? `As ${next.voice.name}` : 'Whisper';

/** Living humans close enough for a voice at `position` to reach them, walls or not. */
export function inEarshot(players: readonly VoicePlayerLike[], position: Flat): string[] {
  return players.filter(p => p.alive && voiceClass(p) === 'human' && horizontalDistance(p.position, position) < VOICE_HUMAN_RANGE).map(p => p.id);
}

export type MimicRefusal = 'none' | 'recovering' | 'unveiled' | 'range' | 'listener' | 'consent' | 'disabled';
export type MimicNews =
  | { kind: 'stolen'; name: string }
  | { kind: 'live'; name: string; onlyFor?: string; heard: number }
  | { kind: 'done'; name: string; onlyFor?: string; heard: number; cut: boolean }
  /** `seconds`: until that voice (or, with none, the whisper) is ready again. */
  | { kind: 'refused'; reason: MimicRefusal; name?: string; seconds?: number };
export interface MimicCard { tone: 'news' | 'live' | 'done' | 'off'; title: string; detail: string }

const near = (n: number) => n === 0 ? 'nobody' : n === 1 ? '1 human' : `${n} humans`;

export function mimicCard(news: MimicNews): MimicCard {
  switch (news.kind) {
    case 'stolen': return { tone: 'news', title: `You have ${news.name}'s voice`, detail: '2: speak with it where you aim' };
    case 'live': return { tone: 'live', title: `Speaking as ${news.name}`, detail: news.onlyFor ? `Only ${news.onlyFor} hears it` : `Heard where you aimed \u00b7 ${near(news.heard)} in earshot` };
    case 'done': return {
      tone: 'done', title: news.cut ? `${news.name}'s voice was cut short` : `${news.name}'s voice has finished`,
      detail: news.onlyFor ? `Only for ${news.onlyFor}` : `${near(news.heard)[0].toUpperCase()}${near(news.heard).slice(1)} in earshot`,
    };
    case 'refused': return { tone: 'off', ...refusal(news) };
  }
}

function refusal({ reason, name, seconds = 0 }: Extract<MimicNews, { kind: 'refused' }>): Pick<MimicCard, 'title' | 'detail'> {
  switch (reason) {
    case 'none': return { title: seconds > 0 ? 'No voice yet' : 'No voice yet: you whisper', detail: seconds > 0 ? `Whisper ready in ${seconds} s` : `Get within ${VOICE_ENTITY_RANGE} m of someone talking` };
    case 'recovering': return { title: `${name ?? 'That'}${name ? '\'s' : ''} voice is recovering`, detail: seconds > 0 ? `Ready in ${seconds} s` : 'Try again in a moment' };
    case 'unveiled': return { title: 'You are unveiled', detail: 'No stolen voices until your veil is back' };
    case 'range': return { title: 'Too far', detail: 'Turn away from the edge of the map' };
    case 'listener': return { title: 'They cannot hear only you', detail: 'Too far away, or no longer terrified' };
    case 'consent': return { title: 'That voice is gone', detail: 'Its owner left or took it back' };
    case 'disabled': return { title: 'Mimic is off', detail: 'The host turned it off for this room' };
  }
}
