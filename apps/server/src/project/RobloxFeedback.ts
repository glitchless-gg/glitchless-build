import * as HostProcess from "@t3tools/shared/HostProcess";
import { isNetworkPath, isSameOrInsideProjectPath } from "@t3tools/shared/path";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Install the complete plugin atomically without overwriting an existing plugin.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Upgrade only an exact copy of the previously bundled Studio plugin.
import * as NodeCrypto from "node:crypto";
import { isRobloxPlaytest } from "../nativePlaytest.ts";
import { readHead } from "./NewGame.ts";
import plugin from "./robloxFeedbackPlugin.generated.json" with { type: "json" };

const filename = "GlitchlessBuildFeedback.rbxmx";
const previousPlugins = new Set([
  "22d973f4de3a6a6ab00e8ad653c521fdbb7cc32533ac931a0f044fe0a0c73dfc",
  "a4a25f52b214f975ac9bfb468503e9726bfe1d23bab6b125cc42351cd1fb0fe4",
  "0cc20937e8f9fcbce98d8921af34886d73d154c7124963f5256819971608bfba",
]);

async function install(path: Path.Path, root: string, base: string, folders: string[]) {
  if (!path.isAbsolute(base) || isNetworkPath(base) || (await NodeFSP.realpath(base)) !== base)
    return false;
  let dir = base;
  for (const folder of folders) {
    dir = path.join(dir, folder);
    if (isSameOrInsideProjectPath(root, dir)) return false;
    await NodeFSP.mkdir(dir, { mode: 0o700 }).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code !== "EEXIST") throw cause;
    });
    if (!(await NodeFSP.lstat(dir)).isDirectory() || (await NodeFSP.realpath(dir)) !== dir)
      return false;
  }

  const target = path.join(dir, filename);
  const existing = await NodeFSP.lstat(target).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code !== "ENOENT") throw cause;
    return undefined;
  });
  if (existing) {
    if (!existing.isFile() || existing.nlink !== 1 || existing.size > 64 * 1024) return false;
    const source = await readHead(target, existing.size);
    if (source === plugin) return true;
    // Only exact copies of past stock versions. Leave local edits and newer
    // installations alone, even if the filename and length are identical.
    if (
      !source ||
      !previousPlugins.has(NodeCrypto.createHash("sha256").update(source).digest("hex"))
    )
      return false;
  }

  // Stage outside Studio's plugin scan. Two simultaneous launches cannot
  // replace one another or leave a half-written plugin for the next session.
  const staged = await NodeFSP.mkdtemp(path.join(path.dirname(dir), ".glitchless-"));
  const file = path.join(staged, filename);
  try {
    await NodeFSP.writeFile(file, plugin, { flag: "wx", mode: 0o600 });
    if (existing) {
      const current = await NodeFSP.lstat(target);
      if (
        !current.isFile() ||
        current.nlink !== 1 ||
        current.ino !== existing.ino ||
        current.dev !== existing.dev ||
        current.ctimeMs !== existing.ctimeMs
      )
        return false;
      await NodeFSP.rename(file, target);
    } else await NodeFSP.link(file, target);
    return true;
  } finally {
    await NodeFSP.unlink(file).catch(() => undefined);
    await NodeFSP.rmdir(staged).catch(() => undefined);
  }
}

export const prepareRobloxFeedback = Effect.fn("RobloxFeedback.prepare")(function* (
  root: string,
  entry: string,
) {
  const platform = yield* HostProcess.Platform;
  if (platform !== "darwin" && platform !== "win32") return false;
  const home = yield* HostProcess.HomeDirectory;
  const path = yield* Path.Path;
  const env = yield* HostProcess.Environment;
  const base =
    platform === "win32" ? env.LOCALAPPDATA || path.join(home, "AppData", "Local") : home;
  const folders = platform === "win32" ? ["Roblox", "Plugins"] : ["Documents", "Roblox", "Plugins"];
  // Keep Play and the in-game copy fallback available when Studio's folders are locked.
  return yield* Effect.tryPromise({
    try: async () => {
      const project = await NodeFSP.realpath(root);
      if (!(await isRobloxPlaytest(path, project, entry))) return false;
      return install(path, project, base, folders);
    },
    catch: (cause) => ({ _tag: "StudioPluginUnavailable" as const, cause }),
  }).pipe(Effect.orElseSucceed(() => false));
});
