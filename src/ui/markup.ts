// Pure HTML builders for the lobby and HUD. No DOM access here so the copy is unit-testable.
import type { AbilityName, Mode, PlayerState, Role, RoomSnapshot, RoundWinner as ServerRoundWinner, WardState } from '../../shared/protocol';
import { MAP_IDS, getMap } from '../../shared/maps/registry';
import { type ContainmentView, type InteractionPrompt, type LightView, resolveRoundWinner, type WardDisplayState } from './hudState';

const ESCAPES:Record<string,string>={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};

/** Escapes text for element content and quoted attribute values. */
export function escapeHtml(text:string):string {
  return String(text).replace(/[&<>"']/g,ch=>ESCAPES[ch]);
}

export const MAP_BLURBS:Record<string,string>={
  'research-facility':'Labs, tunnels and a sealed containment chamber.',
  'hollow-lane':'A too-quiet street of yards, fences and alleys.',
  'ashgrove-manor':'A decaying manor of long halls and galleries.',
};

export function getMapOptions():Array<{id:string;name:string;blurb:string}> {
  return MAP_IDS.map(id=>({id,name:getMap(id).name,blurb:MAP_BLURBS[id]??''}));
}

export const ROLE_COPY:Record<Role,{name:string;line:string}>={
  human:{name:'Human',line:'Carry the flame between wards. Light them all, then bind the Unseen. Burn its veil with a focused beam and flares; revive fallen friends with E.'},
  entity:{name:'The Unseen',line:'Snuff the wards and lanterns. Bring the Long Dark. Nearly invisible, but light burns your veil: stalk, black out lamps and strike.'},
};

export function getObjectiveText(mode:Mode,role:Role,respawn:boolean,goal=4):string {
  if(mode==='sandbox')return 'Sandbox: explore, try every ability, throw things. No win condition.';
  void goal;
  if(role==='human')return 'Carry the flame between wards. Light them all, then bind the Unseen. (3+ lit at time-out also wins.)';
  return respawn
    ?'Snuff the wards and lanterns. Bring the Long Dark. (Respawn is on: downed humans come back.)'
    :'Snuff the wards and lanterns. Bring the Long Dark. (All dark for 45 s, or under 3 lit at time-out, and you win.)';
}

/** One-line objective for narrow screens. */
export function getObjectiveShortText(mode:Mode,role:Role,goal=4):string {
  if(mode==='sandbox')return 'Sandbox · free play';
  void goal;
  return role==='human'?'Carry the flame · light every ward':'Snuff wards + lanterns · bring the dark';
}

export interface ControlEntry { keys:string[]; action:string }

export function getControlEntries(role:Role):ControlEntry[] {
  const roleEntries:ControlEntry[]=role==='entity'
    ?[
      {keys:['1','Click'],action:'Slash (hunger empowers it)'},
      {keys:['2'],action:'Mimic a stolen voice ahead (or whisper)'},
      {keys:['3'],action:'Disturb nearest prop'},
      {keys:['F'],action:'Blackout: lights die (10 m)'},
      {keys:['Q'],action:'Decoy footsteps ahead'},
      {keys:['R'],action:'Reveal surge (slows you)'},
      {keys:['E'],action:'Snuff lit ward or lantern / grab prop'},
    ]
    :[
      {keys:['E'],action:'Use: take / place the flame, bind, revive, grab'},
      {keys:['Right-click'],action:'Focus beam (burns the Unseen, drains battery)'},
      {keys:['R','Click'],action:'Stun flare (limited charges)'},
      {keys:['F'],action:'Flashlight (uses battery)'},
      {keys:['Q'],action:'Motion scan (direction only)'},
      {keys:['V'],action:'Hold: walkie-talkie (the Unseen hears the squelch)'},
    ];
  return [
    {keys:['W','A','S','D'],action:'Move'},
    {keys:['Mouse'],action:'Look (click game to capture)'},
    {keys:['Shift'],action:'Sprint'},
    {keys:['C'],action:role==='entity'?'Crouch (still 2 s = ambush)':'Crouch'},
    {keys:['Space'],action:'Jump'},
    ...roleEntries,
    {keys:['Click'],action:'Throw held prop'},
    {keys:['Enter'],action:'Chat'},
    {keys:['H'],action:'Hide / show controls'},
    {keys:['Esc'],action:'Free the cursor'},
  ];
}

export interface AbilityKey { key:string; label:string; alt?:string; ability?:AbilityName|'ping' }

export function getAbilityKeys(role:Role,echo=false):AbilityKey[] {
  if(echo&&role==='human')return [{key:'Q',label:'Ping',ability:'ping'}];
  return role==='entity'
    ?[{key:'1',label:'Slash',alt:'Click',ability:'attack'},{key:'2',label:'Mimic',ability:'whisper'},{key:'3',label:'Disturb',ability:'disturb'},{key:'F',label:'Blackout',ability:'blackout'},{key:'Q',label:'Decoy',ability:'decoy'},{key:'R',label:'Reveal',ability:'reveal'},{key:'E',label:'Snuff'}]
    :[{key:'RMB',label:'Focus'},{key:'R',label:'Flare',alt:'Click',ability:'flare'},{key:'F',label:'Light',ability:'flashlight'},{key:'Q',label:'Scan',ability:'motion'},{key:'E',label:'Use'}];
}

function kbd(keys:string[]):string {
  return keys.map(k=>`<kbd>${escapeHtml(k)}</kbd>`).join('');
}

const HOW_TO_PLAY=`<ol class="howto-steps">
<li><strong>Host</strong> creates a room and shares the invite link.</li>
<li>One player is <strong>The Unseen</strong>; everyone else is <strong>Human</strong>.</li>
<li><strong>Carry the flame.</strong> <kbd>E</kbd> at a lit ward takes its flame as a lantern; <kbd>E</kbd> at a dark ward places it. Dropped lanterns gutter out in 10 s. The Unseen snuffs wards and lanterns. All wards lit starts the <strong>Binding Hour</strong>: one bind wins. All dark starts the <strong>Long Dark</strong>: 45 s and the Unseen wins. At time-out, 3+ lit wards = humans win.</li>
<li><strong>Light is the weapon.</strong> Humans burn the Unseen's veil with a focused beam (hold <kbd>Right-click</kbd>) and flares (<kbd>R</kbd> / <kbd>Click</kbd>). Once it is <strong>UNVEILED</strong>, get within 3 m and hold <kbd>E</kbd> to bind it.</li>
<li><kbd>E</kbd> also revives a downed friend. With respawn off, the fallen become <strong>Echoes</strong> who can <kbd>Q</kbd> ping the Unseen for the living.</li>
<li><strong>The Unseen</strong> stalks to build hunger, then strikes. <kbd>F</kbd> blacks out lights, <kbd>Q</kbd> fakes footsteps, <kbd>E</kbd> snuffs a lit ward. Lit wards burn your veil.</li>
<li>Controls and your objective stay on screen. Press <kbd>H</kbd> to tuck them away.</li>
</ol>`;

function roleCards(localRole?:Role):string {
  return `<div class="role-cards">${(['human','entity'] as Role[]).map(role=>`<div class="role-card role-${role}${localRole===role?' is-you':''}"><div class="role-card-head"><span class="role-glyph" aria-hidden="true"></span><span class="role-card-name">${ROLE_COPY[role].name}</span>${localRole===role?'<span class="you-tag">You</span>':''}</div><p>${escapeHtml(ROLE_COPY[role].line)}</p></div>`).join('')}</div>`;
}

export interface IntroModel { name:string; code:string; invited:boolean }

export function renderIntroMarkup(model:IntroModel):string {
  const code=escapeHtml(model.code);
  return `<div class="panel intro-panel">
<div class="brand">${model.invited?`INVITATION // ROOM ${code}`:'PRIVATE INCIDENT // 03'}</div>
<h1 class="title" data-text="THE UNSEEN">THE UNSEEN</h1>
<p class="tagline">${model.invited?'Your friends are already inside. Pick a name and join them.':'Something walks the halls that you cannot see. Keep together. Keep your light on.'}</p>
<div class="intro-fields"><label for="name">Your name</label><input id="name" maxlength="16" value="${escapeHtml(model.name)}" autocomplete="nickname" spellcheck="false" enterkeyhint="go"></div>
<div class="intro-actions${model.invited?' invited':''}">
<section class="intro-card host-card" aria-labelledby="hostHeading"><h2 id="hostHeading">Host a room</h2><p>Open a private room, then send your friends the invite link.</p><button id="create" class="primary" type="button">Create room</button></section>
<section id="joinCodeField" class="intro-card join-card join-code" aria-labelledby="joinHeading"><h2 id="joinHeading">Join a friend</h2><label for="code">Room code</label><div class="code-row"><input id="code" class="code-input" maxlength="6" value="${code}" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC123" aria-describedby="joinCodeStatus" enterkeyhint="go"><button id="submitJoin" class="primary" type="button">Join room</button></div><div id="joinCodeStatus" class="join-code-status" role="status"></div></section>
</div>
${roleCards()}
<details class="howto"><summary>How to play</summary>${HOW_TO_PLAY}</details>
<p class="footnote"><kbd>Enter</kbd> continues · headphones recommended</p>
</div>`;
}

export interface StatusModel { kicker:string; title?:string; message:string; tone?:'neutral'|'error'; actions?:string; busy?:boolean }

export function renderStatusMarkup(model:StatusModel):string {
  return `<div class="panel status-panel tone-${model.tone??'neutral'}"${model.busy?' aria-busy="true"':''}><div class="brand">${escapeHtml(model.kicker)}</div><h1 class="title title-md" data-text="${escapeHtml(model.title??'THE UNSEEN')}">${escapeHtml(model.title??'THE UNSEEN')}</h1>${model.busy?'<div class="signal" aria-hidden="true"><span></span><span></span><span></span></div>':''}<p class="tagline" role="${model.tone==='error'?'alert':'status'}">${escapeHtml(model.message)}</p>${model.actions?`<div class="status-actions">${model.actions}</div>`:''}</div>`;
}

export interface LobbyModel {
  snapshot:RoomSnapshot;
  localId:string;
  startReason?:string;
  result?:string;
  /** Server-declared winner of the last round, when the server sends one. */
  winner?:ServerRoundWinner;
}

const RESULT_HEADLINE={human:'HUMANS WIN',entity:'THE UNSEEN WINS',neutral:'ROUND OVER'} as const;

export function renderResultMarkup(result:string,serverWinner?:ServerRoundWinner):string {
  const winner=resolveRoundWinner(serverWinner,result);
  return `<div class="result-card result-${winner}" role="status"><div class="result-kicker">Last round</div><div class="result-headline">${RESULT_HEADLINE[winner]}</div><div class="result-text">${escapeHtml(result)}</div></div>`;
}

function playerRow(p:PlayerState,snapshot:RoomSnapshot,localId:string,host:boolean):string {
  const name=escapeHtml(p.name);
  const isHost=p.id===snapshot.hostId;
  const isYou=p.id===localId;
  const assign=host?`<div class="host-actions" role="group" aria-label="Role for ${name}"><button type="button" class="role-button${p.role==='human'?' active':''}" data-role="${escapeHtml(p.id)}" data-value="human" aria-pressed="${p.role==='human'}" aria-label="Assign ${name} as Human">Human</button><button type="button" class="role-button${p.role==='entity'?' active':''}" data-role="${escapeHtml(p.id)}" data-value="entity" aria-pressed="${p.role==='entity'}" aria-label="Assign ${name} as The Unseen">Unseen</button></div>`:'';
  return `<li class="player-row${isYou?' is-you':''}"><span class="player-name">${name}${isYou?'<span class="you-tag">You</span>':''}${isHost?'<span class="host-tag" title="Host">Host</span>':''}</span><span class="player-side"><span class="player-role role-badge-${p.role}">${p.role==='entity'?'THE UNSEEN':'HUMAN'}</span>${assign}</span></li>`;
}

export function renderRoomLobbyMarkup(model:LobbyModel):string {
  const {snapshot,localId}=model;
  const host=snapshot.hostId===localId;
  const local=snapshot.players.find(p=>p.id===localId);
  const dis=host?'':' disabled';
  const code=escapeHtml(snapshot.roomCode);
  const s=snapshot.settings;
  const mapOptions=getMapOptions();
  const currentMap=mapOptions.find(m=>m.id===snapshot.mapId);
  const hostName=snapshot.players.find(p=>p.id===snapshot.hostId)?.name??'the host';
  const roundOptions=[600000,900000,1200000];
  if(!roundOptions.includes(s.roundLength))roundOptions.push(s.roundLength);
  return `<div class="panel room-panel">
<header class="room-head">
<div class="room-head-text"><div class="brand">${host?'YOU ARE HOSTING':'JOINED'} // ${snapshot.players.length}/8 PLAYERS</div><h1 class="title title-sm" data-text="${snapshot.mode==='hunt'?'THE HUNT':'SANDBOX'}">${snapshot.mode==='hunt'?'THE HUNT':'SANDBOX'}</h1><p class="tagline">${escapeHtml(currentMap?.name??'Unknown map')} · ${snapshot.mode==='hunt'?`${Math.round(s.roundLength/60000)} min round`:'no timer, no pressure'}</p></div>
<div class="room-code-card"><div class="section-title">Room code</div><div class="room-code" id="roomCode" aria-label="Room code ${code.split('').join(' ')}">${code}</div><div class="copy-row"><button id="copyInvite" class="primary" type="button">Copy invite link</button><button id="copyCode" class="secondary" type="button">Copy code</button></div><div id="copyStatus" class="copy-status" role="status"></div></div>
</header>
${model.result?renderResultMarkup(model.result,model.winner):''}
<div class="lobby-grid">
<section class="players" aria-labelledby="playersHeading"><div class="section-title" id="playersHeading">Players ${snapshot.players.length}/8${host?' · tap a role to assign':''}</div><ul class="player-list">${snapshot.players.map(p=>playerRow(p,snapshot,localId,host)).join('')}</ul>${snapshot.players.length<2?'<p class="muted small">Waiting for friends? Send the invite link. You can also start solo to explore.</p>':''}</section>
<section class="settings" aria-labelledby="settingsHeading"><div class="section-title" id="settingsHeading">${host?'Host settings':`Settings · set by ${escapeHtml(hostName)}`}</div>
<label class="setting"><span>Map</span><select id="map"${dis}>${mapOptions.map(m=>`<option value="${escapeHtml(m.id)}"${m.id===snapshot.mapId?' selected':''}>${escapeHtml(m.name)}</option>`).join('')}</select></label>
${currentMap?.blurb?`<p class="setting-hint">${escapeHtml(currentMap.blurb)}</p>`:''}
<label class="setting"><span>Mode</span><select id="mode"${dis}><option value="hunt"${snapshot.mode==='hunt'?' selected':''}>Hunt</option><option value="sandbox"${snapshot.mode==='sandbox'?' selected':''}>Sandbox</option></select></label>
<p class="setting-hint">${snapshot.mode==='hunt'?'Wards decide it: all lit = Binding Hour (one bind wins), all dark = the Long Dark (45 s, Unseen wins), 3+ lit at time-out = humans win.':'Free play. Downed humans recover after 1.5 s.'}</p>
<label class="setting"><span>Round length</span><select id="roundLength"${dis}>${roundOptions.map(v=>`<option value="${v}"${s.roundLength===v?' selected':''}>${Math.round(v/60000)} min</option>`).join('')}</select></label>
<label class="setting"><span>Human health</span><input id="health" type="number" min="25" max="200" step="5" value="${s.humanHealth}" inputmode="numeric"${dis}></label>
<label class="setting setting-check"><span>Respawn humans</span><input id="respawn" class="checkbox" type="checkbox"${s.respawn?' checked':''}${dis}></label>
</section>
</div>
${roleCards(local?.role)}
<details class="howto"><summary>How to play</summary>${HOW_TO_PLAY}</details>
<div class="lobby-actions"><span id="startReason" class="start-reason" role="status">${escapeHtml(host?(model.startReason??'Ready when you are.'):`Waiting for ${hostName} to start.`)}</span><button id="leave" class="secondary" type="button">Leave</button><button id="start" class="primary" type="button"${host&&!model.startReason?'':' disabled'} aria-describedby="startReason">${host?'Start round':'Host starts'}</button></div>
</div>`;
}

export interface HudModel {
  roomCode:string;
  mode:Mode;
  mapName:string;
  role:Role;
  isHost:boolean;
  respawn:boolean;
  controlsCollapsed:boolean;
  pointerLocked:boolean;
  /** Downed human who became an Echo (respawn off). */
  echo?:boolean;
}

export function renderHudMarkup(m:HudModel):string {
  const entity=m.role==='entity';
  const roleName=ROLE_COPY[m.role].name;
  return `<div class="vignette" id="hudVignette" aria-hidden="true"></div>
<div class="damage-flash" id="damageFlash" aria-hidden="true"></div>
<div class="crosshair${entity?' entity':''}" aria-hidden="true"></div>
<div id="channelBar" class="channel-bar hidden" role="status"><div id="channelLabel" class="channel-label"></div><div class="channel-track"><div id="channelFill" class="channel-fill"></div></div></div>
<div id="motionToast" class="motion-toast hidden" role="status" aria-live="assertive"></div>
<div id="unveilAlert" class="unveil-alert hidden" role="alert"></div>
<div id="phaseBanner" class="phase-banner hidden" role="alert"></div>
<div id="pingArrow" class="ping-arrow hidden" aria-live="polite"></div>
<div id="echoBar" class="echo-bar hidden" role="status"></div>
<div class="hud-area hud-tl">
<div class="topbar"><span class="status-pill role-pill role-${m.role}">${escapeHtml(roleName)}</span><span class="status-pill">${m.mode==='hunt'?'Hunt':'Sandbox'}</span><span class="status-pill pill-map">${escapeHtml(m.mapName)}</span><span id="roundTimer" class="status-pill timer hidden" aria-label="Time remaining. 3 or more lit wards at time-out means the humans win." title="≥3 lit wards at time-out = humans win"></span></div>
<div id="gameInfo" class="game-info role-${m.role}"><div id="gameObjective" class="game-objective"></div><div id="gameObjectiveShort" class="game-objective-short"></div><div id="containment" class="containment hidden" aria-label="Containment progress"></div><ul id="wardList" class="ward-list hidden" aria-label="Wards"></ul><div id="veilMeter" class="meter veil-meter hidden"><div class="meter-row"><span id="veilLabel" class="meter-label">${entity?'Your veil':'Unseen veil'}</span><span id="veilValue" class="meter-value"></span></div><div class="meter-track"><div id="veilFill" class="meter-fill"></div></div></div><div id="statusChips" class="status-chips" aria-live="polite"></div></div>
<section id="controlsPanel" class="controls-panel${m.controlsCollapsed?' collapsed':''}"><button id="controlsToggle" class="controls-toggle" type="button" aria-expanded="${!m.controlsCollapsed}" aria-controls="gameControls"><span>Controls</span><kbd>H</kbd></button><ul id="gameControls" class="game-controls">${getControlEntries(m.role).map(c=>`<li><span class="keys">${kbd(c.keys)}</span><span>${escapeHtml(c.action)}</span></li>`).join('')}</ul></section>
</div>
<div class="hud-area hud-tr"><div class="tray-spacer" aria-hidden="true"></div><div class="room-actions">${m.isHost?'<button id="endRound" class="hud-button end-round" type="button" aria-label="End the round and return everyone to the lobby">End round → lobby</button>':''}<button id="leaveRoom" class="hud-button" type="button" aria-label="Leave room and return to the intro">Leave room</button></div></div>
<div class="hud-area hud-feed"><div id="eventFeed" class="event-feed" role="log" aria-live="polite" aria-relevant="additions"></div></div>
<div class="hud-area hud-bc"><div id="interaction" class="interaction hidden"></div><div id="pointerHint" class="pointer-hint" role="status">${m.pointerLocked?'Mouse captured · Esc releases cursor':'Click the game to capture mouse · Esc releases cursor'}</div></div>
<div class="hud-area hud-bl"><div class="chatbox"><label for="chatInput">Chat <kbd>Enter</kbd></label><input id="chatInput" maxlength="120" placeholder="Say something… Enter to send" autocomplete="off" enterkeyhint="send"></div><div class="vitals"><div id="gear" class="gear">${entity
  ?'<div id="hungerMeter" class="meter hunger-meter hidden"><div class="meter-row"><span id="hungerLabel" class="meter-label">Hunger</span><span id="hungerValue" class="meter-value"></span></div><div class="meter-track"><div id="hungerFill" class="meter-fill"></div></div></div>'
  :'<div id="batteryMeter" class="meter battery-meter hidden"><div class="meter-row"><span id="batteryLabel" class="meter-label">Battery</span><span id="batteryValue" class="meter-value"></span></div><div class="meter-track"><div id="batteryFill" class="meter-fill"></div></div></div><div id="flareMeter" class="flare-meter hidden"><span class="meter-label">Flares</span><span id="flarePips" class="flare-pips"></span></div>'}</div><div class="vitals-row"><span class="health-label" id="healthLabel"></span><span class="health-value" id="healthValue"></span></div><div class="healthbar"><div id="healthFill"></div></div></div></div>
<div class="hud-area hud-br"><div class="abilities" aria-label="Abilities">${getAbilityKeys(m.role,m.echo).map(a=>`<div class="ability"${a.ability?` data-ability="${a.ability}"`:''}><kbd>${escapeHtml(a.key)}</kbd><small>${escapeHtml(a.label)}</small>${a.alt?`<span class="alt">${escapeHtml(a.alt)}</span>`:''}${a.ability?'<span class="cd" aria-hidden="true"></span><span class="badge hidden" aria-hidden="true"></span>':''}</div>`).join('')}</div></div>
<div id="roleBanner" class="role-banner role-${m.role} hidden" role="status"><div class="role-banner-kicker">You are</div><div class="role-banner-name">${escapeHtml(roleName.toUpperCase())}</div><div class="role-banner-line">${escapeHtml(getObjectiveText(m.mode,m.role,m.respawn))}</div></div>
<div id="downOverlay" class="down-overlay hidden" role="alert"></div>`;
}

export function getDownMessage(mode:Mode,respawn:boolean,opts:{revivable?:boolean;reviverName?:string}={}):string {
  if(mode==='sandbox')return 'Recovering… you will be back in a moment.';
  if(opts.reviverName)return `Hold on — ${opts.reviverName} is reviving you.`;
  if(opts.revivable)return respawn
    ?'Hold on — a teammate can revive you (E), or you return at the next safe spawn.'
    :'Hold on — a teammate can revive you. Call for help in chat.';
  if(respawn)return 'You will return at the next safe spawn.';
  return 'You are out for this round. Watch the feed and cheer on the others.';
}

/** HTML for the E context prompt (and the held-prop prompt). */
export function renderInteractionPrompt(prompt:InteractionPrompt):string {
  switch(prompt.kind){
    case 'drop':return `<kbd>E</kbd> Drop <span class="sep">·</span> <kbd>Click</kbd> Throw <span class="sep">·</span> <span class="held">Holding ${escapeHtml(prompt.item)}</span>`;
    case 'bind':return `<kbd>E</kbd> <strong>Bind the Unseen</strong> <span class="sep">·</span> hold`;
    case 'revive':return `<kbd>E</kbd> Revive <strong>${escapeHtml(prompt.name)}</strong>`;
    case 'ward':return `<kbd>E</kbd> Light ward <strong>${escapeHtml(prompt.label)}</strong>`;
    case 'snuff':return `<kbd>E</kbd> Snuff ward <strong>${escapeHtml(prompt.label)}</strong>`;
    case 'take':return `<kbd>E</kbd> Take the flame <span class="sep">·</span> <span class="held">${escapeHtml(prompt.label)}</span>`;
    case 'place':return `<kbd>E</kbd> Place the flame at <strong>${escapeHtml(prompt.label)}</strong>`;
    case 'pickup':return '<kbd>E</kbd> Pick up the lantern';
    case 'snuffLantern':return '<kbd>E</kbd> Snuff the lantern';
    case 'needFlame':return `<span class="held">Ward ${escapeHtml(prompt.label)} is dark</span> <span class="sep">·</span> bring a flame from a lit ward`;
    case 'grab':return `<kbd>E</kbd> Grab ${escapeHtml(prompt.item)}`;
    default:return '';
  }
}

export function renderLightMarkup(view:LightView):string {
  const pips=view.labels.map(w=>`<span class="pip${w.lit?' on':''}" title="${escapeHtml(w.label)}: ${w.lit?'lit':'dark'}"></span>`).join('');
  return `<span class="containment-label">Light</span><span class="pips">${pips}</span><span class="containment-count">${view.lit}/${view.total}</span>`;
}

export function renderContainmentMarkup(view:ContainmentView):string {
  const pips=Array.from({length:view.goal},(_,i)=>`<span class="pip${i<view.value?' on':''}"></span>`).join('');
  return `<span class="containment-label">Containment</span><span class="pips">${pips}</span><span class="containment-count">${view.value}/${view.goal}</span>`;
}

const WARD_STATE_TEXT:Record<WardDisplayState,string>={lit:'Lit',snuffing:'Snuffing!',channeling:'Kindling',dark:'Dark'};
export function renderWardListMarkup(wards:Array<{ward:WardState;state:WardDisplayState}>):string {
  return wards.map(({ward,state})=>`<li class="ward ward-${state}"><span class="ward-dot" aria-hidden="true"></span><span class="ward-name">${escapeHtml(ward.label)}</span><span class="ward-state">${WARD_STATE_TEXT[state]}${state==='channeling'&&ward.progress>0?` ${Math.round(Math.min(1,ward.progress)*100)}%`:''}</span></li>`).join('');
}
