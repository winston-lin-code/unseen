/**
 * Procedural canvas textures. Every surface texture is near-white with grime and structure so the
 * map's own colour (applied as vertex colour) still drives readability. Textures are cached and
 * flagged `userData.shared` so map teardown does not dispose them.
 */
import * as THREE from 'three';
import type { MapMaterial } from '../../shared/maps/types';
import type { MapTheme } from './mapMood';

export type SurfaceKind = MapMaterial | 'tile' | 'ceiling' | 'grass';

type Ctx = CanvasRenderingContext2D;
type Rng = () => number;

function seeded(seed: number): Rng {
  let state = seed >>> 0 || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function seedOf(text: string) {
  let h = 17;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) >>> 0;
  return h;
}

function canvas(width: number, height = width): [HTMLCanvasElement, Ctx] {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  return [element, element.getContext('2d')!];
}

/** Draws at wrapped offsets so blobs crossing an edge tile seamlessly. */
function wrapped(size: number, x: number, y: number, r: number, draw: (x: number, y: number) => void) {
  for (const dx of [-size, 0, size]) {
    for (const dy of [-size, 0, size]) {
      const px = x + dx, py = y + dy;
      if (px + r < 0 || px - r > size || py + r < 0 || py - r > size) continue;
      draw(px, py);
    }
  }
}

function blob(ctx: Ctx, size: number, x: number, y: number, r: number, rgb: string, alpha: number) {
  wrapped(size, x, y, r, (px, py) => {
    const g = ctx.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, `rgba(${rgb},${alpha})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(px - r, py - r, r * 2, r * 2);
  });
}

function blotches(ctx: Ctx, size: number, rand: Rng, count: number, dark: string, light: string, strength: number) {
  for (let i = 0; i < count; i++) {
    const isDark = rand() > 0.4;
    blob(ctx, size, rand() * size, rand() * size, size * (0.05 + rand() * 0.22), isDark ? dark : light, strength * (0.4 + rand() * 0.6));
  }
}

function fineNoise(ctx: Ctx, width: number, height: number, amount: number, rand: Rng) {
  const image = ctx.getImageData(0, 0, width, height);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const n = (rand() - 0.5) * amount;
    data[i] = Math.max(0, Math.min(255, data[i] + n));
    data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + n));
    data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + n));
  }
  ctx.putImageData(image, 0, 0);
}

function crack(ctx: Ctx, size: number, rand: Rng, alpha: number) {
  let x = rand() * size, y = rand() * size;
  let angle = rand() * Math.PI * 2;
  ctx.strokeStyle = `rgba(20,22,22,${alpha})`;
  ctx.lineWidth = 0.6 + rand() * 0.9;
  ctx.beginPath();
  ctx.moveTo(x, y);
  const steps = 6 + Math.floor(rand() * 10);
  for (let i = 0; i < steps; i++) {
    angle += (rand() - 0.5) * 1.1;
    x += Math.cos(angle) * (4 + rand() * 9);
    y += Math.sin(angle) * (4 + rand() * 9);
    ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drips(ctx: Ctx, size: number, rand: Rng, count: number, rgb: string, alpha: number) {
  for (let i = 0; i < count; i++) {
    const x = rand() * size;
    const length = size * (0.15 + rand() * 0.5);
    const width = 2 + rand() * 7;
    const g = ctx.createLinearGradient(0, 0, 0, length);
    g.addColorStop(0, `rgba(${rgb},${alpha})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, width, length);
  }
}

function finish(element: HTMLCanvasElement, anisotropy = 4, srgb = true) {
  const texture = new THREE.CanvasTexture(element);
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  texture.userData.shared = true;
  return texture;
}

// ---------------------------------------------------------------------------------------------
// Surfaces

