import { canCreateProjectInEnvironment } from "@t3tools/client-runtime/operations/projects";
import { createContext, useEffect } from "react";
import { openWelcomeGame, type WelcomeGameDraft } from "../../commandPaletteBus";
import { usePrimaryEnvironment } from "../../state/environments";
import { keepUnsent, readUnsent, UNSTARTED_IDEA } from "../../unsentDraft";

// The shell remounts its palette when leaving setup. Keep the idea only in this
// window's root until the home palette accepts it, never in the URL or settings.
export const StageWelcomeGame = createContext<((draft: WelcomeGameDraft) => void) | null>(null);

export function WelcomeGameHandoff({
  draft,
  onHome,
  clear,
}: {
  readonly draft: WelcomeGameDraft;
  readonly onHome: boolean;
  readonly clear: (draft: null) => void;
}) {
  const primary = usePrimaryEnvironment();
  const wrongComputer = primary != null && primary.environmentId !== draft.environmentId;
  const ready =
    canCreateProjectInEnvironment(primary?.connection.phase) &&
    !!primary?.serverConfig?.newProjectsRoot;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hand the draft to the live palette once, after its mount effect and Strict Mode cleanup
  useEffect(() => {
    if (onHome && !wrongComputer && !ready) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      // A different destination or a form the creator has already opened takes priority.
      const opened = onHome && !wrongComputer && openWelcomeGame(draft);
      // Otherwise the next New game form still starts with this idea.
      if (!opened && !readUnsent(UNSTARTED_IDEA)) keepUnsent(UNSTARTED_IDEA, draft.idea);
      clear(null);
    });
    return () => {
      cancelled = true;
    };
  }, [clear, draft, onHome, ready, wrongComputer]);

  return null;
}
