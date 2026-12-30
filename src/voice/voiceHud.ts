/** Draws the player's own microphone and, for the Unseen, everything about its stolen voices. */
import type { AbilityName, MapId, PlayerState, RoomSnapshot, Vec3 } from '../../shared/protocol';
import { pointInBounds } from '../../shared/maps/mapRules';
import { getMap } from '../../shared/maps/registry';
import { mimicTargetFromAim } from '../../shared/voiceProtocol';
import { pulseClass } from '../ui/dom';
import { isUnveiled } from '../ui/hudState';
import { icon } from '../ui/icons';
import type { MimicRefusalCode, VoiceClient } from './VoiceClient';
import { inEarshot, mimicCard, mimicKeyLabel, nextVoice, type MimicNews, type MimicRefusal, type NextVoice } from './mimicView';
import { drawMicMeter, micView } from './ui';

export interface VoiceHudHost {
  world: { setMimicMarker(position: Vec3 | undefined, level?: number): void; playGesture(gesture: 'whisper'): void };
  audio: { mimicCue(phase: 'stolen' | 'start' | 'end'): void };
}
export interface VoiceHudFrame { snapshot: RoomSnapshot; local: PlayerState | undefined; serverNow: number; /** The one terrified human who alone would hear it. */ listener?: PlayerState }

const NEWS_MS = { stolen: 3500, done: 2200, refused: 2200 } as const;
/** Several people talking in turn push each other out of the three slots: that is not news every time. */
const STOLEN_AGAIN_MS = 30_000;
const REFUSALS: Partial<Record<MimicRefusalCode, MimicRefusal>> = { 'mimic-disabled': 'disabled', 'mimic-consent': 'consent', 'mimic-cooldown': 'recovering', 'not-allowed': 'unveiled' };

/** Eight metres ahead, or as far as the map goes that way. */
export function mimicSpot(mapId: MapId, position: Vec3, yaw: number): Vec3 {
  const map = getMap(mapId);
  for (let reach = 8; reach > 0; reach--) {
    const spot = mimicTargetFromAim(position, yaw, reach);
    if (pointInBounds(map, spot.x, spot.z)) return spot;
  }
  return { ...position };
}

