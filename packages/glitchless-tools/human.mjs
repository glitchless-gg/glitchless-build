import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";
import { z } from "zod";
import { voiceTakes, resolveVoice } from "./speech.mjs";

const file = z.string().min(1).max(512);
const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,47}$/);
const wizardFields = {
  wizardId: z
    .string()
    .uuid()
    .optional()
    .describe("Use the current New Human wizardId from Copy LLM instructions."),
  guide: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,63}$/)
    .optional()
    .describe(
      "Read a Humanoit guide by key, e.g. wizard, face, body, hands, feet, beard or clothing.",
    ),
  schema: z
    .string()
    .regex(/^(?:list|humanoit_[a-z_]+)$/)
    .optional()
    .describe("Use list for available editor tools or a tool name for its schema."),
  method: z
    .string()
    .regex(/^(?:close|attach|publish|review|humanoit_[a-z_]+)$/)
    .optional()
    .describe(
      "Studio or native wizard command. Studio also accepts publish, attach and review. Omit to poll. End with close.",
    ),
  input: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      "Tool arguments. Use the latest revision for wizard writes. The server adds wizardId.",
    ),
  confirmPaid: z
    .boolean()
    .optional()
    .describe("Only true with explicit user permission for this paid generate or scan request."),
};
export const humanPairInput = {
  wizardId: z.string().uuid(),
  code: z.string().uuid().describe("Fresh one-time editor code only. Never save or repeat it."),
  origin: z
    .string()
    .max(160)
    .optional()
    .describe("Exact Humanoit editor origin from the handoff. Defaults to the hosted editor."),
  port: z.union([z.literal(5867), z.literal(15867), z.literal(25867)]).optional(),
};
export const humanInput = {
  ...wizardFields,
  brief: z.string().trim().min(1).max(2400).optional(),
  references: z
    .array(file)
    .min(1)
    .max(6)
    .optional()
    .describe(
      "Studio only. Authorized game-relative JPEG, PNG or WebP references, up to 12 MiB each.",
    ),
  autoReview: z
    .boolean()
    .optional()
    .describe(
      "Delegate local reviews to the agent for this character only. Show the creator the mode when starting.",
    ),
  action: z.enum([
    "studio",
    "takes",
    "performances",
    "make",
    "groom",
    "portrait",
    "verify-head",
    "check-updates",
    "gnm-status",
    "install-gnm",
    "wizard",
  ]),
  source: file
    .optional()
    .describe(
      "For performances, JSON voice manifest with clips and nearby recordings. For groom, the extracted Humanoit Runtime data folder. For portrait, an optional look or project JSON. For verify-head, the candidate GLB. Keep sources inside the game.",
    ),
  baseline: file
    .optional()
    .describe("Original Glitchless Human GLB inside this game for verify-head."),
  headScan: file
    .optional()
    .describe(
      "Optional registered eye64-v1 head JSON for photo fitting or verify-head. Without a scan, the orbit measures shape change.",
    ),
  take: z
    .string()
    .regex(/^[0-9a-f]{32}$/)
    .optional()
    .describe("One exact id from takes. Use this game’s original audio and directions."),
  audio: file
    .optional()
    .describe(
      "Project-relative voice MP3 or PCM WAV. Build also checks matching recordings and adjacent .tags.json files.",
    ),
  tags: file.optional().describe("Optional project-relative tagged script or alignment JSON."),
  gnm: z
    .boolean()
    .optional()
    .describe(
      "Opt in to local GNM refinement with make and photos. Check gnm-status first. Only install-gnm downloads the optional runtime.",
    ),
  photos: z
    .array(file)
    .min(2)
    .max(6)
    .optional()
    .describe(
      "2 to 6 game-relative JPEG or PNG views of one authorized adult. Include a clear front view. Optional three-quarter and side photos help with depth. Omit character.",
    ),
  glasses: z
    .enum(["auto", "black", "off"])
    .optional()
    .describe("Override the photo fit's glasses."),
  shirt: z
    .boolean()
    .optional()
    .describe("Sample the shirt from a clear frontal photo down to the waist. Omit wardrobe."),
  garment: file
    .optional()
    .describe(
      "Custom bind-space garment JSON for make. Read realistic-humans/wardrobe.md for flexible panels and rigid attachments.",
    ),
  character: z
    .enum(["pilot", "imani", "runner", "mack", "rafa"])
    .optional()
    .describe(
      "Optional example actor. For a new identity, author a recipe for the game's role, silhouette and action instead of reusing the sample.",
    ),
  wardrobe: z
    .enum(["ranger", "civic", "rain", "guild", "boxing", "athletic"])
    .optional()
    .describe(
      "Design for the activity and silhouette. Adapt a base cut in recipe or add garment for new geometry. Boxing and athletic are fitted cuts without cloth physics. Omit wardrobe to preserve custom recipe settings.",
    ),
  cloth: z
    .boolean()
    .optional()
    .describe(
      "Simulate the selected outfit’s hem and sleeves. Exports baked tracks and cloth.mjs for live Three.js motion.",
    ),
  tails: z
    .boolean()
    .optional()
    .describe(
      "Split tails for ranger or guild. Enables cloth. Choose the cut in wardrobe or recipe.",
    ),
  recipe: file.optional().describe("Existing character recipe JSON in the game."),
  out: name
    .optional()
    .describe(
      "Required for make, performances, verify-head, groom and portrait. New folder name at the game root.",
    ),
  locomotion: z
    .boolean()
    .optional()
    .describe("Include Walk, Run, StrafeLeft, StrafeRight, Jump and Leap for third-person play."),
  actions: z
    .boolean()
    .optional()
    .describe(
      "Include locomotion, five motion-selected Arc variations with queued transitions, Pulse, Jetpack, Dodge and effect events. With web, open play.html#blend and tap 1 to chain Arc.",
    ),
  sword: z
    .boolean()
    .optional()
    .describe(
      "Bake five directional cuts, a thrust, palm grip and guard into the stock actions for both engines. Includes actions. Keep custom mocap.",
    ),
  swordCuts: file
    .optional()
    .describe("Edited game-relative sword-cuts.json from an earlier make. Implies sword."),
  motions: z
    .array(
      z.object({
        name,
        file,
        action: z
          .string()
          .min(1)
          .max(160)
          .regex(/^[^#\x00-\x1f]+$/)
          .optional(),
      }),
    )
    .max(8)
    .optional()
    .describe("Local FBX, GLB or BVH motion files to retarget with Blender."),
  unreal: z
    .boolean()
    .optional()
    .describe(
      "With make, emit the Unreal 5.9 skeletal importer, performance recorder and guide. Requires a local Unreal project to import.",
    ),
  web: z
    .boolean()
    .optional()
    .describe(
      "Use buildPlay for Build Play with the adjacent GLB. Keep play.html for standalone offline use.",
    ),
  blender: z
    .boolean()
    .optional()
    .describe("Also generate enhanced geometry and a packed Blender scene."),
};

async function gameFile(root, relative, extensions, limit = 64) {
  if (
    NodePath.isAbsolute(relative) ||
    relative.split(/[\\/]/).some((s) => s === "..") ||
    !extensions.includes(NodePath.extname(relative).toLowerCase())
  )
    throw Error("Choose a supported file inside this game.");
  const actual = await NodeFSP.realpath(NodePath.join(root, relative));
  if (!actual.startsWith(root + NodePath.sep)) throw Error("Choose a file inside this game.");
  const stat = await NodeFSP.stat(actual);
  if (!stat.isFile() || stat.size > limit * 1024 * 1024) throw Error("Check file type and size.");
  return actual;
}

const exec = NodeUtil.promisify(NodeChildProcess.execFile);
const folder = NodeURL.fileURLToPath(new URL("./human/", import.meta.url)).replace(
  /\.asar([\\/])/u,
  ".asar.unpacked$1",
);
// The server that Build installs over SSH leaves the kit out, so say how to add it.
async function requireKit() {
  const found = await NodeFSP.access(NodePath.join(folder, "bin/glitchless-human")).then(
    () => true,
    () => false,
  );
  if (found) return;
  throw Error(
    "Glitchless Human is not on this computer. Servers that Build installs over SSH leave it out because it adds about 295 MB. " +
      "The Glitchless Build desktop app has it, in app.asar.unpacked/packages/glitchless-tools/human under its resources folder. Copy that folder here as " +
      folder +
      " and try again. Give the person the copy command from https://github.com/glitchless-gg/glitchless-build/blob/main/docs/user/remote-access.md#realistic-characters-on-an-ssh-host",
  );
}
// Each local stdio server belongs to one selected checkout. Lazy loading keeps the
// editor bridge (including its listener) out of ordinary offline character jobs.
let session,
  studio,
  starting = false;
async function wizardSession() {
  await requireKit();
  const module = NodeURL.pathToFileURL(NodePath.join(folder, "src/wizard.mjs")).href;
  session ??= import(module)
    .then((kit) => kit.createWizardSession())
    .catch(() => {
      session = undefined;
      throw Error("Install the prepared Glitchless Human wizard kit for this Build workspace.");
    });
  return session;
}
export async function closeHumanWizard() {
  studio?.close();
  studio = undefined;
  (await session)?.close();
  session = undefined;
}
export async function pairHumanWizard(raw, signal) {
  if (starting || (studio && !studio.closed))
    throw Error("Close the local studio before pairing another editor.");
  const args = z.object(humanPairInput).strict().parse(raw);
  return (await wizardSession()).pair(args, signal);
}
export async function humanRequest(game, raw, home, signal) {
  const args = z.object(humanInput).strict().parse(raw);
  if (args.unreal !== undefined && args.action !== "make") throw Error("Use unreal with make.");
  if (args.garment && args.action !== "make") throw Error("Use garment with make.");
  if ((args.sword !== undefined || args.swordCuts) && args.action !== "make")
    throw Error("Use sword or swordCuts with make.");
  const root = await NodeFSP.realpath(game);
  const keys = Object.keys(args).filter((key) => key !== "action");
  if (args.action === "gnm-status" || args.action === "install-gnm") {
    if (keys.length) throw Error("Use " + args.action + " alone, without game inputs.");
    return invokeKit(folder, [NodePath.join(folder, "bin/glitchless-human"), args.action]);
  }
  if (
    args.gnm !== undefined &&
    (args.action !== "make" || !args.photos || (args.gnm && args.headScan))
  )
    throw Error("Use gnm with make and photos, without headScan.");
  if (args.action === "studio") {
    const { references, brief, autoReview, source, method, input, wizardId } = args;
    if (references || brief || autoReview !== undefined) {
      if (
        !references ||
        !brief ||
        keys.some((key) => !["references", "brief", "autoReview"].includes(key))
      )
        throw Error("Start with references, brief and optional autoReview.");
      if (starting || (studio && !studio.closed))
        throw Error("A studio is already open for this game.");
      starting = true;
      try {
        await requireKit();
        const pictures = await Promise.all(
          references.map((file) => gameFile(root, file, [".png", ".jpg", ".jpeg", ".webp"], 12)),
        );
        const api = await import(
          NodeURL.pathToFileURL(NodePath.join(folder, "src/studio.mjs")).href
        );
        signal?.throwIfAborted();
        studio = await api.launchStudio({ references: pictures, brief, autoReview });
        if (signal?.aborted) {
          studio.close();
          signal.throwIfAborted();
        }
        return studio.details;
      } finally {
        starting = false;
      }
    }
    if (
      keys.some((key) => !["method", "input", "source", "wizardId"].includes(key)) ||
      (method === "close" && keys.length !== 1)
    )
      throw Error("Use only the studio method, input and applicable source.");
    if (method === "close") {
      studio?.close();
      studio = undefined;
      return { closed: true };
    }
    if (!studio || studio.closed) throw Error("Start a studio with a brief and references first.");
    if ((method === "publish" || method === "attach") !== Boolean(source))
      throw Error("Use source only with publish or attach.");
    const local = source
      ? await gameFile(
          root,
          source,
          method === "attach" ? [".glb"] : [".png", ".jpg", ".jpeg", ".webp"],
          method === "attach" ? 48 : 12,
        )
      : undefined;
    return studio.request({ method, input, source: local, wizardId }, signal);
  }
  if (
    keys.some((key) => ["references", "brief", "autoReview"].includes(key)) ||
    ["review", "publish", "attach"].includes(args.method)
  )
    throw Error("Use action studio for this field.");
  if (args.action === "wizard") {
    if (
      keys.some((key) => !Object.hasOwn(wizardFields, key)) ||
      ((args.guide || args.schema || args.method === "close") && keys.length !== 1) ||
      ((args.input || args.method) && args.method !== "close" && !args.wizardId) ||
      (args.confirmPaid !== undefined && args.method !== "humanoit_wizard_update")
    )
      throw Error(
        "Use wizard alone, with one guide or schema, or with wizardId and an editor request.",
      );
    if (args.method === "close") {
      await closeHumanWizard();
      return { connected: false };
    }
    return (await wizardSession()).request(args, signal);
  }
  if (keys.some((key) => Object.hasOwn(wizardFields, key)))
    throw Error("Use wizard fields only with action wizard.");
  if (args.action === "check-updates") {
    if (Object.keys(args).some((key) => key !== "action"))
      throw Error("Use check-updates alone, without game inputs.");
    return invokeKit(folder, [NodePath.join(folder, "bin/glitchless-human"), "check-updates"]);
  }
  if (args.action === "performances") {
    if (!args.source || !args.out || keys.some((key) => key !== "source" && key !== "out"))
      throw Error("Use performances with a source JSON manifest and new out directory.");
    const result = await invokeKit(root, [
      NodePath.join(folder, "bin/glitchless-human"),
      "performances",
      "--source",
      await gameFile(root, args.source, [".json"], 4),
      "--out",
      NodePath.join(root, args.out),
    ]);
    return { ...result, directory: args.out };
  }
  if (args.action === "verify-head") {
    if (
      !args.source ||
      !args.baseline ||
      !args.out ||
      Object.keys(args).some(
        (key) => !["action", "baseline", "source", "headScan", "out"].includes(key),
      )
    )
      throw Error(
        "Use verify-head with baseline, source, a new out folder and an optional headScan.",
      );
    const result = await invokeKit(root, [
      NodePath.join(folder, "bin/glitchless-human"),
      "verify-head",
      "--baseline",
      await gameFile(root, args.baseline, [".glb"], 256),
      "--source",
      await gameFile(root, args.source, [".glb"], 256),
      ...(args.headScan ? ["--head-scan", await gameFile(root, args.headScan, [".json"], 32)] : []),
      "--out",
      NodePath.join(root, args.out),
    ]);
    return { ...result, directory: args.out };
  }
  if (args.baseline) throw Error("Use baseline only with verify-head.");
  if (args.headScan && (args.action !== "make" || !args.photos))
    throw Error("Use headScan with make and photos or with verify-head.");
  if (args.action === "portrait") {
    if (!args.out || Object.keys(args).some((key) => !["action", "source", "out"].includes(key)))
      throw Error("Use portrait with a new out folder and an optional source JSON.");
    const input = args.source ? await gameFile(root, args.source, [".json"], 32) : undefined;
    const {
      settings,
      renderer,
      module,
      pose,
      expressions,
      expressionHeader,
      unreal,
      instructions,
      source,
      bind,
    } = await invokeKit(root, [
      NodePath.join(folder, "bin/glitchless-human"),
      "portrait",
      ...(input ? ["--source", input] : []),
      "--out",
      NodePath.join(root, args.out),
    ]);
    return {
      directory: args.out,
      settings,
      renderer,
      module,
      pose,
      expressions,
      expressionHeader,
      unreal,
      instructions,
      source,
      bind,
    };
  }
  if (args.action === "groom") {
    if (
      !args.source ||
      !args.out ||
      Object.keys(args).some((key) => !["action", "source", "out"].includes(key))
    )
      throw Error("Use groom with just source and a new out folder.");
    if (NodePath.isAbsolute(args.source) || args.source.split(/[\\/]/).includes(".."))
      throw Error("Choose an extracted hair bake inside this game.");
    const input = await NodeFSP.realpath(NodePath.join(root, args.source));
    if (!input.startsWith(root + NodePath.sep) || !(await NodeFSP.stat(input)).isDirectory())
      throw Error("Choose an extracted hair bake inside this game.");
    const { fibers, stations, bytes, directional, settings, unreal, closeup } = await invokeKit(
      root,
      [
        NodePath.join(folder, "bin/glitchless-human"),
        "groom",
        "--source",
        input,
        "--out",
        NodePath.join(root, args.out),
      ],
    );
    return {
      directory: args.out,
      renderer: "groom.mjs",
      data: "strands.bin",
      directional,
      settings,
      unreal,
      closeup,
      fibers,
      stations,
      bytes,
    };
  }
  if (args.source) throw Error("Use groom, portrait or verify-head with source.");
  if (args.photos && args.action !== "make") throw Error("Use make for photos.");
  if (args.photos && args.character) throw Error("Choose photos or a stock character.");
  if (!args.photos && (args.shirt || args.glasses))
    throw Error("Supply 2 to 6 photos for shirt or glasses.");
  if (args.shirt && args.wardrobe) throw Error("Choose shirt or wardrobe.");
  if (args.action === "takes") return { takes: await voiceTakes(root, home) };
  if (!args.out) throw Error("Choose a new output folder name.");
  if (args.tags && !args.audio && !args.take) throw Error("Choose a recording for these tags.");
  const audio = args.audio ? await gameFile(root, args.audio, [".wav", ".mp3"]) : undefined;
  const recipe = args.recipe
    ? await gameFile(root, args.recipe, [".json"], 4)
    : args.photos
      ? undefined
      : NodePath.join(folder, "examples", (args.character ?? "pilot") + ".json");
  const argv = [
    NodePath.join(folder, "bin/glitchless-human"),
    "make",
    "--out",
    NodePath.join(root, args.out),
  ];
  if (recipe) argv.push("--recipe", recipe);
  for (const photo of args.photos ?? []) {
    argv.push("--photo", await gameFile(root, photo, [".jpg", ".jpeg", ".png"], 32));
  }
  if (args.gnm) argv.push("--gnm");
  if (args.headScan) argv.push("--head-scan", await gameFile(root, args.headScan, [".json"], 32));
  if (args.shirt) argv.push("--shirt");
  if (args.glasses) argv.push("--glasses", args.glasses);
  const voice = await resolveVoice(root, { take: args.take, audio }, home);
  if (voice.audio) {
    argv.push("--audio", voice.audio);
    let sidecar = voice.sidecar;
    if (args.tags) sidecar = await gameFile(root, args.tags, [".json", ".txt"], 4);
    // Check adjacent metadata inside the game, including its resolved path.
    if (!sidecar) {
      for (const candidate of [args.audio.slice(0, -4) + ".tags.json", args.audio + ".tags.json"]) {
        try {
          sidecar = await gameFile(root, candidate, [".json"], 4);
          break;
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }
    }
    if (sidecar) argv.push("--tags", sidecar);
    else argv.push("--no-sidecar");
  }
  if (args.garment) argv.push("--garment", await gameFile(root, args.garment, [".json"], 16));
  if (args.wardrobe) argv.push("--wardrobe", args.wardrobe);
  if (args.cloth !== undefined) argv.push(args.cloth ? "--cloth" : "--no-cloth");
  if (args.tails) argv.push("--tails");
  if (args.web) argv.push("--web");
  if (args.unreal) argv.push("--unreal");
  if (args.blender) argv.push("--blender");
  if (args.locomotion) argv.push("--locomotion");
  if (args.actions) argv.push("--actions");
  if (args.sword) argv.push("--sword");
  if (args.swordCuts) argv.push("--sword-cuts", await gameFile(root, args.swordCuts, [".json"], 1));
  for (const motion of args.motions ?? []) {
    const file = await gameFile(root, motion.file, [".fbx", ".bvh", ".glb"], 128);
    if (file.includes("#")) throw Error("Remove # from the motion path.");
    argv.push("--motion", motion.name + "=" + file + (motion.action ? "#" + motion.action : ""));
  }
  const {
    clips,
    photos,
    fit,
    blender,
    triangles,
    recipe: savedRecipe,
    unrealKit,
    notices,
    analysis,
    locomotion,
    model,
    preview,
    play,
    buildPlay,
    cues,
    tags,
    audio: playback,
    joints,
    morphs,
    wardrobe,
    wardrobeReview,
    garment,
    sword,
    cloth,
  } = await invokeKit(root, argv);
  // The full angle table and surface measurements remain in fit.json.
  const review = photos?.geometry?.headReview;
  if (review) {
    photos.geometry.headReview = {
      reference: review.reference,
      meaning: review.meaning,
      units: review.units,
      measured: review.orbit.after.measured,
      volumeValid: review.volume.after.valid,
      regressions: review.orbit.regressions,
    };
  }
  return {
    directory: args.out,
    recipe: savedRecipe,
    ...(unrealKit && { unrealKit }),
    notices,
    triangles,
    ...(photos && { photos, fit }),
    ...(blender && { blender }),
    model,
    preview,
    play,
    buildPlay,
    cues,
    tags,
    audio: playback,
    clips,
    ...(locomotion && { motionModule: "motion-data.mjs" }),
    // Per-frame ribbon vectors stay in motion.json, outside the agent's prompt.
    locomotion:
      locomotion &&
      Object.fromEntries(
        Object.entries(locomotion).map(([key, { ribbon: _ribbon, ...summary }]) => [key, summary]),
      ),
    joints,
    morphs,
    wardrobe,
    ...(wardrobeReview && { wardrobeReview }),
    garment,
    sword,
    cloth,
    timing: analysis?.emotionTiming,
    ignoredTags: analysis?.ignoredTags,
  };
}

async function invokeKit(root, argv) {
  await requireKit();
  try {
    const { stdout } = await exec(process.execPath, argv, {
      cwd: root,
      timeout: argv[1] === "install-gnm" ? 4200000 : 900000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}) },
    });
    return JSON.parse(stdout);
  } catch (error) {
    let detail;
    try {
      detail = JSON.parse(error.stderr).error;
    } catch {}
    throw Error(
      detail?.slice(0, 300) ?? "Human generation failed. Check the kit and input files.",
      { cause: error },
    );
  }
}
