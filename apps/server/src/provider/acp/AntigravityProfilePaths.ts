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
  let current = profileRoot;
  let info: NodeFS.Stats | undefined;
  for (const [index, segment] of segments.entries()) {
    current = NodePath.join(current, segment);
    info = await NodeFSP.lstat(current).catch(() => undefined);
    const expectFile = kind === "file" && index === segments.length - 1;
    if (
      info === undefined ||
      info.isSymbolicLink() ||
      (expectFile ? !info.isFile() : !info.isDirectory())
    ) {
      return undefined;
    }
  }
  if (info === undefined) return undefined;
  return (await NodeFSP.realpath(current).catch(() => undefined)) === current
    ? { path: current, info }
    : undefined;
}

export const antigravityProfileRoot = (profileDirectory: string) =>
  NodeFSP.realpath(profileDirectory).catch(() => undefined);
