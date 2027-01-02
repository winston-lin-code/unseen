import { passageLights } from './passages';
/**
 * Builds the static, render-only scene for any GrayboxMap from its data:
 *  - boxes and floors merged into one draw call per surface type (vertex colours carry each box's
 *    colour plus a cheap floor-contact occlusion gradient; textures use world-space UVs),
 *  - practical lights from atmosphere cues (plus lamp posts detected from geometry) with fixtures,
 *    halos, fake volumetric cones and flicker; only the first N get real point lights,
 *  - set dressing and in-world signs (placeDressing.ts), grime decals, a ceiling for indoor maps, sky/treeline/ground for outdoor maps,
 *    portraits on long manor walls, road dashes and puddles on asphalt.
 * Nothing here affects collision; the server stays authoritative for the map.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { GrayboxMap, MapBox, MapFloor } from '../../shared/maps/types';
import { groundAt } from '../../shared/maps/mapRules';
import type { BlackoutState } from '../../shared/protocol';
import { boxFaceUvScale, ceilingAt, ceilingHeight, ceilingPlanes, doorHeaders, flickerValue, hash01, type MapMood, type MapTheme, moodForMap, type PlannedLight, planMapLights } from './mapMood';
import { addFacilityDecor, facilityDressingBoxes, facilityDressingLights } from './facilityDressing';
import { sterlingLights, lightInteriors } from './sterlingLight';
import { dressPlace } from './placeDressing';
import { dressWalls } from './wallDressing';
import { dressHollowLane, type DeadSpot, isHollowLane, laneSurface, redrawnHere, updateLane } from './hollowLane';
import { depthFirst, depthOnlyMaterial, splitByCell } from './staticMesh';
import type { SurfaceKind, TextureLibrary } from './textures';

interface SurfaceSpec { tile: number; roughness: number; metalness: number; bump: number }

const SURFACES: Record<SurfaceKind, SurfaceSpec> = {
  concrete: { tile: 3, roughness: 0.92, metalness: 0.02, bump: 0.5 },
  plaster: { tile: 2.5, roughness: 0.88, metalness: 0, bump: 0.35 },
  wood: { tile: 2.4, roughness: 0.7, metalness: 0, bump: 0.5 },
  metal: { tile: 2.5, roughness: 0.46, metalness: 0.45, bump: 0.4 },
  glass: { tile: 2, roughness: 0.08, metalness: 0.3, bump: 0 },
  asphalt: { tile: 4, roughness: 0.84, metalness: 0, bump: 0.7 },
  vegetation: { tile: 1.6, roughness: 0.95, metalness: 0, bump: 1.2 },
  brick: { tile: 2, roughness: 0.9, metalness: 0, bump: 0.8 },
  tile: { tile: 2.56, roughness: 0.55, metalness: 0, bump: 0.4 },
  carpet: { tile: 3.2, roughness: 0.98, metalness: 0, bump: 0.25 },
  ceiling: { tile: 2.4, roughness: 0.95, metalness: 0, bump: 0.4 },
  grass: { tile: 3, roughness: 0.97, metalness: 0, bump: 0.8 },
};

export interface BuiltLight {
  planned: PlannedLight;
  light?: THREE.PointLight;
  emissive?: THREE.MeshStandardMaterial;
  emissiveBase: number;
  glow: THREE.SpriteMaterial;
  glowBase: number;
  cone?: THREE.ShaderMaterial;
  coneBase: number;
  /** 0..1 blackout strength set by the world each frame (lights die and spark). */
  dim?: number;
  bakedPower?: { values: Float32Array; index: number };
  /** What is drawn of it, for a lamp that swings. */
  parts: THREE.Object3D[];
}

export interface BuiltMap {
  group: THREE.Group;
  lights: BuiltLight[];
  mood: MapMood;
  theme: MapTheme;
  /** A place with a life of its own (Hollow Lane): once per frame. */
  update?(time: number, blackouts: readonly BlackoutState[] | undefined, serverNow: number, entityVision?: number, dead?: DeadSpot): void;
}

const coneVertex = /* glsl */ `
varying float vY;
varying vec3 vNormalV;
varying vec3 vView;
void main() {
  vY = position.y;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormalV = normalize(normalMatrix * normal);
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

const coneFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
varying float vY;
varying vec3 vNormalV;
varying vec3 vView;
void main() {
  float facing = abs(dot(normalize(vNormalV), normalize(vView)));
  float d = length(vView);
  float fall = smoothstep(-1.0, -0.02, vY);
  float a = uIntensity * pow(facing, 1.8) * fall * fall * smoothstep(0.6, 3.0, d) * exp(-d * 0.045);
  gl_FragColor = vec4(uColor * a, a);
}`;

function floorHeight(surface: SurfaceKind) {
  if (surface === 'grass' || surface === 'vegetation') return 0.006;
  if (surface === 'asphalt') return 0.012;
  if (surface === 'concrete') return 0.018;
  if (surface === 'wood') return 0.024;
  if (surface === 'carpet') return 0.026;
  return 0.022;
}

function floorSurface(floor: MapFloor): SurfaceKind {
  return floor.material === 'vegetation' ? 'grass' : floor.material;
}

