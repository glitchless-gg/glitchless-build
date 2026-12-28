import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { subagentRequest } from "@t3tools/client-runtime/state/threads";
import { isOrchestrationV2WorkActive, type ThreadId } from "@t3tools/contracts";
import { crewRole } from "@t3tools/shared/glitchlessCrew";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useDescendantSubagentShells, useQuietThreadShell } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { T, useGT, useMessages } from "gt-react";
import { use } from "react";
import { BotIcon, ChevronRightIcon } from "lucide-react";
import { cn } from "../../lib/utils";
import { ComposerBanner } from "../chat/ComposerBanner";
import { Button } from "../ui/button";
import { availableCrew, CrewCard, CrewActivity, CrewWork, CrewRoom } from "./CrewStudio";
import { useStudioPreference } from "./crewThemes";
import { crewSeatModel } from "./crewSeat";
import { GameContext } from "./gameContext";
import { useRemoteHelpers } from "./remoteHelpers";
import { RailTip, railRow } from "./GameLinks";
import { AgentElapsed } from "../chat/AgentElapsed";
import { useNavigate } from "@tanstack/react-router";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { openSideThread } from "~/lib/sideChatPane";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatCompactPreview, toSubagentElapsedInput } from "../chat/threadSubagentsPanel.logic";
import {
  formatSubagentDisplayTitle,
  subagentDetailPreview,
} from "@t3tools/client-runtime/state/subagent-display";
import * as DateTime from "effect/DateTime";

