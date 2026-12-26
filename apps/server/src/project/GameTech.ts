import * as Effect from "effect/Effect";
import type * as Path from "effect/Path";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- reject redirected version folders before inspecting regular files.
import * as NodeFSP from "node:fs/promises";
import type { PlayVersion } from "@t3tools/contracts";
import { readHead } from "./NewGame.ts";

const libraries = new Map([
  ["three", "Three.js"],
  ["@react-three/fiber", "React Three Fiber"],
  ["react", "React"],
  ["phaser", "Phaser"],
  ["pixi.js", "PixiJS"],
  ["babylonjs", "Babylon.js"],
  ["@babylonjs/core", "Babylon.js"],
  ["playcanvas", "PlayCanvas"],
  ["matter-js", "Matter.js"],
  ["@dimforge/rapier3d-compat", "Rapier"],
  ["howler", "Howler.js"],
  ["vite", "Vite"],
  ["typescript", "TypeScript"],
  ["com.unity.render-pipelines.universal", "Universal Render Pipeline"],
  ["com.unity.render-pipelines.high-definition", "High Definition Render Pipeline"],
  ["com.unity.inputsystem", "Input System"],
  ["com.unity.cinemachine", "Cinemachine"],
  ["com.unity.netcode.gameobjects", "Netcode for GameObjects"],
  ["gg.glitchless.sdk", "Glitchless SDK"],
]);
const engines = ["Godot", "Unity", "Unreal Engine", "Roblox", "GameMaker"];
const versionFolder = /^playable-[a-z0-9-]{1,48}-[a-zA-Z0-9]{6}$/;

function dependencies(text: string) {
  try {
    const manifest: unknown = JSON.parse(text);
    if (!manifest || typeof manifest !== "object") return [];
    return ["dependencies", "devDependencies"].flatMap((key) => {
      const group = Reflect.get(manifest, key);
      return group && typeof group === "object" ? Object.keys(group) : [];
    });
  } catch {
    return [];
  }
}

