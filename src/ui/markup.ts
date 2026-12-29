// Pure HTML builders for the lobby and HUD. No DOM access here so the copy is unit-testable.
import type { AbilityName, Mode, PlayerState, Role, RoomSnapshot, RoundWinner as ServerRoundWinner, WardState } from '../../shared/protocol';
import { MAP_IDS, getMap } from '../../shared/maps/registry';
import { DEFAULT_TOOL, PRIMARY_WEAPONS, TOOL_KINDS, type PrimaryWeapon, type ToolKind } from '../../shared/wave3';
import { type ContainmentView, type InteractionPrompt, type LightView, loadoutLabel, resolveRoundWinner, roleDisplayName, TOOL_COPY, type WardDisplayState, WEAPON_COPY } from './hudState';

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

/** Purge: soldiers with guns vs a killable Unseen. */
export const PURGE_ROLE_COPY:Record<Role,{name:string;line:string}>={
  human:{name:'Soldier',line:'Kill the Unseen. Click fires, R reloads, Q swaps to your pistol. Every shot gives away where you are: stick together and revive the downed with E.'},
  entity:{name:'The Unseen',line:'You can die here. Down every soldier or outlast the clock. Cling to walls (Space), pounce (Click), and feed on the downed (hold E) to heal.'},
};

export function getRoleCopy(role:Role,mode?:Mode):{name:string;line:string} {
  return mode==='purge'?PURGE_ROLE_COPY[role]:ROLE_COPY[role];
}

export const MODE_COPY:Record<Mode,{name:string;title:string;option:string;hint:string}>={
  hunt:{name:'Hunt',title:'THE HUNT',option:'Hunt — carry the flame, bind the Unseen',hint:'Wards decide it: all lit = Binding Hour (one bind wins), all dark = the Long Dark (45 s, Unseen wins), 3+ lit at time-out = humans win.'},
  purge:{name:'Purge',title:'THE PURGE',option:'Purge — soldiers vs a killable Unseen',hint:'Soldiers win by killing the Unseen. It wins by downing every soldier or surviving the clock. Gunfire gives you away; it heals by feeding on the downed.'},
  sandbox:{name:'Sandbox',title:'SANDBOX',option:'Sandbox — free play, no win condition',hint:'Free play. Downed humans recover after 1.5 s.'},
};

export function getObjectiveText(mode:Mode,role:Role,respawn:boolean,goal=4):string {
  if(mode==='sandbox')return 'Sandbox: explore, try every ability, throw things. No win condition.';
  if(mode==='purge')return role==='human'
    ?'Kill the Unseen before time runs out. Gunfire gives you away: stay together and revive the downed (E).'
    :'Down every soldier, or survive until time-out. Feed on the downed (hold E) to heal.';
  void goal;
  if(role==='human')return 'Carry the flame between wards. Light them all, then bind the Unseen. (3+ lit at time-out also wins.)';
  return respawn
    ?'Snuff the wards and lanterns. Bring the Long Dark. (Respawn is on: downed humans come back.)'
    :'Snuff the wards and lanterns. Bring the Long Dark. (All dark for 45 s, or under 3 lit at time-out, and you win.)';
}

/** One-line objective for narrow screens. */
export function getObjectiveShortText(mode:Mode,role:Role,goal=4):string {
  if(mode==='sandbox')return 'Sandbox · free play';
  if(mode==='purge')return role==='human'?'Kill the Unseen · stay together':'Down every soldier · survive the clock';
  void goal;
  return role==='human'?'Carry the flame · light every ward':'Snuff wards + lanterns · bring the dark';
}

export interface ControlEntry { keys:string[]; action:string }

export interface LoadoutContext { mode?:Mode; tool?:ToolKind }

const TOOL_ACTION:Record<ToolKind,string>={
  camera:'Instant camera: flash a photo (catches the Unseen)',
  scanner:'Scanner: direction + distance to the Unseen',
  medkit:'Med kit: heal yourself or a downed friend',
  battery:'Spare battery: refill your flashlight',
};

