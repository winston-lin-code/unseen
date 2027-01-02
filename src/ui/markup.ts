import { HAUNT_DOOR_REACH } from '../../shared/doors';
// Pure HTML builders for the lobby and HUD. No DOM access here so the copy is unit-testable.
import { VOICE_DISCLOSURE_TEXT } from '../../shared/voiceProtocol';
import { METER_BARS, micMarkup } from '../voice/ui';
import type { AbilityName, Mode, PlayerState, Role, RoomSnapshot, RoundWinner as ServerRoundWinner, WardState } from '../../shared/protocol';
import { huntClock } from './huntGuide';
import { clockRule, winSentence } from '../../shared/outcomes';
import { PREY_RANGE, HAUNT_COOLDOWN_MS } from '../../shared/fear';
import { LEAP_COST } from '../../shared/unseenMove';
import { reelHeadline } from '../reel/reelMath';
import { MAP_IDS, getMap } from '../../shared/maps/registry';
import { CROWD_GRACE_MS, CROWD_RADIUS, AMBUSH_STILL_MS, BIND_RANGE, BLACKOUT_RADIUS, FLARE_RANGE, LANTERN_GUTTER_MS, LONG_DARK_MS, TIMER_WIN_LIT_WARDS } from '../../shared/features';
import { DEFAULT_TOOL, NEXT_ROUND_MS, PRIMARY_WEAPONS, PURGE_ROUND_MS, TOOL_KINDS, type PrimaryWeapon, type ToolKind } from '../../shared/wave3';
import { type ContainmentView, type InteractionPrompt, type KeycapSlot, type LightView, loadoutLabel, resolveRoundWinner, roleDisplayName, secondsText, toolBlurb, TOOL_COPY, type WardDisplayState, WEAPON_COPY } from './hudState';
import { icon, keycapIcon, toolIcon } from './icons';

const ESCAPES:Record<string,string>={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};

