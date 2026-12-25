import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2TurnItem,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useGT } from "gt-react";
import {
  ChevronUpIcon,
  CirclePauseIcon,
  ListChecksIcon,
  LoaderCircleIcon,
  PlayIcon,
  UsersIcon,
} from "lucide-react";
import { use } from "react";
import { m } from "~/i18n/messages";
import { tickTextContent } from "~/lib/tickTextContent";
import { cn } from "~/lib/utils";
import type { TaskListPlan } from "../../session-logic";
import { Button } from "../ui/button";
import { TaskStep } from "../chat/ThreadDetailsTasks";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { gameTaskLabel } from "./gameTaskLabel";
import { GameContext } from "./gameContext";
import { useGamePlay } from "./GamePlay";

interface Props {
  readonly runId: string | null;
  readonly startedAt: string | null;
  readonly starting: boolean;
  readonly waiting: boolean;
  readonly approval: boolean;
  readonly question: boolean;
  readonly compacting: boolean;
  readonly plan: Pick<TaskListPlan, "runId" | "steps"> | null;
  readonly activity:
    | (Pick<OrchestrationV2TurnItem, "type" | "runId" | "status"> & {
        readonly input?: unknown;
      })
    | undefined;
}

type Job = Pick<
  OrchestrationV2Subagent,
  | "runId"
  | "glitchlessFolder"
  | "glitchlessSharedWriter"
  | "glitchlessRole"
  | "status"
  | "startedAt"
  | "completedAt"
>;

function buildKind(job: Job) {
  if (job.glitchlessFolder?.startsWith("playable-")) return "take";
  if (job.glitchlessSharedWriter && !job.glitchlessRole) return "shared";
  return null;
}

// A retry can start in another turn while the original builders are still
// working. Keep its delivery in this batch without counting older builds.
function handoffBatch(jobs: readonly Job[]) {
  const builders = jobs.filter((job) => buildKind(job));
  const active = builders.filter((job) => isOrchestrationV2WorkActive(job.status));
  const runs = new Set(active.flatMap((job) => (job.runId ? [job.runId] : [])));
  const start = Math.min(
    ...active.flatMap((job) => (job.startedAt ? [DateTime.toEpochMillis(job.startedAt)] : [])),
  );
  const handedOff = builders.filter(
    (job) =>
      job.status === "completed" &&
      ((job.runId && runs.has(job.runId)) ||
        (job.completedAt && DateTime.toEpochMillis(job.completedAt) >= start)),
  ).length;
  return { active, handedOff, total: active.length + handedOff };
}

// Estimate the first builder handoff only. Asset jobs, failures, waits and
// parallel siblings from this batch are not past builds.
function estimateHandoff(jobs: readonly Job[]) {
  const running = jobs.filter((j) => j.status === "running" && j.startedAt && buildKind(j));
  let eta: number | undefined;
  for (const job of running) {
    const start = DateTime.toEpochMillis(job.startedAt!);
    const previous = jobs
      .flatMap((j) => {
        if (
          j.runId === job.runId ||
          buildKind(j) !== buildKind(job) ||
          j.status !== "completed" ||
          !j.startedAt ||
          !j.completedAt
        )
          return [];
        const end = DateTime.toEpochMillis(j.completedAt);
        const duration = end - DateTime.toEpochMillis(j.startedAt);
        return end <= start && duration > 0 ? [{ end, duration }] : [];
      })
      .sort((a, b) => b.end - a.end)
      .slice(0, 7)
      .map((j) => j.duration)
      .sort((a, b) => a - b);
    if (previous.length < 2) continue;
    const middle = Math.floor(previous.length / 2);
    const median = (previous[middle]! + previous[Math.floor((previous.length - 1) / 2)]!) / 2;
    if (previous.at(-1)! > previous[0]! * 4) continue;
    const due = start + median;
    eta = eta === undefined ? due : Math.min(eta, due);
  }
  return eta;
}

