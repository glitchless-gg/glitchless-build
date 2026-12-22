import type { GlitchlessCrew, ProviderInstanceId } from "@t3tools/contracts";
import { create } from "zustand";
import { availableWorkerModels, canWriteGamePage, type WorkerCatalog } from "./gameCoordinator";

// An override is scoped to one composer's next send. A prior run's crew is
// display state, never permission to delegate the next request.
export const useCrewOverrides = create<ReadonlyMap<string, GlitchlessCrew>>(() => new Map());
export function setCrewOverride(key: string, crew: GlitchlessCrew | undefined) {
  const next = new Map(useCrewOverrides.getState());
  if (crew) next.set(key, crew);
  else next.delete(key);
  useCrewOverrides.setState(next, true);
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
