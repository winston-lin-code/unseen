import { huntGuide, huntInteraction, huntTool, huntClock } from '../src/ui/huntGuide';
import { describe, expect, it } from 'vitest';
import type { PlayerState, RoomSnapshot } from '../shared/protocol';
import { BIND_RANGE, LONG_DARK_MS, TIMER_WIN_LIT_WARDS } from '../shared/features';
import { BATTERY_LANTERN_BONUS_MS, CAMERA_RECHARGE_MS, MEDKIT_HEAL, OMEN_COPY, TOOL_CHARGES, WEAPONS } from '../shared/wave3';
import { getMap } from '../shared/maps/registry';
import { isSoloSandbox, shouldBlockBrowserKey } from '../src/clientInput';
import { getRoleBrief, getAbilityKeys, getControlEntries, getDownMessage, getObjectiveShortText, getObjectiveText, getRoleCopy, nextUnseenText, renderHudMarkup, renderInteractionPrompt, renderLoadoutMarkup, renderRoomLobbyMarkup } from '../src/ui/markup';
import { addFeedEntry, channelOutcome, entityStateText, type FeedEntry, placeEvent, resolveKeycaps, resolvePhaseBanner, secondsText, abilityForKey, channelLabel, formatAmmo, isOwnHit, ownBlow, isRevivable, knockedRemaining, loadoutLabel, omenBannerRemaining, photoCaption, resolveAmmoView, resolveBossView, resolveGripView, resolveInteractionPrompt, resolveOmenView, resolveScanToast, resolveToolView, roleDisplayName, soldiersStanding, TOOL_COPY } from '../src/ui/hudState';

function mk(id: string, role: 'human' | 'entity', extra: Partial<PlayerState> = {}): PlayerState {
  return { id, name: id.toUpperCase(), role, position: { x: 0, y: 0, z: 0 }, rotation: 0, health: 100, alive: true, crouching: false, revealUntil: 0, markedUntil: 0, stunHits: 0, ready: false, lastInputAt: 0, ...extra };
}
function snap(mode: RoomSnapshot['mode'], players: PlayerState[], extra: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return { roomCode: 'AB12CD', mode, phase: 'lobby', hostId: 'me', roundEndsAt: 0, serverTime: 0, players, props: [], noises: [], settings: { roundLength: 480000, humanHealth: 100, respawn: false, friendlyFire: false }, mapId: 'research-facility', ...extra };
}
const soldier = (extra: Partial<PlayerState['weapon']> = {}, p: Partial<PlayerState> = {}) => mk('me', 'human', { primary: 'rifle', weapon: { primary: 'rifle', equipped: 'rifle', ammo: { rifle: { mag: 30, reserve: 90 }, pistol: { mag: 12, reserve: 72 } }, ...extra }, ...p });

