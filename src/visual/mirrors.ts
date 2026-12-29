/**
 * Wall mirrors: dark, aged glass in a frame. A mirror reveals ONLY the Unseen: while it stands in
 * front of the glass, a solid dark silhouette is drawn "behind" the glass at its reflected pose.
 *
 * Cheap by construction (no Reflector render pass, no stencil): the reflected figure's vertices are
 * projected along the view ray onto the glass plane in the vertex shader, so the picture has exactly
 * the parallax of a real reflection but the depth of the glass (walls in front still occlude it),
 * and the fragment shader clips it to the glass rectangle.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MapMirror } from '../../shared/wave3';
import type { MapTheme } from './mapMood';
import { type MirrorFrame, mirrorFrame, mirrorReflectionStrength, mirrorRotation, mirrorSignedDistance, reflectAcrossMirror, reflectYaw } from './wave3Math';
import type { TextureLibrary } from './textures';

let silhouetteBody: THREE.BufferGeometry | undefined;
let silhouetteEyes: THREE.BufferGeometry | undefined;

/**
 * The Unseen as one merged solid (tall, hunched, long arms): used by mirrors and the polaroid.
 * Feet at y = 0, facing -z. Shared; never dispose.
 */
export function unseenSilhouetteGeometry(): { body: THREE.BufferGeometry; eyes: THREE.BufferGeometry } {
  if (!silhouetteBody || !silhouetteEyes) {
    const parts: THREE.BufferGeometry[] = [];
    const place = (g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
      g.scale(sx, sy, sz);
      g.rotateX(rx); g.rotateZ(rz);
      g.translate(x, y, z);
      // mergeGeometries needs matching attributes: drop uvs.
      g.deleteAttribute('uv');
      parts.push(g);
    };
    place(new THREE.CapsuleGeometry(0.17, 0.62, 4, 10), 0, 1.5, 0, -0.28, 0, 1, 1, 0.7);
    place(new THREE.SphereGeometry(0.13, 12, 10), 0, 1.98, -0.2, 0, 0, 0.82, 1.4, 1);
    place(new THREE.CapsuleGeometry(0.052, 0.98, 3, 6).translate(0, -0.54, 0), -0.25, 1.76, -0.1, -0.15, -0.14);
    place(new THREE.CapsuleGeometry(0.052, 0.98, 3, 6).translate(0, -0.54, 0), 0.25, 1.76, -0.1, -0.15, 0.14);
    place(new THREE.CapsuleGeometry(0.07, 0.92, 3, 6).translate(0, -0.52, 0), -0.1, 1.08, 0.04);
    place(new THREE.CapsuleGeometry(0.07, 0.92, 3, 6).translate(0, -0.52, 0), 0.1, 1.08, 0.04);
    silhouetteBody = mergeGeometries(parts, false)!;
    for (const p of parts) p.dispose();
    const eyes = [-1, 1].map((side) => {
      const g = new THREE.SphereGeometry(0.024, 8, 6).translate(side * 0.045, 2.0, -0.31);
      g.deleteAttribute('uv');
      return g;
    });
    silhouetteEyes = mergeGeometries(eyes, false)!;
    for (const g of eyes) g.dispose();
    silhouetteBody.userData.shared = true;
    silhouetteEyes.userData.shared = true;
  }
  return { body: silhouetteBody, eyes: silhouetteEyes };
}

const reflectVertex = /* glsl */ `
uniform vec3 uCenter;
uniform vec3 uNormal;
uniform vec3 uTangent;
varying vec2 vLocal;
varying float vRim;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 dir = wp.xyz - cameraPosition;
  float denom = dot(dir, uNormal);
  denom = abs(denom) < 1e-4 ? -1e-4 : denom;
  float t = clamp(dot(uCenter - cameraPosition, uNormal) / denom, 0.0, 1.0);
  vec3 q = cameraPosition + dir * t + uNormal * 0.006;
  vLocal = vec2(dot(q - uCenter, uTangent), q.y - uCenter.y);
  vec3 n = normalize(mat3(modelMatrix) * normal);
  vRim = 1.0 - abs(dot(n, normalize(-dir)));
  gl_Position = projectionMatrix * viewMatrix * vec4(q, 1.0);
}`;

const reflectFragment = /* glsl */ `
uniform vec2 uHalf;
uniform vec3 uColor;
uniform vec3 uRimColor;
uniform float uOpacity;
varying vec2 vLocal;
varying float vRim;
void main() {
  if (abs(vLocal.x) > uHalf.x || abs(vLocal.y) > uHalf.y) discard;
  float edge = smoothstep(0.0, 0.05, min(uHalf.x - abs(vLocal.x), uHalf.y - abs(vLocal.y)));
  vec3 color = uColor + uRimColor * pow(vRim, 2.5);
  gl_FragColor = vec4(color, uOpacity * edge);
}`;

interface MirrorEntry {
  frame: MirrorFrame;
  body: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  eyes: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  strength: number;
}

export class MirrorVisuals {
  readonly root = new THREE.Group();
  private readonly entries: MirrorEntry[] = [];
  private readonly owned: Array<{ dispose(): void }> = [];
  private readonly scratch = { x: 0, y: 0, z: 0 };

  constructor(private readonly textures: TextureLibrary) {}

  get count() { return this.entries.length; }

