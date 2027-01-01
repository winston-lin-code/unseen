import {
  BIND_CHANNEL_MS, BIND_RANGE, BIND_STAGGER_MS, KINDLE_CHANNEL_MS, LANTERN_BURN_RANGE,
  LONG_DARK_MS, MACHINE_RUN_MS, MACHINE_START_MS, MACHINE_WRECK_MS, MACHINE_WRECKED_MS,
  REVIVE_CHANNEL_MS, snuffChannelMs, SPARK_CHANNEL_MS, TIMER_WIN_LIT_WARDS, WARD_RANGE,
} from '../../shared/features';
import { BATTERY_LANTERN_BONUS_MS, MEDKIT_HEAL, MEDKIT_REACH } from '../../shared/wave3';
import type { PlayerState, RoomSnapshot, Vec3 } from '../../shared/protocol';
import { isBindingHour, isUnveiled, longDarkRemaining, secondsText, type InteractionPrompt } from './hudState';

export interface HuntGuide {
  title: string;
  hint: string;
  target?: { label: string; position: Vec3 };
}

const distance = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);

/** The compass and minimap share one destination. Never use an opponent as a map pin. */
export function huntGuide(room: RoomSnapshot, me: PlayerState, now: number): HuntGuide | undefined {
  if (room.mode !== 'hunt' || !me.alive || me.echo) return;
  const wards = room.wards ?? [];
  const lit = wards.filter(w => w.lit);
  const human = me.role === 'human';
  const binding = isBindingHour(room, now);
  const dark = longDarkRemaining(room, now) > 0;
  const enemy = room.players.find(p => p.role === 'entity' && p.alive);
  const nearest = <T extends { position: Vec3 }>(items: T[]) =>
    items.sort((a,b) => distance(me.position,a.position) - distance(me.position,b.position))[0];
  const lantern = nearest((room.lanterns ?? []).filter(l => l.gutterAt > now));
  const drop = lantern && { label: 'Dropped lantern', position: lantern.position };
  const carrier = room.players.some(p => p.alive && p.lantern);
  if (isUnveiled(enemy, now)) {
    if (!human) return { title: 'Escape the bind', hint: `Stay over ${BIND_RANGE} m from humans until your veil returns` };
    return { title: binding ? 'Bind to win' : 'Bind to stagger it', hint: `Get within ${BIND_RANGE} m · Tap E and stay close` };
  }
  if (!human) {
    if (dark) return { title: 'Keep every ward dark', hint: 'Stop humans from relighting a ward by hand' };
    const ward = nearest(lit);
    if (drop && (!ward || distance(me.position,drop.position) < distance(me.position,ward.position)))
      return { title: 'Snuff the dropped flame', hint: 'Tap E beside the lantern', target: drop };
    if (ward) return {
      title: binding ? 'Snuff a ward to stop the bind' : 'Put out a lit ward',
      hint: me.cling ? 'Press C to drop before using E' : 'Tap E beside the gold diamond · Stay still', target: ward,
    };
    return carrier ? { title: 'Find the flame carrier', hint: 'A carried flame holds off the Long Dark' }
      : { title: 'Guard the dark wards', hint: `Hold the Long Dark for ${secondsText(LONG_DARK_MS)} to win` };
  }
  if (binding) return {
    title: 'Burn through the veil',
    hint: me.lantern ? `Carry the flame within ${LANTERN_BURN_RANGE} m of the Unseen`
      : me.flashlightOn ? 'Hold right-click on the Unseen, then bind' : 'Turn on your light with F, then focus with right-click',
  };
  const unlit = nearest(wards.filter(w => !w.lit));
  if (me.lantern) return { title: 'Light a dark ward', hint: 'Flame held · Tap E at the hollow diamond', target: unlit };
  if (dark) return { title: 'Relight a ward by hand', hint: `Tap E and stay still for ${secondsText(SPARK_CHANNEL_MS)} · No flame needed`, target: unlit };
  const ready = nearest(lit.filter(w => (w.flameReadyAt ?? 0) <= now));
  if (drop && (!ready || distance(me.position,drop.position) < distance(me.position,ready.position)))
    return { title: 'Recover a dropped flame', hint: `Tap E before it goes out · ${Math.ceil((lantern.gutterAt-now)/1000)} s left`, target: drop };
  if (ready) return { title: 'Take a flame from a lit ward', hint: 'Tap E at the gold diamond · It stays lit', target: ready };
  const next = lit.sort((a,b) => (a.flameReadyAt ?? 0) - (b.flameReadyAt ?? 0))[0];
  if (next) return { title: 'Wait for a fresh flame', hint: `Ready in ${Math.ceil((next.flameReadyAt! - now)/1000)} s · Tap E to take it`, target: next };
  if (carrier) return { title: 'Protect the flame carrier', hint: 'Help them reach a dark ward', target: unlit };
  return { title: 'Get to a dark ward', hint: 'Relight it by hand when the Long Dark begins', target: unlit };
}

