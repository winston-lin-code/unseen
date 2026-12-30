import { describe, expect, it } from 'vitest';
import { buildInviteUrl, canHostStartRound, canOpenConnection, classifyRoundResult, describeServerError, formatRoundTimer, getHealthState, getRoomJoinUnavailableReason, getRoundStartUnavailableReason, normalizeDisplayName, normalizeRoomCodeInput, parseRoomCodeFromSearch, performRoomLeave, removeRoomParam, resolveConfirmClick, resolveHudHotkey, resolvePrimaryClickAction } from '../src/clientInput';
import { escapeHtml, getAbilityKeys, getDownMessage, renderInteractionPrompt, renderLightMarkup, renderResultMarkup, getControlEntries, getMapOptions, getObjectiveText, renderHudMarkup, renderIntroMarkup, renderRoomLobbyMarkup } from '../src/ui/markup';
import type { PlayerState, RoomSnapshot, WardState } from '../shared/protocol';
import { TIMER_WIN_LIT_WARDS } from '../shared/features';
import { activeWardChannels, bearingArrow, channelProgress, cooldownFraction, directionToPoint, formatCooldown, hungerState, isRevivable, longDarkRemaining, parseMotionBearing, resolveContainment, resolveInteractionPrompt, resolveLightView, resolveMotionToast, resolvePhaseBanner, resolveRoundWinner, resolveVeilView, trackCooldown, wardDisplayState } from '../src/ui/hudState';
import { calculateRenderPixelRatio, ClientResourceOwner, shouldReplaceCachedKind } from '../src/clientVisuals';
import { shouldRenderFirstPersonAvatar } from '../src/world';

describe('first-person avatar rendering',()=>{
  it('hides the local avatar while keeping remote avatars renderable',()=>{
    expect(shouldRenderFirstPersonAvatar('local-player','local-player')).toBe(false);
    expect(shouldRenderFirstPersonAvatar('remote-player','local-player')).toBe(true);
  });
});

describe('primary click action',()=>{
  it('throws a carried prop for either role',()=>{
    expect(resolvePrimaryClickAction('human',true)).toBe('throw');
    expect(resolvePrimaryClickAction('entity',true)).toBe('throw');
  });

  it('keeps each role’s normal empty-handed action',()=>{
    expect(resolvePrimaryClickAction('human',false)).toBe('flare');
    expect(resolvePrimaryClickAction('entity',false)).toBe('attack');
  });
});

describe('room lifecycle actions',()=>{
  it('allows only the host to start a round while the room is in the lobby',()=>{
    expect(canHostStartRound('lobby','host','host')).toBe(true);
    expect(canHostStartRound('lobby','host','guest')).toBe(false);
    expect(canHostStartRound('playing','host','host')).toBe(false);
  });

  it('clears input and releases audio/pointer lock before closing the room',()=>{
    const calls:string[]=[];
    performRoomLeave({
      clearInput:()=>calls.push('input'),
      stopAmbience:()=>calls.push('ambience'),
      releasePointerLock:()=>calls.push('pointer-lock'),
      closeConnection:()=>calls.push('connection'),
    });
    expect(calls).toEqual(['input','ambience','pointer-lock','connection']);
  });

  it('returns accurate reasons when starting is unavailable',()=>{
    expect(getRoundStartUnavailableReason('lobby','host','guest')).toBe('Only the host can start the round.');
    expect(getRoundStartUnavailableReason('playing','host','host')).toBe('The round is already in progress.');
    expect(getRoundStartUnavailableReason('lobby','host','host')).toBeUndefined();
  });

  it('normalizes names and validates join codes',()=>{
    expect(normalizeDisplayName('')).toBe('Guest');
    expect(normalizeDisplayName('  Ada  ')).toBe('Ada');
    expect(normalizeDisplayName('abcdefghijklmnopQRST')).toBe('abcdefghijklmnop');
    expect(getRoomJoinUnavailableReason('')).toBe('Enter a six-character room code.');
    expect(getRoomJoinUnavailableReason('ABC')).toBe('Room codes must contain six letters or numbers.');
    expect(getRoomJoinUnavailableReason('ab12cd')).toBeUndefined();
  });

  it('blocks duplicate connects while opening or active',()=>{
    expect(canOpenConnection(false,false,undefined)).toBe(true);
    expect(canOpenConnection(false,false,0)).toBe(false);
    expect(canOpenConnection(false,false,1)).toBe(false);
    expect(canOpenConnection(false,false,3)).toBe(true);
    expect(canOpenConnection(true,false,3)).toBe(false);
    expect(canOpenConnection(false,true,3)).toBe(false);
  });
});

