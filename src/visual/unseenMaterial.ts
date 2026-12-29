/**
 * The Unseen's body material. On medium/high it is a MeshPhysicalMaterial using transmission, so
 * the creature genuinely refracts the scene behind it (heat haze). On low it falls back to a
 * transparent fresnel shell. Both variants add an animated rim and a vertex "boil"; the entity is
 * never fully invisible (design guardrail) and becomes much clearer while revealed or marked.
 */
import * as THREE from 'three';

export interface UnseenUniforms {
  uTime: { value: number };
  /** 0 hidden … 1 fully manifested (reveal/marked). */
  uManifest: { value: number };
  /** Rim strength; already includes movement and proximity boosts. */
  uRim: { value: number };
  uRimColor: { value: THREE.Color };
}

export interface UnseenMaterial {
  material: THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial;
  uniforms: UnseenUniforms;
  refraction: boolean;
}

const HIDDEN_TINT = new THREE.Color(0xe9e1e4);
const MANIFEST_TINT = new THREE.Color(0x1c0709);

function patch(material: THREE.Material, uniforms: UnseenUniforms, lowFallback: boolean) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uManifest;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float boil = sin(position.y * 11.0 + uTime * 3.3) * cos(position.x * 9.0 - uTime * 2.7) * sin(position.z * 7.0 + uTime * 1.9);
        transformed += objectNormal * boil * (0.014 + 0.018 * uManifest);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uManifest;\nuniform float uRim;\nuniform vec3 uRimColor;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float unseenFres = pow(1.0 - saturate(abs(dot(normal, normalize(vViewPosition)))), 2.4);
        float unseenShimmer = 0.55 + 0.45 * sin(uTime * 7.0 + vViewPosition.y * 11.0 + vViewPosition.x * 5.0);
        totalEmissiveRadiance += uRimColor * unseenFres * uRim * unseenShimmer;
        ${lowFallback ? 'diffuseColor.a = clamp(diffuseColor.a + unseenFres * (0.25 + 0.5 * uManifest) * unseenShimmer, 0.0, 1.0);' : ''}`,
      );
  };
  material.customProgramCacheKey = () => (lowFallback ? 'unseen-low' : 'unseen-refract');
}

export function createUnseenMaterial(refraction: boolean, hazeNormal: THREE.Texture): UnseenMaterial {
  const uniforms: UnseenUniforms = {
    uTime: { value: 0 },
    uManifest: { value: 0 },
    uRim: { value: 0.25 },
    uRimColor: { value: new THREE.Color(0xff2a48) },
  };
  if (refraction) {
    const material = new THREE.MeshPhysicalMaterial({
      color: HIDDEN_TINT.clone(),
      roughness: 0.14,
      metalness: 0,
      transmission: 1,
      thickness: 0.45,
      ior: 1.22,
      specularIntensity: 0.7,
      attenuationColor: new THREE.Color(0xffd2da),
      attenuationDistance: 2.5,
      normalMap: hazeNormal,
      normalScale: new THREE.Vector2(0.7, 0.7),
    });
    patch(material, uniforms, false);
    return { material, uniforms, refraction };
  }
  const material = new THREE.MeshStandardMaterial({
    color: 0x2a1418,
    roughness: 0.3,
    metalness: 0.1,
    transparent: true,
    opacity: 0.12,
    depthWrite: false,
    normalMap: hazeNormal,
    normalScale: new THREE.Vector2(0.5, 0.5),
  });
  patch(material, uniforms, true);
  return { material, uniforms, refraction };
}

/**
 * Applies a manifest level (0..1) plus extra rim (movement / proximity) to the material.
 * Called every frame per entity; allocation free.
 */
export function applyUnseenState(handle: UnseenMaterial, time: number, manifest: number, rimBoost: number) {
  const m = Math.max(0, Math.min(1, manifest));
  handle.uniforms.uTime.value = time;
  handle.uniforms.uManifest.value = m;
  handle.uniforms.uRim.value = 0.22 + rimBoost + m * 1.5;
  if (handle.refraction) {
    const material = handle.material as THREE.MeshPhysicalMaterial;
    material.color.copy(HIDDEN_TINT).lerp(MANIFEST_TINT, m);
    // Never drop to 0: switching transmission on/off would recompile the shader.
    material.transmission = 1 - m * 0.72;
    material.thickness = 0.45 + m * 0.6;
    material.normalScale.setScalar(0.7 - m * 0.35);
  } else {
    handle.material.opacity = 0.12 + m * 0.76;
  }
}
