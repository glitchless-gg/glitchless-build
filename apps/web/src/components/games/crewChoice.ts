import {
  type EnvironmentId,
  GlitchlessCrew,
  type ProjectId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Equal from "effect/Equal";
import {
  getLocalStorageItem,
  useLocalStorage,
  writeLocalStorageValue,
} from "../../hooks/useLocalStorage";
import { availableWorkerModels, canWriteGamePage, type WorkerCatalog } from "./gameCoordinator";

// Only a creator's saved picks persist. Run snapshots and suggested rosters are
// never used to grant the next turn access to a provider.
const savedCrew = Schema.NullOr(GlitchlessCrew);
export function gameCrewKey(environmentId: EnvironmentId, projectId: ProjectId) {
  return "glitchless-build:crew:" + JSON.stringify([environmentId, projectId]);
}
export function useSavedCrew(key: string) {
  return useLocalStorage(key, null, savedCrew)[0] ?? undefined;
}
export function readSavedCrew(key: string) {
  try {
    return getLocalStorageItem(key, GlitchlessCrew) ?? undefined;
  } catch {
    // Don't reroute work to the suggested accounts if the roster is unreadable.
    return null;
  }
}
export function saveCrewChoice(key: string, crew: GlitchlessCrew | undefined) {
  writeLocalStorageValue(key, crew ?? null, null, savedCrew);
  return Equal.equals(readSavedCrew(key), crew);
}

export function availableReviewer(entry: WorkerCatalog, lead: ProviderInstanceId | undefined) {
  return (
    lead !== undefined &&
    entry.instanceId !== lead &&
    entry.enabled &&
    entry.installed &&
    entry.isAvailable &&
    entry.status === "ready"
  );
}

// Null keeps an unavailable worker or reviewer on the draft. Never silently
// replace an approved model or account with another one.
export function crewAtLaunch(
  choice: GlitchlessCrew | undefined,
  entries: readonly WorkerCatalog[],
  lead: ProviderInstanceId | undefined,
): GlitchlessCrew | null {
  if (!choice) return { mode: "auto" };
  if (choice.mode === "solo") return { mode: "solo" };
  if (
    [
      ...(choice.workers ?? []),
      ...(choice.artist ? [choice.artist] : []),
      ...(choice.reviewModel ? [choice.reviewModel] : []),
      ...(choice.storyWriter ? [choice.storyWriter] : []),
    ].some(
      (w) =>
        !entries.some(
          (e) =>
            e.instanceId === w.instanceId &&
            availableWorkerModels(e).some((m) => m.slug === w.model),
        ),
    )
  )
    return null;
  const writer = choice.writer;
  if (
    writer &&
    !entries.some((e) => e.instanceId === writer.instanceId && canWriteGamePage(e, writer.model))
  )
    return null;
  if (choice.reviewModel) return choice.reviewer === choice.reviewModel.instanceId ? choice : null;
  if (
    choice.reviewer &&
    entries.some((entry) => entry.instanceId === choice.reviewer && availableReviewer(entry, lead))
  )
    return choice;
  return choice.reviewer ? null : choice;
}
