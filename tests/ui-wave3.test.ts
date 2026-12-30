import { describe, expect, it } from 'vitest';
import type { PlayerState, RoomSnapshot } from '../shared/protocol';
import { BIND_RANGE, LONG_DARK_MS, TIMER_WIN_LIT_WARDS } from '../shared/features';
import { BATTERY_LANTERN_BONUS_MS, CAMERA_RECHARGE_MS, MEDKIT_HEAL, OMEN_COPY, TOOL_CHARGES, WEAPONS } from '../shared/wave3';
import { getMap } from '../shared/maps/registry';
import { resolveSpaceAction, shouldBlockBrowserKey } from '../src/clientInput';
import { getRoleBrief, getAbilityKeys, getControlEntries, getDownMessage, getObjectiveShortText, getObjectiveText, getRoleCopy, renderHudMarkup, renderInteractionPrompt, renderLoadoutMarkup, renderRoomLobbyMarkup } from '../src/ui/markup';
import { clingReady, entityStateText, isFeedWorthy, resolveKeycaps, resolvePhaseBanner, secondsText, abilityForKey, channelLabel, formatAmmo, isOwnHit, ownBlow, isRevivable, knockedRemaining, loadoutLabel, omenBannerRemaining, photoCaption, resolveAmmoView, resolveBossView, resolveClingView, resolveInteractionPrompt, resolveOmenView, resolveScanToast, resolveToolView, roleDisplayName, soldiersStanding, TOOL_COPY } from '../src/ui/hudState';

function mk(id: string, role: 'human' | 'entity', extra: Partial<PlayerState> = {}): PlayerState {
  return { id, name: id.toUpperCase(), role, position: { x: 0, y: 0, z: 0 }, rotation: 0, health: 100, alive: true, crouching: false, revealUntil: 0, markedUntil: 0, stunHits: 0, ready: false, lastInputAt: 0, ...extra };
}
function snap(mode: RoomSnapshot['mode'], players: PlayerState[], extra: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return { roomCode: 'AB12CD', mode, phase: 'lobby', hostId: 'me', roundEndsAt: 0, serverTime: 0, players, props: [], noises: [], settings: { roundLength: 480000, humanHealth: 100, respawn: false, friendlyFire: false }, mapId: 'research-facility', ...extra };
}
const soldier = (extra: Partial<PlayerState['weapon']> = {}, p: Partial<PlayerState> = {}) => mk('me', 'human', { primary: 'rifle', weapon: { primary: 'rifle', equipped: 'rifle', ammo: { rifle: { mag: 30, reserve: 90 }, pistol: { mag: 12, reserve: null as unknown as number } }, ...extra }, ...p });

describe('Purge ammo counter', () => {
  it('shows mag / reserve and ∞ for the pistol (Infinity arrives as null)', () => {
    const v = resolveAmmoView(soldier(), 0)!;
    expect(v).toMatchObject({ weapon: 'rifle', name: 'Rifle', mag: 30, magSize: WEAPONS.rifle.magazine, reserve: 90, state: 'ok', hint: '', swapTo: 'pistol' });
    expect(formatAmmo(v)).toBe('30 / 90');
    const pistol = resolveAmmoView(soldier({ equipped: 'pistol' }), 0)!;
    expect(formatAmmo(pistol)).toBe('12 / ∞');
    expect(pistol.swapTo).toBe('rifle');
    expect(resolveAmmoView(mk('x', 'human'), 0)).toBeUndefined();
  });

  it('warns when low, empty or dry, and tracks reload progress', () => {
    expect(resolveAmmoView(soldier({ ammo: { rifle: { mag: 5, reserve: 90 } } }), 0)!.state).toBe('low');
    expect(resolveAmmoView(soldier({ ammo: { rifle: { mag: 0, reserve: 90 } } }), 0)!).toMatchObject({ state: 'empty', hint: 'EMPTY · R to reload' });
    expect(resolveAmmoView(soldier({ ammo: { rifle: { mag: 0, reserve: 0 } } }), 0)!).toMatchObject({ state: 'dry', hint: 'OUT OF AMMO · Q Pistol' });
    const r = resolveAmmoView(soldier({ ammo: { rifle: { mag: 0, reserve: 60 } }, reloadUntil: 1050 + WEAPONS.rifle.reloadMs / 2 }), 1050)!;
    expect(r.reloading).toBe(true);
    expect(r.reloadProgress).toBeCloseTo(0.5);
    expect(r.hint).toBe('Reloading…');
    expect(resolveAmmoView(soldier({ reloadUntil: 10 }), 20)!.reloading).toBe(false);
  });
});

