import type { Role, RoomPhase } from '../shared/protocol';

export type PrimaryClickAction = 'throw' | 'attack' | 'flare';

export function resolvePrimaryClickAction(role:Role|undefined,carrying:boolean):PrimaryClickAction {
  if(carrying)return 'throw';
  return role==='entity'?'attack':'flare';
}

export type SpaceAction = 'cling'|'letGo'|'jump';

/**
 * What Space does. A wall the server would refuse (grip on cooldown, unveiled, hands full) must not
 * swallow the jump, and a held key must never let go of a wall it only just grabbed.
 */
export function resolveSpaceAction(s:{clinging:boolean;clingReady:boolean;wallInReach:boolean;repeat:boolean}):SpaceAction|undefined {
  if(s.clinging)return s.repeat?undefined:'letGo';
  if(!s.repeat&&s.clingReady&&s.wallInReach)return 'cling';
  return 'jump';
}

/** Browser shortcuts and scrolling the game must not trigger while the mouse is captured. F-keys and Esc stay native. */
export function shouldBlockBrowserKey(code:string,locked:boolean):boolean {
  return locked&&code!=='Escape'&&!/^F\d+$/.test(code);
}

/** Radians of turn per pixel of mouse travel at the default sensitivity (1). */
export const LOOK_RADIANS_PER_PIXEL=0.0022;
export const LOOK_SENSITIVITY={min:0.25,max:3,step:0.05,default:1} as const;

export function canHostStartRound(phase:RoomPhase,hostId:string,localId:string) {
  return phase==='lobby'&&hostId===localId;
}

export interface RoomLeaveEffects {
  clearInput():void;
  stopAmbience():void;
  releasePointerLock():void;
  closeConnection():void;
}

export function performRoomLeave(effects:RoomLeaveEffects) {
  effects.clearInput();
  effects.stopAmbience();
  effects.releasePointerLock();
  effects.closeConnection();
}

export function getRoundStartUnavailableReason(phase:RoomPhase,hostId:string,localId:string): string|undefined {
  if(phase!=='lobby')return 'The round is already in progress.';
  if(hostId!==localId)return 'Only the host can start the round.';
  return undefined;
}

export function normalizeDisplayName(name:string):string {
  const normalized=name.trim().slice(0,16);
  return normalized||'Guest';
}

export function getRoomJoinUnavailableReason(code:string):string|undefined {
  const normalized=code.trim().toUpperCase();
  if(!normalized)return 'Enter a six-character room code.';
  if(!/^[A-Z0-9]{6}$/.test(normalized))return 'Room codes must contain six letters or numbers.';
  return undefined;
}

export function canOpenConnection(joined:boolean,leavingRoom:boolean,socketReadyState?:number):boolean {
  if(joined||leavingRoom)return false;
  if(socketReadyState===0||socketReadyState===1||socketReadyState===2)return false;
  return true;
}

/** Uppercases and strips anything that cannot appear in a room code while the user types. */
export function normalizeRoomCodeInput(value:string):string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,6);
}

/** Reads a valid `?room=CODE` invite parameter; returns undefined for missing or malformed codes. */
export function parseRoomCodeFromSearch(search:string):string|undefined {
  let raw:string|null;
  try{raw=new URLSearchParams(search).get('room');}catch{return undefined;}
  if(!raw)return undefined;
  const code=raw.trim().toUpperCase();
  return getRoomJoinUnavailableReason(code)?undefined:code;
}

/** Builds a same-origin invite link. Any existing query string or hash is dropped. */
export function buildInviteUrl(locationLike:{origin:string;pathname:string},code:string):string {
  return `${locationLike.origin}${locationLike.pathname}?room=${encodeURIComponent(code.trim().toUpperCase())}`;
}

/** Returns `search` with the room parameter removed (including the leading `?`, or '' when empty). */
export function removeRoomParam(search:string):string {
  const params=new URLSearchParams(search);
  params.delete('room');
  const rest=params.toString();
  return rest?`?${rest}`:'';
}

export function formatRoundTimer(remainingMs:number):string {
  const seconds=Math.max(0,Math.ceil(remainingMs/1000));
  return `${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
}

export type HealthState = 'stable'|'hurt'|'critical'|'down';

export function getHealthState(health:number,maxHealth:number,alive:boolean):HealthState {
  if(!alive||health<=0)return 'down';
  const ratio=maxHealth>0?health/maxHealth:0;
  if(ratio<=.3)return 'critical';
  if(ratio<=.65)return 'hurt';
  return 'stable';
}

export type RoundWinner = 'human'|'entity'|'neutral';

/** Maps the server's round-end text to a winner for result styling only. */
export function classifyRoundResult(text:string):RoundWinner {
  const t=text.toLowerCase();
  if(t.includes('humans contained')||t.includes('humans survived'))return 'human';
  if(t.includes('caught every'))return 'entity';
  return 'neutral';
}

/** Turns terse server/connection errors into a sentence that tells a new player what to do next. */
export function describeServerError(text:string):string {
  switch(text.trim()){
    case 'Room not found':return 'That room does not exist or has already closed. Check the code with your host.';
    case 'Room is full':return 'That room is full (8 players). Ask the host, or create your own room.';
    case 'Invalid room code':return 'Room codes are six letters or numbers. Check the code and try again.';
    case 'Already joined':return 'This tab is already in a room. Go back to the intro and try again.';
    default:return text;
  }
}

/** Two-step confirm: first click arms, a second click within `windowMs` fires. */
export function resolveConfirmClick(armedAt:number|undefined,now:number,windowMs=3000):{fire:boolean;armedAt?:number} {
  if(armedAt!==undefined&&now-armedAt<=windowMs)return {fire:true};
  return {fire:false,armedAt:now};
}

export type HudHotkey = 'toggleControls'|'focusChat';

/** Hotkeys owned by the HUD. Never fires while the user is typing in a field. */
export function resolveHudHotkey(code:string,typing:boolean,playing:boolean):HudHotkey|undefined {
  if(typing||!playing)return undefined;
  if(code==='KeyH')return 'toggleControls';
  if(code==='Enter'||code==='NumpadEnter')return 'focusChat';
  return undefined;
}
