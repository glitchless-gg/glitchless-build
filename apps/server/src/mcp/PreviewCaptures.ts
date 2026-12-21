// oxlint-disable effecttsgo/node-builtin-import -- ACP permission checks are synchronous.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ThreadId } from "@t3tools/contracts";

export interface CaptureTurn {
  readonly threadId: ThreadId;
  readonly startedAt: number;
}

// Only the broker's successful save can establish ownership. Never grant the
// entire browser-artifacts directory, which is shared by unrelated games.
const captures = new Map<string, { owner: ThreadId; savedAt: number; identity: string }>();

function identity(file: string) {
  try {
    const stat = NodeFS.lstatSync(file, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n) return;
    return [NodeFS.realpathSync.native(file), stat.dev, stat.ino, stat.ctimeNs, stat.size].join(
      "\0",
    );
  } catch {
    return;
  }
}

export function rememberPreviewCapture(file: string, owner: ThreadId, savedAt: number) {
  if (!NodePath.isAbsolute(file) || !NodePath.basename(file).startsWith("browser-screenshot-"))
    return;
  const stamp = identity(file);
  if (!stamp) return;
  if (captures.size >= 256) captures.delete(captures.keys().next().value!);
  captures.set(file, { owner, savedAt, identity: stamp });
}

export function isCurrentPreviewCapture(file: string, turn: CaptureTurn) {
  const saved = captures.get(file);
  return (
    saved !== undefined &&
    saved.owner === turn.threadId &&
    saved.savedAt >= turn.startedAt &&
    saved.identity === identity(file)
  );
}