export function LiveCrew({ rail = false, models = false }: { rail?: boolean; models?: boolean }) {
  const context = use(GameContext);
  const gt = useGT();
  const m = useMessages();
  const effect = useStudioPreference();
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const [open, setOpen] = useLocalStorage(
    rail ? "glitchless-build:crew-card-expanded" : "glitchless-build:composer-crew-expanded",
    true,
    Schema.Boolean,
  );
  const providersByEnvironment = useEnvironmentProviders();
  const lead = useQuietThreadShell(context?.threadRef ?? null);
  const run = context?.gameRun;
  const crew = run?.glitchlessCrew;
  const all = context?.helpers ?? [];
  const tasks = all.filter((t) => isOrchestrationV2WorkActive(t.status));
  const retained = rail ? availableCrew(context?.research ?? all) : [];
  const shells = useDescendantSubagentShells(
    tasks.length || retained.length ? (context?.threadRef ?? null) : null,
  );
  const remoteHelpers = useRemoteHelpers(
    [...tasks, ...retained].some((task) => task.remoteChild) ? (context?.threadRef ?? null) : null,
  );
  if (!context || (!rail && (!context.onStudio || !run || !crew))) return null;
  const byId = new Map(shells.map((s) => [s.id, s]));
  const mode = tasks.length > 1 ? "swarm" : "auto";
  const leadBusy = !!context.leadBusy;
  const count = crew?.helpers;
  const scheduled = all.filter((t) => t.origin === "app_owned" && t.runId === run?.id).length;
  const incomplete = leadBusy && count != null && count > scheduled;
  // Previous swarms remain available in Studio. Only the current run can
  // raise a notice, and intentionally stopped workers need no follow-up.
  const failures = all.filter(
    (t) =>
      run &&
      t.runId === run.id &&
      !t.firedAt &&
      (t.status === "failed" || t.status === "interrupted"),
  );
  if (!rail && !tasks.length && !incomplete && !failures.length) return null;
  const { environmentId } = context.game;
  const { threadRef, onStudio } = context;
  const providers = providersByEnvironment.get(environmentId);
  const records = new Map(context.research?.map((task) => [task.id, task]));
  const rows = [...tasks, ...retained].map((task, index) => {
    const remote = task.remoteChild;
    const shell = remote
      ? remoteHelpers.shellOf(remote)
      : task.childThreadId
        ? byId.get(task.childThreadId)
        : undefined;
    const record = records.get(task.id);
    const title = formatSubagentDisplayTitle(
      shell?.title.trim() || task.title?.trim() || gt`Subagent`,
    );
    const seatProviders = remote ? providersByEnvironment.get(remote.environmentId) : providers;
    const model = crewSeatModel({
      task: record,
      threadSelection: shell?.modelSelection,
      providers: seatProviders,
      resolve: m,
    });
    const timing = record && toSubagentElapsedInput(record);
    return {
      key: task.id,
      thread: remote ? undefined : (task.childThreadId ?? undefined),
      card: record && timing && model && (
        <CrewCard
          subagent={record}
          title={title}
          model={model}
          threadSelection={shell?.modelSelection}
          providers={seatProviders}
          status={task.status}
          timing={timing}
        />
      ),
      role: crewRole(task) ?? ("builder" as const),
      assignment: title,
      progress: task.progress,
      attention: shell ? subagentRequest(shell) : null,
      child: shell?.activeRunId
        ? {
            ref: scopeThreadRef(remote?.environmentId ?? environmentId, shell.id),
            runId: shell.activeRunId,
          }
        : undefined,
      computer: remote && remoteHelpers.computerOf(remote),
      gameSkills: task.gameSkills,
      title,
      status: task.status,
      active: index < tasks.length,
      available: index >= tasks.length,
      sortTimeMs: index,
      model,
      update: record && formatCompactPreview(subagentDetailPreview(record)),
      timing,
      updatedAt: record && DateTime.formatIso(record.completedAt ?? record.updatedAt),
    };
  });
  // A worker without its own chat here opens in Crew studio.
  const threads = new Map<string, ThreadId | undefined>(rows.map((row) => [row.key, row.thread]));
  const rowProps = (row: { readonly key: string }) => {
    const thread = threads.get(row.key);
    if (!thread || !threadRef) return onStudio && { onClick: onStudio };
    return trigger((intent) =>
      openSideThread({
        threadRef: scopeThreadRef(environmentId, thread),
        panelRef: threadRef,
        intent,
        navigate: (ref) =>
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(ref),
          }),
      }),
    );
  };
  const status = tasks.length ? (
    <CrewActivity workers={tasks} />
  ) : leadBusy ? (
    gt`Glitchy working`
  ) : (
    gt`Glitchy idle`
  );
  // Collapsing never hides a worker that waits on the user.
  const shownRows = open ? rows : rows.filter((row) => row.attention);
  const heading = (
    <>
      {rail && <BotIcon aria-hidden />}
      <strong className={rail ? "font-medium" : "text-sm text-primary"}>
        {tasks.length > 1 ? gt`Swarm` : gt`Crew studio`}
      </strong>
      <span className="ms-auto font-normal text-muted-foreground tabular-nums">{status}</span>
    </>
  );
  const Room = onStudio ? "button" : "div";
  const crewCard = (
    <>
      {(rail || tasks.length > 0 || incomplete) && (
        <RailTip
          side={rail ? "left" : "top"}
          tip={
            !open && tasks.length > 0 ? (
              <span className="flex flex-col gap-1 py-1">
                {rows.slice(0, tasks.length).map((row) => (
                  <span key={row.key} className="flex items-baseline justify-between gap-3">
                    <span className="truncate">{row.title}</span>
                    {row.timing && (
                      <span className="shrink-0 text-muted-foreground tabular-nums">
                        <AgentElapsed agent={row.timing} compact />
                      </span>
                    )}
                  </span>
                ))}
              </span>
            ) : (
              gt`See who’s working on what. Click to show or hide the crew.`
            )
          }
          render={
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className={cn(railRow, "flex-wrap", !rail && "px-1.5 text-xs")}
            />
          }
        >
          {heading}
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 shrink-0 text-muted-foreground", open && "rotate-90")}
          />
        </RailTip>
      )}
      {(shownRows.length > 0 || (open && (rail || incomplete))) && (
        <div
          role="group"
          aria-label={gt`Crew studio`}
          className={cn(
            "flex w-full items-center gap-2 text-left",
            rail ? "mb-1 flex-col pb-1 text-sm" : "p-1.5 pt-0 text-xs",
          )}
        >
          {open && (rail || tasks.length > 0) && (
            <Room
              type={onStudio ? "button" : undefined}
              aria-label={onStudio && gt`View crew studio`}
              aria-hidden={!onStudio}
              onClick={onStudio}
              className={cn(
                onStudio &&
                  "cursor-pointer rounded-xl hover:brightness-110 focus-visible:outline-2 focus-visible:outline-ring",
                rail
                  ? "w-full overflow-hidden rounded-xl max-sm:[&>[data-crew=room]:has(>[data-crew=row]:only-child)]:-mt-5"
                  : "w-48 max-w-[46%] shrink-0",
              )}
            >
              <CrewRoom
                key={run?.id}
                mode={mode}
                speech={rail}
                helpers={rows.length}
                rows={rows}
                maxDesks={10}
                effect={effect}
                leadBusy={leadBusy}
                leadModel={crewSeatModel({
                  threadSelection: lead?.modelSelection,
                  providers,
                  resolve: m,
                })}
              />
            </Room>
          )}
          <span
            role="status"
            className={cn("flex w-full min-w-0 flex-col gap-0.5", rail && "px-1")}
          >
            <CrewWork
              rows={shownRows}
              leadBusy={open && leadBusy && tasks.length > 0 && !incomplete}
              brief={!rail}
              rowProps={rowProps}
              onMore={onStudio}
            />
            {open && incomplete && (
              <span className="text-muted-foreground">
                <T>Glitchy working</T>
                {gt` · ${{ started: scheduled }} of ${{ count }} started`}
              </span>
            )}
          </span>
        </div>
      )}
    </>
  );
  return (
    <>
      {rail ? (
        crewCard
      ) : (
        <div className="mt-1 mb-1 rounded-lg bg-primary/5 empty:hidden">{crewCard}</div>
      )}
      {models && open && context.crewModels}
      {failures.length > 0 && context.onStudio && (
        <HelperNotice
          storageKey={
            "glitchless-build:helper-notice:" +
            JSON.stringify([
              context.game.environmentId,
              context.game.id,
              context.threadRef?.threadId,
            ])
          }
          stamp={JSON.stringify([run?.id, ...failures.map((task) => task.id).sort()])}
          open={context.onStudio}
        />
      )}
    </>
  );
}

function HelperNotice({
  storageKey,
  stamp,
  open,
}: {
  storageKey: string;
  stamp: string;
  open: () => void;
}) {
  const gt = useGT();
  const [seen, dismiss] = useLocalStorage(storageKey, "", Schema.String);
  if (seen === stamp) return null;
  return (
    <div className="flex min-w-0 items-center justify-between gap-1">
      <Button variant="ghost" size="compact" onClick={open}>
        {gt`Check helper results`}
      </Button>
      <ComposerBanner.Dismiss aria-label={gt`Dismiss notice`} onClick={() => dismiss(stamp)} />
    </div>
  );
}
