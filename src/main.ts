import { soundSightEligible } from './visual/wave3Math';
import { aimDoor, doorsFor, DOOR_REACH } from '../shared/doors';
import { ScareDirector, locations, previews, previewNames, stalkHint, type StalkProgress, type Scare } from './dread';
import { STALK_CAST_SECONDS, STALK_REVEAL_SECONDS } from '../shared/stalk';
import type { PhotoEvent } from '../shared/wave3';
import { hauntNegative } from './ui/hauntedPhoto';
import './style.css';
import './hud.css';
import { FacilityWorld } from './world';
import { GameAudio } from './audio';
import { VoiceClient } from './voice/VoiceClient';
import { drawMicMeter, MIC_HELP, radioView, renderVoiceNote } from './voice/ui';
import { createVoiceHud, type VoiceHudFrame } from './voice/voiceHud';
import { installFullscreen } from './ui/fullscreen';
import { FEAR_TERRIFIED, PREY_RANGE, hauntTarget } from '../shared/fear';
import { createFeelController, LOCAL_ABILITIES, type LocalAbility } from './feel/integration';
import { isSoloSandbox, buildInviteUrl, canHostStartRound, canOpenConnection, describeServerError, formatRoundTimer, getHealthState, getRoomJoinUnavailableReason, getRoundStartUnavailableReason, LOOK_RADIANS_PER_PIXEL, LOOK_SENSITIVITY, normalizeDisplayName, normalizeRoomCodeInput, parseRoomCodeFromSearch, performRoomLeave, removeRoomParam, resolveConfirmClick, resolvePrimaryClickAction, shouldBlockBrowserKey } from './clientInput';
import type { ClientMessage, RoomSnapshot, ServerMessage, PlayerState, AbilityName, MotionBearing, RoundWinner, Vec3 } from '../shared/protocol';
import { DOOR_PROTOCOL, SNAPSHOT_COMPRESSION_PARAM } from '../shared/protocol';
import type { Mode } from '../shared/protocol';
import { type WeaponKind } from '../shared/wave3';
import { createWave3Hud, showPolaroid } from './ui/wave3Hud';
import { addFeedEntry, channelOutcome, entityStateText, type FeedEntry, photoCaption, placeEvent, resolveKeycaps, secondsText, type InteractionPrompt } from './ui/hudState';
import { PING_COOLDOWN_MS } from '../shared/features';
import { showReel } from './reel';
import { huntGuide, huntInteraction, huntTool, type HuntGuide } from './ui/huntGuide';
import { createMinimap, MINIMAP_SIZES, MINIMAP_TURNS, nextMinimapSize, type MinimapFrame } from './minimap';
import { icon, keycapIcon } from './ui/icons';
import { buildWebSocketUrl } from '../shared/network';
import { getMap } from '../shared/maps/registry';
import { escapeHtml, getDownMessage, getObjectiveShortText, getObjectiveText, renderContainmentMarkup, renderLightMarkup, renderHudMarkup, renderInteractionPrompt, renderIntroMarkup, renderRoomLobbyMarkup, renderStatusMarkup, renderWardListMarkup } from './ui/markup';
import { bindLoadout, copyText, flashState, getControlsCollapsed, installHudHotkeys, isTypingTarget, loadChoice, loadDisplayName, loadNumber, noteRoundStarted, pulseClass, saveChoice, saveDisplayName, saveNumber, setControlsCollapsed } from './ui/dom';
import { hasLantern, bearingArrow, directionToPoint, isEcho, resolveLightView, resolvePhaseBanner, activeWardChannels, batteryLevel, channelLabel, channelProgress, cooldownFraction, type CooldownTrack, findReviver, formatCooldown, hungerState, isRevivable, MIN_VISIBLE_COOLDOWN_MS, resolveContainment, resolveInteractionPrompt, resolveMotionToast, resolveVeilView, trackCooldown, wardDisplayState, type MotionToast } from './ui/hudState';

const app=document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML=`<div id="game"></div><div id="lobby" class="overlay"></div><div id="hud" class="hud hidden"></div><div class="volume hidden" id="volume"><label for="volumeInput">Volume</label><input id="volumeInput" type="range" min="0" max="1" step="0.01" value="${loadNumber('volume',0.65,0,1)}"><label for="lookInput">Mouse</label><input id="lookInput" type="range" min="${LOOK_SENSITIVITY.min}" max="${LOOK_SENSITIVITY.max}" step="${LOOK_SENSITIVITY.step}" value="${loadNumber('look',LOOK_SENSITIVITY.default,LOOK_SENSITIVITY.min,LOOK_SENSITIVITY.max)}" aria-label="Mouse sensitivity"><label for="mapTurn">Map</label><select id="mapTurn"><option value="player">Turns with you</option><option value="north">North up</option></select><label for="cameraMotion">Camera motion</label><select id="cameraMotion"><option value="full">Full</option><option value="reduced">Reduced</option></select><button class="fs-button" type="button" data-fullscreen></button></div><button class="fs-button fs-lobby" type="button" data-fullscreen></button>`;

const gameEl=document.querySelector<HTMLDivElement>('#game')!;
const lobbyEl=document.querySelector<HTMLDivElement>('#lobby')!;
const hudEl=document.querySelector<HTMLDivElement>('#hud')!;
/** Volume, mouse, map: one live element, moved into the pause card each time the HUD is drawn. */
const settingsEl=document.querySelector<HTMLDivElement>('#volume')!;
const world=new FacilityWorld(gameEl);
const audio=new GameAudio();
audio.onAmbientEvent=kind=>{if(kind==='thunder'||kind==='powerSag')world.playPlaceEvent(kind);};
const voice=new VoiceClient(audio);
let voiceControls:{destroy():void}|undefined;
let ownFear=0, hauntReadyAt=0;
let prey:Array<{id:string;level:number}>=[];
/** The most frightened human, if terrified and in reach: what the Unseen says next is for them alone. */
function terrifiedPrey():PlayerState|undefined{
  const me=localPlayer(),top=prey[0];
  const target=top&&top.level>=FEAR_TERRIFIED?snapshot?.players.find(p=>p.id===top.id):undefined;
  return me&&target?.alive&&Math.hypot(target.position.x-me.position.x,target.position.z-me.position.z)<=PREY_RANGE?target:undefined;
}
function voiceFrame():VoiceHudFrame|undefined{
  const local=localPlayer();
  return snapshot&&{snapshot,local,serverNow:Date.now()+serverTimeOffset,listener:local?.role==='entity'?terrifiedPrey():undefined};
}
/** False when there is no stolen voice to use: the key whispers instead. */
function tryMimic():boolean{const f=voiceFrame();return !!f&&voiceHud.speak(f,yaw);}
const director=new ScareDirector();
let stalk:StalkProgress={seconds:0,readyAt:0}, previewIndex=0;
function clearScares(){
  director.reset();
  stalk={seconds:0,readyAt:0};
  world.dread?.clear();audio.clearDread();audio.trackThrows([]);
  hudEl.querySelector('#polaroidStack')?.replaceChildren();
}
function showPhoto(photo:PhotoEvent,preview=false) {
  if(!snapshot)return;
  const image=world.renderPolaroid(photo);
  const card=showPolaroid(hudEl,image,photoCaption(photo,snapshot.players,localId),{caught:photo.caught});
  if(preview || director.hauntPhoto(Date.now(),photo.caught,photo.byId===localId && !!localPlayer()?.alive)){
    hauntNegative(card,image,photo,snapshot.players,getMap(snapshot.mapId));
  }
}
function scare(kind:Scare,sourceId?:string,preview=false){
  const local=localPlayer(), now=Date.now();
  if(!snapshot || !local?.alive || snapshot.phase!=='playing'|| !world.dread)return;
  if(preview){world.dread.clear();world.clearHaunt();audio.clearDread();hudEl.querySelector('#polaroidStack')?.replaceChildren();}
  director.reserve(now,kind);
  if(kind==='photo'){
    const {x,y,z}=world.camera.position;
    showPhoto({at:now,id:'preview',position:{x,y,z},yaw,pitch,caught:false,byId:localId},true);
    return;
  }
  const source=kind==='mirror'?local:snapshot.players.find(p=>p.role==='human'&&p.alive&&p.id!==localId&&(!sourceId||p.id===sourceId));
  const at=world.dread.show(kind,world.camera,now,source,preview);
  audio.dread(kind,at,snapshot.mapId);
  if(kind==='map' && snapshot.mapId==='starfall-galleria')addEvent('Mall PA · Attention, shoppers… the exits are now closed.');
}
function updateStalk(local:PlayerState,now:number){
  const bar=hudEl.querySelector<HTMLElement>('#stalk');
  if(!bar)return;
  const name=snapshot?.players.find(p=>p.id===stalk.targetId)?.name;
  const text=local.alive?stalkHint(stalk,name,now):'';
  bar.classList.toggle('hidden',!text);
  if(!text)return;
  bar.querySelector('span')!.textContent=text;
  bar.style.setProperty('--charge',100*stalk.seconds/STALK_REVEAL_SECONDS+'%');
  bar.classList.toggle('ready',stalk.seconds>=STALK_CAST_SECONDS);
  bar.querySelector('i')!.style.display=name?'':'none';
}
function clearFear(){clearScares();hauntReadyAt=0;ownFear=0;prey=[];feel.setFear(0,[]);}
if(new URLSearchParams(location.search).has('debug'))(window as unknown as Record<string,unknown>).__unseen={world,audio,voice,get feel(){return feel;},get snapshot(){return snapshot;}};
const wave3=createWave3Hud(hudEl);
const voiceHud=createVoiceHud(hudEl,voice,{world,audio});
let reelView:{destroy():void}|undefined;
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Camera motion: as the player set it, else as their system asks. The attribute is all that hud.css and style.css read. */
const CAMERA_MOTIONS=['full','reduced'] as const;
const cameraMotion=loadChoice('motion',CAMERA_MOTIONS,reducedMotion?'reduced':'full');
function applyMotion(reduced:boolean){document.documentElement.dataset.motion=reduced?'reduced':'full';world.setCalmMotion(reduced);}
applyMotion(cameraMotion==='reduced');
const minimap=createMinimap({size:loadChoice('map',MINIMAP_SIZES,'small'),turn:loadChoice('map-turn',MINIMAP_TURNS,'player'),reducedMotion});
/** Reused every frame. */
let mapFrame:MinimapFrame|undefined;
let huntTarget:HuntGuide['target'];
const feel=createFeelController(world,audio,{worldHandlesCrouch:true,reducedMotion:cameraMotion==='reduced',onCommand:command=>send({type:'input',...command,pitch,focus:focusHeld})});
const LOCAL_FEEL_ABILITIES=new Set<string>(LOCAL_ABILITIES);
function useAbility(ability:AbilityName){send({type:'ability',ability});if(LOCAL_FEEL_ABILITIES.has(ability))feel.onLocalAbility(ability as LocalAbility);}

