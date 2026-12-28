import { isOrchestrationV2WorkActive, type OrchestrationV2Subagent } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export const GAME_CHECK_TIMEOUT_MS = 20_000;

type Assignment = Pick<
  OrchestrationV2Subagent,
  "glitchlessFolder" | "glitchlessSharedWriter" | "glitchlessRole" | "status" | "completedAt"
> &
  Partial<Pick<OrchestrationV2Subagent, "startedAt">>;

/**
 * The lead saved its version list after this worker stopped, so it chose to offer what was built.
 * A version listed before that may be half written.
 */
export function offeredAfterStop(
  helper: { completedAt?: DateTime.Utc | null | undefined },
  listedAt: number | undefined,
) {
  return (
    listedAt !== undefined &&
    helper.completedAt != null &&
    listedAt > DateTime.toEpochMillis(helper.completedAt)
  );
}

// A map can request a version before its worker has handed off. Play and
// the lead's readiness check must agree on that boundary across turns.
export function playHandoffs(helpers: readonly Assignment[]) {
  const unfinished = new Map<string, number>();
  const completed = new Map<string, number>();
  const sharedHandoffs: { start: number; end: number }[] = [];
  for (const helper of helpers) {
    const end = helper.completedAt && DateTime.toEpochMillis(helper.completedAt);
    if (
      helper.glitchlessSharedWriter &&
      !helper.glitchlessRole &&
      helper.status === "completed" &&
      helper.startedAt &&
      end != null
    )
      sharedHandoffs.push({ start: DateTime.toEpochMillis(helper.startedAt), end });
    if (!helper.glitchlessFolder) continue;
    const path = helper.glitchlessFolder + "/index.html";
    if (helper.status === "completed")
      completed.set(path, Math.max(completed.get(path) ?? 0, end ?? 0));
    else {
      const blockedUntil = isOrchestrationV2WorkActive(helper.status)
        ? Infinity
        : (end ?? Infinity);
      unfinished.set(path, Math.max(unfinished.get(path) ?? 0, blockedUntil));
    }
  }
  const available = (path: string, written: number, listedAt?: number) => {
    const stopped = unfinished.get(path);
    if (stopped === undefined || (completed.get(path) ?? 0) > stopped) return true;
    if (listedAt !== undefined && listedAt > stopped) return true;
    // A replacement in the shared checkout can finish an interrupted take.
    // Require a newer page inside the replacement's completed assignment.
    return (
      written > stopped &&
      sharedHandoffs.some(({ start, end }) => start <= written && written <= end)
    );
  };
  return { available, completed };
}