export function getControlEntries(role:Role,ctx:LoadoutContext={}):ControlEntry[] {
  const purge=ctx.mode==='purge';
  const roleEntries:ControlEntry[]=role==='entity'
    ?[
      {keys:['1','Click'],action:'Slash (hunger empowers it)'},
      {keys:['Click'],action:'While clinging: pounce (knocks a human down)'},
      {keys:['2'],action:'Mimic a stolen voice ahead (or whisper)'},
      {keys:['3'],action:'Disturb nearest prop'},
      {keys:['F'],action:'Blackout: lights die (10 m)'},
      {keys:['Q'],action:'Decoy footsteps ahead'},
      {keys:['R'],action:'Reveal surge (slows you)'},
      purge
        ?{keys:['E'],action:'Hold on a downed soldier: feed (heals you) / grab prop'}
        :{keys:['E'],action:'Snuff lit ward or lantern / grab prop'},
    ]
    :purge
      ?[
        {keys:['Click'],action:'Fire (every shot is heard)'},
        {keys:['R'],action:'Reload'},
        {keys:['Q'],action:'Swap: primary ⇄ pistol'},
        {keys:['F'],action:'Flashlight (uses battery)'},
        {keys:['E'],action:'Revive a downed teammate / grab'},
        {keys:['V'],action:'Hold: walkie-talkie (the Unseen hears the squelch)'},
      ]
      :[
        {keys:['E'],action:'Use: take / place the flame, bind, revive, grab'},
        {keys:['Right-click'],action:'Focus beam (burns the Unseen, drains battery)'},
        {keys:['R','Click'],action:'Stun flare (limited charges)'},
        {keys:['F'],action:'Flashlight (uses battery)'},
        {keys:['Q'],action:'Motion scan (direction only)'},
        {keys:['G'],action:ctx.tool?TOOL_ACTION[ctx.tool]??'Use your tool':'Use your tool (picked in the lobby)'},
        {keys:['V'],action:'Hold: walkie-talkie (the Unseen hears the squelch)'},
      ];
  return [
    {keys:['W','A','S','D'],action:'Move'},
    {keys:['Mouse'],action:'Look (click game to capture)'},
    {keys:['Shift'],action:'Sprint'},
    {keys:['C'],action:role==='entity'?'Crouch (still 2 s = ambush)':'Crouch'},
    {keys:['Space'],action:role==='entity'?'Jump · next to a wall: cling / let go':'Jump'},
    ...roleEntries,
    {keys:['Click'],action:'Throw held prop'},
    {keys:['Enter'],action:'Chat'},
    {keys:['H'],action:'Hide / show controls'},
    {keys:['Esc'],action:'Free the cursor'},
  ];
}

export interface AbilityKey { key:string; label:string; alt?:string; ability?:AbilityName|'ping' }

/**
 * HUD keycaps. Without `ctx` this is the pre-wave-3 set (kept for older callers); with a mode it
 * adds cling / pounce for the Unseen, the G tool for Hunt humans, and the soldier kit in Purge.
 */