describe('client rendering lifecycle',()=>{
  it('replaces cached prop visuals when the same ID changes kind',()=>{
    expect(shouldReplaceCachedKind('chair','chair')).toBe(false);
    expect(shouldReplaceCachedKind('chair','barrier')).toBe(true);
  });

  it('disposes only explicitly owned resources, once each',()=>{
    const calls={owned:0,unowned:0};
    const owned={dispose:()=>calls.owned++};
    const unowned={dispose:()=>calls.unowned++};
    const resources=new ClientResourceOwner();
    resources.own(owned);resources.own(owned);
    resources.dispose();resources.dispose();
    expect(calls).toEqual({owned:1,unowned:0});
  });

  it('applies adaptive scale after capping base DPR at 1, 2, and 3',()=>{
    expect(calculateRenderPixelRatio(1,1)).toBeCloseTo(1);
    expect(calculateRenderPixelRatio(2,1)).toBeCloseTo(1.5);
    expect(calculateRenderPixelRatio(3,1)).toBeCloseTo(1.5);
    expect(calculateRenderPixelRatio(1,.7)).toBeCloseTo(.7);
    expect(calculateRenderPixelRatio(2,.7)).toBeCloseTo(1.05);
    expect(calculateRenderPixelRatio(3,.7)).toBeCloseTo(1.05);
    expect(calculateRenderPixelRatio(2,4)).toBeCloseTo(1.5);
  });
});

describe('invite links',()=>{
  it('parses only valid ?room= codes and normalizes case',()=>{
    expect(parseRoomCodeFromSearch('?room=ab12cd')).toBe('AB12CD');
    expect(parseRoomCodeFromSearch('?foo=1&room=%20XYZ789%20')).toBe('XYZ789');
    expect(parseRoomCodeFromSearch('')).toBeUndefined();
    expect(parseRoomCodeFromSearch('?room=')).toBeUndefined();
    expect(parseRoomCodeFromSearch('?room=abc')).toBeUndefined();
    expect(parseRoomCodeFromSearch('?room=<script>')).toBeUndefined();
  });

  it('builds same-origin invite URLs and strips the room param on leave',()=>{
    expect(buildInviteUrl({origin:'https://unseen.example',pathname:'/'},'ab12cd')).toBe('https://unseen.example/?room=AB12CD');
    expect(buildInviteUrl({origin:'http://localhost:5173',pathname:'/play'},'XYZ789')).toBe('http://localhost:5173/play?room=XYZ789');
    expect(removeRoomParam('?room=AB12CD')).toBe('');
    expect(removeRoomParam('?debug=1&room=AB12CD')).toBe('?debug=1');
  });

  it('cleans typed room codes',()=>{
    expect(normalizeRoomCodeInput(' ab-12 cd99')).toBe('AB12CD');
    expect(normalizeRoomCodeInput('')).toBe('');
  });
});

