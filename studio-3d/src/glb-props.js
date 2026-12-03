// Static GLB props (Poly Pizza) as cut.pieces: { id, kind: "glb", model: "<polyPizzaId>", height | length, pos, yaw }.
//
// Downloaded models come in arbitrary units (one mug is 0.14 wide, the next 22.8), so a piece must
// say how big the object really is: `height` (metres, vertical extent) or `length` (metres, longest
// horizontal extent). The model is scaled to that and its base-centre is placed on `pos`, so
// pos [x, tableTop, z] puts it on the table. Parsed models are cached and cloned per piece.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const MODELS = new Map(); // id -> THREE.Group (parsed, normalized to base-centre origin, native units)

export function glbPieceIds(cuts = []) {
  const ids = new Set();
  for (const cut of cuts) for (const p of cut.pieces || []) if (p?.kind === 'glb' && p.model) ids.add(p.model);
  return [...ids];
}

export async function loadGlbProps(ids) {
  const loader = new GLTFLoader();
  await Promise.all(ids.filter((id) => !MODELS.has(id)).map(async (id) => {
    const gltf = await loader.loadAsync(`/props3d/${id}.glb`);
    const root = gltf.scene;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const holder = new THREE.Group();
    holder.add(root);
    // Base-centre at the origin of the holder.
    root.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
    holder.userData.nativeSize = box.getSize(new THREE.Vector3()).toArray();
    MODELS.set(id, holder);
  }));
}

/** Scale that makes the model `height` tall or `length` long (longest of x/z), in metres. */
export function glbScaleFor(nativeSize, { height, length } = {}) {
  const [x, y, z] = nativeSize;
  if (Number(height) > 0 && y > 1e-9) return Number(height) / y;
  if (Number(length) > 0 && Math.max(x, z) > 1e-9) return Number(length) / Math.max(x, z);
  return null;
}

/** Returns null when the model was not preloaded or the piece has no usable size. */
export function createGlbPiece(spec) {
  const src = MODELS.get(spec.model);
  if (!src) return null;
  const scale = glbScaleFor(src.userData.nativeSize, spec);
  if (!scale) return null;
  const group = new THREE.Group();
  const inner = src.clone(true);
  inner.scale.setScalar(scale);
  inner.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  group.add(inner);
  return group;
}
