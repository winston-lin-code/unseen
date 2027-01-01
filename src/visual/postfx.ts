/**
 * Every picture: the scene into a float target (MSAA by profile) -> optional bloom -> one final pass that
 * does chromatic aberration, tone mapping + sRGB output, a cold/warm grade, vignette, film grain,
 * desaturation (incapacitation) and the Unseen's own "entity vision" warp.
 * Only the scene target follows the adaptive render scale. The canvas keeps its size, so a change of
 * scale never flashes, relayouts or touches the HUD, and grain stays as fine as the screen.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { QualityProfile } from './quality';

const vertexShader = /* glsl */ `
precision highp float;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
attribute vec3 position;
attribute vec2 uv;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const fragmentShader = /* glsl */ `
precision highp float;
uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uTime;
uniform float uVignette;
uniform float uGrain;
uniform float uAberration;
uniform float uPulse;
uniform float uDesaturate;
uniform float uEntityVision;
uniform float uDamage;
uniform float uEcho;
uniform float uFaded;
varying vec2 vUv;

#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 c = vUv - 0.5;
  float r2 = dot(c, c);
  vec2 uv = vUv;
  if (uEntityVision > 0.001) {
    // A slow, breathing lens warp: the Unseen perceives the world as unstable.
    uv += c * sin(uTime * 1.1 + r2 * 14.0) * 0.006 * uEntityVision;
  }
  // Subtle, radial-only aberration. Samples are clamped inside the frame (no edge smearing) and the
  // split channels may not exceed the centre sample by much, so very bright HDR highlights (wet
  // ground, bloom) never fan out into rainbow bands along the screen edges.
  float ab = (uAberration + uPulse * 0.008 + uDamage * 0.006) * r2 * 2.0;
  uv = clamp(uv, vec2(0.002), vec2(0.998));
  vec4 base = texture2D(tDiffuse, uv);
  // In this order a broken value (NaN) comes out black; min() first would make it a white screen.
  vec3 safe = min(max(base.rgb, vec3(0.0)), vec3(4.0));
  vec3 col = safe;
  // Less than a third of a pixel cannot be seen: skip two of the three lookups there.
  if (ab * ab * r2 * uResolution.x * uResolution.x > 0.1) {
    float rS = min(texture2D(tDiffuse, clamp(uv + c * ab, vec2(0.002), vec2(0.998))).r, 4.0);
    float bS = min(texture2D(tDiffuse, clamp(uv - c * ab, vec2(0.002), vec2(0.998))).b, 4.0);
    col.r = clamp(rS, safe.r * 0.7, safe.r * 1.3 + 0.02);
    col.b = clamp(bS, safe.b * 0.7, safe.b * 1.3 + 0.02);
  }

  col = CustomToneMapping(col);
  vec3 outColor = sRGBTransferOETF(vec4(col, 1.0)).rgb;

  float luma = dot(outColor, vec3(0.299, 0.587, 0.114));
  // Cool shadows, slightly warm highlights; keeps practical lights inviting and darkness cold.
  vec3 graded = outColor * mix(vec3(0.95, 0.99, 1.04), vec3(1.03, 1.0, 0.96), smoothstep(0.15, 0.75, luma));
  graded = mix(graded, vec3(luma), uDesaturate);
  // Predator sense: a lifted, desaturated world in which warm bodies (humans glow warm for the
  // Unseen) keep their colour and stand out. Never darker than the human view.
  float warmth = smoothstep(0.06, 0.28, outColor.r - outColor.b);
  vec3 sense = vec3(0.06, 0.05, 0.06) + vec3(luma * 1.12, luma * 1.04, luma * 1.08);
  vec3 prey = outColor * vec3(1.35, 0.95, 0.7) + vec3(0.05, 0.02, 0.0);
  vec3 entityView = mix(sense, prey, warmth);
  graded = mix(graded, entityView, 0.85 * uEntityVision);
  // Echo: a ghostly, lifted blue-grey world.
  vec3 ghost = vec3(0.05, 0.07, 0.09) + vec3(luma * 0.86, luma * 0.95, luma * 1.12);
  graded = mix(graded, ghost, 0.9 * uEcho);
  // Down: the colour goes out of everything.
  graded = mix(graded, vec3(dot(graded, vec3(0.2126, 0.7152, 0.0722))), uFaded);

  float vig = smoothstep(0.92, 0.22, length(c * vec2(1.0, 0.82)));
  graded *= mix(1.0 - uVignette * (1.0 - 0.5 * uEntityVision) - uDamage * 0.25, 1.0, vig);
  graded = mix(graded, vec3(0.32, 0.0, 0.02), (1.0 - vig) * uDamage * 0.55);

  float grain = hash12(vUv * uResolution + fract(uTime * 13.17) * 517.0) - 0.5;
  graded += grain * uGrain * (1.15 - luma * 0.7);

  gl_FragColor = vec4(clamp(graded, 0.0, 1.0), 1.0);
}`;

export interface PostUniforms {
  vignette: number;
  grain: number;
  aberration: number;
}

export class PostFX {
  private composer?: EffectComposer;
  private finalPass?: ShaderPass;
  private bloomPass?: UnrealBloomPass;
  readonly material: THREE.RawShaderMaterial;
  private width = 1;
  private height = 1;
  private pixelRatio = 1;
  private scale = 1;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly camera: THREE.Camera) {
    this.material = new THREE.RawShaderMaterial({
      name: 'UnseenFinalPass',
      uniforms: {
        tDiffuse: { value: null },
        toneMappingExposure: { value: 1 },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 },
        uVignette: { value: 0.4 },
        uGrain: { value: 0.05 },
        uAberration: { value: 0.01 },
        uPulse: { value: 0 },
        uDesaturate: { value: 0 },
        uEntityVision: { value: 0 },
        uDamage: { value: 0 },
        uEcho: { value: 0 },
        uFaded: { value: 0 },
      },
      vertexShader,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
  }

  get uniforms() {
    return this.material.uniforms;
  }

  /** Rebuilds the composer for a profile. Cheap enough to do on quality changes only. */
  configure(profile: QualityProfile) {
    this.disposeComposer();
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: profile.msaaSamples, resolveDepthBuffer: false }); // Nobody reads the depth afterwards.
    if (!profile.deepColor && this.renderer.extensions.has('EXT_color_buffer_float')) {
      target.texture.format = THREE.RGBFormat;
      target.texture.internalFormat = 'R11F_G11F_B10F';
    }
    target.texture.name = 'Unseen.rt';
    const composer = new EffectComposer(this.renderer, target);
    composer.setPixelRatio(1);
    this.composer = composer;
    this.sizeTarget();
    composer.addPass(new RenderPass(this.scene, this.camera));
    if (profile.bloom) {
      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(this.width / 2, this.height / 2), 0.32, 0.55, 0.92);
      composer.addPass(this.bloomPass);
    }
    this.finalPass = new ShaderPass(this.material);
    composer.addPass(this.finalPass);
  }

  /** What the scene is drawn into (shaders are compiled for it). */
  get target(): THREE.WebGLRenderTarget | null { return this.composer?.readBuffer ?? null; }

  /** `pixelRatio` is the canvas's, `scale` the share of it (per side) the scene is drawn at. */
  setSize(width: number, height: number, pixelRatio: number, scale: number) {
    this.width = width;
    this.height = height;
    this.pixelRatio = pixelRatio;
    this.scale = scale;
    (this.material.uniforms.uResolution.value as THREE.Vector2).set(width * pixelRatio, height * pixelRatio);
    this.sizeTarget();
  }

  private sizeTarget() {
    const ratio = this.pixelRatio * this.scale;
    this.composer?.setSize(Math.max(1, Math.round(this.width * ratio)), Math.max(1, Math.round(this.height * ratio)));
  }

  render(delta: number) {
    this.material.uniforms.toneMappingExposure.value = this.renderer.toneMappingExposure;
    this.composer?.render(delta);
  }

  private disposeComposer() {
    if (!this.composer) return;
    this.composer.dispose();
    for (const pass of this.composer.passes) if (pass !== this.finalPass) pass.dispose();
    // The final pass's material is reused across rebuilds; only dispose its fullscreen quad.
    (this.finalPass as unknown as { _fsQuad?: { dispose(): void } } | undefined)?._fsQuad?.dispose();
    this.composer = undefined;
    this.finalPass = undefined;
    this.bloomPass = undefined;
  }
}