export function createVoiceHud(hud: HTMLElement, voice: VoiceClient, { world, audio }: VoiceHudHost) {
  let news: MimicNews | undefined, newsUntil = 0;
  let frame: VoiceHudFrame | undefined;
  /** Everyone who was near the playing voice at any moment of it. */
  const heard = new Set<string>();
  const announced = new Map<string, number>();
  const nameOf = (id: string | undefined) => id && (frame?.snapshot.players.find(p => p.id === id)?.name ?? 'one human');
  const say = (item: Exclude<MimicNews, { kind: 'live' }>) => { news = item; newsUntil = performance.now() + NEWS_MS[item.kind]; };
  const secondsTo = (at: number) => Math.max(0, Math.ceil((at - (frame?.serverNow ?? at)) / 1000));

  voice.onMimic(event => {
    if (event.kind === 'stolen') {
      const last = announced.get(event.sourceId) ?? -Infinity, now = performance.now();
      announced.set(event.sourceId, now);
      if (now - last < STOLEN_AGAIN_MS || voice.getMimic()) return;
      say({ kind: 'stolen', name: event.name });
      audio.mimicCue('stolen');
      pulseClass(hud.querySelector('.ability[data-ability="whisper"]'), 'ready');
    } else if (event.kind === 'start') {
      heard.clear(); news = undefined;
      audio.mimicCue('start');
      world.playGesture('whisper');
    } else if (event.kind === 'end') {
      say({ kind: 'done', name: event.name, onlyFor: nameOf(event.onlyFor), heard: heard.size, cut: event.cut });
      audio.mimicCue('end');
    } else {
      const stolen = voice.getStolenVoices().find(v => v.sourceId === event.sourceId);
      const reason = event.code === 'mimic-range' ? event.targeted ? 'listener' : 'range' : REFUSALS[event.code];
      if (reason) say({ kind: 'refused', reason, name: stolen?.name, seconds: stolen && secondsTo(stolen.readyAt) });
    }
  });

  const next = (f: VoiceHudFrame): NextVoice | undefined => nextVoice(voice.getStolenVoices(), f.listener?.id, f.serverNow, voice.getMimic()?.until);

  function drawCard() {
    const chip = hud.querySelector<HTMLElement>('#mimicChip');
    if (!chip) return;
    const playing = voice.getMimic();
    const item: MimicNews | undefined = playing ? { kind: 'live', name: playing.name, onlyFor: nameOf(playing.onlyFor), heard: heard.size } : news;
    chip.classList.toggle('hidden', !item);
    if (!item) return;
    const card = mimicCard(item);
    for (const tone of ['news', 'live', 'done', 'off']) chip.classList.toggle(tone, tone === card.tone);
    for (const [selector, text] of [['#mimicTitle', card.title], ['#mimicDetail', card.detail]]) {
      const el = chip.querySelector(selector);
      if (el && el.textContent !== text) el.textContent = text;
    }
    if (!playing || !frame) return;
    const part = (frame.serverNow - playing.startedAt) / Math.max(1, playing.until - playing.startedAt);
    chip.querySelector<HTMLElement>('#mimicProgress')!.style.width = `${Math.round(100 * Math.max(0, Math.min(1, part)))}%`;
    drawMicMeter(chip, playing.level);
  }

  function drawKey(f: VoiceHudFrame) {
    const key = hud.querySelector<HTMLElement>('.ability[data-ability="whisper"]');
    if (!key) return;
    const use = next(f), label = mimicKeyLabel(use), small = key.querySelector('small')!;
    if (small.textContent !== label) {
      small.textContent = label;
      key.querySelector('.ability-icon')!.innerHTML = icon(use ? 'mimic' : 'whisper');
    }
    key.classList.toggle('standby', !!use && isUnveiled(f.local, f.serverNow));
  }

  return {
    /** Every frame, after the voice client's own update. */
    update(f: VoiceHudFrame) {
      frame = f;
      const mic = f.local && micView(voice.getUiState(), f.local, f.snapshot.phase), level = voice.getMicLevel();
      if (mic) for (const meter of document.querySelectorAll<HTMLElement>('.mic')) {
        if (meter.dataset.tone !== mic.tone) { meter.dataset.tone = mic.tone; meter.querySelector('.mic-icon')!.innerHTML = icon(mic.tone === 'deaf' || mic.tone === 'lost' ? 'micOff' : 'mic'); }
        const text = meter.querySelector('.mic-text');
        if (text && text.textContent !== mic.text) text.textContent = mic.text;
        drawMicMeter(meter, level);
      }
      const unseen = f.snapshot.phase === 'playing' && f.local?.role === 'entity';
      if (!unseen) { news = undefined; announced.clear(); world.setMimicMarker(undefined); return; }
      if (news && performance.now() > newsUntil) news = undefined;
      const playing = voice.getMimic();
      if (playing?.position && !playing.onlyFor) for (const id of inEarshot(f.snapshot.players, playing.position)) heard.add(id);
      world.setMimicMarker(playing?.position, playing?.level);
      drawCard();
      drawKey(f);
    },
    /** Key 2. False when there is no stolen voice, so the key whispers instead. */
    speak(f: VoiceHudFrame, yaw: number): boolean {
      frame = f;
      const me = f.local, use = next(f);
      if (!me) return false;
      if (!use) { say({ kind: 'refused', reason: 'none', seconds: secondsTo(me.cooldowns?.whisper ?? 0) }); return false; }
      if (voice.getMimic()) return true;
      if (isUnveiled(me, f.serverNow)) say({ kind: 'refused', reason: 'unveiled' });
      else if (use.readyAt > f.serverNow) say({ kind: 'refused', reason: 'recovering', name: use.voice.name, seconds: secondsTo(use.readyAt) });
      else voice.mimic(use.voice.slot, mimicSpot(f.snapshot.mapId, me.position, yaw), f.listener?.id);
      return true;
    },
    /** The Mimic key counts down whatever it would use next: a stolen voice, or the whisper. */
    readyAt(ability: AbilityName, cooldown: number | undefined): number | undefined {
      if (ability !== 'whisper' || !frame) return cooldown;
      const use = next(frame);
      return use ? use.readyAt : cooldown;
    },
  };
}
