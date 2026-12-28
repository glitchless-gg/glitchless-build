import { hybridOptions } from "./hybrid.mjs";
import { prepareHybrid } from "./hybrid-bake.mjs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import { playable, previewModule } from "./playable.mjs";
import { bake } from "./bake.mjs";
import { writeUE } from "./unreal.mjs";
import { prepareMotions } from "./profile.mjs";
import { at, runtime, turntable } from "./install.mjs";
import pin from "./pin.json" with { type: "json" };
import { fitWear, materialSettings, validateRecord, revise, visible } from "./changes.mjs";

const json = (value) => JSON.stringify(value, null, 2) + "\n";
const esc = (value) => JSON.stringify(value).replaceAll("<", "\\u003c");
const maxSize = 128 * 1024 * 1024;
export async function gameInput(root, path, image = false) {
  if (
    typeof path !== "string" ||
    NodePath.isAbsolute(path) ||
    path.split(/[\\/]/).includes("..") ||
    !(image ? /\.(png|webp|jpe?g)$/i : /\.(json|vrm)$/i).test(path)
  )
    throw Error("Choose a supported game-relative file.");
  root = await NodeFSP.realpath(root);
  const file = await NodeFSP.realpath(NodePath.join(root, path));
  const rel = NodePath.relative(root, file);
  if (NodePath.isAbsolute(rel) || rel === ".." || rel.startsWith("../") || rel.startsWith("..\\"))
    throw Error("Choose a file inside this game.");
  return file;
}
export async function readSource(path) {
  const info = await NodeFSP.stat(path);
  if (!info.isFile() || info.size > maxSize) throw Error("Choose a local file up to 128 MiB.");
  const data = await NodeFSP.readFile(path);
  if (/\.vrm$/i.test(path)) return importVrm(data);
  if (!/\.json$/i.test(path))
    throw Error("Choose a JSON character recipe or a self-contained VRM.");
  let obj;
  try {
    obj = JSON.parse(data.toString("utf8").replace(/^\uFEFF/, ""));
  } catch {
    throw Error("Invalid Mazat project JSON.");
  }
  obj = await wardrobeSettings(obj);
  validateRecord(obj);
  if ("inputVrm" in obj) throw Error("Use source for a VRM. Recipe file paths are not read.");
  return obj;
}
export async function options(section) {
  const root = await runtime();
  const all = await (await at(root, "tools/agent.mjs")).availableOptions();
  if (section && section !== "summary") {
    if (!Object.hasOwn(all, section) && section !== "all")
      throw Error("Select one section from options.");
    return section === "all" ? all : { [section]: all[section] };
  }
  return {
    builds: all.builds,
    templates: all.templates.map(({ id, body, build, style, hair }) => ({
      id,
      body,
      build,
      style,
      hair,
    })),
    presets: Object.keys(all.shading.presets),
    features: Object.keys(all.features),
    sections: Object.keys(all),
    usage:
      "Inspect one section for exact values. Use pieces for compatible wear and locks. Anime uses Sculpt.",
  };
}
async function garmentRows(root, w) {
  return w.wardrobeCatalog(
    JSON.parse(
      await NodeFSP.readFile(NodePath.join(root, "public/library/pieces/index.json"), "utf8"),
    ),
  );
}
export async function wardrobeSettings(input) {
  if (!Array.isArray(input?.wear)) return input;
  const root = await runtime();
  return fitWear(input, await garmentRows(root, await at(root, "src/wardrobe.js")));
}
export async function pieces({ slot, body, query = "", offset = 0 } = {}) {
  if (body && !["Male", "Female"].includes(body)) throw Error("Select Female or Male.");
  if (!Number.isSafeInteger(offset) || offset < 0) throw Error("Use a nonnegative offset.");
  const root = await runtime();
  const w = await at(root, "src/wardrobe.js"),
    h = await at(root, "src/hair.js");
  const rows = await garmentRows(root, w);
  rows.push({ id: h.bald, slot: "AllHair", label: h.bald });
  const items = [];
  for (const r of rows) {
    if (r.hidden || (slot && slot.toLowerCase() !== r.slot.toLowerCase()) || !w.fits(r, body))
      continue;
    const label = r.parts ? w.garmentName(r) : h.hairStyle(r).label;
    const group = r.parts ? w.cutName(r) : h.hairStyle(r).group;
    if (![r.id, label, group, r.label].join(" ").toLowerCase().includes(query.toLowerCase()))
      continue;
    items.push({
      id: r.id,
      slot: r.slot,
      label,
      group,
      field: r.parts ? "wear" : "locks",
      ...(r.parts
        ? {
            fit: w.fitFor(r),
            dyes: w.dyeOptions(r),
            materials: w.surfaces(r).map((m) => m.key),
            defaults: w.defaultTints(r),
          }
        : {}),
    });
  }
  return {
    total: items.length,
    slots: [...new Set(rows.map((x) => x.slot))],
    items: items.slice(offset, offset + 12),
    next: offset + 12 < items.length ? offset + 12 : null,
  };
}

