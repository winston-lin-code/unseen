// The minimap: a plan of the building sketched on dark paper, seen by the light you carry.
//
// FAIRNESS. Server snapshots contain the Unseen's position, and noises and blackouts are made by it.
// `resolveMinimapMarks` is the only thing that turns a snapshot into something drawn. For a human it
// reads other humans, wards and dropped lanterns, and nothing else. tests/minimap.test.ts feeds it an
// Unseen that throws when anything but its role is read. Keep it that way.
import type { NoiseState, PlayerState, RoomSnapshot } from '../shared/protocol';
import { getMap } from '../shared/maps/registry';
import type { GrayboxMap, MapCollision } from '../shared/maps/types';
import { isWallLike } from '../shared/maps/scale';
import { hash01 } from './visual/mapMood';
import { SOUND_SIGHT, soundSightEligible } from './visual/wave3Math';

export type MinimapSize = 'small' | 'large' | 'off';
export type MinimapTurn = 'player' | 'north';
export const MINIMAP_SIZES: readonly MinimapSize[] = ['small', 'large', 'off'];
export const MINIMAP_TURNS: readonly MinimapTurn[] = ['player', 'north'];
export const nextMinimapSize = (size: MinimapSize): MinimapSize => MINIMAP_SIZES[(MINIMAP_SIZES.indexOf(size) + 1) % MINIMAP_SIZES.length];

/** Metres from the centre to the rim. */
export const MINIMAP_RADIUS: Record<Exclude<MinimapSize, 'off'>, number> = { small: 19, large: 40 };
const FRAME_MS = 1000 / 28;

/** Same palette and pick as the jackets in src/visual/humanAvatar.ts (not exported there). */
const JACKETS = ['#c8763a', '#3f8fb5', '#8fae4a', '#b8506e', '#d0b04a', '#7277c8', '#46b39b', '#b8b4aa'];
export const jacketColour = (id: string) => JACKETS[Math.floor(hash01(id) * JACKETS.length) % JACKETS.length];

export interface MinimapMark {
  kind: 'ward' | 'lantern' | 'machine' | 'mate' | 'downed';
  x: number;
  z: number;
  /** Ward: lit. Machine: running. Mate: carrying the flame. */
  lit?: boolean;
  /** Held at the rim when out of range, so it still shows the way. */
  pin?: boolean;
  /** Machine: resting or wrecked. */
  spent?: boolean;
  colour?: string;
}

/** Everything the viewer may see on the map, from one snapshot. The viewer itself is not a mark. */
export function resolveMinimapMarks(snapshot: Pick<RoomSnapshot, 'players' | 'wards' | 'lanterns' | 'machine'> & { mapId?: RoomSnapshot['mapId'] }, localId: string): MinimapMark[] {
  const marks: MinimapMark[] = [];
  const viewer = snapshot.players.find((p) => p.id === localId);
  if (!viewer) return marks;
  // `lit` only: a ward's draining progress would say where the Unseen is standing.
  for (const w of snapshot.wards ?? []) marks.push({ kind: 'ward', x: w.position.x, z: w.position.z, lit: w.lit, pin: true });
  for (const l of snapshot.lanterns ?? []) marks.push({ kind: 'lantern', x: l.position.x, z: l.position.z });
  const machine = snapshot.machine, at = machine && getMap(snapshot.mapId).machine?.position;
  if (machine && at) marks.push({ kind: 'machine', x: at.x, z: at.z, pin: true, lit: machine.phase === 'running', spent: machine.phase === 'resting' || machine.phase === 'wrecked' });
  // The Unseen hunts by ear: no human is ever drawn for it, alive or down.
  if (viewer.role !== 'human') return marks;
  for (const p of snapshot.players) {
    if (p.role !== 'human' || p.id === localId) continue;
    marks.push(p.alive
      ? { kind: 'mate', x: p.position.x, z: p.position.z, lit: !!p.lantern, colour: jacketColour(p.id) }
      : { kind: 'downed', x: p.position.x, z: p.position.z, pin: true, colour: jacketColour(p.id) });
  }
  return marks;
}

