/**
 * Three lights every pixel with every light, reached or not. This game keeps about ten point lights in
 * the scene (dark ones too, see lightRig.ts) and most pixels are reached by one or two. These edits to three's own shader chunks skip the ones that add nothing; what is drawn
 * stays the same. Must run before the first shader compiles.
 */
import * as THREE from 'three';

const RE_DIRECT = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
const REACHED = 'directLight.visible && dot( geometryNormal, directLight.direction ) > 0.0';

/** Replaces text (any white space matches any other) that has to be there: a three upgrade that renames it must fail loudly (and in the unit tests). */
function swap(source: string, from: string, to: string): string {
  const pattern = new RegExp(from.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'));
  if (!pattern.test(source)) throw new Error(`three shader chunk changed: ${from.slice(0, 60)}`);
  return source.replace(pattern, () => to);
}

let installed = false;

export function installShaderTuning(): void {
  if (installed) return;
  installed = true;
  const chunks = THREE.ShaderChunk as Record<string, string>;

  // Out of range or dark: no square root, no power, no light model.
  chunks.lights_pars_begin = swap(chunks.lights_pars_begin,
    `vec3 lVector = pointLight.position - geometryPosition;
		light.direction = normalize( lVector );`,
    `vec3 lVector = pointLight.position - geometryPosition;
		light.direction = vec3( 0.0, 1.0, 0.0 );
		light.color = vec3( 0.0 );
		light.visible = false;
		if ( pointLight.distance == 0.0 || dot( lVector, lVector ) < pointLight.distance * pointLight.distance ) {
		light.direction = normalize( lVector );`);
  chunks.lights_pars_begin = swap(chunks.lights_pars_begin,
    `getDistanceAttenuation( lightDistance, pointLight.distance, pointLight.decay );
		light.visible = ( light.color != vec3( 0.0 ) );`,
    `getDistanceAttenuation( lightDistance, pointLight.distance, pointLight.decay );
		light.visible = true;
		}`);

  let lights = chunks.lights_fragment_begin;
  // Point lights: a real loop instead of ten pasted copies, which also compiles several times faster.
  const point = lights.indexOf('#if ( NUM_POINT_LIGHTS > 0 )'), spot = lights.indexOf('#if ( NUM_SPOT_LIGHTS > 0 )');
  let pointPart = lights.slice(point, spot), spotPart = lights.slice(spot);
  pointPart = swap(pointPart, RE_DIRECT, `if ( ${REACHED} ) ${RE_DIRECT}`);
  const [loopStart, loopEnd] = ['#pragma unroll_loop_start', '#pragma unroll_loop_end'];
  pointPart = swap(swap(pointPart, loopStart, ''), loopEnd, '');
  // LightRig packs the live ones first.
  pointPart = swap(pointPart, 'pointLight = pointLights[ i ];', `pointLight = pointLights[ i ];
		if ( pointLight.color.r + pointLight.color.g + pointLight.color.b <= 0.0 ) break;`);
  pointPart = swap(pointPart, 'defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_POINT_LIGHT_SHADOWS )', '0');
  // Torch: its picture and shadow are only looked up inside the cone. No mip levels there, or the branch could not be one.
  spotPart = swap(spotPart, 'getSpotLightInfo( spotLight, geometryPosition, directLight );', `getSpotLightInfo( spotLight, geometryPosition, directLight );
		if ( ${REACHED} ) {`);
  spotPart = swap(spotPart, RE_DIRECT, `${RE_DIRECT}
		}`);
  spotPart = swap(spotPart, 'texture2D( spotLightMap[ SPOT_LIGHT_MAP_INDEX ], spotLightCoord.xy )', 'texture2DLodEXT( spotLightMap[ SPOT_LIGHT_MAP_INDEX ], spotLightCoord.xy, 0.0 )');
  lights = lights.slice(0, point) + pointPart + spotPart;
  chunks.lights_fragment_begin = lights;
  chunks.shadowmap_pars_fragment = swap(chunks.shadowmap_pars_fragment, 'unpackRGBAToDepth( texture2D( depths, uv ) )', 'unpackRGBAToDepth( texture2DLodEXT( depths, uv, 0.0 ) )');
}