describe('Purge objective, boss bar and squad', () => {
  const entity = mk('u', 'entity', { health: 200, maxHealth: 800 });
  it('shows the Unseen health for everyone in Purge only', () => {
    expect(resolveBossView(snap('purge', [entity, mk('me', 'human')]), 'me')).toMatchObject({ fraction: 0.25, self: false, label: 'The Unseen', critical: true });
    expect(resolveBossView(snap('purge', [entity]), 'u')).toMatchObject({ self: true, label: 'Your health' });
    expect(resolveBossView(snap('hunt', [entity]), 'me')).toBeUndefined();
    expect(resolveBossView(snap('purge', [mk('u', 'entity', { health: 500 })]), 'me')!.fraction).toBe(1);
  });
  it('counts soldiers standing', () => {
    expect(soldiersStanding(snap('purge', [entity, mk('a', 'human'), mk('b', 'human', { alive: false })]))).toEqual({ standing: 1, total: 2 });
  });
  it('states Purge objectives, role names and down text', () => {
    expect(getObjectiveText('purge', 'human', false)).toMatch(/Kill the Unseen/);
    expect(getObjectiveText('purge', 'entity', false)).toMatch(/Down every soldier, or survive until time-out\. Feed on the downed/);
    expect(getObjectiveShortText('purge', 'human')).toMatch(/Kill the Unseen/);
    expect(getRoleCopy('human', 'purge').name).toBe('Soldier');
    expect(getRoleCopy('human', 'hunt').name).toBe('Human');
    expect(roleDisplayName('human', 'purge')).toBe('Soldier');
    expect(getDownMessage('purge', false, { revivable: true })).toMatch(/feeds on you/);
    expect(isRevivable(mk('me', 'human', { alive: false, downedAt: 1 }), { mode: 'purge', players: [mk('me', 'human'), mk('b', 'human')] })).toBe(true);
  });
  it('prompts the Unseen to feed and soldiers to revive, never to bind', () => {
    const me = mk('me', 'entity');
    const downed = mk('d', 'human', { alive: false, downedAt: 1, position: { x: 1, y: 0, z: 0 } });
    expect(resolveInteractionPrompt(me, { mode: 'purge', players: [me, downed], props: [], wards: [] }, 'me')).toEqual({ kind: 'feed', targetId: 'd', name: 'D' });
    expect(resolveInteractionPrompt(me, { mode: 'hunt', players: [me, downed], props: [], wards: [] }, 'me').kind).toBe('none');
    expect(renderInteractionPrompt({ kind: 'feed', targetId: 'd', name: '<D>' })).toContain('Feed on <strong>&lt;D&gt;</strong>');
    const s = mk('me', 'human');
    const unveiled = mk('u', 'entity', { unveiledUntil: 9e9, position: { x: 1, y: 0, z: 0 } });
    expect(resolveInteractionPrompt(s, { mode: 'purge', players: [s, unveiled], props: [], wards: [] }, 'me', 0).kind).toBe('none');
    const feeder = mk('u', 'entity', { channel: { kind: 'feed', targetId: 'd', startedAt: 0, endsAt: 3000 } });
    expect(channelLabel(feeder, { players: [feeder, downed] })).toBe('Feeding on D… stay close');
  });
});

