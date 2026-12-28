import * as NodePath from "node:path";
import * as NodeFSP from "node:fs/promises";
import {
  compile,
  readSource,
  gameInput,
  options,
  pieces,
  inspect,
  saveCharacter,
  wardrobeSettings,
} from "./core.mjs";
import { status, setup, checkUpdates, runtime } from "./install.mjs";
import { catalog, profileFile } from "./profile.mjs";
import { retune } from "./retune.mjs";
import { launch } from "./editor.mjs";

const allowed = {
  status: [],
  setup: ["confirmDownload"],
  "check-updates": [],
  options: ["section"],
  pieces: ["slot", "query", "body", "offset"],
  inspect: ["source"],
  motions: ["query", "offset"],
  retune: ["source"],
  make: ["recipe", "source", "patch", "out", "motion", "hybrid"],
  reference: ["reference"],
  editor: ["source", "recipe", "patch", "reference"],
  live: ["method", "revision", "frame", "patch", "out", "motion", "hybrid"],
  close: [],
};
export const fields = (z) => ({
  action: z.enum(Object.keys(allowed)),
  source: z
    .string()
    .max(512)
    .optional()
    .describe("Local VRM, editable project, recipe JSON or Hero/motion/profile.json for retune."),
  recipe: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      "One Mazat recipe. Use the exact dye keys from pieces in tints, or supply a saved JSON recipe as source.",
    ),
  patch: z.record(z.string(), z.unknown()).optional(),
  out: z.string().max(512).optional().describe("A new character folder."),
  hybrid: z
    .union([z.boolean(), z.record(z.string(), z.unknown())])
    .optional()
    .describe(
      "True for featured Anime shading. Or pass {ornament,panels,cloth,selfCollision,coverage,trim,accent,fabric}. Use on make or live save.",
    ),
  motion: z
    .union([z.string().max(512), z.record(z.string(), z.unknown())])
    .optional()
    .describe(
      "Motion profile JSON object or game-relative JSON path. Use motions to search library clips.",
    ),
  reference: z
    .string()
    .max(512)
    .optional()
    .describe("Authorized PNG, JPEG or WebP to compare visually."),
  section: z.string().optional(),
  slot: z.string().optional(),
  body: z.enum(["Female", "Male"]).optional(),
  query: z.string().optional(),
  offset: z.number().int().nonnegative().optional(),
  method: z.enum(["inspect", "update", "undo", "redo", "view", "portrait", "save"]).optional(),
  revision: z.number().int().positive().optional(),
  frame: z.enum(["full", "torso", "face"]).optional(),
  confirmDownload: z
    .boolean()
    .optional()
    .describe("Only after approval to install the pinned Mazat library and dependencies once."),
});
export const description =
  "Make, inspect or revise anime, chibi or PS2 VRMs. Check status, options and pieces. Make with recipe or source and a fresh out. Use hybrid for featured native Anime looks in Three.js and UE. Find clips with motions. Pass motion as a profile or JSON path. Import preview.mjs for Build, open play.html offline or run node UE/launch.mjs for Unreal 5.9. Retune from Hero/motion/profile.json to update all players. For the private editor, wait for Allow agent edits, use live inspect and the current revision for one edit at a time. Close when done. No provider keys.";
