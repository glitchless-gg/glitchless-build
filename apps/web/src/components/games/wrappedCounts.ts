import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, WrappedSignal } from "@t3tools/contracts";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";

/**
 * Counts something for Wrapped on the game's own computer. It is never sent anywhere else, so it
 * does not depend on sharing usage. A computer that cannot count is skipped without a word.
 */
export function recordWrapped(environmentId: EnvironmentId, signal: WrappedSignal) {
  // Callers count right after sending a note, where a throw would look like a failed send.
  try {
    const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
    if (!config?.environment.capabilities.wrapped) return;
    void runAtomCommand(
      appAtomRegistry,
      serverEnvironment.recordWrapped,
      { environmentId, input: signal },
      { reportFailure: false, reportDefect: false },
    ).catch(() => undefined);
  } catch {
    return;
  }
}

const MINUTE_SECONDS = 60;
const MAX_SECONDS = 86_400;

/** Reports a playtest's length each minute and at its end, so a crash loses at most a minute. */
export function countPlayTime(environmentId: EnvironmentId, game: ProjectId) {
  let reported = { session: "", seconds: 0 };
  return (session: string, length: number, isOver = false) => {
    const seconds = Math.min(MAX_SECONDS, Math.floor(length));
    const added = seconds - (reported.session === session ? reported.seconds : 0);
    if (added < (isOver ? 1 : MINUTE_SECONDS)) return;
    reported = { session, seconds };
    recordWrapped(environmentId, { type: "play_time", game, session, seconds });
  };
}