const tmpColor = new THREE.Color();
const tmpHsl = { h: 0, s: 0, l: 0 };
/** Map palettes are authored dark; keep a readable albedo floor so lit surfaces read in the gloom. */
export const ALBEDO_LIGHTNESS_FLOOR = 0.34;
function setAlbedo(hex: number) {
  tmpColor.setHex(hex);
  tmpColor.getHSL(tmpHsl);
  if (tmpHsl.l < ALBEDO_LIGHTNESS_FLOOR) tmpColor.setHSL(tmpHsl.h, tmpHsl.s, ALBEDO_LIGHTNESS_FLOOR * 0.6 + tmpHsl.l * 0.4);
  return tmpColor;
}

/** BoxGeometry translated to world space with world-scale UVs and occlusion-tinted vertex colours. */
function boxGeometry(box: MapBox, tile: number, ceiling: number | undefined) {
  const geometry = new THREE.BoxGeometry(box.size.x, box.size.y, box.size.z);
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
  const scales = boxFaceUvScale(box.size, tile);
  const offsetU = hash01(box.id) * 7.3;
  const offsetV = hash01(`${box.id}:v`) * 5.1;
  for (let face = 0; face < 6; face++) {
    const [su, sv] = scales[face];
    for (let v = 0; v < 4; v++) {
      const i = face * 4 + v;
      uv.setXY(i, uv.getX(i) * su + offsetU, uv.getY(i) * sv + offsetV);
    }
  }
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(position.count * 3);
  setAlbedo(box.color);
  const variation = 0.93 + hash01(`${box.id}:tone`) * 0.12;
  const bottom = box.position.y - box.size.y / 2;
  const grounded = bottom < 0.25;
  for (let i = 0; i < position.count; i++) {
    const worldY = position.getY(i) + box.position.y;
    let ao = 1;
    if (grounded && worldY - bottom < 0.05) ao = box.kind === 'detail' ? 0.75 : 0.55;
    if (ceiling !== undefined && worldY > ceiling - 0.1 && box.size.y > 2) ao *= 0.78;
    colors[i * 3] = tmpColor.r * variation * ao;
    colors[i * 3 + 1] = tmpColor.g * variation * ao;
    colors[i * 3 + 2] = tmpColor.b * variation * ao;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.translate(box.position.x, box.position.y, box.position.z);
  return geometry;
}

function planeGeometry(x: number, y: number, z: number, width: number, depth: number, tile: number, color: number, seedId: string, facingDown = false) {
  const geometry = new THREE.PlaneGeometry(width, depth);
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
  const offsetU = hash01(seedId) * 3;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * width / tile + offsetU, uv.getY(i) * depth / tile);
  geometry.rotateX(facingDown ? Math.PI / 2 : -Math.PI / 2);
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  setAlbedo(color);
  for (let i = 0; i < count; i++) { colors[i * 3] = tmpColor.r; colors[i * 3 + 1] = tmpColor.g; colors[i * 3 + 2] = tmpColor.b; }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.translate(x, y, z);
  return geometry;
}

function surfaceMaterial(kind: SurfaceKind, theme: MapTheme, textures: TextureLibrary, carpet?: MapMood['carpet']) {
  const spec = SURFACES[kind];
  const map = kind === 'carpet' ? textures.carpet(carpet ?? 'hotel') : textures.surface(kind, theme);
  return new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true, map,
    bumpMap: spec.bump > 0 ? map : null, bumpScale: spec.bump,
    roughness: spec.roughness, metalness: spec.metalness,
  });
}

const clampTo = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Stairs, the bodies of platforms, and a pale lip along each edge so a drop can be read in the dark. */
function riseBoxes(map: GrayboxMap): MapBox[] {
  const out: MapBox[] = [];
  const box = (id: string, minX: number, maxX: number, minZ: number, maxZ: number, low: number, top: number, color: number, material: MapBox['material']) =>
    out.push({ id, kind: 'detail', color, material, position: { x: (minX + maxX) / 2, y: (low + top) / 2, z: (minZ + maxZ) / 2 }, size: { x: maxX - minX, y: top - low, z: maxZ - minZ } });
  for (const r of map.rises ?? []) {
    const earth = r.material === 'vegetation', side: MapBox['material'] = earth ? 'concrete' : r.material === 'carpet' || r.material === 'tile' ? 'wood' : r.material;
    if (!r.ramp) {
      box(r.id, r.minX, r.maxX, r.minZ, r.maxZ, 0, r.y, earth ? 0x3a4030 : r.color, side);
      if (earth) continue;
      const lip = new THREE.Color(r.color).lerp(new THREE.Color(0xe8dcc0), 0.4).getHex();
      const w = 0.09, y0 = r.y - 0.05, y1 = r.y + 0.022;
      box(`${r.id}-lip-n`, r.minX, r.maxX, r.minZ, r.minZ + w, y0, y1, lip, 'wood'); box(`${r.id}-lip-s`, r.minX, r.maxX, r.maxZ - w, r.maxZ, y0, y1, lip, 'wood');
      box(`${r.id}-lip-w`, r.minX, r.minX + w, r.minZ, r.maxZ, y0, y1, lip, 'wood'); box(`${r.id}-lip-e`, r.maxX - w, r.maxX, r.minZ, r.maxZ, y0, y1, lip, 'wood');
      continue;
    }
    const { up, low, smooth } = r.ramp, alongX = up === 'east' || up === 'west', rising = up === 'east' || up === 'south';
    const from = alongX ? r.minX : r.minZ, length = alongX ? r.maxX - r.minX : r.maxZ - r.minZ, steps = smooth ? 12 : Math.max(2, Math.round((r.y - low) / 0.18));
    for (let i = 0; i < steps; i++) {
      const top = low + (r.y - low) * (i + (smooth ? 0 : 1)) / steps, k = rising ? i : steps - 1 - i;
      if (top < 0.03) continue;
      const a = from + length * k / steps, b = from + length * (k + 1) / steps;
      box(`${r.id}-${i}`, alongX ? a : r.minX, alongX ? b : r.maxX, alongX ? r.minZ : a, alongX ? r.maxZ : b, 0, top - (smooth ? 0.02 : 0), earth ? 0x3a4030 : r.color, side);
    }
  }
  return out;
}

