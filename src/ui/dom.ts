// Small DOM helpers for the lobby/HUD. Everything here is presentation-only.
import { resolveHudHotkey } from '../clientInput';

const NAME_KEY='the-unseen:name';
const CONTROLS_KEY='the-unseen:controls-collapsed';

function readStorage(key:string):string|null {
  try{return localStorage.getItem(key);}catch{return null;}
}
function writeStorage(key:string,value:string) {
  try{localStorage.setItem(key,value);}catch{/* storage may be blocked; preferences are optional */}
}

export function loadDisplayName():string { return readStorage(NAME_KEY)??'Guest'; }
export function saveDisplayName(name:string) { writeStorage(NAME_KEY,name); }

/** A remembered slider value, or `fallback` when nothing usable is stored. */
export function loadNumber(key:'volume'|'look',fallback:number,min:number,max:number):number {
  const raw=readStorage(`the-unseen:${key}`);
  const value=raw===null||raw.trim()===''?NaN:Number(raw);
  return Number.isFinite(value)?Math.max(min,Math.min(max,value)):fallback;
}
export function saveNumber(key:'volume'|'look',value:number) { writeStorage(`the-unseen:${key}`,String(value)); }

/** A remembered choice, or `fallback` when nothing usable is stored. */
export function loadChoice<T extends string>(key:'map'|'map-turn'|'motion',options:readonly T[],fallback:T):T {
  const raw=readStorage(`the-unseen:${key}`) as T|null;
  return raw!==null&&options.includes(raw)?raw:fallback;
}
export function saveChoice(key:'map'|'map-turn'|'motion',value:string) { writeStorage(`the-unseen:${key}`,value); }

const ROUND_SEEN_KEY='the-unseen:played-round';
let controlsCollapsed:boolean|undefined;
let roundDefault:boolean|undefined;
/**
 * An explicit choice (H / the toggle) always wins. Otherwise the list starts open for a first-time
 * player on a roomy screen, and collapsed after their first round or when the screen is short.
 */
export function getControlsCollapsed():boolean {
  if(controlsCollapsed===undefined){
    const stored=readStorage(CONTROLS_KEY);
    if(stored!==null)return stored==='1';
    return roundDefault??defaultCollapsed();
  }
  return controlsCollapsed;
}
function defaultCollapsed() { return readStorage(ROUND_SEEN_KEY)==='1'||innerHeight<700||innerWidth<480; }
/** Call once when a round starts (before its HUD renders). Fixes this round's default, then marks rounds as seen. */
export function noteRoundStarted() { roundDefault=defaultCollapsed(); writeStorage(ROUND_SEEN_KEY,'1'); }
export function setControlsCollapsed(value:boolean) {
  controlsCollapsed=value;writeStorage(CONTROLS_KEY,value?'1':'0');
  const panel=document.querySelector<HTMLElement>('#controlsPanel');
  panel?.classList.toggle('collapsed',value);
  document.querySelector('#controlsToggle')?.setAttribute('aria-expanded',String(!value));
}

export async function copyText(text:string):Promise<boolean> {
  try{
    if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(text);return true;}
  }catch{/* fall through to the legacy path */}
  const area=document.createElement('textarea');
  area.value=text;area.setAttribute('readonly','');
  area.style.cssText='position:fixed;left:-9999px;top:0;opacity:0';
  document.body.append(area);area.select();
  let ok=false;
  try{ok=document.execCommand('copy');}catch{ok=false;}
  area.remove();
  return ok;
}

export function isTypingTarget(target:EventTarget|null):boolean {
  return target instanceof HTMLElement&&(target.matches('input, textarea, select')||target.isContentEditable);
}

/** Restarts a CSS animation by toggling a class with a forced reflow in between. */
export function pulseClass(el:HTMLElement|null,className:string) {
  if(!el)return;
  el.classList.remove(className);
  void el.offsetWidth;
  el.classList.add(className);
}

const flashTimers=new WeakMap<Element,ReturnType<typeof setTimeout>>();
/** One short state at a time out of `all` on an element, gone after `ms` (also when motion is reduced). */
export function flashState(el:HTMLElement|null,state:string,all:readonly string[],ms:number) {
  if(!el)return;
  for(const other of all)if(other!==state)el.classList.remove(other);
  pulseClass(el,state);
  const running=flashTimers.get(el);if(running)clearTimeout(running);
  flashTimers.set(el,setTimeout(()=>el.classList.remove(state),ms));
}

/** HUD-only hotkeys (H toggles controls, Enter opens chat, Esc leaves chat). Separate from game input. */
export function installHudHotkeys(isPlaying:()=>boolean) {
  addEventListener('keydown',(e)=>{
    const typing=isTypingTarget(e.target);
    if(typing&&e.key==='Escape'&&(e.target as HTMLElement).id==='chatInput'){(e.target as HTMLInputElement).blur();return;}
    if(e.repeat)return;
    const action=resolveHudHotkey(e.code,typing,isPlaying());
    if(action==='toggleControls')setControlsCollapsed(!getControlsCollapsed());
    if(action==='focusChat'){
      const chat=document.querySelector<HTMLInputElement>('#chatInput');
      if(chat){e.preventDefault();chat.focus();}
    }
  });
}

export type LoadoutChoice = { tool?: import('../../shared/wave3').ToolKind; primary?: import('../../shared/wave3').PrimaryWeapon };

/**
 * Wires the lobby loadout cards from `renderLoadoutMarkup`. Clicking a card marks it pressed at
 * once (the server echo re-renders the roster) and calls `onChange` with the message fields for
 * `{type:'setLoadout', ...choice}`.
 */
export function bindLoadout(container:ParentNode,onChange:(choice:LoadoutChoice)=>void) {
  const cards=[...container.querySelectorAll<HTMLButtonElement>('button[data-loadout]')];
  for(const card of cards){
    card.addEventListener('click',()=>{
      const kind=card.dataset.loadout as 'tool'|'primary';
      const value=card.dataset.value!;
      for(const other of cards)if(other.dataset.loadout===kind)other.setAttribute('aria-pressed',String(other===card));
      onChange(kind==='tool'?{tool:value as LoadoutChoice['tool']}:{primary:value as LoadoutChoice['primary']});
    });
  }
}
