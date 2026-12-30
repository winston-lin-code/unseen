/**
 * The air of a place: ground mist, things adrift in it, and the moments a place does something on its
 * own (lightning over the lane, a sag in the plant's power). Purely cosmetic and local to each player.
 */
import * as THREE from 'three';
import type { MapTheme } from './mapMood';

// ---------------------------------------------------------------------------------------------
// Ground mist: a second, low fog layer inside three's own fog chunks

const mistUniforms = {
  uMistTime: { value: 0 },
  uMistAmount: { value: 0 },
  uMistHeight: { value: 0.8 },
};

/** Peak mist opacity and layer height per theme: readable silhouettes matter more than soup. */
const MIST: Record<MapTheme, { amount: number; height: number }> = {
  facility: { amount: 0.42, height: 0.5 },
  suburb: { amount: 0.72, height: 0.95 },
  manor: { amount: 0.42, height: 0.45 },
};

let installed = false;

/**
 * Adds the layer to every fogged material. Must run before the first shader compiles. Materials with
 * their own `onBeforeCompile` (the Unseen) keep the uniforms at 0 and so simply have no mist.
 */
export function installGroundMist(): void {
  if (installed) return;
  installed = true;
  const chunks = THREE.ShaderChunk as Record<string, string>;
  chunks.fog_pars_vertex += /* glsl */ `
#ifdef USE_FOG
  varying vec3 vMistPosition;
#endif`;
  // World position from view space: works for meshes, instances, sprites and points alike.
  chunks.fog_vertex += /* glsl */ `
#ifdef USE_FOG
  vMistPosition = transpose( mat3( viewMatrix ) ) * mvPosition.xyz + cameraPosition;
#endif`;
  chunks.fog_pars_fragment += /* glsl */ `
#ifdef USE_FOG
  varying vec3 vMistPosition;
  uniform float uMistTime;
  uniform float uMistAmount;
  uniform float uMistHeight;
  float mistHash( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
  float mistNoise( vec2 p ) {
    vec2 i = floor( p ), f = fract( p );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( mistHash( i ), mistHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( mistHash( i + vec2( 0.0, 1.0 ) ), mistHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
  }
#endif`;
  chunks.fog_fragment += /* glsl */ `
#ifdef USE_FOG
  if ( uMistAmount > 0.0 ) {
    float mistLayer = uMistAmount * exp( - max( vMistPosition.y, 0.0 ) / uMistHeight ) * smoothstep( 2.0, 13.0, vFogDepth );
    // Most of a picture is above or before the layer: no noise there.
    if ( mistLayer > 0.004 ) {
      vec2 mistAt = vMistPosition.xz * 0.17 + vec2( uMistTime * 0.035, uMistTime * -0.021 );
      float mistBank = mistNoise( mistAt ) * 0.65 + mistNoise( mistAt * 2.7 - uMistTime * 0.03 ) * 0.35;
      gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor * 3.4 + 0.012, mistLayer * smoothstep( 0.22, 0.78, mistBank ) );
    }
  }
#endif`;
  THREE.Material.prototype.onBeforeCompile = function bindMist(shader) { Object.assign(shader.uniforms, mistUniforms); };
}

// ---------------------------------------------------------------------------------------------
// Drifting leaves (outdoors) and ash (indoors)