describe('Wave-3 controls and keycaps', () => {
  it('keeps the legacy keycaps without a context', () => {
    expect(getAbilityKeys('entity').map((a) => a.key)).toEqual(['1', '2', '3', 'F', 'Q', 'R', 'E']);
    expect(getAbilityKeys('human').map((a) => a.key)).toEqual(['RMB', 'R', 'F', 'Q', 'E']);
  });
  it('adds cling/pounce, the G tool and the soldier kit with a mode', () => {
    expect(getAbilityKeys('entity', false, { mode: 'hunt' }).map((a) => a.ability ?? a.key)).toEqual(['attack', 'cling', 'E', 'blackout', 'decoy', 'reveal', 'whisper', 'disturb']);
    expect(getAbilityKeys('entity', false, { mode: 'purge' }).find((a) => a.key === 'E')?.label).toBe('Feed');
    expect(getAbilityKeys('human', false, { mode: 'hunt', tool: 'scanner' }).find((a) => a.key === 'G')).toMatchObject({ ability: 'tool', label: TOOL_COPY.scanner.key });
    expect(getAbilityKeys('human', false, { mode: 'purge' }).map((a) => a.key)).toEqual(['Click', 'R', 'E', 'Q', 'F', 'V']);
    expect(getAbilityKeys('human', true, { mode: 'hunt' }).map((a) => a.ability)).toEqual(['ping']);
  });
  it('documents every bound key per role and mode', () => {
    const keys = (r: 'human' | 'entity', mode: 'hunt' | 'purge') => getControlEntries(r, { mode }).map((c) => c.keys.join('+'));
    for (const k of ['Click', 'R', 'Q', 'F', 'E', 'V', 'Space', 'Shift', 'C', 'Enter', 'H', 'Esc'])expect(keys('human', 'purge')).toContain(k);
    expect(keys('human', 'purge')).not.toContain('Right-click');
    expect(keys('human', 'hunt')).toContain('G');
    expect(getControlEntries('entity', { mode: 'hunt' }).find((c) => c.keys[0] === 'Space')?.action).toMatch(/cling/);
    expect(getControlEntries('entity', { mode: 'hunt' }).some((c) => /pounce/.test(c.action))).toBe(true);
    expect(getControlEntries('entity', { mode: 'purge' }).find((c) => c.keys[0] === 'E')?.action).toMatch(/feed/);
    expect(getControlEntries('human', { mode: 'purge' }).find((c) => c.keys[0] === 'R')?.action).toBe('Reload');
    expect(abilityForKey('human', 'G')).toBe('tool');
    expect(abilityForKey('human', 'R', 'purge')).toBe('reload');
    expect(abilityForKey('entity', 'Space')).toBe('cling');
  });
  it('renders the Purge HUD with boss bar, ammo, soldier crosshair and no flares', () => {
    const html = renderHudMarkup({ roomCode: 'AB12CD', mode: 'purge', mapName: 'x', role: 'human', isHost: false, respawn: false, controlsCollapsed: false, pointerLocked: true });
    for (const id of ['bossBar', 'bossFill', 'squadCount', 'omenChip', 'omenBanner', 'weaponPanel', 'ammoMag', 'ammoReserve', 'reloadFill', 'hitMarker', 'polaroidStack', 'knockOverlay', 'scanToast', 'chatInput', 'healthFill', 'batteryMeter'])expect(html).toContain(`id="${id}"`);
    expect(html).toContain('crosshair soldier');
    expect(html).not.toContain('id="flareMeter"');
    expect(html).toContain('>Soldier<');
    expect(html).toContain('Unseen alive at time-out');
    const hunt = renderHudMarkup({ roomCode: 'AB12CD', mode: 'hunt', mapName: 'x', role: 'human', isHost: false, respawn: false, controlsCollapsed: false, pointerLocked: false, tool: 'camera' });
    expect(hunt).toContain('data-ability="tool"');
    expect(hunt).toContain('class="charges hidden"');
    expect(hunt).not.toContain('id="weaponPanel"');
    const entity = renderHudMarkup({ roomCode: 'AB12CD', mode: 'hunt', mapName: 'x', role: 'entity', isHost: false, respawn: false, controlsCollapsed: false, pointerLocked: false });
    expect(entity).toContain('data-ability="cling"');
    expect(entity).toContain('id="clingChip"');
  });
  it('puts everything that needs the cursor on one pause card, once', () => {
    for (const role of ['human', 'entity'] as const) for (const mode of ['hunt', 'purge', 'sandbox'] as const) {
      const html = renderHudMarkup({ roomCode: 'AB12CD', mode, mapName: 'Hollow Lane', role, isHost: true, respawn: false, controlsCollapsed: true, pointerLocked: false });
      const card = html.slice(html.indexOf('id="pointerHint"'), html.indexOf('hud-bl'));
      for (const id of ['gameObjective', 'resume', 'controlsPanel', 'settingsSlot', 'endRound', 'leaveRoom']) expect(card).toContain(`id="${id}"`);
      expect(card).toContain('Room AB12CD');
      const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
      expect(new Set(ids).size).toBe(ids.length);
      // The human sees its veil with the round (top centre); the Unseen's own sits with its vitals.
      expect(html.indexOf('id="veilMeter"') < html.indexOf('hud-tl')).toBe(role === 'human');
    }
  });
});