// The timeline can scroll away from the current step. Keep one line attached
// to the composer, using only the active run and the shared clock.
export function GameWorkStatus({
  runId,
  startedAt,
  starting,
  waiting,
  approval,
  question,
  compacting,
  plan,
  activity,
}: Props) {
  const gt = useGT();
  const context = use(GameContext);
  const jobs = context?.research ?? [];
  const { active, total, handedOff } = handoffBatch(jobs);
  const builder = active[0];
  const blocked = jobs.find((j) => j.status === "waiting");
  const eta = builder && !blocked ? estimateHandoff(jobs) : undefined;
  const play = useGamePlay();
  const paused = approval || question || waiting || !!blocked;
  const owner =
    blocked?.glitchlessRole === "artist"
      ? gt`Artist waiting`
      : blocked?.glitchlessRole === "story"
        ? gt`Writer waiting`
        : blocked?.glitchlessRole === "writer"
          ? gt`Historian waiting`
          : blocked?.glitchlessRole === "references"
            ? gt`Researcher waiting`
            : blocked?.glitchlessRole === "gameplay"
              ? gt`Playtester waiting`
              : blocked && buildKind(blocked)
                ? gt`Builder waiting`
                : gt`Crew waiting`;
  const label = approval
    ? gt`Needs approval`
    : question
      ? gt`Needs input`
      : blocked
        ? owner
        : waiting
          ? gt`Waiting`
          : starting
            ? gt`Starting`
            : compacting
              ? gt`Compacting`
              : builder
                ? gt`Building`
                : gt`Working`;
  const start = builder?.startedAt
    ? DateTime.toEpochMillis(builder.startedAt)
    : Date.parse(startedAt ?? "");
  const steps = runId && plan?.runId === runId ? plan.steps : [];
  const done = steps.filter((s) => s.status === "completed").length;
  const current = steps.find((s) => s.status === "running");
  const item =
    runId && activity?.runId === runId && activity.status === "running" ? activity : undefined;
  const first = context?.firstBuild;
  const milestones =
    first && !question && !play?.checked && total < 2
      ? [gt`Building`, gt`Snapshot`, gt`Load check`, gt`Playable`]
      : undefined;
  const progress = milestones
    ? {
        total: 3,
        done: first?.path ? 2 : context?.snapshotPath ? 1 : 0,
        label: gt`First playable`,
      }
    : total > 1 && handedOff < total
      ? { total, done: handedOff, label: gt`Builder handoffs` }
      : steps.length > 0
        ? { total: steps.length, done, label: gt`Tasks` }
        : undefined;
  const operation = () => {
    if (paused || starting || compacting) return null;
    if (total > 1) return gt`${{ count: handedOff }} of ${{ total }} builds delivered`;
    if ((builder || first) && play?.canSnapshot && !play.checked) return gt`Snapshot available`;
    if (current) return current.text;
    if (builder) return gt`Making a playable version`;
    switch (item?.type) {
      case "file_change":
        return gt`Editing files`;
      case "file_search":
        return gt`Searching files`;
      case "web_search":
        return gt`Searching the web`;
      case "reasoning":
        return gt`Thinking`;
      case "proposed_plan":
      case "todo_list":
        return gt`Planning`;
      case "assistant_message":
        return gt`Writing a reply`;
      case "command_execution":
        return gameTaskLabel(
          typeof item.input === "string" ? item.input : "",
          m,
          gt`Running a command`,
        );
      default:
        return null;
    }
  };
  return (
    <div
      data-game-work={paused ? "waiting" : "active"}
      className="relative mx-1 mb-1 flex min-h-9 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 overflow-hidden rounded-lg border border-border/50 bg-background/95 px-2.5 py-1.5 text-xs shadow-xs"
    >
      <span
        className={cn(
          "flex shrink-0 items-center gap-1.5 font-medium",
          paused ? "text-warning-foreground" : "text-primary",
        )}
      >
        {paused ? (
          <CirclePauseIcon aria-hidden className="size-3.5" />
        ) : (
          // Chromium never composites a transform on an <svg>, so an HTML element turns.
          <span className="motion-safe:animate-spin">
            <LoaderCircleIcon aria-hidden className="size-3.5" />
          </span>
        )}
        {label}
      </span>
      {!paused && Number.isFinite(start) && (
        <span
          className="shrink-0 text-muted-foreground tabular-nums"
          ref={tickTextContent(
            (now) => formatDuration(Math.max(1, Math.floor((now - start) / 1000)) * 1000, m),
            true,
          )}
        />
      )}
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{operation()}</span>
      {eta && !paused && (
        <span
          className="text-muted-foreground tabular-nums"
          aria-description={gt`Estimate based on this thread’s recent builds. A load check still has to pass.`}
          ref={tickTextContent((now) => {
            const minutes = Math.ceil((eta - now) / 60000);
            return minutes > 0 ? gt`Next build ≈ ${{ minutes }} min` : gt`Taking longer than usual`;
          }, true)}
        />
      )}
      {blocked && context?.onStudio && (
        <Button variant="outline" size="compact" onClick={context.onStudio}>
          <UsersIcon aria-hidden />
          {gt`View crew`}
        </Button>
      )}
      {play?.playLast && !context?.showRail && (
        <Button
          variant="ghost"
          size="compact"
          title={play.lastLabel}
          aria-label={play.lastLabel}
          onClick={play.playLast}
        >
          <PlayIcon aria-hidden className="size-3.5 fill-current" />
          <span className="max-sm:hidden">{play.lastLabel}</span>
        </Button>
      )}
      {steps.length > 0 && (
        <Popover>
          <PopoverTrigger
            render={<Button variant="ghost" size="compact" />}
            aria-label={gt`View tasks, ${{ done }} of ${{ total: steps.length }} completed`}
          >
            <ListChecksIcon aria-hidden className="size-3.5" />
            <span className="tabular-nums">
              {done}/{steps.length}
            </span>
            <ChevronUpIcon aria-hidden className="size-3" />
          </PopoverTrigger>
          <PopoverPopup side="top" align="end" width="sm">
            <PopoverTitle className="mb-2">{gt`Tasks`}</PopoverTitle>
            <ul className="-mx-2 flex max-h-[min(40vh,18rem)] flex-col overflow-y-auto text-xs">
              {steps.map((step) => (
                <TaskStep step={step} key={step.id} />
              ))}
            </ul>
          </PopoverPopup>
        </Popover>
      )}
      {milestones && progress && (
        <div aria-hidden className="flex w-full min-w-0 justify-between gap-1 pb-1 text-2xs">
          {milestones.map((name, index) => (
            <span
              key={name}
              className={cn(
                "truncate",
                index < progress.done
                  ? "text-primary"
                  : index === progress.done
                    ? "font-semibold text-foreground"
                    : "text-muted-foreground",
              )}
            >
              {name}
            </span>
          ))}
        </div>
      )}
      {progress && (
        <div
          role="progressbar"
          aria-label={progress.label}
          aria-valuemin={0}
          aria-valuemax={progress.total}
          aria-valuenow={progress.done}
          aria-valuetext={milestones?.[progress.done]}
          className="absolute inset-x-0 bottom-0 h-1 bg-muted"
        >
          <div
            className={cn(
              "h-full motion-safe:transition-[width]",
              paused ? "bg-warning-foreground" : "bg-primary",
            )}
            style={{ width: String((100 * progress.done) / progress.total) + "%" }}
          />
        </div>
      )}
    </div>
  );
}