export function buildMapVisuals(map: GrayboxMap, textures: TextureLibrary, maxPointLights: number): BuiltMap {
  const group = new THREE.Group();
  group.name = `map:${map.id}`;
  const mood = moodForMap(map);
  const theme = mood.theme;
  const ceiling = mood.indoor ? ceilingHeight(map) : undefined;
  const lids = mood.indoor ? ceilingPlanes(map) : [];

  // Hollow Lane bakes its own light first: every surface made after this reads it.
  const lane = isHollowLane(map);
  if (lane) dressHollowLane(group, map, mood.moonDirection);

  const headers = doorHeaders(map);
  const boxes: MapBox[] = [...map.geometry.filter((box) => !box.hidden && !(lane && redrawnHere(box))), ...headers, ...riseBoxes(map)];
  let planned = planMapLights(map, theme, mood);
  if (theme === 'facility' && map.id === 'research-facility') {
    boxes.push(...facilityDressingBoxes(map, ceiling));
    planned = [...facilityDressingLights(map, ceiling ?? 4, mood.practicalScale), ...planned];
    addFacilityDecor(group, map);
  }
  if (map.id === 'sterling-house') planned.push(...sterlingLights(map));
  // Fixtures must hang below whatever ceiling covers them.
  for (const light of planned) {
    const lid = ceilingAt(lids, light.position.x, light.position.z);
    if (lid === undefined) continue;
    const limit = lid - (light.style === 'chandelier' ? 0.95 : 0.06);
    if (light.style === 'ceiling' || light.style === 'chandelier') light.cord = Math.max(0, lid - light.position.y);
    if (light.position.y > limit) {
      light.position.y = limit;
      light.coneHeight = Math.min(light.coneHeight, limit);
    }
  }

  planned.push(...passageLights(map,headers));

  // ---- Merged static geometry -------------------------------------------------------------
  const buckets = new Map<string, { kind: SurfaceKind; floor: boolean; geometries: THREE.BufferGeometry[] }>();
  const bucket = (key: string, kind: SurfaceKind, floor: boolean) => {
    let entry = buckets.get(key);
    if (!entry) { entry = { kind, floor, geometries: [] }; buckets.set(key, entry); }
    return entry.geometries;
  };
  const litGlass: THREE.BufferGeometry[] = [];
  const darkGlass: THREE.BufferGeometry[] = [];
  const litChance = lane ? 0 : theme === 'suburb' ? 0.45 : 0.2;
  for (const box of boxes) {
    const kind: SurfaceKind = box.material ?? 'concrete';
    if (kind === 'glass') {
      (hash01(`${box.id}:lit`) < litChance ? litGlass : darkGlass).push(boxGeometry(box, SURFACES.glass.tile, ceiling));
      continue;
    }
    bucket(`box:${kind}`, kind, false).push(boxGeometry(box, SURFACES[kind].tile, ceiling));
  }
  const floors = map.floors.length ? map.floors : [{
    id: 'fallback-floor', x: (map.bounds.minX + map.bounds.maxX) / 2, z: (map.bounds.minZ + map.bounds.maxZ) / 2,
    width: map.bounds.maxX - map.bounds.minX, depth: map.bounds.maxZ - map.bounds.minZ,
    color: theme === 'facility' ? 0x4a524f : 0x4a4640, material: 'concrete' as const,
  }];
  for (const floor of floors) {
    const kind: SurfaceKind = map.floors.length ? floorSurface(floor) : theme === 'facility' ? 'tile' : 'concrete';
    bucket(`floor:${kind}`, kind, true).push(planeGeometry(floor.x, floorHeight(kind), floor.z, floor.width, floor.depth, SURFACES[kind].tile, floor.color, floor.id));
  }
  for (const r of map.rises ?? []) {
    const kind: SurfaceKind = r.material === 'vegetation' ? 'grass' : r.material;
    if (r.ramp && !r.ramp.smooth) continue; // Stairs are boxes.
    const plane = planeGeometry((r.minX + r.maxX) / 2, 0, (r.minZ + r.maxZ) / 2, r.maxX - r.minX, r.maxZ - r.minZ, SURFACES[kind].tile, r.color, r.id);
    const at = plane.getAttribute('position') as THREE.BufferAttribute, one = { rises: [r] };
    for (let i = 0; i < at.count; i++) at.setY(i, groundAt(one, clampTo(at.getX(i), r.minX, r.maxX), clampTo(at.getZ(i), r.minZ, r.maxZ)) + 0.012);
    plane.computeVertexNormals();
    bucket(`floor:${kind}`, kind, true).push(plane);
  }
  const lidColor = theme === 'manor' ? 0x3b2e24 : 0x5d625f;
  lids.forEach((lid, index) => {
    bucket('ceiling', 'ceiling', true).push(planeGeometry(lid.x, lid.height, lid.z, lid.width, lid.depth, SURFACES.ceiling.tile, lidColor, `ceiling-${index}`, true));
  });
  for (const [key, entry] of buckets) {
    if (!entry.geometries.length) continue;
    const merged = mergeGeometries(entry.geometries, false);
    for (const g of entry.geometries) g.dispose();
    if (!merged) continue;
    const material = surfaceMaterial(entry.kind, theme, textures, mood.carpet);
    if (lane) laneSurface(material, entry.floor && (entry.kind === 'asphalt' || entry.kind === 'grass') ? entry.kind : 'plain');
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = key;
    mesh.castShadow = !entry.floor;
    mesh.receiveShadow = true;
    if (key === 'ceiling') (mesh.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
    group.add(mesh);
  }
  const glassMesh = (list: THREE.BufferGeometry[], lit: boolean) => {
    if (!list.length) return;
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    if (!merged) return;
    const material = new THREE.MeshStandardMaterial({
      color: lit ? 0xffffff : 0x55616a, vertexColors: !lit, map: textures.surface('glass', theme),
      roughness: 0.08, metalness: lit ? 0 : 0.4, transparent: true, opacity: lit ? 0.92 : 0.8, depthWrite: false,
      // Dark panes hold a little night sky: the manor's glasshouse was a black void without it.
      emissive: lit ? (theme === 'facility' ? 0x6fb8b0 : 0xffa95e) : 0x24364a, emissiveIntensity: lit ? 0.75 : theme === 'manor' ? 0.55 : 0.2,
    });
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = lit ? 'glass:lit' : 'glass:dark';
    mesh.renderOrder = 2;
    group.add(mesh);
  };
  glassMesh(litGlass, true);
  glassMesh(darkGlass, false);

  // ---- Set dressing and the signs a real place would have (area labels are never drawn) ------
  dressPlace(group, map, headers);
  dressWalls(group, map, headers);
  group.add(floorContacts(map));
  if (lane) for (const name of ['dressing', 'architecture']) group.getObjectByName(name)?.traverse((part) => {
    const material = (part as THREE.Mesh).material;
    if (material instanceof THREE.MeshStandardMaterial) laneSurface(material, 'plain');
  });

  // ---- Lights --------------------------------------------------------------------------------
  const lights = buildLights(group, planned, textures, theme, maxPointLights);

  // ---- Decals --------------------------------------------------------------------------------
  addGrime(group, map, floors, textures, theme);
  if (theme === 'suburb' || map.floors.some((floor) => floor.openSky)) addOutdoor(group, map, mood, textures);
  for (const floor of map.floors) if (floor.material === 'asphalt') addRoadDetail(group, floor, textures, lane);
  if (theme === 'manor') addPortraits(group, map, textures);

  if (!lane) lightInteriors(group,map,lights);

  // Nothing in these moves: cut the map-wide meshes into cells, walls and ceilings depth first.
  const solid = depthOnlyMaterial(THREE.FrontSide), sheet = depthOnlyMaterial(THREE.DoubleSide);
  group.updateMatrixWorld(true);
  for (const mesh of group.children.flatMap((child) => [child, ...(/^(dressing|architecture)$/.test(child.name) ? child.children : [])]) as THREE.Mesh[]) {
    if (!/^(box:|floor:|ceiling$|dressing:|architecture:)/.test(mesh.name)) continue;
    const pieces = splitByCell(mesh);
    if (/^(box:|ceiling$)/.test(mesh.name)) for (const piece of pieces) depthFirst(piece, (mesh.material as THREE.Material).side === THREE.DoubleSide ? sheet : solid);
  }

  return { group, lights, mood, theme, ...(lane ? { update: laneUpdate(lights) } : {}) };
}

/** Every lamp of the lane, and the one that hangs on a chain. */
function laneUpdate(lights: BuiltLight[]): NonNullable<BuiltMap['update']> {
  const hung = lights.find((entry) => entry.planned.id === 'old-lamp-pole-lamp'), rest = hung?.parts.map((part) => part.position.x) ?? [];
  return (time, blackouts, serverNow, entityVision, dead) => {
    updateLane(time, blackouts, serverNow, entityVision, dead);
    const lean = (0.075 * Math.sin(time * 1.15) + 0.03 * Math.sin(time * 1.9 + 1)) * (0.7 + 0.3 * Math.sin(time * 0.21));
    hung?.parts.forEach((part, i) => { part.position.x = rest[i] + lean * 0.9; if (!(part as THREE.Light).isLight) part.rotation.z = lean; });
  };
}

function buildLights(group: THREE.Group, planned: PlannedLight[], textures: TextureLibrary, theme: MapTheme, maxPointLights: number) {
  const built: BuiltLight[] = [];
  const housing = new THREE.MeshStandardMaterial({ color: 0x2a2e30, roughness: 0.55, metalness: 0.6 });
  const brass = new THREE.MeshStandardMaterial({ color: 0x5a4a35, roughness: 0.5, metalness: 0.7 });
  const geoms = {
    ceilingHousing: new THREE.BoxGeometry(1.0, 0.07, 0.34),
    ceilingTube: new THREE.BoxGeometry(0.9, 0.035, 0.16),
    streetHead: new THREE.BoxGeometry(0.75, 0.14, 0.36),
    streetLens: new THREE.BoxGeometry(0.62, 0.03, 0.26),
    sconceBracket: new THREE.BoxGeometry(0.1, 0.32, 0.1),
    bulb: new THREE.SphereGeometry(0.07, 10, 8),
    candle: new THREE.CylinderGeometry(0.03, 0.035, 0.24, 8),
    ring: new THREE.TorusGeometry(0.75, 0.03, 6, 28),
    chain: new THREE.CylinderGeometry(0.02, 0.02, 1, 6),
    emergency: new THREE.BoxGeometry(0.55, 0.1, 0.1),
    porch: new THREE.BoxGeometry(0.18, 0.32, 0.18),
    cone: new THREE.CylinderGeometry(0.12, 1, 1, 24, 1, true).translate(0, -0.5, 0),
  };
  const coneBase = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color() }, uIntensity: { value: 0.1 } },
    vertexShader: coneVertex, fragmentShader: coneFragment,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  /** A cord from the fixture up to the ceiling. */
  const hang = (fixture: THREE.Group, x: number, length: number, material: THREE.Material) => {
    if (length < 0.15) return;
    const cord = new THREE.Mesh(geoms.chain, material);
    cord.scale.y = length; cord.position.set(x, length / 2, 0);
    fixture.add(cord);
  };
  let pointLights = 0;
  for (const light of planned) {
    const color = new THREE.Color(light.color);
    const { x, y, z } = light.position;
    const fixture = new THREE.Group();
    fixture.position.set(x, y, z);
    if (light.id.startsWith('passage-')) {
      fixture.rotation.y = light.turn ?? 0;
    }
    const emissive = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: color, emissiveIntensity: 2.4, roughness: 0.3 });
    let glowSize = 1.2;
    let glowOpacity = 0.55;
    let lightOffsetY = -0.25;
    let cone = false;
    let coneRadius = 0.55;
    switch (light.style) {
      case 'ceiling': {
        fixture.add(new THREE.Mesh(geoms.ceilingHousing, housing));
        for (const end of [-0.38, 0.38]) hang(fixture, end, light.cord ?? 0, housing);
        const tube = new THREE.Mesh(geoms.ceilingTube, emissive); tube.position.y = -0.05; fixture.add(tube);
        glowSize = 1.6; cone = true; coneRadius = 0.5;
        break;
      }
      case 'street': {
        fixture.add(new THREE.Mesh(geoms.streetHead, housing));
        hang(fixture, 0, light.cord ?? 0, housing);
        const lens = new THREE.Mesh(geoms.streetLens, emissive); lens.position.y = -0.08; fixture.add(lens);
        glowSize = 2.6; glowOpacity = 0.7; cone = true; coneRadius = 0.6;
        break;
      }
      case 'chandelier': {
        hang(fixture, 0, Math.max(1, light.cord ?? 1), brass);
        const ring = new THREE.Mesh(geoms.ring, brass); ring.rotation.x = Math.PI / 2; fixture.add(ring);
        for (let i = 0; i < 6; i++) {
          const angle = (i * Math.PI) / 3;
          const candle = new THREE.Mesh(geoms.candle, emissive);
          candle.position.set(Math.cos(angle) * 0.72, 0.12, Math.sin(angle) * 0.72);
          fixture.add(candle);
        }
        glowSize = 3; glowOpacity = 0.5; cone = true; coneRadius = 0.7; lightOffsetY = -0.1;
        break;
      }
      case 'sconce': {
        fixture.add(new THREE.Mesh(geoms.sconceBracket, brass));
        const bulb = new THREE.Mesh(geoms.bulb, emissive); bulb.position.y = 0.2; fixture.add(bulb);
        glowSize = 1.1; glowOpacity = 0.6; lightOffsetY = 0.1;
        break;
      }
      case 'porch': {
        fixture.add(new THREE.Mesh(geoms.porch, emissive));
        glowSize = 1.2;
        break;
      }
      case 'emergency': {
        fixture.add(new THREE.Mesh(geoms.emergency, emissive));
        glowSize = 1.4; glowOpacity = 0.75; lightOffsetY = 0;
        break;
      }
    }
    group.add(fixture);

    const glowMaterial = new THREE.SpriteMaterial({ map: textures.glow(), color, transparent: true, opacity: glowOpacity, blending: THREE.AdditiveBlending, depthWrite: false });
    const glow = new THREE.Sprite(glowMaterial);
    glow.scale.setScalar(glowSize);
    glow.position.set(x, y + (light.style === 'sconce' ? 0.2 : -0.06), z);
    group.add(glow);

    const entry: BuiltLight = { planned: light, emissive, emissiveBase: emissive.emissiveIntensity, glow: glowMaterial, glowBase: glowOpacity, coneBase: 0, parts: [fixture, glow] };
    if (cone && light.coneHeight > 1) {
      const material = coneBase.clone();
      (material.uniforms.uColor.value as THREE.Color).copy(color);
      const base = theme === 'suburb' ? 0.16 : 0.12;
      material.uniforms.uIntensity.value = base;
      const coneMesh = new THREE.Mesh(geoms.cone, material);
      const height = light.coneHeight - 0.05;
      coneMesh.scale.set(height * coneRadius, height, height * coneRadius);
      coneMesh.position.set(x, y - 0.05, z);
      coneMesh.renderOrder = 5;
      group.add(coneMesh);
      entry.cone = material;
      entry.parts.push(coneMesh);
      entry.coneBase = base;
    }
    if (pointLights < maxPointLights && light.intensity > 0) {
      const point = new THREE.PointLight(color, light.intensity, light.distance, 2);
      point.position.set(x, y + lightOffsetY, z);
      point.castShadow = false;
      group.add(point);
      entry.light = point;
      entry.parts.push(point);
      pointLights++;
    } else {
      // No real light: lean on the fixture/halo so the space still reads as lit.
      entry.glowBase *= 1.15;
    }
    built.push(entry);
  }
  coneBase.dispose();
  return built;
}

