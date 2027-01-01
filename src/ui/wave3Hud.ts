// Wave-3 HUD: Purge boss bar + ammo, omen banner/chip, tool charges, cling/pounce, knockdown,
// scanner toast, hit marker and instant-camera polaroids. Presentation only: every value comes
// from the server snapshot / events. It owns its own elements and classes (never the ones main.ts
// writes), so it can run after main.ts's HUD update on every snapshot without fighting it.
import type { Role, RoomSnapshot, ServerMessage } from '../../shared/protocol';
import { pulseClass } from './dom';
import { escapeHtml, renderOmenBannerMarkup } from './markup';
import { formatAmmo, knockedRemaining, omenBannerRemaining, ownBlow, resolveAmmoView, resolveBossView, resolveGripView, resolveOmenView, resolveScanToast, resolveToolView, soldiersStanding } from './hudState';

export type ServerEvent = Extract<ServerMessage, { type: 'event' }>;

export interface Wave3Hud {
  /** Call after main.ts's own HUD update, on every snapshot (cheap; safe every frame too). */
  update(snapshot: RoomSnapshot, localId: string, serverNow: number): void;
  /** Call for every server 'event' message (hit marker on own 'shot' hits, 'scan' toast). */
  onEvent(event: ServerEvent, localId: string, localRole?: Role): void;
  /** Call when leaving the room / the HUD is torn down. */
  reset(): void;
}

const SCAN_TOAST_MS = 2800;
const POLAROID_MS = 6000;
const POLAROID_MAX = 2;

function setText(el: HTMLElement | null, text: string) { if (el && el.textContent !== text) el.textContent = text; }
function setHidden(el: HTMLElement | null, hidden: boolean) { if (el && el.classList.contains('hidden') !== hidden) el.classList.toggle('hidden', hidden); }
function setClass(el: Element | null, cls: string, on: boolean) { if (el && el.classList.contains(cls) !== on) el.classList.toggle(cls, on); }
function setWidth(el: HTMLElement | null, fraction: number) {
  if (!el) return;
  const w = `${(Math.max(0, Math.min(1, fraction)) * 100).toFixed(1)}%`;
  if (el.style.width !== w) el.style.width = w;
}

/**
 * `root` is the HUD element (`#hud`) or a getter for it. Elements are looked up on each call, so
 * the HUD may be re-rendered (renderHudMarkup) at any time.
 */
