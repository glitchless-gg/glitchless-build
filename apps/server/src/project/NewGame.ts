import * as NodeModule from "node:module";
import * as NodeURL from "node:url";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- inspecting a preview needs lstat and an O_NOFOLLOW descriptor.
import * as NodeFSP from "node:fs/promises";
import { GameEngine, type GameStarter } from "@t3tools/contracts";
import { gameEngineName } from "@t3tools/shared/gameSkills";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { GameSdks } from "./GameSdks.ts";

// rmdir only removes an empty directory. It cannot follow a replacement link,
// remove a file, or discard a late asset from another helper.
export const retireArtistFolder = Effect.fn("NewGame.retireArtistFolder")(function* (
  path: Path.Path,
  cwd: string,
  name: string,
) {
  if (!/^concept-[a-z0-9-]{1,48}-[a-zA-Z0-9]{6}$/.test(name)) return;
  yield* Effect.promise(() => NodeFSP.rmdir(path.join(cwd, name)).catch(() => undefined));
});

export const gameLoader = "glitchless.build.js";
export const webSdk = "assets/glitchless.js";
// Keep reproducible caches out of saves and helper checkouts. Project files,
// export presets, package locks, generated game assets and releases stay visible.
export function gameCacheIgnores(engine: GameEngine) {
  const generated = {
    custom: [],
    undecided: [],
    web: ["/.vite/", "/.parcel-cache/", "/.next/cache/"],
    godot: ["/.godot/", "/.import/", "/.mono/temp/"],
    unity: ["/[Ll]ibrary/", "/[Tt]emp/", "/[Oo]bj/", "/[Ll]ogs/"],
    unreal: ["/Intermediate/", "/DerivedDataCache/", "/Saved/Logs/"],
    roblox: ["*.rbxl.lock", "*.rbxlx.lock"],
  };
  return ["node_modules/", ".DS_Store", "**/.glitchless/runs/", ...generated[engine]];
}
const browserReadme = [
  "",
  "## Glitchless",
  "",
  "The browser starter measures frame times and catches errors locally. It sends no data.",
  "Keep both script tags in index.html before the game code. Use window.glitchless?.track() for game actions.",
  "Wire a single Feedback button to window.glitchless?.openBugReport(). It opens Build review in the local preview and the SDK form in a released game.",
  "For another engine, use its official Glitchless SDK in place of this browser starter.",
  "Connect the correct game and workspace before enabling Cloud. Only the public game configuration belongs in the game.",
  "",
].join("\n");

export const starterPage = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>New game</title>
  <!-- Leave these local scripts before the game so startup errors are captured. -->
  <script src="./assets/glitchless.js"></script>
  <script src="./glitchless.build.js"></script>
</head>
<body>
  <!-- Replace the starter screen with the first playable scene. -->
  <main style="display:grid;place-content:center;min-height:90vh;font:16px system-ui">
    Ready for your first scene. Go back to chat to start building.
  </main>
</body>
</html>
`;

// A generated game must run outside Build, including offline. No request to
// the Build server, account access, external scripts or intake is required.
export function starterScript(service: string) {
  return String.raw`// Glitchless Build · local diagnostics. Set up Cloud from the game panel.
