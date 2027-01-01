/**
 * Architecture for bare walls: skirting, panelling, rails, cornices, pilasters, siding, pipes and litter,
 * chosen by the room each wall face looks into. Render-only, merged into one lit and one glowing mesh.
 */
import * as THREE from 'three';
import { groundAt } from '../../shared/maps/mapRules';
import type { GrayboxMap, MapFloor, MapBox } from '../../shared/maps/types';
import { doorHeaders } from '../../shared/maps/space';
import { Kit } from './placeDressing';
import { hash01 } from './mapMood';

interface WallLook {
  skirt?: number;
  /** Panelling up to `dado` metres: frame and inset colours. */
  dado?: number; frame?: number; inset?: number;
  /** Vertical wallpaper stripes above the panelling. */
  paper?: number;
  cornice?: number;
  /** Pilasters every few metres. */
  post?: number;
  /** Horizontal boards. */
  siding?: number;
  /** Glowing band at eye level, as malls and arcades had. */
  neon?: number;
  /** Square tiles up to 1.9 m, with a coloured course. */
  tiles?: number;
  /** Service pipes and a cable tray under the ceiling. */
  pipes?: number;
  /** Framed pictures: odds per bay. */
  pictures?: number;
  /** Heavy curtains: odds per bay. */
  drapes?: number;
}

const OAK: WallLook = { skirt: 0x24170f, dado: 1.25, frame: 0x3c2618, inset: 0x55371f, cornice: 0x3a2617, post: 0x4a2f1c, pictures: 0.4 };
const SERVICE: WallLook = { skirt: 0x2a2e2e, pipes: 0x6a5a4a, tiles: 0 };