export function createWave3Hud(root: ParentNode | (() => ParentNode | null | undefined)): Wave3Hud {
  const getRoot = typeof root === 'function' ? root : () => root;
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => getRoot()?.querySelector<T>(sel) ?? null;
  let omenShownKey = '';
  let omenTimer: ReturnType<typeof setTimeout> | undefined;
  let scanTimer: ReturnType<typeof setTimeout> | undefined;
  let lastBossHealth: number | undefined;

  function update(snapshot: RoomSnapshot, localId: string, now: number) {
    const local = snapshot.players.find((p) => p.id === localId);
    const playing = snapshot.phase === 'playing';

    // Purge objective: the Unseen's health, top centre, always visible.
    const boss = playing ? resolveBossView(snapshot, localId) : undefined;
    const bossEl = q('#bossBar');
    setHidden(bossEl, !boss);
    if (boss && bossEl) {
      setWidth(q('#bossFill'), boss.fraction);
      setWidth(q('#bossLag'), boss.fraction);
      setText(q('#bossLabel'), boss.label);
      setText(q('#bossValue'), String(Math.ceil(boss.health)));
      setClass(bossEl, 'quiet', boss.self && boss.fraction >= 1);
      const pct = String(Math.round(boss.fraction * 100));
      if (bossEl.getAttribute('aria-valuenow') !== pct) bossEl.setAttribute('aria-valuenow', pct);
      setClass(bossEl, 'critical', boss.critical);
      setClass(bossEl, 'self', boss.self);
      if (lastBossHealth !== undefined && boss.health < lastBossHealth - 0.5) pulseClass(bossEl, 'hurt');
      lastBossHealth = boss.health;
    } else lastBossHealth = undefined;

    const squad = q('#squadCount');
    if (squad) {
      // Purge counts the squad all round; in Hunt it is news only once somebody is down.
      const count = soldiersStanding(snapshot);
      const show = playing && (snapshot.mode === 'purge' || (snapshot.mode === 'hunt' && count.standing < count.total));
      setText(squad, show ? `${count.standing} of ${count.total} ${snapshot.mode === 'purge' ? 'soldiers' : 'humans'} standing` : '');
      setHidden(squad, !show || count.total === 0);
      setClass(squad, 'last', show && count.standing === 1 && count.total > 1);
    }

    // Omen: a big banner for its first ~3.5 s, then a chip with the time left while it lasts.
    const omen = playing ? resolveOmenView(snapshot.omen, now) : undefined;
    const chip = q('#omenChip');
    if (chip) {
      setText(chip, omen ? omen.chip : '');
      setHidden(chip, !omen);
      chip.dataset.kind = omen?.kind ?? '';
      if (omen && chip.title !== omen.line) chip.title = omen.line;
    }
    const banner = q('#omenBanner');
    if (banner && omen && omen.key !== omenShownKey) {
      omenShownKey = omen.key;
      const remaining = omenBannerRemaining(snapshot.omen, now);
      if (remaining > 300) {
        banner.innerHTML = renderOmenBannerMarkup(omen.title, omen.line);
        banner.dataset.kind = omen.kind;
        setHidden(banner, false);
        pulseClass(banner, 'show');
        if (omenTimer) clearTimeout(omenTimer);
        omenTimer = setTimeout(() => q('#omenBanner')?.classList.add('hidden'), remaining);
      }
    }
    if (banner && !omen && !banner.classList.contains('hidden')) banner.classList.add('hidden');

    // Soldier ammo.
    const ammo = playing && local?.alive ? resolveAmmoView(local, now) : undefined;
    const panel = q('#weaponPanel');
    setHidden(panel, !ammo);
    if (ammo && panel) {
      setText(q('#weaponName'), ammo.name);
      setText(q('#ammoMag'), String(ammo.mag));
      setText(q('#ammoReserve'), ammo.reserve === null ? '∞' : String(ammo.reserve));
      panel.setAttribute('aria-label', `${ammo.name}: ${formatAmmo(ammo)}`);
      const cls = `weapon-panel ammo-${ammo.state}${ammo.reloading ? ' reloading' : ''}`;
      if (panel.className !== cls) panel.className = cls;
      setHidden(q('#reloadTrack'), !ammo.reloading);
      if (ammo.reloading) setWidth(q('#reloadFill'), ammo.reloadProgress);
      setText(q('#ammoHint'), ammo.hint);
      setText(q('#weaponSwap'), `Q ⇄ ${ammo.swapTo === 'pistol' ? 'Pistol' : ammo.swapTo === 'shotgun' ? 'Shotgun' : 'Rifle'}`);
    }
    const crosshair = q('.crosshair');
    setClass(crosshair, 'reloading', !!ammo?.reloading);
    setClass(crosshair, 'empty', !!ammo && (ammo.state === 'empty' || ammo.state === 'dry'));

    // Hunt / Sandbox tool keycap (G): name + charges, dimmed when spent. Cooldown ring is main.ts's.
    const toolKey = q('.ability[data-ability="tool"]');
    if (toolKey) {
      const tool = resolveToolView(local, snapshot.mode);
      setText(toolKey.querySelector<HTMLElement>('small'), tool?.key ?? 'Tool');
      const charges = toolKey.querySelector<HTMLElement>('.charges');
      setText(charges, tool ? `×${tool.charges}` : '');
      setHidden(charges, !tool);
      setClass(toolKey, 'depleted', !!tool?.empty);
      const title = tool ? `G · ${tool.name} (${tool.charges} left)` : 'G · Tool';
      if (toolKey.title !== title) toolKey.title = title;
    }

    // The Unseen: cling chip + keycaps.
    const cling = resolveGripView(local);
    const stamina = q('#staminaMeter');
    if (stamina) {
      setHidden(stamina, !playing || local?.role !== 'entity' || !local.alive);
      const chain = local?.motion?.chain;
      setText(q('#staminaLabel'), chain ? `Chain ×${chain}` : 'Stamina');
      const track = q('#staminaFill')?.parentElement;
      const notch = `${cling.cost * 100}%`;
      if (track && track.style.getPropertyValue('--notch') !== notch) track.style.setProperty('--notch', notch);
      setWidth(q('#staminaFill'), cling.stamina);
      setText(q('#staminaValue'), `${Math.round(cling.stamina * 100)}%`);
      setClass(stamina, 'low', cling.low);
      setClass(stamina, 'quiet', cling.stamina >= 0.995);
    }
    const clingChip = q('#clingChip');
    setText(clingChip, cling.text);
    setHidden(clingChip, !cling.clinging || !playing);
    setClass(q('.ability[data-slot="space"]'), 'clinging', cling.clinging);
    // Pipe bombs and trip alarms: how many are left.
    const gadget = q('.ability[data-ability="bomb"],.ability[data-ability="alarm"]');
    if (gadget) {
      const left = local?.gadgets ?? 0, charges = gadget.querySelector<HTMLElement>('.charges');
      setText(charges, `×${left}`); setHidden(charges, false);
      setClass(gadget, 'depleted', left <= 0);
    }

    // Pounced human: knocked down.
    const knocked = playing ? knockedRemaining(local, now) : 0;
    const knock = q('#knockOverlay');
    if (knock) {
      const text = knocked > 0 ? `Back on your feet in ${(Math.ceil(knocked / 100) / 10).toFixed(1)} s` : '';
      if (knock.dataset.text !== text) {
        knock.dataset.text = text;
        knock.innerHTML = text ? `<div class="knock-title">Knocked down</div><div class="knock-text">${escapeHtml(text)}</div>` : '';
      }
      setHidden(knock, !text);
    }

    // Feed channel recolours the existing channel bar.
    setClass(q('#channelBar'), 'kind-feed', local?.channel?.kind === 'feed');
  }

  function onEvent(event: ServerEvent, localId: string, localRole?: Role) {
    const blow = ownBlow(event, localId, localRole);
    if (blow) {
      const marker = q('#hitMarker');
      if (marker) {
        marker.dataset.damage = blow.damage ? String(Math.round(blow.damage)) : '';
        marker.classList.toggle('down', blow.down);
        pulseClass(marker, 'hit');
      }
    }
    if (event.kind === 'scan' && (!event.playerId || event.playerId === localId)) {
      const toast = resolveScanToast(event.bearing, event.band, event.text);
      const el = q('#scanToast');
      if (!el) return;
      el.innerHTML = `<span class="motion-arrow" aria-hidden="true">${escapeHtml(toast.arrow)}</span><span class="motion-text">${escapeHtml(toast.text)}</span>`;
      el.classList.toggle('clear', toast.clear);
      el.dataset.band = toast.band ?? '';
      el.classList.remove('hidden');
      pulseClass(el, 'show');
      if (scanTimer) clearTimeout(scanTimer);
      scanTimer = setTimeout(() => q('#scanToast')?.classList.add('hidden'), SCAN_TOAST_MS);
    }
  }

  function reset() {
    omenShownKey = '';
    lastBossHealth = undefined;
    if (omenTimer) clearTimeout(omenTimer);
    if (scanTimer) clearTimeout(scanTimer);
    omenTimer = scanTimer = undefined;
  }

  return { update, onEvent, reset };
}

