import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { calculateMovementDelta, normalizeMovementIntent } from '../shared/gameRules';

const YAW_CASES = [
  ['zero', 0],
  ['positive quarter-turn', Math.PI / 2],
  ['negative quarter-turn', -Math.PI / 2],
  ['half-turn', Math.PI],
] as const;

function horizontalUnit(vector: THREE.Vector3): THREE.Vector3 {
  return new THREE.Vector3(vector.x, 0, vector.z).normalize();
}

function cameraBasis(yaw: number): { forward: THREE.Vector3; right: THREE.Vector3 } {
  const camera = new THREE.PerspectiveCamera();
  camera.rotation.set(0, yaw, 0, 'YXZ');
  camera.updateMatrixWorld(true);

  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  return { forward: horizontalUnit(forward), right: horizontalUnit(right) };
}

function movementDelta(forward: number, strafe: number, yaw: number): THREE.Vector3 {
  const intent = normalizeMovementIntent({
    forward,
    strafe,
    sprint: false,
    crouch: false,
    jump: false,
    yaw,
  });
  const { dx, dz } = calculateMovementDelta(intent, 'human', 1000, 1050);
  return new THREE.Vector3(dx, 0, dz);
}

function expectHorizontalDirection(actual: THREE.Vector3, expected: THREE.Vector3): void {
  const direction = horizontalUnit(actual);
  expect(direction.x).toBeCloseTo(expected.x, 6);
  expect(direction.z).toBeCloseTo(expected.z, 6);
}

describe('player movement directions follow the Three.js camera', () => {
  it.each(YAW_CASES)('moves forward along world camera forward at yaw %s', (_label, yaw) => {
    const { forward } = cameraBasis(yaw);
    expectHorizontalDirection(movementDelta(1, 0, yaw), forward);
  });

  it.each(YAW_CASES)('strafes right along world camera right at yaw %s', (_label, yaw) => {
    const { right } = cameraBasis(yaw);
    expectHorizontalDirection(movementDelta(0, 1, yaw), right);
  });

  it.each(YAW_CASES)('moves backward opposite world camera forward at yaw %s', (_label, yaw) => {
    const { forward } = cameraBasis(yaw);
    expectHorizontalDirection(movementDelta(-1, 0, yaw), forward.clone().negate());
  });

  it('normalizes diagonal movement to the same speed as a cardinal step', () => {
    const yaw = 0.37;
    const diagonal = movementDelta(1, 1, yaw);
    const cardinal = movementDelta(1, 0, yaw);

    expect(Math.hypot(diagonal.x, diagonal.z)).toBeCloseTo(Math.hypot(cardinal.x, cardinal.z), 6);
  });
});