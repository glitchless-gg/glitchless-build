import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2Subagent,
  SpectatorDesk,
  SpectatorStats,
} from "@t3tools/contracts";
import { crewRole } from "@t3tools/shared/glitchlessCrew";
import * as DateTime from "effect/DateTime";

type Job = Pick<
  OrchestrationV2Subagent,
  | "origin"
  | "id"
  | "status"
  | "completedAt"
  | "glitchlessFolder"
  | "glitchlessSharedWriter"
  | "glitchlessWriterBase"
  | "glitchlessRole"
  | "glitchlessResearcher"
>;
type Turn = Pick<
  OrchestrationV2ProviderTurn,
  "completedAt" | "turnTokenUsage" | "promptDropped" | "model"
>;
export type SessionActivity = {
  readonly thread: string | undefined;
  readonly turns: readonly Turn[];
  readonly jobs: readonly Job[];
  readonly lead?: SpectatorDesk["state"];
};

// Keep a just-finished helper at its desk briefly. Working seats always take
// priority. Titles, assignment text and identifiers never enter the display.
export function spectatorCrew({ jobs, lead }: SessionActivity, since: number): SpectatorDesk[] {
  const seats: SpectatorDesk[] = [{ role: "lead", state: lead ?? "idle" }];
  const candidates = jobs.filter(
    (job) =>
      job.status === "running" ||
      job.status === "waiting" ||
      job.status === "pending" ||
      (job.status === "completed" &&
        job.completedAt &&
        DateTime.toEpochMillis(job.completedAt) >= since),
  );
  const onDuty = candidates.filter((job) => job.status !== "completed");
  const remaining = Math.max(0, 4 - onDuty.length);
  const recentlyDone = remaining
    ? candidates.filter((job) => job.status === "completed").slice(-remaining)
    : [];
  const visible = new Set([...onDuty.slice(0, 4), ...recentlyDone]);
  for (const job of candidates) {
    if (visible.has(job))
      seats.push({
        role: crewRole(job) ?? "builder",
        state:
          job.status === "completed" ? "done" : job.status === "waiting" ? "waiting" : "working",
      });
  }
  return seats;
}

// Recompute from the current projection at publish time. A replay or second
// heartbeat is never another build, and context-window fullness isn't spend.
export function sessionStats({ jobs, turns }: SessionActivity, startedAt: number, now: number) {
  const elapsedSeconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const inSession = (date: DateTime.Utc | null) =>
    date && DateTime.toEpochMillis(date) >= startedAt;
  const builds = new Set(
    jobs
      .filter(
        (job) =>
          job.origin === "app_owned" &&
          job.status === "completed" &&
          inSession(job.completedAt) &&
          !crewRole(job) &&
          (job.glitchlessSharedWriter || job.glitchlessFolder?.startsWith("playable-")),
      )
      .map((job) => job.id),
  ).size;

  let tokens = 0;
  let canPrice = true;
  const priced = new Map<string, NonNullable<SpectatorStats["pricing"]>[number]>();
  for (const turn of turns) {
    const usage = turn.turnTokenUsage;
    if (!inSession(turn.completedAt) || turn.promptDropped || usage?.localCommand) continue;
    if (!usage || usage.usageStatus !== "complete") canPrice = false;
    if (!usage) continue;
    const input = usage.inputTokens ?? 0;
    const output = usage.outputTokens ?? 0;
    const extra = (usage.otherUsage?.inputTokens ?? 0) + (usage.otherUsage?.outputTokens ?? 0);
    tokens += input + output + extra;
    const cached = usage.cachedInputTokens ?? 0;
    const written = usage.cacheCreationTokens ?? 0;
    const model = usage.models?.length ? usage.models[0] : turn.model;
    if (
      !model ||
      model.length > 240 ||
      (usage.models?.length ?? 0) > 1 ||
      extra ||
      cached + written > input
    ) {
      canPrice = false;
    }
    if (!canPrice || !model) continue;
    const prev = priced.get(model);
    const totals = prev?.totals;
    priced.set(model, {
      model,
      calls: (prev?.calls ?? 0) + 1,
      totals: {
        uncachedInputTokens: (totals?.uncachedInputTokens ?? 0) + input - cached - written,
        cachedInputTokens: (totals?.cachedInputTokens ?? 0) + cached,
        cacheCreationTokens: (totals?.cacheCreationTokens ?? 0) + written,
        outputTokens: (totals?.outputTokens ?? 0) + output,
        reasoningTokens: (totals?.reasoningTokens ?? 0) + (usage.reasoningTokens ?? 0),
      },
    });
    if (priced.size > 64) canPrice = false;
  }
  return {
    elapsedSeconds,
    builds,
    ...(tokens > 0 ? { tokens } : {}),
    ...(tokens > 0 && canPrice && priced.size ? { pricing: Array.from(priced.values()) } : {}),
  };
}