let socket:WebSocket|undefined;
let localId='';
let snapshot:RoomSnapshot|undefined;
let serverTimeOffset=0;
let yaw=0,pitch=0;
let lookSensitivity=loadNumber('look',LOOK_SENSITIVITY.default,LOOK_SENSITIVITY.min,LOOK_SENSITIVITY.max);
let focusHeld=false;
let facingKey='';
let joined=false;
let connectionFailed=false;
let leavingRoom=false;
let flashOn=true;
let jumpQueued=false;
const keys=new Set<string>();
let lobbySignature='';
let hudRoleSignature='';
let lastRoundStatus='';
/** When the last round ended: the reset event right behind it must not wipe the result. */
let roundEndedAt=-Infinity;
let lastRattled:{name:string;peak:number}|undefined;
const eventHistory:FeedEntry[]=[];
// UI-only state (presentation; never sent to the server).
let lastJoinCode='';
let hudLastHealth:number|undefined;
let endRoundArmedAt:number|undefined;
let endRoundTimer:ReturnType<typeof setTimeout>|undefined;
let roleBannerTimer:ReturnType<typeof setTimeout>|undefined;
const EVENT_LIFETIME_MS=8000;
let previousCarriers=new Map<string,string|undefined>();
let hasPreviousSnapshot=false;

function renderLobby() {
  const invitedCode=parseRoomCodeFromSearch(location.search);
  const code=lastJoinCode||invitedCode||'';
  lobbyEl.innerHTML=renderIntroMarkup({name:loadDisplayName(),code,invited:!!invitedCode&&code===invitedCode});
  const nameInput=document.querySelector<HTMLInputElement>('#name')!;const codeInput=document.querySelector<HTMLInputElement>('#code')!;const joinCodeStatus=document.querySelector<HTMLElement>('#joinCodeStatus')!;const submitButton=document.querySelector<HTMLButtonElement>('#submitJoin')!;
  const syncJoinLabel=()=>{submitButton.textContent=codeInput.value.length===6?`Join ${codeInput.value}`:'Join room';};
  const commitName=()=>{nameInput.value=normalizeDisplayName(nameInput.value);saveDisplayName(nameInput.value);return nameInput.value;};
  const create=()=>{lastJoinCode='';void enter(commitName(),'create');};
  const submitJoin=()=>{
    codeInput.value=normalizeRoomCodeInput(codeInput.value);
    const reason=getRoomJoinUnavailableReason(codeInput.value);
    if(reason){joinCodeStatus.textContent=reason;codeInput.setAttribute('aria-invalid','true');codeInput.focus();return;}
    joinCodeStatus.textContent='';codeInput.removeAttribute('aria-invalid');
    lastJoinCode=codeInput.value;
    void enter(commitName(),'join',codeInput.value);
  };
  document.querySelector('#create')!.addEventListener('click',create);
  submitButton.addEventListener('click',submitJoin);
  codeInput.addEventListener('input',()=>{
    const caret=codeInput.selectionStart??codeInput.value.length;const before=codeInput.value.length;
    codeInput.value=normalizeRoomCodeInput(codeInput.value);
    const pos=Math.max(0,caret-(before-codeInput.value.length));codeInput.setSelectionRange(pos,pos);
    if(codeInput.hasAttribute('aria-invalid')&&!getRoomJoinUnavailableReason(codeInput.value)){codeInput.removeAttribute('aria-invalid');joinCodeStatus.textContent='';}
    syncJoinLabel();
  });
  codeInput.addEventListener('keydown',(e)=>{if(e.key==='Enter'){e.preventDefault();submitJoin();}});
  // Enter in the name field joins when a code is filled in (e.g. from an invite link), otherwise creates.
  nameInput.addEventListener('keydown',(e)=>{if(e.key==='Enter'){e.preventDefault();if(codeInput.value.trim())submitJoin();else create();}});
  syncJoinLabel();
  if(code){nameInput.focus();nameInput.select();}
  else if(matchMedia('(pointer:fine)').matches){nameInput.focus();nameInput.select();}
}

/** Nobody enters without an open microphone: voice is how this game is played. */
async function enter(name:string,action:'create'|'join',code='') {
  if(!canOpenConnection(joined,leavingRoom,socket?.readyState))return;
  void audio.unlock();
  lobbyEl.innerHTML=renderStatusMarkup({kicker:'Microphone',message:MIC_HELP.requesting,busy:true});
  const state=await voice.openMic();
  if(state==='on'){connect(name,action,code);return;}
  lobbyEl.innerHTML=renderStatusMarkup({kicker:'Microphone needed',title:'WE CAN\'T HEAR YOU',message:MIC_HELP[state],tone:'error',actions:'<button class="primary" id="micRetry" type="button">Try again</button><button class="secondary" id="micBack" type="button">Back</button>'});
  const retry=document.querySelector<HTMLButtonElement>('#micRetry')!;
  retry.addEventListener('click',()=>void enter(name,action,code));
  document.querySelector('#micBack')!.addEventListener('click',renderLobby);
  retry.focus();
}

/** The microphone went away while in a room (unplugged, permission withdrawn): play waits until it is back. */
const micGate=document.createElement('div');
micGate.className='overlay mic-gate hidden';
document.body.append(micGate);
voice.onChange(({micState})=>{
  const lost=joined&&!!snapshot&&(micState==='denied'||micState==='error'||micState==='unsupported');
  const was=!micGate.classList.contains('hidden');
  if(!lost){if(was&&micState!=='requesting'){micGate.classList.add('hidden');micGate.innerHTML='';}return;}
  releaseInputs();
  if(document.pointerLockElement===world.renderer.domElement)document.exitPointerLock();
  micGate.innerHTML=renderStatusMarkup({kicker:'Microphone lost',title:'WE CAN\'T HEAR YOU',message:MIC_HELP[micState],tone:'error',actions:'<button class="primary" id="micReopen" type="button">Turn it back on</button><button class="secondary" id="micLeave" type="button">Leave room</button>'});
  micGate.classList.remove('hidden');
  micGate.querySelector('#micReopen')!.addEventListener('click',()=>void voice.openMic());
  micGate.querySelector('#micLeave')!.addEventListener('click',leaveCurrentRoom);
});

function connect(name:string,action:'create'|'join',code='') {
  if(!canOpenConnection(joined,leavingRoom,socket?.readyState))return;
  const displayName=normalizeDisplayName(name);
  void audio.unlock();
  connectionFailed=false;leavingRoom=false;
  joined=true; lobbyEl.innerHTML=renderStatusMarkup({kicker:'Establishing connection',message:action==='create'?'Opening a private room…':`Finding room ${code.trim().toUpperCase()}…`,busy:true});
  const wsUrl=buildWebSocketUrl(location);
  // Compressed snapshots (see SNAPSHOT_COMPRESSION_PARAM) when the browser can inflate raw DEFLATE.
  const canInflate=typeof DecompressionStream==='function';
  const url=new URL(wsUrl);
  url.searchParams.set('doors',DOOR_PROTOCOL);
  if(canInflate)url.searchParams.set(SNAPSHOT_COMPRESSION_PARAM,'1');
  try{socket=new WebSocket(url.toString());socket.binaryType='arraybuffer';}catch{showConnectionFailure('Could not open a connection to the game server. Check the server address and try again.');return;}
  const connection=socket;
  socket.addEventListener('open',()=>{const msg:ClientMessage=action==='create'?{type:'create',name:displayName}:{type:'join',name:displayName,roomCode:code.trim().toUpperCase()};if(connection.readyState===WebSocket.OPEN)connection.send(JSON.stringify(msg));});
  // Binary frames inflate asynchronously; one queue keeps every message in arrival order.
  let inbox:Promise<void>=Promise.resolve();
  const thisSocket=socket;
  socket.addEventListener('message',(event)=>{
    const data=event.data as string|ArrayBuffer;
    inbox=inbox.then(async()=>{
      let text:string;
      if(typeof data==='string')text=data;
      else{try{text=await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();}catch{return;}}
      if(socket!==thisSocket)return;
      let msg:ServerMessage;try{msg=JSON.parse(text) as ServerMessage;}catch{return;}
      if(voice.handleServerMessage(msg as never))return;handleServerMessage(msg);
    });
  });
  socket.addEventListener('close',()=>{
    if(socket!==connection)return;
    joined=false;audio.stopAmbience();voice.leaveRoom();wave3.reset();minimap.reset();reelView?.destroy();reelView=undefined;
    if(connectionFailed)return;
    lobbySignature='';snapshot=undefined;localId='';hasPreviousSnapshot=false;previousCarriers.clear();feel.reset();clearScares();
    if(leavingRoom){
      leavingRoom=false;hudRoleSignature='';hudEl.classList.add('hidden');settingsEl.classList.add('hidden');
      lobbyEl.classList.remove('hidden');renderLobby();
    }
    else showConnectionFailure('The connection to the room closed. The server may have restarted or your network dropped. Go back and rejoin with the same code.');
  });
  socket.addEventListener('error',()=>{if(!leavingRoom)showConnectionFailure('Could not reach the game server. Check your internet connection or ask the host whether the server is online, then try again.');});
}

function showConnectionFailure(message:string) {
  connectionFailed=true;joined=false;audio.stopAmbience();voice.leaveRoom();wave3.reset();minimap.reset();reelView?.destroy();reelView=undefined;
  if(snapshot?.roomCode&&!lastJoinCode)lastJoinCode=snapshot.roomCode;
  socket?.close();snapshot=undefined;localId='';hasPreviousSnapshot=false;previousCarriers.clear();feel.reset();clearScares();releaseInputs();
  if(document.pointerLockElement===world.renderer.domElement)document.exitPointerLock();
  hudEl.classList.add('hidden');settingsEl.classList.add('hidden');
  lobbyEl.classList.remove('hidden');
  lobbyEl.innerHTML=renderStatusMarkup({kicker:'Connection failed',title:'SIGNAL LOST',message:describeServerError(message),tone:'error',actions:'<button class="primary" id="retry" type="button">Back to intro</button>'});
  const retry=document.querySelector<HTMLButtonElement>('#retry');
  retry?.addEventListener('click',()=>{connectionFailed=false;lobbySignature='';renderLobby();});
  retry?.focus();
}

let voiceAt=0;
/** Runs every frame, and on snapshots while this tab is in the background, so nobody drops out of the conversation. */
function updateVoice(){
  if(!snapshot||!localId)return;
  voiceAt=performance.now();
  voice.update(snapshot,localId,{position:world.camera.position,yaw});
  updateRadio();
  const f=voiceFrame();if(f)voiceHud.update(f);
}

function send(msg:ClientMessage){socket?.readyState===WebSocket.OPEN&&socket.send(JSON.stringify(msg));}