describe('Lobby: Purge mode and loadout', () => {
  it('offers Purge with a description and a tool picker in Hunt', () => {
    const html = renderRoomLobbyMarkup({ snapshot: snap('hunt', [mk('me', 'human', { tool: 'medkit' }), mk('g', 'entity')]), localId: 'me' });
    expect(html).toContain('<option value="purge">Purge — soldiers vs a killable Unseen</option>');
    for (const t of ['camera', 'scanner', 'medkit', 'battery'])expect(html).toContain(`data-loadout="tool" data-value="${t}"`);
    expect(html).toMatch(/data-value="medkit" aria-pressed="true"/);
    expect(html).toMatch(/data-value="camera" aria-pressed="false"/);
    expect(html).toContain(`${TOOL_CHARGES.scanner} scans`);
    expect(html).toContain('class="loadout-tag" title="Loadout">Med kit<');
  });
  it('shows weapon cards and soldier names in Purge', () => {
    const html = renderRoomLobbyMarkup({ snapshot: snap('purge', [mk('me', 'human', { primary: 'shotgun' }), mk('g', 'entity')]), localId: 'me' });
    expect(html).toContain('THE PURGE');
    expect(html).toMatch(/data-loadout="primary" data-value="shotgun" aria-pressed="true"/);
    expect(html).toContain('data-loadout="primary" data-value="rifle"');
    expect(html).not.toContain('data-value="pistol"');
    expect(html).toContain('pistol always carried');
    expect(html).toContain('>Soldier</button>');
    expect(renderRoomLobbyMarkup({ snapshot: snap('purge', [mk('h', 'human'), mk('me', 'entity')], { hostId: 'h' }), localId: 'me' })).toContain('>SOLDIER<');
    expect(html).toContain('Soldier health');
    expect(html).toMatch(/Soldiers win by killing the Unseen/);
    expect(loadoutLabel({ role: 'human', primary: 'shotgun' }, 'purge')).toBe('Shotgun');
    expect(loadoutLabel({ role: 'entity', tool: 'camera' }, 'hunt')).toBe('');
  });
  it('tells the Unseen its pick is for later', () => {
    expect(renderLoadoutMarkup({ mode: 'hunt', local: { role: 'entity' } })).toMatch(/carry nothing/);
    expect(renderLoadoutMarkup({ mode: 'hunt' })).toMatch(/data-value="camera" aria-pressed="true"/);
  });
});