/** Escapes text for element content and quoted attribute values. */
export function escapeHtml(text:string):string {
  return String(text).replace(/[&<>"']/g,ch=>ESCAPES[ch]);
}

export const MAP_BLURBS:Record<string,string>={
  'starfall-galleria':'A mall that closed on Christmas Eve 1986. The tree is still lit.',
  'grand-aspen':'A snowbound hotel: long carpets, a dead ballroom, a hedge maze.',
  'merriweather-pier':'An abandoned fairground. Mirrors show what your eyes cannot.',
  'hollow-lane':'A too-quiet street of yards, fences and alleys.',
  'ashgrove-manor':'A decaying manor of long halls and galleries.',
  'sterling-house':'A snowed-in office, hours after the Christmas party.',
  'orpheum-theatre':'A shuttered picture palace: red plush, a deep stage, a film still running.',
  'halcyon-ferry':'A night ferry adrift: steel passages, silent engines, a black sea.',
};

export function getMapOptions():Array<{id:string;name:string;blurb:string}> {
  return MAP_IDS.map(id=>({id,name:getMap(id).name,blurb:MAP_BLURBS[id]??''}));
}

export const ROLE_COPY:Record<Role,{name:string;line:string}>={
  human:{name:'Human',line:'Carry the flame from ward to ward until all are lit, then bind the Unseen. Your light burns its veil. Revive the fallen.'},
  entity:{name:'The Unseen',line:'Put out every ward and hunt in the dark. You are nearly invisible, but light burns your veil and gives you away.'},
};

/** Purge: soldiers with guns vs a killable Unseen. */
export const PURGE_ROLE_COPY:Record<Role,{name:string;line:string}>={
  human:{name:'Soldier',line:'Kill the Unseen before time runs out, or it wins. Nobody gets back up, so cover each other, and look up.'},
  entity:{name:'The Unseen',line:'Fast, nearly invisible, and easy to kill once seen. Leap between walls and ceilings, take them one by one, and feed on the bodies to heal.'},
};

export interface RoleBrief { goal:string; actions:Array<{keys:string[];text:string}> }

/** Round-start teaching: one goal and the three actions that reach it. Everything else is in the controls list. */
export function getRoleBrief(mode:Mode,role:Role):RoleBrief {
  if(mode==='hunt')return role==='human'
    ?{goal:'Light every ward, then bind the Unseen to win.',actions:[
      {keys:['E'],text:'take a flame at a gold diamond'},
      {keys:['E'],text:'light a hollow diamond and stay still'},
      {keys:['Right-click'],text:'burn its veil, then tap E up close to bind'}]}
    :{goal:`Keep every ward dark for ${secondsText(LONG_DARK_MS)} to win.`,actions:[
      {keys:['E'],text:'snuff a gold ward or dropped lantern'},
      {keys:['Click'],text:'slash the humans carrying flames'},
      {keys:['F'],text:'black out nearby flashlights'}]};
  const pounce={keys:['Space'],text:'leap where you look. You stick to walls and ceilings'};
  if(role==='entity')return mode==='purge'
    ?{goal:'Take every soldier, or outlast the clock.',actions:[pounce,{keys:['Click'],text:'slash. Right-click winds up a stab that kills'},{keys:['E'],text:'feed on a body to heal'}]}
    :{goal:'Free play: try everything.',actions:[{keys:['E'],text:'snuff a lit ward'},{keys:['Click'],text:'slash'},pounce]};
  return mode==='purge'
    ?{goal:'Kill the Unseen before time runs out.',actions:[{keys:['Click'],text:'fire'},{keys:['R'],text:'reload'},{keys:['G'],text:'set a trip alarm on a wall'}]}
    :{goal:'Free play: try everything.',actions:[{keys:['E'],text:'take a flame, place it at a dark ward'},{keys:['Right-click'],text:'hold to burn the Unseen with your light'},{keys:['Click'],text:'flare when it is close'}]};
}

export function getRoleCopy(role:Role,mode?:Mode):{name:string;line:string} {
  return mode==='purge'?PURGE_ROLE_COPY[role]:ROLE_COPY[role];
}

export const MODE_COPY:Record<Mode,{name:string;title:string;option:string;hint:string}>={
  hunt:{name:'Hunt',title:'THE HUNT',option:'Hunt — carry the flame, bind the Unseen',hint:`${winSentence('hunt','humans')} ${winSentence('hunt','entity')}`},
  purge:{name:'Purge',title:'THE PURGE',option:'Purge — guns against the Unseen',hint:`${winSentence('purge','humans')} ${winSentence('purge','entity')} No revives. Kill it and you play it next.`},
  sandbox:{name:'Sandbox',title:'SANDBOX',option:'Sandbox — free play, no win condition',hint:'Add bots to hunt them, or make a bot the Unseen to practice surviving. Everyone gets back up after a few seconds.'},
};

export function getObjectiveText(mode:Mode,role:Role,respawn:boolean,goal=4):string {
  if(mode==='sandbox')return 'Sandbox: explore, try every ability, throw things. No win condition.';
  if(mode==='purge')return role==='human'
    ?'Kill the Unseen before time runs out. Nobody gets back up: stay together, watch the walls and ceilings.'
    :'Take every soldier, or survive until time-out. Feed on the bodies (E) to heal.';
  void goal;
  if(role==='human')return `Carry the flame between wards. Light them all, then bind the Unseen. Burn its veil with light first, then tap E within ${BIND_RANGE} m. Holding ${TIMER_WIN_LIT_WARDS}+ lit at time-out also wins.`;
  return respawn
    ?`Snuff the wards and lanterns. Bring the Long Dark. (All dark for ${secondsText(LONG_DARK_MS)}, or under ${TIMER_WIN_LIT_WARDS} lit at time-out, and you win. Respawn is on: downed humans come back.)`
    :`Snuff the wards and lanterns. Bring the Long Dark. (All dark for ${secondsText(LONG_DARK_MS)}, every human down, or under ${TIMER_WIN_LIT_WARDS} lit at time-out, and you win.)`;
}

/** One-line objective for narrow screens. */
export function getObjectiveShortText(mode:Mode,role:Role,goal=4):string {
  if(mode==='sandbox')return 'Sandbox · free play';
  if(mode==='purge')return role==='human'?'Kill the Unseen':'Take every soldier or outlast the clock';
  void goal;
  return role==='human'?'Light every ward, then bind the Unseen':'Put out every ward';
}

export interface ControlEntry { keys:string[]; action:string }

export interface LoadoutContext { mode?:Mode; tool?:ToolKind; respawn?:boolean }

export function getControlEntries(role:Role,ctx:LoadoutContext={}):ControlEntry[] {
  const purge=ctx.mode==='purge';
  const roleEntries:ControlEntry[]=role==='entity'
    ?[
      {keys:['Click'],action:purge?'Slash (four kill)':'Slash (hunger empowers it)'},
      ...(purge?[{keys:['Right-click'],action:'Stab: a loud wind-up, then one blow kills'},{keys:['G'],action:'Throw a pipe bomb (it hurts you too)'}]:[]),
      {keys:['2'],action:'Speak ahead in a stolen voice (none yet: whisper). You steal one when a human talks near you'},
      {keys:['4'],action:`Aim at a human within ${PREY_RANGE} m. Only they see a figure that creeps closer when they look away`},
      {keys:['5'],action:ctx.mode==='sandbox'?'Jump scare. Playing solo? Preview 4 or 5 on yourself. Hold Shift for previews when bots are present.':`Jump scare the same way. Both powers share a ${HAUNT_COOLDOWN_MS/1000}s cooldown`},
      {keys:['3'],action:'Disturb: set off what you face (alarms, bells, windows), or fling the nearest prop'},
      {keys:['F'],action:`Blackout: lights die within ${BLACKOUT_RADIUS} m`},
      {keys:['X'],action:'Disguise · Copy a survivor for 12s. X drops it. Attack once to unmask, again to strike'},
      {keys:['T'],action:'Stalk · Watch a survivor without attacking. Spend at 10s for a hallucination or 15s for a reveal'},
      {keys:['Q'],action:'Decoy footsteps ahead. At a front door they ring the bell'},
      purge?{keys:['R'],action:'Sense: see soldiers through walls (keep still)'}:{keys:['R'],action:'Reveal: a scare that shows you'},
      purge
        ?{keys:['E'],action:'On a body: feed (heals you) / wreck the machine / grab'}
        :{keys:['E'],action:'Snuff lit ward or lantern / wreck the machine / grab'},
      {keys:['E'],action:`Swing a door within ${HAUNT_DOOR_REACH} m. Click up close to smash it.`},
    ]
    :purge
      ?[
        {keys:['Click'],action:'Fire (every shot is heard)'},
        {keys:['R'],action:'Reload'},
        {keys:['Q'],action:'Swap: primary ⇄ pistol'},
        {keys:['F'],action:'Flashlight (uses battery)'},
        {keys:['G'],action:'Trip alarm: point at a wall within reach'},
        {keys:['E'],action:'Open or close a door / start the machine / grab'},
        {keys:['V'],action:'Hold: walkie-talkie (the Unseen hears the squelch)'},
      ]
      :[
        {keys:['E'],action:'Use a door, take or place a flame, bind, revive or grab'},
        {keys:['Right-click'],action:'Focus beam (burns the Unseen, drains battery)'},
        {keys:['R','Click'],action:`Flare · Marks the Unseen and burns its veil within ${FLARE_RANGE} m`},
        {keys:['F'],action:'Flashlight (uses battery)'},
        {keys:['Q'],action:'Motion scan · Detects movement or decoy steps'},
        {keys:['G'],action:ctx.tool?`${TOOL_COPY[ctx.tool].name} · ${toolBlurb(ctx.tool,ctx.mode??'hunt',ctx.respawn)}`:'Use your tool (picked in the lobby)'},
        {keys:['V'],action:'Hold: walkie-talkie (the Unseen hears the squelch)'},
      ];
  return [
    {keys:['W','A','S','D'],action:'Move'},
    ...(ctx.mode==='sandbox'?[{keys:['Y','U'],action:'Solo scares · Y selects, U previews on yourself'}]:[]),
    {keys:['Mouse'],action:'Look (click game to capture)'},
    {keys:['P'],action:'Full screen'},
    {keys:['Shift'],action:role==='human'?'Sprint leaves blue rings the Unseen can follow. Walk to stop.':'Sprint · Blue rings show running survivors or thrown bait'},
    {keys:['C'],action:role==='entity'?`Crouch (still ${secondsText(AMBUSH_STILL_MS)} = harder slash) · on a wall or ceiling: let go`:'Crouch'},
    {keys:['Space'],action:role==='entity'?'Leap where you look · you stick to walls and ceilings, WASD crawls':'Jump'},
    ...roleEntries,
    ...(role==='human'?[{keys:['E'],action:'Slam an open door on a close pursuer to stagger it'}]:[]),
    {keys:['Click'],action:role==='human'?'Throw a prop to fake a sprint where it lands':'Throw held prop'},
    {keys:['Enter'],action:'Chat'},
    {keys:['M'],action:'Map: small / large / off'},
    {keys:['H'],action:'Hide / show controls'},
    {keys:['Esc'],action:'Free the cursor'},
  ];
}

/** `slot`: keycaps whose label or usability follows the moment (resolveKeycaps). `minor`: smaller cap, second group. */
export interface AbilityKey { key:string; label:string; alt?:string; ability?:AbilityName|'ping'; slot?:KeycapSlot; minor?:boolean }

/**
 * HUD keycaps: three main keys first, then the situational ones, smaller. Click and Space each get
 * one cap whose label follows what the key does right now. Without `ctx` this is the flat
 * pre-wave-3 set (kept for older callers). Alternatives (1 = Slash, R = Flare) are in the controls list.
 */
export function getAbilityKeys(role:Role,echo=false,ctx?:LoadoutContext):AbilityKey[] {
  if(echo&&role==='human')return [{key:'Q',label:'Ping',ability:'ping'}];
  if(ctx){
    if(role==='entity')return [{key:'Click',label:'Slash',ability:'attack',slot:'click'},{key:'Space',label:'Leap',slot:'space'},...(ctx.mode==='purge'?[{key:'RMB',label:'Stab',ability:'stab'} as AbilityKey]:[]),{key:'E',label:ctx.mode==='purge'?'Feed':'Snuff',slot:'use'},...(ctx.mode==='purge'?[{key:'G',label:'Bomb',ability:'bomb',minor:true},{key:'R',label:'Sense',ability:'sense',minor:true}] as AbilityKey[]:[]),{key:'F',label:'Blackout',ability:'blackout',slot:'blackout',minor:true},{key:'Q',label:'Decoy',ability:'decoy',slot:'decoy',minor:true},...(ctx.mode==='purge'?[]:[{key:'R',label:'Reveal',ability:'reveal',minor:true} as AbilityKey]),{key:'2',label:'Mimic',ability:'whisper',minor:true},{key:'3',label:'Disturb',ability:'disturb',slot:'disturb',minor:true}];
    if(ctx.mode==='purge')return [{key:'Click',label:'Fire',slot:'click'},{key:'R',label:'Reload',ability:'reload',slot:'reload'},{key:'E',label:'Use',slot:'use'},{key:'G',label:'Alarm',ability:'alarm',minor:true},{key:'Q',label:'Swap',ability:'swap',minor:true},{key:'F',label:'Light',ability:'flashlight',minor:true},{key:'V',label:'Radio',minor:true}];
    return [{key:'E',label:'Use',slot:'use'},{key:'RMB',label:'Focus',slot:'focus'},{key:'Click',label:'Flare',ability:'flare',slot:'click'},{key:'F',label:'Light',ability:'flashlight',minor:true},{key:'Q',label:'Scan',ability:'motion',minor:true},{key:'G',label:ctx.tool?TOOL_COPY[ctx.tool]?.key??'Tool':'Tool',ability:'tool',minor:true},{key:'V',label:'Radio',minor:true}];
  }
  return role==='entity'
    ?[{key:'1',label:'Slash',alt:'Click',ability:'attack'},{key:'2',label:'Mimic',ability:'whisper'},{key:'3',label:'Disturb',ability:'disturb'},{key:'F',label:'Blackout',ability:'blackout'},{key:'Q',label:'Decoy',ability:'decoy'},{key:'R',label:'Reveal',ability:'reveal'},{key:'E',label:'Snuff'}]
    :[{key:'RMB',label:'Focus'},{key:'R',label:'Flare',alt:'Click',ability:'flare'},{key:'F',label:'Light',ability:'flashlight'},{key:'Q',label:'Scan',ability:'motion'},{key:'E',label:'Use'}];
}

function abilityMarkup(a:AbilityKey):string {
  return `<div class="ability${a.minor?' minor':''}"${a.ability?` data-ability="${a.ability}"`:''}${a.slot?` data-slot="${a.slot}"`:''}><span class="ability-icon" data-icon="${escapeHtml(a.label)}">${icon(keycapIcon(a.label,a.slot))}</span><kbd>${escapeHtml(a.key)}</kbd><small>${escapeHtml(a.label)}</small>${a.ability?'<span class="cd" aria-hidden="true"></span>':''}${a.ability==='tool'||a.ability==='bomb'||a.ability==='alarm'?'<span class="charges hidden" aria-hidden="true"></span>':a.ability==='flare'?'<span id="flarePips" class="charges"></span>':''}</div>`;
}

/** Keycaps in two groups, so a narrow HUD breaks between groups and never strands a single key. */
export function renderAbilitiesMarkup(keys:AbilityKey[]):string {
  const group=(list:AbilityKey[])=>list.length?`<div class="ability-group">${list.map(abilityMarkup).join('')}</div>`:'';
  return `<div class="abilities" aria-label="Abilities">${group(keys.filter(a=>!a.minor))}${group(keys.filter(a=>a.minor))}</div>`;
}

function kbd(keys:string[]):string {
  return keys.map(k=>`<kbd>${escapeHtml(k)}</kbd>`).join('');
}

const HOW_TO_PLAY=`<ol class="howto-steps">
<li><strong>One player is the Unseen</strong>, nearly invisible. Everyone else works together against it.</li>
<li><strong>Hunt: carry the flame.</strong> <kbd>E</kbd> at a lit ward takes a flame, <kbd>E</kbd> at a dark ward places it. A dropped lantern dies in ${secondsText(LANTERN_GUTTER_MS)}. The Unseen snuffs wards with <kbd>E</kbd>. ${winSentence('hunt','humans')} ${winSentence('hunt','entity')}</li>
<li><strong>Hunt: light is the weapon.</strong> Hold <kbd>Right-click</kbd> to focus your beam and <kbd>Click</kbd> to flare: both burn its veil. Once it is <strong>unveiled</strong>, get within ${BIND_RANGE} m and press <kbd>E</kbd> to bind it.</li>
<li><strong>Hunt in pairs.</strong> When three or more survivors stay within ${CROWD_RADIUS} m of each other for ${secondsText(CROWD_GRACE_MS)}, their flashlights drain faster even near lit wards. Spread out or switch them off to recharge.</li>
<li><strong>Hunt: tools.</strong> Pick one in the lobby, use it with <kbd>G</kbd>. The fallen become <strong>Echoes</strong> who can ping the Unseen with <kbd>Q</kbd> until a friend revives them with <kbd>E</kbd>.</li>
<li><strong>Purge: soldiers vs the Unseen.</strong> <kbd>Click</kbd> fire, <kbd>R</kbd> reload, <kbd>Q</kbd> swap, <kbd>G</kbd> trip alarm. Empty magazines reload automatically if you have spare ammo. ${winSentence('purge','humans')} ${winSentence('purge','entity')} Nobody is revived. Whoever kills the Unseen plays it next, and the next round starts by itself after ${secondsText(NEXT_ROUND_MS)}.</li>
<li><strong>Playing the Unseen:</strong> <kbd>Space</kbd> leaps where you look and you stick to the wall or ceiling you hit: <kbd>WASD</kbd> crawls, <kbd>Space</kbd> leaps off, <kbd>C</kbd> lets go. Tap <kbd>Space</kbd> just as you stick to chain leaps for less stamina. <kbd>Click</kbd> slashes. <kbd>F</kbd> kills the lights, <kbd>Q</kbd> fakes footsteps. In Purge, <kbd>E</kbd> on a body feeds and heals you, <kbd>Right-click</kbd> winds up a killing stab, <kbd>G</kbd> throws a pipe bomb and <kbd>R</kbd> senses soldiers through walls while you keep still.</li>
<li><strong>Stalk a survivor.</strong> Keep them in sight without attacking. At 10 seconds <kbd>T</kbd> sends a hallucination. Wait until 15 for a reveal. Use <kbd>X</kbd> to borrow a face for 12 seconds. Mirrors show the truth.</li>
<li><strong>Every place has one great machine</strong> (the cross-shaped mark on your map). Humans start it with <kbd>E</kbd>: while it runs, its light burns the Unseen. The Unseen can wreck it.</li>
<li><strong>Fear is a signal.</strong> Whipping around, a shaking voice, and being hurt, alone or in the dark all raise it. When the Unseen stands still it hears frightened hearts, and it can whisper to the most scared player alone, and they start to see and hear things nobody else does. Ask your friends. Stay together in the light to calm down.</li>
<li><strong>Omens</strong> bend one rule for a short while. Read the banner at the top.</li>
<li>In a round, <kbd>Esc</kbd> shows every control. <kbd>P</kbd> is full screen. Afterwards, a <strong>replay</strong> reveals where the Unseen really was.</li>
</ol>`;

function roleCards(localRole?:Role,mode?:Mode):string {
  return `<div class="role-cards">${(['human','entity'] as Role[]).map(role=>{const copy=getRoleCopy(role,mode);return `<div class="role-card role-${role}${localRole===role?' is-you':''}"><div class="role-card-head"><span class="role-glyph" aria-hidden="true"></span><span class="role-card-name">${escapeHtml(copy.name)}</span>${localRole===role?'<span class="you-tag">You</span>':''}</div><p>${escapeHtml(copy.line)}</p></div>`;}).join('')}</div>`;
}

export interface LoadoutModel { mode:Mode; respawn?:boolean; local?:Pick<PlayerState,'role'|'tool'|'primary'> }

/**
 * Per-player loadout picker. Buttons carry `data-loadout="tool"|"primary"` and `data-value`;
 * wire them with `bindLoadout` (dom.ts). Hunt / Sandbox: one tool for G. Purge: rifle or shotgun.
 */
export function renderLoadoutMarkup(model:LoadoutModel):string {
  const purge=model.mode==='purge';
  const entity=model.local?.role==='entity';
  const note=entity?`<p class="loadout-note">You are the Unseen this round, so you carry nothing. Your pick is kept for next time.</p>`:'';
  if(purge){
    const chosen:PrimaryWeapon=model.local?.primary&&PRIMARY_WEAPONS.includes(model.local.primary)?model.local.primary:'rifle';
    const cards=PRIMARY_WEAPONS.map(w=>loadoutCard('primary',w,WEAPON_COPY[w].name,WEAPON_COPY[w].mag,WEAPON_COPY[w].line,w===chosen)).join('');
    return `<section class="loadout loadout-weapons${entity?' is-entity':''}" aria-labelledby="loadoutHeading"><div class="section-title" id="loadoutHeading">Your weapon · pistol always carried (Q)</div>${note}<div class="loadout-cards" role="group" aria-label="Primary weapon">${cards}</div></section>`;
  }
  const chosen:ToolKind=model.local?.tool&&TOOL_KINDS.includes(model.local.tool)?model.local.tool:DEFAULT_TOOL;
  const cards=TOOL_KINDS.map(t=>loadoutCard('tool',t,TOOL_COPY[t].name,model.mode==='sandbox'?'Unlimited uses':TOOL_COPY[t].charges,toolBlurb(t,model.mode,model.respawn),t===chosen)).join('');
  return `<section class="loadout${entity?' is-entity':''}" aria-labelledby="loadoutHeading"><div class="section-title" id="loadoutHeading">Your tool · use it with <kbd>G</kbd></div>${note}<div class="loadout-cards" role="group" aria-label="Tool">${cards}</div></section>`;
}

function loadoutCard(kind:'tool'|'primary',value:string,name:string,meta:string,line:string,pressed:boolean):string {
  return `<button type="button" class="loadout-card loadout-${escapeHtml(value)}" data-loadout="${kind}" data-value="${escapeHtml(value)}" aria-pressed="${pressed}"><span class="loadout-icon" aria-hidden="true">${icon(kind==='tool'?toolIcon(value as ToolKind):'fire')}</span><span class="loadout-name">${escapeHtml(name)}</span><span class="loadout-meta">${escapeHtml(meta)}</span><span class="loadout-line">${escapeHtml(line)}</span></button>`;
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
<p class="voice-terms">${escapeHtml(VOICE_DISCLOSURE_TEXT)}</p>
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
  /** Mode that round was played in (the host may have switched since). */
  resultMode?:Mode;
}

export function renderResultMarkup(result:string,serverWinner?:ServerRoundWinner,mode?:Mode):string {
  const winner=resolveRoundWinner(serverWinner,result);
  return `<div class="result-card result-${winner}" role="status"><div class="result-kicker">Last round</div><div class="result-headline">${reelHeadline(winner==='human'?'humans':winner==='entity'?'entity':'none',mode)}</div><div class="result-text">${escapeHtml(result)}</div></div>`;
}

/** Who hunts next: whoever killed the Unseen, or the Unseen itself when it earned another round. */
export function nextUnseenText(snapshot:Pick<RoomSnapshot,'players'|'nextEntityId'>,localId:string):string {
  const next=snapshot.players.find(p=>p.id===snapshot.nextEntityId);
  return !next?'':next.id===localId?'You play the Unseen.':`${next.name} plays the Unseen.`;
}

function playerRow(p:PlayerState,snapshot:RoomSnapshot,localId:string,host:boolean):string {
  const name=escapeHtml(p.name);
  const isHost=p.id===snapshot.hostId;
  const isYou=p.id===localId;
  const human=roleDisplayName('human',snapshot.mode);
  const assign=host?`<div class="host-actions" role="group" aria-label="Role for ${name}"><button type="button" class="role-button${p.role==='human'?' active':''}" data-role="${escapeHtml(p.id)}" data-value="human" aria-pressed="${p.role==='human'}" aria-label="Assign ${name} as ${human}">${human}</button><button type="button" class="role-button${p.role==='entity'?' active':''}" data-role="${escapeHtml(p.id)}" data-value="entity" aria-pressed="${p.role==='entity'}" aria-label="Assign ${name} as The Unseen">Unseen</button></div>`:'';
  const gear=p.bot ? undefined : loadoutLabel(p,snapshot.mode);
  const side=roleDisplayName(p.role,snapshot.mode).toUpperCase();
  return `<li class="player-row${isYou?' is-you':''}"><span class="player-name">${name}${isYou?'<span class="you-tag">You</span>':''}${isHost?'<span class="host-tag" title="Host">Host</span>':''}</span><span class="player-side">${gear?`<span class="loadout-tag" title="Loadout">${escapeHtml(gear)}</span>`:''}${host?'':`<span class="player-role role-badge-${p.role}">${escapeHtml(side)}</span>`}${assign}</span></li>`;
}

/** Between Purge rounds the roster already shows the next round's sides, as the line above it says. */
function withNextRoles(snapshot:RoomSnapshot):RoomSnapshot {
  const next=snapshot.mode==='purge'?snapshot.nextEntityId:undefined;
  return next&&snapshot.players.some(p=>p.id===next)?{...snapshot,players:snapshot.players.map(p=>({...p,role:p.id===next?'entity':'human'}))}:snapshot;
}

export function renderRoomLobbyMarkup(model:LobbyModel):string {
  const {localId}=model,snapshot=withNextRoles(model.snapshot);
  const host=snapshot.hostId===localId;
  const local=snapshot.players.find(p=>p.id===localId);
  const dis=host?'':' disabled';
  const code=escapeHtml(snapshot.roomCode);
  const s=snapshot.settings;
  const mapOptions=getMapOptions();
  const currentMap=mapOptions.find(m=>m.id===snapshot.mapId);
  const hostName=snapshot.players.find(p=>p.id===snapshot.hostId)?.name??'the host';
  const roundOptions=snapshot.mode==='purge'?[...new Set([PURGE_ROUND_MS,360000,480000])]:[600000,900000,1200000];
  const botCount=snapshot.players.filter(p=>p.bot).length;
  const botSlots=8-snapshot.players.length+botCount;
  const modeCopy=MODE_COPY[snapshot.mode]??MODE_COPY.hunt;
  if(!roundOptions.includes(s.roundLength))roundOptions.push(s.roundLength);
  roundOptions.sort((a,b)=>a-b);
  return `<div class="panel room-panel">
<header class="room-head">
<div class="room-head-text"><div class="brand">${host?'YOU ARE HOSTING':'JOINED'} // ${snapshot.players.length}/8 PLAYERS</div><h1 class="title title-sm" data-text="${modeCopy.title}">${modeCopy.title}</h1><p class="tagline">${escapeHtml(currentMap?.name??'Unknown map')} · ${snapshot.mode==='sandbox'?'no timer, no pressure':`${Math.round(s.roundLength/60000)} min round`}</p></div>
<div class="room-code-card"><div class="room-code-label"><div class="section-title">Room code</div><div id="copyStatus" class="copy-status" role="status"></div></div><div class="room-code" id="roomCode" aria-label="Room code ${code.split('').join(' ')}">${code}</div><div class="copy-row"><button id="copyInvite" class="secondary" type="button">Copy invite link</button><button id="copyCode" class="secondary" type="button">Copy code</button></div></div>
</header>
${model.result?renderResultMarkup(model.result,model.winner,model.resultMode??snapshot.mode):''}
${snapshot.nextRoundAt?`<p class="next-round" id="nextRound" role="status"><strong id="nextRoundTime"></strong> <span>${escapeHtml(nextUnseenText(snapshot,localId))}</span></p>`:''}
${renderLoadoutMarkup({mode:snapshot.mode,local,respawn:s.respawn})}
<div class="lobby-grid">
<section class="players" aria-labelledby="playersHeading"><div class="section-title" id="playersHeading">Players ${snapshot.players.length}/8${host?' · tap a role to assign':''}</div><ul class="player-list">${snapshot.players.map(p=>playerRow(p,snapshot,localId,host)).join('')}</ul>${snapshot.players.length<2?'<p class="muted small">Waiting for friends? Send the invite link. You can also start solo to explore.</p>':''}</section>
<section class="settings" aria-labelledby="settingsHeading"><div class="section-title" id="settingsHeading">${host?'Host settings':`Settings · set by ${escapeHtml(hostName)}`}</div>
<label class="setting"><span>Map</span><select id="map"${dis}>${mapOptions.map(m=>`<option value="${escapeHtml(m.id)}"${m.id===snapshot.mapId?' selected':''}>${escapeHtml(m.name)}</option>`).join('')}</select></label>
${currentMap?.blurb?`<p class="setting-hint">${escapeHtml(currentMap.blurb)}</p>`:''}
<label class="setting setting-mode"><span>Mode</span><select id="mode"${dis}>${(['purge','hunt','sandbox'] as Mode[]).map(m=>`<option value="${m}"${snapshot.mode===m?' selected':''}>${escapeHtml(MODE_COPY[m].option)}</option>`).join('')}</select></label>
<p class="setting-hint" id="modeHint">${escapeHtml(modeCopy.hint)}</p>
${snapshot.mode==='sandbox'?`<label class="setting"><span>Practice bots</span><select id="botCount"${dis}>${Array.from({length:botSlots+1},(_,n)=>`<option value="${n}"${botCount===n?' selected':''}>${n===0?'Off':n===1?'1 bot':n+' bots'}</option>`).join('')}</select></label>
<p class="setting-hint">${botCount?'B freezes or resumes bots for the host. As the Unseen playing solo, hold Shift and press 4 or 5 to scare yourself.':'Without bots, play solo to try 4 (Apparition) and 5 (Jump scare) on yourself.'} Solo · Y cycles scares and U previews one.</p>`:`<label class="setting"><span>Round length</span><select id="roundLength"${dis}>${roundOptions.map(v=>`<option value="${v}"${s.roundLength===v?' selected':''}>${Math.round(v/60000)} min</option>`).join('')}</select></label>`}
<label class="setting"><span>${snapshot.mode==='purge'?'Soldier health':'Human health'}</span><input id="health" type="number" min="25" max="200" step="5" value="${s.humanHealth}" inputmode="numeric"${dis}></label>
${snapshot.mode==='hunt'?`<label class="setting setting-check"><span>Respawn downed humans</span><input id="respawn" class="checkbox" type="checkbox"${s.respawn?' checked':''}${dis}></label>`:''}
</section>
</div>
${roleCards(local?.role,snapshot.mode)}
<details class="howto"><summary>How to play</summary>${HOW_TO_PLAY}</details>
<div class="lobby-actions"><span id="startReason" class="start-reason" role="status">${escapeHtml(snapshot.nextRoundAt?'The next round starts by itself.':host?(model.startReason??'Ready when you are.'):`Waiting for ${hostName} to start.`)}</span><button id="leave" class="secondary" type="button">Leave</button><button id="start" class="primary" type="button"${host&&!model.startReason?'':' disabled'} aria-describedby="startReason">${host?(snapshot.nextRoundAt?'Start now':'Start round'):'Host starts'}</button></div>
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
  const timerTitle=clockRule(m.mode);
  const hunt=m.mode==='hunt';
  return `<div class="vignette" id="hudVignette" aria-hidden="true"></div>
<div class="damage-flash" id="damageFlash" aria-hidden="true"></div>
<div class="crosshair${entity?' entity':''}${soldier?' soldier':''}" aria-hidden="true"></div>
${entity?'<div id="stalk" class="stalk-readout hidden"><span></span><i></i></div>':''}
<div id="hitMarker" class="hit-marker" aria-hidden="true"></div>
<div id="clingChip" class="cling-chip hidden" role="status"></div>
<div id="radioChip" class="radio-chip hidden"><span class="radio-lamp" aria-hidden="true"></span><span class="radio-text"><strong id="radioTitle" role="status"></strong><small id="radioDetail"></small></span><span class="radio-bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span><span class="radio-charge" aria-hidden="true"><i id="radioCharge"></i></span></div>
${entity?`<div id="mimicChip" class="radio-chip mimic-chip hidden"><span class="radio-lamp" aria-hidden="true"></span><span class="radio-text"><strong id="mimicTitle" role="status"></strong><small id="mimicDetail"></small></span><span class="radio-bars" aria-hidden="true">${METER_BARS}</span><span class="radio-charge" aria-hidden="true"><i id="mimicProgress"></i></span></div>`:''}
<div id="knockOverlay" class="knock-overlay hidden" role="alert"></div>
<div id="polaroidStack" class="polaroid-stack" aria-live="polite"></div>
<div class="hud-area hud-tc"><div class="round-line"><span id="roundTimer" class="timer hidden" aria-label="Time remaining. ${timerTitle}" title="${timerTitle}"></span><span id="squadCount" class="squad-count hidden"></span></div><div id="containment" class="containment hidden" aria-label="Containment progress"></div>${hunt?`<div class="hunt-clock">${huntClock(m.role)}</div>`:''}${entity?'':`<div id="bossBar" class="boss-bar hidden" role="meter" aria-label="The Unseen health" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100"><div class="boss-row"><span id="bossLabel" class="boss-label">The Unseen</span><span id="bossValue" class="boss-value"></span></div><div class="boss-track"><div id="bossLag" class="boss-lag"></div><div id="bossFill" class="boss-fill"></div></div></div>`}${entity?'':meter('veil','Its veil','veil-meter enemy-veil')}<div id="omenChip" class="omen-chip hidden" role="status"></div>
<div id="phaseBanner" class="phase-banner hidden" role="alert"></div>
<div id="unveilAlert" class="unveil-alert hidden" role="alert"></div>
<div id="echoBar" class="echo-bar hidden" role="status"></div>
<div id="pingArrow" class="ping-arrow hidden" aria-live="polite"></div>
<div id="motionToast" class="motion-toast hidden" role="status" aria-live="assertive"></div>
<div id="scanToast" class="motion-toast scan-toast hidden" role="status" aria-live="assertive"></div>
<div id="omenBanner" class="omen-banner hidden" role="alert"></div></div>
${renderRoleBannerMarkup(m)}
<div id="channelBar" class="channel-bar hidden" role="status"><div id="channelLabel" class="channel-label"></div><div class="channel-track"><div id="channelFill" class="channel-fill"></div></div></div>
<div id="interaction" class="interaction hidden"></div>
<div id="actionNote" class="action-note hidden" role="status"></div>
<div class="hud-area hud-tl">
<div id="minimap" class="minimap" role="img" aria-label="Map of the area around you"><span class="minimap-key"><kbd>M</kbd><span class="minimap-key-text">Map</span></span></div>
<div id="gameInfo" class="game-info role-${m.role}"><div id="gameObjectiveShort" class="game-objective-short"></div>${hunt?`<div id="huntTarget" class="hunt-target hidden"><span class="ward-arrow" aria-hidden="true">↑</span><strong></strong><span></span></div><div id="huntHint" class="hunt-hint"></div>`:''}<ul id="wardList" class="ward-list hidden" aria-label="Wards"></ul><div id="statusChips" class="status-chips" aria-live="polite"></div></div>
</div>
<div class="hud-area hud-feed"><div id="eventFeed" class="event-feed" role="log" aria-live="polite" aria-relevant="additions"></div></div>
${renderPauseCardMarkup(m)}
<div class="hud-area hud-bl"><div class="chatbox"><label for="chatInput">Chat</label><input id="chatInput" maxlength="120" placeholder="Enter to chat" autocomplete="off" enterkeyhint="send"></div><div class="vitals"><div id="micMeter" class="mic" aria-label="Your microphone">${micMarkup(true)}</div>${entity
  ?`<div id="healthRow" class="state-line"><span id="healthLabel"></span></div>${purge?'':meter('hunger','Hunger','hunger-meter')}${meter('stamina','Stamina','stamina-meter',LEAP_COST)}${purge?OWN_HEALTH:meter('veil','Veil','veil-meter primary-meter')}`
  :`<div class="gear">${meter('battery','Battery','battery-meter')}</div><div id="healthRow" class="meter primary-meter health-meter"><span class="meter-label" id="healthLabel"></span><div class="meter-track"><div id="healthFill" class="meter-fill"></div></div><span class="meter-value" id="healthValue"></span></div>`}</div></div>
<div class="hud-area hud-br">${entity?'<div class="disguise-hint" id="disguiseHint"></div>':''}${!purge&&!entity?'<div id="huntTool" class="hunt-tool hidden"><kbd>G</kbd><span></span></div>':''}${soldier?renderWeaponPanelMarkup():''}${renderAbilitiesMarkup(getAbilityKeys(m.role,m.echo,{mode:m.mode,tool:m.tool}))}</div>
<div id="downOverlay" class="down-overlay hidden" role="alert"></div>`;
}

/** Purge: the Unseen's own health, in the same row as a soldier's. Filled by the wave-3 HUD like the soldiers' boss bar. */
const OWN_HEALTH='<div id="bossBar" class="meter primary-meter own-health hidden" role="meter" aria-label="Your health" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100"><span id="bossLabel" class="meter-label">Health</span><div class="meter-track"><div id="bossLag" class="boss-lag"></div><div id="bossFill" class="boss-fill"></div></div><span id="bossValue" class="meter-value"></span></div>';

/** Every bar in the HUD: name, bar, number. `notch` (0..1) marks an amount that matters, like the price of a leap. */
function meter(id:string,label:string,cls:string,notch?:number):string {
  return `<div id="${id}Meter" class="meter ${cls} hidden"><span id="${id}Label" class="meter-label">${label}</span><div class="meter-track${notch===undefined?'':` notched" style="--notch:${notch*100}%`}"><div id="${id}Fill" class="meter-fill"></div></div><span id="${id}Value" class="meter-value"></span></div>`;
}

function briefActions(actions:RoleBrief['actions']):string {
  return `<ul class="brief-actions">${actions.map(a=>`<li>${kbd(a.keys)}<span>${escapeHtml(a.text)}</span></li>`).join('')}</ul>`;
}

/**
 * Cursor free (round start for guests, or after Esc): one card with the full objective, the way in,
 * keys, settings and the room. The settings block is a live element that main.ts puts in the slot.
 */
export function renderPauseCardMarkup(m:HudModel):string {
  const collapsed=m.controlsCollapsed;
  return `<div id="pointerHint" class="pointer-hint role-${m.role}" role="region" aria-label="Paused">
<div class="pause-head"><div class="pause-role">${escapeHtml(getRoleCopy(m.role,m.mode).name)}</div><div class="pause-place">${escapeHtml((MODE_COPY[m.mode]??MODE_COPY.hunt).name)} · ${escapeHtml(m.mapName)} · Room ${escapeHtml(m.roomCode)}</div><div id="gameObjective" class="game-objective"></div></div>
<button id="resume" class="play-cta" type="button">Click to play</button>
<section id="controlsPanel" class="controls-panel${collapsed?' collapsed':''}"><button id="controlsToggle" class="controls-toggle" type="button" aria-expanded="${!collapsed}" aria-controls="gameControls"><span>Controls</span><kbd>H</kbd></button>${briefActions(getRoleBrief(m.mode,m.role).actions)}<ul id="gameControls" class="game-controls">${getControlEntries(m.role,m).map(c=>`<li><span class="keys">${kbd(c.keys)}</span><span>${escapeHtml(c.action)}</span></li>`).join('')}</ul></section>
<section class="pause-side"><h2 class="pause-title">Settings</h2><div id="settingsSlot"></div><div class="room-actions">${m.isHost?'<button id="endRound" class="secondary hud-button end-round" type="button" aria-label="End the round and return everyone to the lobby">End round for everyone</button>':''}<button id="leaveRoom" class="secondary hud-button" type="button" aria-label="Leave room and return to the intro">Leave room</button></div></section>
</div>`;
}

/** Shown once per round when the player enters it: who you are, one goal, three actions. */
export function renderRoleBannerMarkup(m:Pick<HudModel,'mode'|'role'>):string {
  const brief=getRoleBrief(m.mode,m.role);
  return `<div id="roleBanner" class="role-banner role-${m.role} hidden" role="status"><div class="role-banner-kicker">You are</div><div class="role-banner-name">${escapeHtml(getRoleCopy(m.role,m.mode).name.toUpperCase())}</div><div class="role-banner-line">${escapeHtml(brief.goal)}</div>${briefActions(brief.actions)}</div>`;
}

/** Soldier ammo block (Purge). Filled by the wave-3 HUD controller. */
export function renderWeaponPanelMarkup():string {
  return `<div id="weaponPanel" class="weapon-panel hidden" aria-label="Weapon"><div class="weapon-row"><span id="weaponName" class="weapon-name"></span><span class="weapon-ammo" aria-label="Ammo: magazine / reserve"><span id="ammoMag" class="ammo-mag"></span><span class="ammo-sep">/</span><span id="ammoReserve" class="ammo-reserve"></span></span></div><div id="reloadTrack" class="reload-track hidden" aria-hidden="true"><div id="reloadFill" class="reload-fill"></div></div><div class="weapon-foot"><span id="ammoHint" class="ammo-hint" role="status"></span><span id="weaponSwap" class="weapon-swap"></span></div></div>`;
}

export function getDownMessage(mode:Mode,respawn:boolean,opts:{revivable?:boolean;reviverName?:string}={}):string {
  if(mode==='sandbox')return 'Recovering… you will be back in a moment.';
  if(opts.reviverName)return `Hold on — ${opts.reviverName} is reviving you.`;
  if(mode==='purge')return 'Watching the squad. You are back next round.';
  if(opts.revivable)return respawn
    ?'Hold on — a teammate can revive you (E), or you return at the next safe spawn.'
    :'Hold on — a teammate can revive you. Call for help in chat.';
  if(respawn)return 'You will return at the next safe spawn.';
  return 'You are out for this round. Watch the feed and cheer on the others.';
}

/** HTML for the E context prompt (and the held-prop prompt). */
export function renderInteractionPrompt(prompt:InteractionPrompt):string {
  switch(prompt.kind){
    case 'door':return `<kbd>E</kbd> ${prompt.verb} door${prompt.remote?' from here':''}${prompt.smash?' <span class="sep">·</span> <kbd>Click</kbd> Smash':''}`;
    case 'drop':return `<kbd>E</kbd> Drop <span class="sep">·</span> <kbd>Click</kbd> Throw <span class="sep">·</span> <span class="held">Holding ${escapeHtml(prompt.item)}</span>`;
    case 'bind':return `<kbd>E</kbd> <strong>Bind the Unseen</strong>`;
    case 'revive':return `<kbd>E</kbd> Revive <strong>${escapeHtml(prompt.name)}</strong>`;
    case 'ward':return `<kbd>E</kbd> Light ward <strong>${escapeHtml(prompt.label)}</strong>`;
    case 'snuff':return `<kbd>E</kbd> Snuff ward <strong>${escapeHtml(prompt.label)}</strong>`;
    case 'take':return `<kbd>E</kbd> Take the flame <span class="sep">·</span> <span class="held">${escapeHtml(prompt.label)}</span>`;
    case 'place':return `<kbd>E</kbd> Place the flame at <strong>${escapeHtml(prompt.label)}</strong>`;
    case 'pickup':return '<kbd>E</kbd> Pick up the lantern';
    case 'snuffLantern':return '<kbd>E</kbd> Snuff the lantern';
    case 'needFlame':return `<span class="held">Ward ${escapeHtml(prompt.label)} is dark</span> <span class="sep">·</span> bring a flame from a lit ward`;
    case 'flameWait':return `<span class="held">Flame returns in ${prompt.seconds} s</span>`;
    case 'machine':return `<kbd>E</kbd> Start the <strong>${escapeHtml(prompt.label)}</strong> <span class="sep">·</span> <span class="held">its light burns the Unseen</span>`;
    case 'wreck':return `<kbd>E</kbd> Wreck the <strong>${escapeHtml(prompt.label)}</strong>`;
    case 'machineWait':return `<span class="held">${escapeHtml(prompt.label)} ${prompt.wrecked?'wrecked':'cooling down'}: ${prompt.seconds} s</span>`;
    case 'reactive':return `<kbd>E</kbd> ${escapeHtml(prompt.verb)} the <strong>${escapeHtml(prompt.noun)}</strong>`;
    case 'grab':return `<kbd>E</kbd> Grab ${escapeHtml(prompt.item)}`;
    case 'feed':return `<kbd>E</kbd> Feed on <strong>${escapeHtml(prompt.name)}</strong> <span class="sep">·</span> <span class="held">heals you</span>`;
    default:return '';
  }
}

export function renderLightMarkup(view:LightView):string {
  const pips=view.labels.map(w=>`<span class="pip${w.lit?' on':''}" title="${escapeHtml(w.label)}: ${w.lit?'lit':'dark'}"></span>`).join('');
  return `<span class="containment-label">Wards lit</span><span class="pips">${pips}</span><span class="containment-count">${view.lit}/${view.total}</span>`;
}

export function renderContainmentMarkup(view:ContainmentView):string {
  const pips=Array.from({length:view.goal},(_,i)=>`<span class="pip${i<view.value?' on':''}"></span>`).join('');
  return `<span class="containment-label">Containment</span><span class="pips">${pips}</span><span class="containment-count">${view.value}/${view.goal}</span>`;
}

const WARD_STATE_TEXT:Record<WardDisplayState,string>={lit:'Lit',snuffing:'Snuffing!',channeling:'Kindling',dark:'Dark'};
export function renderWardListMarkup(wards:Array<{ward:WardState;state:WardDisplayState}>):string {
  return wards.map(({ward,state})=>`<li class="ward ward-${state}" data-ward="${escapeHtml(ward.id)}"><span class="ward-dot" aria-hidden="true"></span><span class="ward-name">${escapeHtml(ward.label)}</span><span class="ward-way" data-ward-way="${escapeHtml(ward.id)}"><span class="ward-arrow" aria-hidden="true">↑</span><span class="ward-metres"></span></span><span class="ward-state">${WARD_STATE_TEXT[state]}${state==='channeling'&&ward.progress>0?` ${Math.round(Math.min(1,ward.progress)*100)}%`:''}</span></li>`).join('');
}

/** Omen banner content (big title + rule line). */
export function renderOmenBannerMarkup(title:string,line:string):string {
  return `<div class="omen-kicker">An omen</div><div class="omen-title">${escapeHtml(title)}</div><div class="omen-line">${escapeHtml(line)}</div>`;
}
