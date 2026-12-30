/**
 * Render-only dressing for the Research Facility. The facility layout (shared/maps/facility.ts)
 * is stable; these positions were carried over from the original client and sit against its walls.
 * Nothing here has collision. Other maps are dressed generically from their data.
 */
import * as THREE from 'three';
import type { GrayboxMap, MapBox, MapLabel } from '../../shared/maps/types';
import { layoutPoint, scaleBox } from '../../shared/maps/scale';
import type { PlannedLight } from './mapMood';

let detailCount = 0;
function detail(x: number, y: number, z: number, w: number, h: number, d: number, color: number, material: MapBox['material']): MapBox {
  return { id: `facility-dressing-${detailCount++}`, kind: 'detail', position: { x, y, z }, size: { x: w, y: h, z: d }, color, material };
}

export function facilityDressingBoxes(map: GrayboxMap, ceiling = 4): MapBox[] {
  detailCount = 0;
  const boxes: MapBox[] = [];
  const s = map.layoutScale ?? 1;
  const free = (box: MapBox) => boxes.push(scaleBox(box, s));
  const onWall = (box: MapBox) => { const p = layoutPoint(map, box.position.x, box.position.z); boxes.push({ ...box, position: { ...box.position, ...p } }); };
  // Ceiling cable runs and vents.
  free(detail(-16, ceiling - 0.28, -7, 0.07, 0.07, 11, 0x2d3839, 'metal'));
  free(detail(12, ceiling - 0.28, -7, 0.07, 0.07, 13, 0x2d3839, 'metal'));
  free(detail(2, ceiling - 0.28, 15, 24, 0.07, 0.07, 0x2d3839, 'metal'));
  for (const [x, z] of [[-20, -10], [0, -20], [16, -10], [24, 10]] as const) free(detail(x, ceiling - 0.08, z, 1.4, 0.08, 0.85, 0x596266, 'metal'));
  // Structural beams: they give the tall ceiling a scale the eye can read down a long hall.
  const { minX, maxX, minZ, maxZ } = map.bounds;
  for (let z = minZ + 5.5 * s; z < maxZ - 2; z += 5.5 * s) {
    boxes.push(detail((minX + maxX) / 2, ceiling - 0.17, z, maxX - minX - 1.6, 0.34, 0.3, 0x6b7472, 'metal'));
  }
  // Warning plates and conduits mounted on existing walls.
  onWall(detail(17.96, 2.65, -10, 0.035, 0.16, 2.2, 0x8d4e43, 'brick'));
  onWall(detail(17.96, 2.65, 12, 0.035, 0.16, 2.2, 0x8d4e43, 'brick'));
  for (const x of [-10, -2, 6]) onWall(detail(x, (2.54 + ceiling) / 2, -12.735, 0.07, ceiling - 2.54, 0.035, 0x465357, 'metal'));
  // Balconies (visual vertical spaces).
  for (const [x, z, w] of [[-17, -8, 7], [17, -15, 8]] as const) {
    const slab = scaleBox(detail(x, 3.4, z, w, 0.18, 5, 0x343a3c, 'metal'), s);
    boxes.push(slab);
    // Hung from the ceiling, not floating.
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      boxes.push(detail(slab.position.x + sx * (slab.size.x / 2 - 0.2), (3.4 + ceiling) / 2, slab.position.z + sz * (slab.size.z / 2 - 0.2), 0.08, ceiling - 3.4, 0.08, 0x343a3c, 'metal'));
    }
  }
  // Lab benches, cases and a table: environmental storytelling.
  for (let i = 0; i < 5; i++) free(detail(-12 + i * 2.2, 0.6, -16, 1.5, 1.2, 0.7, 0x66716d, 'metal'));
  for (let i = 0; i < 3; i++) free(detail(22 + i * 1.5, 0.8, 8, 1.2, 1.6, 0.9, 0x353d42, 'metal'));
  free(detail(0, 1, -19, 5, 0.3, 0.45, 0x59625d, 'metal'));
  // Courtyard industrial blocks.
  free(detail(-27, 0.6, 19, 4, 1.2, 2, 0x884b40, 'brick'));
  free(detail(27, 0.6, -17, 4, 1.2, 2, 0x884b40, 'brick'));
  return boxes;
}

export function facilityDressingLights(map: GrayboxMap, ceiling: number, practicalScale: number): PlannedLight[] {
  const s = map.layoutScale ?? 1;
  const fixtures: Array<[string, number, number, number, number, boolean]> = [
    ['reception', -20, 11, 0xffc184, 1.0, false],
    ['lab', -8, -8, 0x8fd1d2, 0.95, true],
    ['containment', 20, 1, 0xff6a62, 0.9, false],
    ['breakroom', -4, 14, 0xaec99a, 0.8, true],
    ['security', 20, -12, 0xa4c7df, 0.9, false],
  ];
  const lights: PlannedLight[] = fixtures.map(([id, x, z, color, intensity, faulty], index) => ({
    id: `facility-${id}`,
    position: { x: x * s, y: ceiling - 0.06, z: z * s },
    color,
    // Rooms grew with the layout and the fixtures hang higher: reach and output follow.
    intensity: intensity * practicalScale * (ceiling / 4) ** 2,
    distance: 13 * s,
    style: 'ceiling',
    faulty,
    seed: index * 0.173 + 0.05,
    coneHeight: ceiling - 0.06,
  }));
  for (const [x, z, index] of [[-29.05, 4, 0], [29.05, -4, 1], [0, -21.05, 2]] as const) {
    lights.push({
      id: `facility-emergency-${index}`,
      position: { ...layoutPoint(map, x, z), y: 2.25 },
      color: 0xff3a30,
      intensity: 0.5 * practicalScale,
      distance: 7,
      style: 'emergency',
      faulty: false,
      seed: 0.3 + index * 0.21,
      coneHeight: 0,
    });
  }
  return lights;
}

