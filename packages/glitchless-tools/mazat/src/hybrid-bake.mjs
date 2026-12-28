import { garmentTopology } from "./garment.mjs";
import { at } from "./install.mjs";
import { fitHybrid, makeDetails, shaderFor } from "./hybrid.mjs";

// Fit against the exact rest pose used for export. Web players share the same
// builder and measured fit. Keep the unmodified motion table and VRM intact.
export async function prepareHybrid(root, source, settings, options) {
  const look = (settings.hybrid = fitHybrid(source, settings, options));
  if (look.coverage === "garment" && look.cloth !== "off") {
    look.layers = [];
    source.model.scene.traverse((mesh) => {
      const region = garmentTopology(mesh, look);
      if (region)
        look.layers.push({
          part: region.part,
          vertices: region.ids.length,
          free: region.free.filter(Boolean).length,
        });
    });
  }
  const parts = makeDetails(source.T, source.model, look, true);
  source.model.scene.updateMatrixWorld(true);
  source.details = parts;
  if (parts.silk) {
    if (look.cloth !== "off") source.clothMode = look.cloth;
    const { encode } = await at(root, "node_modules/fast-png/lib/index.js");
    const { width, height, data } = parts.silk.material.map.image;
    source.brocade = encode({ width, height, data, channels: 4, depth: 8 });
    // The standard exporter walks skinned meshes. Write this new section separately.
    parts.silk.removeFromParent();
  }
  look.triangles = Object.values(parts).reduce((n, o) => n + (o?.geometry.index.count ?? 0) / 3, 0);
}

export function shaders(settings) {
  return ["skin", "iris", "hair", "cloth"].map((kind) => [
    "Hybrid_" + kind + ".ush",
    shaderFor(kind, settings, true),
  ]);
}

export function appendDetails({
  source,
  rig,
  nodes,
  skins,
  materials,
  primitives,
  slots,
  shapes,
  add,
  positions,
  zero,
}) {
  const { raw, details } = source;
  const head = rig.roles.head;
  const skin = skins[0];
  if (details.drop) {
    const drop = details.drop;
    const id = nodes.push({ name: "TrimPivot", translation: drop.position.toArray() }) - 1;
    (nodes[head].children ??= []).push(id);
    skin.joints.push(id);
    skin.inverseBindMatrices = add(
      Float32Array.from([...raw, drop].flatMap((o) => o.matrixWorld.clone().invert().toArray())),
      "MAT4",
    );
  }
  for (const [key, part] of Object.entries(details)) {
    if (!part) continue;
    const name = "Hybrid_" + key;
    const g = part.isSkinnedMesh
      ? part.geometry
      : part.geometry.clone().applyMatrix4(part.matrixWorld);
    const a = g.attributes,
      n = a.position.count;
    const ids = new Uint16Array(n * 4),
      weights = new Float32Array(n * 4);
    if (part.isSkinnedMesh) {
      const map = part.skeleton.bones.map((b) => raw.indexOf(b));
      for (let i = 0; i < ids.length; i++) {
        const j = map[a.skinIndex.array[i]];
        weights[i] = a.skinWeight.array[i];
        if (!(j >= 0) && weights[i]) throw Error("Unmapped garment joint");
        ids[i] = weights[i] ? j : 0;
      }
    } else
      for (let i = 0; i < n; i++) {
        ids[4 * i] = key === "drop" ? skin.joints.length - 1 : head;
        weights[4 * i] = 1;
      }
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let j = 4 * i; j < 4 * i + 4; j++) sum += weights[j];
      if (!(Math.abs(sum - 1) < 1e-5)) throw Error("Invalid trim weights");
    }
    if (!a.position.array.every(Number.isFinite) || !a.normal.array.every(Number.isFinite))
      throw Error("Invalid trim surface");
    if (part.isSkinnedMesh && source.clothMode) {
      const vertices = [];
      for (let i = 0; i < n; i++) {
        vertices.push(
          ...a.position.array.subarray(3 * i, 3 * i + 3),
          ...a.uv.array.subarray(2 * i, 2 * i + 2),
          ...ids.subarray(4 * i, 4 * i + 4),
          ...weights.subarray(4 * i, 4 * i + 4),
        );
      }
      source.cloth = {
        mode: source.clothMode,
        columns: part.userData.columns,
        vertices,
        indices: Array.from(g.index.array),
      };
    }
    const attributes = {
      POSITION: positions(a.position.array),
      NORMAL: add(a.normal.array, "VEC3"),
      TEXCOORD_0: add(a.uv?.array ?? new Float32Array(n * 2), "VEC2"),
      JOINTS_0: add(ids, "VEC4", 5123),
      WEIGHTS_0: add(weights, "VEC4"),
    };
    if (a.color) attributes.COLOR_0 = add(a.color.array, "VEC3");
    const material =
      materials.push({ name, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 } }) - 1;
    const primitive = {
      attributes,
      indices: add(Uint32Array.from(g.index.array), "SCALAR", 5125),
      material,
    };
    if (shapes.length) primitive.targets = shapes.map(() => ({ POSITION: zero(n) }));
    primitives.push(primitive);
    slots.push({
      name,
      ink: false,
      tex: a.uv ? "T_Brocade" : null,
      vertex: !!a.color,
      shade: [1, 1, 1],
      color: [1, 1, 1],
      double: true,
      cutoff: 0,
      hair: false,
      iris: false,
    });
  }
}
