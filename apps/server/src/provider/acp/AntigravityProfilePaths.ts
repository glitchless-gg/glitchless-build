// oxlint-disable effecttsgo/node-builtin-import -- lstat proves no managed component is a link.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";

const nativeSessionId = Schema.is(Schema.String.check(Schema.isUUID(4)));

// ACP's permission decision is synchronous. The Researcher can stage a batch
// either in its native session scratch space or in the bound game's run folder.
export function isAntigravityScratchCapture(
  profileDirectory: string,
  sessionId: string,
  cwd: string,
  file: string,
) {
  if (!nativeSessionId(sessionId) || !NodePath.isAbsolute(file)) return false;
  return (
    isCaptureUnder(
      profileDirectory,
      NodePath.join("antigravity-acp", "brain", sessionId, "scratch"),
      file,
    ) || isCaptureUnder(cwd, NodePath.join(".glitchless", "runs"), file)
  );
}

function isCaptureUnder(base: string, scratch: string, file: string) {
  if (!NodePath.isAbsolute(base)) return false;
  try {
    // Only canonicalize the trusted base. A linked .glitchless, runs, or
    // nested capture folder must fail the literal path comparison below.
    const root = NodePath.join(NodeFS.realpathSync.native(base), scratch);
    const prefix = [root, NodePath.join(base, scratch)]
      .map((dir) => dir + NodePath.sep)
      .find((dir) => file.startsWith(dir));
    if (!prefix) return false;
    const relative = file.slice(prefix.length);
    const parts = relative.split(NodePath.sep);
    if (parts.some((part) => !part || part.startsWith(".") || /[:\\\0]/u.test(part))) return false;
    const expected = NodePath.join(root, relative);
    const info = NodeFS.lstatSync(file);
    return info.isFile() && info.nlink === 1 && NodeFS.realpathSync.native(file) === expected;
  } catch {
    return false;
  }
}

/**
 * Proves a native runtime entry is at its literal path below the canonical profile: every
 * component exists with the expected type and none is a link. A link could point at another
 * child's transcript or another session's database under the same profile.
 */
export async function antigravityManagedPath(
  profileRoot: string,
  segments: ReadonlyArray<string>,
  kind: "file" | "directory",
): Promise<{ readonly path: string; readonly info: NodeFS.Stats } | undefined> {
  const paths = segments.map((_, index) =>
    NodePath.join(profileRoot, ...segments.slice(0, index + 1)),
  );
  const infos = await Promise.all(paths.map((path) => NodeFSP.lstat(path).catch(() => undefined)));
  const isProven = infos.every((info, index) => {
    if (info === undefined || info.isSymbolicLink()) return false;
    return kind === "file" && index === infos.length - 1 ? info.isFile() : info.isDirectory();
  });
  const path = paths.at(-1);
  const info = infos.at(-1);
  if (!isProven || path === undefined || info === undefined) return undefined;
  // Runs after every lstat, so a component swapped for a link meanwhile still fails.
  return (await NodeFSP.realpath(path).catch(() => undefined)) === path
    ? { path, info }
    : undefined;
}

export const antigravityProfileRoot = (profileDirectory: string) =>
  NodeFSP.realpath(profileDirectory).catch(() => undefined);