function leaveCurrentRoom() {
  if(leavingRoom)return;
  leavingRoom=true;joined=false;snapshot=undefined;localId='';hasPreviousSnapshot=false;previousCarriers.clear();feel.reset();clearScares();
  lobbyEl.classList.remove('hidden');lobbyEl.innerHTML=renderStatusMarkup({kicker:'Leaving room',message:'Closing the room connection…',busy:true});
  lastJoinCode='';
  if(location.search.includes('room='))history.replaceState(null,'',`${location.pathname}${removeRoomParam(location.search)}${location.hash}`);
  performRoomLeave({
    clearInput:releaseInputs,
    stopAmbience:()=>{audio.stopAmbience();voice.leaveRoom();wave3.reset();minimap.reset();reelView?.destroy();reelView=undefined;},
    releasePointerLock:()=>{if(document.pointerLockElement===world.renderer.domElement)document.exitPointerLock();},
    closeConnection:()=>{
      if(socket&&socket.readyState!==WebSocket.CLOSED){if(socket.readyState<WebSocket.CLOSING)socket.close();}
      else{
        leavingRoom=false;hudRoleSignature='';hudEl.classList.add('hidden');settingsEl.classList.add('hidden');
        lobbySignature='';lobbyEl.classList.remove('hidden');renderLobby();
      }
    },
  });
}

function handleServerMessage(msg:ServerMessage) {
  if(msg.type==='welcome'){clearFear();localId=msg.id;audio.startAmbience();voice.start(m=>send(m as unknown as ClientMessage));}
  if(msg.type==='snapshot'){
    serverTimeOffset=msg.snapshot.serverTime-Date.now();
    feel.onSnapshot(msg.snapshot,localId);
    const me=msg.snapshot.players.find(p=>p.id===localId);
    const key=me?`${msg.snapshot.phase}:${me.alive}:${me.role}:${msg.snapshot.mapId}`:'';
    if(me&&key!==facingKey){if(msg.snapshot.phase==='playing'&&me.alive&&!facingKey.startsWith(`playing:true:${me.role}:${msg.snapshot.mapId}`)){yaw=me.rotation;pitch=0;}facingKey=key;}
    previousCarriers=new Map(msg.snapshot.props.map(prop=>[prop.id,prop.carrierId]));
    hasPreviousSnapshot=true;
    const wasPlaying=snapshot?.phase==='playing',wasAlive=!!localPlayer()?.alive;
    const nextDoors=msg.snapshot.doors;
    if(wasPlaying && msg.snapshot.phase==='playing' && nextDoors && snapshot?.doors && snapshot.mapId===msg.snapshot.mapId && snapshot.doors!==nextDoors){
      for(const {index,box} of doorsFor(snapshot.mapId)){
        if(snapshot.doors[index]!==nextDoors[index])audio.door(nextDoors[index],box.position);
      }
    }
    snapshot=msg.snapshot;
    if(wasAlive&&!me?.alive)clearScares();
    audio.trackThrows(snapshot.props);
    // Death and round end drop every held input: no phantom sprint, beam or trigger afterwards.
    if((wasPlaying&&snapshot.phase!=='playing')||(wasAlive&&!me?.alive))releaseInputs();
    // Whoever just clicked in the lobby (the host on Start) goes straight in; everyone else gets "Click to play".
    // A new round never waits behind the last one's replay.
    if(!wasPlaying&&snapshot.phase==='playing'&&reelView){reelView.destroy();reelView=undefined;}
    if(!wasPlaying&&snapshot.phase==='playing'&&navigator.userActivation?.isActive&&!isTypingTarget(document.activeElement))lockPointer();
    if(wasPlaying&&snapshot.phase!=='playing'&&document.pointerLockElement===world.renderer.domElement)document.exitPointerLock();
    if(joined) renderLobbyState();
    if(joined&&performance.now()-voiceAt>250)updateVoice();
  }
  if(msg.type==='fear'){ownFear=msg.self??0;prey=msg.prey??[];feel.setFear(ownFear,prey);}
  if(msg.type==='haunted'){
    hauntReadyAt=msg.readyAt;
    world.playGesture('whisper');
    addEvent(`Haunting ${snapshot?.players.find(p=>p.id===msg.targetId)?.name??'a survivor'}`);
  }
  if(msg.type==='stalk'){
    if(stalk.targetId && msg.readyAt>stalk.readyAt){
      world.playGesture('whisper');
      addEvent(stalk.seconds>=STALK_REVEAL_SECONDS?'Reveal unleashed':'Hallucination sent');
    }
    stalk=msg;
  }
  if(msg.type==='propThrow')audio.launchProp(msg,msg.byId===localId);
  if(msg.type==='dread')scare(msg.kind,msg.sourceId);
  if(msg.type==='phantom'){
    director.reserve(Date.now());
    if(msg.phantom.kind==='friend')scare('double',msg.phantom.sourceId);
    else feel.onPhantom(msg.phantom);
  }
  if(msg.type==='chat'){addEvent(`${msg.name}: ${msg.text}`,'chat');audio.ui();}
  if(msg.type==='photo'){
    feel.onPhoto(msg.photo);
    try{showPhoto(msg.photo);}catch{/* the photo is a bonus; never break the round */}
  }
  if(msg.type==='reel'){
    reelView?.destroy();
    if(document.pointerLockElement)document.exitPointerLock();
    reelView=showReel(document.body,msg.reel,{localId,mode:snapshot?.mode,rattled:lastRattled,onClose:()=>{reelView=undefined;}});
  }
  if(msg.type==='event'){
    if(msg.kind==='roundStart')fedOn.clear();
    if(msg.kind==='roundStart'||msg.kind==='roundEnd')clearFear();
    if(msg.kind==='feed'&&msg.targetId)fedOn.add(msg.targetId);
    if(msg.text)addEvent(msg.text,'',msg);
    feel.onEvent(msg);
    wave3.onEvent(msg,localId,localRole());
    if(msg.kind==='roundStart'){if(performance.now()-roundEndedAt>1000){lastRoundStatus='';lastRattled=undefined;}lobbySignature='';}
    if(msg.kind==='roundEnd'){roundEndedAt=performance.now();lastRattled=msg.rattled;lastRoundStatus=msg.rattled?`${msg.text}. Most rattled: ${msg.rattled.name} (${Math.round(msg.rattled.peak*100)}% fear)`:msg.text;lobbySignature='';if(snapshot?.phase==='lobby')renderLobbyState();}
  }
  if(msg.type==='error'){
    if(!snapshot||snapshot.phase==='lobby')showConnectionFailure(msg.text);
    else addEvent(msg.text,'alert');
  }
}

function syncInviteUrl(code:string){
  if(parseRoomCodeFromSearch(location.search)===code)return;
  const params=new URLSearchParams(location.search);params.set('room',code);
  history.replaceState(null,'',`${location.pathname}?${params.toString()}${location.hash}`);
}

// ---- UI-only state for the ward / revive / cooldown HUD (presentation; never sent to the server).
interface EventMeta { kind?:string; winner?:RoundWinner; bearing?:MotionBearing; playerId?:string; targetId?:string; position?:Vec3 }
let lastRoundWinner:RoundWinner|undefined;
let lastRoundMode:Mode|undefined;
let controlsRoundKey='';
const cooldownTracks=new Map<string,CooldownTrack>();
let motionToastTimer:ReturnType<typeof setTimeout>|undefined;
let lastEntityVeil:number|undefined;
let pingTarget:{x:number;z:number;until:number}|undefined;
/** Purge soldiers the Unseen has fed on: out for the round, so nobody is offered a revive. */
const fedOn=new Set<string>();
let currentPrompt:InteractionPrompt={kind:'none'};
let phaseShownAt=0;
const PHASE_BANNER_FULL_MS=6000;
const ROLE_BANNER_MS=7000;

function renderLobbyState() {
  if(!snapshot)return;
  const local=snapshot.players.find(p=>p.id===localId);
  syncInviteUrl(snapshot.roomCode);
  if(snapshot.phase==='lobby'){
    lobbyEl.classList.remove('hidden');
    hudRoleSignature='';controlsRoundKey='';
    const countdown=document.querySelector('#nextRoundTime');
    if(countdown&&snapshot.nextRoundAt){const text=`Next round in ${Math.max(0,Math.ceil((snapshot.nextRoundAt-snapshot.serverTime)/1000))} s.`;if(countdown.textContent!==text)countdown.textContent=text;}
    const signature=JSON.stringify({phase:snapshot.phase,mode:snapshot.mode,mapId:snapshot.mapId,hostId:snapshot.hostId,localId,players:snapshot.players.map(p=>[p.id,p.name,p.role,p.tool,p.primary]),settings:snapshot.settings,next:[snapshot.nextRoundAt,snapshot.nextEntityId],result:lastRoundStatus,winner:lastRoundWinner});
    if(signature!==lobbySignature){
      lobbySignature=signature;
      const active=document.activeElement;
      const focusedId=active instanceof HTMLElement&&lobbyEl.contains(active)?active.id:'';
      const previousPanel=lobbyEl.querySelector<HTMLElement>('.room-panel');
      const scrollTop=previousPanel?.scrollTop??0;
      const howtoOpen=lobbyEl.querySelector<HTMLDetailsElement>('.room-panel .howto')?.open??false;
      lobbyEl.innerHTML=renderRoomLobbyMarkup({snapshot,localId,startReason:getRoundStartUnavailableReason(snapshot.phase,snapshot.hostId,localId),result:lastRoundStatus||undefined,winner:lastRoundStatus?lastRoundWinner:undefined,resultMode:lastRoundMode});
      voiceControls?.destroy();{const slot=document.createElement('div');slot.id='voiceSlot';const actions=lobbyEl.querySelector('.lobby-actions');if(actions?.parentElement)actions.parentElement.insertBefore(slot,actions);else lobbyEl.querySelector('.panel')?.append(slot);voiceControls=renderVoiceNote(slot,voice);}
      document.querySelector('#mode')?.addEventListener('change',(e)=>send({type:'setMode',mode:(e.target as HTMLSelectElement).value as Mode}));
      bindLoadout(lobbyEl,choice=>send({type:'setLoadout',...choice}));
      document.querySelector('#botCount')?.addEventListener('change',e=>send({type:'setBots',count:Number((e.target as HTMLSelectElement).value)}));
      document.querySelector('#roundLength')?.addEventListener('change',(e)=>send({type:'setSetting',key:'roundLength',value:Number((e.target as HTMLSelectElement).value)}));
      document.querySelector('#health')?.addEventListener('change',(e)=>send({type:'setSetting',key:'humanHealth',value:Number((e.target as HTMLInputElement).value)}));
      document.querySelector('#respawn')?.addEventListener('change',(e)=>send({type:'setSetting',key:'respawn',value:(e.target as HTMLInputElement).checked}));
      document.querySelector('#start')?.addEventListener('click',()=>{if(snapshot&&canHostStartRound(snapshot.phase,snapshot.hostId,localId))send({type:'startRound'});});
      document.querySelector('#leave')?.addEventListener('click',leaveCurrentRoom);
      document.querySelectorAll<HTMLButtonElement>('[data-role]').forEach(b=>b.addEventListener('click',()=>send({type:'setRole',targetId:b.dataset.role!,role:b.dataset.value as 'human'|'entity'})));
      document.querySelector('#map')?.addEventListener('change',(e)=>send({type:'setMap',mapId:(e.target as HTMLSelectElement).value as 'research-facility'|'hollow-lane'|'ashgrove-manor'}));
      const roomCode=snapshot.roomCode;
      const copyStatus=document.querySelector<HTMLElement>('#copyStatus');
      const copy=async(text:string,done:string)=>{const ok=await copyText(text);if(copyStatus)copyStatus.textContent=ok?done:`Copy failed. Share this: ${text}`;};
      document.querySelector('#copyCode')?.addEventListener('click',()=>void copy(roomCode,`Copied ${roomCode}.`));
      document.querySelector('#copyInvite')?.addEventListener('click',()=>void copy(buildInviteUrl(location,roomCode),'Invite link copied. Paste it to your friends.'));
      const panel=lobbyEl.querySelector<HTMLElement>('.room-panel');
      if(panel&&previousPanel)panel.scrollTop=scrollTop;
      const howto=lobbyEl.querySelector<HTMLDetailsElement>('.howto');
      if(howto&&howtoOpen)howto.open=true;
      if(focusedId)document.getElementById(focusedId)?.focus();
    }
    hudEl.classList.add('hidden');settingsEl.classList.add('hidden');
  }else{
    lobbyEl.classList.add('hidden');hudEl.classList.remove('hidden');settingsEl.classList.remove('hidden');
    ensureHud(local);
    if(local)wave3.update(snapshot,localId,Date.now()+serverTimeOffset);
  }
}