/** Longest matching prefix of the floor id wins; '' is the rest of the map. */
const LOOKS: Record<string, Record<string, WallLook>> = {
  'starfall-galleria': {
    '': { skirt: 0x2c2832, dado: 0.7, frame: 0x6a4a5a, inset: 0x7d5a6a, cornice: 0xb8a48c, post: 0xa89486, neon: 0xff5ab8 },
    harlow: { skirt: 0x4a3a34, dado: 1, frame: 0xb8a68a, inset: 0xd0c0a4, paper: 0xb08a90, cornice: 0xd8c8a8, post: 0xc8b898, drapes: 0.2 },
    records: { skirt: 0x201612, dado: 1.3, frame: 0x4a2f1e, inset: 0x6a4428, neon: 0x4fc8ff }, toys: { skirt: 0x34589a, dado: 1.1, frame: 0xd0a83a, inset: 0xc0503a, paper: 0x5a7ac0, cornice: 0xd0a83a },
    starcade: { skirt: 0x15101f, dado: 0.6, frame: 0x2a1f44, inset: 0x3a2a60, neon: 0x9a5aff, post: 0x2a1f44 },
    orpheum: { skirt: 0x2a0e12, dado: 1.1, frame: 0x5a1c24, inset: 0x7a2832, cornice: 0xb8923e, post: 0xa07c34, drapes: 0.7 }, lanes: { skirt: 0x2a2018, dado: 1, frame: 0x7a5230, inset: 0x9a6a3c, neon: 0x3fe8b0, post: 0x3a5f72 },
  },
  'grand-aspen': {
    '': { skirt: 0x2a1810, dado: 1.15, frame: 0x5a3420, inset: 0x74452a, paper: 0xa8803e, cornice: 0x5a3420, post: 0x4a2a1a, pictures: 0.3 },
    bath: { skirt: 0x4a5a50, tiles: 0x3f7a62, cornice: 0xc8d0c4 }, kitchen: { skirt: 0x3a4442, tiles: 0xa8483a, pipes: 0x8a6a4a },
    lounge: { skirt: 0x24140c, dado: 1.7, frame: 0x4a2a1a, inset: 0x6a4026, cornice: 0x4a2a1a, post: 0x5a3622, pictures: 0.5, drapes: 0.2 },
    ballroom: { skirt: 0x2a160c, dado: 1.2, frame: 0x7a4a1c, inset: 0xa06a28, paper: 0x8a2f2a, cornice: 0xd0a040, post: 0xb8882e, drapes: 0.4 }, snow: { siding: 0x4a382a, post: 0x35261c },
  },
  'merriweather-pier': {
    '': { siding: 0x6a5a4c, post: 0x3f342a }, ghost: { siding: 0x2c2440, post: 0x1f1930, drapes: 0.35 }, ring: {}, mirror: { skirt: 0x2a1a3a }, dodgem: {},
  },
  'hollow-lane': {
    '': { siding: 0x8a8874, post: 0xb8b29c }, 'no7-interior': { skirt: 0xb8b0a0, paper: 0x7a8a70, cornice: 0xb8b0a0, pictures: 0.4 }, 'no9-interior': { skirt: 0xb8b0a0, paper: 0xa89858, cornice: 0xb8b0a0, pictures: 0.15 },
    'no4-interior': { skirt: 0x2a1c14, dado: 1, frame: 0x4a3020, inset: 0x5e3e28, paper: 0x6a3a34, cornice: 0x4a3020, pictures: 0.5, drapes: 0.2 }, 'shed-floor': { post: 0x3a2f22, siding: 0x4a3f30 }, 'frame-subfloor': {},
  },
  'sterling-house': {
    '': { skirt: 0x2a2e32, dado: 0.95, frame: 0x7a8488, inset: 0x6a7478, cornice: 0xa8aca4 }, snow: { skirt: 0xdfe8f2, siding: 0x5c6264, post: 0x6a7070 },
    garage: { skirt: 0xc09a2c, pipes: 0x6a5a4a }, kitchen: { skirt: 0x4a5a56, tiles: 0x3f7a7a, cornice: 0xb8bcb0 }, paper: { skirt: 0x2a2e2e, pipes: 0x7a6a52 }, copy: { skirt: 0x2a2e32, dado: 0.95, frame: 0x7a8a7c, inset: 0x6a7a6c, pipes: 0x5a6462 }, archive: { skirt: 0x2a2e2e, pipes: 0x5a6462 },
    'rear-hall': { skirt: 0x2a2226, dado: 0.95, frame: 0x6a4a4c, inset: 0x7c5a5c, cornice: 0xa8a294, pictures: 0.25 }, reception: { skirt: 0x2a1c14, dado: 1.1, frame: 0x5a3c28, inset: 0x74502f, cornice: 0xb8b09c, post: 0x5a3c28, pictures: 0.25 },
    projector: { skirt: 0x20262e, dado: 1.2, frame: 0x33404e, inset: 0x40505f, drapes: 0.25 }, board: { skirt: 0x2a1c14, dado: 1.3, frame: 0x4e3424, inset: 0x66462c, paper: 0x5c7466, cornice: 0x4e3424, pictures: 0.4 }, office: { skirt: 0x20262c, cornice: 0xa8aca4, post: 0x828880, pictures: 0.12 },
    party: { skirt: 0x2a1c14, dado: 0.95, frame: 0x7a3a34, inset: 0x8e4a40, cornice: 0xb8b09c, pictures: 0.2 }, claims: { skirt: 0x2a2226, dado: 0.95, frame: 0x6a5a40, inset: 0x7c6a4a, pictures: 0.3 }, underwriting: { skirt: 0x2a2226, dado: 0.95, frame: 0x6a5a40, inset: 0x7c6a4a, pictures: 0.3 }, director: { ...OAK, paper: 0x3f4a5e, pictures: 0.5, drapes: 0.15 },
  },
  'ashgrove-manor': {
    '': SERVICE, chapel: { skirt: 0x3c3832, post: 0x7d776a, cornice: 0x7d776a, dado: 0.9, frame: 0x5e5a50, inset: 0x6c675c }, 'music-room': { ...OAK, paper: 0x3f5a4e, drapes: 0.2 },
    nursery: { skirt: 0xa89c84, dado: 1, frame: 0xa89c84, inset: 0x8f8a78, paper: 0x8a6a78, cornice: 0xa89c84, pictures: 0.3 }, 'stair-hall': OAK, study: { ...OAK, dado: 2, pictures: 0.7 },
    ballroom: { skirt: 0x2a1a10, dado: 1.2, frame: 0x8a7444, inset: 0x6a5a3c, paper: 0x6a2c2c, cornice: 0xb09048, post: 0xa0854a, drapes: 0.3, pictures: 0.2 }, billiard: { ...OAK, paper: 0x2c4a34, pictures: 0.5 },
    'entrance-hall': { ...OAK, paper: 0x5a3a34, pictures: 0.6 }, kitchen: { skirt: 0x3a3a34, tiles: 0x4a6a72, pipes: 0x7a5236 }, conservatory: {},
  },
  'orpheum-theatre': {
    '': { skirt: 0x2a1210, dado: 1.2, frame: 0x7a5426, inset: 0x5a1c22, paper: 0xa07038, cornice: 0xc09a4a, post: 0xa87c34, pictures: 0.2 },
    lobby: { skirt: 0x2a1a12, dado: 1.3, frame: 0x8a6430, inset: 0x5a2a24, cornice: 0xc8a050, post: 0xb48a3c }, cloak: { skirt: 0x24170f, dado: 1.1, frame: 0x4a2f1c, inset: 0x5f3f26, cornice: 0x4a2f1c },
    lounge: { skirt: 0x1e2018, dado: 1.2, frame: 0x6a5228, inset: 0x34442e, paper: 0x8a7a48, cornice: 0xb8923e, post: 0x8a6a30, pictures: 0.4, drapes: 0.2 }, stalls: { skirt: 0x2a0e12, dado: 1.1, frame: 0x6a4a24, inset: 0x6a1f28, cornice: 0xb8923e, post: 0xa07c34, drapes: 0.4 },
    dressing: { skirt: 0x3a3228, dado: 1, frame: 0x8a8068, inset: 0x7a705a, pictures: 0.3 }, dock: { skirt: 0x2a2620, pipes: 0x6a4a34 }, stage: { drapes: 0.5 }, booth: { skirt: 0x201c1a, pipes: 0x5a4a3a },
    tea: { skirt: 0x2a3a34, tiles: 0x3f7a62, cornice: 0xc8c0a4, post: 0x8fa08c }, yard: { pipes: 0x4a4e4c }, lane: { pipes: 0x4a4e4c }, workshop: { pipes: 0x7a5236 },
  },
  // Painted steel: ribs and pipes everywhere, panelling only where passengers were allowed.
  'halcyon-ferry': {
    '': { skirt: 0x2a3436, post: 0x6c7a76, pipes: 0x8a5a3a }, mess: { skirt: 0x2a1c16, dado: 1.1, frame: 0x7a4a2c, inset: 0xa0683a, cornice: 0xc8b890, post: 0xc8b890 },
    corridor: { skirt: 0x22303a, dado: 1, frame: 0x34506a, inset: 0x44688a, post: 0xb0b4a8, pipes: 0xb0b4a8 }, sick: { skirt: 0x4a5a56, tiles: 0x2f7a78, cornice: 0xc8d0c8 }, bridge: { skirt: 0x1c2428, dado: 1, frame: 0x4a3020, inset: 0x6a4630, post: 0x3c4a50 },
    office: { skirt: 0x2a1c14, dado: 1.2, frame: 0x5a3a24, inset: 0x7a5232, cornice: 0x5a3a24, pictures: 0.35 }, radio: { skirt: 0x2a1c14, dado: 1.5, frame: 0x4a3222, inset: 0x664630, post: 0x4a3222 }, camera: { skirt: 0x1c2028, post: 0x4a5264, pipes: 0x4a5264 },
    hold: { skirt: 0x20282c, post: 0x3f6076, pipes: 0x8a5a3a }, engine: { skirt: 0x26302c, post: 0x4f6a5c, pipes: 0xa8623a }, boiler: { skirt: 0x2a1c18, post: 0x6a4a3c, pipes: 0xb0704a }, deck: { skirt: 0x5a4a3a, post: 0xc8c8bc },
  },
};

