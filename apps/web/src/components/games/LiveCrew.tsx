import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { subagentRequest } from "@t3tools/client-runtime/state/threads";
import { isOrchestrationV2WorkActive } from "@t3tools/contracts";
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
import { availableCrew, CrewActivity, CrewWork, CrewRoom } from "./CrewStudio";
import { useStudioPreference } from "./crewThemes";
import { crewSeatModel } from "./crewSeat";
import { GameContext } from "./gameContext";
import { useRemoteHelpers } from "./remoteHelpers";
import { RailTip, railRow } from "./GameLinks";
import { formatCompactPreview, toSubagentElapsedInput } from "../chat/threadSubagentsPanel.logic";
import { subagentDetailPreview } from "@t3tools/client-runtime/state/subagent-display";
import * as DateTime from "effect/DateTime";

export function LiveCrew({ rail = false, models = false }: { rail?: boolean; models?: boolean }) {
  const context = use(GameContext);
  const gt = useGT();
  const m = useMessages();
  const effect = useStudioPreference();
  const [open, setOpen] = useLocalStorage(
    "glitchless-build:crew-card-expanded",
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
  const Panel = context.onStudio ? "button" : "div";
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
    return {
      key: task.id,
      role: crewRole(task) ?? ("builder" as const),
      assignment: task.title,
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
      title: task.title ?? "",
      status: task.status,
      active: index < tasks.length,
      available: index >= tasks.length,
      sortTimeMs: index,
      model: crewSeatModel({
        task: record,
        threadSelection: shell?.modelSelection,
        providers: remote ? providersByEnvironment.get(remote.environmentId) : providers,
        resolve: m,
      }),
      update: record && formatCompactPreview(subagentDetailPreview(record)),
      timing: record && toSubagentElapsedInput(record),
      updatedAt: record && DateTime.formatIso(record.completedAt ?? record.updatedAt),
    };
  });
  const status = tasks.length ? (
    <CrewActivity workers={tasks} />
  ) : leadBusy ? (
    gt`Glitchy working`
  ) : (
    gt`Glitchy idle`
  );
  const expanded = !rail || open;
  // Collapsing never hides a worker that waits on the user.
  const shownRows = expanded ? rows : rows.filter((row) => row.attention);
  const heading = (
    <>
      {rail && <BotIcon aria-hidden />}
      <strong className={rail ? "font-medium" : "text-sm text-primary"}>
        {tasks.length > 1 ? gt`Swarm` : gt`Crew studio`}
      </strong>
      <span className={cn("text-muted-foreground tabular-nums", rail && "ms-auto font-normal")}>
        {status}
      </span>
    </>
  );
  return (
    <>
      {rail && (
        <RailTip
          tip={gt`See who’s working on what. Click to show or hide the crew.`}
          render={
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setOpen(!open)}
              className={cn(railRow, "flex-wrap")}
            />
          }
        >
          {heading}
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 shrink-0 text-muted-foreground", expanded && "rotate-90")}
          />
        </RailTip>
      )}
      {(rail ? expanded || shownRows.length > 0 : tasks.length > 0 || incomplete) && (
        <Panel
          type={context.onStudio ? "button" : undefined}
          aria-label={context.onStudio ? gt`View crew studio` : gt`Crew studio`}
          onClick={context.onStudio}
          className={cn(
            "mb-1 flex w-full items-center gap-2 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-ring",
            context.onStudio && "cursor-pointer hover:bg-primary/10",
            rail ? "flex-col pb-1 text-sm" : "mt-1 bg-primary/5 p-1.5 text-xs",
          )}
        >
          {expanded && (rail || tasks.length > 0) && (
            <div
              aria-hidden
              className={
                rail
                  ? "w-full overflow-hidden rounded-xl max-sm:[&>[data-crew=room]:has(>[data-crew=row]:only-child)]:-mt-5"
                  : "w-48 max-w-[46%] shrink-0"
              }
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
            </div>
          )}
          <span
            role="status"
            className={cn("flex w-full min-w-0 flex-col gap-0.5", rail && "px-1")}
          >
            {!rail && <span className="flex flex-wrap justify-between gap-1">{heading}</span>}
            <CrewWork
              rows={shownRows}
              leadBusy={expanded && leadBusy && tasks.length > 0 && !incomplete}
              brief={!rail}
            />
            {expanded && incomplete && (
              <span className="text-muted-foreground">
                <T>Glitchy working</T>
                {gt` · ${{ started: scheduled }} of ${{ count }} started`}
              </span>
            )}
          </span>
        </Panel>
      )}
      {models && expanded && context.crewModels}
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