/** Light multiplier inside a blackout: near-off with rare dying sparks. */
export function blackoutFactor(time: number, seed: number, dim: number) {
  const spark = Math.sin(time * 5.1 + seed * 31) > 0.86 ? 0.35 * Math.abs(Math.sin(time * 41 + seed * 13)) : 0;
  return Math.max(0.03, 1 - dim * (0.97 - spark));
}

export function updateMapLights(lights: BuiltLight[], time: number) {
  for (const entry of lights) {
    const { planned } = entry;
    let f = planned.style === 'emergency'
      ? 0.25 + 0.75 * Math.pow(Math.max(0, Math.sin(time * 2.4 + planned.seed * 6)), 2)
      : flickerValue(time, planned.seed, planned.faulty);
    const dim = entry.dim ?? 0;
    if (dim > 0.001) f *= blackoutFactor(time, planned.seed, dim);
    if (entry.bakedPower) entry.bakedPower.values[entry.bakedPower.index] = f;
    if (entry.light) entry.light.intensity = planned.intensity * f;
    if (entry.emissive) entry.emissive.emissiveIntensity = entry.emissiveBase * f;
    entry.glow.opacity = entry.glowBase * f;
    if (entry.cone) entry.cone.uniforms.uIntensity.value = entry.coneBase * f;
  }
}