describe('HUD helpers',()=>{
  it('formats the round timer',()=>{
    expect(formatRoundTimer(0)).toBe('0:00');
    expect(formatRoundTimer(-50)).toBe('0:00');
    expect(formatRoundTimer(61_000)).toBe('1:01');
    expect(formatRoundTimer(899_001)).toBe('15:00');
  });

  it('classifies health relative to configured max health',()=>{
    expect(getHealthState(100,100,true)).toBe('stable');
    expect(getHealthState(60,100,true)).toBe('hurt');
    expect(getHealthState(30,100,true)).toBe('critical');
    expect(getHealthState(90,200,true)).toBe('hurt');
    expect(getHealthState(50,100,false)).toBe('down');
    expect(getHealthState(0,100,true)).toBe('down');
  });

  it('maps server round-end text to a winner',()=>{
    expect(classifyRoundResult('The humans contained the Unseen')).toBe('human');
    expect(classifyRoundResult('The humans survived the Hunt')).toBe('human');
    expect(classifyRoundResult('The Unseen caught every human')).toBe('entity');
    expect(classifyRoundResult('The Unseen left the facility')).toBe('neutral');
  });

  it('explains common server errors without hard-coded ports',()=>{
    expect(describeServerError('Room not found')).toMatch(/Check the code/);
    expect(describeServerError('Room is full')).toMatch(/8 players/);
    expect(describeServerError('Something else')).toBe('Something else');
  });

  it('requires a second click within the window to confirm ending a round',()=>{
    const first=resolveConfirmClick(undefined,1000);
    expect(first).toEqual({fire:false,armedAt:1000});
    expect(resolveConfirmClick(first.armedAt,3500).fire).toBe(true);
    expect(resolveConfirmClick(first.armedAt,4500)).toEqual({fire:false,armedAt:4500});
  });

  it('ignores HUD hotkeys while typing or outside a round',()=>{
    expect(resolveHudHotkey('KeyH',false,true)).toBe('toggleControls');
    expect(resolveHudHotkey('Enter',false,true)).toBe('focusChat');
    expect(resolveHudHotkey('KeyH',true,true)).toBeUndefined();
    expect(resolveHudHotkey('KeyH',false,false)).toBeUndefined();
    expect(resolveHudHotkey('KeyW',false,true)).toBeUndefined();
  });
});

function makeSnapshot(overrides:Partial<RoomSnapshot>={}):RoomSnapshot {
  const player=(id:string,name:string,role:'human'|'entity')=>({id,name,role,position:{x:0,y:0,z:0},rotation:0,health:100,alive:true,crouching:false,revealUntil:0,markedUntil:0,stunHits:0,ready:false,lastInputAt:0});
  return {roomCode:'AB12CD',mode:'hunt',phase:'lobby',hostId:'h',roundEndsAt:0,serverTime:0,players:[player('h','Host','entity'),player('g','Guest "<b>"','human')],props:[],noises:[],settings:{roundLength:900000,humanHealth:100,respawn:false,friendlyFire:false},mapId:'research-facility',...overrides};
}

