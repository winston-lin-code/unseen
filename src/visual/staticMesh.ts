/**
 * What makes the merged, never-moving geometry of a map cheap to draw:
 *  - `splitByCell` cuts one map-wide mesh into floor cells, so what is behind you (or outside the torch,
 *    for its shadow) is never sent. The cells share the vertex data; only the index is divided.
 *  - `depthFirst` draws the big surfaces once into the depth buffer alone, so of all the walls behind one
 *    another only the nearest is ever lit.
 */
import * as THREE from 'three';

/** Side of a floor cell in metres. Smaller culls better and costs more draw calls. */
export const CELL = 48;

/** Groups triangles by the floor cell their middle is in. Returns one index list per non-empty cell. */
export function cellIndices(position: ArrayLike<number>, index: ArrayLike<number>, cell = CELL): Uint32Array[] {
  const cells = new Map<number, number[]>();
  for (let i = 0; i + 2 < index.length; i += 3) {
    const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
    const x = Math.floor((position[a] + position[b] + position[c]) / 3 / cell), z = Math.floor((position[a + 2] + position[b + 2] + position[c + 2]) / 3 / cell);
    const key = x * 4096 + z;
    let list = cells.get(key);
    if (!list) cells.set(key, list = []);
    list.push(index[i], index[i + 1], index[i + 2]);
  }
  return [...cells.values()].map((list) => Uint32Array.from(list));
}

/** Replaces `mesh` in its parent by one mesh per cell (same material, name and flags). Returns the pieces. */
export function splitByCell(mesh: THREE.Mesh, cell = CELL): THREE.Mesh[] {
  const source = mesh.geometry, position = source.getAttribute('position');
  if (!source.index) return [mesh];
  const lists = cellIndices(position.array, source.index.array, cell);
  if (lists.length < 2) return [mesh];
  const parent = mesh.parent, box = new THREE.Box3(), point = new THREE.Vector3();
  const pieces = lists.map((list) => {
    const geometry = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, attribute);
    geometry.setIndex(new THREE.BufferAttribute(position.count > 65535 ? list : Uint16Array.from(list), 1));
    box.makeEmpty();
    for (const i of list) box.expandByPoint(point.fromBufferAttribute(position, i));
    geometry.boundingBox = box.clone();
    geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const piece = new THREE.Mesh(geometry, mesh.material);
    piece.name = mesh.name; piece.renderOrder = mesh.renderOrder;
    piece.castShadow = mesh.castShadow; piece.receiveShadow = mesh.receiveShadow;
    parent?.add(piece);
    return piece;
  });
  mesh.removeFromParent();
  return pieces;
}

/** Adds the depth-only twin of `mesh`, drawn before everything else and a hair behind it. */
export function depthFirst(mesh: THREE.Mesh, material: THREE.Material): void {
  const twin = new THREE.Mesh(mesh.geometry, material);
  twin.name = 'depth-first';
  twin.renderOrder = -50;
  mesh.parent?.add(twin);
}

/** The offset keeps a surface from ever hiding itself where two shaders round differently. */
export function depthOnlyMaterial(side: THREE.Side): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ colorWrite: false, fog: false, side, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
}