function resetEndRoundButton(){
  endRoundArmedAt=undefined;
  if(endRoundTimer)clearTimeout(endRoundTimer);
  endRoundTimer=undefined;
  const button=hudEl.querySelector<HTMLButtonElement>('#endRound');
  if(button){button.classList.remove('armed');button.textContent='End round for everyone';}
}

/** The card waits until the player is actually in (mouse captured); before that the play card says the same. */
let roleBannerDue=false;
function showRoleBanner(){
  const banner=hudEl.querySelector<HTMLElement>('#roleBanner');
  roleBannerDue=document.pointerLockElement!==world.renderer.domElement;
  if(!banner||roleBannerDue)return;
  banner.classList.remove('hidden');pulseClass(banner,'show');
  if(roleBannerTimer)clearTimeout(roleBannerTimer);
  roleBannerTimer=setTimeout(()=>banner.classList.add('hidden'),ROLE_BANNER_MS);
}

function ensureHud(local?:PlayerState){
  if(!snapshot||!local)return;
  const entity=local.role==='entity';
  const isHost=snapshot.hostId===localId;
  const echo=isEcho(local);
  const signature=`${snapshot.phase}:${snapshot.mode}:${local.role}:${isHost?'host':'guest'}:${snapshot.mapId}:${echo?'echo':''}`;
  const chatWasFocused=document.activeElement===hudEl.querySelector('#chatInput');
  const chatSelection=chatWasFocused?((document.activeElement as HTMLInputElement).selectionStart??0):0;
  const chatDraft=chatWasFocused?(document.activeElement as HTMLInputElement).value:'';
  if(signature!==hudRoleSignature){
    const roleKey=(sig:string)=>sig.split(':').slice(0,3).join(':');
    const announceRole=roleKey(signature)!==roleKey(hudRoleSignature);
    hudRoleSignature=signature;
    resetEndRoundButton();
    const roundKey=`${snapshot.mode}:${snapshot.roundEndsAt}`;
    if(controlsRoundKey!==roundKey){controlsRoundKey=roundKey;noteRoundStarted();}
    cooldownTracks.clear();
    hudEl.innerHTML=renderHudMarkup({roomCode:snapshot.roomCode,mode:snapshot.mode,mapName:getMap(snapshot.mapId).name,role:local.role,isHost,respawn:snapshot.settings.respawn,controlsCollapsed:getControlsCollapsed(),pointerLocked:document.pointerLockElement===world.renderer.domElement,echo,tool:local.tool});
    hudEl.querySelector('#settingsSlot')!.append(settingsEl);
    hudEl.querySelector<HTMLButtonElement>('#resume')!.addEventListener('click',e=>{(e.currentTarget as HTMLElement).blur();lockPointer();});
    const chat=document.querySelector<HTMLInputElement>('#chatInput')!;
    chat.addEventListener('keydown',(e)=>{if(e.key==='Enter'){e.preventDefault();if(chat.value.trim())send({type:'chat',text:chat.value});chat.value='';chat.blur();}});
    const feed=document.querySelector<HTMLElement>('#eventFeed');
    if(feed){
      feed.replaceChildren();
      const now=Date.now();
      for(const entry of eventHistory.slice(-8)){const left=EVENT_LIFETIME_MS-(now-entry.at);if(left>300)appendEventElement(feed,entry,left);}
    }
    lastChannel=undefined;
    minimap.mount(hudEl.querySelector<HTMLElement>('#minimap'));
    if(chatWasFocused){const replacement=hudEl.querySelector<HTMLInputElement>('#chatInput');if(replacement){replacement.value=chatDraft;replacement.focus();replacement.setSelectionRange(chatSelection,chatSelection);}}
    hudEl.querySelector('#leaveRoom')?.addEventListener('click',leaveCurrentRoom);
    hudEl.querySelector('#controlsToggle')?.addEventListener('click',()=>setControlsCollapsed(!getControlsCollapsed()));
    const endRound=hudEl.querySelector<HTMLButtonElement>('#endRound');
    endRound?.addEventListener('click',()=>{
      if(!snapshot||snapshot.hostId!==localId||snapshot.phase!=='playing')return;
      const result=resolveConfirmClick(endRoundArmedAt,Date.now());
      if(result.fire){resetEndRoundButton();endRound.textContent='Ending round…';send({type:'restartRound'});return;}
      endRoundArmedAt=result.armedAt;endRound.classList.add('armed');endRound.textContent='Click again to end';
      if(endRoundTimer)clearTimeout(endRoundTimer);
      endRoundTimer=setTimeout(resetEndRoundButton,3000);
    });
    hudLastHealth=undefined;
    if(announceRole)showRoleBanner();
  }
  const now=Date.now()+serverTimeOffset;
  const marked=local.role==='entity' && local.markedUntil>now;
  const revealed=local.revealUntil>now;
  const maxHealth=Math.max(1,local.maxHealth??snapshot.settings.humanHealth);
  const healthState=entity?'stable':getHealthState(local.health,maxHealth,local.alive);
  const locked=document.pointerLockElement===world.renderer.domElement;
  const hudClassName=`hud role-${local.role} health-${healthState}${marked?' marked':''}${revealed?' revealed':''}${locked?' locked':''} map-${minimap.size}`;
  if(hudEl.className!==hudClassName)hudEl.className=hudClassName;
  const label=document.querySelector<HTMLElement>('#healthLabel');
  const value=document.querySelector<HTMLElement>('#healthValue');
  const fill=document.querySelector<HTMLElement>('#healthFill');
  const hunger=entity?hungerState(local.hunger):undefined;
  const calmState=hunger?.empowered?'Next slash hits harder':snapshot.mode!=='purge'&&hunger&&hunger.fraction<.01?'Nearly invisible · stalk to grow hungry':'Nearly invisible';
  const stateText=entity?entityStateText(local,now):'';
  const exposed=entity&&stateText!=='Nearly invisible';
  const wearing=local.disguise;
  const copied=wearing?snapshot.players.find(p=>p.role==='human' && p.id===wearing.sourceId)?.name:undefined;
  const wait=Math.ceil(((local.disguiseReadyAt??0)-now)/1000);
  const mask=wearing?'As '+(copied??'Survivor')+' · '+Math.max(0,Math.ceil((wearing.until-now)/1000))+'s · X Drop':'';
  const labelText=entity?(mask || (exposed?stateText:calmState)):healthState==='critical'?'Critical':'Health';
  const cover=hudEl.querySelector<HTMLElement>('#disguiseHint');
  if(cover)cover.textContent=wearing?'Attacking drops disguise · Click again to strike':wait>0?'X Disguise · '+wait+'s':'X Disguise';
  if(label&&label.textContent!==labelText)label.textContent=labelText;
  const valueText=entity?'':String(Math.max(0,Math.round(local.health)));
  if(value&&value.textContent!==valueText)value.textContent=valueText;
  const fillWidth=`${Math.max(0,Math.min(100,local.health/maxHealth*100))}%`;
  if(fill&&fill.style.width!==fillWidth)fill.style.width=fillWidth;
  if(!entity&&hudLastHealth!==undefined&&local.health<hudLastHealth){pulseClass(hudEl.querySelector<HTMLElement>('#damageFlash'),'hit');pulseClass(hudEl.querySelector<HTMLElement>('#healthRow'),'hurt');}
  hudEl.querySelector('#healthRow')?.classList.toggle('danger',exposed);
  // Nothing to act on at full health: the row steps back until it matters.
  hudEl.querySelector('#healthRow')?.classList.toggle('quiet',!entity&&local.health>=maxHealth);
  hudLastHealth=entity?undefined:local.health;
  const down=hudEl.querySelector<HTMLElement>('#downOverlay');
  if(down){
    const reviver=local.alive?undefined:findReviver(snapshot.players,local.id);
    const downText=local.alive||echo?'':getDownMessage(snapshot.mode,snapshot.settings.respawn,{revivable:isRevivable(local,snapshot)&&!fedOn.has(localId),reviverName:reviver?.name});
    const downKey=`${downText}|${reviver?'r':''}`;
    if(down.dataset.text!==downKey){
      down.dataset.text=downKey;
      down.innerHTML=downText?`<div class="down-title">Incapacitated</div><div class="down-text">${escapeHtml(downText)}</div>${reviver?'<div class="down-progress" aria-hidden="true"><div id="downProgressFill"></div></div>':''}`:'';
      down.classList.toggle('hidden',!downText);
    }
    const fill=reviver?down.querySelector<HTMLElement>('#downProgressFill'):null;
    if(fill)fill.style.width=`${Math.round(channelProgress(reviver?.channel,now)*100)}%`;
  }
  const echoBar=hudEl.querySelector<HTMLElement>('#echoBar');
  if(echoBar){
    const readyAt=(local.cooldowns as Record<string,number>|undefined)?.ping;
    const wait=readyAt&&readyAt>now?`next ping in ${Math.ceil((readyAt-now)/1000)} s`:`Q shows the living where the Unseen is (every ${secondsText(PING_COOLDOWN_MS)})`;
    const text=echo?`You are an Echo · ${wait} · a friend can revive you`:'';
    if(echoBar.textContent!==text){echoBar.textContent=text;echoBar.classList.toggle('hidden',!text);}
  }
  updateGameInfo(local);
}

