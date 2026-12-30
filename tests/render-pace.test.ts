import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { LIGHT_SLOTS, LightRig } from '../src/visual/lightRig';
import { MIN_SCALE, ResolutionScaler } from '../src/visual/quality';
import { installShaderTuning } from '../src/visual/shaderTuning';
import { cellIndices, splitByCell } from '../src/visual/staticMesh';

/** Plays frames on a screen of `hz`: a frame costs `fixed` ms plus `pixels` ms at full scale and waits for the next refresh. */
function play(scaler: ResolutionScaler, clock: { t: number }, seconds: number, hz: number, pixels: number, fixed = 1) {
  const refresh = 1000 / hz, end = clock.t + seconds * 1000, changes: Array<{ at: number; scale: number; lowerLevel?: boolean }> = [];
  const start = clock.t;
  let due = clock.t;
  while (clock.t < end) {
    due = Math.max(due + fixed + pixels * scaler.scale ** 2, clock.t);
    clock.t = Math.max(clock.t + refresh, Math.ceil(due / refresh - 1e-6) * refresh);
    const step = scaler.frame(clock.t);
    if (step) changes.push({ at: clock.t - start, ...step });
  }
  return changes;
}

describe('adaptive render scale', () => {
  it.each([48, 50, 57, 60, 120, 144])('leaves a comfortable %i Hz screen alone', (hz) => {
    const scaler = new ResolutionScaler();
    expect(play(scaler, { t: 1000 }, 20, hz, 4)).toEqual([]);
    expect(scaler.scale).toBe(1);
  });

  it('reacts within about a second and reaches 60 fps', () => {
    const scaler = new ResolutionScaler(), clock = { t: 1000 };
    const changes = play(scaler, clock, 3, 60, 22);
    expect(changes[0].at).toBeLessThan(1100);
    expect(changes[0].scale).toBeLessThan(1);
    expect(changes.some((c) => c.lowerLevel)).toBe(false);
    expect(1 + 22 * scaler.scale ** 2).toBeLessThan(17.5);
    expect(scaler.scale).toBeGreaterThanOrEqual(MIN_SCALE);
  });

  it('recovers step by step once the load is gone', () => {
    const scaler = new ResolutionScaler(), clock = { t: 1000 };
    play(scaler, clock, 3, 60, 22);
    const changes = play(scaler, clock, 60, 60, 6);
    expect(scaler.scale).toBe(1);
    for (let i = 1; i < changes.length; i++) expect(changes[i].at - changes[i - 1].at).toBeGreaterThan(3500);
  });

  it('does not see-saw at its limit', () => {
    const scaler = new ResolutionScaler(), clock = { t: 1000 };
    play(scaler, clock, 60, 60, 21);
    const changes = play(scaler, clock, 120, 60, 21);
    expect(changes.length).toBeLessThan(10);
    expect(scaler.scale).toBeGreaterThan(0.75);
  });

  it('asks for a lower level only when the smallest scale is still too slow', () => {
    const scaler = new ResolutionScaler();
    const changes = play(scaler, { t: 1000 }, 4, 60, 60);
    const ask = changes.find((c) => c.lowerLevel);
    expect(ask).toBeDefined();
    expect(ask!.scale).toBe(MIN_SCALE);
  });

  it('gives the sharpness back when pixels are not the problem', () => {
    const scaler = new ResolutionScaler();
    const changes = play(scaler, { t: 1000 }, 20, 60, 0, 30);
    expect(scaler.scale).toBe(1);
    expect(changes.some((c) => c.lowerLevel)).toBe(false);
    expect(changes.length).toBeLessThan(5);
  });

  it('on a fast screen gives up a little sharpness for its pace, not all of it', () => {
    const scaler = new ResolutionScaler(), clock = { t: 1000 };
    play(scaler, clock, 2, 144, 4);
    play(scaler, clock, 20, 144, 12);
    expect(scaler.scale).toBeGreaterThanOrEqual(0.85);
  });

  it('ignores single hitches and long stalls', () => {
    const scaler = new ResolutionScaler();
    let t = 1000;
    for (let i = 0; i < 1200; i++) { t += i % 60 === 30 ? 90 : i % 300 === 299 ? 4000 : 1000 / 60; expect(scaler.frame(t)).toBeNull(); }
  });
});

describe('light rig', () => {
  it('packs the lights that shine into view to the front and keeps their number constant', () => {
    const scene = new THREE.Scene(), rig = new LightRig(), camera = new THREE.PerspectiveCamera(70, 1, 0.1, 100);
    const lights = [[0, 0, -5, 0], [0, 0, -8, 10], [0, 0, 40, 10], [1, 0, -3, 5]].map(([x, y, z, intensity]) => {
      const light = new THREE.PointLight(0xffffff, intensity, 10); light.position.set(x, y, z); scene.add(light); return light;
    });
    scene.add(rig.group);
    rig.adopt(scene);
    scene.updateMatrixWorld(); camera.updateMatrixWorld();
    rig.pack(camera);
    const slots = rig.group.children as THREE.PointLight[];
    expect(slots).toHaveLength(LIGHT_SLOTS);
    expect(slots.map((s) => s.intensity).filter(Boolean)).toEqual([10, 5]);
    // Sources themselves are never drawn, or three would count them.
    for (const light of lights) expect(light.layers.test(camera.layers)).toBe(false);
    rig.release(scene);
    rig.pack(camera);
    expect(rig.active).toBe(0);
  });
});

describe('static geometry', () => {
  it('cuts a mesh into cells without losing a triangle', () => {
    const parent = new THREE.Group(), geometry = new THREE.PlaneGeometry(100, 100, 10, 10).rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
    mesh.castShadow = true;
    parent.add(mesh);
    const pieces = splitByCell(mesh, 25);
    expect(pieces.length).toBeGreaterThan(8);
    expect(parent.children).toEqual(pieces);
    expect(pieces.reduce((sum, p) => sum + p.geometry.index!.count, 0)).toBe(geometry.index!.count);
    for (const piece of pieces) { expect(piece.castShadow).toBe(true); expect(piece.geometry.boundingSphere!.radius).toBeLessThan(40); }
  });

  it('keeps the winding of every triangle', () => {
    expect(cellIndices([0, 0, 0, 1, 0, 0, 0, 0, 1], [0, 2, 1])).toEqual([Uint32Array.from([0, 2, 1])]);
  });
});

it('still finds the pieces of three it speeds up (an upgrade must fail here)', () => {
  installShaderTuning();
  expect(THREE.ShaderChunk.lights_fragment_begin).toContain('break;');
});
