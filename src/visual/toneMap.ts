/**
 * Tone mapping for a game that lives in the bottom fifth of the range.
 *
 * Three's NeutralToneMapping subtracts the smallest channel's "offset" from every pixel (it assumes a
 * bright, white-lit product shot). Below ~0.08 linear that removes nearly all of the darkest channel:
 * dim grey concrete came out as saturated teal at a third of its brightness, and whole rooms fell to
 * black. This curve keeps Neutral's highlight shoulder and replaces the offset with a gentle,
 * hue-preserving toe, so dark surfaces stay dark but keep their own colour and shape.
 */
import * as THREE from 'three';

/** Toe: luminance below TOE_END is scaled down to at most TOE_FLOOR of itself. */
export const TOE_FLOOR = 0.62;
export const TOE_END = 0.07;

const CUSTOM = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
const UNSEEN = /* glsl */ `vec3 CustomToneMapping( vec3 color ) {
  const float StartCompression = 0.76;
  const float Desaturation = 0.15;
  color *= toneMappingExposure;
  float lum = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
  color *= mix( ${TOE_FLOOR.toFixed(3)}, 1.0, smoothstep( 0.0, ${TOE_END.toFixed(3)}, lum ) );
  float peak = max( color.r, max( color.g, color.b ) );
  if ( peak < StartCompression ) return color;
  float d = 1.0 - StartCompression;
  float newPeak = 1.0 - d * d / ( peak + d - StartCompression );
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / ( Desaturation * ( peak - newPeak ) + 1.0 );
  return mix( color, vec3( newPeak ), g );
}`;

/** Installs the curve as three's CustomToneMapping (used by the final pass and by low quality alike). */
export function installToneMapping(): void {
  const chunks = THREE.ShaderChunk as Record<string, string>;
  chunks.tonemapping_pars_fragment = chunks.tonemapping_pars_fragment.replace(CUSTOM, UNSEEN);
}

/** The same curve on the CPU for one grey level (tests, tuning). */
export function toneMapGrey(linear: number, exposure = 1): number {
  const c = Math.max(0, linear) * exposure;
  const t = Math.min(1, c / TOE_END);
  const v = c * (TOE_FLOOR + (1 - TOE_FLOOR) * t * t * (3 - 2 * t));
  if (v < 0.76) return v;
  return 1 - 0.24 * 0.24 / (v + 0.24 - 0.76);
}