function updateGameInfo(local:PlayerState) {
  if(!snapshot)return;
  const now=Date.now()+serverTimeOffset;
  const timer=hudEl.querySelector<HTMLElement>('#roundTimer');
  const hasTimer=snapshot.mode!=='sandbox'&&snapshot.roundEndsAt>0;
  if(timer){
    if(hasTimer){
      const remaining=Math.max(0,snapshot.roundEndsAt-now);
      const timerText=formatRoundTimer(remaining);
      if(timer.textContent!==timerText)timer.textContent=timerText;
      timer.classList.toggle('urgent',remaining<=60000);
    }
    if(timer.classList.contains('hidden')!==!hasTimer)timer.classList.toggle('hidden',!hasTimer);
  }
  const goal=snapshot.containmentGoal??4;
  const objective=hudEl.querySelector<HTMLElement>('#gameObjective');
  const bots=snapshot.mode==='sandbox' && snapshot.players.some(p=>p.bot);
  const botHint=bots && localId===snapshot.hostId ? (snapshot.botsPaused?'B · Resume bots':'B · Freeze bots') : undefined;
  const objectiveText=botHint ?? getObjectiveText(snapshot.mode,local.role,snapshot.settings.respawn,goal);
  if(objective&&objective.textContent!==objectiveText)objective.textContent=objectiveText;
  const objectiveShort=hudEl.querySelector<HTMLElement>('#gameObjectiveShort');
  // Carrying the flame, the next step is the goal.
  const flame=local.role==='human'&&local.alive&&hasLantern(local);
  const guide=huntGuide(snapshot,local,now);
  const shortText=botHint ?? guide?.title ?? (local.echo?'Help your team with Q':getObjectiveShortText(snapshot.mode,local.role,goal));
  huntTarget=guide?.target;
  if(snapshot.mode==='hunt'){
    const hint=hudEl.querySelector<HTMLElement>('#huntHint')!;
    const step=local.channel?'':guide?.hint??'';
    if(hint.textContent!==step)hint.textContent=step;
    const target=hudEl.querySelector<HTMLElement>('#huntTarget')!;
    target.classList.toggle('hidden',!huntTarget);
    if(huntTarget){
      const dir=directionToPoint(local.position,yaw,huntTarget.position);
      target.firstElementChild!.setAttribute('style',`transform:rotate(${dir.angle.toFixed(2)}rad)`);
      const name=target.querySelector('strong')!;
      if(name.textContent!==huntTarget.label)name.textContent=huntTarget.label;
      const metres=`${Math.round(dir.distance)} m`;
      if(target.lastElementChild!.textContent!==metres)target.lastElementChild!.textContent=metres;
    }
  }
  if(local.role==='human'&&snapshot.mode!=='purge'){
    const tool=hudEl.querySelector<HTMLElement>('#huntTool');
    if(tool){
      const tip=huntTool(local,snapshot);
      tool.classList.toggle('hidden',!tip);
      if(tool.lastElementChild!.textContent!==tip)tool.lastElementChild!.textContent=tip;
    }
  }
  hudEl.querySelector('#gameInfo')?.classList.toggle('has-flame',flame);
  if(objectiveShort&&objectiveShort.textContent!==shortText)objectiveShort.textContent=shortText;

  const entityPlayer=snapshot.players.find(p=>p.role==='entity');
  const containment=hudEl.querySelector<HTMLElement>('#containment');
  if(containment){
    // Ward tug-of-war: LIGHT x/n. Older servers without wards: the containment / flare-hit meter.
    const light=resolveLightView(snapshot.wards);
    const view=resolveContainment(snapshot);
    const show=snapshot.mode==='hunt'&&(!!light||!!entityPlayer||view.source==='containment');
    const value=light?light.lit:view.value;
    const key=show?(light?`L${light.labels.map(l=>l.lit?1:0).join('')}`:`C${view.value}/${view.goal}`):'';
    if(containment.dataset.hits!==key){
      const before=containment.dataset.value;
      const rose=!!before&&!!key&&value>Number(before);
      containment.dataset.hits=key;
      containment.dataset.value=String(value);
      containment.classList.toggle('light',!!light);
      containment.setAttribute('aria-label',light?`Light: ${light.lit} of ${light.total} wards lit`:'Containment progress');
      containment.innerHTML=show?(light?renderLightMarkup(light):renderContainmentMarkup(view)):'';
      containment.classList.toggle('hidden',!show);
      if(rose)pulseClass(containment,'bump');
    }
  }
  updateWardList(local);

  const chips:Array<[string,string]>=[];
  updateStalk(local,now);
  if (local.alive && snapshot.phase==='playing') {
    const {players,noises}=snapshot;
    if (local.role==='human' && noises.some(n=>n.stride && n.sourceId===local.id && n.expiresAt>now)) {
      chips.push(['warn','Loud steps · Walk to lose the trail']);
    } else if (local.role==='entity' && noises.some(n=>n.stride && n.expiresAt>now && soundSightEligible(n,local.position,local.id,players))) {
      chips.push(['good','Blue rings · Sprint or bait']);
    }
  }
  if(local.alive && isSoloSandbox(snapshot)){
    const k=previews[previewIndex];
    chips.push(['good','Y Next · U Try '+(k==='map'?locations[snapshot.mapId]:previewNames[k])]);
  }
  if(local.role==='entity'){
    // Its own visibility is the line above the hunger bar (entityStateText); chips are for the map.
    if(local.alive && !bots && isSoloSandbox(snapshot)){
      chips.push(['good','Try on yourself · 4 Apparition · 5 Jump scare']);
    }else if(local.alive && snapshot.phase==='playing'){
      const victim=hauntTarget(local.position,yaw,snapshot.players);
      if(hauntReadyAt>now)chips.push(['good',`Haunt in ${Math.ceil((hauntReadyAt-now)/1000)}s`]);
      else if(victim)chips.push(['good',`${victim.name} · 4 Apparition · 5 Jump scare`]);
    }
    const lighting=activeWardChannels(snapshot,'human');
    const target=prey[0]&&prey[0].level>=FEAR_TERRIFIED?snapshot.players.find(p=>p.id===prey[0].id):undefined;
    if(target)chips.push(['good',`Most afraid: ${target.name} ${bearingArrow(directionToPoint(local.position,yaw,target.position).bearing)}${terrifiedPrey()?' · 2: only they hear you':''}`]);
    if(lighting.length)chips.push(['danger',`Ward being lit: ${[...new Set(lighting.map(c=>c.label))].join(', ')}`]);
  }else if(entityPlayer){
    if(entityPlayer.markedUntil>now)chips.push(['good','The Unseen is marked']);
    if(entityPlayer.revealUntil>now)chips.push(['warn','The Unseen shows itself']);
  }
  if(local.role==='human'){
    if(local.alive && local.interferenceAt!==undefined && snapshot.omen?.kind!=='flicker'){
      const seconds=Math.ceil((local.interferenceAt-now)/1000);
      chips.push(['warn',seconds>0 ? `Spread out · Extra battery drain in ${seconds}s`
        : local.flashlightOn ? 'Group drain · Spread out or switch off with F' : 'Grouped · Keep light off to recharge']);
    }
    const snuffing=activeWardChannels(snapshot,'entity');
    if(snuffing.length)chips.push(['danger',`Snuffing: ${[...new Set(snuffing.map(c=>c.label))].join(', ')}`]);
  }
  if(local.role==='human'&&local.alive&&snapshot.blackouts?.some(b=>b.until>now&&Math.hypot(b.position.x-local.position.x,b.position.z-local.position.z)<b.radius))chips.push(['danger','Blackout: lights are dead here']);
  if(local.role==='human'&&local.alive&&ownFear>=FEAR_TERRIFIED)chips.push(['warn','Terrified: the Unseen hears your heart']);
  if(snapshot.machine?.phase==='running'&&snapshot.machine.until>now){
    const left=Math.ceil((snapshot.machine.until-now)/1000);
    chips.push(local.role==='entity'?['danger',`Stay out of the light of the ${snapshot.machine.label} · ${left}\u00a0s`]:['good',`Light from the ${snapshot.machine.label} burns the Unseen · ${left}\u00a0s`]);
  }
  // Two at most, worst first: a stack of chips reads as noise.
  const tones=['danger','warn','good'];
  chips.sort((a,b)=>tones.indexOf(a[0])-tones.indexOf(b[0]));
  if(chips.length>2)chips.length=2;
  const chipBox=hudEl.querySelector<HTMLElement>('#statusChips');
  const chipKey=chips.map(c=>c.join('|')).join('/');
  if(chipBox&&chipBox.dataset.key!==chipKey){
    chipBox.dataset.key=chipKey;
    chipBox.innerHTML=chips.map(([tone,text])=>`<span class="chip chip-${tone}">${escapeHtml(text)}</span>`).join('');
  }
  updateVeil(local,entityPlayer,now);
  updatePhaseBanner(local,now);
  updatePingArrow(local);
  updateChannelBar(local,now);
  updateGear(local);
  updateAbilityCooldowns(local,now);
  updateKeycaps(local,now);
}


/** Labels and dims the keycaps by what each key would do right now. */
function updateKeycaps(local:PlayerState,now:number){
  if(!snapshot)return;
  currentPrompt=resolvePrompt(local,snapshot);
  const caps=resolveKeycaps(local,snapshot.mode,currentPrompt,now,snapshot);
  hudEl.querySelectorAll<HTMLElement>('.ability[data-slot]').forEach(el=>{
    const cap=caps[el.dataset.slot as keyof typeof caps];
    if(!cap)return;
    const small=el.querySelector('small');
    if(small&&small.textContent!==cap.label)small.textContent=cap.label;
    const picture=el.querySelector<HTMLElement>('.ability-icon');
    if(picture&&picture.dataset.icon!==cap.label){picture.dataset.icon=cap.label;picture.innerHTML=icon(keycapIcon(cap.label,el.dataset.slot));}
    if(el.classList.contains('standby')===cap.usable)el.classList.toggle('standby',!cap.usable);
  });
}

