// Stdio only. Use installed applications, never a command from a project, a
// package runner, a user-provided script expression, or an editor plug-in.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";

// oxlint-disable-next-line t3code/no-global-process-runtime -- standalone stdio process has no Effect host
const platform = NodeOS.platform();
const execute = NodeUtil.promisify(NodeChildProcess.execFile);
const filename = z.string().min(1).max(512).describe("Path relative to this game.");
const output = filename.describe("New file under an existing project directory. Never overwrites.");
const editors = {
  "godot-mcp": {
    name: "Godot",
    binary: "godot",
    version: /^4\.\d+/m,
    tool: "godot_project",
    description:
      "Check a .gd script or run this game's Godot 4 project for a bounded number of muted headless frames. Playtest executes project code. Pass the project.godot path for nested projects.",
    schema: z.strictObject({
      action: z.enum(["check_script", "playtest"]),
      project: filename.default("project.godot"),
      file: filename
        .optional()
        .describe("Script to check or optional .tscn to run, relative to the game root."),
      frames: z.number().int().min(1).max(600).default(90),
    }),
  },
  "blender-mcp": {
    name: "Blender",
    binary: "blender",
    version: /^Blender [3-9]\./m,
    tool: "blender_scene",
    description:
      "Inspect meshes, materials and polygon counts in a saved .blend or .glb, or export a new GLB. Optional ratio reduces mesh faces on export. No change to the open editor.",
    schema: z.strictObject({
      action: z.enum(["inspect", "export"]),
      file: filename,
      output: output.optional(),
      ratio: z.number().min(0.05).max(1).default(1),
    }),
  },
  "aseprite-mcp": {
    name: "Aseprite",
    binary: "aseprite",
    version: /^Aseprite v?\d+\./m,
    tool: "aseprite_sprite",
    description:
      "Inspect an .aseprite, .ase, .png or .gif, or export a PNG sprite sheet and a companion JSON with frames, layers and animation tags.",
    schema: z.strictObject({
      action: z.enum(["inspect", "sheet"]),
      file: filename,
      output: output.optional(),
    }),
  },
};

function candidates({ name, binary }) {
  if (platform === "darwin") {
    const app = name + ".app/Contents/MacOS/" + (name === "Godot" ? name : binary);
    const steam = NodePath.join(
      NodeOS.homedir(),
      "Library/Application Support/Steam/steamapps/common",
      name,
    );
    return [
      NodePath.join("/Applications", app),
      NodePath.join(NodeOS.homedir(), "Applications", app),
      NodePath.join(steam, app),
      NodePath.join("/opt/homebrew/bin", binary),
      NodePath.join("/usr/local/bin", binary),
    ];
  }
  if (platform === "win32") {
    const base = "C:\\Program Files";
    const suffix = binary + ".exe";
    const files = [
      NodePath.join(base, name, suffix),
      NodePath.join(base + " (x86)", "Steam/steamapps/common", name, suffix),
    ];
    const blender = NodePath.join(base, "Blender Foundation");
    if (name === "Blender" && NodeFS.existsSync(blender)) {
      for (const folder of NodeFS.readdirSync(blender)
        .filter((n) => /^Blender \d+\.\d+$/.test(n))
        .sort()
        .reverse())
        files.push(NodePath.join(blender, folder, suffix));
    }
    return files;
  }
  return ["/usr/bin", "/usr/local/bin", "/opt/" + binary].map((dir) => NodePath.join(dir, binary));
}

async function withScratch(fn) {
  const cwd = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "build-editor-"));
  try {
    return await fn(cwd);
  } finally {
    NodeFS.rmSync(cwd, { recursive: true, force: true });
  }
}

async function run(binary, args, cwd, timeout = 30_000) {
  // No inherited API keys, editor add-ons, Python paths or game-relative PATH.
  const { stdout, stderr } = await execute(binary, args, {
    cwd,
    timeout,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
    shell: false,
    env: {
      HOME: cwd,
      TMPDIR: cwd,
      XDG_CONFIG_HOME: cwd,
      XDG_DATA_HOME: cwd,
      XDG_CACHE_HOME: cwd,
      CFFIXED_USER_HOME: cwd,
      PATH: "/usr/bin:/bin",
      LANG: "en_US.UTF-8",
      ...(platform === "win32"
        ? { SystemRoot: "C:\\Windows", TEMP: cwd, USERPROFILE: cwd, APPDATA: cwd }
        : {}),
    },
  });
  return (stdout + "\n" + stderr).trim();
}