function paintSurface(kind: SurfaceKind, theme: MapTheme): HTMLCanvasElement {
  const size = 256;
  const [element, ctx] = canvas(size);
  const rand = seeded(seedOf(`${theme}:${kind}`));
  const fill = (color: string) => { ctx.fillStyle = color; ctx.fillRect(0, 0, size, size); };

  switch (kind) {
    case 'concrete': {
      fill('#dcdcd6');
      blotches(ctx, size, rand, 46, '60,62,58', '255,255,250', 0.13);
      for (let i = 0; i < 5; i++) crack(ctx, size, rand, 0.32);
      for (let i = 0; i < 140; i++) { ctx.fillStyle = `rgba(30,30,28,${0.1 + rand() * 0.2})`; ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 1.5, 1 + rand() * 1.5); }
      if (theme !== 'suburb') drips(ctx, size, rand, 9, '52,48,40', 0.1);
      fineNoise(ctx, size, size, 18, rand);
      break;
    }
    case 'plaster': {
      if (theme === 'manor') {
        // Faded damask wallpaper with water damage.
        fill('#e2d6c0');
        for (let x = 0; x < size; x += 32) { ctx.fillStyle = 'rgba(120,96,70,.07)'; ctx.fillRect(x, 0, 3, size); }
        ctx.fillStyle = 'rgba(110,84,60,.13)';
        for (let row = 0; row < 4; row++) {
          for (let col = 0; col < 4; col++) {
            const cx = col * 64 + (row % 2 ? 32 : 0) + 16, cy = row * 64 + 32;
            ctx.beginPath(); ctx.ellipse(cx, cy, 9, 17, 0, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.ellipse(cx, cy - 20, 4, 5, 0, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.ellipse(cx - 12, cy + 6, 7, 3, 0.6, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.ellipse(cx + 12, cy + 6, 7, 3, -0.6, 0, Math.PI * 2); ctx.fill();
          }
        }
        blotches(ctx, size, rand, 14, '96,70,40', '255,250,236', 0.16);
        drips(ctx, size, rand, 7, '84,60,36', 0.16);
      } else if (theme === 'suburb') {
        // Painted lap siding.
        fill('#e6e3dc');
        for (let y = 0; y < size; y += 21) {
          const g = ctx.createLinearGradient(0, y, 0, y + 21);
          g.addColorStop(0, 'rgba(255,255,255,.10)');
          g.addColorStop(0.85, 'rgba(0,0,0,.05)');
          g.addColorStop(1, 'rgba(0,0,0,.28)');
          ctx.fillStyle = g; ctx.fillRect(0, y, size, 21);
        }
        blotches(ctx, size, rand, 18, '50,55,52', '255,255,255', 0.1);
        drips(ctx, size, rand, 5, '40,45,40', 0.12);
      } else {
        // Painted cinder block with a scuffed lower half.
        fill('#e0e2dc');
        ctx.strokeStyle = 'rgba(40,44,44,.16)'; ctx.lineWidth = 2;
        for (let y = 0; y <= size; y += 21) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke(); }
        for (let row = 0; row < 13; row++) {
          const offset = row % 2 ? 21 : 0;
          for (let x = offset; x <= size; x += 42) { ctx.beginPath(); ctx.moveTo(x, row * 21); ctx.lineTo(x, row * 21 + 21); ctx.stroke(); }
        }
        blotches(ctx, size, rand, 24, '58,64,60', '255,255,255', 0.12);
        drips(ctx, size, rand, 10, '60,52,40', 0.14);
      }
      fineNoise(ctx, size, size, 12, rand);
      break;
    }
    case 'wood': {
      fill('#d9cbb6');
      const plank = 32;
      for (let y = 0; y < size; y += plank) {
        const tone = 0.82 + rand() * 0.3;
        ctx.fillStyle = `rgba(${Math.round(120 * tone)},${Math.round(90 * tone)},${Math.round(60 * tone)},${0.08 + rand() * 0.1})`;
        ctx.fillRect(0, y, size, plank);
        ctx.fillStyle = 'rgba(30,20,12,.45)'; ctx.fillRect(0, y, size, 1.5);
        const seam = rand() * size;
        ctx.fillRect(seam, y, 1.5, plank);
        for (let g = 0; g < 7; g++) {
          const gy = y + 3 + rand() * (plank - 6);
          ctx.strokeStyle = `rgba(70,46,26,${0.08 + rand() * 0.12})`; ctx.lineWidth = 0.7 + rand();
          ctx.beginPath(); ctx.moveTo(0, gy);
          for (let x = 0; x <= size; x += 16) ctx.lineTo(x, gy + Math.sin(x * 0.03 + g * 2 + y) * 1.6);
          ctx.stroke();
        }
        if (rand() > 0.55) {
          const kx = rand() * size, ky = y + plank / 2;
          ctx.fillStyle = 'rgba(60,36,18,.35)'; ctx.beginPath(); ctx.ellipse(kx, ky, 4 + rand() * 4, 2.2, 0, 0, Math.PI * 2); ctx.fill();
        }
      }
      blotches(ctx, size, rand, 14, '40,28,16', '255,240,220', 0.12);
      fineNoise(ctx, size, size, 10, rand);
      break;
    }
    case 'metal': {
      fill('#d2d6d6');
      for (let y = 0; y < size; y += 2) { ctx.fillStyle = `rgba(${rand() > 0.5 ? '255,255,255' : '0,0,0'},${rand() * 0.05})`; ctx.fillRect(0, y, size, 1); }
      ctx.strokeStyle = 'rgba(20,26,28,.38)'; ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, 126, 126); ctx.strokeRect(129, 1, 126, 126); ctx.strokeRect(1, 129, 126, 126); ctx.strokeRect(129, 129, 126, 126);
      ctx.fillStyle = 'rgba(25,30,32,.5)';
      for (let px = 0; px < 2; px++) for (let py = 0; py < 2; py++) {
        for (const [ox, oy] of [[8, 8], [120, 8], [8, 120], [120, 120]]) { ctx.beginPath(); ctx.arc(px * 128 + ox, py * 128 + oy, 2, 0, Math.PI * 2); ctx.fill(); }
      }
      for (let i = 0; i < 26; i++) {
        const x = rand() * size, y = rand() * size;
        ctx.strokeStyle = `rgba(255,255,255,${0.08 + rand() * 0.12})`; ctx.lineWidth = 0.6;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (rand() - 0.5) * 40, y + (rand() - 0.5) * 12); ctx.stroke();
      }
      blotches(ctx, size, rand, 10, '120,62,28', '255,255,255', 0.16);
      drips(ctx, size, rand, 6, '110,56,24', 0.14);
      fineNoise(ctx, size, size, 10, rand);
      break;
    }
    case 'glass': {
      fill('#bfc8cc');
      const g = ctx.createLinearGradient(0, 0, size, size);
      g.addColorStop(0, 'rgba(255,255,255,.35)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(255,255,255,.18)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
      blotches(ctx, size, rand, 20, '60,66,66', '255,255,255', 0.2);
      break;
    }
    case 'asphalt': {
      fill('#c4c4c2');
      blotches(ctx, size, rand, 30, '30,30,30', '240,240,236', 0.12);
      for (let i = 0; i < 900; i++) { const v = rand() > 0.5 ? 255 : 0; ctx.fillStyle = `rgba(${v},${v},${v},${0.06 + rand() * 0.14})`; ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 1.6, 1 + rand() * 1.6); }
      for (let i = 0; i < 7; i++) crack(ctx, size, rand, 0.42);
      blob(ctx, size, rand() * size, rand() * size, 40, '12,12,14', 0.25);
      fineNoise(ctx, size, size, 30, rand);
      break;
    }
    case 'vegetation':
    case 'grass': {
      fill('#c9d1bd');
      for (let i = 0; i < (kind === 'grass' ? 1400 : 700); i++) {
        const l = 120 + Math.floor(rand() * 135);
        ctx.fillStyle = `rgba(${l - 20},${l},${l - 40},${0.18 + rand() * 0.3})`;
        const x = rand() * size, y = rand() * size;
        if (kind === 'grass') ctx.fillRect(x, y, 1, 3 + rand() * 5);
        else { ctx.beginPath(); ctx.ellipse(x, y, 2 + rand() * 4, 1.4 + rand() * 2.5, rand() * Math.PI, 0, Math.PI * 2); ctx.fill(); }
      }
      blotches(ctx, size, rand, 20, '20,30,16', '240,250,220', 0.22);
      fineNoise(ctx, size, size, 18, rand);
      break;
    }
    case 'brick': {
      fill('#cfc6be');
      const bw = 42, bh = 21;
      for (let row = 0; row < Math.ceil(size / bh); row++) {
        const offset = row % 2 ? bw / 2 : 0;
        for (let x = -bw; x < size + bw; x += bw) {
          const tone = 0.8 + rand() * 0.4;
          ctx.fillStyle = `rgb(${Math.round(222 * tone)},${Math.round(206 * tone)},${Math.round(196 * tone)})`;
          ctx.fillRect(x + offset + 1.5, row * bh + 1.5, bw - 3, bh - 3);
        }
      }
      blotches(ctx, size, rand, 20, '40,30,26', '255,240,230', 0.14);
      drips(ctx, size, rand, 6, '30,26,20', 0.14);
      fineNoise(ctx, size, size, 16, rand);
      break;
    }
    case 'tile': {
      fill('#cfd1cb');
      const tile = 51.2;
      for (let ty = 0; ty < 5; ty++) for (let tx = 0; tx < 5; tx++) {
        const tone = 0.9 + rand() * 0.16;
        ctx.fillStyle = `rgb(${Math.round(226 * tone)},${Math.round(228 * tone)},${Math.round(220 * tone)})`;
        ctx.fillRect(tx * tile + 1.5, ty * tile + 1.5, tile - 3, tile - 3);
      }
      ctx.strokeStyle = 'rgba(40,42,38,.5)'; ctx.lineWidth = 1.5;
      for (let i = 0; i <= 5; i++) {
        ctx.beginPath(); ctx.moveTo(i * tile, 0); ctx.lineTo(i * tile, size); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i * tile); ctx.lineTo(size, i * tile); ctx.stroke();
      }
      blotches(ctx, size, rand, 30, '58,56,46', '255,255,250', 0.14);
      for (let i = 0; i < 18; i++) {
        const x = rand() * size, y = rand() * size;
        ctx.strokeStyle = `rgba(20,20,20,${0.08 + rand() * 0.12})`; ctx.lineWidth = 1 + rand() * 2;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 10, y + rand() * 8, x + 18 + rand() * 20, y + (rand() - 0.5) * 10); ctx.stroke();
      }
      fineNoise(ctx, size, size, 12, rand);
      break;
    }
    case 'ceiling': {
      if (theme === 'manor') {
        fill('#cbbfae');
        for (let x = 0; x < size; x += 64) { ctx.fillStyle = 'rgba(40,28,18,.5)'; ctx.fillRect(x, 0, 12, size); }
        blotches(ctx, size, rand, 16, '50,36,24', '255,240,220', 0.18);
      } else {
        fill('#d4d4cc');
        for (let i = 0; i < 1200; i++) { ctx.fillStyle = `rgba(40,40,36,${rand() * 0.18})`; ctx.fillRect(rand() * size, rand() * size, 1, 1); }
        ctx.strokeStyle = 'rgba(30,30,28,.45)'; ctx.lineWidth = 3;
        for (let i = 0; i <= 2; i++) {
          ctx.beginPath(); ctx.moveTo(i * 128, 0); ctx.lineTo(i * 128, size); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(0, i * 128); ctx.lineTo(size, i * 128); ctx.stroke();
        }
        blob(ctx, size, 70 + rand() * 40, 70 + rand() * 40, 44, '96,76,40', 0.3);
        blob(ctx, size, 190, 180, 30, '96,76,40', 0.22);
      }
      fineNoise(ctx, size, size, 12, rand);
      break;
    }
  }
  return element;
}