/** The floor drawn on top at a point: later floors lie over earlier ones. */
export function floorUnder(map: Pick<GrayboxMap, 'floors'>, x: number, z: number): MapFloor | undefined {
  for (let i = map.floors.length - 1; i >= 0; i--) { const f = map.floors[i]; if (Math.abs(x - f.x) <= f.width / 2 && Math.abs(z - f.z) <= f.depth / 2) return f; }
  return undefined;
}
export function lookFor(mapId: string, floorId: string | undefined): WallLook | undefined {
  const looks = LOOKS[mapId];
  if (!looks || !floorId) return undefined;
  const key = Object.keys(looks).filter(k => k && floorId.startsWith(k)).sort((a, b) => b.length - a.length)[0];
  return looks[key ?? ''];
}

const PICTURES = [0x3a4a3a, 0x5a4030, 0x2c3a4e, 0x54302c, 0x4a4a34];

/** Reveal the thickness of each doorway. Keep the jambs outside the opening
 * and match the threshold to the floor on raised decks and landings. */
function doorFrames(kit: Kit, map: GrayboxMap, headers: MapBox[]) {
  const metal = map.id === 'halcyon-ferry' || map.id === 'starfall-galleria' || map.id === 'sterling-house';
  const frame = metal ? 0x404850 : 0x483022, edge = metal ? 0x848882 : 0x936936;
  for (const b of headers) {
    if (!b.id.endsWith(':header')) continue;
    const {x,y,z} = b.position, across = b.size.x > b.size.z;
    const width = across ? b.size.x : b.size.z, depth = across ? b.size.z : b.size.x;
    const base = groundAt(map,x,z), h = y-b.size.y/2-base;
    if(h<1.8) continue;
    kit.frame.makeRotationY(across ? 0 : Math.PI/2).setPosition(x,base,z);
    kit.box(width+.28,.14,depth+.16,frame,0,h-.066,0);
    kit.box(width+.34,.035,depth+.19,edge,0,h+.018,0);
    for (const side of [-1,1]) {
      kit.box(.12,h,depth+.14,frame,side*(width/2+.06),h/2,0);
      kit.box(.026,h-.16,depth+.16,edge,side*(width/2+.024),h/2-.08,0);
      kit.box(.17,.24,depth+.19,frame,side*(width/2+.085),.12,0);
    }
    kit.box(width,.024,depth+.055,frame,0,.023,0);
    for (const side of [-1,1]) kit.box(width,.012,.019,edge,0,.034,side*depth*.45);
  }
  kit.frame.identity();
}