(() => {
  const dev = ["", "localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const preview = parent !== window && dev;
  function startGame() {
    if (!window.Glitchless) return;
    const game = window.Glitchless.init({
      service: ${JSON.stringify(service)},
      version: window.document?.querySelector('meta[name="glitchless-version"]')?.content?.trim() || "0.1.0",
      privacy: "anonymous",
      intake: null,
      env: dev ? "dev" : "prod",
      sessionType: new URLSearchParams(location.search).has("autoplay") ? "synthetic" : dev ? "tester" : "user",
      overlay: false,
      webmcp: dev ? { bridge: false } : false,
    });
    // A game's Feedback button and F8 use the same local review. Leave the SDK's
    // player report form in place outside Build.
    if (preview) game.openBugReport = () => parent.postMessage("glitchless-build:feedback", "*");
    window.glitchless = game;
    return game;
  }
  // Local diagnostics only. Do not send crash details from published builds.
  if (!preview) { startGame(); return; }
  const clean = (value, size) => typeof value === "string" ? value.slice(0, 4096)
    .replace(/(?:https?|file):\/\/[^\s)]+/gi, url => {
      const pos = url.match(/:\d+:\d+$/)?.[0] || "";
      return (url.slice(0, url.length - pos.length).split(/[?#]/)[0].split("/").pop() || "game") + pos;
    })
    .replace(/(?:data|blob):[^\s)]+/gi, "[inline]")
    .replace(/(?:bearer\s+|(?:token|password|secret|api[_-]?key)\s*[:=]\s*)[^\s,;]+/gi, "[redacted]")
    .replace(/[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, " ")
    .trim().slice(0, size) : "";
  const position = n => Number.isSafeInteger(n) && n > 0 && n <= 10000000 ? n : 0;
  const recent = new Map();
  function report(event) {
    try {
      const now = Date.now();
      for (const [key, time] of recent) if (now - time >= 10000) recent.delete(key);
      if (recent.size >= 4) return;
      const error = event.type === "error" ? event.error : event.reason;
      const message = clean(event.message || error?.message || error, 250) ||
        (event.type === "error" ? "Game error" : "Unhandled promise rejection");
      const stack = clean(error?.stack, 700);
      const frame = stack.match(/(?:^|\n)[^\n]*?([\w.-]+\.(?:[cm]?js|tsx?|html)):(\d+):(\d+)(?:[)\s]|$)/i);
      const source = clean(event.filename || frame?.[1], 96).split(/[?#]/)[0].split(/[\\/]/).pop();
      const line = position(event.lineno || Number(frame?.[2])), col = position(event.colno || Number(frame?.[3]));
      const key = JSON.stringify([message, source, line, col]);
      if (recent.has(key)) return;
      recent.set(key, now);
      parent.postMessage({type: "glitchless-build:error", message, source, line, col, stack}, "*");
    } catch { /* A rejected value can itself throw on property access. */ }
  }
  window.addEventListener("error", report);
  window.addEventListener("unhandledrejection", report);
  const game = startGame();
  // Keyboard events don't bubble across an iframe boundary. Relay only
  // review and the one-way curtain during local play, never user input.
  window.addEventListener("keydown", (event) => {
    if (event.isTrusted && (event.key === "F8" || event.key === "F9") && !event.repeat &&
        !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      parent.postMessage(event.key === "F9" ? "glitchless-build:cover" : "glitchless-build:review", "*");
    }
  });
  window.addEventListener("message", (event) => {
    if (event.source !== parent || event.data !== "glitchless-build:sample") return;
    const fps = game?.liveStats()?.fps;
    if (!document.hasFocus()) {
      parent.postMessage({ type: "glitchless-build:focus" }, "*");
      return;
    }
    if (Number.isFinite(fps) && fps > 0) {
      parent.postMessage({
        type: "glitchless-build:frames",
        fps: Math.round(fps),
        local: !game.opts.intake,
      }, "*");
    }
  });
})();
`;
}

export const bundledBrowserSdkRoot = (path: Path.Path) =>
  path.resolve(path.dirname(NodeModule.createRequire(import.meta.url).resolve("glitchless")), "..");

export const browserSdkSource = Effect.fn("NewGame.browserSdkSource")(function* (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  update?: Readonly<Record<string, string>>,
) {
  const root = bundledBrowserSdkRoot(path);
  const sdk =
    update?.["glitchless.js"] ??
    (yield* fs.readFileString(path.join(root, "dist", "glitchless.js")));
  const license = update?.LICENSE ?? (yield* fs.readFileString(path.join(root, "LICENSE")));
  const source = sdk.replace(/\/\/# sourceMappingURL=[^\n]+\s*$/, "");
  return "/*!\n" + license + "\n*/\n" + source + "\n";
});

const writeBrowserKit = Effect.fn("NewGame.writeBrowserKit")(function* (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  cwd: string,
  project: string,
  sdks: (typeof GameSdks)["Service"],
) {
  const service =
    path
      .basename(project)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 63) || "new-game";
  const source = yield* browserSdkSource(fs, path, yield* sdks.update("web"));
  yield* fs.writeFileString(path.join(cwd, webSdk), source, { flag: "wx" });
  yield* fs.writeFileString(path.join(cwd, gameLoader), starterScript(service), { flag: "wx" });
});

const manifest = "glitchless.build.json";
const starterConfig = Schema.fromJsonString(
  Schema.Struct({ engine: GameEngine, includeGlitchless: Schema.Boolean }),
);
const encodeConfig = Schema.encodeSync(starterConfig);
const decodeConfig = Schema.decodeUnknownOption(starterConfig);
const native = {
  godot: { folder: "addons/glitchless", entry: "glitchless.gd" },
  unity: { folder: "Packages/gg.glitchless.sdk", entry: "Runtime/Glitchless.cs" },
  unreal: { folder: "Plugins/Glitchless", entry: "Glitchless.uplugin" },
  roblox: { folder: "src/ReplicatedStorage/Glitchless", entry: "init.luau" },
} as const;

// Only in the new game's root. Roles and current decisions can change every turn.
const projectGuide = `# Working on this game

Glitchless Build sends your current assignment with the task. Game design has the latest direction, and the current quest suggests what to try next.

## Playtesting

The README describes the starter. When present, \`.glitchless/play.json\` lists playable versions. Each browser version runs from its own folder.

A useful handoff names the version, what the player can try, what you verified and what still needs a playtest.

## Project notes

Add shared conventions and useful playtest tips here as the game evolves.
`;

export const createStarter = Effect.fn("NewGame.createStarter")(function* (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  cwd: string,
  engine: GameEngine,
  enabled: boolean,
  sdks: (typeof GameSdks)["Service"],
) {
  const files = [manifest];
  const guide = path.join(cwd, "AGENTS.md");
  if (!(yield* fs.exists(guide))) {
    yield* fs.writeFileString(guide, projectGuide, { flag: "wx" });
    files.push("AGENTS.md");
  }
  yield* fs.writeFileString(
    path.join(cwd, manifest),
    encodeConfig({ engine, includeGlitchless: enabled }) + "\n",
  );
  if (!enabled || engine === "custom" || engine === "undecided") return files;
  if (engine === "web") {
    yield* writeBrowserKit(fs, path, cwd, cwd, sdks);
    yield* fs.writeFileString(path.join(cwd, "index.html"), starterPage);
    return [...files, webSdk, gameLoader, "index.html"];
  }
  return [...files, ...(yield* createPlaytestKit(fs, path, cwd, engine, sdks))];
});

// Only for newly allocated folders. Existing projects use the scoped MCP
// installer which checks every destination and refuses to replace files.
export const createPlaytestKit = Effect.fn("NewGame.createPlaytestKit")(function* (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  cwd: string,
  engine: keyof typeof native | "web",
  sdks: (typeof GameSdks)["Service"],
) {
  if (engine === "web") {
    // A version is its own web root. Never copy a parent game's Cloud settings
    // or create a placeholder index that would count as a playable version.
    yield* fs.makeDirectory(path.join(cwd, "assets"));
    yield* writeBrowserKit(fs, path, cwd, path.dirname(cwd), sdks);
    return [webSdk, gameLoader];
  }
  // Each native version opens as an independent engine project. Copy the
  // reviewed runtime, never another version’s configuration or pairing.
  const files: string[] = [];
  const { default: kits } = yield* Effect.promise(
    () => import("./nativeKits.generated.json", { with: { type: "json" } }),
  );
  const folder = native[engine].folder;
  const kit: Readonly<Record<string, string>> = (yield* sdks.update(engine)) ?? kits[engine];
  for (const [name, contents] of Object.entries(kit)) {
    const relative = folder + "/" + name;
    const file = path.join(cwd, relative);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    if (name.endsWith(".png"))
      yield* fs.writeFile(file, Buffer.from(contents, "base64"), { flag: "wx" });
    else yield* fs.writeFileString(file, contents, { flag: "wx" });
    files.push(relative);
  }
  // Godot reads this local override when opening a game. Avoid a placeholder
  // project.godot that would make an empty version look playable.
  if (engine === "godot") {
    yield* fs.writeFileString(
      path.join(cwd, "override.cfg"),
      '[autoload]\nGlitchlessPlaytest="*res://addons/glitchless_playtest/playtest.gd"\n',
      { flag: "wx" },
    );
    files.push("override.cfg");
  }
  const { playtestFiles } = yield* Effect.promise(
    () => import("../../../../packages/glitchless-tools/playtest.mjs"),
  );
  for (const [name, contents] of Object.entries(playtestFiles(engine, engine === "unity"))) {
    const file = path.join(cwd, name);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, contents, { flag: "wx" });
    files.push(name);
  }
  return files;
});

export function playtestEngine(starter: GameStarter | undefined, preference?: string) {
  if (!starter || starter.status === "off") return;
  const name = preference?.trim().toLowerCase() || starter.engine;
  if (name === "web" || name === "browser") return "web";
  return name === "godot" || name === "unity" || name === "unreal" || name === "roblox"
    ? name
    : undefined;
}

export function starterReadme(engine: GameEngine, enabled: boolean) {
  const target = "Game engine · " + gameEngineName(engine);
  if (!enabled) return "\n" + target + ". Glitchless setup is off.\n";
  if (engine === "web") return "\n" + target + "\n" + browserReadme;
  if (engine === "undecided" || engine === "custom")
    return (
      "\n" +
      target +
      ". Add the matching local Glitchless SDK with the first playable once the engine is known. Cloud stays off.\n"
    );
  return [
    "",
    target,
    "",
    "## Glitchless",
    "",
    "The official SDK is included in " + native[engine].folder + ". See the README in that folder.",
    "Wire it into the first playable game for this engine. Keep network reporting off until the creator connects this game.",
    "Follow GLITCHLESS-PLAYTEST.md in each version to track actual gameplay decisions and outcomes, register live controls and verify Last playtest locally.",
    "Source · https://github.com/glitchless-gg/glitchless",
    "",
  ].join("\n");
}

// Bound reads to our own templates. Treat a changed, unreadable or redirected
// file as unverified. Only return known enum values, never file contents.
export async function readHead(file: string, size: number) {
  const info = await NodeFSP.lstat(file);
  if (!info.isFile() || info.nlink !== 1) return undefined;
  const handle = await NodeFSP.open(
    file,
    NodeFSP.constants.O_RDONLY | NodeFSP.constants.O_NOFOLLOW | NodeFSP.constants.O_NONBLOCK,
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.ino !== info.ino || stat.dev !== info.dev) return undefined;
    const buffer = Buffer.alloc(size);
    const { bytesRead } = await handle.read(buffer, 0, size, 0);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

// RunScript has Studio command-bar privileges. Resolve only beside our server,
// outside the game directory and the Electron archive, and pin the exact source.
export async function robloxPlayScript(): Promise<string | null> {
  try {
    const base = new URL(".", import.meta.url);
    if (base.protocol !== "file:") return null;
    const source = base.pathname.endsWith("/apps/server/src/project/");
    if (!source && !base.pathname.endsWith("/apps/server/dist/")) return null;
    const root = new URL(source ? "../../../../" : "../../../", base);
    // Windows starts the backend in server.asar while tools still ship beside app.asar.
    root.pathname = root.pathname.replace(/\/(?:app|server)\.asar\/$/, "/app.asar.unpacked/");
    const file = NodeURL.fileURLToPath(
      new URL("packages/glitchless-tools/GlitchlessBuildPlay.luau", root),
    );
    if ((await NodeFSP.realpath(file)) !== file) return null;
    const script = await readHead(file, 4096);
    if (!script || script.length >= 4096) return null;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
    return Buffer.from(digest).toString("hex") ===
      "074a70672353f6088c7c66d73b15c0d8ff9c2489a9f2b9aaa2d7b9410a0cb742"
      ? file
      : null;
  } catch {
    return null;
  }
}

async function hasFile(path: Path.Path, cwd: string, relative: string) {
  let current = cwd;
  const parts = relative.split("/");
  for (const [i, part] of parts.entries()) {
    current = path.join(current, part);
    const info = await NodeFSP.lstat(current).catch(() => undefined);
    if (i === parts.length - 1) return !!info?.isFile() && info.size > 0;
    if (!info?.isDirectory()) return false;
  }
  return false;
}

export function hasBrowserScript(
  path: Path.Path,
  cwd: string,
  name: typeof gameLoader | typeof webSdk,
) {
  return Effect.promise(() => hasFile(path, cwd, name));
}

export function inspectStarter(
  path: Path.Path,
  root: string,
  cwd: string,
  entries?: readonly string[],
) {
  if (
    path.dirname(path.resolve(cwd)) !== path.resolve(root) ||
    (entries && !entries.includes(manifest))
  )
    return Effect.undefined;
  return Effect.tryPromise({
    try: async (): Promise<GameStarter | undefined> => {
      // The creator can keep a game on another drive and leave a link here.
      if (!(await NodeFSP.stat(cwd)).isDirectory()) return undefined;
      const config = await readHead(path.join(cwd, manifest), 512);
      if (!config) return undefined;
      const parsed = decodeConfig(config);
      if (Option.isNone(parsed)) return undefined;
      const { engine, includeGlitchless } = parsed.value;
      if (!includeGlitchless) return { engine, status: "off" };
      if (engine === "undecided" || engine === "custom") return { engine, status: "deferred" };
      if (engine !== "web") {
        const kit = native[engine];
        const present = await hasFile(path, cwd, kit.folder + "/" + kit.entry);
        return { engine, status: present ? "native" : "missing" };
      }
      const missing = { engine, status: "missing" } as const;
      if (
        (entries && (!entries.includes(gameLoader) || !entries.includes("index.html"))) ||
        !(await hasFile(path, cwd, gameLoader)) ||
        !(await hasFile(path, cwd, webSdk))
      )
        return missing;
      const head = await readHead(path.join(cwd, "index.html"), 16384);
      if (!head) return missing;
      if (head.replaceAll("\r\n", "\n") === starterPage) return { engine, status: "starter" };
      const page = head.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
      const sdkAt = page.search(
        /<script\b[^>]*\ssrc\s*=\s*["'](?:\.\/|\/)?assets\/glitchless\.js["']/i,
      );
      const initAt = page.search(
        /<script\b[^>]*\ssrc\s*=\s*["'](?:\.\/|\/)?glitchless\.build\.js["']/i,
      );
      return { engine, status: sdkAt >= 0 && initAt > sdkAt ? "linked" : "missing" };
    },
    catch: () => undefined,
  }).pipe(Effect.orElseSucceed(() => undefined));
}