// ---------------------------------------------------------------------------------------------
// Library

export class TextureLibrary {
  private surfaces = new Map<string, THREE.CanvasTexture>();
  private specials = new Map<string, THREE.Texture>();

  surface(kind: SurfaceKind, theme: MapTheme) {
    // Brick, metal etc. read the same in every theme; only plaster/concrete/ceiling are themed.
    const themed = kind === 'plaster' || kind === 'ceiling' || kind === 'concrete';
    const key = themed ? `${theme}:${kind}` : kind;
    let texture = this.surfaces.get(key);
    if (!texture) {
      texture = finish(paintSurface(kind, theme), kind === 'tile' || kind === 'wood' || kind === 'asphalt' || kind === 'grass' ? 8 : 4);
      this.surfaces.set(key, texture);
    }
    return texture;
  }

  private special<T extends THREE.Texture>(key: string, make: () => T): T {
    let texture = this.specials.get(key) as T | undefined;
    if (!texture) {
      texture = make();
      texture.userData.shared = true;
      this.specials.set(key, texture);
    }
    return texture;
  }

  /** Soft radial glow for halos and sprites. */
  /** A full moon with its seas, for a sky where it hangs low and large. */
  moon() {
    return this.special('moon', () => {
      const [element, ctx] = canvas(256);
      ctx.beginPath(); ctx.arc(128, 128, 122, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = '#e9ecf4'; ctx.fillRect(0, 0, 256, 256);
      const rand = seeded(1031);
      for (const [x, y, r] of [[92, 84, 40], [140, 72, 30], [168, 104, 26], [70, 130, 34], [108, 152, 22], [176, 150, 15]]) for (let i = 0; i < 9; i++) blob(ctx, 256, x + (rand() - 0.5) * r, y + (rand() - 0.5) * r, r * (0.5 + rand() * 0.5), '96,108,142', 0.16);
      for (let i = 0; i < 26; i++) blob(ctx, 256, rand() * 256, rand() * 256, 3 + rand() * 9, rand() > 0.5 ? '250,250,255' : '130,140,170', 0.35);
      const texture = new THREE.CanvasTexture(element);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    });
  }

  glow() {
    return this.special('glow', () => {
      const [element, ctx] = canvas(128);
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.18, 'rgba(255,255,255,.55)');
      g.addColorStop(0.45, 'rgba(255,255,255,.14)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
      const texture = new THREE.CanvasTexture(element);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    });
  }

  /** Flashlight projection cookie: hot centre, a faint reflector ring, smudged lens. */
  flashlightCookie() {
    return this.special('cookie', () => {
      const size = 256;
      const [element, ctx] = canvas(size);
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, size, size);
      const c = size / 2;
      const g = ctx.createRadialGradient(c, c, 0, c, c, c);
      g.addColorStop(0, 'rgb(255,255,255)');
      // Hot core into a broad soft spill. (A bright outer ring read as a soap bubble on far walls.)
      g.addColorStop(0.14, 'rgb(240,240,240)');
      g.addColorStop(0.34, 'rgb(176,176,176)');
      g.addColorStop(0.55, 'rgb(122,122,122)');
      g.addColorStop(0.74, 'rgb(66,66,66)');
      g.addColorStop(0.92, 'rgb(16,16,16)');
      g.addColorStop(1, 'rgb(0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
      const rand = seeded(91);
      for (let i = 0; i < 18; i++) blob(ctx, 100000, c + (rand() - 0.5) * 140, c + (rand() - 0.5) * 140, 8 + rand() * 24, '0,0,0', 0.18);
      const texture = new THREE.CanvasTexture(element);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    });
  }

  /** Irregular grime blot (white RGB, shape in alpha); tinted per instance. */
  stain() {
    return this.special('stain', () => {
      const size = 128;
      const [element, ctx] = canvas(size);
      const rand = seeded(1234);
      for (let i = 0; i < 26; i++) {
        const angle = rand() * Math.PI * 2, dist = rand() * 34;
        blob(ctx, 100000, 64 + Math.cos(angle) * dist, 64 + Math.sin(angle) * dist, 10 + rand() * 22, '255,255,255', 0.35);
      }
      for (let i = 0; i < 30; i++) {
        const angle = rand() * Math.PI * 2, dist = 30 + rand() * 26;
        blob(ctx, 100000, 64 + Math.cos(angle) * dist, 64 + Math.sin(angle) * dist, 2 + rand() * 4, '255,255,255', 0.6);
      }
      const texture = new THREE.CanvasTexture(element);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    });
  }

  /** Tileable normal map used for the Unseen's heat-haze refraction. */
  hazeNormal() {
    return this.special('hazeNormal', () => {
      const size = 128;
      const [element, ctx] = canvas(size);
      ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, size, size);
      const rand = seeded(777);
      for (let i = 0; i < 70; i++) {
        const light = rand() > 0.5;
        blob(ctx, size, rand() * size, rand() * size, 6 + rand() * 22, light ? '255,255,255' : '0,0,0', 0.25);
      }
      const height = ctx.getImageData(0, 0, size, size).data;
      const out = ctx.createImageData(size, size);
      const h = (x: number, y: number) => height[(((y + size) % size) * size + ((x + size) % size)) * 4] / 255;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const dx = (h(x + 1, y) - h(x - 1, y)) * 3;
        const dy = (h(x, y + 1) - h(x, y - 1)) * 3;
        const len = Math.hypot(dx, dy, 1);
        const i = (y * size + x) * 4;
        out.data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
        out.data[i + 1] = ((-dy / len) * 0.5 + 0.5) * 255;
        out.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
        out.data[i + 3] = 255;
      }
      ctx.putImageData(out, 0, 0);
      const texture = new THREE.CanvasTexture(element);
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      return texture;
    });
  }

  /** Transparent centre, opaque edges: used for the in-world damage / flash overlay. */
  edgeVignette() {
    return this.special('edgeVignette', () => {
      const [element, ctx] = canvas(256);
      const g = ctx.createRadialGradient(128, 128, 40, 128, 128, 182);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.55, 'rgba(255,255,255,.25)');
      g.addColorStop(1, 'rgba(255,255,255,1)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
      const texture = new THREE.CanvasTexture(element);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    });
  }

  /** Slatted wooden crate face. */
  crate() {
    return this.special('crate', () => {
      const [element, ctx] = canvas(128);
      ctx.fillStyle = '#c9b28d'; ctx.fillRect(0, 0, 128, 128);
      const rand = seeded(55);
      for (let y = 0; y < 128; y += 21) { ctx.fillStyle = 'rgba(60,40,20,.5)'; ctx.fillRect(0, y, 128, 2); }
      ctx.strokeStyle = '#6e5232'; ctx.lineWidth = 12; ctx.strokeRect(6, 6, 116, 116);
      ctx.lineWidth = 10; ctx.beginPath(); ctx.moveTo(10, 118); ctx.lineTo(118, 10); ctx.stroke();
      ctx.fillStyle = 'rgba(30,24,16,.8)';
      for (const [x, y] of [[8, 8], [120, 8], [8, 120], [120, 120]]) { ctx.beginPath(); ctx.arc(x, y, 2.2, 0, Math.PI * 2); ctx.fill(); }
      blotches(ctx, 128, rand, 10, '40,26,14', '255,240,210', 0.2);
      fineNoise(ctx, 128, 128, 16, rand);
      const texture = new THREE.CanvasTexture(element);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      return texture;
    });
  }

  /** Hazard stripes for barriers. */
  hazard() {
    return this.special('hazard', () => {
      const [element, ctx] = canvas(128, 64);
      ctx.fillStyle = '#d8b23a'; ctx.fillRect(0, 0, 128, 64);
      ctx.fillStyle = '#1b1b1a';
      for (let x = -64; x < 160; x += 32) { ctx.beginPath(); ctx.moveTo(x, 64); ctx.lineTo(x + 16, 64); ctx.lineTo(x + 48, 0); ctx.lineTo(x + 32, 0); ctx.closePath(); ctx.fill(); }
      const rand = seeded(8);
      blotches(ctx, 128, rand, 12, '30,26,20', '255,255,255', 0.22);
      fineNoise(ctx, 128, 64, 20, rand);
      const texture = new THREE.CanvasTexture(element);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    });
  }

  /** A murky period portrait: dim ground, a darker bust, and two faint pale eyes. */
  portrait(seed: number) {
    const variant = seed % 3;
    return this.special(`portrait-${variant}`, () => {
      const [element, ctx] = canvas(128, 160);
      const rand = seeded(300 + variant);
      const g = ctx.createRadialGradient(64, 60, 10, 64, 80, 110);
      g.addColorStop(0, ['#5b4a36', '#3e4a44', '#4e3a3a'][variant]);
      g.addColorStop(1, '#120e0b');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 160);
      ctx.fillStyle = 'rgba(10,8,7,.86)';
      ctx.beginPath(); ctx.ellipse(64, 62, 21, 27, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(64, 150, 52, 54, 0, Math.PI, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(214,200,170,.55)';
      ctx.beginPath(); ctx.arc(56, 60, 1.8, 0, Math.PI * 2); ctx.arc(72, 60, 1.8, 0, Math.PI * 2); ctx.fill();
      blotches(ctx, 128, rand, 12, '0,0,0', '200,180,140', 0.18);
      fineNoise(ctx, 128, 160, 14, rand);
      const texture = new THREE.CanvasTexture(element);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    });
  }

  /** Night-sky gradient with sparse stars (equirectangular-ish for a dome's UVs). */
  sky(top: number, horizon: number) {
    return this.special(`sky-${top}-${horizon}`, () => {
      // The dome is 125 m out: anything coarser turns each star into a grey smear.
      const W = 2048, H = 1024;
      const [element, ctx] = canvas(W, H);
      const g = ctx.createLinearGradient(0, 0, 0, H);
      const topColor = new THREE.Color(top).getStyle(THREE.SRGBColorSpace);
      const horizonColor = new THREE.Color(horizon).getStyle(THREE.SRGBColorSpace);
      g.addColorStop(0, topColor);
      g.addColorStop(0.34, topColor);
      g.addColorStop(0.5, horizonColor);
      g.addColorStop(1, horizonColor);
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      const rand = seeded(4242);
      for (let i = 0; i < 900; i++) {
        const y = rand() * H * 0.46;
        const bright = rand();
        // Rows near the pole wrap a smaller circle, so stars are drawn wider there to stay round.
        const stretch = Math.min(6, 1 / Math.max(0.16, Math.sin(Math.PI * y / H)));
        const size = bright > 0.97 ? 2 : 1;
        ctx.fillStyle = `rgba(214,224,255,${(0.12 + bright * bright * 0.8) * (1 - y / (H * 0.5))})`;
        ctx.fillRect(rand() * W, y, size * stretch, size);
      }
      // Torn cloud lit faintly from behind, in long banks that hide parts of the starfield.
      ctx.save();
      ctx.scale(1, 0.3);
      for (let bank = 0; bank < 15; bank++) {
        const cx = rand() * W, cy = H * (0.16 + rand() * 0.29) / 0.3, length = 160 + rand() * 380;
        for (let i = 0; i < 46; i++) {
          const u = rand() * 2 - 1;
          const shade = rand() > 0.4 ? '13,17,30' : '44,54,80';
          blob(ctx, W, cx + u * length, cy + (rand() - 0.5) * 190 * (1 - u * u), 24 + rand() * 70 * (1.1 - Math.abs(u)), shade, 0.17);
        }
      }
      ctx.restore();
      const texture = new THREE.CanvasTexture(element);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    });
  }

  /** Patterned carpet: our own hotel weave, or the confetti of a 1980s arcade. Multiplies the floor colour. */
  carpet(style: 'arcade' | 'hotel' | 'office' | 'ferry') {
    return this.special(`carpet:${style}`, () => {
      const size = 256;
      const [element, ctx] = canvas(size);
      const rand = seeded(seedOf(style));
      if (style === 'hotel') {
        ctx.fillStyle = '#e8d6c4'; ctx.fillRect(0, 0, size, size);
        // Peacock fans: overlapping scallops in staggered rows, each with a dark eye that seems to look back.
        const w = size / 2, h = size / 4;
        for (let r = -1; r <= 6; r++) for (let c = -1; c <= 2; c++) {
          const x = (c + (r % 2 ? 0.5 : 0)) * w + w / 2, y = r * h + h * 0.6;
          for (const [k, tint] of [[1, '#2c1c22'], [0.92, '#7e4a3c'], [0.72, '#ffe2a8'], [0.64, '#4c5a52'], [0.42, '#e8b070'], [0.32, '#2a1a1c'], [0.12, '#ffe2a8']] as const) {
            ctx.fillStyle = tint; ctx.beginPath(); ctx.arc(x, y, (w / 2) * k, 0, Math.PI * 2); ctx.fill();
          }
        }
      } else if (style === 'office') {
        // Carpet tiles laid quarter-turned: the pile catches the light two ways.
        const t = size / 4;
        for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
          const odd = (r + c) % 2; ctx.fillStyle = odd ? '#c6cacc' : '#b4b8bc'; ctx.fillRect(c * t, r * t, t, t); ctx.fillStyle = 'rgba(40,46,54,.22)';
          for (let i = 0; i < t; i += 4) if (odd) ctx.fillRect(c * t + i, r * t, 1, t); else ctx.fillRect(c * t, r * t + i, t, 1);
          ctx.fillStyle = 'rgba(20,24,30,.4)'; ctx.fillRect(c * t, r * t, t, 1); ctx.fillRect(c * t, r * t, 1, t);
        }
      } else if (style === 'ferry') {
        // Ropes crossing in diamonds, a small compass star wherever they knot.
        ctx.fillStyle = '#b4a89c'; ctx.fillRect(0, 0, size, size);
        const w = size / 4;
        for (const [width, tint] of [[9, '#5a4a48'], [4, '#f0dcae']] as const) { ctx.lineWidth = width; ctx.strokeStyle = tint; for (let i = -4; i <= 8; i++) for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(i * w, 0); ctx.lineTo(i * w + s * size, size); ctx.stroke(); } }
        for (let r = 0; r <= 4; r++) for (let c = 0; c <= 4; c++) for (const [reach, tint] of [[15, '#4a3c3e'], [11, '#ffe8b8']] as const) {
          ctx.fillStyle = tint; ctx.beginPath(); for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2, d = i % 2 ? reach * 0.36 : i % 4 ? reach * 0.62 : reach; ctx.lineTo(c * w + Math.cos(a) * d, r * w + Math.sin(a) * d); } ctx.fill();
        }
      } else {
        ctx.fillStyle = '#8a82a8'; ctx.fillRect(0, 0, size, size);
        const inks = ['#ffffff', '#ff9ad8', '#8af4ff', '#fff08a', '#b0ff9a'];
        for (let i = 0; i < 46; i++) {
          const x = rand() * size, y = rand() * size, a = rand() * Math.PI, ink = inks[i % 5], shape = i % 3;
          wrapped(size, x, y, 22, (px, py) => {
            ctx.save(); ctx.translate(px, py); ctx.rotate(a); ctx.strokeStyle = ctx.fillStyle = ink; ctx.lineWidth = 3.5;
            if (shape === 0) { ctx.beginPath(); ctx.moveTo(-14, 0); ctx.lineTo(-7, -7); ctx.lineTo(0, 0); ctx.lineTo(7, -7); ctx.lineTo(14, 0); ctx.stroke(); }
            else if (shape === 1) { ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.stroke(); }
            else { ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(8, 7); ctx.lineTo(-8, 7); ctx.closePath(); ctx.fill(); }
            ctx.restore();
          });
        }
      }
      blotches(ctx, size, rand, 14, '30,20,16', '255,240,220', 0.2);
      fineNoise(ctx, size, size, 26, rand);
      return finish(element, 8);
    });
  }

  /** Soft thin ring (sound-sight ripples). White RGB, shape in alpha. */
  ring() {
    return this.special('ring', () => {
      const [element, ctx] = canvas(128);
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.62, 'rgba(255,255,255,0)');
      g.addColorStop(0.8, 'rgba(255,255,255,.9)');
      g.addColorStop(0.86, 'rgba(255,255,255,.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
      const texture = new THREE.CanvasTexture(element);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    });
  }

  /** Four-pointed muzzle flash star with a hot core. */
  muzzleFlash() {
    return this.special('muzzle', () => {
      const [element, ctx] = canvas(128);
      ctx.translate(64, 64);
      for (let i = 0; i < 6; i++) {
        ctx.rotate(Math.PI / 3 + (i % 2) * 0.2);
        const g = ctx.createLinearGradient(0, 0, 60 - (i % 2) * 22, 0);
        g.addColorStop(0, 'rgba(255,255,255,1)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(60 - (i % 2) * 22, 0); ctx.lineTo(0, 7); ctx.fill();
      }
      const core = ctx.createRadialGradient(0, 0, 0, 0, 0, 30);
      core.addColorStop(0, 'rgba(255,255,255,1)'); core.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = core; ctx.fillRect(-64, -64, 128, 128);
      const texture = new THREE.CanvasTexture(element);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    });
  }

  /** Bullet hole: dark pit, cracked rim and a pale chipped halo (alpha shaped). */
  bulletHole() {
    return this.special('bulletHole', () => {
      const size = 64;
      const [element, ctx] = canvas(size);
      const rand = seeded(777);
      const halo = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
      halo.addColorStop(0, 'rgba(150,140,128,.7)'); halo.addColorStop(1, 'rgba(150,140,128,0)');
      ctx.fillStyle = halo; ctx.fillRect(0, 0, size, size);
      ctx.strokeStyle = 'rgba(20,18,16,.55)'; ctx.lineWidth = 1;
      for (let i = 0; i < 7; i++) {
        const a = rand() * Math.PI * 2, l = 10 + rand() * 16;
        ctx.beginPath(); ctx.moveTo(32, 32); ctx.lineTo(32 + Math.cos(a) * l, 32 + Math.sin(a) * l); ctx.stroke();
      }
      const pit = ctx.createRadialGradient(32, 32, 0, 32, 32, 8);
      pit.addColorStop(0, 'rgba(6,5,5,1)'); pit.addColorStop(0.7, 'rgba(14,12,11,.95)'); pit.addColorStop(1, 'rgba(14,12,11,0)');
      ctx.fillStyle = pit; ctx.fillRect(0, 0, size, size);
      const texture = new THREE.CanvasTexture(element);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    });
  }

  /** Blood on a floor: one uneven pool with drops thrown out around it. Dark, and darker where it is deep. */
  bloodSplash() {
    return this.special('bloodSplash', () => {
      const size = 256, [element, ctx] = canvas(size), rand = seeded(6161);
      ctx.translate(size / 2, size / 2);
      const pool = (radius: number, colour: string) => {
        ctx.beginPath();
        for (let i = 0; i <= 72; i++) {
          const a = i / 72 * Math.PI * 2;
          const r = radius * (1 + 0.13 * Math.sin(a * 3 + 1.1) + 0.09 * Math.sin(a * 5 + 4) + 0.05 * Math.sin(a * 11 + 2));
          ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.fillStyle = colour; ctx.fill();
      };
      pool(62, 'rgba(92,8,8,.8)'); pool(58, 'rgba(74,5,6,.92)'); pool(40, 'rgba(50,3,4,.75)');
      for (let i = 0; i < 46; i++) {
        const a = rand() * Math.PI * 2, d = 62 + rand() ** 1.7 * 58, r = (1 + rand() * 5.5) * (1.25 - d / 160);
        ctx.save();
        ctx.rotate(a); ctx.translate(d, 0); ctx.scale(1 + rand() * 1.6, 1);
        ctx.fillStyle = `rgba(${74 + rand() * 20 | 0},6,7,${0.75 + rand() * 0.2})`;
        ctx.beginPath(); ctx.arc(0, 0, Math.max(0.8, r), 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      return this.stainTexture(element);
    });
  }

  /** Blood on a wall: a burst of drops high up, the heavy ones running down. */
  bloodRuns() {
    return this.special('bloodRuns', () => {
      const size = 256, [element, ctx] = canvas(size), rand = seeded(8088);
      for (let i = 0; i < 90; i++) {
        const a = rand() * Math.PI * 2, d = rand() ** 1.5 * 78, r = 1 + rand() * (d < 30 ? 13 : 5);
        ctx.fillStyle = `rgba(${66 + rand() * 26 | 0},6,7,${0.7 + rand() * 0.25})`;
        ctx.beginPath(); ctx.ellipse(128 + Math.cos(a) * d * 1.1, 88 + Math.sin(a) * d * 0.85, r, r * (0.8 + rand() * 0.6), a, 0, Math.PI * 2); ctx.fill();
      }
      ctx.lineCap = 'round';
      for (let i = 0; i < 9; i++) {
        const x = 128 + (rand() - 0.5) * 92, y = 84 + rand() * 22, l = 30 + rand() ** 1.5 * 105, w = 2 + rand() * 3;
        const g = ctx.createLinearGradient(0, y, 0, y + l);
        g.addColorStop(0, 'rgba(78,6,7,.9)'); g.addColorStop(1, 'rgba(60,4,5,.55)');
        ctx.strokeStyle = g; ctx.lineWidth = w;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + (rand() - 0.5) * 5, y + l / 2, x + (rand() - 0.5) * 4, y + l); ctx.stroke();
        ctx.fillStyle = 'rgba(64,4,5,.85)'; ctx.beginPath(); ctx.arc(x, y + l, w * 0.85, 0, Math.PI * 2); ctx.fill();
      }
      return this.stainTexture(element);
    });
  }

  private stainTexture(element: HTMLCanvasElement) {
    const texture = new THREE.CanvasTexture(element);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
  }

  /** Aged mirror glass: dark silvering with foxing spots and a tarnished, flaking edge. */
  agedGlass() {
    return this.special('agedGlass', () => {
      const size = 256;
      const [element, ctx] = canvas(size);
      const rand = seeded(4242);
      const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.1, size / 2, size / 2, size * 0.72);
      g.addColorStop(0, '#9aa3a6'); g.addColorStop(0.7, '#6f7779'); g.addColorStop(1, '#2c2a26');
      ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
      for (let i = 0; i < 70; i++) blob(ctx, 100000, rand() * size, rand() * size, 2 + rand() * 9, '58,48,36', 0.35);
      for (let i = 0; i < 16; i++) {
        const edge = rand() < 0.5;
        const x = edge ? (rand() < 0.5 ? rand() * 24 : size - rand() * 24) : rand() * size;
        const y = edge ? rand() * size : (rand() < 0.5 ? rand() * 24 : size - rand() * 24);
        blob(ctx, 100000, x, y, 8 + rand() * 20, '30,26,20', 0.55);
      }
      ctx.strokeStyle = 'rgba(220,225,226,.08)'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(size * 0.15, size * 0.95); ctx.lineTo(size * 0.6, 0); ctx.stroke();
      fineNoise(ctx, size, size, 10, rand);
      const texture = new THREE.CanvasTexture(element);
      texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    });
  }

  /** Player name tag. Not cached. */
  nameTag(name: string, accent: string, down: boolean) {
    const [element, ctx] = canvas(256, 64);
    ctx.font = 'bold 30px system-ui, "Segoe UI", sans-serif';
    const label = down ? `${name} · DOWN` : name;
    const width = Math.min(248, ctx.measureText(label).width + 34);
    const x = 128 - width / 2;
    ctx.fillStyle = 'rgba(6,8,10,.72)';
    ctx.beginPath(); ctx.roundRect(x, 10, width, 44, 12); ctx.fill();
    ctx.fillStyle = down ? '#d2444f' : accent; ctx.fillRect(x + 10, 24, 5, 16);
    ctx.fillStyle = down ? '#ffb3ba' : '#f2f4f2';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, 128 + 6, 33, 220);
    const texture = new THREE.CanvasTexture(element);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    return texture;
  }
}
