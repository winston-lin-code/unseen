/**
 * The Unseen's two materials, drawn over the same skinned mesh.
 *
 * `flesh` is the real, lit creature. A crawling noise mask discards whatever the light has not torn
 * open yet (`uCover` 0 = nothing, 1 = whole body), so partial exposure reads as wet patches.
 *
 * `veil` is all that is left while it hides, and it never fills in a silhouette:
 *  - medium/high: only the *difference* between the background and the background seen through the
 *    body is added, so where nothing bends, nothing changes. No blur, no tint.
 *  - low (no background copy to bend): the picture behind is multiplied by a faint ripple around 1,
 *    so it can never glow over darkness or turn into a grey ghost.
 * Neither writes depth: mist, beams and sprites behind the creature draw exactly as if it were not there.
 */
import * as THREE from 'three';

export interface UnseenUniforms {
  uTime: { value: number };
  /** 0 nothing torn open … 1 the whole creature is solid. */
  uCover: { value: number };
  /** Light is burning the veil: edges of the patches smoulder. */
  uBurn: { value: number };
  /** Background bend in metres at the body. 0 = truly invisible. */
  uWarp: { value: number };
  /** Glassy edge glint (caught in a torch beam). */
  uGlint: { value: number };
  /** Outline for Echo (ghost) viewers only. */
  uEcho: { value: number };
}

export interface UnseenMaterials {
  flesh: THREE.MeshStandardMaterial;
  veil: THREE.Material;
  uniforms: UnseenUniforms;
  refraction: boolean;
}

const NOISE = /* glsl */ `
float uHash(vec3 p) { p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float uNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(uHash(i), uHash(i + vec3(1,0,0)), f.x), mix(uHash(i + vec3(0,1,0)), uHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(uHash(i + vec3(0,0,1)), uHash(i + vec3(1,0,1)), f.x), mix(uHash(i + vec3(0,1,1)), uHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`;

const SKIN_VERTEX = /* glsl */ `
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 unseenWorld = modelMatrix * vec4(transformed, 1.0);
  vUnseenWorld = unseenWorld.xyz;
  vUnseenNormal = normalize(mat3(modelMatrix) * objectNormal);
  vUnseenRest = position;
  gl_Position = projectionMatrix * viewMatrix * unseenWorld;`;

/** Shared by both veils: how much the surface bends the light, softest at the outline. */
const VEIL_COMMON = /* glsl */ `
uniform float uTime;
uniform float uWarp;
uniform float uGlint;
uniform float uEcho;
varying vec3 vUnseenWorld;
varying vec3 vUnseenNormal;
varying vec3 vUnseenRest;
${NOISE}
// Thin waves travel across the shoulders. Both quality paths multiply
// this term by the existing movement warp so stillness stays invisible.
float wake(vec3 p) {
  float band = sin(p.y*28.0 + p.x*7.0 - uTime*4.1 + 2.2*sin(p.z*17.0 + uTime));
  return band * smoothstep(.25,1.45,p.y) * .21;
}
vec3 unseenLight(vec3 n, vec3 v, float facing) {
  float rim = pow(1.0 - facing, 3.2);
  float streak = smoothstep(0.42, 0.85, uNoise(vUnseenRest * vec3(16.0, 7.0, 16.0) + vec3(0.0, uTime * 0.7, uTime * 0.25)));
  vec3 glass = vec3(0.62, 0.74, 0.8) * rim * streak * uGlint;
  vec3 echo = vec3(1.0, 0.2, 0.28) * pow(1.0 - facing, 2.2) * uEcho;
  return glass + echo;
}`;

const REFRACT_FRAGMENT = /* glsl */ `
#include <common>
uniform sampler2D transmissionSamplerMap;
uniform mat4 projectionMatrix;
${VEIL_COMMON}
vec2 unseenScreen(vec3 world) { vec4 c = projectionMatrix * viewMatrix * vec4(world, 1.0); return c.xy / c.w * 0.5 + 0.5; }
void main() {
  vec3 n = normalize(vUnseenNormal);
  vec3 v = normalize(cameraPosition - vUnseenWorld);
  float facing = saturate(dot(n, v));
  // Tangential part of the normal bends the view; a slow boil keeps it alive.
  vec3 side = n - v * dot(n, v);
  float boil = uNoise(vUnseenRest * 11.0 + vec3(0.0, uTime * 1.3, 0.0)) - 0.5;
  float body = smoothstep(0.0, 0.55, facing);
  vec3 bend = (side * (0.75 + boil + wake(vUnseenRest)) + vec3(boil, -boil, boil) * 0.22) * body * uWarp;
  vec2 here = unseenScreen(vUnseenWorld);
  vec2 there = clamp(unseenScreen(vUnseenWorld + bend), vec2(0.002), vec2(0.998));
  vec3 straight = min(texture2D(transmissionSamplerMap, here).rgb, vec3(4.0));
  vec3 bent = min(texture2D(transmissionSamplerMap, there).rgb, vec3(4.0));
  // Bound the change so a bright lamp never smears across the body.
  vec3 delta = clamp(bent - straight, -straight * 0.75, straight * 1.5 + 0.02);
  gl_FragColor = vec4(delta + unseenLight(n, v, facing), 0.0);
}`;