export function dressWalls(group: THREE.Group, map: GrayboxMap, headers = doorHeaders(map)) {
  if (!LOOKS[map.id]) return;
  const kit = new Kit();
  doorFrames(kit,map,headers);
  const mirrors = map.mirrors ?? [], hung = [...(map.signs ?? []).map(s => ({ x: s.position.x, z: s.position.z, r: s.width / 2 })), ...(map.decor ?? []).filter(d => d.onWall).map(d => ({ x: d.x, z: d.z, r: Math.max(0.7, (d.size?.[0] ?? 1) / 2) })), ...mirrors.map(m => ({ x: m.position.x, z: m.position.z, r: m.width / 2 + 0.2 }))];
  for (const wall of map.geometry) {
    if (!wall.collisionId || (wall.kind !== 'wall' && wall.kind !== 'building') || wall.size.y < 2.8 || wall.material === 'glass' || wall.material === 'vegetation' || wall.position.y - wall.size.y / 2 > 0.1) continue;
    const alongX = wall.size.x >= wall.size.z, length = alongX ? wall.size.x : wall.size.z, thick = alongX ? wall.size.z : wall.size.x, top = wall.size.y;
    if (thick > 0.6 || length < 0.7) continue;
    for (const side of [-1, 1]) {
      const face = side * thick / 2, bays = Math.max(1, Math.round(length / 1.5)), bay = length / bays;
      // Local frame: u along the wall, y up, out from the face.
      const box = (w: number, h: number, d: number, color: number, u: number, y: number, out: number, glow = 0) => alongX
        ? kit.box(w, h, d, color, wall.position.x + u, y, wall.position.z + face + side * out, 0, 0, 0, glow)
        : kit.box(d, h, w, color, wall.position.x + face + side * out, y, wall.position.z + u, 0, 0, 0, glow);
      const at = (u: number): [number, number] => alongX ? [wall.position.x + u, wall.position.z + face + side * 0.5] : [wall.position.x + face + side * 0.5, wall.position.z + u];
      // Runs of bays that look into the same room at the same height share their long mouldings.
      let run = 0;
      const key = (i: number) => { const [x, z] = at(-length / 2 + (i + 0.5) * bay), inside = x > map.bounds.minX && x < map.bounds.maxX && z > map.bounds.minZ && z < map.bounds.maxZ; const f = inside ? floorUnder(map, x, z) : undefined; return { id: f?.id, base: Math.round(groundAt(map, x, z) * 20) / 20 }; };
      const keys = Array.from({ length: bays }, (_, i) => key(i));
      for (let i = 0; i < bays; i++) {
        const { id, base } = keys[i], look = lookFor(map.id, id);
        const end = i === bays - 1 || keys[i + 1].id !== id || keys[i + 1].base !== base;
        if (look) {
          const u = -length / 2 + (i + 0.5) * bay, seed = hash01(`${wall.id}:${side}:${i}`), high = top - base;
          const [px, pz] = at(u), busy = hung.some(h => Math.hypot(h.x - px, h.z - pz) < h.r + bay * 0.5 + 0.35);
          if (look.dado && look.inset) box(bay * 0.72, look.dado - 0.42, 0.03, look.inset, u, base + look.dado / 2 + 0.06, 0.045);
          if (look.paper) for (const s of [-0.25, 0.25]) box(0.16, high - (look.dado ?? 0.15) - 0.25, 0.008, look.paper, u + s * bay, base + ((look.dado ?? 0.15) + high - 0.25) / 2, 0.004);
          if (look.tiles) { for (const y of [0.5, 0.95, 1.4]) box(bay - 0.03, 0.42, 0.02, seed > 0.93 && y > 0.6 ? 0x8a9088 : 0xb8c0b8, u, base + y, 0.01); box(bay, 0.14, 0.03, look.tiles, u, base + 1.72, 0.015); }
          if (look.post && i % 3 === 0 && !busy) { box(0.3, high - 0.1, 0.12, look.post, u - bay / 2 + 0.15, base + high / 2, 0.06); box(0.42, 0.16, 0.18, look.post, u - bay / 2 + 0.15, top - 0.22, 0.09); box(0.4, 0.3, 0.17, look.post, u - bay / 2 + 0.15, base + 0.15, 0.085); }
          if (!busy && bay > 1.1 && look.drapes && seed < look.drapes) for (let f = 0; f < 6; f++) box(0.15, high - 0.7, 0.07 + (f % 2) * 0.05, f % 2 ? 0x5a1620 : 0x741e2a, u + (f - 2.5) * 0.15, base + high / 2 + 0.05, 0.1);
          else if (!busy && bay > 1.1 && look.pictures && hash01(`${wall.id}:${side}:${i}:p`) < look.pictures) {
            const w = 0.5 + seed * 0.45, h = 0.5 + ((seed * 7) % 1) * 0.5, y = base + Math.max(look.dado ?? 0, 1) + 0.35 + h / 2;
            box(w + 0.14, h + 0.14, 0.05, seed > 0.5 ? 0x8a6a30 : 0x2a1a10, u, y, 0.03); box(w, h, 0.02, PICTURES[Math.floor(seed * 5)], u, y, 0.06); box(w * 0.34, h * 0.55, 0.012, 0x14100c, u, y - h * 0.18, 0.072); box(w * 0.18, h * 0.2, 0.014, 0xb89a7a, u, y + h * 0.17, 0.073);
          }
        }
        if (!end) continue;
        const n = i - run + 1, width = n * bay, mid = -length / 2 + (run + n / 2) * bay, high = top - base;
        run = i + 1;
        if (!look) continue;
        if (look.dado && look.frame) { box(width, look.dado, 0.03, look.frame, mid, base + look.dado / 2, 0.015); box(width, 0.07, 0.09, look.frame, mid, base + look.dado, 0.045); }
        if (look.skirt !== undefined) box(width, 0.17, 0.05, look.skirt, mid, base + 0.085, 0.045);
        if (look.cornice) { box(width, 0.16, 0.16, look.cornice, mid, top - 0.1, 0.08); box(width, 0.08, 0.08, look.cornice, mid, top - 0.24, 0.04); }
        if (look.neon) for (const [y, g] of [[2.75, 1], [2.63, 0.45]] as const) if (hash01(`${wall.id}:${side}:${run}`) > 0.25) box(width - 0.2, 0.035, 0.03, look.neon, mid, base + y, 0.05, g);
        if (look.siding && !(map.id === 'hollow-lane' && wall.material === 'brick')) for (let y = 0.24; y < high - 0.1; y += 0.32) box(width, 0.035, 0.045, look.siding, mid, base + y, 0.02);
        if (look.pipes) { box(width, 0.13, 0.13, look.pipes, mid, top - 0.5, 0.16); box(width, 0.07, 0.07, 0x3f4a4a, mid, top - 0.72, 0.12); if (side > 0) box(width, 0.05, 0.3, 0x35393a, mid, top - 0.25, 0.2); }
      }
    }
  }
  litter(kit, map);
  group.add(kit.build('architecture'));
}