// Use positive project signals. Never send source, unknown package names,
// project strings or environment values to the browser.
function technologies(files: readonly string[], source: string, manifests: readonly string[]) {
  const names = new Set(files);
  const stack = new Set<string>();
  if (names.has("project.godot")) stack.add("Godot");
  if (names.has("ProjectSettings") && names.has("Assets")) stack.add("Unity");
  if (files.some((n) => /\.uproject$/i.test(n))) stack.add("Unreal Engine");
  if (names.has("default.project.json") || files.some((n) => /\.rbxlx?$/i.test(n)))
    stack.add("Roblox");
  if (files.some((n) => /\.yyp$/i.test(n))) stack.add("GameMaker");
  const code = source.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  if (names.has("index.html")) stack.add("HTML5");
  if (names.has("tsconfig.json") || files.some((n) => /\.(?:ts|tsx)$/.test(n)))
    stack.add("TypeScript");
  if (
    files.some((n) => /\.(?:js|mjs|jsx)$/.test(n) && n !== "glitchless.build.js") ||
    /<script\b(?![^>]*\btype=["'](?:application\/json|importmap)["'])/i.test(code)
  )
    stack.add("JavaScript");
  if (/\bgetContext\(\s*["']2d["']/.test(code)) stack.add("Canvas 2D");
  if (/\bgetContext\(\s*["'](?:experimental-)?webgl2?["']/.test(code)) stack.add("WebGL");
  if (/\b(?:AudioContext|webkitAudioContext|AudioWorkletNode)\b/.test(code)) stack.add("Web Audio");
  const packages = new Set(manifests.flatMap(dependencies));
  for (const [, spec] of code.matchAll(
    /\b(?:from\s*|import\s*(?:\(\s*)?|require\(\s*)["']([^"'\s]{1,120})["']/g,
  ))
    if (spec) packages.add(spec);
  for (const [pkg, label] of libraries) if (packages.has(pkg)) stack.add(label);
  if (
    /\bTHREE\.(?:Scene|WebGLRenderer|PerspectiveCamera)\b|<script\b[^>]*\bsrc=["'][^"']*\/three(?:\.module)?(?:\.min)?\.js["']/i.test(
      code,
    )
  )
    stack.add("Three.js");
  if (/\bPhaser\.(?:Game|Scene)\b/.test(code)) stack.add("Phaser");
  if (/\bPIXI\.Application\b/.test(code)) stack.add("PixiJS");
  if (/\bBABYLON\.Engine\b/.test(code)) stack.add("Babylon.js");
  if (/<script\b[^>]*\bsrc=["'](?:\.\/|\/)?assets\/glitchless\.js["']/i.test(code))
    stack.add("Glitchless SDK");
  return [...stack];
}

const scripts = ["main.js", "game.js", "index.js", "main.ts", "game.ts", "index.ts", "main.tsx"];

async function isFolder(directory: string) {
  return !!(await NodeFSP.lstat(directory).catch(() => null))?.isDirectory();
}

async function list(directory: string) {
  const names: string[] = [];
  let budget = 512;
  for await (const entry of await NodeFSP.opendir(directory)) {
    if (entry.isFile() || entry.isDirectory()) names.push(entry.name);
    if (--budget === 0) break;
  }
  return names;
}

async function inspectFolder(path: Path.Path, directory: string, files: readonly string[]) {
  const names = new Set(files);
  const read = async (file: string, bytes: number) =>
    (await readHead(path.join(directory, file), bytes).catch(() => "")) ?? "";
  const html = names.has("index.html") ? await read("index.html", 65536) : "";
  const manifests = names.has("package.json") ? [await read("package.json", 32768)] : [];
  if (names.has("Packages") && (await isFolder(path.join(directory, "Packages"))))
    manifests.push(await read("Packages/manifest.json", 32768));
  let source = html;
  for (const file of scripts.filter((name) => names.has(name)).slice(0, 2)) {
    source += "\n" + (await read(file, 32768));
  }
  return technologies(files, source, manifests);
}

// The folder of a version Play already checked, unless the version has its own
// entry in the Tech tab or is only a built program.
function projectFolder({ engine, path }: PlayVersion) {
  if (!path || engine === "custom" || versionFolder.test(path.split("/")[0]!)) return "";
  const file = engine === "unity" ? "/ProjectSettings/ProjectVersion.txt" : /\/[^/]*$/;
  return ("/" + path).replace(file, "").slice(1);
}

/** `versions` is set for the game's root, whose project may be in a subfolder. */
export function inspectGameTech(
  path: Path.Path,
  cwd: string,
  folder: string,
  files: readonly string[],
  versions?: readonly PlayVersion[],
) {
  return Effect.promise(async () => {
    if (folder && !versionFolder.test(folder)) return [];
    const directory = path.join(cwd, folder);
    if (folder && !(await isFolder(directory))) return [];
    const stack = new Set(await inspectFolder(path, directory, files));
    if (!versions) return [...stack];
    const inspect = async (name: string) => {
      const child = path.join(cwd, name);
      if (!(await isFolder(child))) return [];
      return inspectFolder(path, child, await list(child));
    };
    const folders = new Set(versions.map(projectFolder).filter(Boolean));
    for (const name of folders)
      for (const tech of await inspect(name).catch(() => [])) stack.add(tech);
    if (folders.size || files.includes("index.html") || engines.some((name) => stack.has(name)))
      return [...stack];
    // Nothing names the game, so look one level down for an engine's project.
    for (const name of files.filter((n) => !/^\.|^playable-/.test(n)).slice(0, 64)) {
      const found = await inspect(name).catch(() => []);
      if (found.some((tech) => engines.includes(tech))) for (const tech of found) stack.add(tech);
    }
    return [...stack];
  });
}
