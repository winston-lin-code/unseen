/**
 * Instant-camera polaroids. Renders the scene from the photographer's eye into a small offscreen
 * target, with the Unseen drawn FULLY visible (solid dark silhouette, pale eyes) when the server
 * says it was caught, then develops it on a 2D canvas: tone, warm cast, flash falloff, film grain
 * and the white instant-film border. One-off per photo (≤ one every few seconds), so the GPU
 * read-back stall is acceptable; the render target is reused.
 */
import * as THREE from 'three';
import type { PhotoEvent } from '../../shared/wave3';
import { unseenSilhouetteGeometry } from './mirrors';
import { flashFalloff, POLAROID, polaroidSubjectPosition } from './wave3Math';

export interface PolaroidHooks {
  /** Hide things that must not appear (viewmodels, overlays, sound-sight, the shimmer Unseen). Returns a restore function. */
  prepare(): () => void;
  /** Light the flash at the lens for this render. Returns a restore function. */
  flash(position: THREE.Vector3): () => void;
}

/** Polaroid frame layout (px). */
export const POLAROID_FRAME = { side: 18, top: 18, bottom: 64 };

export class PolaroidRenderer {
  private target?: THREE.WebGLRenderTarget;
  private readonly camera = new THREE.PerspectiveCamera(POLAROID.fov, POLAROID.width / POLAROID.height, POLAROID.near, POLAROID.far);
  private readonly subject = new THREE.Group();
  private readonly bodyMaterial = new THREE.MeshStandardMaterial({ color: 0x0b0a0c, roughness: 0.85, metalness: 0 });
  private readonly eyeMaterial = new THREE.MeshBasicMaterial({ color: 0xe8ead8, fog: false });
  private pixels?: Uint8Array;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    const { body, eyes } = unseenSilhouetteGeometry();
    this.subject.add(new THREE.Mesh(body, this.bodyMaterial), new THREE.Mesh(eyes, this.eyeMaterial));
    this.subject.visible = false;
  }

  /** Render and develop. Returns a canvas (360 x 322 with the instant-film border). */
  render(scene: THREE.Scene, photo: PhotoEvent, hooks: PolaroidHooks): HTMLCanvasElement {
    const { width, height } = POLAROID;
    if (!this.target) {
      this.target = new THREE.WebGLRenderTarget(width, height, { type: THREE.UnsignedByteType, depthBuffer: true });
      this.target.texture.name = 'Unseen.polaroid';
      this.pixels = new Uint8Array(width * height * 4);
    }
    const cam = this.camera;
    cam.position.set(photo.position.x, photo.position.y, photo.position.z);
    cam.rotation.set(Math.max(-1.45, Math.min(1.45, photo.pitch)), photo.yaw, 0, 'YXZ');
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();

    const subjectAt = photo.caught ? polaroidSubjectPosition(photo) : undefined;
    if (subjectAt) {
      this.subject.position.set(subjectAt.x, subjectAt.y, subjectAt.z);
      // Caught mid-motion, turned toward the lens.
      this.subject.rotation.set(0, Math.atan2(-(photo.position.x - subjectAt.x), -(photo.position.z - subjectAt.z)), 0);
      this.subject.visible = true;
      scene.add(this.subject);
    }
    const restore = hooks.prepare();
    const unflash = hooks.flash(cam.position);
    const previousTarget = this.renderer.getRenderTarget();
    try {
      this.renderer.setRenderTarget(this.target);
      this.renderer.clear();
      this.renderer.render(scene, cam);
      this.renderer.readRenderTargetPixels(this.target, 0, 0, width, height, this.pixels!);
    } finally {
      this.renderer.setRenderTarget(previousTarget);
      unflash();
      restore();
      this.subject.visible = false;
      this.subject.removeFromParent();
    }
    return develop(this.pixels!, width, height, photo);
  }

  dispose() {
    this.target?.dispose();
    this.bodyMaterial.dispose();
    this.eyeMaterial.dispose();
  }
}