export interface HeardNoise { x: number; z: number; kind: NoiseState['kind']; at: number; expiresAt: number }

/**
 * What the Unseen has just heard: the same noises, reach and lifetime as its sound-sight rings in the
 * world. A noise out of reach when it was made is remembered as unheard and never pops in later.
 */
export class HeardNoises {
  readonly heard = new Map<string, HeardNoise>();
  private readonly seen = new Map<string, number>();

  ingest(snapshot: Pick<RoomSnapshot, 'players' | 'noises'>, localId: string, now: number) {
    const viewer = snapshot.players.find((p) => p.id === localId);
    if (viewer?.role !== 'entity' || !viewer.alive) { this.clear(); return; }
    for (const [id, h] of this.heard) if (now - h.at > SOUND_SIGHT.lifeMs) this.heard.delete(id);
    if (this.seen.size > 256) for (const [id, until] of this.seen) if (until < now) this.seen.delete(id);
    for (const n of snapshot.noises) {
      // A longer expiry on a known id is a new sound from the same source (another shot).
      const before = this.seen.get(n.id);
      if (before !== undefined && before >= n.expiresAt) continue;
      this.seen.set(n.id, n.expiresAt);
      if (soundSightEligible(n, viewer.position, localId, snapshot.players)) this.heard.set(n.id, { x: n.position.x, z: n.position.z, kind: n.kind, at: now, expiresAt: n.expiresAt });
    }
  }

  clear() { this.heard.clear(); this.seen.clear(); }
}

export type MinimapSignal = 'clear' | 'faint';
/** A human's map is read by their own light: it goes to static in a blackout or on a dead battery. */
export function resolveMinimapSignal(local: Pick<PlayerState, 'role' | 'alive' | 'battery' | 'position'>, blackouts: RoomSnapshot['blackouts'], serverNow: number): MinimapSignal {
  if (local.role !== 'human' || !local.alive) return 'clear';
  if (typeof local.battery === 'number' && local.battery <= 0.02) return 'faint';
  return blackouts?.some((b) => b.until > serverNow && Math.hypot(b.position.x - local.position.x, b.position.z - local.position.z) < b.radius) ? 'faint' : 'clear';
}

/** Map offset (px, y down) of a world offset (m). `angle` is the map's rotation: the yaw, or 0 for north-up. */
export function projectToMap(dx: number, dz: number, angle: number, scale: number, out: { x: number; y: number }) {
  const c = Math.cos(angle), s = Math.sin(angle);
  out.x = (dx * c - dz * s) * scale;
  out.y = (dx * s + dz * c) * scale;
  return out;
}

export type PlanShape = 'wall' | 'block' | 'cover';
/** Walls are inked, buildings and tall furniture are hatched blocks, anything you can see over is a faint outline. */
export function planShape(c: MapCollision, box: GrayboxMap['geometry'][number] | undefined): PlanShape {
  const tall = !box || box.position.y + box.size.y / 2 > 1.5;
  if (!tall) return 'cover';
  if (isWallLike(c.maxX - c.minX, c.maxZ - c.minZ)) return 'wall';
  return !box || box.kind === 'wall' || box.kind === 'building' ? 'block' : 'cover';
}

