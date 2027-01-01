/**
 * How Hollow Lane's surfaces take light: the baked moon shadows and lamp pools of moonlight.ts, wet
 * tarmac, leaves over the grass, wind, and lamps that can fail. Other maps never see this shader.
 */
import * as THREE from 'three';
import type { BlackoutState } from '../../../shared/protocol';
import { blackoutStrengthAt } from '../objectives';
import { LAMP, LAMPS, type LampName } from './laneKit';
import { LAMP_PEAK, type LaneLight, SPAN, CELL } from './moonlight';

const DARKS = 3;
const uniforms = {
  uLaneShade: { value: null as THREE.Texture | null },
  uLaneLamp: { value: null as THREE.Texture | null },
  uLaneRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  /** Blackouts, then the wrecked machine: x, z, radius, strength. */
  uLaneDark: { value: Array.from({ length: DARKS + 1 }, () => new THREE.Vector4(0, 0, 1, 0)) },
  uLaneLevel: { value: new Array<number>(LAMPS).fill(1) },
  uLaneTime: { value: 0 },
  /** 1 in the Unseen's eyes: it sees people by their warmth, so lamplit walls and trucks must not look warm too. */
  uLaneSense: { value: 0 },
};

/** Brightness of each lamp of the street: 1 as built, 0 dead. Set from outside (a wrecked truck, a television that comes on). */
export const laneLamps = Object.fromEntries(Object.keys(LAMP).map((name) => [name, 1])) as Record<LampName, number>;

const wave = (t: number) => Math.sin(t * 2.1) * 0.5 + Math.sin(t * 5.3) * 0.3 + Math.sin(t * 11.7) * 0.2;
/** How a lamp burns by itself, around 1. */
function burn(name: LampName, t: number): number {
  if (name === 'pumpkins') return 0.9 + 0.1 * wave(t * 1.7);
  if (name === 'tv') return 0.72 + 0.28 * Math.sin(Math.floor(t * 1.3) * 12.9) + 0.06 * wave(t * 3);
  if (name === 'beacon') return 0.12 + 1.1 * Math.max(0, Math.sin(t * 2.6)) ** 3;
  if (name === 'mast') return 0.1 + 0.9 * (0.5 + 0.5 * Math.sin(t * 1.1)) ** 4;
  if (name === 'no9') return 0.84 + 0.16 * wave(t * 2.6);
  return 1;
}

/** Where the great machine stands, and how dead its lights are (0..1). */
export interface DeadSpot { x: number; z: number; darkness: number }
const DEAD_RADIUS = 6.5;

export function updateLane(time: number, blackouts: readonly BlackoutState[] | undefined, serverNow: number, entityVision = 0, dead?: DeadSpot): void {
  uniforms.uLaneDark.value[DARKS].set(dead?.x ?? 0, dead?.z ?? 0, DEAD_RADIUS, dead?.darkness ?? 0);
  uniforms.uLaneSense.value = entityVision;
  uniforms.uLaneTime.value = time % 3600;
  for (const name of Object.keys(LAMP) as LampName[]) uniforms.uLaneLevel.value[LAMP[name]] = laneLamps[name] * burn(name, time);
  for (let i = 0; i < DARKS; i++) {
    const b = blackouts?.[i], dark = uniforms.uLaneDark.value[i];
    if (b) dark.set(b.position.x, b.position.z, b.radius, blackoutStrengthAt([b], b.position.x, b.position.z, serverNow)); else dark.w = 0;
  }
}

/** Hands the baked pictures to every lane material. They are disposed with `owner`, like its own textures. */
export function useLaneLight(light: LaneLight, owner: THREE.Material): void {
  const picture = (data: Uint8Array) => {
    const texture = new THREE.DataTexture(data, light.width, light.height);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
  };
  uniforms.uLaneShade.value = picture(light.shade);
  uniforms.uLaneLamp.value = picture(light.lamps);
  uniforms.uLaneRect.value.set(light.minX, light.minZ, 1 / (light.width * CELL), 1 / (light.height * CELL));
  for (const name of Object.keys(LAMP) as LampName[]) laneLamps[name] = 1;
  Object.assign(owner, { laneShade: uniforms.uLaneShade.value, laneLamp: uniforms.uLaneLamp.value });
}

const PARS = /* glsl */ `
uniform sampler2D uLaneShade, uLaneLamp;
uniform vec4 uLaneRect;
uniform float uLaneSense;
uniform vec4 uLaneDark[ ${DARKS + 1} ];
float laneLit( vec2 at ) {
  float k = 1.0;
  for ( int i = 0; i < ${DARKS + 1}; i ++ ) k *= 1.0 - 0.97 * uLaneDark[ i ].w * smoothstep( uLaneDark[ i ].z, uLaneDark[ i ].z - 1.5, distance( at, uLaneDark[ i ].xy ) );
  return k;
}`;

/** Before the lights: what the spot just in front of this surface gets. */
const LOOK_UP = /* glsl */ `
  vec2 laneAt = ( vMistPosition.xz + inverseTransformDirection( normal, viewMatrix ).xz * 0.34 - uLaneRect.xy ) * uLaneRect.zw;
  vec4 laneShade = texture2D( uLaneShade, laneAt );
  float laneMoon = smoothstep( -0.25, 0.45, vMistPosition.y - laneShade.r * ${SPAN.toFixed(1)} + 1.0 );
  float laneSky = mix( max( laneShade.g, 0.78 ), 1.0, clamp( vMistPosition.y * 0.11, 0.0, 0.75 ) );
  vec3 laneLamp = texture2D( uLaneLamp, laneAt ).rgb;
  laneLamp *= laneLamp * ${LAMP_PEAK.toFixed(1)} * exp( - max( vMistPosition.y - 1.0, 0.0 ) * 0.7 ) * laneLit( vMistPosition.xz );`;