function updateWardList(local:PlayerState){
  if(!snapshot)return;
  const list=hudEl.querySelector<HTMLElement>('#wardList');
  if(!list)return;
  const wards=snapshot.wards??[];
  // The Hunt compass already points to the next action, even with the map off.
  const hunt=snapshot.mode==='hunt';
  const rows=wards.map(ward=>({ward,state:wardDisplayState(ward,snapshot!.players)}))
    .filter(row=>!hunt || (row.ward.id!==local.channel?.targetId && (row.state==='channeling' || row.state==='snuffing')));
  const key=rows.map(r=>`${r.ward.id}:${r.state}:${r.state==='channeling'?Math.round(r.ward.progress*20):0}`).join('|');
  if(list.dataset.key!==key){
    list.dataset.key=key;
    list.innerHTML=renderWardListMarkup(rows);
    list.classList.toggle('hidden',!rows.length);
  }
  // No room names on the walls: the arrow is how you find a ward. With the map up, only the nearest
  // one that needs you is listed (the map shows the rest).
  const wantLit=local.role==='entity';
  let nearest='',nearestDistance=Infinity;
  if(!hunt)for(const w of wards){
    const d=Math.hypot(w.position.x-local.position.x,w.position.z-local.position.z);
    if(w.lit===wantLit&&d<nearestDistance){nearest=w.id;nearestDistance=d;}
  }
  for(const row of list.querySelectorAll<HTMLElement>('.ward'))row.classList.toggle('nearest',row.dataset.ward===nearest);
  for(const way of list.querySelectorAll<HTMLElement>('[data-ward-way]')){
    const ward=wards.find(w=>w.id===way.dataset.wardWay);
    if(!ward)continue;
    const dir=directionToPoint(local.position,yaw,ward.position);
    (way.firstElementChild as HTMLElement).style.transform=`rotate(${dir.angle.toFixed(2)}rad)`;
    const metres=`${Math.round(dir.distance)} m`;
    if(way.lastElementChild!.textContent!==metres)way.lastElementChild!.textContent=metres;
  }
}

function updateVeil(local:PlayerState,entityPlayer:PlayerState|undefined,now:number){
  // Purge has no veil: its health bar is the whole story.
  const view=snapshot?.mode==='hunt'||(local.role==='entity'&&snapshot?.mode!=='purge')?resolveVeilView(entityPlayer,local.role,now,lastEntityVeil):undefined;
  lastEntityVeil=view&&!view.unveiled?view.fraction:undefined;
  const meter=hudEl.querySelector<HTMLElement>('#veilMeter');
  if(meter){
    const show=!!view?.show;
    const cls=`meter veil-meter ${local.role==='entity'?'primary-meter':'enemy-veil'}${show?'':' hidden'}${view?.burning?' burning':''}${view?.unveiled?' unveiled':''}${local.role==='entity'&&view&&view.fraction>=1?' quiet':''}`;
    if(meter.className!==cls)meter.className=cls;
    if(view&&show){
      const fill=meter.querySelector<HTMLElement>('#veilFill');
      const width=`${Math.round(view.fraction*100)}%`;
      if(fill&&fill.style.width!==width)fill.style.width=width;
      const valueEl=meter.querySelector<HTMLElement>('#veilValue');
      const text=view.unveiled?'Gone':`${Math.round(view.fraction*100)}%`;
      if(valueEl&&valueEl.textContent!==text)valueEl.textContent=text;
      const label=local.role==='entity'?'Veil':view.burning?'Its veil is burning':'Its veil';
      const labelEl=meter.querySelector<HTMLElement>('#veilLabel');
      if(labelEl&&labelEl.textContent!==label)labelEl.textContent=label;
    }
  }
  const alert=hudEl.querySelector<HTMLElement>('#unveilAlert');
  if(alert){
    const text=!view?.unveiled?'':local.role==='entity'?'UNVEILED · GET AWAY':snapshot?.mode==='hunt'&&snapshot.bindingHour?'UNVEILED · BIND WITH E TO WIN':'UNVEILED · BIND WITH E TO STAGGER';
    if(alert.dataset.text!==text){
      alert.dataset.text=text;
      alert.textContent=text;
      alert.classList.toggle('hidden',!text);
      alert.classList.toggle('for-entity',local.role==='entity');
      if(text)pulseClass(alert,'show');
    }
  }
}

function updatePhaseBanner(local:PlayerState,now:number){
  if(!snapshot)return;
  const el=hudEl.querySelector<HTMLElement>('#phaseBanner');
  if(!el)return;
  const banner=snapshot.mode==='hunt'?resolvePhaseBanner(snapshot,local.role,now):undefined;
  const kindChanged=(el.dataset.kind??'')!==(banner?.kind??'');
  if(kindChanged)phaseShownAt=now;
  // Full size while it is news, then one line for as long as it lasts.
  const settled=!!banner&&now-phaseShownAt>PHASE_BANNER_FULL_MS;
  const key=banner?`${banner.kind}|${banner.title}|${banner.detail}|${settled}`:'';
  if(!kindChanged&&el.dataset.key===key)return;
  el.dataset.key=key;el.dataset.kind=banner?.kind??'';
  el.className=`phase-banner${banner?` phase-${banner.kind}${settled?' settled':''}`:' hidden'}`;
  el.innerHTML=banner?`<div class="phase-title">${escapeHtml(banner.title)}</div><div class="phase-detail">${escapeHtml(banner.detail)}</div>`:'';
  if(banner&&kindChanged)pulseClass(el,'show');
}

function updatePingArrow(local:PlayerState){
  const el=hudEl.querySelector<HTMLElement>('#pingArrow');
  if(!el)return;
  const active=!!pingTarget&&pingTarget.until>Date.now()&&local.role==='human';
  if(!active){if(!el.classList.contains('hidden'))el.classList.add('hidden');return;}
  const dir=directionToPoint(local.position,yaw,pingTarget!);
  el.classList.remove('hidden');
  el.innerHTML=`<span class="ping-glyph" style="transform:rotate(${dir.angle.toFixed(3)}rad)" aria-hidden="true">↑</span><span>Echo ping: the Unseen, ${Math.round(dir.distance)} m ${bearingArrow(dir.bearing)}</span>`;
}

let lastChannel:PlayerState['channel'];
let channelEndTimer:ReturnType<typeof setTimeout>|undefined;
const CHANNEL_END_MS=420;
function updateChannelBar(local:PlayerState,now:number){
  if(!snapshot)return;
  const bar=hudEl.querySelector<HTMLElement>('#channelBar');
  if(!bar)return;
  const active=!!local.channel&&local.alive;
  const ended=active?undefined:lastChannel;
  lastChannel=active?local.channel:undefined;
  if(!active){
    // It stays a moment: full and bright when it worked, red where it stopped when it did not.
    if(ended&&local.alive){
      const outcome=channelOutcome(ended,now);
      if(outcome==='done')bar.querySelector<HTMLElement>('#channelFill')!.style.width='100%';
      bar.classList.add(outcome);
      if(channelEndTimer)clearTimeout(channelEndTimer);
      channelEndTimer=setTimeout(()=>{channelEndTimer=undefined;bar.classList.add('hidden');bar.classList.remove('done','broken');},CHANNEL_END_MS);
    }else if(!channelEndTimer||!local.alive)bar.classList.add('hidden');
    return;
  }
  if(channelEndTimer){clearTimeout(channelEndTimer);channelEndTimer=undefined;}
  bar.classList.remove('hidden','done','broken');
  bar.classList.toggle('kind-revive',local.channel!.kind==='revive');
  bar.classList.toggle('kind-bind',(local.channel!.kind as string)==='bind');
  const label=bar.querySelector<HTMLElement>('#channelLabel');
  const seconds=Math.ceil((local.channel!.endsAt-now)/100)/10;
  const text=snapshot.mode==='hunt'
    ? `${channelLabel(local,snapshot).split('…')[0]} · ${Math.max(0,seconds).toFixed(1)} s` + (local.channel!.kind==='bind'?' · Stay close':' · Stay still')
    :channelLabel(local,snapshot);
  if(label&&label.textContent!==text)label.textContent=text;
  const fill=bar.querySelector<HTMLElement>('#channelFill');
  if(fill)fill.style.width=`${(channelProgress(local.channel,now)*100).toFixed(1)}%`;
}

function updateGear(local:PlayerState){
  const battery=hudEl.querySelector<HTMLElement>('#batteryMeter');
  if(battery){
    const has=typeof local.battery==='number';
    battery.classList.toggle('hidden',!has);
    if(has){
      const value=Math.max(0,Math.min(1,local.battery!));
      const level=batteryLevel(value);
      const on=local.flashlightOn??true;
      const cls=`meter battery-meter level-${level}${on?' is-on':' is-off'}${value>=0.95?' quiet':''}`;
      if(battery.className!==cls)battery.className=cls;
      const fill=battery.querySelector<HTMLElement>('#batteryFill');
      const width=`${Math.round(value*100)}%`;
      if(fill&&fill.style.width!==width)fill.style.width=width;
      const text=on||level==='empty'?`${Math.round(value*100)}%`:'Off';
      const valueEl=battery.querySelector<HTMLElement>('#batteryValue');
      if(valueEl&&valueEl.textContent!==text)valueEl.textContent=text;
    }
  }
  const flares=hudEl.querySelector<HTMLElement>('#flarePips');
  if(flares){
    const text=typeof local.flares==='number'?`×${Math.max(0,Math.round(local.flares))}`:'';
    if(flares.textContent!==text)flares.textContent=text;
  }
  const hungerEl=hudEl.querySelector<HTMLElement>('#hungerMeter');
  if(hungerEl){
    const hunger=hungerState(local.hunger);
    hungerEl.classList.toggle('hidden',!hunger);
    if(hunger){
      hungerEl.classList.toggle('empowered',hunger.empowered);
      hungerEl.classList.toggle('quiet',hunger.fraction<.01);
      const fill=hungerEl.querySelector<HTMLElement>('#hungerFill');
      const width=`${Math.round(hunger.fraction*100)}%`;
      if(fill&&fill.style.width!==width)fill.style.width=width;
      const valueEl=hungerEl.querySelector<HTMLElement>('#hungerValue');
      const valueText=hunger.empowered?'Full':`${Math.round(hunger.fraction*100)}%`;
      if(valueEl&&valueEl.textContent!==valueText)valueEl.textContent=valueText;
    }
  }
}

function updateAbilityCooldowns(local:PlayerState,now:number){
  const cooldowns=local.cooldowns;
  const hunger=hungerState(local.hunger);
  hudEl.querySelectorAll<HTMLElement>('.ability[data-ability]').forEach(el=>{
    const ability=el.dataset.ability as AbilityName;
    const track=trackCooldown(cooldownTracks.get(ability),voiceHud.readyAt(ability,cooldowns?.[ability]),now);
    if(track)cooldownTracks.set(ability,track);else cooldownTracks.delete(ability);
    const visible=!!track&&track.total>=MIN_VISIBLE_COOLDOWN_MS;
    const fraction=visible?cooldownFraction(track,now).toFixed(3):'0';
    if(el.dataset.cd!==fraction){el.dataset.cd=fraction;el.style.setProperty('--cd',fraction);}
    if(el.classList.contains('cooling')!==visible){el.classList.toggle('cooling',visible);if(!visible)pulseClass(el,'ready');}
    const cd=el.querySelector<HTMLElement>('.cd');
    const text=visible?formatCooldown(track!.readyAt-now):'';
    if(cd&&cd.textContent!==text)cd.textContent=text;
    let empty=false;let activeState=false;let empowered=false;
    if(ability==='flare'&&typeof local.flares==='number')empty=local.flares<=0;
    if(ability==='flashlight'){activeState=local.flashlightOn??false;empty=typeof local.battery==='number'&&local.battery<=0.02;}
    if(ability==='whisper')activeState=!!voice.getMimic();
    if(ability==='attack')empowered=!!hunger?.empowered;
    if(el.classList.contains('empty')!==empty)el.classList.toggle('empty',empty);
    if(el.classList.contains('active')!==activeState)el.classList.toggle('active',activeState);
    if(el.classList.contains('empowered')!==empowered)el.classList.toggle('empowered',empowered);
  });
}