describe('UI markup',()=>{
  it('escapes text for content and attributes',()=>{
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  });

  it('lists every registered map by display name',()=>{
    expect(getMapOptions().map(m=>m.name)).toEqual(['Starfall Galleria','Grand Aspen Hotel','Merriweather Pier','Hollow Lane','Ashgrove Manor']);
  });

  it('keeps the ids other code relies on in the HUD',()=>{
    const html=renderHudMarkup({roomCode:'AB12CD',mode:'hunt',mapName:'Hollow Lane',role:'human',isHost:false,respawn:false,controlsCollapsed:false,pointerLocked:false});
    for(const id of ['chatInput','eventFeed','leaveRoom','interaction','pointerHint','roundTimer','healthFill','healthLabel','gameObjective','gameControls','gameInfo','controlsToggle','roleBanner','containment','wardList','channelBar','channelFill','motionToast','batteryMeter','batteryFill','flarePips','veilMeter','unveilAlert','phaseBanner','pingArrow','echoBar','gameObjectiveShort'])expect(html).toContain(`id="${id}"`);
    expect(html).toContain('data-ability="flare"');
    expect(html).toContain(`≥${TIMER_WIN_LIT_WARDS} lit wards at time-out = humans win`);
    expect(renderHudMarkup({roomCode:'AB12CD',mode:'hunt',mapName:'x',role:'entity',isHost:false,respawn:false,controlsCollapsed:false,pointerLocked:false})).toContain('id="hungerMeter"');
    expect(html).not.toContain('id="endRound"');
    expect(renderHudMarkup({roomCode:'AB12CD',mode:'hunt',mapName:'x',role:'entity',isHost:true,respawn:false,controlsCollapsed:true,pointerLocked:true})).toContain('id="endRound"');
  });

  it('documents every bound control for each role',()=>{
    const human=getControlEntries('human').map(c=>c.keys.join('+'));
    for(const k of ['W+A+S+D','Shift','C','Space','E','R+Click','Q','F','Enter','H'])expect(human).toContain(k);
    const entity=getControlEntries('entity').map(c=>c.keys.join('+'));
    for(const k of ['1+Click','2','3','F','Q','R','E'])expect(entity).toContain(k);
    expect(human).toContain('Right-click');
    expect(getAbilityKeys('entity').map(a=>a.key)).toEqual(['1','2','3','F','Q','R','E']);
    expect(getAbilityKeys('human').map(a=>a.key)).toEqual(['RMB','R','F','Q','E']);
    expect(getAbilityKeys('human',true).map(a=>a.ability)).toEqual(['ping']);
    expect(getControlEntries('human').find(c=>c.keys[0]==='E')?.action).toMatch(/revive/);
    expect(getControlEntries('entity').find(c=>c.keys[0]==='F')?.action).toMatch(/Blackout/);
  });

  it('states the objective for each role and mode',()=>{
    expect(getObjectiveText('hunt','human',false)).toMatch(/Carry the flame between wards\. Light them all, then bind the Unseen\./);
    expect(getObjectiveText('hunt','entity',false)).toMatch(/Snuff the wards and lanterns\. Bring the Long Dark\./);
    expect(getObjectiveText('hunt','entity',true)).toMatch(/Respawn is on/);
    expect(getObjectiveText('sandbox','entity',false)).toMatch(/No win condition/);
  });

  it('prefills an invite code and keeps intro ids',()=>{
    const html=renderIntroMarkup({name:'Ada',code:'AB12CD',invited:true});
    for(const id of ['name','create','code','submitJoin','joinCodeStatus','joinCodeField'])expect(html).toContain(`id="${id}"`);
    expect(html).toContain('value="AB12CD"');
    expect(html).toContain('ROOM AB12CD');
  });

  it('renders host controls only for the host and escapes player names',()=>{
    const hostView=renderRoomLobbyMarkup({snapshot:makeSnapshot(),localId:'h'});
    expect(hostView).toContain('data-role="g"');
    expect(hostView).not.toMatch(/<select id="map"[^>]*disabled/);
    expect(hostView).toContain('Guest &quot;&lt;b&gt;&quot;');
    expect(hostView).not.toContain('<b>');
    const guestView=renderRoomLobbyMarkup({snapshot:makeSnapshot(),localId:'g'});
    expect(guestView).not.toContain('data-role=');
    expect(guestView).toMatch(/<select id="map"[^>]*disabled/);
    expect(guestView).toMatch(/<button id="start"[^>]*disabled/);
    for(const id of ['copyInvite','copyCode','start','leave','startReason','mode','roundLength','health','respawn'])expect(hostView).toContain(`id="${id}"`);
    expect(renderRoomLobbyMarkup({snapshot:makeSnapshot(),localId:'h',result:'The Unseen caught every human'})).toContain('THE UNSEEN WINS');
  });
});

function mkPlayer(id:string,role:'human'|'entity',x:number,z:number,extra:Partial<PlayerState>={}):PlayerState {
  return {id,name:id.toUpperCase(),role,position:{x,y:0,z},rotation:0,health:100,alive:true,crouching:false,revealUntil:0,markedUntil:0,stunHits:0,ready:false,lastInputAt:0,...extra};
}
const ward=(id:string,x:number,z:number,lit=false):WardState=>({id,label:id,position:{x,y:0,z},lit,progress:0,region:14});