/**
 * Flicker omen: multiply every map light (real light, emissive fixture, halo, cone) by a strong,
 * per-light stutter. Call after updateMapLights in the same frame.
 */
export function applyLightStutter(lights: BuiltLight[], time: number, stutter: (time: number, seed: number) => number) {
  for (const entry of lights) {
    const f = stutter(time, entry.planned.seed);
    if (entry.bakedPower) entry.bakedPower.values[entry.bakedPower.index] *= f;
    if (entry.light) entry.light.intensity *= f;
    if (entry.emissive) entry.emissive.emissiveIntensity *= f;
    entry.glow.opacity *= Math.min(1.4, f);
    if (entry.cone) entry.cone.uniforms.uIntensity.value *= f;
  }
}

function seeded(seed: number) {
  let state = seed >>> 0 || 1;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x100000000; };
}

/** One draw for the soft contact at the foot of walls, shelves and furniture.
 * A tight inner band and a diffuse outer band follow the actual footprint.
 * Leave ramps, hanging props and unsupported edges to the lighting rig. */
export function floorContacts(map: GrayboxMap) {
  const vertices: number[] = [], rgba: number[] = [], indices: number[] = [];
  for (const b of map.geometry) {
    const { x, y, z } = b.position, { x: w, y: h, z: d } = b.size;
    if (b.hidden || !b.collisionId || h < .28 || Math.min(w,d) < .1) continue;
    const floor = groundAt(map,x,z);
    if (Math.abs(y - h/2 - floor) > .09) continue;
    const feather = Math.min(.43,.12 + h*.12, Math.min(w,d)*1.3);
    const start = vertices.length/3;
    for (const [pad, darkness] of [[-.015,.42],[feather*.28,.16],[feather,0]]) {
      for (const [sx,sz] of [[-1,-1],[-1,1],[1,1],[1,-1]]) {
        vertices.push(x+sx*(w/2+pad), floor+.029, z+sz*(d/2+pad));
        rgba.push(.012,.009,.008,darkness);
      }
    }
    for (let ring = start; ring <= start+4; ring+=4) for(let j=0;j<4;j++){
      const a=ring+j, b=ring+(j+1)%4;
      indices.push(a,a+4,b+4,a,b+4,b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(rgba,4));
  geometry.setIndex(indices);
  const mesh = new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({
    vertexColors:true, transparent:true, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-1,
  }));
  mesh.name = 'floor-contacts';
  return mesh;
}

function addGrime(group: THREE.Group, map: GrayboxMap, floors: MapFloor[], textures: TextureLibrary, theme: MapTheme) {
  const rand = seeded(Math.floor(hash01(map.id) * 1e9));
  const area = floors.reduce((sum, f) => sum + f.width * f.depth, 0);
  const count = Math.min(36, Math.max(8, Math.round(area / 70)));
  const material = new THREE.MeshBasicMaterial({ opacity: map.id === 'sterling-house' ? 0.32 : 1, map: textures.stain(), color: 0xffffff, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 });
  const decals = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), material, count);
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const scale = new THREE.Vector3();
  const position = new THREE.Vector3();
  const color = new THREE.Color();
  const rust = theme === 'manor' ? 0x2a0c08 : theme === 'facility' ? 0x2c0d0a : 0x14100c;
  for (let i = 0; i < count; i++) {
    const floor = floors[Math.floor(rand() * floors.length) % floors.length];
    position.set(floor.x + (rand() - 0.5) * floor.width * 0.9, 0.035, floor.z + (rand() - 0.5) * floor.depth * 0.9);
    quaternion.setFromAxisAngle(up, rand() * Math.PI * 2);
    const s = 1.2 + rand() * 2.8;
    scale.set(s, 1, s * (0.5 + rand() * 0.7));
    matrix.compose(position, quaternion, scale);
    decals.setMatrixAt(i, matrix);
    // Mostly dark grime, a few rust-red stains for unease.
    color.setHex(rand() < 0.18 ? rust : 0x0d0e0d);
    decals.setColorAt(i, color);
  }
  decals.instanceMatrix.needsUpdate = true;
  if (decals.instanceColor) decals.instanceColor.needsUpdate = true;
  decals.renderOrder = 1;
  decals.frustumCulled = false;
  group.add(decals);
}