describe('Omens, tools, cling, knockdown, photos, hits', () => {
  it('shows the omen banner first, then a chip with time left', () => {
    const omen = { kind: 'bloodMoon' as const, startedAt: 1000, endsAt: 21000 };
    expect(resolveOmenView(omen, 2000)).toMatchObject({ title: OMEN_COPY.bloodMoon.title, line: OMEN_COPY.bloodMoon.line, chip: 'Blood Moon · 19 s', key: 'bloodMoon:1000' });
    expect(omenBannerRemaining(omen, 2000)).toBe(2500);
    expect(omenBannerRemaining(omen, 6000)).toBe(0);
    expect(resolveOmenView(omen, 21000)).toBeUndefined();
    expect(resolveOmenView(undefined, 0)).toBeUndefined();
  });
  it('reads tool charges, defaulting to full', () => {
    expect(resolveToolView(mk('me', 'human', { tool: 'camera', toolCharges: 0 }), 'hunt')).toMatchObject({ charges: 0, empty: true, max: TOOL_CHARGES.camera });
    expect(resolveToolView(mk('me', 'human', { tool: 'scanner' }), 'sandbox')!.charges).toBe(TOOL_CHARGES.scanner);
    expect(resolveToolView(mk('me', 'human', { tool: 'camera' }), 'purge')).toBeUndefined();
    expect(resolveToolView(mk('me', 'entity', { tool: 'camera' }), 'hunt')).toBeUndefined();
  });
  it('formats scanner results', () => {
    expect(resolveScanToast('left', 'near').text).toBe('The Unseen · left · near');
    expect(resolveScanToast('behind', 'far').arrow).toBe('↓');
    expect(resolveScanToast(undefined, undefined, 'Scanner: nothing').clear).toBe(true);
  });
  it('shows cling time and knockdown time', () => {
    const c = resolveClingView(mk('u', 'entity', { cling: { normal: { x: 1, z: 0 }, since: 0, until: 10_000 } }), 2500);
    expect(c).toMatchObject({ clinging: true, remainingMs: 7500 });
    expect(c.text).toMatch(/Click pounce · Space let go/);
    expect(resolveClingView(mk('u', 'entity'), 0).clinging).toBe(false);
    expect(knockedRemaining(mk('me', 'human', { knockedUntil: 2000 }), 1500)).toBe(500);
    expect(knockedRemaining(mk('me', 'human', { knockedUntil: 2000, alive: false }), 1500)).toBe(0);
  });
  it('captions photos and recognises own hits', () => {
    const players = [mk('a', 'human', { name: 'Mara' })];
    expect(photoCaption({ byId: 'a', caught: true }, players, 'me')).toBe('Mara caught it on camera');
    expect(photoCaption({ byId: 'me', caught: true }, players, 'me')).toBe('You caught it on camera');
    expect(photoCaption({ byId: 'a', caught: false }, players, 'me')).toBe('Nothing there… or was it?');
    expect(isOwnHit({ by: 'me', hit: true }, 'me')).toBe(true);
    expect(isOwnHit({ by: 'me', hit: false }, 'me')).toBe(false);
    expect(isOwnHit({ by: 'x', hit: true }, 'me')).toBe(false);
    expect(isOwnHit(undefined, 'me')).toBe(false);
  });

  it('marks the claws landing for the Unseen, and nothing for shooting a friend', () => {
    const hit = { kind: 'hit', by: 'me', playerId: 'maya', damage: 40 };
    expect(ownBlow(hit, 'me', 'entity')).toEqual({ damage: 40, down: false });
    expect(ownBlow({ ...hit, kind: 'incapacitated' }, 'me', 'entity')).toEqual({ damage: 40, down: true });
    expect(ownBlow(hit, 'me', 'human')).toBeUndefined();
    expect(ownBlow({ ...hit, by: 'x' }, 'me', 'entity')).toBeUndefined();
    expect(ownBlow({ kind: 'shot', shot: { by: 'me', hit: true, damage: 14 } }, 'me', 'human')).toEqual({ damage: 14, down: false });
  });
});