function showMotionToast(toast:MotionToast){
  const el=hudEl.querySelector<HTMLElement>('#motionToast');
  if(!el)return;
  el.innerHTML=`<span class="motion-arrow" aria-hidden="true">${escapeHtml(toast.arrow)}</span><span class="motion-text">${escapeHtml(toast.text)}</span>`;
  el.classList.toggle('clear',toast.clear);
  el.classList.remove('hidden');pulseClass(el,'show');
  if(motionToastTimer)clearTimeout(motionToastTimer);
  motionToastTimer=setTimeout(()=>el.classList.add('hidden'),2800);
}

let noteTimer:ReturnType<typeof setTimeout>|undefined;
/** The answer to a key press, where you are looking. One line: asking again nudges it instead of adding another. */
function showNote(text:string){
  const el=hudEl.querySelector<HTMLElement>('#actionNote');
  if(!el)return;
  el.textContent=text;
  el.classList.remove('hidden');pulseClass(el,'show');
  if(noteTimer)clearTimeout(noteTimer);
  noteTimer=setTimeout(()=>el.classList.add('hidden'),2200);
}

const KEY_STATES=['pressed','refused'] as const;
/** The keycap (and for E the prompt) moves the moment the key goes down; a key that can do nothing now shakes its head. */
function keyFeedback(key:string){
  const cap=[...hudEl.querySelectorAll<HTMLElement>('.ability')].find(el=>el.querySelector('kbd')?.textContent===key);
  const refused=!!cap&&['standby','empty','depleted','cooling'].some(c=>cap.classList.contains(c));
  flashState(cap??null,refused?'refused':'pressed',KEY_STATES,refused?280:160);
  if(key==='E')flashState(hudEl.querySelector<HTMLElement>('#interaction'),refused?'refused':'pressed',KEY_STATES,refused?280:160);
}

function appendEventElement(feed:Element,{text,tone,count}:FeedEntry,lifetime:number){
  const el=document.createElement('div');
  el.className=`event${tone?` ${tone}`:''}`;
  if(lifetime<EVENT_LIFETIME_MS)el.style.animationDelay=`-${EVENT_LIFETIME_MS-lifetime}ms`;
  el.dataset.text=text;
  for(const old of [...feed.children])if((old as HTMLElement).dataset.text===text)old.remove();
  el.appendChild(document.createTextNode(text));
  if(count>1){const times=document.createElement('span');times.className='event-count';times.textContent=` ×${count}`;el.append(times);}
  feed.prepend(el);
  while(feed.children.length>4)feed.lastElementChild?.remove();
  setTimeout(()=>el.remove(),lifetime);
}

/** `meta` is the raw server event (kind, winner, bearing, playerId); optional for chat/local lines. */
function addEvent(text:string,tone:FeedEntry['tone']='',meta?:EventMeta){
  if(meta?.kind==='roundEnd'){lastRoundWinner=meta.winner;lastRoundMode=snapshot?.mode;}
  if(meta?.kind==='ping'&&meta.position){
    pingTarget={x:meta.position.x,z:meta.position.z,until:Date.now()+4000};
    world.showPing(meta.position);
  }
  if(localRole()==='human'&&(!meta?.playerId||meta.playerId===localId)){
    const toast=resolveMotionToast(meta?.kind,text,meta?.bearing);
    if(toast)showMotionToast(toast);
  }
  const place=meta?placeEvent({...meta,text},{localId,playing:snapshot?.phase==='playing',actorRole:snapshot?.players.find(p=>p.id===meta.playerId)?.role}):'feed';
  if(place==='none')return;
  if(place==='note'){showNote(text);return;}
  const entry=addFeedEntry(eventHistory,text,place==='alert'?'alert':tone,Date.now(),EVENT_LIFETIME_MS);
  const feed=document.querySelector('#eventFeed');if(!feed)return;
  appendEventElement(feed,entry,EVENT_LIFETIME_MS);
}

/** Browsers refuse a re-lock for about a second after Esc; "Click to play" stays up, so the next click works. */
function lockPointer(){void Promise.resolve(world.renderer.domElement.requestPointerLock()).catch(()=>{});}

/** Everything that says "you are on the radio": the chip, the V key and the set in your hand. */
function updateRadio(){
  const view=localPlayer()?.alive&&localRole()==='human'?radioView(voice.getUiState()):undefined;
  world.setRadio(view?view.tone==='live'?'live':'held':undefined);
  const chip=document.querySelector<HTMLElement>('#radioChip');if(!chip)return;
  chip.classList.toggle('hidden',!view);
  document.querySelector('.ability-icon[data-icon="Radio"]')?.parentElement?.classList.toggle('active',view?.tone==='live');
  if(!view)return;
  for(const tone of ['live','wait','off'])chip.classList.toggle(tone,tone===view.tone);
  const set=(sel:string,text:string)=>{const el=chip.querySelector(sel);if(el&&el.textContent!==text)el.textContent=text;};
  set('#radioTitle',view.title);set('#radioDetail',view.detail);
  chip.querySelector<HTMLElement>('#radioCharge')!.style.width=`${Math.round(view.battery*100)}%`;
  drawMicMeter(chip,voice.getMicLevel());
}
voice.onChange(updateRadio);

/** Lets go of everything held: keys, trigger, focus beam, radio, queued jump. */
function releaseInputs(){
  keys.clear();jumpQueued=false;fireHeld=false;
  if(focusHeld){focusHeld=false;world.setFocusBeam(false);}
  voice.setPushToTalkRadio(false);
}

addEventListener('keydown',(e)=>{
  if(isTypingTarget(e.target))return;
  // Captured mouse: Ctrl (crouch) + a letter, Space, Tab and quick-find must not reach the browser.
  if(shouldBlockBrowserKey(e.code,document.pointerLockElement===world.renderer.domElement))e.preventDefault();
  if(snapshot?.phase!=='playing')return;
  keys.add(e.code);
  if(e.repeat)return;
  if(e.code==='Space')jumpQueued=true;
  if(e.code==='KeyM'){cycleMinimap();return;}
  if(e.code==='KeyB' && snapshot.mode==='sandbox' && snapshot.hostId===localId && snapshot.players.some(p=>p.bot)){
    send({type:'pauseBots',paused:!snapshot.botsPaused});
    return;
  }
  const entity=localRole()==='entity';
  if(localPlayer()?.echo){if(e.code==='KeyQ'){keyFeedback('Q');useAbility('ping');}return;}
  if(!localPlayer()?.alive)return;
  keyFeedback(e.code.replace(/^(Key|Digit)/,''));
  if(e.code==='KeyE'){
    const aimed=targetDoor();
    if(aimed){send({type:'door',index:aimed.door.index});return;}
  }
  if(isSoloSandbox(snapshot) && (e.code==='KeyY'||e.code==='KeyU')){
    if(e.code==='KeyY')previewIndex=(previewIndex+(e.shiftKey?-1:1)+previews.length)%previews.length;
    else scare(previews[previewIndex],undefined,true);
    return;
  }
  if(entity && e.code==='KeyX'){
    const me=localPlayer()!, now=Date.now()+serverTimeOffset;
    if(!me.disguise && (me.disguiseReadyAt??0)>now) addEvent('Disguise ready in '+Math.ceil((me.disguiseReadyAt!-now)/1000)+'s');
    else if(!me.disguise && (me.motion?.air || me.cling)) addEvent('Land before disguising yourself');
    else send({type:'disguise'});
    return;
  }
  if(entity && e.code==='KeyT'){
    if(stalk.readyAt>Date.now()+serverTimeOffset)addEvent(stalkHint(stalk,undefined,Date.now()+serverTimeOffset));
    else if(stalk.seconds>=STALK_CAST_SECONDS)send({type:'stalk'});
    else addEvent('Keep a survivor in sight without attacking for 10s or 15s');
    return;
  }
  if(isSoldier()){
    // Purge soldier: Click fires, R reloads, Q swaps; flashlight, use and radio stay as for humans.
    if(e.code==='KeyR'){feel.onLocalWeaponAction('reload');useAbility('reload');}
    if(e.code==='KeyQ'){feel.onLocalWeaponAction('swap');useAbility('swap');}
    if(e.code==='KeyE')send({type:'interact',action:'use'});
    if(e.code==='KeyF'){flashOn=!flashOn;world.setFlashlight(flashOn);useAbility('flashlight');}
    if(e.code==='KeyG')useAbility('alarm');
    if(e.code==='KeyV')voice.setPushToTalkRadio(true);
    return;
  }
  if(e.code==='KeyG'&&!entity){if((localPlayer()?.toolCharges??0)>0)world.playGesture('tool');useAbility('tool');}
  if(e.code==='KeyE')send({type:'interact',action:localCarrying()?'drop':'use'});
  if(e.code==='KeyF'){if(entity)useAbility('blackout');else{flashOn=!flashOn;world.setFlashlight(flashOn);useAbility('flashlight');}}
  if(e.code==='KeyQ')useAbility(entity?'decoy':'motion');
  if(entity&&snapshot?.mode==='purge'&&e.code==='KeyG')useAbility('bomb');
  if(e.code==='KeyR')useAbility(!entity?'flare':snapshot?.mode==='purge'?'sense':'reveal');
  if(e.code==='Digit1')useAbility(entity?'attack':'flare');
  if(e.code==='Digit2'){if(entity){if(!tryMimic())useAbility('whisper');}else useAbility('motion');}
  if(e.code==='KeyV'&&!entity)voice.setPushToTalkRadio(true);
  if(e.code==='Digit3')useAbility(entity?'disturb':'flashlight');
  if(entity && (e.code==='Digit4'||e.code==='Digit5')){
    const kind=e.code==='Digit4'?'apparition':'jumpscare';
    if(isSoloSandbox(snapshot) && (snapshot.players.length===1 || e.shiftKey)){
      const hint=feel.previewHaunt(kind,yaw);
      if(hint)addEvent(hint);
    }else if(hauntReadyAt<=Date.now()+serverTimeOffset){
      const victim=hauntTarget(localPlayer()!.position,yaw,snapshot.players);
      if(victim)send({type:'haunt',kind,targetId:victim.id});
      else addEvent(`Aim at a human within ${PREY_RANGE} m`);
    }
  }
});
addEventListener('keyup',(e)=>{keys.delete(e.code);if(e.code==='KeyV')voice.setPushToTalkRadio(false);});
addEventListener('blur',releaseInputs);
document.addEventListener('visibilitychange',()=>{if(document.hidden)releaseInputs();});
// Opening chat (or any field) mid-sprint must not leave the player running.
addEventListener('focusin',(e)=>{if(isTypingTarget(e.target))releaseInputs();});
document.addEventListener('pointerlockchange',()=>{
  const locked=document.pointerLockElement===world.renderer.domElement;
  hudEl.classList.toggle('locked',locked);
  if(locked&&roleBannerDue)showRoleBanner();
  // Only on release: keys already held while clicking back in keep working.
  if(!locked)releaseInputs();
});
addEventListener('mousemove',(e)=>{if(document.pointerLockElement===world.renderer.domElement){const turn=LOOK_RADIANS_PER_PIXEL*lookSensitivity;yaw-=e.movementX*turn;pitch=Math.max(-1.45,Math.min(1.45,pitch-e.movementY*turn));}});
world.renderer.domElement.addEventListener('click',()=>{
  if(joined&&snapshot?.phase==='playing'&&document.pointerLockElement!==world.renderer.domElement)lockPointer();
});
// A click on the game always takes the keyboard back from chat, sliders and buttons.
world.renderer.domElement.addEventListener('mousedown',()=>{if(document.activeElement instanceof HTMLElement&&document.activeElement!==document.body)document.activeElement.blur();},{capture:true});
world.renderer.domElement.addEventListener('mousedown',e=>{if(document.pointerLockElement===world.renderer.domElement&&localPlayer()?.alive&&e.button!==1)keyFeedback(e.button===0?'Click':'RMB');});
world.renderer.domElement.addEventListener('contextmenu',(e)=>e.preventDefault());
world.renderer.domElement.addEventListener('mousedown',(e:MouseEvent)=>{if(e.button===2&&document.pointerLockElement===world.renderer.domElement){if(localRole()==='human'){focusHeld=true;world.setFocusBeam(true);}else if(snapshot?.mode==='purge'&&localPlayer()?.alive)useAbility('stab');}});
addEventListener('mouseup',(e:MouseEvent)=>{if(e.button===2&&focusHeld){focusHeld=false;world.setFocusBeam(false);}});
world.renderer.domElement.addEventListener('mousedown',(e:MouseEvent)=>{if(e.button===0&&document.pointerLockElement===world.renderer.domElement&&isSoldier()&&!localCarrying()){fireHeld=true;tryFire();}});
addEventListener('mouseup',(e:MouseEvent)=>{if(e.button===0)fireHeld=false;});
world.renderer.domElement.addEventListener('mousedown',(e:MouseEvent)=>{if(e.button===0&&document.pointerLockElement===world.renderer.domElement&&localPlayer()?.alive&&(!isSoldier()||localCarrying())){const action=resolvePrimaryClickAction(localRole(),localCarrying());if(action==='throw')send({type:'interact',action:'throw'});else useAbility(action);}});