export function huntClock(role: PlayerState['role']) {
  return role === 'human' ? `Win at 0:00 with ${TIMER_WIN_LIT_WARDS}+ wards lit` : `Win at 0:00 with fewer than ${TIMER_WIN_LIT_WARDS} lit`;
}

export function huntTool(me: PlayerState, room: RoomSnapshot) {
  if (!me.alive || me.role !== 'human' || !me.tool || room.mode !== 'hunt') return '';
  if (me.toolCharges === 0) return me.tool === 'camera' ? 'Camera recharging' : 'No uses left this round';
  switch (me.tool) {
    case 'camera': return 'Photograph the Unseen to mark it and burn its veil';
    case 'scanner': return 'Get its direction and rough distance, even in a blackout';
    case 'medkit': {
      const ally = room.players.find(p => !p.alive && p.role === 'human' && p.downedAt !== undefined && distance(p.position,me.position) <= MEDKIT_REACH);
      if (!room.settings.respawn && ally) return 'Revive a nearby teammate instantly';
      return `Heal up to ${MEDKIT_HEAL} HP${room.settings.respawn ? '' : ' or revive a nearby teammate'}`;
    }
    case 'battery': return `Refill your light · Next dropped flame lasts ${secondsText(BATTERY_LANTERN_BONUS_MS)} longer`;
  }
}

/** Short second line under the crosshair. E starts an action on keydown. */
export function huntInteraction(prompt: InteractionPrompt, me: PlayerState, room: RoomSnapshot, now: number): string {
  if (room.mode !== 'hunt') return '';
  const still = (ms: number) => `Tap once · Stay still for ${secondsText(ms)}`;
  switch (prompt.kind) {
    case 'take': return isBindingHour(room, now) ? `Burn the veil within ${LANTERN_BURN_RANGE} m · No sprint or focus` : 'Carry it to a dark ward · This ward stays lit';
    case 'needFlame': {
      const guide = huntGuide(room, me, now);
      return guide?.target && guide.target.label !== prompt.label
        ? `${guide.title} · ${guide.target.label}` : guide?.hint ?? '';
    }
    case 'place': return still(KINDLE_CHANNEL_MS);
    case 'ward': return still(SPARK_CHANNEL_MS);
    case 'snuff': return still(snuffChannelMs(room.players.filter(p => p.role === 'human').length));
    case 'snuffLantern': return 'Destroy the flame before a human recovers it';
    case 'bind': return `Stay close for ${secondsText(BIND_CHANNEL_MS)} · ${isBindingHour(room,now) ? 'Win if all wards stay lit' : 'Stagger it for ' + secondsText(BIND_STAGGER_MS)}`;
    case 'revive': return still(REVIVE_CHANNEL_MS);
    case 'pickup': return isBindingHour(room, now) ? `Burn its veil within ${LANTERN_BURN_RANGE} m` : 'Carry this flame to a dark ward';
    case 'machine': return `Stay still for ${secondsText(MACHINE_START_MS)} · Runs for ${secondsText(MACHINE_RUN_MS)}`;
    case 'wreck': return `Stay still for ${secondsText(MACHINE_WRECK_MS)} · Disable the light for ${secondsText(MACHINE_WRECKED_MS)}`;
    case 'reactive': return 'Makes noise that other players can hear';
    case 'drop': return 'Drop or throw it to free your hands for other actions';
    case 'grab': return prompt.item === 'bottle' ? 'Throw it to shatter it and make noise' : 'Throw it to make a distraction';
    case 'none':
      if (me.lantern && !me.channel && (me.knockedUntil ?? 0) <= now && !isBindingHour(room, now) && (room.wards ?? []).some(w => w.lit && distance(w.position,me.position) <= WARD_RANGE))
        return 'You have a flame · Find a dark ward';
      return '';
    default: return '';
  }
}