export function getAbilityKeys(role:Role,echo=false,ctx?:LoadoutContext):AbilityKey[] {
  if(echo&&role==='human')return [{key:'Q',label:'Ping',ability:'ping'}];
  if(ctx){
    if(role==='entity')return [{key:'1',label:'Slash',alt:'Click',ability:'attack'},{key:'2',label:'Mimic',ability:'whisper'},{key:'3',label:'Disturb',ability:'disturb'},{key:'F',label:'Blackout',ability:'blackout'},{key:'Q',label:'Decoy',ability:'decoy'},{key:'R',label:'Reveal',ability:'reveal'},{key:'Space',label:'Cling',ability:'cling'},{key:'Click',label:'Pounce',ability:'pounce'},{key:'E',label:ctx.mode==='purge'?'Feed':'Snuff'}];
    if(ctx.mode==='purge')return [{key:'Click',label:'Fire'},{key:'R',label:'Reload',ability:'reload'},{key:'Q',label:'Swap',ability:'swap'},{key:'F',label:'Light',ability:'flashlight'},{key:'E',label:'Revive'},{key:'V',label:'Radio'}];
    return [{key:'RMB',label:'Focus'},{key:'R',label:'Flare',alt:'Click',ability:'flare'},{key:'F',label:'Light',ability:'flashlight'},{key:'Q',label:'Scan',ability:'motion'},{key:'G',label:ctx.tool?TOOL_COPY[ctx.tool]?.key??'Tool':'Tool',ability:'tool'},{key:'E',label:'Use'}];
  }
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
<li><strong>Tools.</strong> Each human picks one in the lobby and uses it with <kbd>G</kbd>: instant camera (catch the Unseen on film), scanner (direction + distance), med kit or spare battery.</li>
<li><strong>The Unseen</strong> stalks to build hunger, then strikes. <kbd>F</kbd> blacks out lights, <kbd>Q</kbd> fakes footsteps, <kbd>E</kbd> snuffs a lit ward. Lit wards burn your veil. <kbd>Space</kbd> next to a wall clings to it; <kbd>Click</kbd> while clinging pounces and knocks a human down.</li>
<li><strong>Omens</strong> strike mid-round and bend a rule for a while. Read the banner at the top.</li>
<li><strong>Purge mode:</strong> soldiers vs a killable Unseen. Pick a rifle or shotgun (the pistol is always carried): <kbd>Click</kbd> fire, <kbd>R</kbd> reload, <kbd>Q</kbd> swap, <kbd>F</kbd> flashlight, <kbd>E</kbd> revive. Soldiers win by killing it; it wins by downing every soldier or surviving the clock. Gunfire gives you away, and it heals by feeding on the downed.</li>
<li>When the round ends, the <strong>reveal reel</strong> replays where the Unseen really was.</li>
<li>Controls and your objective stay on screen. Press <kbd>H</kbd> to tuck them away.</li>
</ol>`;

function roleCards(localRole?:Role,mode?:Mode):string {
  return `<div class="role-cards">${(['human','entity'] as Role[]).map(role=>{const copy=getRoleCopy(role,mode);return `<div class="role-card role-${role}${localRole===role?' is-you':''}"><div class="role-card-head"><span class="role-glyph" aria-hidden="true"></span><span class="role-card-name">${escapeHtml(copy.name)}</span>${localRole===role?'<span class="you-tag">You</span>':''}</div><p>${escapeHtml(copy.line)}</p></div>`;}).join('')}</div>`;
}

export interface LoadoutModel { mode:Mode; local?:Pick<PlayerState,'role'|'tool'|'primary'> }

/**
 * Per-player loadout picker. Buttons carry `data-loadout="tool"|"primary"` and `data-value`;
 * wire them with `bindLoadout` (dom.ts). Hunt / Sandbox: one tool for G. Purge: rifle or shotgun.
 */
export function renderLoadoutMarkup(model:LoadoutModel):string {
  const purge=model.mode==='purge';
  const entity=model.local?.role==='entity';
  const note=entity?`<p class="loadout-note">You are the Unseen: you carry nothing. This pick is kept for when you play ${purge?'a soldier':'human'}.</p>`:'';
  if(purge){
    const chosen:PrimaryWeapon=model.local?.primary&&PRIMARY_WEAPONS.includes(model.local.primary)?model.local.primary:'rifle';
    const cards=PRIMARY_WEAPONS.map(w=>loadoutCard('primary',w,WEAPON_COPY[w].name,WEAPON_COPY[w].mag,WEAPON_COPY[w].line,w===chosen)).join('');
    return `<section class="loadout${entity?' is-entity':''}" aria-labelledby="loadoutHeading"><div class="section-title" id="loadoutHeading">Your weapon · pistol always carried (Q)</div>${note}<div class="loadout-cards" role="group" aria-label="Primary weapon">${cards}</div></section>`;
  }
  const chosen:ToolKind=model.local?.tool&&TOOL_KINDS.includes(model.local.tool)?model.local.tool:DEFAULT_TOOL;
  const cards=TOOL_KINDS.map(t=>loadoutCard('tool',t,TOOL_COPY[t].name,TOOL_COPY[t].charges,TOOL_COPY[t].line,t===chosen)).join('');
  return `<section class="loadout${entity?' is-entity':''}" aria-labelledby="loadoutHeading"><div class="section-title" id="loadoutHeading">Your tool · use it with <kbd>G</kbd></div>${note}<div class="loadout-cards" role="group" aria-label="Tool">${cards}</div></section>`;
}

function loadoutCard(kind:'tool'|'primary',value:string,name:string,meta:string,line:string,pressed:boolean):string {
  return `<button type="button" class="loadout-card loadout-${escapeHtml(value)}" data-loadout="${kind}" data-value="${escapeHtml(value)}" aria-pressed="${pressed}"><span class="loadout-icon" aria-hidden="true"></span><span class="loadout-name">${escapeHtml(name)}</span><span class="loadout-meta">${escapeHtml(meta)}</span><span class="loadout-line">${escapeHtml(line)}</span></button>`;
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
  const gear=loadoutLabel(p,snapshot.mode);
  const side=roleDisplayName(p.role,snapshot.mode).toUpperCase();
  return `<li class="player-row${isYou?' is-you':''}"><span class="player-name">${name}${isYou?'<span class="you-tag">You</span>':''}${isHost?'<span class="host-tag" title="Host">Host</span>':''}</span><span class="player-side">${gear?`<span class="loadout-tag" title="Loadout">${escapeHtml(gear)}</span>`:''}<span class="player-role role-badge-${p.role}">${escapeHtml(side)}</span>${assign}</span></li>`;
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
  const roundOptions=snapshot.mode==='purge'?[300000,480000,600000]:[600000,900000,1200000];
  const modeCopy=MODE_COPY[snapshot.mode]??MODE_COPY.hunt;
  if(!roundOptions.includes(s.roundLength))roundOptions.push(s.roundLength);
  return `<div class="panel room-panel">
<header class="room-head">
<div class="room-head-text"><div class="brand">${host?'YOU ARE HOSTING':'JOINED'} // ${snapshot.players.length}/8 PLAYERS</div><h1 class="title title-sm" data-text="${modeCopy.title}">${modeCopy.title}</h1><p class="tagline">${escapeHtml(currentMap?.name??'Unknown map')} · ${snapshot.mode==='sandbox'?'no timer, no pressure':`${Math.round(s.roundLength/60000)} min round`}</p></div>
<div class="room-code-card"><div class="section-title">Room code</div><div class="room-code" id="roomCode" aria-label="Room code ${code.split('').join(' ')}">${code}</div><div class="copy-row"><button id="copyInvite" class="primary" type="button">Copy invite link</button><button id="copyCode" class="secondary" type="button">Copy code</button></div><div id="copyStatus" class="copy-status" role="status"></div></div>
</header>
${model.result?renderResultMarkup(model.result,model.winner):''}
<div class="lobby-grid">
<section class="players" aria-labelledby="playersHeading"><div class="section-title" id="playersHeading">Players ${snapshot.players.length}/8${host?' · tap a role to assign':''}</div><ul class="player-list">${snapshot.players.map(p=>playerRow(p,snapshot,localId,host)).join('')}</ul>${snapshot.players.length<2?'<p class="muted small">Waiting for friends? Send the invite link. You can also start solo to explore.</p>':''}</section>
<section class="settings" aria-labelledby="settingsHeading"><div class="section-title" id="settingsHeading">${host?'Host settings':`Settings · set by ${escapeHtml(hostName)}`}</div>
<label class="setting"><span>Map</span><select id="map"${dis}>${mapOptions.map(m=>`<option value="${escapeHtml(m.id)}"${m.id===snapshot.mapId?' selected':''}>${escapeHtml(m.name)}</option>`).join('')}</select></label>
${currentMap?.blurb?`<p class="setting-hint">${escapeHtml(currentMap.blurb)}</p>`:''}
<label class="setting setting-mode"><span>Mode</span><select id="mode"${dis}>${(['hunt','purge','sandbox'] as Mode[]).map(m=>`<option value="${m}"${snapshot.mode===m?' selected':''}>${escapeHtml(MODE_COPY[m].option)}</option>`).join('')}</select></label>
<p class="setting-hint" id="modeHint">${escapeHtml(modeCopy.hint)}</p>
<label class="setting"><span>Round length</span><select id="roundLength"${dis}>${roundOptions.map(v=>`<option value="${v}"${s.roundLength===v?' selected':''}>${Math.round(v/60000)} min</option>`).join('')}</select></label>
<label class="setting"><span>${snapshot.mode==='purge'?'Soldier health':'Human health'}</span><input id="health" type="number" min="25" max="200" step="5" value="${s.humanHealth}" inputmode="numeric"${dis}></label>
<label class="setting setting-check"><span>Respawn humans</span><input id="respawn" class="checkbox" type="checkbox"${s.respawn?' checked':''}${dis}></label>
</section>
</div>
${renderLoadoutMarkup({mode:snapshot.mode,local})}
${roleCards(local?.role,snapshot.mode)}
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
  /** Hunt / Sandbox human tool (labels the G keycap; the live label also updates from the snapshot). */
  tool?:ToolKind;
}

