// Bind-space topology, shared by the browser and the Unreal export.
// Only use referenced indices. Different materials may share a position buffer.
export function garmentTopology(mesh, look) {
  if (look?.coverage !== "garment" || look.cloth === "off" || !mesh.isSkinnedMesh) return;
  const name = [mesh.material].flat().find((m) => !m.isOutline)?.name || "";
  const part = name
    .split("·")
    .at(-1)
    .trim()
    .split(/_CLOTH/i)[0]
    .trim();
  if (
    !/_CLOTH/i.test(name) ||
    !/skirt|dress|robe|coat|tunic|lining|sash|ribbon|leaves|sleeve|bodice|cuff|kimono|cape|mantle|jacket/i.test(
      part,
    )
  )
    return;
  const g = mesh.geometry,
    p = g.attributes.position,
    ix = g.index?.array;
  if (!ix || !g.attributes.uv || !g.attributes.skinWeight || g.attributes.color) return;
  const ids = [...new Set(ix)];
  if (ids.length > 12000) return;
  const scale = look.fit.hips / 0.877;
  const low = Math.min(...ids.map((i) => p.getY(i))) / scale;
  const arms = /cuff|sleeve|bodice|robe|coat|tunic|kimono|jacket|dress/i.test(part);
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const welded = new Map(),
    edges = [],
    seen = new Set();
  const free = ids.map((i, n) => {
    const x = p.getX(i) / scale,
      y = p.getY(i) / scale,
      z = p.getZ(i) / scale;
    const key = [x, y, z].map((v) => Math.round(v * 100000)).join(",");
    if (welded.has(key)) edges.push(welded.get(key), n, 1);
    else welded.set(key, n);
    // Negative weights identify cuffs, whose clearance follows the forearm.
    if (arms && Math.abs(x) > 0.28 && y > 1.01) return -0.49 * clamp((Math.abs(x) - 0.28) / 0.18);
    if (low > 0.88 || Math.hypot(x, z) < 0.105 || y > 0.97) return 0;
    return 0.82 * clamp((0.97 - y) / Math.max(0.25, 0.97 - low));
  });
  if (!free.some((x) => Math.abs(x) > 0.08)) return;
  const map = new Map(ids.map((id, n) => [id, n]));
  const indices = Array.from(ix, (i) => map.get(i));
  for (let i = 0; i < indices.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = indices[i + k],
        b = indices[i + ((k + 1) % 3)];
      if (!free[a] && !free[b]) continue;
      const key = Math.min(a, b) * ids.length + Math.max(a, b);
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push(a, b, 0.78);
    }
  return { ids, indices, edges, free, part };
}

export function bakeGarment(source, look, mesh, slot, ink, xyz, joints, weights) {
  const region = garmentTopology(mesh, look);
  if (!region) return;
  const { ids, ...surface } = region;
  const uv = mesh.geometry.attributes.uv;
  const vertices = [];
  for (const i of ids) {
    vertices.push(
      ...xyz.subarray(i * 3, i * 3 + 3),
      uv.getX(i),
      uv.getY(i),
      ...joints.subarray(i * 4, i * 4 + 4),
      ...weights.subarray(i * 4, i * 4 + 4),
    );
  }
  (source.layers ??= []).push({ ...surface, slot, ink, vertices });
}

// Add the simulated displacement after GPU skinning. Keep bind coordinates,
// UVs, cutouts, shading and the original MToon outline on the same surface.
export function offsetAttribute(T, mesh, patched) {
  const g = mesh.geometry;
  const data = new T.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3);
  data.setUsage(T.DynamicDrawUsage);
  g.setAttribute("fabricOffset", data);
  for (const mat of [mesh.material].flat()) {
    if (patched.has(mat)) continue;
    patched.add(mat);
    const old = mat.onBeforeCompile,
      key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + "/fabric";
    mat.onBeforeCompile = function (shader, r) {
      old.call(this, shader, r);
      const token = "#include <skinning_vertex>";
      if (!shader.vertexShader.includes(token)) throw Error("Check garment skinning hook");
      shader.vertexShader =
        "attribute vec3 fabricOffset;\n" +
        shader.vertexShader.replace(token, token + "\ntransformed += fabricOffset;");
    };
    mat.needsUpdate = true;
  }
  return data;
}

// World-space capsule samples follow the previous and current weapon poses.
// No swept volume across teleports or when the actor first equips a blade.
export function weaponSweep(T) {
  const vec = () => new T.Vector3();
  const a = vec(),
    b = vec(),
    oldA = vec(),
    oldB = vec();
  const samples = Array.from({ length: 12 }, () => ({ a: vec(), axis: vec(), len: 0 }));
  let live = false;
  return {
    samples,
    count: 0,
    radius: 0,
    reset() {
      live = false;
      this.count = 0;
    },
    update(start, end, radius) {
      this.count = 0;
      if (!start || !end || !(radius > 0)) {
        this.reset();
        return;
      }
      a.copy(start);
      b.copy(end);
      const travel = Math.max(a.distanceTo(oldA), b.distanceTo(oldB));
      const steps =
        live && travel < 1.5 ? Math.min(12, Math.max(1, Math.ceil(travel / radius))) : 1;
      this.count = steps;
      this.radius = radius;
      for (let i = 0; i < steps; i++) {
        const s = samples[i],
          t = (i + 1) / steps;
        s.a.lerpVectors(oldA, a, t);
        s.axis.lerpVectors(oldB, b, t).sub(s.a);
        s.len = Math.max(1e-12, s.axis.lengthSq());
      }
      oldA.copy(a);
      oldB.copy(b);
      live = true;
    },
  };
}

// The grip is at local zero and the blade points along +Y. Ignore the
// pommel and handle so cloth does not get trapped between the two hands.
export function bladeBounds(T, weapon) {
  weapon.updateWorldMatrix(true, true);
  const inverse = weapon.matrixWorld.clone().invert(),
    matrix = new T.Matrix4();
  const box = new T.Box3(),
    part = new T.Box3();
  weapon.traverse((o) => {
    if (!o.isMesh || !o.geometry || !o.visible) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    matrix.multiplyMatrices(inverse, o.matrixWorld);
    box.union(part.copy(o.geometry.boundingBox).applyMatrix4(matrix));
  });
  if (box.isEmpty()) return { base: 0, tip: 0.88, radius: 0.042 };
  const size = box.getSize(new T.Vector3());
  return {
    base: Math.max(0, box.min.y),
    tip: box.max.y,
    radius: Math.min(0.05, Math.max(0.025, 0.16 * Math.max(size.x, size.z))),
  };
}