function addRoadDetail(group: THREE.Group, floor: MapFloor, textures: TextureLibrary, lane: boolean) {
  const alongX = floor.width >= floor.depth;
  const length = alongX ? floor.width : floor.depth;
  // Nobody paints a line down a yard.
  const dashCount = floor.openSky ? 0 : Math.max(1, Math.floor(length / 4) - 1);
  const dashMaterial = new THREE.MeshStandardMaterial({ color: 0xcfc39a, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 });
  const dashes = new THREE.InstancedMesh(new THREE.PlaneGeometry(alongX ? 2.1 : 0.12, alongX ? 0.12 : 2.1).rotateX(-Math.PI / 2), dashMaterial, dashCount);
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < dashCount; i++) {
    const t = -length / 2 + 4 * (i + 1);
    matrix.makeTranslation(alongX ? floor.x + t : floor.x, 0.03, alongX ? floor.z : floor.z + t);
    dashes.setMatrixAt(i, matrix);
  }
  if (lane) laneSurface(dashMaterial, 'plain');
  dashes.instanceMatrix.needsUpdate = true;
  if (dashCount) group.add(dashes);

  // Wet puddles: very low roughness so streetlights and the flashlight glint off them.
  const rand = seeded(Math.floor(hash01(floor.id) * 1e9));
  const puddleCount = Math.max(2, Math.min(8, Math.round((floor.width * floor.depth) / 90)));
  const puddleMaterial = new THREE.MeshStandardMaterial({ map: textures.stain(), color: 0x0c1014, roughness: 0.04, metalness: 0.35, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  if (lane) laneSurface(puddleMaterial, 'plain');
  const puddles = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), puddleMaterial, puddleCount);
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  for (let i = 0; i < puddleCount; i++) {
    p.set(floor.x + (rand() - 0.5) * floor.width * 0.85, 0.032, floor.z + (rand() - 0.5) * floor.depth * 0.7);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * Math.PI);
    const size = 1.6 + rand() * 2.4;
    s.set(size, 1, size * (0.45 + rand() * 0.4));
    matrix.compose(p, q, s);
    puddles.setMatrixAt(i, matrix);
  }
  puddles.instanceMatrix.needsUpdate = true;
  puddles.renderOrder = 1;
  group.add(puddles);
}