describe('Keycaps and prompts follow the moment', () => {
  const none = { kind: 'none' as const };
  const cling = { normal: { x: 1, z: 0 }, since: 0, until: 9000 };
  it('gives Click and Space one meaning at a time for the Unseen', () => {
    const ground = resolveKeycaps(mk('u', 'entity'), 'hunt', none, 0);
    expect(ground.click).toEqual({ label: 'Slash', usable: true });
    expect(ground.space).toEqual({ label: 'Cling', usable: false });
    expect(resolveKeycaps(mk('u', 'entity'), 'hunt', none, 0, true).space!.usable).toBe(true);
    const wall = resolveKeycaps(mk('u', 'entity', { cling }), 'hunt', none, 0);
    expect(wall.click!.label).toBe('Pounce');
    expect(wall.space).toEqual({ label: 'Let go', usable: true });
    expect(resolveKeycaps(mk('u', 'entity', { unveiledUntil: 10 }), 'hunt', none, 0).click!.usable).toBe(false);
  });
  it('dims soldier keys that would do nothing, and names what E does', () => {
    expect(resolveKeycaps(soldier(), 'purge', none, 0)).toMatchObject({ click: { label: 'Fire', usable: true }, reload: { usable: false }, use: { label: 'Revive', usable: false } });
    expect(resolveKeycaps(soldier({ ammo: { rifle: { mag: 3, reserve: 9 } } }), 'purge', { kind: 'grab', propId: 'p', item: 'crate' }, 0)).toMatchObject({ reload: { usable: true }, use: { label: 'Grab', usable: true } });
    expect(resolveKeycaps(mk('h', 'human', { lantern: true }), 'hunt', none, 0).focus!.usable).toBe(false);
  });
  it('offers cling only when the server would accept it, below any E prompt', () => {
    const u = mk('u', 'entity');
    const base = { players: [u], props: [], wards: [], mode: 'hunt' as const };
    expect(resolveInteractionPrompt(u, base, 'u', 0, true).kind).toBe('cling');
    expect(resolveInteractionPrompt(u, base, 'u', 0, false).kind).toBe('none');
    const lit = { id: 'w', label: 'Hall', position: { x: 0, y: 0, z: 0 }, lit: true, progress: 1, region: 14 };
    expect(resolveInteractionPrompt(u, { ...base, wards: [lit] }, 'u', 0, true).kind).toBe('snuff');
    expect(clingReady(u, 0)).toBe(true);
    expect(clingReady(mk('u', 'entity', { cooldowns: { cling: 5 } }), 0)).toBe(false);
    expect(clingReady(mk('u', 'entity', { carrying: 'p' }), 0)).toBe(false);
    expect(renderInteractionPrompt({ kind: 'cling' })).toContain('Space');
  });
  it('never prompts for what the server refuses', () => {
    const me = mk('me', 'human', { lantern: false });
    const downed = mk('d', 'human', { alive: false, downedAt: 1 });
    const settings = { respawn: true };
    expect(resolveInteractionPrompt(me, { players: [me, downed], props: [], wards: [], mode: 'hunt', settings }, 'me', 0).kind).toBe('none');
    const lit = { id: 'w', label: 'Hall', position: { x: 0, y: 0, z: 0 }, lit: true, progress: 1, region: 14, flameReadyAt: 2500 };
    const at = { players: [me], props: [], wards: [lit], mode: 'hunt' as const };
    expect(resolveInteractionPrompt(me, at, 'me', 1000)).toMatchObject({ kind: 'flameWait', seconds: 2 });
    expect(resolveInteractionPrompt(me, at, 'me', 2500).kind).toBe('take');
    expect(resolveInteractionPrompt(mk('u', 'entity', { cling }), { ...at, players: [] }, 'u', 0).kind).toBe('none');
  });
  it('offers the great machine in the server order, and says when it cannot be started', () => {
    const at = getMap('hollow-lane').machine!.position;
    const human = mk('me', 'human', { position: { ...at }, lantern: false }), unseen = mk('me', 'entity', { position: { ...at } });
    const machine = { id: 'm', label: 'van', phase: 'ready' as const, until: 0 };
    const world = (me: PlayerState, extra = {}) => ({ players: [me], props: [], wards: [], mode: 'hunt' as const, mapId: 'hollow-lane' as const, machine, ...extra });
    expect(resolveInteractionPrompt(human, world(human), 'me', 0)).toEqual({ kind: 'machine', label: 'van' });
    expect(resolveInteractionPrompt(unseen, world(unseen), 'me', 0)).toEqual({ kind: 'wreck', label: 'van' });
    const lit = { id: 'w', label: 'Hall', position: { ...at }, lit: true, progress: 1, region: 14 };
    expect(resolveInteractionPrompt(human, world(human, { wards: [lit] }), 'me', 0).kind).toBe('take');
    expect(resolveInteractionPrompt(unseen, world(unseen, { wards: [lit] }), 'me', 0).kind).toBe('snuff');
    const wrecked = { ...machine, phase: 'wrecked' as const, until: 5000 };
    expect(resolveInteractionPrompt(human, world(human, { machine: wrecked }), 'me', 1000)).toMatchObject({ kind: 'machineWait', wrecked: true, seconds: 4 });
    expect(resolveInteractionPrompt(unseen, world(unseen, { machine: wrecked }), 'me', 1000).kind).toBe('none');
    const away = mk('me', 'human', { position: { x: at.x + 5, y: 0, z: at.z } });
    expect(resolveInteractionPrompt(away, world(away), 'me', 0).kind).toBe('none');
  });
  it('states the Unseen visibility in plain words and keeps chatter out of the feed', () => {
    expect(entityStateText(mk('u', 'entity'), 0)).toBe('Nearly invisible');
    expect(entityStateText(mk('u', 'entity', { exposedUntil: 5 }), 0)).toMatch(/light/);
    expect(isFeedWorthy('noise', 'Mara toggled their flashlight')).toBe(false);
    expect(isFeedWorthy('cling', 'Your grip gives out')).toBe(true);
    expect(isFeedWorthy('incapacitated', 'Mara was taken by the Unseen')).toBe(true);
    expect(isFeedWorthy(undefined, 'Mara: hi')).toBe(true);
  });
});