function localRole(){return snapshot?.players.find(p=>p.id===localId)?.role;}
function isSoldier(){const me=localPlayer();return snapshot?.mode==='purge'&&me?.role==='human'&&me.alive&&!!me.weapon;}
let fireHeld=false;
/** One trigger pull. The rifle is automatic while held; shotgun and pistol fire once per click. */
function tryFire(){
  const me=localPlayer();const weapon=me?.weapon?.equipped as WeaponKind|undefined;
  if(!weapon||!isSoldier())return;
  if(!feel.onLocalFire(weapon))return;
  if(!reducedMotion && cameraMotion!=='reduced'){
    // The four bars spread, leaving the centre dot fixed on the aim point.
    const reticle=hudEl.querySelector<HTMLElement>('.crosshair.soldier');
    const size=weapon==='shotgun'?42:weapon==='pistol'?34:31;
    reticle?.animate([{width:size+'px',height:size+'px'},{width:'24px',height:'24px'}],
      {duration:weapon==='shotgun'?310:weapon==='pistol'?180:110,easing:'ease-out'});
  }
  // Remotes are drawn this far behind the server clock: let the server rewind to what we saw.
  send({type:'fire',yaw,pitch,viewTime:feel.viewTime??Date.now()+serverTimeOffset,weapon});
}
function localPlayer(){return snapshot?.players.find(p=>p.id===localId);}
function localCarrying(){return !!localPlayer()?.carrying;}

// Movement commands go out from feel.frame; a hidden tab has no frames, so tell the server we stand still.
setInterval(()=>{if(document.hidden&&snapshot?.phase==='playing')send({type:'input',forward:0,strafe:0,sprint:false,crouch:false,jump:false,yaw,pitch,focus:false});},250);

let renderedSnapshot:RoomSnapshot|undefined;

function cycleMinimap(){
  const before=minimap.size,size=nextMinimapSize(before);
  minimap.setSize(size);saveChoice('map',size);
  hudEl.classList.replace(`map-${before}`,`map-${size}`);
}

/** In play only: hidden behind the pause card, the lobby and the reveal reel. */
function updateMinimap(time:number){
  if(!snapshot||snapshot.phase!=='playing'||reelView)return;
  const view=world.camera.position,serverNow=Date.now()+serverTimeOffset;
  mapFrame??={snapshot,localId,x:0,z:0,yaw:0,serverNow};
  mapFrame.snapshot=snapshot;mapFrame.localId=localId;mapFrame.x=view.x;mapFrame.z=view.z;mapFrame.yaw=yaw;mapFrame.serverNow=serverNow;
  mapFrame.guide=huntTarget?.position;
  mapFrame.ping=pingTarget&&pingTarget.until>Date.now()?pingTarget:undefined;
  minimap.frame(time,mapFrame);
}

function resolvePrompt(local:PlayerState,current:RoomSnapshot):InteractionPrompt{
  const now=Date.now()+serverTimeOffset;
  const door=targetDoor();
  if(door)return {kind:'door',verb:door.closed?'Open':local.role==='human'?'Slam':'Close',remote:door.distance>DOOR_REACH,smash:door.smash};
  const players=fedOn.size?current.players.filter(p=>p.alive||!fedOn.has(p.id)):current.players;
  return resolveInteractionPrompt(local,{...current,players},localId,now);
}

function targetDoor(){
  const me=localPlayer();
  if(!me || !snapshot?.doors || snapshot.phase!=='playing')return;
  return aimDoor(feel.collisionMap,snapshot.doors,{...me,rotation:yaw},pitch,Date.now()+serverTimeOffset);
}

function updateInteraction(){
  const interaction=document.querySelector<HTMLElement>('#interaction');
  if(!interaction)return;
  const me=localPlayer();
  let detail=me?.alive && snapshot ? huntInteraction(currentPrompt,me,snapshot,Date.now()+serverTimeOffset) : '';
  if (me?.role==='human' && currentPrompt.kind==='door' && currentPrompt.verb==='Slam')
    detail='Catch the Unseen on the other side to stagger it';
  if (me?.role==='human' && currentPrompt.kind==='drop')
    detail=snapshot?.omen?.kind==='hush' ? 'Hush silences fake footsteps' : 'Throw to fake running footsteps';
  const action=currentPrompt.kind==='needFlame' && snapshot?.mode==='hunt'
    ? `Ward ${escapeHtml(currentPrompt.label)} is dark` : renderInteractionPrompt(currentPrompt);
  const prompt=action+(detail?`<span class="interaction-detail">${escapeHtml(detail)}</span>`:'');
  if(interaction.dataset.prompt!==prompt){interaction.dataset.prompt=prompt;interaction.innerHTML=prompt;}
  interaction.classList.toggle('hidden',!prompt);
}

function animate(time=performance.now()){
  requestAnimationFrame(animate);
  const now=Date.now();
  if(fireHeld){if(!isSoldier()||localCarrying()||document.pointerLockElement!==world.renderer.domElement)fireHeld=false;else if(localPlayer()?.weapon?.equipped==='rifle')tryFire();}
  if(snapshot){
    if(snapshot!==renderedSnapshot){
      world.setMap(snapshot.mapId);
      world.updateNoises(snapshot.noises);
      world.updateWorldState(snapshot,localId,Date.now(),feel.collisionMap);
      renderedSnapshot=snapshot;
      const me=localPlayer(), dread=world.dread;
      if(me && dread && document.pointerLockElement===world.renderer.domElement){
        const kind=director.tick(snapshot,me,now,ownFear,()=>dread.nearby(world.camera));
        if(kind)scare(kind);
      }
      updateInteraction();
    }
    const local=localPlayer();
    const wantLight=local?.role==='entity'?false:(local?.flashlightOn??flashOn);
    if(wantLight!==flashOn){flashOn=wantLight;world.setFlashlight(flashOn);}
    const typing=isTypingTarget(document.activeElement);
    if(local&&localId)updateVoice();
    feel.frame(now,{forward:typing?0:(keys.has('KeyW')?1:0)-(keys.has('KeyS')?1:0),strafe:typing?0:(keys.has('KeyD')?1:0)-(keys.has('KeyA')?1:0),sprint:keys.has('ShiftLeft')||keys.has('ShiftRight'),crouch:keys.has('KeyC')||keys.has('ControlLeft'),jump:jumpQueued||(localRole()==='entity'&&keys.has('Space')&&!typing),yaw,pitch},time);jumpQueued=false;
  }else{renderedSnapshot=undefined;feel.frame(now,{forward:0,strafe:0,sprint:false,crouch:false,yaw,pitch},time);}
  world.render();
  updateMinimap(time);
}

const volumeInput=document.querySelector<HTMLInputElement>('#volumeInput')!;
audio.setVolume(Number(volumeInput.value));
volumeInput.addEventListener('input',()=>{const v=Number(volumeInput.value);audio.setVolume(v);saveNumber('volume',v);});
document.querySelector<HTMLInputElement>('#lookInput')!.addEventListener('input',(e)=>{lookSensitivity=Number((e.target as HTMLInputElement).value);saveNumber('look',lookSensitivity);});
const mapTurn=document.querySelector<HTMLSelectElement>('#mapTurn')!;
mapTurn.value=loadChoice('map-turn',MINIMAP_TURNS,'player');
mapTurn.addEventListener('change',()=>{const turn=mapTurn.value==='north'?'north':'player';minimap.setTurn(turn);saveChoice('map-turn',turn);});
const motionSelect=document.querySelector<HTMLSelectElement>('#cameraMotion')!;
motionSelect.value=cameraMotion;
motionSelect.addEventListener('change',()=>{const reduced=motionSelect.value==='reduced';feel.setReducedMotion(reduced);applyMotion(reduced);saveChoice('motion',reduced?'reduced':'full');});
// Browsers only start audio from a real gesture; retry on every click/key until it runs.
for(const type of ['pointerdown','keydown'] as const)addEventListener(type,()=>{if(joined)void audio.unlock();},{capture:true});
installFullscreen(()=>{if(document.pointerLockElement)document.exitPointerLock();});
installHudHotkeys(()=>joined&&snapshot?.phase==='playing');
renderLobby();animate();
