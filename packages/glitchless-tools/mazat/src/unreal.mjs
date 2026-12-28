import { bakeGarment } from "./garment.mjs";
import { appendDetails, shaders } from "./hybrid-bake.mjs";
import { role } from "./hybrid.mjs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { practiceSword } from "./practice-sword.mjs";
import { glb } from "./bake.mjs";
import { irisShader } from "./performance.mjs";

const array3 = "VEC3";
const float = 5126;
const facial = [
  "Fcl_MTH_A",
  "Fcl_MTH_Up",
  "Fcl_BRW_Surprised",
  "Fcl_EYE_Close",
  "Fcl_EYE_Surprised",
  "Fcl_EYE_Angry",
  "Fcl_BRW_Angry",
];
const cuffs = ["Cuff_L_X", "Cuff_L_Y", "Cuff_L_Z", "Cuff_R_X", "Cuff_R_Y", "Cuff_R_Z"];
const pretty = (x) => JSON.stringify(x, null, 2) + "\n";
function extract(doc, bin, index) {
  const image = doc.images[doc.textures[index].source];
  let data;
  if (image.uri) data = Buffer.from(image.uri.split(",")[1], "base64");
  else {
    const v = doc.bufferViews[image.bufferView];
    const start = v.byteOffset ?? 0;
    data = bin.subarray(start, start + v.byteLength);
  }
  const ext =
    data.readUInt32BE(0) === 0x89504e47
      ? "png"
      : data.readUInt16BE(0) === 0xffd8
        ? "jpg"
        : data.toString("ascii", 8, 12) === "WEBP"
          ? "webp"
          : null;
  if (!ext) throw Error("Unsupported embedded texture " + index);
  return { data, ext };
}
function values(a, size = 3) {
  const dst = new Float32Array(a.count * size);
  for (let i = 0; i < a.count; i++)
    for (let c = 0; c < size; c++) dst[i * size + c] = a.getComponent(i, c);
  return dst;
}

