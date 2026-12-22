import type { ScopedProjectRef, ServerConfig } from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";

import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { gameCrewKey, saveCrewChoice } from "../components/games/crewChoice";
import type { GameLineup } from "../components/games/newGameStart";
import { preferredCoordinator } from "../components/games/gameCoordinator";
import {
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "../providerInstances";
import { readProject } from "../state/entities";
import { readEnvironment, readEnvironmentProviders } from "../state/environments";
import { hasExplicitComposerModelSelection } from "./chatThreadActions";

type GameProviders = Pick<ServerConfig, "settings" | "providers">;

// On the first game the landing page can already have opened a draft before
// the creation RPC returns. Apply the lead to that same draft, whichever route won.
export function seedNewGameCoordinator(
  projectRef: ScopedProjectRef,
  config: GameProviders,
  lineup?: GameLineup,
): boolean {
  const draft = useComposerDraftStore.getState().getDraftSessionByProjectRef(projectRef);
  if (!draft) return false;
  if (
    lineup?.crew &&
    !saveCrewChoice(gameCrewKey(projectRef.environmentId, projectRef.projectId), lineup.crew)
  )
    return false;
  if (lineup?.lead) {
    useComposerDraftStore.getState().setModelSelection(draft.draftId, lineup.lead, {
      explicit: true,
      replaceOptions: true,
    });
  } else {
    seedDraftModelSelection(draft.draftId, projectRef, config);
  }
  return true;
}

/** Gives a new game or a draft that moved project or machine its initial model. */
export function seedDraftModelSelection(
  draftId: DraftId,
  projectRef: ScopedProjectRef,
  newGame?: GameProviders,
): void {
  const store = useComposerDraftStore.getState();
  if (hasExplicitComposerModelSelection(store.getComposerDraft(draftId))) return;
  if (!newGame) store.applyStickyState(draftId);
  const project = readProject(projectRef);
  const settings =
    newGame?.settings ?? readEnvironment(projectRef.environmentId)?.serverConfig?.settings;
  const providers = newGame?.providers ?? readEnvironmentProviders(projectRef.environmentId) ?? [];
  const configured = settings
    ? resolveProjectSettings(settings, projectRef.projectId, project ?? undefined).settings
        .defaultModelSelection
    : (project?.defaultModelSelection ?? null);
  const defaultSelection =
    configured ??
    (newGame
      ? preferredCoordinator(
          providerInstanceEntriesFor(providers, newGame.settings, projectRef.projectId),
        )
      : null);
  if (newGame && !defaultSelection) return;
  const resolution = resolveNewThreadModelSelection({
    defaultSelection:
      defaultSelection ??
      (useComposerDraftStore.getState().stickyActiveProvider !== null || !settings
        ? null
        : resolveProjectDefaultProviderModelSelection(providers, settings, projectRef.projectId)),
    fallbackSelection: settings?.fallbackModelSelection ?? null,
    providers,
    ...(settings ? { settings } : {}),
    projectId: projectRef.projectId,
    now: Date.now(),
  });
  const selection = resolution.fallback ? resolution.selection : defaultSelection;
  if (selection) store.setModelSelection(draftId, selection, { replaceOptions: true });
}
