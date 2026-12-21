import { bakeSword } from "./sword-bake.mjs";
import { at } from "./install.mjs";
import { bakeMotion } from "./movement.mjs";
import { bindCuffs } from "./performance.mjs";

export function glb(doc, bin) {
  const data = Buffer.from(JSON.stringify(doc));
  const j = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4, 32)]);
  const b = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  const words = (...numbers) => Buffer.from(new Uint32Array(numbers).buffer);
  return Buffer.concat([
    words(0x46546c67, 2, 28 + j.length + b.length, j.length, 0x4e4f534a),
    j,
    words(b.length, 0x004e4942),
    b,
  ]);
}
// Drop GPU resources from a private copy. Keep skinned geometry, blend
// shapes, human bone definitions, spring chains and rest transforms.
export async function bake(root, bytes, settings, plan, geometry = true) {
  const T = await at(root, "node_modules/three/build/three.module.js");
  const { GLTFLoader } = await at(root, "node_modules/three/examples/jsm/loaders/GLTFLoader.js");
  const { VRMLoaderPlugin } = await at(
    root,
    "node_modules/@pixiv/three-vrm/lib/three-vrm.module.js",
  );
  const file = Buffer.from(bytes),
    end = 20 + file.readUInt32LE(12);
  const doc = JSON.parse(file.toString("utf8", 20, end));
  const bin = file.subarray(end + 8);
  const stripped = structuredClone(doc);
  stripped.materials = doc.materials.map((m) => ({ name: m.name }));
  delete stripped.images;
  delete stripped.textures;
  delete stripped.animations;
  delete stripped.extensions.VRMC_vrm.meta.thumbnailImage;
  const src = glb(stripped, bin);
  const loaded = await new GLTFLoader()
    .register((p) => new VRMLoaderPlugin(p))
    .parseAsync(src.buffer.slice(src.byteOffset, src.byteOffset + src.length), "");
  const model = loaded.userData.vrm;
  model.update(0);
  model.scene.updateMatrixWorld(true);
  const human = Object.fromEntries(
    Object.entries(doc.extensions.VRMC_vrm.humanoid.humanBones).map(([key, b]) => [key, b.node]),
  );
  const used = new Set([...doc.skins.flatMap((s) => s.joints), ...Object.values(human)]);
  const parent = new Map();
  doc.nodes.forEach((n, i) => {
    for (const c of n.children ?? []) parent.set(c, i);
  });
  // Reduced skins may omit the root and intermediate transforms.
  for (const i of used) if (parent.has(i)) used.add(parent.get(i));
  const nodes = [...used].sort((a, b) => a - b);
  const raw = await Promise.all(nodes.map((i) => loaded.parser.getDependency("node", i)));
  const height = model.humanoid.getRawBoneNode("head").getWorldPosition(new T.Vector3()).y;
  if (!Number.isFinite(height) || height <= 0) throw Error("Invalid VRM head height.");
  const roles = Object.fromEntries(Object.entries(human).map(([k, id]) => [k, nodes.indexOf(id)]));
  const ids = nodes.map((id, i) => Object.keys(roles).find((k) => roles[k] === i) ?? "Joint_" + id);
  const rig = { nodes, ids, roles, height };
  const rest = raw.map((n) => [n.position.clone(), n.quaternion.clone(), n.scale.clone()]);
  const { runtime, clips } = plan;
  const decoded = Object.fromEntries(
    Object.entries(clips).map(([key, c]) => [
      key,
      { ...c, data: new Float32Array(Uint8Array.from(Buffer.from(c.data, "base64")).buffer) },
    ]),
  );
  const samples = bakeMotion(T, model, raw, decoded, runtime);
  if (!samples.every(Number.isFinite)) throw Error("Non-finite pose data for " + settings.name);
  const bank = Buffer.from(samples.buffer);
  let offset = 0;
  for (const slot of Object.values(runtime.slots)) {
    slot.count = samples[offset++];
    slot.startFloat = offset;
    offset += slot.count * (4 * raw.length + 3);
  }
  if (offset !== samples.length) throw Error("Sample bank layout mismatch.");
  const tailor = !settings.imported && settings.tailor === true;
  const sword = bakeSword(T, model, raw, plan.profile.sword);
  const product = { bank, rig, runtime, tailor, sword, swordSettings: plan.profile.sword };
  if (!geometry) return product;
  raw.forEach((n, i) => {
    n.position.copy(rest[i][0]);
    n.quaternion.copy(rest[i][1]);
    n.scale.copy(rest[i][2]);
    // VRM spring bones disable automatic local matrix updates. Flush the
    // last sampled pose before computing the mesh's inverse bind matrices.
    n.updateMatrix();
  });
  model.scene.updateMatrixWorld(true);
  const cuffs = new Map();
  bindCuffs(model, tailor, undefined, (g, entries) => cuffs.set(g, entries));
  return { ...product, source: { doc, bin, raw, model, T, parser: loaded.parser, cuffs } };
}
