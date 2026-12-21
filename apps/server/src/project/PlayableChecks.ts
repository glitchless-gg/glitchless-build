import type { OrchestrationV2AppThread, PlayableRequest, ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

type Check = Extract<PlayableRequest, { action: "check" }>;
type Reason = NonNullable<Check["reason"]>;
type Owner = Pick<OrchestrationV2AppThread, "id" | "projectId" | "worktreePath" | "branch">;

const descriptions = {
  asset: "A game file failed to load.",
  blocked: "The preview blocked a resource.",
  runtime: "The game reported an error on startup.",
  scene: "No playable scene appeared.",
  timeout: "The check timed out.",
  open: "Build could not open the preview.",
  unknown: "The cause is unknown.",
} satisfies Record<Reason, string>;

// One outstanding failure per lead, shared across reconnects in this server only.
// A passing check for a different version must not clear the issue.
const make = () => {
  const failures = new Map<
    ThreadId,
    { checkout: string; path: string; reason: Reason; expires: number }
  >();
  // Only used for local equality. A thread can move between checkouts in place.
  const scope = ({ projectId, worktreePath, branch }: Owner) =>
    JSON.stringify([projectId, worktreePath, branch]);
  const note = Effect.fn("PlayableChecks.note")(function* (owner: Owner, check: Check) {
    const { threadId, path, reason } = check;
    if (owner.id !== threadId) return;
    const checkout = scope(owner);
    if (reason === null) {
      const last = failures.get(threadId);
      if (last?.checkout === checkout && last.path === path) failures.delete(threadId);
      return;
    }
    const expires = (yield* Clock.currentTimeMillis) + 30 * 60_000;
    failures.delete(threadId);
    failures.set(threadId, { checkout, path, reason, expires });
    if (failures.size > 128) failures.delete(failures.keys().next().value!);
  });
  const latest = Effect.fn("PlayableChecks.latest")(function* (owner: Owner) {
    const last = failures.get(owner.id);
    if (!last || last.checkout !== scope(owner)) return;
    if ((yield* Clock.currentTimeMillis) >= last.expires) {
      failures.delete(owner.id);
      return;
    }
    // Keep folder names, tokens, URLs and game-supplied messages out of model context.
    const version = /^playable-(?:build-)?version-(\d{1,5})-/.exec(last.path)?.[1];
    const subject = version
      ? "Version " + version
      : last.path === "index.html"
        ? "The main game"
        : "A game version";
    return (
      subject + " failed Build's preview load check after a retry. " + descriptions[last.reason]
    );
  });
  return { note, latest };
};

export const PlayableChecks = Context.Reference<ReturnType<typeof make>>(
  "glitchless/PlayableChecks",
  { defaultValue: () => ({ note: () => Effect.void, latest: () => Effect.undefined }) },
);
export const layer = Layer.sync(PlayableChecks, make);