describe('Purge ammo counter', () => {
  it('shows mag / reserve', () => {
    const v = resolveAmmoView(soldier(), 0)!;
    expect(v).toMatchObject({ weapon: 'rifle', name: 'Rifle', mag: 30, magSize: WEAPONS.rifle.magazine, reserve: 90, state: 'ok', hint: '', swapTo: 'pistol' });
    expect(formatAmmo(v)).toBe('30 / 90');
    const pistol = resolveAmmoView(soldier({ equipped: 'pistol' }), 0)!;
    expect(formatAmmo(pistol)).toBe('12 / 72');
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
    expect(resolveBossView(snap('purge', [entity]), 'u')).toMatchObject({ self: true, label: 'Health' });
    expect(resolveBossView(snap('hunt', [entity]), 'me')).toBeUndefined();
    expect(resolveBossView(snap('purge', [mk('u', 'entity', { health: 500 })]), 'me')!.fraction).toBe(1);
  });
  it('counts soldiers standing', () => {
    expect(soldiersStanding(snap('purge', [entity, mk('a', 'human'), mk('b', 'human', { alive: false })]))).toEqual({ standing: 1, total: 2 });
  });
  it('states Purge objectives, role names and down text', () => {
    expect(getObjectiveText('purge', 'human', false)).toMatch(/Kill the Unseen/);
    expect(getObjectiveText('purge', 'entity', false)).toMatch(/Take every soldier, or survive until time-out\. Feed on the bodies/);
    expect(getObjectiveShortText('purge', 'human')).toMatch(/Kill the Unseen/);
    expect(getRoleCopy('human', 'purge').name).toBe('Soldier');
    expect(getRoleCopy('human', 'hunt').name).toBe('Human');
    expect(roleDisplayName('human', 'purge')).toBe('Soldier');
    expect(getDownMessage('purge', false, { revivable: true })).toMatch(/next round/);
    expect(isRevivable(mk('me', 'human', { alive: false, downedAt: 1 }), { mode: 'purge', players: [mk('me', 'human'), mk('b', 'human')] })).toBe(false); // Nobody gets back up in Purge.
    expect(nextUnseenText({ players: [entity, mk('me', 'human')], nextEntityId: 'me' }, 'me')).toBe('You play the Unseen.');
    expect(nextUnseenText({ players: [entity], nextEntityId: 'u' }, 'me')).toBe('U plays the Unseen.');
  });
  it('prompts the Unseen to feed, once per body, and soldiers never to bind or revive', () => {
    const me = mk('me', 'entity');
    const downed = mk('d', 'human', { alive: false, downedAt: 1, position: { x: 1, y: 0, z: 0 } });
    expect(resolveInteractionPrompt(me, { mode: 'purge', players: [me, downed], props: [], wards: [] }, 'me')).toEqual({ kind: 'feed', targetId: 'd', name: 'D' });
    expect(resolveInteractionPrompt(me, { mode: 'purge', players: [me, { ...downed, ruined: true }], props: [], wards: [] }, 'me').kind).toBe('none');
    expect(resolveInteractionPrompt(mk('me', 'human'), { mode: 'purge', players: [mk('me', 'human'), downed], props: [], wards: [] }, 'me').kind).toBe('none');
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
  it('matches door keycaps to remote swings and close-range smashes',()=>{
    const entity=mk('u','entity');
    const door={kind:'door',verb:'Open',remote:true,smash:false} as const;
    expect(renderInteractionPrompt(door)).toContain('Open door from here');
    expect(resolveKeycaps(entity,'hunt',door,0).use).toEqual({label:'Open',usable:true});
    const close={...door,remote:false,smash:true};
    expect(resolveKeycaps(entity,'hunt',close,0).click?.label).toBe('Smash');
    expect(renderInteractionPrompt(close)).toContain('Smash');
  });
  it('adds the leap, the G tool and the soldier kit with a mode', () => {
    expect(getAbilityKeys('entity', false, { mode: 'hunt' }).map((a) => a.ability ?? a.key)).toEqual(['attack', 'Space', 'E', 'blackout', 'decoy', 'reveal', 'whisper', 'disturb']);
    expect(getAbilityKeys('entity', false, { mode: 'purge' }).find((a) => a.key === 'E')?.label).toBe('Feed');
    expect(getAbilityKeys('human', false, { mode: 'hunt', tool: 'scanner' }).find((a) => a.key === 'G')).toMatchObject({ ability: 'tool', label: TOOL_COPY.scanner.key });
    expect(getAbilityKeys('human', false, { mode: 'purge' }).map((a) => a.key)).toEqual(['Click', 'R', 'E', 'G', 'Q', 'F', 'V']);
    expect(getAbilityKeys('human', true, { mode: 'hunt' }).map((a) => a.ability)).toEqual(['ping']);
  });
  it('documents every bound key per role and mode', () => {
    const keys = (r: 'human' | 'entity', mode: 'hunt' | 'purge') => getControlEntries(r, { mode }).map((c) => c.keys.join('+'));
    for (const k of ['Click', 'R', 'Q', 'F', 'E', 'V', 'Space', 'Shift', 'C', 'Enter', 'H', 'Esc'])expect(keys('human', 'purge')).toContain(k);
    expect(keys('human', 'purge')).not.toContain('Right-click');
    expect(keys('human', 'hunt')).toContain('G');
    expect(getControlEntries('entity', { mode: 'hunt' }).find((c) => c.keys[0] === 'Space')?.action).toMatch(/stick to walls and ceilings/);
    for (const k of ['Right-click', 'G', 'R']) expect(keys('entity', 'purge')).toContain(k);
    expect(getControlEntries('entity', { mode: 'purge' }).find((c) => c.keys[0] === 'E')?.action).toMatch(/feed/);
    expect(getControlEntries('human', { mode: 'purge' }).find((c) => c.keys[0] === 'R')?.action).toBe('Reload');
    expect(abilityForKey('human', 'G')).toBe('tool');
    expect(abilityForKey('human', 'R', 'purge')).toBe('reload');
    expect(abilityForKey('entity', 'Space')).toBeUndefined();
    expect(abilityForKey('entity', 'G', 'purge')).toBe('bomb');
    expect(abilityForKey('entity', 'R', 'purge')).toBe('sense');
    expect(abilityForKey('human', 'G', 'purge')).toBe('alarm');
  });
  it('renders the Purge HUD with boss bar, ammo, soldier crosshair and no flares', () => {
    const html = renderHudMarkup({ roomCode: 'AB12CD', mode: 'purge', mapName: 'x', role: 'human', isHost: false, respawn: false, controlsCollapsed: false, pointerLocked: true });
    for (const id of ['bossBar', 'bossFill', 'squadCount', 'omenChip', 'omenBanner', 'weaponPanel', 'ammoMag', 'ammoReserve', 'reloadFill', 'hitMarker', 'polaroidStack', 'knockOverlay', 'scanToast', 'chatInput', 'healthFill', 'batteryMeter'])expect(html).toContain(`id="${id}"`);
    expect(html).toContain('crosshair soldier');
    expect(html).not.toContain('id="flareMeter"');
    expect(html).toContain('>Soldier<');
    expect(html).toContain('When time runs out, the Unseen wins.');
    const hunt = renderHudMarkup({ roomCode: 'AB12CD', mode: 'hunt', mapName: 'x', role: 'human', isHost: false, respawn: false, controlsCollapsed: false, pointerLocked: false, tool: 'camera' });
    expect(hunt).toContain('data-ability="tool"');
    expect(hunt).toContain('class="charges hidden"');
    expect(hunt).not.toContain('id="weaponPanel"');
    const entity = renderHudMarkup({ roomCode: 'AB12CD', mode: 'hunt', mapName: 'x', role: 'entity', isHost: false, respawn: false, controlsCollapsed: false, pointerLocked: false });
    expect(entity).toContain('id="staminaMeter"');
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
      // In Purge the Unseen has health instead, in the same place.
      const own = html.slice(html.indexOf('hud-bl'));
      expect(own.includes('id="veilMeter"')).toBe(role === 'entity' && mode !== 'purge');
      expect(own.includes('id="bossBar"')).toBe(role === 'entity' && mode === 'purge');
    }
  });
});

describe('Lobby: Purge mode and loadout', () => {
  it('shows the next round\'s sides and that it starts by itself', () => {
    const room = { ...snap('purge', [mk('me', 'human'), mk('u', 'entity')]), nextEntityId: 'me', nextRoundAt: 20_000 };
    const html = renderRoomLobbyMarkup({ snapshot: room, localId: 'me', result: 'x', winner: 'humans' });
    expect(html).toContain('You play the Unseen.');
    expect(html).toContain('role-card role-entity is-you');
    expect(html).toContain('The next round starts by itself.');
    expect(html).not.toMatch(/Waiting for|Ready when/);
    expect(renderRoomLobbyMarkup({ snapshot: { ...room, nextEntityId: undefined, nextRoundAt: undefined }, localId: 'me' })).toContain('role-card role-human is-you');
  });
  it('offers Purge with a description and a tool picker in Hunt', () => {
    const html = renderRoomLobbyMarkup({ snapshot: snap('hunt', [mk('me', 'human', { tool: 'medkit' }), mk('g', 'entity')]), localId: 'me' });
    expect(html).toContain('<option value="purge">Purge — guns against the Unseen</option>');
    for (const t of ['camera', 'scanner', 'medkit', 'battery'])expect(html).toContain(`data-loadout="tool" data-value="${t}"`);
    expect(html).toMatch(/data-value="medkit" aria-pressed="true"/);
    expect(html).toMatch(/data-value="camera" aria-pressed="false"/);
    expect(html).toContain(`${TOOL_CHARGES.scanner} scans`);
    expect(html).toContain('class="loadout-tag" title="Loadout">Med kit<');
  });
  it('explains every tool before selection and uses the same tips in Sandbox and Hunt', () => {
    const human = mk('me', 'human', {tool:'medkit'});
    for (const mode of ['hunt', 'sandbox'] as const) {
      const room = snap(mode, [human]);
      const html = renderLoadoutMarkup({mode,local:human});
      expect(html.match(/class="loadout-line"/g)).toHaveLength(4);
      for (const tool of ['camera','scanner','medkit','battery'] as const) {
        const tip = huntTool({...human,tool},room);
        expect(tip.length).toBeGreaterThan(10);
        expect(tip.length).toBeLessThan(75);
        expect(html).toContain(`class="loadout-line">${tip}</span>`);
        expect(getControlEntries('human',{mode,tool}).find(c=>c.keys[0]==='G')?.action).toContain(tip);
      }
      expect(html.includes('Unlimited uses')).toBe(mode==='sandbox');
      expect(html.includes('Revive')).toBe(mode==='hunt');
      const hud=renderHudMarkup({roomCode:'AB12CD',mode,mapName:'x',role:'human',isHost:false,respawn:false,controlsCollapsed:true,pointerLocked:true,tool:'medkit'});
      expect(hud).toContain('id="huntTool"');
    }
    expect(renderLoadoutMarkup({mode:'hunt',respawn:true,local:human})).not.toContain('Revive');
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
    expect(html).toMatch(/Kill it and you play it next/);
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
  it('shows the grip, its stamina and knockdown time', () => {
    const motion = { velocity: { x: 0, y: 0, z: 0 }, grip: { x: 1, y: 0, z: 0 }, air: false, leaping: false, held: false, stamina: 0.1 };
    expect(resolveGripView(mk('u', 'entity', { motion }))).toMatchObject({ clinging: true, stamina: 0.1, low: true, text: 'Space leap · C let go' });
    expect(resolveGripView(mk('u', 'entity', { motion: { ...motion, chainWindow: 0.3, stamina: 0.17 } }))).toMatchObject({ low: false, cost: 0.16, text: 'Space chain · C let go' });
    expect(resolveGripView(mk('u', 'entity'))).toMatchObject({ clinging: false, stamina: 1, low: false });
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
  const cling = { normal: { x: 1, y: 0, z: 0 }, since: 0 };
  it('gives Click and Space one meaning at a time for the Unseen', () => {
    const ground = resolveKeycaps(mk('u', 'entity'), 'hunt', none, 0);
    expect(ground.click).toEqual({ label: 'Slash', usable: true });
    expect(ground.space).toEqual({ label: 'Leap', usable: true });
    expect(resolveKeycaps(mk('u', 'entity', { unveiledUntil: 10 }), 'hunt', none, 0).click!.usable).toBe(false);
  });
  it('dims soldier keys that would do nothing, and names what E does', () => {
    expect(resolveKeycaps(soldier(), 'purge', none, 0)).toMatchObject({ click: { label: 'Fire', usable: true }, reload: { usable: false }, use: { label: 'Use', usable: false } });
    expect(resolveKeycaps(soldier({ ammo: { rifle: { mag: 3, reserve: 9 } } }), 'purge', { kind: 'grab', propId: 'p', item: 'crate' }, 0)).toMatchObject({ reload: { usable: true }, use: { label: 'Grab', usable: true } });
    expect(resolveKeycaps(mk('h', 'human', { lantern: true }), 'hunt', none, 0).focus!.usable).toBe(false);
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
  it('states the Unseen visibility in plain words', () => {
    expect(entityStateText(mk('u', 'entity'), 0)).toBe('Nearly invisible');
    expect(entityStateText(mk('u', 'entity', { exposedUntil: 5 }), 0)).toMatch(/light/);
  });
  it('sends news to the feed, refusals to the prompt, and the rest nowhere', () => {
    const place = (kind: string, event = {}, view = {}) => placeEvent({ kind, text: 'x', ...event }, { localId: 'me', playing: true, ...view });
    const position = { x: 0, y: 0, z: 0 };
    for (const kind of ['noise', 'roundStart', 'unveiled', 'longDark', 'blackout', 'pounce', 'omen']) expect(place(kind)).toBe('none');
    expect(place('alarm')).toBe('note');
    expect(place('alarm', { playerId: 'me', position })).toBe('none');
    expect(place('alarm', { targetId: 'a', position })).toBe('alert');
    expect(place('tool', { playerId: 'me' })).toBe('note');
    expect(place('tool', { playerId: 'b', position })).toBe('none');
    expect(place('flare')).toBe('note');
    expect(place('incapacitated', { playerId: 'b' })).toBe('alert');
    expect(place('incapacitated', { playerId: 'me' })).toBe('none');
    expect(place('feed', { playerId: 'u' })).toBe('feed');
    expect(place('feed', { playerId: 'me' })).toBe('none');
    expect(place('machine', { playerId: 'u' }, { actorRole: 'entity' })).toBe('feed');
    expect(place('machine', { playerId: 'b' }, { actorRole: 'human' })).toBe('none');
    expect(place('role', {}, { playing: false })).toBe('none');
    expect(place('joined', {}, { playing: false })).toBe('none');
    expect(place('joined', { text: ' ' })).toBe('none');
  });
  it('collapses a repeated line into one with a count while it still shows', () => {
    const feed: FeedEntry[] = [];
    addFeedEntry(feed, 'a', '', 0, 8000); addFeedEntry(feed, 'b', '', 10, 8000);
    expect(addFeedEntry(feed, 'a', '', 20, 8000).count).toBe(2);
    expect(feed.map((e) => e.text)).toEqual(['b', 'a']);
    expect(addFeedEntry(feed, 'a', '', 9000, 8000).count).toBe(1);
  });
  it('tells a finished channel from a broken one', () => {
    expect(channelOutcome({ endsAt: 1000 }, 1020)).toBe('done');
    expect(channelOutcome({ endsAt: 1000 }, 950)).toBe('done');
    expect(channelOutcome({ endsAt: 1000 }, 600)).toBe('broken');
  });
});

describe('Input decisions', () => {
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

it('offers practice slots only in Sandbox and keeps self previews until a real guest joins', () => {
  const room = snap('sandbox', [mk('me', 'entity'), mk('bot', 'human', { bot: true })]);
  const render = (localId: string) => renderRoomLobbyMarkup({ snapshot: room, localId });
  expect(render('me')).toContain('id="botCount"');
  expect(render('me')).toContain('value="7">7 bots');
  expect(isSoloSandbox({ ...room, phase: 'playing' })).toBe(true);
  room.players.push(mk('guest', 'human'));
  expect(render('guest')).toContain('id="botCount" disabled');
  expect(render('me')).not.toContain('7 bots');
  expect(isSoloSandbox({ ...room, phase: 'playing' })).toBe(false);
  room.mode = 'hunt';
  expect(render('me')).not.toContain('id="botCount"');
});

describe('Hunt directions', () => {
  const human = mk('me', 'human', { lantern: false });
  const unseen = mk('u', 'entity');
  const dark = { id:'a', label:'Hall', position:{x:1,y:0,z:0}, lit:false, progress:0, region:0 };
  const lit = { ...dark, id:'b', label:'Study', position:{x:6,y:0,z:0}, lit:true, progress:1 };
  const room = snap('hunt', [human, unseen], { wards:[dark,lit], lanterns:[] });
  it('guides empty hands to a source, carriers to a dark ward and the Unseen to a lit ward', () => {
    expect(huntGuide(room,human,0)?.target).toEqual(lit);
    expect(huntGuide(room,{...human,lantern:true},0)?.target).toEqual(dark);
    expect(huntGuide(room,unseen,0)?.target).toEqual(lit);
    const prompt = resolveInteractionPrompt(human,room,'me',0);
    expect(prompt.kind).toBe('needFlame');
    expect(huntInteraction(prompt,human,room,0)).toContain('Study');
    expect(huntGuide({...room,mode:'sandbox'},human,0)).toBeUndefined();
    expect(huntGuide(room,{...human,alive:false},0)).toBeUndefined();
    expect(huntClock('human')).toContain(TIMER_WIN_LIT_WARDS+'+');
  });
  it('names the prop the server will grab when a dark ward and multiple items overlap', () => {
    const prop = {id:'high',kind:'chair' as const,position:{x:0,y:3,z:0},rotation:0,velocity:human.position};
    const props = [prop,{...prop,id:'first',position:dark.position},{...prop,id:'second',position:human.position}];
    expect(resolveInteractionPrompt(human,{...room,props},'me',0)).toMatchObject({kind:'grab',propId:'first'});
  });
  it('handles cooldowns, dropped lanterns and relighting by hand during the Long Dark', () => {
    const wait = {...room,wards:[dark,{...lit,flameReadyAt:3000}]};
    const drop = {id:'lamp',position:dark.position,gutterAt:2000};
    expect(huntGuide({...wait,lanterns:[drop]},human,0)?.target?.position).toEqual(drop.position);
    expect(huntGuide({...wait,lanterns:[drop]},human,2000)?.hint).toContain('1 s');
    const blackout = {...room,wards:[dark]};
    expect(huntGuide(blackout,human,0)?.hint).toContain('when');
    expect(huntGuide({...blackout,longDarkEndsAt:5000},human,0)?.title).toContain('by hand');
  });
  it('requires an open veil to bind, and distinguishes a stagger from a winning bind', () => {
    const binding = {...room,bindingHour:true,wards:[lit]};
    expect(huntGuide(binding,human,0)?.title).toMatch(/veil/);
    expect(resolveInteractionPrompt(human,binding,'me',0).kind).not.toBe('bind');
    const ready = {...binding,players:[human,{...unseen,unveiledUntil:1000}]};
    const prompt = resolveInteractionPrompt(human,ready,'me',0);
    expect(prompt.kind).toBe('bind');
    expect(huntInteraction(prompt,human,ready,0)).toContain('Win');
    expect(huntInteraction(prompt,human,{...ready,bindingHour:false},0)).toContain('Stagger');
    expect(huntGuide(ready,human,0)?.target).toBeUndefined();
    expect(huntGuide(ready,unseen,0)?.title).toContain('Escape');
  });
  it('explains G for each tool and adapts to a nearby downed ally and spent charges', () => {
    const medic = {...human,tool:'medkit' as const,toolCharges:1};
    expect(huntTool(medic,room)).toContain(String(MEDKIT_HEAL));
    expect(huntTool(medic,{...room,players:[medic,mk('ally','human',{alive:false,downedAt:1})]})).toContain('instantly');
    expect(huntTool({...medic,toolCharges:0},room)).toContain('No uses');
    expect(huntTool({...human,tool:'scanner'},room)).toContain('direction');
    expect(huntTool({...human,tool:'battery'},room)).toContain('longer');
    expect(huntTool({...human,tool:'camera'},room)).toContain('veil');
  });
});
