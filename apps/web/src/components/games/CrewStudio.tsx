import {
  isOrchestrationV2WorkActive,
  type GlitchlessCrew,
  type ModelSelection,
  type OrchestrationV2Subagent,
  type ServerProvider,
} from "@t3tools/contracts";
import { isGameSkill } from "@t3tools/shared/gameSkills";
import { useAssistantMessageText, useQuietThreadVisibleTurnItems } from "~/state/entities";
import { useBroadcastMode } from "~/broadcast/broadcastMode";
import { useSkillLabels } from "../game-tools/GameSkills";
import { T, useGT, Var } from "gt-react";
import {
  cloneElement,
  use,
  useState,
  useEffect,
  useRef,
  type ComponentProps,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { usePortalContainer } from "../ui/portal-container";
import { RelativeTime } from "../RelativeTime";
import { AgentElapsed } from "../chat/AgentElapsed";
import { SubagentTooltipContent } from "../chat/SubagentTooltipContent";
import { ThreadHoverCardTrigger } from "../ThreadHoverCard";
import { cn } from "~/lib/utils";
import { ComputerName } from "./ComputerName";
import {
  CrewBanner,
  CrewLogo,
  CrewRoom,
  OnComputer,
  type Seat,
  type SeatModel,
  useCrewRoleLabels,
} from "./CrewScene";
import { GameContext } from "./gameContext";
import { useGamePlay } from "./GamePlay";
import { CrewSamples } from "./CrewSamples";
import { CrewThemeButton } from "./CrewThemesPanel";
import { useCrewTheme, useStudioPreference } from "./crewThemes";
import { Button } from "../ui/button";
import {
  ArrowUpRightIcon,
  BookOpenIcon,
  FlameIcon,
  FlagIcon,
  PlayIcon,
  GalleryHorizontalEndIcon,
} from "lucide-react";
import { useAssetBoard } from "./useGameLibrary";
export { CrewRoom } from "./CrewScene";

type Mode = GlitchlessCrew["mode"];
// Waiting and queued workers still occupy their seats. Describe them separately
// without changing which workers count as unfinished.
export function CrewActivity({ workers }: { workers: readonly Pick<Seat, "status">[] }) {
  const gt = useGT();
  const waiting = workers.filter((worker) => worker.status === "waiting").length;
  const queued = workers.filter((worker) => worker.status === "pending").length;
  const running = workers.length - waiting - queued;
  if (!waiting && !queued) return gt`${{ active: workers.length }} active`;
  return [
    running && gt`${{ running }} running`,
    waiting && gt`${{ waiting }} waiting`,
    queued && gt`${{ queued }} queued`,
  ]
    .filter(Boolean)
    .join(" · ");
}

// Mount once per visible thread. A refresh, reconnect, or an existing
// transcript must not replay the animation for a crew already in flight.
export function CrewEntrance({
  runId,
  active,
  cooking,
  hypercook = false,
}: {
  runId: string | undefined;
  active: number;
  cooking?: boolean;
  hypercook?: boolean;
}) {
  const theme = useCrewTheme();
  const portal = usePortalContainer();
  const first = useRef(true);
  // A builder can start cooking well before the rest of a swarm joins. Remember
  // the furthest stage reached per run, even when a reconnect briefly shows no crew.
  const shown = useRef(new Map<string, "cook" | "swarm">());
  const [wave, setWave] = useState<{ run: string; stage: "cook" | "swarm" } | null>(null);
  const stage = active >= 2 ? "swarm" : active === 1 && cooking ? "cook" : null;
  const pref = useStudioPreference();
  const effect = pref === "quiet" ? pref : (theme?.effect ?? pref);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize the entrance with a new live group and the current OS motion preference, ignoring restored groups.
  useEffect(() => {
    const mounted = first.current;
    first.current = false;
    if (!runId || !stage) return;
    const prior = shown.current.get(runId);
    if (prior === "swarm" || prior === stage) return;
    shown.current.set(runId, stage);
    if (
      mounted ||
      document.hidden ||
      effect === "quiet" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    setWave({ run: runId, stage });
    const timer = window.setTimeout(() => setWave(null), 1800);
    return () => {
      window.clearTimeout(timer);
      setWave(null);
    };
  }, [runId, stage, effect]);
  if (!wave || wave.run !== runId || wave.stage !== stage || effect === "quiet") return null;
  return createPortal(
    <div
      key={wave.run + wave.stage}
      aria-hidden="true"
      data-crew="launch"
      data-effect={effect}
      style={theme ? ({ "--signal": theme.accent } as CSSProperties) : undefined}
    >
      <CrewBanner active={active} theme={theme} hypercook={hypercook} />
    </div>,
    portal ?? document.body,
  );
}

export function IdleCrewToggle({
  count,
  expanded,
  onToggle,
  fired = false,
}: {
  /** Fold the agents the creator fired instead of the idle ones. */
  fired?: boolean;
  count: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const gt = useGT();
  if (count === 0) return null;
  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={onToggle}
      className="flex min-h-8 w-full cursor-pointer items-center justify-between rounded-lg px-2 text-xs font-medium text-muted-foreground hover:bg-primary/10 hover:text-foreground focus-visible:outline-ring"
    >
      {fired
        ? expanded
          ? gt`Hide fired agents`
          : gt`Show fired agents`
        : expanded
          ? gt`Hide idle agents`
          : gt`Show idle agents`}
      <span className="rounded-md bg-muted px-1.5 tabular-nums">{count}</span>
    </button>
  );
}

export function AttachedGuides({ ids }: { ids: readonly string[] | undefined }) {
  const labels = useSkillLabels();
  const names = ids?.filter(isGameSkill).map((id) => labels[id]);
  if (!names?.length) return null;
  return (
    <span className="flex min-w-0 items-start gap-1 text-xs text-muted-foreground">
      <BookOpenIcon aria-hidden className="mt-0.5 size-3 shrink-0" />
      <span className="wrap-anywhere">
        <T>Skills attached</T> · {names.join(" · ")}
      </span>
    </span>
  );
}

// The projection is in assignment order. Only a child's latest assignment
// can be available. A newer turn or a release supersedes an older handoff.
export function availableCrew<
  T extends Pick<
    OrchestrationV2Subagent,
    "id" | "status" | "origin" | "glitchlessKeepAwake" | "completionDelivery" | "firedAt"
  > &
    Partial<Pick<OrchestrationV2Subagent, "childThreadId" | "remoteChild">>,
>(tasks: readonly T[]) {
  const latest = new Map<string, T>();
  for (const task of tasks) {
    if (task.origin === "app_owned" && task.childThreadId && !task.remoteChild)
      latest.set(task.childThreadId, task);
  }
  return [...latest.values()].filter(
    (task) =>
      task.status === "completed" &&
      task.glitchlessKeepAwake &&
      !task.firedAt &&
      task.completionDelivery?.state !== "disposed",
  );
}

export function workPriority(row: Seat) {
  if (row.attention) return 1;
  if (row.status === "waiting") return 2;
  if (row.status === "failed") return 3;
  if (row.status === "running") return 4;
  if (row.status === "pending") return 5;
  if (row.available) return 6;
  return 0;
}

// Thread shells intentionally omit text. Subscribe only to the current run
// of a visible desk. Never render tool arguments, reasoning or user messages.
function useDeskProgress(row: Seat) {
  const gt = useGT();
  const live = row.active && row.status === "running" && !row.attention;
  const child = live ? row.child : undefined;
  const items = useQuietThreadVisibleTurnItems(child?.ref ?? null);
  const plan = items.findLast(
    ({ item }) => item.runId === child?.runId && item.type === "todo_list",
  )?.item;
  const steps = plan?.type === "todo_list" ? plan.steps : [];
  const current = steps.find((step) => step.status === "running");
  const action = items.findLast(
    ({ item }) =>
      item.runId === child?.runId &&
      item.status === "running" &&
      (item.type === "file_change" ||
        item.type === "web_search" ||
        item.type === "file_search" ||
        item.type === "command_execution"),
  )?.item;
  const last =
    child && !current
      ? items.findLast(
          ({ item }) => item.runId === child.runId && item.type === "assistant_message",
        )?.item
      : undefined;
  const assistant = useAssistantMessageText(last && child ? child.ref : null, last?.id);
  const activity =
    action?.type === "file_change"
      ? gt`Editing files`
      : action?.type === "web_search"
        ? gt`Searching the web`
        : action?.type === "file_search"
          ? gt`Searching files`
          : action?.type === "command_execution"
            ? gt`Running a command`
            : undefined;
  const count = steps.length
    ? steps.filter((s) => s.status === "completed").length + "/" + steps.length
    : undefined;
  if (!live) return { activity, count };
  for (const value of [current?.text, assistant, row.progress]) {
    const line = value?.trim().split("\n", 1)[0]?.replace(/[*#`]/g, "").trim();
    if (line && !/^(working|running|in progress)[.…! ]*$/i.test(line))
      return { progress: line.slice(0, 140), activity, count };
  }
  return { activity, count };
}

/** Role, live state and model, then the current step or latest report. */
export function CrewStatus({ row, brief = false }: { row: Seat; brief?: boolean }) {
  const gt = useGT();
  const roles = useCrewRoleLabels();
  const { progress, activity: liveAction, count } = useDeskProgress(row);
  const activity =
    progress && /\b(testing|verifying|playtesting|checking|verified|tested)\b/i.test(progress)
      ? gt`Checking the build`
      : row.role === "artist"
        ? gt`Creating assets`
        : row.role === "references"
          ? gt`Finding references`
          : row.role === "writer"
            ? gt`Writing`
            : row.role === "gameplay"
              ? gt`Playtesting`
              : gt`Building the game`;
  const state =
    row.attention === "approval"
      ? gt`Needs approval`
      : row.attention === "user_input"
        ? gt`Needs input`
        : row.status === "waiting"
          ? gt`Waiting`
          : row.status === "failed"
            ? gt`Failed`
            : row.status === "pending"
              ? gt`Queued`
              : row.active && row.computer?.sending
                ? gt`Sending the game`
                : row.available
                  ? gt`Available for feedback`
                  : row.status === "running"
                    ? (liveAction ?? activity)
                    : null;
  const line = progress === row.assignment?.trim() ? undefined : progress;
  const hypercook = row.active && row.role === "builder" && row.gameSkills?.includes("hypercook");
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-start text-xs text-muted-foreground">
      <span
        className={cn(
          "wrap-anywhere",
          row.status === "failed" ? "text-destructive" : row.attention && "text-warning-foreground",
        )}
      >
        <strong className="font-semibold">{roles[row.role ?? "builder"]}</strong>
        {[state, count, row.model?.label].map((part) => part && " · " + part)}
        {row.computer && (
          <>
            {" · "}
            <OnComputer name={row.computer.name} />
          </>
        )}
        {hypercook && (
          <span className="ms-1 inline-flex items-center gap-0.5 rounded-md bg-primary/10 px-1.5 py-0.5 align-middle font-semibold text-primary">
            <FlameIcon aria-hidden className="size-3" />
            <T>Hypercook</T>
          </span>
        )}
      </span>
      {row.computer && !row.computer.connected && !row.computer.sending && (
        <span className="wrap-anywhere">
          <T>
            Connect to{" "}
            <Var>
              <ComputerName name={row.computer.name} />
            </Var>{" "}
            to watch
          </T>
        </span>
      )}
      {line ? (
        <span className="line-clamp-2 wrap-anywhere">{line}</span>
      ) : !brief && row.update ? (
        <span
          className={cn(
            "line-clamp-2 wrap-anywhere",
            row.status === "failed" && "text-destructive",
          )}
        >
          <T>Worker update</T> · {row.update}
        </span>
      ) : null}
      {(!brief || row.attention) && (
        <AttachedGuides
          ids={hypercook ? row.gameSkills?.filter((id) => id !== "hypercook") : row.gameSkills}
        />
      )}
    </span>
  );
}

/** Who a worker is and how it is doing, for the hover card on its desk or row. */
export function CrewCard({
  subagent,
  title,
  model,
  threadSelection,
  providers,
  status,
  timing,
}: {
  subagent: OrchestrationV2Subagent;
  title: string;
  model: SeatModel;
  threadSelection: ModelSelection | undefined;
  providers: readonly ServerProvider[] | undefined;
  status: ComponentProps<typeof SubagentTooltipContent>["status"];
  timing: ComponentProps<typeof AgentElapsed>["agent"];
}) {
  const broadcast = useBroadcastMode();
  return (
    <SubagentTooltipContent
      title={title}
      model={subagent.model}
      modelName={model.label}
      providerInstanceId={model.instanceId}
      origin={subagent.origin}
      modelSelection={subagent.origin === "app_owned" ? threadSelection : subagent.modelSelection}
      provider={providers?.find((entry) => entry.instanceId === model.instanceId)}
      providers={broadcast ? undefined : providers}
      driver={model.driver}
      elapsed={<AgentElapsed agent={timing} />}
      status={status}
      result={subagent.result}
      progress={subagent.progress}
    />
  );
}

type RowProps = (row: Seat) => ComponentProps<"button"> | undefined;

function CrewTask({
  row,
  brief,
  rowProps,
}: {
  row: Seat;
  brief: boolean;
  rowProps?: RowProps | undefined;
}) {
  const assignment = row.assignment?.trim().slice(0, 120);
  const press = rowProps?.(row);
  const layout = "flex w-full items-start gap-2 px-2 py-1.5 text-start";
  const content = (
    <>
      {row.model && <CrewLogo model={row.model} className="mt-0.5 size-6" />}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-baseline justify-between gap-2">
          <span className="line-clamp-2 text-sm font-medium wrap-anywhere">{assignment}</span>
          {!brief && row.timing && (
            <span className="shrink-0 text-2xs text-muted-foreground">
              {row.active || !row.updatedAt ? (
                <AgentElapsed agent={row.timing} compact />
              ) : (
                <RelativeTime timestamp={row.updatedAt} />
              )}
            </span>
          )}
        </span>
        <CrewStatus row={row} brief={brief} />
      </span>
    </>
  );
  const element = press ? (
    <button
      type="button"
      {...press}
      className={cn(
        layout,
        "cursor-pointer first:rounded-t-lg last:rounded-b-lg hover:bg-primary/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
      )}
    />
  ) : (
    <span className={layout} />
  );
  return row.card ? (
    <ThreadHoverCardTrigger card={row.card} side="left" render={element}>
      {content}
    </ThreadHoverCardTrigger>
  ) : (
    cloneElement(element, undefined, content)
  );
}

const collapsedDesks = 15;
const collapsedTasks = 5;

// Follow the original assignment even when the lead has moved on to another turn.
function LeadHypercook() {
  const game = use(GameContext);
  const turns = game?.hypercookTurns;
  if (!turns) return null;
  const lead = game.gameRun;
  const current =
    lead && (lead.status === "running" || lead.status === "waiting") && turns.has(lead.id);
  const continuing = game.helpers?.some(
    (task) =>
      task.runId !== null && isOrchestrationV2WorkActive(task.status) && turns.has(task.runId),
  );
  if (!current && !continuing) return null;
  return (
    <span className="mt-1.5 flex items-center gap-1 text-xs font-medium text-primary">
      <BookOpenIcon aria-hidden className="size-3.5 shrink-0" />
      <T>Lead · Hypercook attached</T>
    </span>
  );
}

/** The crew at a glance. Crew studio lists the same tasks with their controls. */
export function CrewWork({
  rows,
  leadBusy,
  brief = false,
  rowProps,
  onMore,
}: {
  rows: readonly Seat[];
  leadBusy: boolean;
  brief?: boolean;
  rowProps?: RowProps | undefined;
  onMore?: (() => void) | undefined;
}) {
  const gt = useGT();
  const tasks = rows.filter(workPriority).toSorted((a, b) => workPriority(a) - workPriority(b));
  const hidden = tasks.length - collapsedTasks;
  return (
    <>
      {leadBusy && (
        <span className="mt-1.5 block text-xs text-muted-foreground">
          <T>Glitchy working</T>
        </span>
      )}
      <LeadHypercook />
      {tasks.length > 0 && (
        <span className="mt-1.5 block w-full divide-y divide-border rounded-lg bg-primary/5 text-xs">
          {tasks.slice(0, collapsedTasks).map((row) => (
            <CrewTask key={row.key} row={row} brief={brief} rowProps={rowProps} />
          ))}
        </span>
      )}
      {hidden > 0 &&
        (onMore ? (
          <button
            type="button"
            onClick={onMore}
            className="cursor-pointer self-start rounded-sm text-xs text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            {gt`View crew studio`} (+{hidden})
          </button>
        ) : (
          <span className="text-xs text-primary">
            {gt`View crew studio`} (+{hidden})
          </span>
        ))}
    </>
  );
}

export function CrewStudio({
  mode,
  helpers,
  starts,
  rows,
  leadBusy,
  leadModel,
}: {
  mode: Mode;
  helpers?: number | undefined;
  rows: readonly Seat[];
  leadBusy: boolean;
  leadModel?: SeatModel | undefined;
  starts: number | undefined;
}) {
  const gt = useGT();
  const active = rows.filter((row) => row.active);
  const effect = useStudioPreference();
  const board = useAssetBoard();
  const game = use(GameContext);
  const play = useGamePlay();
  const quest = useBroadcastMode() ? game?.spectator?.shared : game?.quest;
  const [fullRoom, setFullRoom] = useState(false);
  const desks = Math.max(helpers ?? 0, rows.length) + 1;
  return (
    <div className="mx-auto mb-2 w-full max-w-lg p-1">
      <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
        <strong className="text-primary">
          <T>Crew studio</T>
        </strong>
        <span className="me-auto text-muted-foreground">
          {helpers && starts !== undefined && starts < helpers ? (
            gt`${{ starts }} of ${{ count: helpers }} started`
          ) : rows.length ? (
            <CrewActivity workers={active} />
          ) : (
            gt`Auto`
          )}
        </span>
        <CrewThemeButton />
        {play?.playLast && !play.playing && (
          <Button type="button" size="xs" variant="outline" onClick={play.playLast}>
            <PlayIcon aria-hidden />
            {play.lastLabel}
          </Button>
        )}
        {board && (
          <Button type="button" size="xs" variant="outline" onClick={() => void board()}>
            <GalleryHorizontalEndIcon />
            <T>Assets</T>
          </Button>
        )}
      </div>
      {game?.crewModels && <div className="mb-2 flex">{game.crewModels}</div>}
      {quest && !quest.done && game?.onQuestLog && (
        <button
          type="button"
          onClick={game.onQuestLog}
          className="mb-2 flex w-full cursor-pointer items-start gap-1.5 rounded-md px-1 py-0.5 text-start text-xs hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <FlagIcon className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1 wrap-anywhere">
            <strong className="font-semibold">{quest.phase}</strong> · {quest.objective}
          </span>
          <ArrowUpRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      )}
      <CrewRoom
        mode={mode}
        speech
        helpers={Math.max(helpers ?? 0, rows.length) || undefined}
        maxDesks={fullRoom ? undefined : collapsedDesks}
        rows={rows}
        leadBusy={leadBusy}
        leadModel={leadModel}
        effect={effect}
      />
      {leadBusy && (
        <span className="mt-1.5 block text-xs text-muted-foreground">
          <T>Glitchy working</T>
        </span>
      )}
      <LeadHypercook />
      {desks > collapsedDesks && (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-expanded={fullRoom}
          onClick={() => setFullRoom(!fullRoom)}
        >
          {fullRoom ? (
            <T>Show less</T>
          ) : (
            <>
              <T>Show all</T> (+{desks - collapsedDesks})
            </>
          )}
        </Button>
      )}
      <CrewSamples studio />
      {rows.length === 0 ? (
        <p className="mt-3 text-center text-xs leading-relaxed text-muted-foreground">
          <T>Glitchy is at the center desk. Helpers appear here when a task starts.</T>
        </p>
      ) : null}
    </div>
  );
}