describe('ward / revive / cooldown HUD helpers',()=>{
  it('tracks cooldown totals from server ready-at times and formats countdowns',()=>{
    const t=trackCooldown(undefined,9000,1000)!;
    expect(t).toEqual({readyAt:9000,total:8000});
    expect(trackCooldown(t,9000,5000)).toBe(t);
    expect(cooldownFraction(t,5000)).toBeCloseTo(.5);
    expect(trackCooldown(t,9000,9000)).toBeUndefined();
    expect(trackCooldown(undefined,undefined,0)).toBeUndefined();
    expect(formatCooldown(0)).toBe('');
    expect(formatCooldown(420)).toBe('0.5');
    expect(formatCooldown(2001)).toBe('3');
  });

  it('turns motion bearings into arrows and toasts',()=>{
    expect(bearingArrow('behind')).toBe('↓');
    expect(parseMotionBearing('Motion: something behind you')).toBe('behind');
    expect(resolveMotionToast('motion','x','left')).toEqual({arrow:'←',text:'Motion: to your left',clear:false});
    expect(resolveMotionToast(undefined,'Motion detector: clear')?.clear).toBe(true);
    expect(resolveMotionToast('ward','Ward lit')).toBeUndefined();
  });

  it('resolves the E prompt by priority and range',()=>{
    const local=mkPlayer('me','human',0,0);
    const downed=mkPlayer('ally','human',1.5,0,{alive:false,downedAt:1});
    const base={props:[{id:'p1',kind:'crate' as const,position:{x:0.5,y:0,z:0},rotation:0,velocity:{x:0,y:0,z:0}}],wards:[ward('Chapel',2,0)]};
    expect(resolveInteractionPrompt(local,{...base,players:[local,downed]},'me')).toEqual({kind:'revive',targetId:'ally',name:'ALLY'});
    expect(resolveInteractionPrompt(local,{...base,players:[local]},'me')).toEqual({kind:'ward',wardId:'Chapel',label:'Chapel'});
    expect(resolveInteractionPrompt(local,{...base,wards:[ward('Chapel',2,0,true)],players:[local]},'me').kind).toBe('grab');
    const unseen=mkPlayer('u','entity',2.5,0,{unveiledUntil:5000});
    expect(resolveInteractionPrompt(local,{...base,players:[local,unseen]},'me',1000)).toEqual({kind:'bind',targetId:'u'});
    expect(resolveInteractionPrompt(local,{...base,players:[local,unseen],bindingHour:true} as never,'me',9000).kind).toBe('bind');
    const entity=mkPlayer('u','entity',0,0);
    expect(resolveInteractionPrompt(entity,{...base,wards:[ward('Study',1,1,true)],players:[entity]},'u')).toEqual({kind:'snuff',wardId:'Study',label:'Study'});
    expect(resolveInteractionPrompt(mkPlayer('me','human',0,0,{echo:true,alive:false}),{...base,players:[]},'me').kind).toBe('none');
    expect(renderInteractionPrompt({kind:'revive',targetId:'a',name:'<Ada>'})).toBe('<kbd>E</kbd> Revive <strong>&lt;Ada&gt;</strong>');
    expect(renderInteractionPrompt({kind:'snuff',wardId:'w',label:'Hall'})).toContain('Snuff ward');
  });

  it('shows LIGHT x/n, containment fallback and the round winner',()=>{
    const light=resolveLightView([ward('a',0,0,true),ward('b',0,0),ward('c',0,0,true)])!;
    expect([light.lit,light.total]).toEqual([2,3]);
    expect(renderLightMarkup(light)).toContain('2/3');
    expect(resolveLightView(undefined)).toBeUndefined();
    expect(resolveContainment({players:[mkPlayer('u','entity',0,0,{stunHits:2})]})).toEqual({value:2,goal:4,source:'stunHits'});
    expect(resolveContainment({players:[],containment:3,containmentGoal:4}).source).toBe('containment');
    expect(resolveRoundWinner('humans','whatever')).toBe('human');
    expect(resolveRoundWinner(undefined,'The Unseen caught every human')).toBe('entity');
    expect(renderResultMarkup('Time is up','entity')).toContain('THE UNSEEN WINS');
  });

  it('builds Binding Hour / Long Dark banners and compass directions',()=>{
    expect(resolvePhaseBanner({longDarkEndsAt:46000},'human',1000)?.title).toBe('THE LONG DARK · 45');
    expect(longDarkRemaining({longDarkEndsAt:500},1000)).toBe(0);
    expect(resolvePhaseBanner({bindingHour:true},'human',0)?.title).toMatch(/BINDING HOUR/);
    expect(resolvePhaseBanner({bindingHour:true},'entity',0)?.title).toMatch(/BOUND — HIDE/);
    expect(resolvePhaseBanner({},'human',0)).toBeUndefined();
    expect(directionToPoint({x:0,z:0},0,{x:0,z:-5}).bearing).toBe('ahead');
    expect(directionToPoint({x:0,z:0},0,{x:0,z:5}).bearing).toBe('behind');
    expect(directionToPoint({x:0,z:0},0,{x:5,z:0}).bearing).toBe('right');
    expect(directionToPoint({x:0,z:0},Math.PI/2,{x:-5,z:0}).bearing).toBe('ahead');
  });

  it('handles revive, veil, hunger, ward states and opposing channel alerts',()=>{
    const me=mkPlayer('me','human',0,0,{alive:false,downedAt:1});
    expect(isRevivable(me,{mode:'hunt',players:[me,mkPlayer('b','human',0,0)]})).toBe(true);
    expect(isRevivable(me,{mode:'hunt',players:[me]})).toBe(false);
    expect(getDownMessage('hunt',false,{revivable:true})).toMatch(/Hold on — a teammate can revive you/);
    expect(getDownMessage('hunt',false,{reviverName:'Bo'})).toMatch(/Bo is reviving you/);
    expect(getDownMessage('hunt',true)).toMatch(/next safe spawn/);
    const entity=mkPlayer('u','entity',0,0,{veil:.6});
    expect(resolveVeilView(entity,'human',0)?.show).toBe(false);
    expect(resolveVeilView(entity,'human',0,.8)?.burning).toBe(true);
    expect(resolveVeilView(entity,'entity',0)?.show).toBe(true);
    expect(resolveVeilView({...entity,unveiledUntil:10},'human',0)).toMatchObject({unveiled:true,show:true,fraction:0});
    expect(hungerState(1)?.empowered).toBe(true);
    expect(hungerState(undefined)).toBeUndefined();
    expect(channelProgress({startedAt:0,endsAt:6000},3000)).toBeCloseTo(.5);
    const snuffer=mkPlayer('u','entity',0,0,{channel:{kind:'snuff',targetId:'a',startedAt:5,endsAt:9}});
    expect(wardDisplayState(ward('a',0,0,true),[snuffer])).toBe('snuffing');
    expect(activeWardChannels({players:[snuffer],wards:[ward('a',0,0,true)]},'entity')).toEqual([{key:'u:a:5',label:'a'}]);
    expect(activeWardChannels({players:[snuffer],wards:[]},'human')).toEqual([]);
  });
});