export function renderHudMarkup(m:HudModel):string {
  const entity=m.role==='entity';
  const purge=m.mode==='purge';
  const soldier=purge&&!entity;
  const roleName=getRoleCopy(m.role,m.mode).name;
  const timerLabel=purge?'Time remaining. If the Unseen survives until time-out, it wins.':'Time remaining. 3 or more lit wards at time-out means the humans win.';
  const timerTitle=purge?'Unseen alive at time-out = it wins':'≥3 lit wards at time-out = humans win';
  return `<div class="vignette" id="hudVignette" aria-hidden="true"></div>
<div class="damage-flash" id="damageFlash" aria-hidden="true"></div>
<div class="crosshair${entity?' entity':''}${soldier?' soldier':''}" aria-hidden="true"></div>
<div id="hitMarker" class="hit-marker" aria-hidden="true"></div>
<div id="clingChip" class="cling-chip hidden" role="status"></div>
<div id="knockOverlay" class="knock-overlay hidden" role="alert"></div>
<div id="scanToast" class="motion-toast scan-toast hidden" role="status" aria-live="assertive"></div>
<div id="omenBanner" class="omen-banner hidden" role="alert"></div>
<div id="polaroidStack" class="polaroid-stack" aria-live="polite"></div>
<div class="hud-area hud-tc"><div id="omenChip" class="omen-chip hidden" role="status"></div><div id="bossBar" class="boss-bar hidden" role="meter" aria-label="${entity?'Your health':'The Unseen health'}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100"><div class="boss-row"><span id="bossLabel" class="boss-label">${entity?'Your body':'The Unseen'}</span><span id="bossValue" class="boss-value"></span></div><div class="boss-track"><div id="bossLag" class="boss-lag"></div><div id="bossFill" class="boss-fill"></div></div></div><div id="squadCount" class="squad-count hidden"></div></div>
<div id="channelBar" class="channel-bar hidden" role="status"><div id="channelLabel" class="channel-label"></div><div class="channel-track"><div id="channelFill" class="channel-fill"></div></div></div>
<div id="motionToast" class="motion-toast hidden" role="status" aria-live="assertive"></div>
<div id="unveilAlert" class="unveil-alert hidden" role="alert"></div>
<div id="phaseBanner" class="phase-banner hidden" role="alert"></div>
<div id="pingArrow" class="ping-arrow hidden" aria-live="polite"></div>
<div id="echoBar" class="echo-bar hidden" role="status"></div>
<div class="hud-area hud-tl">
<div class="topbar"><span class="status-pill role-pill role-${m.role}">${escapeHtml(roleName)}</span><span class="status-pill">${escapeHtml((MODE_COPY[m.mode]??MODE_COPY.hunt).name)}</span><span class="status-pill pill-map">${escapeHtml(m.mapName)}</span><span id="roundTimer" class="status-pill timer hidden" aria-label="${timerLabel}" title="${timerTitle}"></span></div>
<div id="gameInfo" class="game-info role-${m.role}"><div id="gameObjective" class="game-objective"></div><div id="gameObjectiveShort" class="game-objective-short"></div><div id="containment" class="containment hidden" aria-label="Containment progress"></div><ul id="wardList" class="ward-list hidden" aria-label="Wards"></ul><div id="veilMeter" class="meter veil-meter hidden"><div class="meter-row"><span id="veilLabel" class="meter-label">${entity?'Your veil':'Unseen veil'}</span><span id="veilValue" class="meter-value"></span></div><div class="meter-track"><div id="veilFill" class="meter-fill"></div></div></div><div id="statusChips" class="status-chips" aria-live="polite"></div></div>
<section id="controlsPanel" class="controls-panel${m.controlsCollapsed?' collapsed':''}"><button id="controlsToggle" class="controls-toggle" type="button" aria-expanded="${!m.controlsCollapsed}" aria-controls="gameControls"><span>Controls</span><kbd>H</kbd></button><ul id="gameControls" class="game-controls">${getControlEntries(m.role,{mode:m.mode,tool:m.tool}).map(c=>`<li><span class="keys">${kbd(c.keys)}</span><span>${escapeHtml(c.action)}</span></li>`).join('')}</ul></section>
</div>
<div class="hud-area hud-tr"><div class="tray-spacer" aria-hidden="true"></div><div class="room-actions">${m.isHost?'<button id="endRound" class="hud-button end-round" type="button" aria-label="End the round and return everyone to the lobby">End round → lobby</button>':''}<button id="leaveRoom" class="hud-button" type="button" aria-label="Leave room and return to the intro">Leave room</button></div></div>
<div class="hud-area hud-feed"><div id="eventFeed" class="event-feed" role="log" aria-live="polite" aria-relevant="additions"></div></div>
<div class="hud-area hud-bc"><div id="interaction" class="interaction hidden"></div><div id="pointerHint" class="pointer-hint" role="status">${m.pointerLocked?'Mouse captured · Esc releases cursor':'Click the game to capture mouse · Esc releases cursor'}</div></div>
<div class="hud-area hud-bl"><div class="chatbox"><label for="chatInput">Chat <kbd>Enter</kbd></label><input id="chatInput" maxlength="120" placeholder="Say something… Enter to send" autocomplete="off" enterkeyhint="send"></div><div class="vitals"><div id="gear" class="gear">${entity
  ?'<div id="hungerMeter" class="meter hunger-meter hidden"><div class="meter-row"><span id="hungerLabel" class="meter-label">Hunger</span><span id="hungerValue" class="meter-value"></span></div><div class="meter-track"><div id="hungerFill" class="meter-fill"></div></div></div>'
  :`<div id="batteryMeter" class="meter battery-meter hidden"><div class="meter-row"><span id="batteryLabel" class="meter-label">Battery</span><span id="batteryValue" class="meter-value"></span></div><div class="meter-track"><div id="batteryFill" class="meter-fill"></div></div></div>${soldier?'':'<div id="flareMeter" class="flare-meter hidden"><span class="meter-label">Flares</span><span id="flarePips" class="flare-pips"></span></div>'}`}</div><div class="vitals-row"><span class="health-label" id="healthLabel"></span><span class="health-value" id="healthValue"></span></div><div class="healthbar"><div id="healthFill"></div></div></div></div>
<div class="hud-area hud-br">${soldier?renderWeaponPanelMarkup():''}<div class="abilities" aria-label="Abilities">${getAbilityKeys(m.role,m.echo,{mode:m.mode,tool:m.tool}).map(a=>`<div class="ability${a.key.length>3?' wide-key':''}"${a.ability?` data-ability="${a.ability}"`:''}><kbd>${escapeHtml(a.key)}</kbd><small>${escapeHtml(a.label)}</small>${a.alt?`<span class="alt">${escapeHtml(a.alt)}</span>`:''}${a.ability?'<span class="cd" aria-hidden="true"></span><span class="badge hidden" aria-hidden="true"></span>':''}${a.ability==='tool'?'<span class="charges hidden" aria-hidden="true"></span>':''}</div>`).join('')}</div></div>
<div id="roleBanner" class="role-banner role-${m.role} hidden" role="status"><div class="role-banner-kicker">You are</div><div class="role-banner-name">${escapeHtml(roleName.toUpperCase())}</div><div class="role-banner-line">${escapeHtml(getObjectiveText(m.mode,m.role,m.respawn))}</div></div>
<div id="downOverlay" class="down-overlay hidden" role="alert"></div>`;
}