/** What gathers along walls when nobody sweeps: leaves outside, paper and plaster inside. */
function litter(kit: Kit, map: GrayboxMap) {
  let n = 0;
  for (const c of map.collisions) {
    const w = c.maxX - c.minX, d = c.maxZ - c.minZ, count = Math.min(9, Math.round((w + d) * 0.45));
    for (let i = 0; i < count && n < 900; i++) {
      const r = (k: string) => hash01(`${c.id}:${i}:${k}`), along = r('u'), face = Math.floor(r('f') * 4), out = 0.12 + r('o') ** 2 * 0.9;
      const x = face < 2 ? c.minX + along * w : face === 2 ? c.minX - out : c.maxX + out, z = face >= 2 ? c.minZ + along * d : face === 0 ? c.minZ - out : c.maxZ + out;
      const f = floorUnder(map, x, z);
      if (!f || map.collisions.some(o => x > o.minX && x < o.maxX && z > o.minZ && z < o.maxZ)) continue;
      const y = groundAt(map, x, z) + 0.03, t = r('t'), turn = r('a') * 6.3; n++;
      if (f.material === 'vegetation' || f.material === 'asphalt') { if (!f.openSky) kit.box(0.13, 0.012, 0.09, [0x8a4a1e, 0x6a3a1a, 0x9a6a24][Math.floor(t * 3)], x, y, z, t * 0.4, turn); }
      else if (t < 0.45) kit.box(0.21, 0.006, 0.29, t < 0.2 ? 0xc8c0ac : 0x9a927e, x, y, z, 0, turn);
      else if (t < 0.8) kit.box(0.1 + t * 0.1, 0.06, 0.09, 0x6e675c, x, y + 0.02, z, t, turn, 0.3);
      else kit.tube(0.04, 0.04, 0.15, [0xa8402e, 0x4a6a52, 0x9aa2a6][Math.floor(t * 40) % 3], x, y + 0.02, z, 7, Math.PI / 2, turn);
    }
  }
}