const driftVertex = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uFall;
uniform float uSway;
uniform float uWind;
uniform float uScale;
uniform float uSize;
varying float vSpin;
varying float vFade;
varying float vShade;
const vec3 BOX = vec3( 30.0, 9.0, 30.0 );
void main() {
  float t = uTime * ( 0.7 + 0.6 * aSeed.x );
  vec3 p = position * BOX;
  p.x += t * uWind + sin( t * 0.9 + aSeed.y * 6.28 ) * uSway;
  p.z += t * uWind * 0.45 + cos( t * 0.7 + aSeed.z * 6.28 ) * uSway;
  p.y -= t * uFall + sin( t * 1.8 + aSeed.w * 6.28 ) * uSway * 0.25;
  p.xz = mod( p.xz - cameraPosition.xz + BOX.xz * 0.5, BOX.xz ) - BOX.xz * 0.5 + cameraPosition.xz;
  p.y = mod( p.y, BOX.y );
  vec4 mv = viewMatrix * vec4( p, 1.0 );
  float d = length( mv.xyz );
  vFade = smoothstep( 15.0, 9.0, d ) * smoothstep( 0.5, 1.6, d ) * smoothstep( 0.0, 0.3, p.y );
  vSpin = t * ( 1.0 + aSeed.z * 2.0 ) + aSeed.w * 6.28;
  vShade = 0.6 + 0.4 * aSeed.y;
  gl_PointSize = clamp( uScale * uSize * ( 0.6 + 0.8 * aSeed.x ) / max( 0.4, -mv.z ), 1.0, 40.0 );
  gl_Position = projectionMatrix * mv;
}`;

const driftFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uLeaf;
varying float vSpin;
varying float vFade;
varying float vShade;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float c = cos( vSpin ), s = sin( vSpin );
  p = mat2( c, -s, s, c ) * p;
  // A leaf is a thin lens that turns edge-on as it tumbles; ash is a soft speck.
  p.y *= mix( 1.0, 2.2 + 3.0 * abs( sin( vSpin * 0.7 ) ), uLeaf );
  float d = dot( p, p );
  float a = mix( 1.0 - smoothstep( 0.1, 1.0, d ), 1.0 - smoothstep( 0.7, 1.0, d ), uLeaf ) * vFade * uOpacity;
  if ( a < 0.01 ) discard;
  gl_FragColor = vec4( uColor * vShade, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// ---------------------------------------------------------------------------------------------
// Mist banks: a few soft upright cards, so the layer has height where nothing stands in it

const bankVertex = /* glsl */ `
attribute vec4 aBank;
uniform float uTime;
uniform vec2 uCard;
varying vec2 vUvBank;
varying float vFade;
varying float vSeed;
const float SPAN = 44.0;
void main() {
  vec2 at = aBank.xy * SPAN + vec2( uTime * ( 0.12 + 0.2 * aBank.z ), uTime * 0.07 * ( aBank.w - 0.5 ) );
  at = mod( at - cameraPosition.xz + SPAN * 0.5, SPAN ) - SPAN * 0.5;
  float d = length( at );
  vec2 side = vec2( -at.y, at.x ) / max( d, 0.01 );
  vec3 p = vec3( at.x + cameraPosition.x, 0.0, at.y + cameraPosition.z );
  p.xz += side * position.x * uCard.x * ( 0.7 + 0.6 * aBank.z );
  p.y = ( position.y + 0.5 ) * uCard.y * ( 0.7 + 0.6 * aBank.w );
  vUvBank = position.xy + 0.5;
  vSeed = aBank.z * 37.0;
  vFade = smoothstep( 3.0, 8.0, d ) * smoothstep( 21.0, 13.0, d );
  gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
}`;

const bankFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uTime;
varying vec2 vUvBank;
varying float vFade;
varying float vSeed;
float hash( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
float noise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( hash( i ), hash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( hash( i + vec2( 0.0, 1.0 ) ), hash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
void main() {
  vec2 uv = vUvBank;
  float body = smoothstep( 0.0, 0.35, uv.x ) * smoothstep( 1.0, 0.65, uv.x ) * smoothstep( 0.0, 0.25, uv.y ) * smoothstep( 1.0, 0.3, uv.y );
  vec2 q = vec2( uv.x * 3.5 + vSeed - uTime * 0.05, uv.y * 1.8 - uTime * 0.03 );
  float a = body * smoothstep( 0.25, 0.8, noise( q ) * 0.65 + noise( q * 2.3 ) * 0.35 ) * vFade * uOpacity;
  if ( a < 0.004 ) discard;
  gl_FragColor = vec4( uColor, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const BANKS: Record<MapTheme, { count: number; opacity: number; width: number; height: number }> = {
  facility: { count: 12, opacity: 0.16, width: 6, height: 1.1 },
  suburb: { count: 24, opacity: 0.3, width: 10, height: 2.1 },
  manor: { count: 12, opacity: 0.16, width: 6, height: 1 },
};
const BANKS_MAX = 24;

interface DriftLook { color: number; opacity: number; leaf: number; size: number; fall: number; sway: number; wind: number; count: number }
const DRIFT: Record<MapTheme, DriftLook> = {
  facility: { color: 0x59646a, opacity: 0.4, leaf: 0, size: 0.014, fall: 0.05, sway: 0.3, wind: 0.04, count: 130 },
  suburb: { color: 0x2b1505, opacity: 0.95, leaf: 1, size: 0.1, fall: 0.5, sway: 0.55, wind: 0.75, count: 80 },
  manor: { color: 0x6d5c48, opacity: 0.42, leaf: 0, size: 0.015, fall: 0.04, sway: 0.25, wind: 0.02, count: 150 },
};
const DRIFT_MAX = 150;

// ---------------------------------------------------------------------------------------------
// Moments

/** Lightning brightness 0..1 at `t` seconds: a flicker, a beat of dark, then the main stroke dying away. */
export function lightningEnvelope(t: number): number {
  if (t < 0 || t > 1.1) return 0;
  const first = t < 0.07 ? 0.55 : 0;
  const main = t > 0.16 ? Math.exp(-(t - 0.16) * 5.5) : 0;
  return Math.max(first, main) * (t > 1 ? (1.1 - t) * 10 : 1);
}

/** Light multiplier at `t` seconds into a power sag: a dip, a struggle, and back. */
export function powerSagEnvelope(t: number, seed = 0): number {
  if (t < 0 || t > 2.6) return 1;
  const depth = t < 0.12 ? t / 0.12 : t > 1.8 ? Math.max(0, (2.6 - t) / 0.8) : 1;
  const struggle = 0.14 * Math.sin(t * 21 + seed * 9) + 0.08 * Math.sin(t * 37 + seed * 23);
  return 1 - depth * (0.62 + struggle * 0.8);
}

export type PlaceEvent = 'thunder' | 'powerSag';

export class Atmosphere {
  readonly group = new THREE.Group();
  private readonly points: THREE.Points;
  private readonly banks: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly material: THREE.ShaderMaterial;
  private readonly geometry = new THREE.BufferGeometry();
  private theme: MapTheme = 'facility';
  private rich = true;
  private lightningAt = -Infinity;
  private sagAt = -Infinity;

  constructor() {
    const positions = new Float32Array(DRIFT_MAX * 3).map(() => Math.random());
    const seeds = new Float32Array(DRIFT_MAX * 4).map(() => Math.random());
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 }, uFall: { value: 0 }, uSway: { value: 0 }, uWind: { value: 0 }, uScale: { value: 500 }, uSize: { value: 0.02 },
        uColor: { value: new THREE.Color() }, uOpacity: { value: 0 }, uLeaf: { value: 0 },
      },
      vertexShader: driftVertex, fragmentShader: driftFragment, transparent: true, depthWrite: false,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;

    const card = new THREE.InstancedBufferGeometry();
    const plane = new THREE.PlaneGeometry(1, 1);
    card.setIndex(plane.index);
    card.setAttribute('position', plane.getAttribute('position'));
    card.setAttribute('aBank', new THREE.InstancedBufferAttribute(new Float32Array(BANKS_MAX * 4).map(() => Math.random()), 4));
    this.banks = new THREE.Mesh(card, new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uCard: { value: new THREE.Vector2() }, uColor: { value: new THREE.Color() }, uOpacity: { value: 0 } },
      vertexShader: bankVertex, fragmentShader: bankFragment, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.banks.frustumCulled = false;
    this.banks.renderOrder = 3;
    this.group.add(this.points, this.banks);
  }

  setTheme(theme: MapTheme, fogColor: number): void {
    this.theme = theme;
    const look = DRIFT[theme], u = this.material.uniforms;
    (u.uColor.value as THREE.Color).set(look.color);
    u.uOpacity.value = look.opacity; u.uLeaf.value = look.leaf; u.uSize.value = look.size;
    u.uFall.value = look.fall; u.uSway.value = look.sway; u.uWind.value = look.wind;
    this.geometry.setDrawRange(0, look.count);
    const bank = BANKS[theme], b = this.banks.material.uniforms;
    this.banks.geometry.instanceCount = bank.count;
    (b.uCard.value as THREE.Vector2).set(bank.width, bank.height);
    (b.uColor.value as THREE.Color).set(fogColor).multiplyScalar(3.4);
    b.uOpacity.value = bank.opacity;
    this.lightningAt = this.sagAt = -Infinity;
    this.applyMist();
  }

  /** Low quality keeps the drift (a few points) and drops the mist. */
  setRich(rich: boolean): void {
    this.rich = rich;
    this.banks.visible = rich;
    this.applyMist();
  }

  setPixelScale(bufferHeight: number): void { this.material.uniforms.uScale.value = bufferHeight * 0.5; }

  private applyMist(): void {
    mistUniforms.uMistAmount.value = this.rich ? MIST[this.theme].amount : 0;
    mistUniforms.uMistHeight.value = MIST[this.theme].height;
  }

  trigger(event: PlaceEvent, time: number): void {
    if (event === 'thunder') this.lightningAt = time; else this.sagAt = time;
  }

  /** Lightning reaching this place right now, 0..1. Indoors only what the windows let in. */
  lightning(time: number): number { return lightningEnvelope(time - this.lightningAt) * (this.theme === 'suburb' ? 1 : 0.35); }

  sagging(time: number): boolean { return time - this.sagAt <= 2.6; }
  sag(time: number, seed: number): number { return powerSagEnvelope(time - this.sagAt, seed); }

  update(time: number): void {
    this.material.uniforms.uTime.value = time;
    this.banks.material.uniforms.uTime.value = time;
    mistUniforms.uMistTime.value = time;
  }
}