// UE Interchange imports one skeleton with a joint table shared by every
// section. Remap each skin separately, including reduced Chibi/PS2 skins.
async function buildMesh(folder, settings, { source, rig }) {
  const { raw, doc, bin, T, model, parser } = source;
  const chunks = [],
    bufferViews = [],
    accessors = [],
    materials = [],
    primitives = [],
    slots = [];
  let length = 0;
  function add(data, type, componentType = float, range = false) {
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const id = bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length }) - 1;
    const pad = (4 - (bytes.length % 4)) % 4;
    chunks.push(bytes, Buffer.alloc(pad));
    length += bytes.length + pad;
    const a = { type, componentType, bufferView: id, count: data.length / size };
    if (range) {
      const min = Array(size).fill(Infinity),
        max = Array(size).fill(-Infinity);
      for (let j = 0; j < data.length; j++) {
        min[j % size] = Math.min(min[j % size], data[j]);
        max[j % size] = Math.max(max[j % size], data[j]);
      }
      Object.assign(a, { min, max });
    }
    return accessors.push(a) - 1;
  }
  const positions = (data) => add(data, array3, float, true);
  const empty = new Map();
  function zero(count) {
    if (!empty.has(count)) empty.set(count, positions(new Float32Array(count * 3)));
    return empty.get(count);
  }
  const joint = new Map(raw.map((bone, i) => [bone, i]));
  const nodes = raw.map((o, i) => {
    const children = o.children.filter((n) => joint.has(n)).map((n) => joint.get(n));
    const n = {
      name: rig.ids[i],
      translation: o.position.toArray(),
      rotation: o.quaternion.toArray(),
    };
    if (children.length) n.children = children;
    if (o.scale.toArray().some((s) => Math.abs(1 - s) > 1e-5)) n.scale = o.scale.toArray();
    return n;
  });
  const roots = raw.flatMap((o, i) => (joint.has(o.parent) ? [] : [i]));
  const root =
    roots.length === 1 ? roots[0] : nodes.push({ name: "MotionRoot", children: roots }) - 1;
  const body = nodes.push({ name: "AvatarBody", skin: 0, mesh: 0 }) - 1;
  const meshes = [];
  model.scene.traverse((o) => {
    if (o.isSkinnedMesh) meshes.push(o);
  });
  if (!meshes.length) throw Error("No skinned primitives in this VRM.");
  const shapes = facial.filter((name) =>
    meshes.some((m) => Object.hasOwn(m.morphTargetDictionary ?? {}, name)),
  );
  if (source.cuffs.size) shapes.push(...cuffs);
  const inverseBindMatrices = add(
    Float32Array.from(raw.flatMap((o) => o.matrixWorld.clone().invert().toArray())),
    "MAT4",
  );
  const skins = [{ joints: raw.map((_, i) => i), skeleton: root, inverseBindMatrices }];
  const textures = new Map();
  for (const [i, o] of meshes.entries()) {
    const m = doc.materials[parser.associations.get(o.material)?.materials];
    if (!m) throw Error("Missing material on " + o.name);
    const mt = m.extensions?.VRMC_materials_mtoon ?? {};
    const pbr = m.pbrMetallicRoughness ?? {},
      texIndex = pbr.baseColorTexture?.index;
    const tex = texIndex === undefined ? null : "T_Map" + texIndex;
    if (tex && !textures.has(tex)) {
      const { data, ext } = extract(doc, bin, texIndex);
      textures.set(tex, ext);
      await NodeFSP.writeFile(NodePath.join(folder, tex + "." + ext), data);
    }
    const g = o.geometry,
      a = g.attributes;
    if (!a.normal) g.computeVertexNormals();
    const count = a.position.count;
    const coords = values(a.position),
      normals = values(a.normal);
    const indices = g.index
      ? Uint32Array.from(g.index.array)
      : Uint32Array.from({ length: count }, (_, j) => j);
    const map = o.skeleton.bones.map((b) => joint.get(b));
    const ids = new Uint16Array(count * 4),
      weights = values(a.skinWeight, 4);
    for (let j = 0; j < count; j++)
      for (let k = 0; k < 4; k++) {
        const idx = map[a.skinIndex.getComponent(j, k)];
        if (idx === undefined && weights[j * 4 + k] > 0)
          throw Error("Missing skin joint on " + o.name);
        ids[j * 4 + k] = idx ?? 0;
      }
    // GLTFLoader binds glTF skins in world space. For imported bind matrices
    // use the actual weighted rest-space positions.
    const normal = new T.Vector3(),
      point = new T.Vector3();
    const rest = o.skeleton.bones.map((b, j) =>
      b.matrixWorld.clone().multiply(o.skeleton.boneInverses[j]).multiply(o.bindMatrix),
    );
    if (
      rest.some((m) => !m.elements.every((x, j) => Math.abs(x - (j % 5 === 0 ? 1 : 0)) < 0.0001))
    ) {
      for (let j = 0; j < count; j++) {
        point.fromBufferAttribute(a.position, j);
        o.applyBoneTransform(j, point)
          .applyMatrix4(o.matrixWorld)
          .toArray(coords, 3 * j);
        normal.setScalar(0);
        for (let k = 0; k < 4; k++)
          if (weights[j * 4 + k] > 0)
            normal.addScaledVector(
              point
                .fromBufferAttribute(a.normal, j)
                .transformDirection(rest[a.skinIndex.getComponent(j, k)]),
              weights[4 * j + k],
            );
        normal.normalize().toArray(normals, 3 * j);
      }
    }
    const common = {
      JOINTS_0: add(ids, "VEC4", 5123),
      WEIGHTS_0: add(weights, "VEC4"),
      TEXCOORD_0: add(a.uv ? values(a.uv, 2) : new Float32Array(count * 2), "VEC2"),
    };
    if (a.color) common.COLOR_0 = add(values(a.color, 3), "VEC3");
    const targets = shapes.map((name) => {
      const channel = cuffs.indexOf(name),
        attr = g.morphAttributes.position?.[o.morphTargetDictionary?.[name]];
      if (attr) return { POSITION: positions(values(attr)) };
      const entries = source.cuffs.get(g);
      if (channel < 0 || !entries) return { POSITION: zero(count) };
      const delta = new Float32Array(count * 3);
      for (const [base, arm, weight] of entries)
        if (arm === channel - (channel % 3)) delta[base + (channel % 3)] = 0.08 * weight;
      return { POSITION: positions(delta) };
    });
    function section(ink, pos, norm, idx) {
      const name = (ink ? "Ink" : "Paint") + i;
      const material =
        materials.push({ name, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 } }) -
        1;
      const p = {
        attributes: { ...common, POSITION: positions(pos), NORMAL: add(norm, "VEC3") },
        indices: add(idx, "SCALAR", 5125),
        material,
      };
      if (targets.length) p.targets = targets;
      primitives.push(p);
      slots.push({
        name,
        ink,
        tex,
        shade: mt.shadeColorFactor ?? [0.8, 0.8, 0.8],
        color: pbr.baseColorFactor ?? [1, 1, 1, 1],
        double: !ink && !!m.doubleSided,
        cutoff:
          m.alphaMode === "BLEND" ? 0.21 : m.alphaMode === "MASK" ? (m.alphaCutoff ?? 0.5) : 0,
        hybrid: settings.hybrid && !ink ? role(m.name) : undefined,
        hair: /Hair/i.test(m.name),
        vertex: !!a.color,
        iris: !ink && !settings.imported && settings.style === "Anime" && /EyeIris/i.test(m.name),
      });
    }
    bakeGarment(source, settings.hybrid, o, i, mt.outlineWidthFactor || 0, coords, ids, weights);
    section(false, coords, normals, indices);
    if (mt.outlineWidthFactor > 0 && settings.style !== "PS2") {
      const back = indices.slice();
      for (let j = 0; j < back.length; j += 3) [back[j], back[j + 1]] = [back[j + 1], back[j]];
      section(
        true,
        coords.map((x, j) => x + normals[j] * mt.outlineWidthFactor),
        normals.map((x) => -x),
        back,
      );
    }
  }
  if (settings.hybrid) {
    appendDetails({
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
    });
    if (source.layers) {
      source.cloth ??= { mode: settings.hybrid.cloth };
      source.cloth.layers = source.layers;
    }
    if (source.cloth) source.cloth.selfCollision = settings.hybrid.selfCollision;
    if (source.cloth)
      await NodeFSP.writeFile(NodePath.join(folder, "cloth.json"), JSON.stringify(source.cloth));
    if (source.brocade)
      await NodeFSP.writeFile(NodePath.join(folder, "T_Brocade.png"), source.brocade);
    for (const [name, code] of shaders(settings))
      await NodeFSP.writeFile(NodePath.join(folder, name), code);
  }
  const mesh = { name: "Avatar", primitives };
  if (shapes.length)
    Object.assign(mesh, { weights: shapes.map(() => 0), extras: { targetNames: shapes } });
  const out = glb(
    {
      asset: { version: "2.0", generator: "Glitchless Anime" },
      scene: 0,
      scenes: [{ nodes: [root, body] }],
      nodes,
      skins,
      meshes: [mesh],
      materials,
      buffers: [{ byteLength: length }],
      bufferViews,
      accessors,
    },
    Buffer.concat(chunks),
  );
  await NodeFSP.writeFile(NodePath.join(folder, "Avatar.glb"), out);
  const shader = irisShader(settings.eyeColor)
    .replaceAll("vec2", "float2")
    .replaceAll("vec3", "float3")
    .replaceAll("mix(", "lerp(");
  await NodeFSP.writeFile(NodePath.join(folder, "Iris.ush"), shader);
  await NodeFSP.writeFile(
    NodePath.join(folder, "material.json"),
    pretty({ slots, shapes, style: settings.style, light: settings.light }),
  );
}

export async function writeUE(out, settings, baked) {
  const dest = NodePath.join(out, "UE");
  await NodeFSP.cp(new URL("unreal/", import.meta.url), dest, { recursive: true });
  const source = NodePath.join(dest, "SourceArt");
  await NodeFSP.mkdir(source, { recursive: true });
  await buildMesh(source, settings, baked);
  await NodeFSP.writeFile(NodePath.join(source, "Sword.glb"), practiceSword(baked.source.T));
  await NodeFSP.writeFile(NodePath.join(source, "sword.bin"), baked.sword.bank);
  await NodeFSP.writeFile(NodePath.join(source, "motion.bin"), baked.bank);
  await NodeFSP.writeFile(
    NodePath.join(source, "motion.json"),
    pretty({ rig: baked.rig, runtime: baked.runtime, sword: baked.sword.config }),
  );
}