describe('Input decisions', () => {
  const s = { clinging: false, clingReady: true, wallInReach: true, repeat: false };
  it('clings at a wall, jumps otherwise, and ignores key repeat on a wall', () => {
    expect(resolveSpaceAction(s)).toBe('cling');
    expect(resolveSpaceAction({ ...s, clingReady: false })).toBe('jump');
    expect(resolveSpaceAction({ ...s, wallInReach: false })).toBe('jump');
    expect(resolveSpaceAction({ ...s, clinging: true })).toBe('letGo');
    expect(resolveSpaceAction({ ...s, clinging: true, repeat: true })).toBeUndefined();
  });
  it('keeps browser shortcuts away only while the mouse is captured', () => {
    expect(shouldBlockBrowserKey('KeyS', true)).toBe(true);
    expect(shouldBlockBrowserKey('KeyS', false)).toBe(false);
    expect(shouldBlockBrowserKey('Escape', true)).toBe(false);
    expect(shouldBlockBrowserKey('F5', true)).toBe(false);
  });
});

describe('Copy follows the rules', () => {
  it('derives every number from the tuning constants', () => {
    expect(getObjectiveText('hunt', 'human', false)).toContain(`${TIMER_WIN_LIT_WARDS}+ lit`);
    expect(getObjectiveText('hunt', 'entity', false)).toContain(secondsText(LONG_DARK_MS));
    expect(resolvePhaseBanner({ bindingHour: true }, 'human', 0)!.detail).toContain(`${BIND_RANGE} m`);
    expect(TOOL_COPY.camera.charges).toContain(secondsText(CAMERA_RECHARGE_MS));
    expect(TOOL_COPY.medkit.line).toContain(String(MEDKIT_HEAL));
    expect(TOOL_COPY.battery.line).toContain(secondsText(BATTERY_LANTERN_BONUS_MS));
  });
  it('teaches one goal and three actions per role and mode', () => {
    for (const mode of ['hunt', 'purge', 'sandbox'] as const) for (const role of ['human', 'entity'] as const) {
      const brief = getRoleBrief(mode, role);
      expect(brief.goal.length).toBeLessThan(50);
      expect(brief.actions).toHaveLength(3);
    }
  });
});