function addOutdoor(group: THREE.Group, map: GrayboxMap, mood: MapMood, textures: TextureLibrary) {
  const b = map.bounds;
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;

  // Night sky dome (ignores fog), moon halo.
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(125, 32, 16),
    new THREE.MeshBasicMaterial({ map: textures.sky(0x05070e, mood.fogColor), side: THREE.BackSide, fog: false, depthWrite: false }),
  );
  sky.position.set(cx, 0, cz);
  sky.name = 'sky';
  sky.renderOrder = -10;
  group.add(sky);
  const moonDir = new THREE.Vector3(mood.moonDirection.x, mood.moonDirection.y * 0.55, mood.moonDirection.z).normalize();
  const low = isHollowLane(map);
  for (const [scale, opacity] of low ? [[46, 0.3], [11, 1]] as const : [[34, 0.25], [7, 0.9]] as const) {
    const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: low && scale < 20 ? textures.moon() : textures.glow(), color: 0xc8d4ff, transparent: true, opacity, fog: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    moon.position.copy(moonDir).multiplyScalar(115).add(new THREE.Vector3(cx, 0, cz));
    moon.scale.setScalar(scale);
    moon.renderOrder = -9;
    group.add(moon);
  }

  // Ground beyond the playable floors so the horizon is not a void.
  const ship = map.id === 'halcyon-ferry', sea = map.id === 'merriweather-pier' || ship;
  const snow = map.floors.some((floor) => floor.openSky);
  const grass = textures.surface('grass', 'suburb');
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(320, 320).rotateX(-Math.PI / 2),
    sea
      ? new THREE.MeshStandardMaterial({ color: 0x0c1c2a, roughness: 0.32, metalness: 0.3, bumpMap: grass, bumpScale: 1.4 })
      : new THREE.MeshStandardMaterial({ color: snow ? 0x8a96a8 : 0x1a2118, roughness: 1, map: grass }),
  );
  // A ship's decks stand well above the water.
  ground.position.set(cx, ship ? -6 : -0.01, cz);
  // The deck mist belongs to the deck, not to the sea far below it (see installGroundMist).
  if (ship) ground.material.onBeforeCompile = () => {};
  ground.receiveShadow = true;
  if (isHollowLane(map)) laneSurface(ground.material, 'plain');
  if (grass) {
    // Shared texture: scale via UVs instead of mutating its repeat.
    const uv = ground.geometry.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 100, uv.getY(i) * 100);
  }
  group.add(ground);

  if (sea) {
    // A pier has water round it, and the lights of a town too far away to help.
    const shore = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshBasicMaterial({ color: 0xffc98a, fog: false, transparent: true, opacity: 0.55 }), 60);
    const lamp = new THREE.Matrix4();
    for (let i = 0; i < 60; i++) {
      const a = Math.PI * (0.62 + hash01(`shore:${i}`) * 0.75), r = 112 + hash01(`far:${i}`) * 8;
      shore.setMatrixAt(i, lamp.makeTranslation(cx + Math.cos(a) * r, 1 + hash01(`up:${i}`) ** 2 * 7, cz + Math.sin(a) * r));
    }
    shore.name = 'far-shore';
    group.add(shore);
    return;
  }

  // Hollow Lane plants its own woods.
  if (isHollowLane(map)) return;

  // A dark treeline ring just outside the bounds: silhouettes against the fog.
  const rand = seeded(Math.floor(hash01(`${map.id}:trees`) * 1e9));
  const count = 70;
  const trees = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0x0b120e, roughness: 1 }), count);
  const matrix = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const halfW = (b.maxX - b.minX) / 2;
  const halfD = (b.maxZ - b.minZ) / 2;
  for (let i = 0; i < count; i++) {
    const t = rand();
    const offset = 4 + rand() * 16;
    // Walk the perimeter.
    const perimeter = 2 * (halfW + halfD) * 2;
    let d = t * perimeter;
    let x: number, z: number;
    if (d < 2 * halfW) { x = -halfW + d; z = -halfD - offset; }
    else if ((d -= 2 * halfW) < 2 * halfD) { x = halfW + offset; z = -halfD + d; }
    else if ((d -= 2 * halfD) < 2 * halfW) { x = halfW - d; z = halfD + offset; }
    else { d -= 2 * halfW; x = -halfW - offset; z = halfD - d; }
    p.set(cx + x, 0, cz + z);
    const height = 7 + rand() * 9;
    s.set(1.8 + rand() * 1.6, height, 1.8 + rand() * 1.6);
    q.identity();
    matrix.compose(p, q, s);
    trees.setMatrixAt(i, matrix);
  }
  trees.instanceMatrix.needsUpdate = true;
  group.add(trees);
}

