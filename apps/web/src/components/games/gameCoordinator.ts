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
const neonHigh = /^(?:gemini[ -]\d+(?:\.\d+)?[ -])?neon[ -]\(?high\)?$/i;
const neonBase = /^(?:gemini[ -]\d+(?:\.\d+)?[ -])?neon$/i;
const neonAtAnyEffort =
  /^(?:gemini[ -]\d+(?:\.\d+)?[ -])?neon(?:[ -]\(?(?:low|medium|high|xhigh|extra[ -]?high)\)?)?$/i;
function neonVersion(model: Catalog["models"][number]) {
  const match = /gemini[ -](\d+)(?:\.(\d+))?[ -]neon/i.exec(model.slug + " " + model.name);
  return Number(match?.[1] ?? 0) * 1000 + Number(match?.[2] ?? 0);
}
export function neonWriter(entries: readonly Catalog[]): ModelSelection | null {
  for (const entry of entries) {
    if (entry.driverKind !== "antigravity" || !ready(entry)) continue;
    const candidates = availableWorkerModels(entry)
      .filter(
        (m) => m.supportsTextGeneration !== false && !/orchestrator/i.test(m.slug + " " + m.name),
      )
      .toSorted((a, b) => neonVersion(b) - neonVersion(a));
    for (const model of candidates) {
      if (
        neonHigh.test(model.slug) ||
        (neonHigh.test(model.name) && !neonAtAnyEffort.test(model.slug))
      ) {
        return { instanceId: entry.instanceId, model: model.slug };
      }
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

// Match stable provider IDs only. A dated build, a preview or an alias with a
// similar display name must never opt a different account or model into a game.
const families = {
  Astra: { driver: "codex", slug: /^gpt-(\d{1,3})(?:\.(\d{1,3}))?-astra$/ },
  Opus: { driver: "claudeAgent", slug: /^claude-opus-(\d{1,3})(?:-(\d{1,3}))?$/ },
  Sonnet: { driver: "claudeAgent", slug: /^claude-sonnet-(\d{1,3})(?:-(\d{1,3}))?$/ },
} as const;

function latest(entries: readonly Catalog[], family: keyof typeof families, forWriting = false) {
  const { driver, slug } = families[family];
  for (const entry of entries) {
    if (entry.driverKind !== driver) continue;
    let best: { rank: number; label: string; model: ModelSelection } | undefined;
    for (const model of availableWorkerModels(entry)) {
      if (forWriting && model.supportsTextGeneration === false) continue;
      const match = slug.exec(model.slug);
      if (!match) continue;
      const [, major, minor] = match;
      const rank = Number(major) * 1000 + Number(minor ?? 0);
      if (best && best.rank >= rank) continue;
      best = {
        rank,
        label: family + " " + major + (minor ? "." + minor : ""),
        model: { instanceId: entry.instanceId, model: model.slug },
      };
    }
    if (best) return { label: best.label, model: best.model };
  }
  return null;
}

function opusWriter(entries: readonly Catalog[]) {
  return latest(entries, "Opus", true)?.model ?? null;
}

export function preferredWriter(entries: readonly Catalog[]): ModelSelection | null {
  const supported = entries.filter(supportsGamePage);
  return opusWriter(supported) ?? neonWriter(supported);
}

export function preferredCoordinator(entries: readonly Catalog[]): ModelSelection | null {
  return neonWriter(entries) ?? opusWriter(entries);
}

export function workerOptions(entries: readonly Catalog[]) {
  return (["Astra", "Opus", "Sonnet"] as const)
    .map((family) => latest(entries, family))
    .filter((item) => item !== null);
}

export type WorkerCatalog = Pick<
  Catalog,
  "enabled" | "installed" | "isAvailable" | "status" | "instanceId"
> &
  Partial<Pick<Catalog, "models" | "driverKind">> & {
    snapshot?: Pick<
      ProviderInstanceEntry["snapshot"],
      "auth" | "subProviders" | "compatibilityAdvisory" | "supportsTextGeneration"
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

// The background page renderer is only implemented by these drivers.
// Story runs as a regular narrative assignment, independent of the page.
function supportsGamePage(entry: WorkerCatalog) {
  return (
    !!entry.driverKind &&
    ["codex", "claudeAgent", "antigravity"].includes(entry.driverKind) &&
    (!entry.snapshot || entry.snapshot.auth.status === "authenticated") &&
    entry.snapshot?.supportsTextGeneration !== false
  );
}

export function gamePageModels(entry: WorkerCatalog) {
  return supportsGamePage(entry)
    ? availableWorkerModels(entry).filter((m) => m.supportsTextGeneration !== false)
    : [];
}

export function canWriteGamePage(entry: WorkerCatalog, model: string) {
  return gamePageModels(entry).some((m) => m.slug === model);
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
  if (!selected || selected.isCustom) return crew;
  const isOpus = entry.driverKind === "claudeAgent" && families.Opus.slug.test(selected.slug);
  const isSonnet = entry.driverKind === "claudeAgent" && families.Sonnet.slug.test(selected.slug);
  const isNeon =
    entry.driverKind === "antigravity" &&
    !/orchestrator/i.test(selected.slug + " " + selected.name) &&
    (neonAtAnyEffort.test(selected.slug) || neonAtAnyEffort.test(selected.name));
  if (!isOpus && !isSonnet && !isNeon) return crew;
  const claude =
    (isOpus ? latest(entries, "Sonnet") : latest(entries, "Opus")) ??
    latest(entries, isOpus ? "Opus" : "Sonnet");
  const workers = [latest(entries, "Astra"), claude].flatMap((pick) => (pick ? [pick.model] : []));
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
  // An explicit roster keeps each role independent, including a cleared selection.
  const canPick = lead && entries.some((e) => e.instanceId === lead && ready(e));
  const custom = stored?.workers !== undefined;
  const writer = stored?.writer ?? (canPick && !custom ? preferredWriter(entries) : undefined);
  const storyWriter = stored?.storyWriter ?? (canPick && !custom ? neonWriter(entries) : undefined);
  return crewWithWorkers(
    {
      mode: "swarm",
      ...(storyWriter ? { storyWriter } : {}),
      ...(writer ? { writer } : {}),
      ...(stored?.artist ? { artist: stored.artist } : {}),
      ...(stored?.reviewModel ? { reviewModel: stored.reviewModel } : {}),
      ...(stored?.reviewer ? { reviewer: stored.reviewer } : {}),
      ...(stored?.workers ? { workers: stored.workers } : {}),
    },
    entries,
    lead,
    model,
  );
}
