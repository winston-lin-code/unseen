import type { GrayboxMap } from '../../shared/maps/types';
import type { PlayerState } from '../../shared/protocol';
import type { PhotoEvent } from '../../shared/wave3';
import { sightClear } from '../../shared/wave3Rules';
import { POLAROID_FRAME } from '../visual/polaroid';
import { POLAROID, projectToPolaroid } from '../visual/wave3Math';

/** Project a living teammate's shoulder onto the film. Never sample the actual Unseen. */
export function photoShoulder(photo: PhotoEvent, people: PlayerState[], map: GrayboxMap) {
  let best: { x:number; y:number; ppm:number; depth:number } | undefined;
  for (const p of people) {
    if (!p.alive || p.role !== 'human' || p.id === photo.byId) continue;
    const shoulder = { ...p.position, y:p.position.y+(p.crouching ? .82 : 1.42) };
    const {u,v,depth,inFrame} = projectToPolaroid(photo,shoulder);
    if (!inFrame || v < .18 || depth < .65 || depth > POLAROID.far || (best && best.depth < depth)) continue;
    if (!sightClear(map,photo.position,p.position,p.crouching)) continue;
    const ppm = POLAROID.height / (2*depth*Math.tan(POLAROID.fov*Math.PI/360));
    best = { x:u*POLAROID.width, y:v*POLAROID.height, ppm, depth };
  }
  return best;
}

/** Extra emulsion on one viewer's print. The underlying photo, caption and catch stay intact. */
export function hauntNegative(card: HTMLElement, image: HTMLCanvasElement, photo: PhotoEvent, people: PlayerState[], map: GrayboxMap): void {
  const frame = card.querySelector('.polaroid-photo');
  if (photo.caught || !frame || frame.querySelector('.haunted-ink')) return;
  const ink = document.createElement('canvas');
  ink.width = image.width;
  ink.height = image.height;
  ink.className = 'haunted-ink';
  ink.setAttribute('aria-hidden','true');
  const ctx = ink.getContext('2d');
  if (!ctx) return;
  const {width,height} = POLAROID;
  const {side,top} = POLAROID_FRAME;
  // Same full border and object-fit crop as the photographed image.
  ctx.translate(side,top);
  ctx.beginPath(); ctx.rect(0,0,width,height); ctx.clip();
  const friend = photoShoulder(photo,people,map);
  const sign = friend && friend.x > width/2 ? -1 : 1;
  const size = friend ? Math.min(34,Math.max(15,friend.ppm*.17)) : 29;
  const x = friend ? friend.x+sign*(.22*friend.ppm + size*.83) : width*.64;
  const y = friend ? Math.max(1.65*size,friend.y-size*1.88) : height*.39;
  const dark = '#08070b';
  const oval = (x:number,y:number,w:number,h:number) => {
    ctx.beginPath(); ctx.ellipse(x,y,w,h,0,0,Math.PI*2); ctx.fill();
  };
  ctx.save();
  ctx.translate(x,y); ctx.scale(size*sign,size);
  // The head tips in towards the nearest person, with shoulders trailing into ink.
  const veil = ctx.createLinearGradient(0,0,0,6.8);
  veil.addColorStop(0,dark); veil.addColorStop(.53,'#100e14ec'); veil.addColorStop(1,'#0c091000');
  ctx.fillStyle = veil;
  ctx.beginPath(); ctx.moveTo(-.44,.68);
  ctx.bezierCurveTo(-.5,1.7,-2.4,.3,-2.5,6.8);
  ctx.lineTo(3,6.8); ctx.bezierCurveTo(2.88,.9,1.5,1.42,.57,.4);
  ctx.fill();
  ctx.rotate(-.33);
  ctx.fillStyle = dark; oval(0,0,1.03,1.37);
  const mask = ctx.createRadialGradient(-.27,-.35,.05,0,0,1.12);
  mask.addColorStop(0,'#e7dcca'); mask.addColorStop(.58,'#a49886'); mask.addColorStop(1,'#211c22');
  ctx.fillStyle = mask; oval(0,.08,.82,1.13);
  ctx.fillStyle = dark; oval(0,.58,.17,.42);
  for (const s of [-1,1]) {
    ctx.fillStyle = dark; oval(s*.36,-.17,.265,.205);
    ctx.fillStyle = '#21161ab0'; oval(s*.4,.08,.052,.34);
    ctx.fillStyle = '#fff5d6'; oval(s*.34,-.17,.072,.075);
  }
  ctx.restore();
  if (friend) {
    // Cut the shoulder and head out of the overlay, preserving the foreground subject.
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    ctx.translate(friend.x,friend.y); ctx.scale(friend.ppm,friend.ppm);
    oval(0,-.21,.14,.2);
    oval(0,.38,.285,.494);
    ctx.fillRect(-.23,.28,.46,1.2);
  }
  frame.append(ink);
}
