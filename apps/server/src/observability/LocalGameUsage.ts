// oxlint-disable effecttsgo/node-builtin-import -- A per-profile digest and guarded append need O_NOFOLLOW, O_NONBLOCK and fstat on the open descriptor.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ModelSelection, TurnTokenUsage } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

// An existing, owner-only file opts in a single desktop profile. Never create
// it, use a workspace path or send counts to a trace exporter.
export const localUsageFile = (stateDir: string, home = NodeOS.homedir()) =>
  NodePath.join(
    home,
    ".local",
    "share",
    "glitchless-build-insights",
    "writer-" +
      NodeCrypto.createHash("sha256").update(stateDir).digest("hex").slice(0, 16) +
      ".ndjson",
  );

const encode = Schema.encodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
const count = (v: number | undefined) =>
  v !== undefined && Number.isSafeInteger(v) && v >= 0 ? v : null;

export function canMeasure(path: string) {
  return Effect.tryPromise({
    try: () => NodeFSP.lstat(path).then((s) => privateFile(s)),
    catch: () => false as const,
  }).pipe(Effect.orElseSucceed(() => false));
}

function privateFile(s: NodeFS.Stats) {
  return (
    s.isFile() &&
    s.nlink === 1 &&
    s.uid === process.getuid?.() &&
    !(s.mode & 0o077) &&
    s.size < 2 ** 20
  );
}

async function record(file: string, row: string) {
  const { O_WRONLY, O_APPEND, O_NOFOLLOW, O_NONBLOCK } = NodeFS.constants;
  const f = await NodeFSP.open(file, O_WRONLY | O_APPEND | O_NOFOLLOW | O_NONBLOCK);
  try {
    const s = await f.stat();
    if (privateFile(s) && s.size + row.length <= 2 ** 20) await f.write(row);
  } finally {
    await f.close();
  }
}

export const measuredPage = <E>(
  file: string | undefined,
  selection: ModelSelection,
  render: (onUsage?: (usage: TurnTokenUsage) => void) => Effect.Effect<string, E>,
) => {
  if (!file) return render();
  return Effect.suspend(() => {
    let sample: TurnTokenUsage | undefined;
    return render((usage) => {
      sample = usage;
    }).pipe(
      Effect.onExit((exit) =>
        Effect.gen(function* () {
          const at = yield* Clock.currentTimeMillis;
          yield* Effect.tryPromise({
            try: () =>
              record(
                file,
                encode({
                  at,
                  family: selection.model.startsWith("claude-")
                    ? "Claude"
                    : selection.model.startsWith("gemini-")
                      ? "Gemini"
                      : selection.model.startsWith("gpt-")
                        ? "GPT"
                        : "Other",
                  result: exit._tag === "Success" ? "ok" : "failed",
                  status:
                    sample?.usageStatus === "complete" || sample?.usageStatus === "partial"
                      ? sample.usageStatus
                      : "unavailable",
                  input: count(sample?.inputTokens),
                  cached: count(sample?.cachedInputTokens),
                  output: count(sample?.outputTokens),
                }) + "\n",
              ),
            catch: () => "usage-write-failed" as const,
          }).pipe(Effect.ignore);
        }),
      ),
    );
  });
};