function addPortraits(group: THREE.Group, map: GrayboxMap, textures: TextureLibrary) {
  const frameMaterial = new THREE.MeshStandardMaterial({ color: 0x4b3a26, roughness: 0.6, metalness: 0.25 });
  const frameGeometry = new THREE.BoxGeometry(0.86, 1.08, 0.06);
  const canvasGeometry = new THREE.PlaneGeometry(0.7, 0.9);
  const materials = new Map<number, THREE.MeshStandardMaterial>();
  let placed = 0;
  for (const box of map.geometry) {
    if (placed >= 10) break;
    if (box.kind !== 'wall' || box.size.y < 2.8) continue;
    const alongX = box.size.x >= box.size.z;
    const length = alongX ? box.size.x : box.size.z;
    if (length < 4) continue;
    for (const side of [-1, 1]) {
      if (hash01(`${box.id}:portrait:${side}`) > 0.42 || placed >= 10) continue;
      const variant = Math.floor(hash01(`${box.id}:variant:${side}`) * 3);
      let material = materials.get(variant);
      if (!material) {
        const texture = textures.portrait(variant);
        material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.85, emissiveMap: texture, emissive: 0xffffff, emissiveIntensity: 0.05 });
        materials.set(variant, material);
      }
      const holder = new THREE.Group();
      const half = (alongX ? box.size.z : box.size.x) / 2 + 0.035;
      const floorY = groundAt(map, box.position.x + (alongX ? 0 : side * (half + 0.3)), box.position.z + (alongX ? side * (half + 0.3) : 0));
      holder.position.set(
        box.position.x + (alongX ? 0 : side * half),
        floorY + 1.95,
        box.position.z + (alongX ? side * half : 0),
      );
      holder.rotation.y = alongX ? (side > 0 ? 0 : Math.PI) : (side > 0 ? Math.PI / 2 : -Math.PI / 2);
      holder.add(new THREE.Mesh(frameGeometry, frameMaterial));
      const art = new THREE.Mesh(canvasGeometry, material);
      art.position.z = 0.032;
      holder.add(art);
      group.add(holder);
      placed++;
    }
  }
}

/** Disposes everything in a map group except resources flagged `userData.shared`. */
export function disposeMapVisuals(group: THREE.Group) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const instanced: THREE.InstancedMesh[] = [];
  group.traverse((object) => {
    if ((object as THREE.InstancedMesh).isInstancedMesh) instanced.push(object as THREE.InstancedMesh);
    const light = object as THREE.Light;
    if (light.isLight && light.shadow?.map) light.shadow.map.dispose();
    const mesh = object as THREE.Mesh;
    if (mesh.geometry && !mesh.geometry.userData.shared) geometries.add(mesh.geometry);
    const material = mesh.material;
    if (!material) return;
    for (const m of Array.isArray(material) ? material : [material]) {
      if (m.userData.shared) continue;
      materials.add(m);
      for (const value of Object.values(m)) if (value instanceof THREE.Texture && !value.userData.shared) textures.add(value);
    }
  });
  group.removeFromParent();
  group.clear();
  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
  for (const t of textures) t.dispose();
  for (const m of instanced) m.dispose();
}
