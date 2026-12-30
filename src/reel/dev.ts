// DEV ONLY preview harness for the reel, the wave-3 HUD and the lobby loadout. Open
// /src/reel/dev.html on the vite dev server. ?view=reel|hud|lobby  &role=human|entity  &mode=hunt|purge|sandbox
import '../style.css';
import type { Mode, PlayerState, Role, RoomSnapshot } from '../../shared/protocol';
import { renderHudMarkup, renderRoomLobbyMarkup } from '../ui/markup';
import { bindLoadout } from '../ui/dom';
import { createWave3Hud, showPolaroid } from '../ui/wave3Hud';
import { showReel } from './reelPlayer';
import { makeFixtureReel } from './fixture';

const params = new URLSearchParams(location.search);
const viewName = params.get('view') ?? 'reel';
const role = (params.get('role') ?? 'human') as Role;
const mode = (params.get('mode') ?? 'purge') as Mode;
const app = document.querySelector<HTMLElement>('#app')!;
const now = 1_000_000;

function player(id: string, name: string, r: Role, extra: Partial<PlayerState> = {}): PlayerState {
  return { id, name, role: r, position: { x: 0, y: 0, z: 0 }, rotation: 0, health: 100, alive: true, crouching: false, revealUntil: 0, markedUntil: 0, stunHits: 0, ready: false, lastInputAt: 0, ...extra };
}

function snapshotFor(phase: RoomSnapshot['phase']): RoomSnapshot {
  const me = role === 'entity'
    ? player('me', 'Rook', 'entity', { health: 410, maxHealth: 730, cling: params.has('cling') ? { normal: { x: 1, z: 0 }, since: now - 2000, until: now + 11_000 } : undefined, hunger: 0.6, cooldowns: { pounce: now + 4000 } })
    : player('me', 'Mara', 'human', mode === 'purge'
      ? { primary: 'shotgun', weapon: { primary: 'shotgun', equipped: params.get('weapon') === 'pistol' ? 'pistol' : 'shotgun', ammo: { shotgun: { mag: Number(params.get('mag') ?? 2), reserve: 18 }, pistol: { mag: 9, reserve: null as unknown as number } }, reloadUntil: params.has('reload') ? now + 1200 : undefined }, battery: 0.7, flashlightOn: true, knockedUntil: params.has('knocked') ? now + 1200 : undefined }
      : { tool: 'scanner', toolCharges: 3, battery: 0.8, flashlightOn: true, flares: 2, cooldowns: { tool: now + 5000 } });
  const others = [
    role === 'entity' ? player('h1', 'Mara', 'human', { tool: 'camera', primary: 'rifle' }) : player('e', 'Rook', 'entity', { health: 410, maxHealth: 730 }),
    player('h2', 'Ilya', 'human', { tool: 'medkit', primary: 'rifle', alive: false, downedAt: now - 3000 }),
    player('h3', 'Jun', 'human', { tool: 'battery', primary: 'shotgun' }),
  ];
  return {
    roomCode: 'AB12CD', mode, phase, hostId: 'me', roundEndsAt: now + 200_000, serverTime: now, players: [me, ...others], props: [], noises: [],
    settings: { roundLength: 480_000, humanHealth: 100, respawn: false, friendlyFire: false }, mapId: 'hollow-lane',
    omen: params.has('noomen') ? undefined : { kind: (params.get('omen') ?? 'bloodMoon') as 'bloodMoon', startedAt: now - (params.has('chip') ? 6000 : 500), endsAt: now + 14_000 },
  };
}

if (viewName === 'reel') {
  const reel = makeFixtureReel(params.get('map') ?? 'research-facility', Number(params.get('dur') ?? 300));
  const open = () => showReel(document.body, reel, { localId: 'h0', mode, onClose: () => { app.insertAdjacentHTML('beforeend', '<button id="reopen" class="primary" style="position:fixed;left:20px;top:20px;z-index:50">Reopen reel</button>'); document.querySelector('#reopen')!.addEventListener('click', (e) => { (e.target as HTMLElement).remove(); open(); }); } });
  open();
} else if (viewName === 'lobby') {
  const lobby = document.createElement('div');
  lobby.className = 'overlay';
  lobby.innerHTML = renderRoomLobbyMarkup({ snapshot: snapshotFor('lobby'), localId: 'me' });
  app.append(lobby);
  bindLoadout(lobby, (choice) => console.log('setLoadout', choice));
} else {
  const hud = document.createElement('div');
  const snap = snapshotFor('playing');
  const me = snap.players[0];
  hud.className = `hud role-${role} health-stable${params.has('locked') ? ' locked' : ''}`;
  hud.innerHTML = renderHudMarkup({ roomCode: snap.roomCode, mode, mapName: 'Hollow Lane', role, isHost: true, respawn: false, controlsCollapsed: params.has('collapsed'), pointerLocked: params.has('locked'), tool: me.tool });
  app.append(hud);
  hud.querySelector('#gameObjective')!.textContent = 'Objective text';
  hud.querySelector('#gameObjectiveShort')!.textContent = 'Short objective';
  hud.querySelector('#healthLabel')!.textContent = 'Health';
  hud.querySelector('#healthValue')!.textContent = '100 / 100';
  hud.querySelector<HTMLElement>('#healthFill')?.style.setProperty('width', '100%');
  hud.querySelector('#batteryMeter')?.classList.remove('hidden');
  const w3 = createWave3Hud(hud);
  w3.update(snap, 'me', now);
  if (params.has('scan')) w3.onEvent({ type: 'event', kind: 'scan', text: '', bearing: 'left', band: 'near', playerId: 'me' }, 'me');
  if (params.has('hit')) setInterval(() => w3.onEvent({ type: 'event', kind: 'shot', text: '', shot: { by: 'me', from: { x: 0, y: 0, z: 0 }, to: [], hit: true, damage: 9 } }, 'me'), 600);
  if (params.has('photo')) {
    const c = document.createElement('canvas'); c.width = 320; c.height = 240;
    const g = c.getContext('2d')!; const grd = g.createRadialGradient(160, 120, 10, 160, 120, 200); grd.addColorStop(0, '#9aa'); grd.addColorStop(1, '#122'); g.fillStyle = grd; g.fillRect(0, 0, 320, 240); g.fillStyle = 'rgba(255,60,90,.6)'; g.fillRect(150, 70, 26, 90);
    showPolaroid(hud, c, 'Mara caught it on camera', { caught: true, durationMs: 600_000 });
    setTimeout(() => showPolaroid(hud, c, 'Nothing there… or was it?', { durationMs: 600_000 }), 300);
  }
}