  /** Rebuild for a map (mirrors are map data). */
  build(mirrors: readonly MapMirror[] | undefined, theme: MapTheme) {
    this.clear();
    if (!mirrors?.length) return;
    const glass = new THREE.MeshStandardMaterial({ map: this.textures.agedGlass(), color: 0x7d8588, metalness: 0.9, roughness: 0.2, emissive: 0x0d0f10, emissiveIntensity: 1 });
    const frameColor = theme === 'manor' ? 0x6b5326 : theme === 'suburb' ? 0x4a3826 : 0x3c4042;
    const frame = new THREE.MeshStandardMaterial({ color: frameColor, metalness: theme === 'manor' ? 0.75 : 0.35, roughness: theme === 'manor' ? 0.45 : 0.6 });
    this.owned.push(glass, frame);
    const { body, eyes } = unseenSilhouetteGeometry();
    for (const mirror of mirrors) {
      const f = mirrorFrame(mirror);
      const group = new THREE.Group();
      group.position.set(f.cx, f.cy, f.cz);
      group.rotation.y = mirrorRotation(mirror.facing);
      const glassGeo = new THREE.PlaneGeometry(mirror.width, mirror.height);
      const glassMesh = new THREE.Mesh(glassGeo, glass);
      glassMesh.position.z = 0.002;
      const border = 0.09;
      const bars = [
        new THREE.BoxGeometry(mirror.width + border * 2, border, 0.05).translate(0, mirror.height / 2 + border / 2, 0),
        new THREE.BoxGeometry(mirror.width + border * 2, border, 0.05).translate(0, -mirror.height / 2 - border / 2, 0),
        new THREE.BoxGeometry(border, mirror.height, 0.05).translate(mirror.width / 2 + border / 2, 0, 0),
        new THREE.BoxGeometry(border, mirror.height, 0.05).translate(-mirror.width / 2 - border / 2, 0, 0),
      ];
      const frameGeo = mergeGeometries(bars, false)!;
      for (const b of bars) b.dispose();
      const frameMesh = new THREE.Mesh(frameGeo, frame);
      this.owned.push(glassGeo, frameGeo);
      group.add(glassMesh, frameMesh);
      this.root.add(group);

      const uniforms = () => ({
        uCenter: { value: new THREE.Vector3(f.cx, f.cy, f.cz) },
        uNormal: { value: new THREE.Vector3(f.nx, 0, f.nz) },
        uTangent: { value: new THREE.Vector3(f.tx, 0, f.tz) },
        uHalf: { value: new THREE.Vector2(f.halfW, f.halfH) },
        uColor: { value: new THREE.Color(0x020203) },
        uRimColor: { value: new THREE.Color(0x1a0608) },
        uOpacity: { value: 0 },
      });
      const bodyMaterial = new THREE.ShaderMaterial({ uniforms: uniforms(), vertexShader: reflectVertex, fragmentShader: reflectFragment, transparent: true, depthWrite: false });
      const eyeMaterial = new THREE.ShaderMaterial({ uniforms: uniforms(), vertexShader: reflectVertex, fragmentShader: reflectFragment, transparent: true, depthWrite: false });
      (eyeMaterial.uniforms.uColor.value as THREE.Color).set(0xd8dccf);
      (eyeMaterial.uniforms.uRimColor.value as THREE.Color).set(0x000000);
      this.owned.push(bodyMaterial, eyeMaterial);
      const bodyMesh = new THREE.Mesh(body, bodyMaterial);
      const eyeMesh = new THREE.Mesh(eyes, eyeMaterial);
      for (const m of [bodyMesh, eyeMesh]) { m.frustumCulled = false; m.visible = false; }
      bodyMesh.renderOrder = 7;
      eyeMesh.renderOrder = 8;
      this.root.add(bodyMesh, eyeMesh);
      this.entries.push({ frame: f, body: bodyMesh, eyes: eyeMesh, strength: 0 });
    }
  }

  clear() {
    for (const r of this.owned) r.dispose();
    this.owned.length = 0;
    this.entries.length = 0;
    this.root.clear();
  }

  /**
   * Per frame. `entity` is the Unseen's displayed position/yaw (undefined = none or dead), `camera`
   * the viewer position. Reflection fades in/out softly; nothing is drawn behind the viewer's back.
   */
  update(dt: number, time: number, entity: { x: number; y: number; z: number; yaw: number } | undefined, camera: THREE.Vector3) {
    for (const e of this.entries) {
      const target = entity ? mirrorReflectionStrength(e.frame, entity) : 0;
      e.strength += (target - e.strength) * Math.min(1, dt * (target > e.strength ? 6 : 3));
      const viewerInFront = mirrorSignedDistance(e.frame, camera.x, camera.z) > 0.05;
      const show = !!entity && e.strength > 0.01 && viewerInFront;
      e.body.visible = show;
      e.eyes.visible = show;
      if (!show || !entity) continue;
      reflectAcrossMirror(e.frame, entity, this.scratch);
      const yaw = reflectYaw(e.frame, entity.yaw);
      for (const mesh of [e.body, e.eyes]) {
        mesh.position.set(this.scratch.x, this.scratch.y, this.scratch.z);
        mesh.rotation.set(0, yaw, Math.sin(time * 0.7) * 0.03);
        mesh.updateMatrixWorld();
      }
      e.body.material.uniforms.uOpacity.value = 0.94 * e.strength;
      e.eyes.material.uniforms.uOpacity.value = e.strength * (0.75 + 0.25 * Math.sin(time * 2.3));
    }
  }

  /** Mirrors currently showing the Unseen (diagnostics / tests in the browser). */
  get showing() { return this.entries.filter((e) => e.body.visible).length; }
}