const RIPPLE_FRAGMENT = /* glsl */ `
#include <common>
uniform float uAdditive;
${VEIL_COMMON}
void main() {
  vec3 n = normalize(vUnseenNormal);
  vec3 v = normalize(cameraPosition - vUnseenWorld);
  float facing = saturate(dot(n, v));
  if (uAdditive > 0.5) { gl_FragColor = vec4(unseenLight(n, v, facing), 0.0); return; }
  float boil = uNoise(vUnseenRest * vec3(9.0, 6.0, 9.0) + vec3(0.0, uTime * 1.5, 0.0)) - 0.5;
  float ripple = (n.y * 0.5 + boil + wake(vUnseenRest)) * smoothstep(0.0, 0.55, facing) * uWarp * 1.9;
  if (abs(ripple) < 0.006) discard;
  // The picture is still linear light here; the curve makes the ripple as strong as it was meant on screen.
  gl_FragColor = vec4(vec3(0.5 * pow(1.0 + clamp(ripple, -0.2, 0.2), 1.75)), 1.0);
}`;

const VEIL_VERTEX = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
varying vec3 vUnseenWorld;
varying vec3 vUnseenNormal;
varying vec3 vUnseenRest;
void main() {${SKIN_VERTEX}
}`;

function createFlesh(uniforms: UnseenUniforms): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.5, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;\nvGlow = aGlow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uTime; uniform float uCover; uniform float uBurn;
varying float vGlow; varying vec3 vRest;
${NOISE}
float unseenGrain(vec3 p) { return uNoise(p * vec3(70.0, 26.0, 70.0)) * 0.6 + uNoise(p * 150.0) * 0.4; }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
  if (uCover < 0.01) discard; // warm-up frames only compile the shader
  float tear = 1.0;
  if (uCover < 0.995) {
    vec3 q = vRest + vec3(0.0, -uTime * 0.035, uTime * 0.012);
    float n = uNoise(q * 8.0) * 0.6 + uNoise(q * 27.0) * 0.3 + uNoise(q * 80.0) * 0.1;
    tear = mix(0.2, 0.86, uCover) - n;
    if (tear < 0.0) discard;
  }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  // Mottling, dark veins and a fine leathery grain.
  float mottle = uNoise(vRest * 13.0) * 0.65 + uNoise(vRest * 37.0) * 0.35;
  float vein = 1.0 - smoothstep(0.0, 0.075, abs(uNoise(vRest * vec3(19.0, 10.0, 19.0) + 7.0) - 0.5));
  float skinMask = 1.0 - vGlow;
  diffuseColor.rgb *= mix(1.0, 0.52 + 0.8 * mottle, skinMask);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.42, 0.34, 0.42), vein * 0.6 * skinMask);
  float rag = 1.0 - smoothstep(0.0, 0.09, tear);
  diffuseColor.rgb *= 1.0 - 0.8 * rag;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = mix(clamp(0.3 + 0.5 * mottle, 0.3, 0.85), 0.12, vGlow);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  {
    float g0 = unseenGrain(vRest);
    vec3 dpx = dFdx(vViewPosition), dpy = dFdy(vViewPosition);
    float dx = dFdx(g0), dy = dFdy(g0);
    vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
    float det = dot(dpx, r1);
    // Fade the grain out with distance: it would only shimmer.
    float fine = 0.0022 * smoothstep(9.0, 2.0, length(vViewPosition)) * skinMask;
    normal = normalize(abs(det) * normal - sign(det) * fine * (dx * r1 + dy * r2));
  }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  totalEmissiveRadiance += vec3(0.62, 0.66, 0.52) * vGlow * 0.035 * smoothstep(0.5, 1.0, uCover);
  totalEmissiveRadiance += vec3(0.5, 0.13, 0.03) * rag * uBurn * 0.26;`);
  };
  material.customProgramCacheKey = () => 'unseen-flesh';
  return material;
}

/** Transmission makes the renderer hand this material a copy of everything opaque behind it. */
function createRefraction(uniforms: UnseenUniforms): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    transmission: 1, transparent: true, depthWrite: false, premultipliedAlpha: true, fog: false, toneMapped: false,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = VEIL_VERTEX;
    shader.fragmentShader = REFRACT_FRAGMENT;
  };
  material.customProgramCacheKey = () => 'unseen-veil-refract';
  return material;
}

function createRipple(uniforms: UnseenUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uAdditive: { value: 0 } } as unknown as Record<string, THREE.IUniform>,
    vertexShader: VEIL_VERTEX, fragmentShader: RIPPLE_FRAGMENT,
    transparent: true, depthWrite: false, toneMapped: false, fog: false,
    // out = 2 * src * dst: 0.5 leaves the picture alone.
    blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
}

export function createUnseenMaterials(refraction: boolean): UnseenMaterials {
  const uniforms: UnseenUniforms = {
    uTime: { value: 0 }, uCover: { value: 0 }, uBurn: { value: 0 }, uWarp: { value: 0 }, uGlint: { value: 0 }, uEcho: { value: 0 },
  };
  return { flesh: createFlesh(uniforms), veil: refraction ? createRefraction(uniforms) : createRipple(uniforms), uniforms, refraction };
}

/** Low quality only: light (glint, echo outline) has to be added, a ripple has to be multiplied. */
export function setRippleMode(handle: UnseenMaterials) {
  if (handle.refraction) return;
  const material = handle.veil as THREE.ShaderMaterial;
  const additive = handle.uniforms.uGlint.value > 0.01 || handle.uniforms.uEcho.value > 0.01;
  material.uniforms.uAdditive.value = additive ? 1 : 0;
  material.blendSrc = additive ? THREE.OneFactor : THREE.DstColorFactor;
  material.blendDst = additive ? THREE.OneFactor : THREE.SrcColorFactor;
}