/**
 * Slides a tilted instant photo in from the side for ~6 s. `container` is the HUD (its
 * `#polaroidStack` is used) or any element (a stack is created inside it). At most two stay up.
 * Pass a canvas (copied immediately, so it may be reused) or an image URL / data URL.
 */
export function showPolaroid(container: HTMLElement, image: HTMLCanvasElement | string, caption: string, opts: { caught?: boolean; durationMs?: number } = {}): HTMLElement {
  let stack = container.matches('.polaroid-stack') ? container : container.querySelector<HTMLElement>('.polaroid-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.className = 'polaroid-stack';
    stack.setAttribute('aria-live', 'polite');
    container.append(stack);
  }
  let src = '';
  if (typeof image === 'string') src = image;
  else {
    try { src = image.toDataURL('image/jpeg', 0.86); } catch { src = ''; }
  }
  const card = document.createElement('figure');
  const tilt = (stack.children.length % 2 === 0 ? -1 : 1) * (2.5 + Math.random() * 2.5);
  card.className = `polaroid${opts.caught ? ' caught' : ''}`;
  card.style.setProperty('--tilt', `${tilt.toFixed(1)}deg`);
  card.innerHTML = `<div class="polaroid-photo">${src ? `<img alt="" src="${escapeHtml(src)}">` : ''}</div><figcaption>${escapeHtml(caption)}</figcaption>`;
  stack.prepend(card);
  while (stack.children.length > POLAROID_MAX) stack.lastElementChild?.remove();
  const duration = opts.durationMs ?? POLAROID_MS;
  setTimeout(() => card.classList.add('leaving'), Math.max(0, duration - 450));
  setTimeout(() => card.remove(), duration);
  return card;
}