export function facilityDressingLabels(map: GrayboxMap): MapLabel[] {
  return ([
    { id: 'facility-sign-reception', text: 'Reception', position: { x: -20, y: 2.4, z: 21 }, facing: 'south' },
    { id: 'facility-sign-lab', text: 'Lab 01', position: { x: -11, y: 2.4, z: -20 }, facing: 'north' },
    { id: 'facility-sign-security', text: 'Security', position: { x: 20, y: 2.4, z: -20 }, facing: 'north' },
    { id: 'facility-sign-containment', text: 'Containment', position: { x: 27, y: 2.4, z: -1 }, facing: 'west' },
    { id: 'facility-sign-maintenance', text: 'Maintenance', position: { x: -28, y: 2.4, z: 10 }, facing: 'east' },
    { id: 'facility-sign-breakroom', text: 'Break Room', position: { x: 3, y: 2.4, z: 20 }, facing: 'south' },
  ] as MapLabel[]).map(label => ({ ...label, position: { ...label.position, ...layoutPoint(map, label.position.x, label.position.z) } }) as MapLabel);
}

/** Wall consoles, coloured route inlays and door thresholds. */
export function addFacilityDecor(group: THREE.Group, map: GrayboxMap) {
  const s = map.layoutScale ?? 1;
  const casing = new THREE.MeshStandardMaterial({ color: 0x343e40, roughness: 0.62, metalness: 0.3 });
  const shellGeo = new THREE.BoxGeometry(1.05, 1.38, 0.07);
  const screenGeo = new THREE.BoxGeometry(0.78, 0.47, 0.018);
  const stripGeo = new THREE.BoxGeometry(0.84, 0.035, 0.02);
  const ledGeo = new THREE.BoxGeometry(0.1, 0.1, 0.025);
  const screens = new Map<number, THREE.MeshStandardMaterial>();
  const screenMaterial = (accent: number) => {
    let material = screens.get(accent);
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color: 0x0a1414, emissive: accent, emissiveIntensity: 0.9, roughness: 0.2 });
      screens.set(accent, material);
    }
    return material;
  };
  const idle = new THREE.MeshStandardMaterial({ color: 0x4a524f, roughness: 0.5 });
  for (const [x, y, z, rotation, accent] of [
    [-10, 1.85, -12.735, 0, 0x5fb8b8], [-2, 1.85, -12.735, 0, 0x5fbdb6], [6, 1.85, -12.735, 0, 0x5fbdb6],
    [28.035, 1.85, -7, Math.PI / 2, 0xe1a35b], [-5, 1.85, 17.265, 0, 0xb98d5e],
  ] as const) {
    const consoleGroup = new THREE.Group();
    const at = layoutPoint(map, x, z);
    consoleGroup.position.set(at.x, y, at.z);
    consoleGroup.rotation.y = rotation;
    const screen = screenMaterial(accent);
    consoleGroup.add(new THREE.Mesh(shellGeo, casing));
    const upper = new THREE.Mesh(screenGeo, screen); upper.position.set(0, 0.27, 0.044); consoleGroup.add(upper);
    const strip = new THREE.Mesh(stripGeo, screen); strip.position.set(0, -0.08, 0.05); consoleGroup.add(strip);
    for (let i = 0; i < 3; i++) {
      const led = new THREE.Mesh(ledGeo, i === 0 ? screen : idle);
      led.position.set(-0.25 + i * 0.25, -0.34, 0.052);
      consoleGroup.add(led);
    }
    group.add(consoleGroup);
  }

  // Route inlays and door markers: thin, low-contrast guides for wayfinding.
  const inlayGeo = new THREE.PlaneGeometry(1, 1);
  const inlay = (x: number, z: number, w: number, d: number, color: number, opacity: number, rotation = 0) => {
    const material = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const m = new THREE.Mesh(inlayGeo, material);
    m.rotation.set(-Math.PI / 2, 0, rotation);
    m.scale.set(w > 1.2 ? w * s : w, d > 1.2 ? d * s : d, 1);
    m.position.set(x * s, 0.028, z * s);
    m.renderOrder = 1;
    group.add(m);
  };
  inlay(-20, 8, 0.075, 8, 0xc49a5d, 0.58);
  inlay(-8, -7, 0.075, 10, 0x66b8bb, 0.52);
  inlay(22, 0, 0.075, 10, 0xc65b50, 0.58);
  inlay(3, 14, 0.075, 5, 0x9caf8c, 0.46);
  for (const [x, z, w] of [[-20, -7, 4.6], [-8, -1, 4.6], [22, -7, 4.6], [-22, 7, 4.6]] as const) inlay(x, z, w, 0.055, 0xb46a4f, 0.48);
  for (const [x, z, color] of [[-20, 6, 0xc49a5d], [-8, -1, 0x66b8bb], [22, -7, 0xc65b50]] as const) {
    inlay(x, z, 1.45, 0.09, color, 0.68);
    inlay(x - 0.69, z - 0.16, 0.07, 1.05, color, 0.6);
    inlay(x + 0.69, z + 0.16, 0.07, 1.05, color, 0.6);
  }
}
