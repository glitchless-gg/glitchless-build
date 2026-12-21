import type { GlitchlessCrew, ModelSelection, ProviderInstanceId } from "@t3tools/contracts";
import type { AppModelOption } from "../../modelSelection";
import type { ProviderInstanceEntry } from "../../providerInstances";

type Catalog = Pick<
  ProviderInstanceEntry,
  "enabled" | "installed" | "isAvailable" | "status" | "driverKind" | "instanceId" | "models"
>;
function ready(entry: Pick<Catalog, "enabled" | "installed" | "isAvailable" | "status">) {
  return entry.enabled && entry.installed && entry.isAvailable && entry.status === "ready";
}

// AGY may advertise separate High/Medium slugs or a base model with
// a thought_level selector. Its Orchestrator delegates outside the Build crew.
const neonHigh = /^(?:gemini[ -]4[ -])?neon[ -]\(?high\)?$/i;
const neonBase = /^(?:gemini[ -]4[ -])?neon$/i;
const neonAtAnyEffort =
  /^(?:gemini[ -]4[ -])?neon(?:[ -]\(?(?:low|medium|high|xhigh|extra[ -]?high)\)?)?$/i;
export function neonWriter(entries: readonly Catalog[]): ModelSelection | null {
  for (const entry of entries) {
    if (entry.driverKind !== "antigravity" || !ready(entry)) continue;
    const candidates = entry.models.filter(
      (m) => !m.isCustom && !/orchestrator/i.test(m.slug + " " + m.name),
    );
    const exact =
      candidates.find((m) => neonHigh.test(m.slug)) ??
      candidates.find((m) => neonHigh.test(m.name) && !neonAtAnyEffort.test(m.slug));
    if (exact) return { instanceId: entry.instanceId, model: exact.slug };
    for (const model of candidates) {
      if (
        !neonBase.test(model.slug) &&
        !(neonBase.test(model.name) && !neonAtAnyEffort.test(model.slug))
      )
        continue;
      const effort = model.capabilities?.optionDescriptors?.find((d) => d.role === "reasoning");
      if (effort?.type !== "select") continue;
      const high = effort.options.find((o) => o.id.toLowerCase() === "high");
      if (high)
        return {
          instanceId: entry.instanceId,
          model: model.slug,
          options: [{ id: effort.id, value: high.id }],
        };
    }
  }
  return null;
}

function opusWriter(entries: readonly Catalog[]): ModelSelection | null {
  const opus = entries.find(
    (e) =>
      e.driverKind === "claudeAgent" &&
      ready(e) &&
      e.models.some(
        (m) => m.slug === "claude-opus-5-5" && !m.isCustom && m.supportsTextGeneration !== false,
      ),
  );
  return opus ? { instanceId: opus.instanceId, model: "claude-opus-5-5" } : null;
}

export function preferredWriter(entries: readonly Catalog[]): ModelSelection | null {
  return opusWriter(entries) ?? neonWriter(entries);
}

export function preferredCoordinator(entries: readonly Catalog[]): ModelSelection | null {
  return neonWriter(entries) ?? opusWriter(entries);
}

export function workerOptions(entries: readonly Catalog[]) {
  const options = [];
  // Respect the project's instance order. Never send a brief to a different
  // account on the strength of a similar display name or a custom alias.
  for (const [driver, slug, label] of [
    ["codex", "gpt-6.3-astra", "Astra 6.3"],
    ["claudeAgent", "claude-opus-5-5", "Opus 5.5"],
  ] as const) {
    const entry = entries.find(
      (e) =>
        e.driverKind === driver && ready(e) && e.models.some((m) => m.slug === slug && !m.isCustom),
    );
    if (entry) options.push({ label, model: { instanceId: entry.instanceId, model: slug } });
  }
  return options;
}

export type WorkerCatalog = Pick<
  Catalog,
  "enabled" | "installed" | "isAvailable" | "status" | "instanceId"
> &
  Partial<Pick<Catalog, "models">> & {
    snapshot?: Pick<
      ProviderInstanceEntry["snapshot"],
      "auth" | "subProviders" | "compatibilityAdvisory"
    >;
  };

