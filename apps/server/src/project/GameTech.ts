import * as Effect from "effect/Effect";
import type * as Path from "effect/Path";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- reject redirected version folders before inspecting regular files.
import * as NodeFSP from "node:fs/promises";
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
]);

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
export function technologies(files: readonly string[], source: string, manifest: string) {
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
  const packages = new Set(dependencies(manifest));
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

export function inspectGameTech(
  path: Path.Path,
  cwd: string,
  folder: string,
  files: readonly string[],
) {
  return Effect.promise(async () => {
    if (folder && !/^playable-[a-z0-9-]{1,48}-[a-zA-Z0-9]{6}$/.test(folder)) return [];
    const directory = path.join(cwd, folder);
    if (folder && !(await NodeFSP.lstat(directory).catch(() => null))?.isDirectory()) return [];
    const names = new Set(files);
    const read = (file: string, bytes: number) =>
      names.has(file) ? readHead(path.join(directory, file), bytes).catch(() => "") : "";
    const html = await read("index.html", 65536);
    const manifest = await read("package.json", 32768);
    let source = html ?? "";
    for (const file of scripts.filter((name) => names.has(name)).slice(0, 2)) {
      source += "\n" + ((await read(file, 32768)) ?? "");
    }
    return technologies(files, source, manifest ?? "");
  });
}
