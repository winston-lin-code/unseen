/**
 * The point lights that are really drawn. Everything that can shine (wards, lamps, the machine, flares,
 * muzzles, the carried flame) stays an ordinary PointLight that its owner moves and dims, but on a layer
 * no camera draws. Before each picture the ones that can reach it are copied, packed, into a fixed row of
 * lights, and the shader stops at the first dark one. So a pixel only pays for light it could receive,
 * and the number of lights three knows of never changes (a change would recompile every material).
 */
import * as THREE from 'three';

/** Every source there is at once: 5 of the map, the machine, the carried flame, 2 effects, 1 flash. */
export const LIGHT_SLOTS = 10;
/** Sources live here; cameras draw layer 0. */
const SOURCE_LAYER = 30;
/** Fainter than this (candela) lights nothing anyone could see. */
const DARK = 0.001;

export class LightRig {
  readonly group = new THREE.Group();
  private readonly sources = new Set<THREE.PointLight>();
  private readonly slots: THREE.PointLight[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly view = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere();
  /** Lights in the last picture (diagnostics). */
  active = 0;

  constructor() {
    this.group.name = 'light-rig';
    for (let i = 0; i < LIGHT_SLOTS; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 1, 2);
      light.matrixAutoUpdate = light.matrixWorldAutoUpdate = false;
      this.slots.push(light);
      this.group.add(light);
    }
  }

  /** Takes over every point light under `root`. */
  adopt(root: THREE.Object3D): void {
    root.traverse((object) => {
      const light = object as THREE.PointLight;
      if (!light.isPointLight || light.parent === this.group) return;
      light.layers.set(SOURCE_LAYER);
      this.sources.add(light);
    });
  }

  release(root: THREE.Object3D): void { root.traverse((object) => { this.sources.delete(object as THREE.PointLight); }); }

  /** Call with world matrices up to date (three's scene.onBeforeRender). */
  pack(camera: THREE.Camera): void {
    this.frustum.setFromProjectionMatrix(this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let used = 0;
    for (const source of this.sources) {
      if (!(source.intensity > DARK) || used >= LIGHT_SLOTS) continue;
      this.sphere.center.setFromMatrixPosition(source.matrixWorld);
      this.sphere.radius = source.distance;
      if (source.distance > 0 && !this.frustum.intersectsSphere(this.sphere)) continue;
      const slot = this.slots[used++];
      slot.color.copy(source.color);
      slot.intensity = source.intensity; slot.distance = source.distance; slot.decay = source.decay;
      slot.matrixWorld.setPosition(this.sphere.center);
    }
    this.active = used;
    for (; used < LIGHT_SLOTS; used++) this.slots[used].intensity = 0;
  }
}