export function availableWorkerModels(entry: WorkerCatalog) {
  if (
    !ready(entry) ||
    entry.snapshot?.auth.status === "unauthenticated" ||
    entry.snapshot?.compatibilityAdvisory?.status === "broken"
  )
    return [];
  return (entry.models ?? []).filter(
    (m) =>
      !m.isCustom &&
      !entry.snapshot?.subProviders?.some(
        (sub) => sub.name === m.subProvider && sub.unavailableReason !== undefined,
      ),
  );
}

export function sameWorker(a: ModelSelection, b: ModelSelection) {
  return a.instanceId === b.instanceId && a.model === b.model;
}

export type WorkerModelMenu = ReadonlyMap<
  ProviderInstanceId,
  readonly Pick<AppModelOption, "slug" | "name" | "isCustom" | "isUnavailable">[]
>;

// The expanded menu is for explicit picks only. Intersect the composer's visible,
// ordered models with live account slugs, excluding aliases and stale selections.
export function moreWorkerOptions(
  entries: readonly WorkerCatalog[],
  menu: WorkerModelMenu,
  quickPicks: readonly { model: ModelSelection }[],
) {
  return entries.flatMap((entry) => {
    const models = new Map(availableWorkerModels(entry).map((m) => [m.slug, m]));
    // Aggregators can advertise the same name through several backends.
    const names = new Map<string, number>();
    for (const { name } of models.values()) names.set(name, (names.get(name) ?? 0) + 1);
    return (menu.get(entry.instanceId) ?? []).flatMap((option) => {
      const advertised = models.get(option.slug);
      if (!advertised || option.isCustom || option.isUnavailable) return [];
      const model = { instanceId: entry.instanceId, model: advertised.slug };
      if (quickPicks.some((pick) => sameWorker(pick.model, model))) return [];
      const label =
        names.get(advertised.name) === 1
          ? advertised.name
          : advertised.name + " · " + advertised.slug;
      return [{ model, label }];
    });
  });
}

export function crewWithWorkers(
  crew: GlitchlessCrew,
  entries: readonly Catalog[],
  lead: ProviderInstanceId | undefined,
  model: string,
): GlitchlessCrew {
  if (crew.mode === "solo" || crew.workers !== undefined) return crew;
  const entry = entries.find((e) => e.instanceId === lead);
  if (!entry || !ready(entry)) return crew;
  const selected = entry.models.find((m) => m.slug === model || m.aliases?.includes(model));
  if (
    !selected ||
    selected.isCustom ||
    (!(entry.driverKind === "claudeAgent" && selected.slug === "claude-opus-5-5") &&
      (entry.driverKind !== "antigravity" ||
        /orchestrator/i.test(selected.slug + " " + selected.name) ||
        (!neonAtAnyEffort.test(selected.slug) && !neonAtAnyEffort.test(selected.name))))
  )
    return crew;
  const workers = workerOptions(entries).map((w) => w.model);
  return workers.length ? { ...crew, workers } : crew;
}

// No prompt enters the provider picker. Only the live coordinator decides
// whether this turn needs other agents, including after an interview answer.
export function crewForMessage(
  stored: GlitchlessCrew | undefined,
  entries: readonly Catalog[],
  lead: ProviderInstanceId | undefined,
  model: string,
): GlitchlessCrew {
  // A custom roster specifies the two writing jobs independently. An empty
  // roster is the explicit "Same as lead" choice.
  const canPick = lead && entries.some((e) => e.instanceId === lead && ready(e));
  const custom = stored?.workers !== undefined;
  const writer = canPick
    ? (stored?.writer ?? (custom ? undefined : preferredWriter(entries)))
    : undefined;
  const storyWriter = canPick
    ? (stored?.storyWriter ?? (custom ? undefined : neonWriter(entries)))
    : undefined;
  return crewWithWorkers(
    {
      mode: "swarm",
      ...(storyWriter ? { storyWriter } : {}),
      ...(writer ? { writer } : {}),
      ...(stored?.reviewer ? { reviewer: stored.reviewer } : {}),
      ...(stored?.workers ? { workers: stored.workers } : {}),
    },
    entries,
    lead,
    model,
  );
}