async function locate(editor) {
  for (const binary of candidates(editor)) {
    if (!NodeFS.existsSync(binary)) continue;
    const args =
      editor.name === "Blender" ? ["--background", "--factory-startup", "--disable-autoexec"] : [];
    if (editor.name === "Godot") args.push("--headless");
    try {
      const version = await withScratch((cwd) => run(binary, [...args, "--version"], cwd, 3500));
      if (editor.version.test(version)) return binary;
    } catch {
      /* Another installed copy may be available. */
    }
  }
  return undefined;
}

// Do not follow project symlinks or allow output names to become editor format
// strings. Validate again immediately before copying back from temporary storage.
function checked(root, file, format, write = false) {
  if (
    !file ||
    !format.test(file) ||
    /[\x00-\x1f\\:{}]/.test(file) ||
    file.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw new Error("Choose a supported file inside this project.");
  const full = NodePath.join(root, file);
  const parent = NodePath.dirname(full);
  const entry = NodeFS.lstatSync(full, { throwIfNoEntry: false });
  if (
    NodeFS.realpathSync(parent) !== parent ||
    (write
      ? NodePath.basename(file).startsWith("-") || !!entry
      : !entry?.isFile() || entry.nlink !== 1 || NodeFS.realpathSync(full) !== full)
  )
    throw new Error("Choose an existing project file and a new output path without symlinks.");
  return full;
}

const blenderScript = String.raw`
import bpy, json, sys
source, dest, ratio = sys.argv[sys.argv.index("--")+1:]
if source.lower().endswith(".blend"):
    result = bpy.ops.wm.open_mainfile(filepath=source, load_ui=False, use_scripts=False)
else:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    result = bpy.ops.import_scene.gltf(filepath=source)
if 'FINISHED' not in result:
    raise ValueError("Could not open this scene")
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
print("BUILD_SCENE " + json.dumps({"objects": len(bpy.context.scene.objects),
    "meshes": len(meshes), "materials": len(bpy.data.materials),
    "polygons": sum(len(o.data.polygons) for o in meshes),
    "names": [o.name for o in meshes[:60]]}))
if dest:
    if float(ratio) < 1:
        for obj in meshes:
            obj.modifiers.new("Build simplify","DECIMATE").ratio = float(ratio)
    bpy.ops.export_scene.gltf(filepath=dest, export_format="GLB", export_apply=float(ratio)<1, export_cameras=False)
`;

async function operate(id, args, root, cwd, launch) {
  if (id === "godot-mcp") {
    const dir = NodePath.dirname(checked(root, args.project, /(?:^|\/)project\.godot$/));
    const check = args.action === "check_script";
    const command = ["--headless", "--audio-driver", "Dummy", "--path", dir];
    if (check) command.push("--check-only", "--script");
    else command.push("--quit-after", String(args.frames));
    if (args.file || check) {
      const file = checked(root, args.file, check ? /\.gd$/i : /\.tscn$/i);
      if (!file.startsWith(dir + NodePath.sep))
        throw new Error("Choose a file inside the Godot project.");
      command.push("res://" + NodePath.relative(dir, file).split(NodePath.sep).join("/"));
    }
    return await launch(command);
  }
  const save = (file, format) => {
    const target = checked(root, file, format, true);
    NodeFS.copyFileSync(
      NodePath.join(cwd, NodePath.basename(target)),
      target,
      NodeFS.constants.COPYFILE_EXCL,
    );
  };
  if (id === "blender-mcp") {
    const source = checked(root, args.file, /\.(blend|glb)$/i);
    const target = args.action === "export" ? checked(root, args.output, /\.glb$/i, true) : "";
    const result = await launch([
      "--background",
      "--factory-startup",
      "--disable-autoexec",
      "--python-exit-code",
      "1",
      "--python-expr",
      blenderScript,
      "--",
      source,
      target ? NodePath.join(cwd, NodePath.basename(target)) : "",
      String(args.ratio),
    ]);
    const scene = result.split("\n").find((line) => line.startsWith("BUILD_SCENE "));
    if (!scene) throw new Error("Blender could not inspect this scene.");
    if (target) save(args.output, /\.glb$/i);
    return scene.slice(12) + (target ? "\nSaved " + args.output : "");
  }
  const source = checked(root, args.file, /\.(ase|aseprite|png|gif)$/i);
  const sheet = args.action === "sheet";
  const name = sheet
    ? NodePath.basename(checked(root, args.output, /\.png$/, true))
    : "inspect.png";
  const data = name.slice(0, -4) + ".json";
  const metadata = sheet ? args.output.slice(0, -4) + ".json" : "";
  if (sheet) checked(root, metadata, /\.json$/, true);
  await launch([
    "--batch",
    "--noinapp",
    "--list-layers",
    "--list-tags",
    ...(/\.png$/i.test(source) ? ["--oneframe"] : []),
    source,
    "--format",
    "json-array",
    "--data",
    data,
    ...(sheet ? ["--sheet", name] : []),
  ]);
  const jsonPath = NodePath.join(cwd, data);
  const size = NodeFS.statSync(jsonPath, { throwIfNoEntry: false })?.size;
  if (!size) throw new Error("Aseprite could not read this sprite. Check the file and try again.");
  if (size > 4_194_304) throw new Error("Sprite sheet metadata is too large.");
  const { frames, meta } = JSON.parse(NodeFS.readFileSync(jsonPath, "utf8"));
  if (sheet) {
    save(args.output, /\.png$/);
    save(metadata, /\.json$/);
  }
  return JSON.stringify({
    frames: frames.length,
    layers: meta.layers,
    tags: meta.frameTags,
    size: meta.size,
    saved: sheet ? [args.output, metadata] : [],
  });
}

function reply(text, isError = false) {
  return { isError, content: [{ type: "text", text: text.slice(0, 6000) }] };
}

// Say what went wrong, so an agent can fix it or tell the creator instead of repeating the call.
export function failureText(name, error) {
  // Blender follows the cause with a copy of the whole script it was given.
  const output = [error.stderr, error.stdout]
    .filter(Boolean)
    .join("\n")
    .split("\nError: script failed, expr:")[0]
    .trim();
  if (!error.cmd) {
    const problem = {
      ENOENT: "A file or folder it needs is missing. Check the path.",
      ENOSPC: "This computer has no free disk space.",
      EACCES: "This computer does not allow access to that file.",
      EPERM: "This computer does not allow access to that file.",
      EEXIST: "The output file already exists. Choose a new name.",
    }[error.code];
    return problem ? `${problem} (${error.code})` : error.message;
  }
  const problem =
    error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER"
      ? `${name} printed too much to read.`
      : error.killed
        ? `${name} took longer than 30 seconds and was stopped. Try a smaller file.`
        : error.signal
          ? `${name} crashed (${error.signal}).`
          : typeof error.code === "string"
            ? `${name} could not start (${error.code}). Check that it is installed.`
            : `${name} stopped with an error (code ${error.code}).`;
  // The cause is at the end, after what the editor prints as it starts.
  return problem + (output ? "\n" + output.slice(-4000) : "");
}

export async function editorRequest(id, input, gameRoot, binary) {
  if (!gameRoot || !binary)
    return reply("Select a game and connect the installed editor first.", true);
  const parsed = editors[id]?.schema.safeParse(input);
  if (!parsed?.success) return reply("Check the action and project-relative files.", true);
  try {
    const root = NodeFS.realpathSync(gameRoot);
    const result = await withScratch((cwd) =>
      operate(id, parsed.data, root, cwd, (args) => run(binary, args, cwd)),
    );
    return reply(result || "Done.");
  } catch (error) {
    return reply(failureText(editors[id].name, error), true);
  }
}

export async function serveEditor(id, root) {
  const editor = editors[id];
  const binary = await locate(editor);
  if (!binary) throw new Error("Install " + editor.name + " in its usual location to connect.");
  serveStdio(() => {
    const server = new McpServer({ name: id, version: "1.0.0" });
    server.registerTool(
      editor.tool,
      {
        title: editor.name,
        description: editor.description,
        inputSchema: editor.schema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: id === "godot-mcp",
          openWorldHint: id === "godot-mcp",
        },
      },
      (args) => editorRequest(id, args, root, binary),
    );
    return server;
  });
}
