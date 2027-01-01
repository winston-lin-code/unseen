import type { GrayboxMap, MapBox, MapDecor, MapSign } from '../../shared/maps/types';
import { doorHeaders } from '../../shared/maps/space';

export const FACING = { north: 0, south: Math.PI, east: Math.PI / 2, west: -Math.PI / 2 } as const;

/** Work in the object's own coordinates, with +z pointing out of the wall. */
function surfaces(boxes: MapBox[], x: number, z: number, turn: number) {
  const nx = Math.round(Math.sin(turn)), nz = Math.round(Math.cos(turn));
  return boxes.map(b => {
    const dx = b.position.x - x, dz = b.position.z - z;
    const u = dx * nz - dz * nx, half = Math.abs(b.size.x * nz - b.size.z * nx) / 2;
    const face = dx * nx + dz * nz + Math.abs(b.size.x * nx + b.size.z * nz) / 2;
    return { id: b.id, face, left: u - half, right: u + half, bottom: b.position.y - b.size.y/2, top: b.position.y + b.size.y/2 };
  }).sort((a,b) => Math.abs(a.face) - Math.abs(b.face));
}

export function mountingSurfaces(map: GrayboxMap, headers = doorHeaders(map)) {
  return [...map.geometry.filter(b => !b.hidden), ...headers.filter(b => b.id.endsWith(':header'))];
}

/** Bind flat props to real wall faces. Skip small decorations authored in an open doorway. */
export function wallProp(item: MapDecor, boxes: MapBox[]): MapDecor | undefined {
  if (!item.onWall || !['poster','wallLamp','shopWindow','whiteboard','porthole','cageLamp','deckLamp','lifeRing','hatch'].includes(item.kind)) return item;
  const turn = item.turn ?? 0;
  const y = item.y || 1.7;
  const wall = surfaces(boxes,item.x,item.z,turn).find(b => Math.abs(b.face) < 0.32 && b.bottom < y && b.top > y && b.left <= 0 && b.right >= 0);
  if (!wall) return;
  return {...item, x:item.x + Math.sin(turn) * wall.face, z:item.z + Math.cos(turn) * wall.face};
}

export interface SignMount {
  sign: MapSign;
  anchors: string[];
  /** Endpoints of a rail over a wide entrance, relative to the centre of the lettering. */
  rail?: [number, number];
  /** Y coordinate of a roof or barricade supporting a pair of uprights. */
  postY?: number;
}

/** Match the rendered, scaled building, including headers. A wide open entrance needs
 * its own crossbar. The fairground has roof signs and the street has a barricade. */
export function mountSign(sign: MapSign, boxes: MapBox[]): SignMount | undefined {
  const {x,y,z} = sign.position, turn = FACING[sign.facing];
  const faces = surfaces(boxes,x,z,turn);
  const at = (face: number, height = y) => ({ ...sign, position: {
    x: x + Math.sin(turn) * face, y: height, z: z + Math.cos(turn) * face,
  }});
  const anchor = ({ 'sign-gate':'gate-arch', 'sign-mirrors':'mirrors-roof', 'sign-dodgems':'dodgem-roof',
    'sign-road-closed':'road-closed-barricade' } as Record<string,string>)[sign.id];
  if (anchor) {
    const b = faces.find(f => f.id === anchor);
    if (!b) return;
    if (anchor === 'gate-arch') return {sign: at(b.face,(b.top+b.bottom)/2),anchors:[anchor]};
    // The detailed street barricade has its striped board on the centreline.
    const plane = anchor === 'road-closed-barricade' ? b.face - boxes.find(g=>g.id===anchor)!.size.x/2 : b.face - 0.12;
    return { sign:at(plane), anchors:[anchor], postY:y > b.top ? b.top - 0.12 : b.bottom + 0.08 };
  }
  const walls = faces.filter(b => Math.abs(b.face) <= 0.32 && b.bottom < y && b.top > y);
  const wall = walls.find(b => b.left <= 0 && b.right >= 0);
  if (wall) return { sign:at(wall.face), anchors:[wall.id] };
  const left = walls.filter(b=>b.right<0).sort((a,b)=>b.right-a.right)[0];
  const right = walls.filter(b=>b.left>0).sort((a,b)=>a.left-b.left)[0];
  if (!left || !right || right.left-left.right>8 || Math.abs(left.face-right.face)>0.05) return;
  return { sign: at(Math.max(left.face,right.face)), anchors:[left.id,right.id], rail:[left.right-0.17,right.left+0.17] };
}