function sketchRandom(seed: number) {
  let a = Math.floor(seed * 0xffffffff) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PLAN_MARGIN = 2;
interface Plan { canvas: HTMLCanvasElement; scale: number; originX: number; originZ: number }

/** Draws the whole floor plan once. Each frame only moves and turns the result. */
function drawPlan(map: GrayboxMap, scale: number): Plan {
  const originX = map.bounds.minX - PLAN_MARGIN, originZ = map.bounds.minZ - PLAN_MARGIN;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((map.bounds.maxX - map.bounds.minX + PLAN_MARGIN * 2) * scale);
  canvas.height = Math.ceil((map.bounds.maxZ - map.bounds.minZ + PLAN_MARGIN * 2) * scale);
  const g = canvas.getContext('2d')!;
  const rnd = sketchRandom(hash01(map.id));
  g.scale(scale, scale);
  g.translate(-originX, -originZ);
  g.lineCap = 'round';

  const { minX, maxX, minZ, maxZ } = map.bounds;
  g.fillStyle = '#10191b';
  g.fillRect(minX, minZ, maxX - minX, maxZ - minZ);
  // Floors: a breath of their own colour, enough to tell carpet from tile from grass.
  for (const f of map.floors) {
    const mix = (shift: number, base: number) => Math.round(((f.color >> shift) & 255) * 0.13 + base);
    g.fillStyle = `rgb(${mix(16, 15)},${mix(8, 25)},${mix(0, 28)})`;
    g.fillRect(f.x - f.width / 2, f.z - f.depth / 2, f.width, f.depth);
  }
  // Raised ground is a shade lighter, its ramps drawn as steps.
  for (const r of map.rises ?? []) {
    g.fillStyle = `rgba(190,215,205,${0.05 + Math.min(0.08, r.y * 0.03)})`;
    g.fillRect(r.minX, r.minZ, r.maxX - r.minX, r.maxZ - r.minZ);
    g.strokeStyle = 'rgba(180,205,198,.28)'; g.lineWidth = 0.13;
    g.beginPath();
    if (!r.ramp) g.rect(r.minX, r.minZ, r.maxX - r.minX, r.maxZ - r.minZ);
    else if (r.ramp.up === 'north' || r.ramp.up === 'south') for (let z = r.minZ; z <= r.maxZ; z += 0.8) { g.moveTo(r.minX, z); g.lineTo(r.maxX, z); }
    else for (let x = r.minX; x <= r.maxX; x += 0.8) { g.moveTo(x, r.minZ); g.lineTo(x, r.maxZ); }
    g.stroke();
  }
  g.strokeStyle = 'rgba(150,190,190,.07)';
  g.lineWidth = 0.1;
  g.beginPath();
  for (let x = Math.ceil(minX / 8) * 8; x < maxX; x += 8) { g.moveTo(x, minZ); g.lineTo(x, maxZ); }
  for (let z = Math.ceil(minZ / 8) * 8; z < maxZ; z += 8) { g.moveTo(minX, z); g.lineTo(maxX, z); }
  g.stroke();

  /** A pen line: slightly bowed, slightly past the corner. */
  const pen = (x1: number, z1: number, x2: number, z2: number, wobble: number) => {
    const len = Math.hypot(x2 - x1, z2 - z1) || 1, ux = (x2 - x1) / len, uz = (z2 - z1) / len;
    const over = wobble * (0.5 + rnd()), bow = (rnd() - 0.5) * wobble * 2;
    g.moveTo(x1 - ux * over, z1 - uz * over);
    g.quadraticCurveTo((x1 + x2) / 2 - uz * bow, (z1 + z2) / 2 + ux * bow, x2 + ux * over, z2 + uz * over);
  };
  const outline = (c: MapCollision, wobble: number) => {
    g.beginPath();
    pen(c.minX, c.minZ, c.maxX, c.minZ, wobble); pen(c.maxX, c.minZ, c.maxX, c.maxZ, wobble);
    pen(c.maxX, c.maxZ, c.minX, c.maxZ, wobble); pen(c.minX, c.maxZ, c.minX, c.minZ, wobble);
    g.stroke();
  };
  const boxes = new Map(map.geometry.filter((b) => b.collisionId).map((b) => [b.collisionId!, b]));
  const shapes = map.collisions.map((c) => ({ c, shape: planShape(c, boxes.get(c.id)) }));
  for (const { c, shape } of shapes) if (shape === 'cover') {
    g.fillStyle = 'rgba(160,190,186,.09)';
    g.fillRect(c.minX, c.minZ, c.maxX - c.minX, c.maxZ - c.minZ);
    g.strokeStyle = 'rgba(160,190,186,.34)'; g.lineWidth = 0.16;
    outline(c, 0.08);
  }
  for (const { c, shape } of shapes) if (shape === 'block') {
    g.fillStyle = '#070c0d';
    g.fillRect(c.minX, c.minZ, c.maxX - c.minX, c.maxZ - c.minZ);
    g.save();
    g.beginPath(); g.rect(c.minX, c.minZ, c.maxX - c.minX, c.maxZ - c.minZ); g.clip();
    g.strokeStyle = 'rgba(185,205,199,.2)'; g.lineWidth = 0.13;
    g.beginPath();
    const depth = c.maxZ - c.minZ;
    for (let x = c.minX - depth; x < c.maxX; x += 1.3) pen(x, c.maxZ, x + depth, c.minZ, 0.1);
    g.stroke();
    g.restore();
    g.strokeStyle = '#a9bcb5'; g.lineWidth = 0.32;
    outline(c, 0.16);
  }
  for (const { c, shape } of shapes) if (shape === 'wall') {
    const w = c.maxX - c.minX, d = c.maxZ - c.minZ, alongX = w >= d;
    g.strokeStyle = '#c3d2cb';
    for (const [width, wobble] of [[Math.max(0.42, Math.min(w, d) * 0.8), 0.06], [0.16, 0.3]] as const) {
      g.lineWidth = width;
      g.beginPath();
      if (alongX) pen(c.minX, (c.minZ + c.maxZ) / 2, c.maxX, (c.minZ + c.maxZ) / 2, wobble);
      else pen((c.minX + c.maxX) / 2, c.minZ, (c.minX + c.maxX) / 2, c.maxZ, wobble);
      g.stroke();
    }
  }
  return { canvas, scale, originX, originZ };
}

function drawStatic(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d')!;
  const image = g.createImageData(128, 128);
  for (let i = 0; i < image.data.length; i += 4) {
    const v = Math.random();
    image.data[i] = 150; image.data[i + 1] = 175; image.data[i + 2] = 172;
    image.data[i + 3] = v > 0.55 ? v * 90 : 0;
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

const NOISE_COLOUR: Partial<Record<NoiseState['kind'], string>> = { gunfire: '#ff7a4a', ward: '#ffb35a', voice: '#b8d8ff', bell: '#c89aff' };

export interface MinimapFrame {
  snapshot: RoomSnapshot;
  localId: string;
  /** Smoothed view position and heading (the camera's). */
  x: number;
  z: number;
  yaw: number;
  serverNow: number;
  /** The same public ward or dropped lantern that the HUD compass points to. */
  guide?: { x: number; z: number };
  /** An Echo's ping, exactly as the server announced it to this player. It never moves. */
  ping?: { x: number; z: number; until: number };
}

export interface Minimap {
  readonly size: MinimapSize;
  setSize(size: MinimapSize): void;
  setTurn(turn: MinimapTurn): void;
  /** (Re)attach after the HUD markup was rebuilt. */
  mount(host: HTMLElement | null): void;
  /** Call every animation frame while the map is on screen; it redraws about 28 times a second. */
  frame(time: number, input: MinimapFrame): void;
  reset(): void;
}

export function createMinimap(options: { size: MinimapSize; turn: MinimapTurn; reducedMotion?: boolean }): Minimap {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d')!;
  const noise = drawStatic();
  const heard = new HeardNoises();
  const p = { x: 0, y: 0 };
  let size = options.size, turn = options.turn;
  let plan: Plan | undefined, planKey = '';
  let marks: MinimapMark[] = [];
  let marksFrom: RoomSnapshot | undefined;
  let cssSize = 0, ratio = 1, lastDraw = -Infinity, clarity = 1;

  // Measured only when the box changes, never per frame.
  const observer = new ResizeObserver(() => {
    cssSize = canvas.clientWidth;
    ratio = Math.min(2, devicePixelRatio || 1);
    const px = Math.round(cssSize * ratio);
    if (px && canvas.width !== px) canvas.width = canvas.height = px;
    lastDraw = -Infinity;
  });
  observer.observe(canvas);

  function dot(x: number, y: number, r: number) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); }

  /** Wards are diamonds and people are dots, here and in the HUD list. */
  function diamond(x: number, y: number, r: number) { ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }

  function drawMark(m: MinimapMark, f: MinimapFrame, angle: number, scale: number, rim: number, pulse: number) {
    projectToMap(m.x - f.x, m.z - f.z, angle, scale, p);
    const distance = Math.hypot(p.x, p.y), outside = distance > rim;
    if (outside) {
      if (!m.pin) return;
      p.x *= rim / distance; p.y *= rim / distance;
    }
    const k = outside ? 0.78 : 1;
    ctx.lineWidth = 1.6;
    if (m.kind === 'ward') {
      if (m.lit) {
        ctx.fillStyle = 'rgba(233,165,72,.24)'; dot(p.x, p.y, 8.5 * k); ctx.fill();
        ctx.fillStyle = '#ffc061'; diamond(p.x, p.y, 5.5 * k); ctx.fill();
      } else {
        ctx.fillStyle = '#0a1112'; diamond(p.x, p.y, 5.5 * k); ctx.fill();
        ctx.strokeStyle = '#dbe6e3'; ctx.stroke();
      }
    } else if (m.kind === 'lantern') {
      ctx.fillStyle = `rgba(255,170,80,${0.2 + pulse * 0.25})`; dot(p.x, p.y, 7); ctx.fill();
      ctx.fillStyle = '#ffd79a';
      ctx.beginPath(); ctx.moveTo(p.x, p.y - 4.5); ctx.lineTo(p.x + 3.2, p.y + 3); ctx.lineTo(p.x - 3.2, p.y + 3); ctx.closePath(); ctx.fill();
    } else if (m.kind === 'machine') {
      // A wheel: bright while it runs, broken grey while it cannot be started.
      ctx.globalAlpha *= m.spent ? 0.45 : 1;
      if (m.lit) { ctx.fillStyle = 'rgba(255,205,120,.3)'; dot(p.x, p.y, 10 * k); ctx.fill(); }
      ctx.strokeStyle = m.lit ? '#ffd27d' : '#dbe6e3'; ctx.lineWidth = 1.4;
      dot(p.x, p.y, 4.8 * k); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p.x - 7 * k, p.y); ctx.lineTo(p.x + 7 * k, p.y); ctx.moveTo(p.x, p.y - 7 * k); ctx.lineTo(p.x, p.y + 7 * k); ctx.stroke();
      ctx.globalAlpha = Math.max(0.25, clarity);
    } else if (m.kind === 'mate') {
      if (m.lit) { ctx.fillStyle = 'rgba(255,180,90,.32)'; dot(p.x, p.y, 8.5); ctx.fill(); }
      ctx.fillStyle = m.colour ?? '#fff'; dot(p.x, p.y, 4); ctx.fill();
      ctx.strokeStyle = '#eef4f2'; ctx.lineWidth = 1.2; ctx.stroke();
    } else {
      ctx.strokeStyle = `rgba(255,95,122,${0.9 - pulse * 0.75})`; dot(p.x, p.y, 4 + pulse * 7); ctx.stroke();
      ctx.strokeStyle = '#ff8b9d'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(p.x - 3, p.y - 3); ctx.lineTo(p.x + 3, p.y + 3); ctx.moveTo(p.x + 3, p.y - 3); ctx.lineTo(p.x - 3, p.y + 3); ctx.stroke();
    }
  }

  function draw(time: number, f: MinimapFrame, local: PlayerState) {
    if (size === 'off') return;
    const key = `${f.snapshot.mapId}:${ratio}`;
    if (!plan || planKey !== key) { plan = drawPlan(getMap(f.snapshot.mapId), 5 * ratio); planKey = key; }
    const half = cssSize / 2, scale = half / MINIMAP_RADIUS[size], rim = half * 0.8;
    const angle = turn === 'player' ? f.yaw : 0;
    const pulse = options.reducedMotion ? 0.35 : (time % 1400) / 1400;
    const faint = resolveMinimapSignal(local, f.snapshot.blackouts, f.serverNow) === 'faint';
    clarity += ((faint ? 0.16 : 1) - clarity) * 0.16;

    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, cssSize, cssSize);
    ctx.fillStyle = '#080e10';
    ctx.fillRect(0, 0, cssSize, cssSize);
    ctx.translate(half, half);
    ctx.save();
    ctx.globalAlpha = clarity;
    ctx.rotate(angle);
    ctx.scale(scale, scale);
    ctx.drawImage(plan.canvas, plan.originX - f.x, plan.originZ - f.z, plan.canvas.width / plan.scale, plan.canvas.height / plan.scale);
    ctx.restore();

    ctx.globalAlpha = Math.max(0.25, clarity);
    for (const m of marks) drawMark(m, f, angle, scale, rim, pulse);
    if (f.guide) {
      projectToMap(f.guide.x - f.x, f.guide.z - f.z, angle, scale, p);
      const d = Math.hypot(p.x, p.y);
      if (d > rim) { p.x *= rim / d; p.y *= rim / d; }
      dot(p.x, p.y, 10);
      ctx.strokeStyle = '#081010'; ctx.lineWidth = 4; ctx.stroke();
      ctx.strokeStyle = '#ffda83'; ctx.lineWidth = 2; ctx.stroke();
    }
    if (local.role === 'entity') for (const h of heard.heard.values()) {
      const age = (f.serverNow - h.at) / SOUND_SIGHT.lifeMs;
      if (age < 0 || age >= 1) continue;
      projectToMap(h.x - f.x, h.z - f.z, angle, scale, p);
      if (Math.hypot(p.x, p.y) > half) continue;
      ctx.globalAlpha = (1 - age) * 0.9;
      ctx.strokeStyle = NOISE_COLOUR[h.kind] ?? '#9fd0e2'; ctx.lineWidth = 1.6;
      dot(p.x, p.y, 3 + age * 9); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (local.role === 'human' && f.ping) {
      projectToMap(f.ping.x - f.x, f.ping.z - f.z, angle, scale, p);
      const d = Math.hypot(p.x, p.y);
      if (d > rim) { p.x *= rim / d; p.y *= rim / d; }
      ctx.fillStyle = '#bfe4ff'; dot(p.x, p.y, 3); ctx.fill();
      ctx.strokeStyle = `rgba(143,200,255,${1 - pulse * 0.8})`; ctx.lineWidth = 1.8; dot(p.x, p.y, 4 + pulse * 11); ctx.stroke();
    }

    // You: always the centre, always legible.
    ctx.save();
    ctx.rotate(angle - f.yaw);
    ctx.fillStyle = local.role === 'entity' ? '#ff7088' : '#f6fbfa'; ctx.strokeStyle = '#05080a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(5.5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5.5, 6); ctx.closePath(); ctx.stroke(); ctx.fill();
    ctx.restore();

    if (clarity < 0.9) {
      const ox = options.reducedMotion ? 0 : Math.random() * 128, oy = options.reducedMotion ? 0 : Math.random() * 128;
      ctx.globalAlpha = (1 - clarity) * 0.75;
      for (let y = -half - oy; y < half; y += 128) for (let x = -half - ox; x < half; x += 128) ctx.drawImage(noise, x, y);
      ctx.globalAlpha = 1;
    }
    // North.
    projectToMap(0, -1, angle, half * 0.86, p);
    ctx.fillStyle = '#e9b55c'; ctx.font = '700 11px ui-monospace,Consolas,monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = '#05080a';
    ctx.strokeText('N', p.x, p.y); ctx.fillText('N', p.x, p.y);
  }

  return {
    get size() { return size; },
    setSize(next) { size = next; lastDraw = -Infinity; },
    setTurn(next) { turn = next; lastDraw = -Infinity; },
    mount(host) { if (host && canvas.parentElement !== host) host.prepend(canvas); },
    frame(time, input) {
      if (input.snapshot !== marksFrom) {
        marksFrom = input.snapshot;
        marks = resolveMinimapMarks(input.snapshot, input.localId);
        heard.ingest(input.snapshot, input.localId, input.serverNow);
      }
      if (size === 'off' || !cssSize || time - lastDraw < FRAME_MS - 2) return;
      const local = input.snapshot.players.find((q) => q.id === input.localId);
      if (!local) return;
      lastDraw = time;
      draw(time, input, local);
    },
    reset() { marks = []; marksFrom = undefined; clarity = 1; heard.clear(); },
  };
}