describe('carry the flame prompts',()=>{
  it('takes, places, picks up and snuffs lanterns',()=>{
    const base={props:[],wards:[ward('Lit',3,0,true),ward('Dark',-3,0)]};
    const me=mkPlayer('me','human',3,0,{lantern:false} as Partial<PlayerState>);
    expect(resolveInteractionPrompt(me,{...base,players:[me]},'me')).toEqual({kind:'take',wardId:'Lit',label:'Lit'});
    const carrier=mkPlayer('me','human',-3,0,{lantern:true} as Partial<PlayerState>);
    expect(resolveInteractionPrompt(carrier,{...base,players:[carrier]},'me')).toEqual({kind:'place',wardId:'Dark',label:'Dark'});
    const empty=mkPlayer('me','human',-3,0,{lantern:false} as Partial<PlayerState>);
    expect(resolveInteractionPrompt(empty,{...base,players:[empty]},'me').kind).toBe('needFlame');
    const dropped={...base,wards:[],lanterns:[{id:'L1',position:{x:5,y:0,z:0},gutterAt:9}]};
    expect(resolveInteractionPrompt(mkPlayer('me','human',5.5,0,{lantern:false} as Partial<PlayerState>),{...dropped,players:[]} as never,'me')).toEqual({kind:'pickup',lanternId:'L1'});
    expect(resolveInteractionPrompt(mkPlayer('u','entity',5.5,0),{...dropped,players:[]} as never,'u')).toEqual({kind:'snuffLantern',lanternId:'L1'});
    expect(renderInteractionPrompt({kind:'take',wardId:'a',label:'Hall'})).toContain('Take the flame');
    expect(renderInteractionPrompt({kind:'place',wardId:'a',label:'Hall'})).toContain('Place the flame at <strong>Hall</strong>');
    expect(renderInteractionPrompt({kind:'pickup',lanternId:'x'})).toContain('Pick up the lantern');
    expect(renderInteractionPrompt({kind:'snuffLantern',lanternId:'x'})).toContain('Snuff the lantern');
  });
});