function seeded(seed: number) {
  let state = seed >>> 0 || 1;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x100000000; };
}

const EXPOSURE = 1.9;
/** Linear light -> film tone (exponential shoulder, then gamma), tabulated: developing ran three pow and three exp per pixel. */
const TONE_STEPS = 4096;
let tone: Float32Array | undefined;
/** Flash falloff per pixel of the (fixed-size) frame. */
let falloff: Float32Array | undefined;

function developTables(width: number, height: number) {
  if (!tone) {
    tone = new Float32Array(TONE_STEPS + 1);
    // Indexed by the square root of the light, which spends the steps on the shadows.
    for (let i = 0; i <= TONE_STEPS; i++) tone[i] = Math.pow(1 - Math.exp(-((i / TONE_STEPS) ** 2) * EXPOSURE), 1 / 2.2);
  }
  if (!falloff || falloff.length !== width * height) {
    falloff = new Float32Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) falloff[y * width + x] = Math.sqrt(Math.min(1, flashFalloff(x / width, y / height)) / 255) * TONE_STEPS;
  }
  return { tone, falloff };
}

const ROOT = Float32Array.from({ length: 256 }, (_, i) => Math.sqrt(i));

/** Develop raw linear pixels into an instant photo on a canvas. */
function develop(pixels: Uint8Array, width: number, height: number, photo: PhotoEvent): HTMLCanvasElement {
  const { side, top, bottom } = POLAROID_FRAME;
  const element = document.createElement('canvas');
  element.width = width + side * 2;
  element.height = height + top + bottom;
  // Kept on the CPU: the HUD encodes it to a JPEG straight away, which would read a GPU canvas back.
  const ctx = element.getContext('2d', { willReadFrequently: true })!;
  // Instant-film border: warm off-white with a faint texture.
  ctx.fillStyle = '#ece6d8';
  ctx.fillRect(0, 0, element.width, element.height);
  let seed = 7;
  for (let i = 0; i < photo.id.length; i++) seed = (Math.imul(seed, 31) + photo.id.charCodeAt(i)) >>> 0;
  const rand = seeded(seed);
  for (let i = 0; i < 600; i++) {
    ctx.fillStyle = `rgba(120,110,90,${rand() * 0.05})`;
    ctx.fillRect(rand() * element.width, rand() * element.height, 1 + rand() * 2, 1);
  }
  const image = ctx.createImageData(width, height);
  const out = image.data;
  const tables = developTables(width, height);
  for (let y = 0; y < height; y++) {
    // GL rows are bottom-up.
    const src = (height - 1 - y) * width * 4;
    for (let x = 0; x < width; x++) {
      const i = src + x * 4;
      const o = (y * width + x) * 4;
      const fall = tables.falloff[y * width + x];
      let r = tables.tone[(ROOT[pixels[i]] * fall + 0.5) | 0], g = tables.tone[(ROOT[pixels[i + 1]] * fall + 0.5) | 0], b = tables.tone[(ROOT[pixels[i + 2]] * fall + 0.5) | 0];
      // Instant film: lifted blacks, warm-green cast, slight fade.
      const grain = (rand() - 0.5) * 0.09;
      r = 0.06 + r * 0.9 * 1.05 + grain;
      g = 0.065 + g * 0.9 * 1.0 + grain;
      b = 0.05 + b * 0.9 * 0.86 + grain;
      out[o] = Math.max(0, Math.min(255, r * 255));
      out[o + 1] = Math.max(0, Math.min(255, g * 255));
      out[o + 2] = Math.max(0, Math.min(255, b * 255));
      out[o + 3] = 255;
    }
  }
  ctx.putImageData(image, side, top);
  // Soft inner shadow where the emulsion meets the border.
  const shade = ctx.createLinearGradient(0, top, 0, top + 10);
  shade.addColorStop(0, 'rgba(0,0,0,.35)'); shade.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = shade; ctx.fillRect(side, top, width, 10);
  return element;
}