export function result(value) {
  const { image, ...data } = value;
  return {
    content: [
      { type: "text", text: JSON.stringify(data) },
      ...(image ? [{ type: "image", ...image }] : []),
    ],
  };
}
function exact(args, keys) {
  if (Object.keys(args).some((k) => k !== "action" && !keys.includes(k)))
    throw Error("Unexpected settings. Allowed fields: " + keys.join(", "));
}
export function createSession(game, { scoped = true } = {}) {
  let editor,
    busy = false;
  const close = () => {
    editor?.close();
    editor = null;
  };
  const source = async (file) => (scoped ? gameInput(game, file) : NodePath.resolve(game, file));
  async function picture(path) {
    if (!path) throw Error("Choose a local reference picture.");
    const file = scoped
      ? await gameInput(game, path, true)
      : await NodeFSP.realpath(NodePath.resolve(game, path));
    const info = await NodeFSP.stat(file);
    if (!info.isFile() || info.size > 12 * 1024 * 1024) throw Error("Use an image up to 12 MiB.");
    const data = await NodeFSP.readFile(file);
    const mimeType =
      data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
        ? "image/png"
        : data.subarray(0, 3).toString("hex") === "ffd8ff"
          ? "image/jpeg"
          : data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP"
            ? "image/webp"
            : null;
    if (!mimeType) throw Error("Use a PNG, JPEG or WebP reference.");
    return { mimeType, data: data.toString("base64") };
  }
  async function run(a, signal) {
    if (!Object.hasOwn(allowed, a.action)) throw Error("Unknown anime action.");
    exact(a, allowed[a.action]);
    const { source: file, recipe, patch, action, out, revision, frame, method = "inspect" } = a;
    const input = async () => {
      if ((recipe !== undefined) === !!file) throw Error("Supply exactly one recipe or source.");
      return file ? readSource(await source(file)) : recipe;
    };
    const save = async (obj, edit) => {
      if (!out || (scoped && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(out)))
        throw Error("Choose a new folder name with letters, numbers, underscores or hyphens.");
      const motion =
        typeof a.motion === "string" ? await profileFile(await source(a.motion)) : a.motion;
      const saved = await saveCharacter(obj, NodePath.resolve(game, out), edit, motion, a.hybrid);
      return {
        ...saved,
        directory: scoped ? NodePath.relative(game, saved.directory) : saved.directory,
      };
    };
    switch (action) {
      case "setup":
      case "status":
      case "check-updates": {
        if (action === "setup" && !a.confirmDownload)
          throw Error("Confirm the one-time download first.");
        const s = await (action === "setup"
          ? setup()
          : action === "status"
            ? status()
            : checkUpdates());
        if (scoped) delete s.directory;
        return s;
      }
      case "options":
        return options(a.section);
      case "retune": {
        if (scoped && !/^[a-z0-9][a-z0-9_-]{0,63}\/motion\/profile\.json$/i.test(file))
          throw Error("Choose Character/motion/profile.json in this game.");
        return retune(await source(file));
      }
      case "motions":
        return catalog(await runtime(), a.query, a.offset);
      case "pieces":
        return pieces(a);
      case "reference":
        return {
          image: await picture(a.reference),
          purpose:
            "Visual comparison only. Rebuild with catalog choices and compare the exported portrait.",
        };
      case "inspect":
        return inspect(await source(file));
      case "make":
        return save(await input(), patch);
      case "editor": {
        if (editor) throw Error("Finish the current character and close its editor first.");
        const project =
          recipe !== undefined || file || patch
            ? (await compile(await input(), patch)).recipe
            : undefined;
        const ref = a.reference ? await picture(a.reference) : undefined;
        editor = await launch(
          project,
          () => {
            editor = null;
          },
          ref,
        );
        return {
          url: editor.url,
          next: "Open locally. The creator chooses Allow agent edits. Inspect first. The session closes after 30 idle minutes.",
        };
      }
      case "live": {
        if (!editor) throw Error("Start an editor in this session first.");
        if (!["inspect", "update", "undo", "redo", "view", "portrait", "save"].includes(method))
          throw Error("Unknown live action.");
        exact(a, [
          "method",
          ...(method === "inspect" ? [] : ["revision"]),
          ...({ view: ["frame"], update: ["patch"], save: ["out", "motion", "hybrid"] }[method] ??
            []),
        ]);
        if (method !== "inspect" && !Number.isSafeInteger(revision))
          throw Error("Use the latest inspected revision.");
        if (method === "save")
          return save((await editor.request("snapshot", { revision }, signal)).project);
        return editor.request(
          method,
          { revision, frame, patch: await wardrobeSettings(patch) },
          signal,
        );
      }
    }
  }
  return {
    close,
    async request(a, signal) {
      if (busy && a.action !== "close") throw Error("Wait for the previous anime operation.");
      if (a.action === "close") {
        close();
        return { closed: true };
      }
      busy = true;
      try {
        return await run(a, signal);
      } finally {
        busy = false;
      }
    },
  };
}
