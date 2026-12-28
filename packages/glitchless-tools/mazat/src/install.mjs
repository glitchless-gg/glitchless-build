import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";
import * as NodeOS from "node:os";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import pin from "./pin.json" with { type: "json" };
import kit from "../package.json" with { type: "json" };

const exec = NodeUtil.promisify(NodeChildProcess.execFile);
const home = NodePath.join(NodeOS.homedir(), ".local", "share", "glitchless", "mazat");
const key = pin.commit.slice(0, 12) + "-" + kit.version;
const pointer = NodePath.join(home, key + ".json");
const read = async (file) => JSON.parse(await NodeFSP.readFile(file, "utf8"));
export const at = (dir, name) => import(NodeURL.pathToFileURL(NodePath.join(dir, name)).href);
export async function status() {
  const info = { kitVersion: kit.version, ...pin, ready: false };
  try {
    const { directory } = await read(pointer);
    if (!NodePath.isAbsolute(directory)) throw Error("Use a prepared Mazat installation.");
    const m = await read(NodePath.join(directory, "ready.json"));
    if (m.commit !== pin.commit || m.kitVersion !== kit.version)
      throw Error("Mazat version mismatch. Run setup again into a new directory.");
    await Promise.all(
      [
        "public/library/index.json",
        "tools/agent.mjs",
        "studio/index.html",
        "player.js",
        "node_modules/three/package.json",
      ].map((file) => NodeFSP.access(NodePath.join(directory, file))),
    );
    return { ...info, ready: true, directory, assets: m.assets, bytes: m.bytes };
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    return {
      ...info,
      setup:
        "Connect the library drive or run glitchless-anime setup once. The asset library is about 1.5 GiB. Allow 4 GiB during setup.",
    };
  }
}
export async function runtime() {
  const s = await status();
  if (!s.ready) throw Error(s.setup);
  return s.directory;
}
export async function checkUpdates(fetcher = fetch) {
  const installed = await status();
  const res = await fetcher("https://api.github.com/repos/maravillalabs/mazat/commits/main", {
    signal: AbortSignal.timeout(15000),
    headers: { accept: "application/vnd.github+json" },
    credentials: "omit",
    redirect: "error",
  });
  if (!res.ok)
    throw Error("GitHub returned " + res.status + ". The installed version is unchanged.");
  const { sha } = await res.json();
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error("Unexpected GitHub revision.");
  return {
    ...installed,
    main: sha,
    matchesMain: sha === pin.commit,
    compare: pin.repository + "/compare/" + pin.commit + "..." + sha,
  };
}
export async function prepare(root) {
  // Keep the upstream MCP server and editor source intact. Reuse the creator up to its
  // filesystem boundary so that the caller controls output paths and retention.
  const upstream = await NodeFSP.readFile(NodePath.join(root, "tools/create.mjs"), "utf8");
  const end = upstream.indexOf('  const folder = path.join(root, "exports");');
  if (end < 0 || !upstream.includes("  const bytes = await compose(recipe, lib, load);"))
    throw Error("Review the Mazat creator before updating.");
  const creator = upstream
    .slice(0, end)
    .replace(
      "  function load(file) {",
      '  function load(file) {\n    if (!safeAsset(file)) throw Error("Invalid library path.")',
    );
  await NodeFSP.writeFile(
    NodePath.join(root, "tools/agent.mjs"),
    creator +
      '  return {recipe, bytes, doc};\n}\nfunction safeAsset(name){ return typeof name==="string" && !name.includes("\\\\") && !name.includes(":") && !name.split("/").some(s=>!s||s==="."||s==="..") }\n',
  );
  const { build } = await at(root, "node_modules/vite/dist/node/index.js");
  const bridge = await NodeFSP.readFile(new URL("tab.mjs", import.meta.url), "utf8");
  await NodeFSP.copyFile(
    new URL("changes.mjs", import.meta.url),
    NodePath.join(root, "src/glitchless-changes.mjs"),
  );
  await build({
    root,
    logLevel: "silent",
    configFile: false,
    envFile: false,
    publicDir: false,
    build: { outDir: "studio", assetsInlineLimit: 0 },
    plugins: [
      {
        name: "glitchless-mazat",
        enforce: "pre",
        transform(source, id) {
          if (id.replaceAll("\\", "/").endsWith("/src/editor.js")) return source + "\n" + bridge;
        },
      },
    ],
  });
  await NodeFSP.cp(
    NodePath.join(root, "docs/media/marigold"),
    NodePath.join(root, "studio/docs/media/marigold"),
    { recursive: true },
  );
  const result = await turntable(root);
  await NodeFSP.writeFile(NodePath.join(root, "player.js"), result.outputFiles[0].contents);
  const notices = [await NodeFSP.readFile(NodePath.join(root, "LICENSE"), "utf8")];
  const deps = new Set(
    Object.keys(result.metafile.inputs)
      .map((file) => file.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)/)?.[1])
      .filter(Boolean),
  );
  for (const dep of deps) {
    const pkg = await read(NodePath.join(root, dep, "package.json"));
    const license = await NodeFSP.readFile(NodePath.join(root, dep, "LICENSE"), "utf8");
    notices.push(pkg.name + " " + pkg.version, license);
  }
  await NodeFSP.writeFile(NodePath.join(root, "NOTICES.txt"), notices.join("\n\n") + "\n");
}
// Build from the installed adapter so an existing library gets current eye controls too.
export async function turntable(root) {
  const esbuild = await at(root, "node_modules/esbuild/lib/main.js");
  try {
    return await esbuild.build({
      alias: {
        "glitchless-hybrid": NodeURL.fileURLToPath(new URL("hybrid.mjs", import.meta.url)),
        "glitchless-performance": NodeURL.fileURLToPath(
          new URL("performance.mjs", import.meta.url),
        ),
      },
      write: false,
      absWorkingDir: root,
      stdin: {
        resolveDir: root,
        contents: await NodeFSP.readFile(new URL("player.mjs", import.meta.url), "utf8"),
      },
      bundle: true,
      minify: true,
      metafile: true,
      platform: "browser",
      target: "es2022",
      format: "iife",
      outfile: NodePath.join(root, "player.js"),
    });
  } finally {
    await esbuild.stop();
  }
}
export async function setup({ from, destination } = {}) {
  await NodeFSP.mkdir(home, { recursive: true });
  const prev = await status();
  if (prev.ready && !from && !destination) return prev;
  const parent = NodePath.resolve(destination || home);
  await NodeFSP.mkdir(parent, { recursive: true });
  const dir = await NodeFSP.mkdtemp(NodePath.join(parent, "Mazat-" + key + "-"));
  const run = async (file, args, cwd = dir) => {
    try {
      return (
        await exec(file, args, { cwd, timeout: 600000, maxBuffer: 2048 * 1024, windowsHide: true })
      ).stdout.trim();
    } catch (e) {
      throw Error(
        file +
          " " +
          args[0] +
          " failed. " +
          (file === "npm"
            ? "Check the npm registry, Node version and available space."
            : String(e.stderr || e.message).slice(-360)),
        { cause: e },
      );
    }
  };
  try {
    let source = from ? NodePath.resolve(from) : null;
    if (source) {
      if (
        (await run("git", ["rev-parse", "HEAD"], source)) !== pin.commit ||
        (await run("git", ["diff", "--cached", "--name-only", "HEAD"], source))
      )
        throw Error("Use an unmodified index at the pinned Mazat commit.");
      // Read the reviewed Git index, never local projects, downloads or installed dependencies.
      await run(
        "git",
        ["checkout-index", "--all", "--prefix=" + dir.replaceAll("\\", "/") + "/"],
        source,
      );
    } else {
      await run("git", ["init", "-q"]);
      await run("git", ["fetch", "--quiet", "--depth=1", pin.repository + ".git", pin.commit]);
      if ((await run("git", ["rev-parse", "FETCH_HEAD"])) !== pin.commit)
        throw Error("Unexpected Mazat commit.");
      await run("git", ["checkout", "--quiet", "--detach", "FETCH_HEAD"]);
      await NodeFSP.rm(NodePath.join(dir, ".git"), { recursive: true });
    }
    const pkg = await read(NodePath.join(dir, "package.json"));
    if (pkg.name !== "mazat" || pkg.version !== pin.version) throw Error("Mazat version mismatch.");
    await run("npm", ["ci", "--ignore-scripts", "--no-fund", "--no-audit", "--prefer-offline"]);
    await run(process.execPath, ["tools/library-lock.mjs"]);
    const groups = Object.values(await read(NodePath.join(dir, "tools/library-lock.json")));
    await prepare(dir);
    const metadata = {
      kitVersion: kit.version,
      ...pin,
      assets: groups.reduce((a, g) => a + g.files, 0),
      bytes: groups.reduce((a, g) => a + g.bytes, 0),
    };
    await NodeFSP.writeFile(NodePath.join(dir, "ready.json"), JSON.stringify(metadata));
    const tmp = pointer + "." + crypto.randomUUID();
    await NodeFSP.writeFile(tmp, JSON.stringify({ directory: dir }), { mode: 0o600 });
    await NodeFSP.rename(tmp, pointer);
    return { ...metadata, ready: true, directory: dir };
  } catch (e) {
    await NodeFSP.rm(dir, { recursive: true, force: true });
    throw e;
  }
}
