/**
 * One of everything that can walk on during a round, never shown. While it hangs (invisible) in the scene
 * its shaders are compiled with the map's, in the lobby, and stay compiled for as long as the page lives:
 * the first soldier, claw, bottle or ward of a round then costs nothing extra.
 */
import * as THREE from 'three';
import type { PlayerState, PropState, WardState } from '../../shared/protocol';
import { createAvatar, type AvatarContext } from './avatars';
import { NoiseVisuals } from './effects';
import { ObjectiveVisuals } from './objectives';
import type { PropVisuals } from './props';
import type { TextureLibrary } from './textures';

const PROPS: PropState['kind'][] = ['chair', 'crate', 'case', 'barrier', 'bottle'];

function actor(id: string, over: Partial<PlayerState>): PlayerState {
  return {
    id, name: '', role: 'human', position: { x: 0, y: 0, z: 0 }, rotation: 0, health: 100, alive: true, crouching: false,
    revealUntil: 0, markedUntil: 0, stunHits: 0, ready: false, lastInputAt: 0, ...over,
  };
}

export function createWarmStage(textures: TextureLibrary, props: PropVisuals, cameraPosition: THREE.Vector3): THREE.Group {
  const stage = new THREE.Group();
  stage.name = 'warm-stage';
  const cast: Array<[PlayerState, boolean]> = [
    [actor('warm-human', {}), true],
    [actor('warm-soldier', { weapon: { equipped: 'rifle', primary: 'rifle', ammo: { rifle: { mag: 1, reserve: 0 } } } }), true],
    [actor('warm-unseen', { role: 'entity' }), true],
    [actor('warm-unseen-low', { role: 'entity' }), false],
  ];
  for (const [player, refraction] of cast) {
    const context: AvatarContext = { textures, refraction, cameraPosition };
    const avatar = createAvatar(player, context);
    avatar.place(player, true);
    avatar.update(player, 0, 0, 1 / 60, true);
    stage.add(avatar.group);
  }
  for (const kind of PROPS) stage.add(props.create(kind));
  stage.add(new NoiseVisuals().create('whisper', 0, 1).mesh);
  const objectives = new ObjectiveVisuals(textures);
  const ward: WardState = { id: 'warm-ward', label: '', position: { x: 0, y: 0, z: 0 }, lit: true, progress: 1, region: 1 };
  objectives.syncWards([ward], [], 0);
  stage.add(objectives.root);
  stage.visible = false;
  stage.updateMatrixWorld(true);
  stage.matrixWorldAutoUpdate = false;
  return stage;
}

/**
 * Draws the whole scene once, hidden things included, into a picture of a few pixels: compiling is not
 * all a driver does late; it also uploads geometry and textures and finishes programs on their first draw.
 */
export function drawEverythingOnce(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
  const hidden: THREE.Object3D[] = [], culled: THREE.Object3D[] = [];
  scene.traverse((object) => {
    if (!object.visible) { hidden.push(object); object.visible = true; }
    if (object.frustumCulled) { culled.push(object); object.frustumCulled = false; }
  });
  const target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType }), before = renderer.getRenderTarget();
  try {
    renderer.shadowMap.needsUpdate = true;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
  } finally {
    renderer.setRenderTarget(before);
    for (const object of hidden) object.visible = false;
    for (const object of culled) object.frustumCulled = true;
    target.dispose();
  }
}