type LaneSurface = 'plain' | 'asphalt' | 'grass' | 'kit';

/** Large soft patches, from the surface's own picture read very coarsely: nothing repeats to the eye. */
const PATCHES = /* glsl */ `
#ifdef USE_MAP
  vec3 lanePatch = texture2D( map, vMistPosition.xz * 0.031 + vMistPosition.y * 0.05 ).rgb;
  float laneTone = lanePatch.g;
  diffuseColor.rgb *= 0.55 + 0.6 * laneTone;
#endif`;
const LEAVES = /* glsl */ `
#ifdef USE_MAP
  {
    float drift = texture2D( uLaneShade, ( vMistPosition.xz - uLaneRect.xy ) * uLaneRect.zw ).b;
    vec3 fine = texture2D( map, vMistPosition.xz * 0.47 ).rgb;
    float leaf = smoothstep( 0.95 - drift * 0.42, 1.0 - drift * 0.42, fine.g + ( laneTone - 0.75 ) * 0.5 );
    diffuseColor.rgb = mix( diffuseColor.rgb, mix( vec3( 0.2, 0.075, 0.022 ), vec3( 0.33, 0.17, 0.045 ), fract( fine.r * 7.0 ) ), leaf * min( 1.0, drift * 1.6 ) );
  }
#endif`;
const WET = /* glsl */ `
#ifdef USE_MAP
  float laneWet = smoothstep( 0.56, 0.78, laneTone );
  diffuseColor.rgb *= 1.0 - 0.45 * laneWet;
#endif`;
const WET_SHEEN = /* glsl */ `
#ifdef USE_MAP
  roughnessFactor = mix( roughnessFactor, 0.3, laneWet );
  // No sky to mirror in this renderer: a wet road seen flat picks up the colour of the night.
  totalEmissiveRadiance += vec3( 0.03, 0.045, 0.085 ) * laneWet * pow( 1.0 - max( 0.0, normalize( vViewPosition ).y * viewMatrix[ 1 ][ 1 ] + normalize( vViewPosition ).z * viewMatrix[ 1 ][ 2 ] + normalize( vViewPosition ).x * viewMatrix[ 1 ][ 0 ] ), 6.0 );
#endif`;

const MOON = 'getDirectionalLightInfo( directionalLight, directLight );';

/** Gives a standard material the street's light. */
export function laneSurface<T extends THREE.MeshStandardMaterial>(material: T, surface: LaneSurface): T {
  material.onBeforeCompile = function bindLane(shader, renderer) {
    THREE.Material.prototype.onBeforeCompile.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    const lights = THREE.ShaderChunk.lights_fragment_begin;
    if (!lights.includes(MOON)) throw new Error('three shader chunk changed: directional light');
    const kit = surface === 'kit';
    let f = shader.fragmentShader
      // After fog_pars_fragment: vMistPosition is the world position.
      .replace('#include <lights_pars_begin>', `${PARS}${kit ? '\nvarying vec3 vSurface;' : ''}\n#include <lights_pars_begin>`)
      .replace('#include <lights_fragment_begin>', `${LOOK_UP}\n${lights.replace(MOON, `${MOON}\n directLight.color *= laneMoon;`)}\n irradiance = irradiance * laneSky + laneLamp;`);
    if (!kit) f = f.replace('#include <color_fragment>', `#include <color_fragment>\n${PATCHES}${surface === 'grass' ? LEAVES : ''}${surface === 'asphalt' ? WET : ''}`);
    if (surface === 'asphalt') f = f.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${WET_SHEEN}`);
    f = f.replace('#include <opaque_fragment>', `{
    vec3 thrown = outgoingLight - totalEmissiveRadiance, grey = vec3( 0.2126, 0.7152, 0.0722 );
    outgoingLight = mix( outgoingLight, vec3( dot( thrown, grey ) ) + mix( totalEmissiveRadiance, vec3( dot( totalEmissiveRadiance, grey ) ), 0.5 ), uLaneSense );
  }\n#include <opaque_fragment>`);
    if (kit) {
      f = f.replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurface.x;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurface.y;')
        .replace('#include <emissivemap_fragment>', 'if ( vSurface.z > 0.0 ) { totalEmissiveRadiance += vColor * vSurface.z * laneLit( vMistPosition.xz ); diffuseColor.rgb *= 0.25; }');
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nattribute vec4 aSurface;\nattribute vec3 aSway;\nvarying vec3 vSurface;\nuniform float uLaneLevel[ ${LAMPS} ];\nuniform float uLaneTime;`)
        .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
  vSurface = vec3( aSurface.xy, aSurface.z * uLaneLevel[ int( aSurface.w + 0.5 ) ] );
  {
    float at = uLaneTime * aSway.z * 0.1 + position.x * 0.45 + position.z * 0.2;
    transformed.xz += aSway.xy * ( sin( at ) + 0.3 * sin( at * 2.3 + 1.0 ) ) * ( 0.7 + 0.3 * sin( uLaneTime * 0.21 + position.x * 0.05 ) );
  }`);
    }
    shader.fragmentShader = f;
  };
  material.customProgramCacheKey = () => `lane:${surface}`;
  return material;
}

/** The one material of everything in laneKit.ts. */
export function laneKitMaterial(): THREE.MeshStandardMaterial {
  const material = laneSurface(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide }), 'kit');
  material.name = 'lane:kit';
  return material;
}