/** Soldier ammo block (Purge). Filled by the wave-3 HUD controller. */
export function renderWeaponPanelMarkup():string {
  return `<div id="weaponPanel" class="weapon-panel hidden" aria-label="Weapon"><div class="weapon-row"><span id="weaponName" class="weapon-name"></span><span class="weapon-ammo" aria-label="Ammo: magazine / reserve"><span id="ammoMag" class="ammo-mag"></span><span class="ammo-sep">/</span><span id="ammoReserve" class="ammo-reserve"></span></span></div><div id="reloadTrack" class="reload-track hidden" aria-hidden="true"><div id="reloadFill" class="reload-fill"></div></div><div class="weapon-foot"><span id="ammoHint" class="ammo-hint" role="status"></span><span id="weaponSwap" class="weapon-swap"></span></div></div>`;
}

export function getDownMessage(mode:Mode,respawn:boolean,opts:{revivable?:boolean;reviverName?:string}={}):string {
  if(mode==='sandbox')return 'Recovering… you will be back in a moment.';
  if(opts.reviverName)return `Hold on — ${opts.reviverName} is reviving you.`;
  if(mode==='purge')return opts.revivable
    ?'Hold on — a soldier can revive you (E). If the Unseen feeds on you first, you are out.'
    :'You are out for this round. Watch the feed and cheer on the squad.';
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
    case 'feed':return `<kbd>E</kbd> Feed on <strong>${escapeHtml(prompt.name)}</strong> <span class="sep">·</span> hold`;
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

/** Omen banner content (big title + rule line). */
export function renderOmenBannerMarkup(title:string,line:string):string {
  return `<div class="omen-kicker">An omen</div><div class="omen-title">${escapeHtml(title)}</div><div class="omen-line">${escapeHtml(line)}</div>`;
}