function localImages(doc) {
  if (doc.buffers?.some((b) => b.uri))
    throw Error("Use a self-contained VRM with embedded buffers.");
  if (doc.images?.some((i) => i.uri && !/^data:image\/(png|webp|jpeg);base64,/i.test(i.uri)))
    throw Error("Use a self-contained VRM with embedded textures.");
}
async function importVrm(bytes) {
  const root = await runtime();
  const { readAvatar, projectSource } = await at(root, "src/avatar.js");
  const { doc } = readAvatar(bytes);
  localImages(doc);
  const { project } = await at(root, "src/catalog.js");
  return {
    ...project("import"),
    name: doc.extensions.VRMC_vrm.meta.name,
    source: Buffer.from(projectSource(bytes)).toString("base64"),
  };
}
export function inspectDoc(doc) {
  localImages(doc);
  const v = doc.extensions?.VRMC_vrm;
  const bones = v?.humanoid?.humanBones ?? {};
  for (const key of ["hips", "spine", "head", "leftHand", "rightHand", "leftFoot", "rightFoot"]) {
    if (!doc.nodes?.[bones[key]?.node]) throw Error("Missing humanoid bone " + key);
  }
  const materials = doc.materials ?? [];
  const mtoon = materials.filter((m) => m.extensions?.VRMC_materials_mtoon).length;
  if (v.specVersion !== "1.0" || !doc.skins?.length || !mtoon)
    throw Error("Expected a skinned VRM 1.0 character with MToon materials.");
  const expressions = Object.keys(v.expressions?.preset ?? {});
  const style = ["PS2", "Chibi"].includes(doc.asset.extras?.mazatBuild)
    ? doc.asset.extras.mazatBuild
    : "Anime";
  return {
    name: v.meta.name,
    style,
    vrmVersion: v.specVersion,
    bones: Object.keys(bones).length,
    skins: doc.skins.length,
    mtoon,
    expressions,
    blink: expressions.includes("blink"),
    springChains: doc.extensions.VRMC_springBone?.springs?.length ?? 0,
    triangles: doc.meshes
      .flatMap((m) => m.primitives)
      .reduce(
        (n, p) =>
          n +
          ((p.mode ?? 4) === 4
            ? Math.floor(doc.accessors[p.indices ?? p.attributes.POSITION].count / 3)
            : 0),
        0,
      ),
  };
}
export async function inspect(path) {
  if (!/\.vrm$/i.test(path)) return { character: visible(await readSource(path)) };
  const info = await NodeFSP.stat(path);
  if (!info.isFile() || info.size > maxSize) throw Error("Choose a VRM under 128 MiB.");
  const { readAvatar } = await at(await runtime(), "src/avatar.js");
  const { doc } = readAvatar(await NodeFSP.readFile(path));
  return {
    ...inspectDoc(doc),
    materials: doc.materials.map((m, index) => ({ index, name: m.name })),
  };
}
export async function compile(input, patch) {
  input = materialSettings(await wardrobeSettings(input));
  if (Object.hasOwn(input, "inputVrm"))
    throw Error("Supply a VRM as source, never as a path inside JSON.");
  if (input.source !== undefined && input.base !== "import")
    throw Error("Embedded source requires an imported project.");
  const root = await runtime();
  if (input.source !== undefined) {
    const { readAvatar } = await at(root, "src/avatar.js");
    localImages(readAvatar(Buffer.from(input.source, "base64")).doc);
  }
  const { createCharacter } = await at(root, "tools/agent.mjs");
  // A compact template must first resolve its real wear, dye and hair maps.
  if (patch && !input.version) input = (await createCharacter(input)).recipe;
  const resolved = patch ? revise(input, await wardrobeSettings(patch)) : input;
  const result = await createCharacter(resolved);
  const report = inspectDoc(result.doc);
  if (report.name !== result.recipe.name.trim())
    throw Error("Exported name does not match the project.");
  return { ...result, report, root };
}
export async function saveCharacter(input, directory, patch, motion, hybrid) {
  const look = hybridOptions(hybrid);
  const out = NodePath.resolve(directory);
  const { recipe, bytes, report, root } = await compile(input, patch);
  const { shadingFor } = await at(root, "src/shading.js");
  const {
    azimuth = 31,
    elevation = 41,
    intensity = 100,
    preset = "Source",
  } = shadingFor(recipe) ?? {};
  const settings = {
    ...report,
    motionVersion: 1,
    imported: recipe.base === "import",
    tailor: recipe.base !== "import" && recipe.wear?.Onepiece === "Onepiece-105",
    eyeColor: typeof recipe.eyeColor === "string" ? recipe.eyeColor : undefined,
    shading: report.style === "PS2" ? "PS2" : preset,
    light: { azimuth, elevation, intensity },
    mazat: pin.version,
    commit: pin.commit,
    sha256: NodeCrypto.createHash("sha256").update(bytes).digest("hex"),
  };
  const [template, js] = await Promise.all([
    NodeFSP.readFile(new URL("player.html", import.meta.url), "utf8"),
    turntable(root).then(({ outputFiles }) => outputFiles[0].text),
  ]);

  await NodeFSP.mkdir(NodePath.dirname(out), { recursive: true });
  try {
    await NodeFSP.mkdir(out);
  } catch (e) {
    if (e.code === "EEXIST")
      throw Error("Choose a new output folder. Existing files are unchanged.", { cause: e });
    throw e;
  }
  const file = (name) => NodePath.join(out, name);
  try {
    const plan = await prepareMotions(root, motion);
    const baked = await bake(root, bytes, settings, plan);
    if (look) await prepareHybrid(root, baked.source, settings, look);
    const html = template
      .replace("__PLAYER__", () => js.replaceAll(/<\/script/gi, "<\\/script"))
      .replace("__SETTINGS__", () => esc(settings))
      .replace("__MODEL__", () => Buffer.from(bytes).toString("base64"));
    await NodeFSP.writeFile(file("character.avatar.json"), json(recipe));
    await NodeFSP.writeFile(file("character.vrm"), bytes);
    await NodeFSP.writeFile(file("character.json"), json(settings));
    await NodeFSP.writeFile(file("index.html"), html);
    await writeUE(out, settings, baked);
    const { rig, runtime: timing, bank } = baked;
    const player = { ...settings, rig, motion: timing, sword: baked.swordSettings };
    await NodeFSP.writeFile(file("preview.mjs"), await previewModule(root, player, bank));
    await NodeFSP.writeFile(file("play.html"), await playable(root, bytes, player, { bank }));
    await NodeFSP.mkdir(file("motion"));
    for (const name of ["performance.mjs", "movement.mjs"])
      await NodeFSP.copyFile(new URL(name, import.meta.url), file("motion/" + name));
    await NodeFSP.writeFile(file("motion/clips.json"), json(plan.clips));
    await NodeFSP.writeFile(file("motion/profile.json"), json(plan.profile));
    await NodeFSP.writeFile(file("motion/available.json"), json(plan.catalog));
    await NodeFSP.copyFile(NodePath.join(root, "src/integration/loader.mjs"), file("loader.mjs"));
    await NodeFSP.copyFile(NodePath.join(root, "NOTICES.txt"), file("NOTICES.txt"));
    const proof = await inspect(file("character.vrm"));
    if (
      proof.bones !== settings.bones ||
      proof.name !== settings.name ||
      JSON.parse(await NodeFSP.readFile(file("character.avatar.json"), "utf8")).name !== recipe.name
    )
      throw Error("Could not verify saved files.");
    return {
      directory: directory,
      project: "character.avatar.json",
      model: "character.vrm",
      settings: "character.json",
      preview: "index.html",
      playable: "play.html",
      webModule: "preview.mjs",
      motion: "motion/clips.json",
      profile: "motion/profile.json",
      catalog: "motion/available.json",
      unreal: "UE/MotionStage.uproject",
      unrealLauncher: "UE/launch.mjs",
      loader: "loader.mjs",
      ...settings,
    };
  } catch (e) {
    await NodeFSP.rm(out, { force: true, recursive: true });
    throw e;
  }
}
