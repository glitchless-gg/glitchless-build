import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { subagentRequest } from "@t3tools/client-runtime/state/threads";
import { isOrchestrationV2WorkActive } from "@t3tools/contracts";
import { crewRole } from "@t3tools/shared/glitchlessCrew";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useDescendantSubagentShells } from "~/state/entities";
import { T, useGT } from "gt-react";
import { use } from "react";
import { cn } from "../../lib/utils";
import { ComposerBanner } from "../chat/ComposerBanner";
import { Button } from "../ui/button";
import { availableCrew, CrewActivity, CrewWork, CrewRoom } from "./CrewStudio";
import { useStudioPreference } from "./crewThemes";
import { GameContext } from "./gameContext";

export function LiveCrew({ rail = false }: { rail?: boolean }) {
  const context = use(GameContext);
  const gt = useGT();
  const effect = useStudioPreference();
  const run = context?.gameRun;
  const crew = run?.glitchlessCrew;
  const all = context?.helpers ?? [];
  const tasks = all.filter((t) => isOrchestrationV2WorkActive(t.status));
  const shells = useDescendantSubagentShells(tasks.length ? (context?.threadRef ?? null) : null);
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
    (t) => run && t.runId === run.id && (t.status === "failed" || t.status === "interrupted"),
  );
  if (!rail && !tasks.length && !incomplete && !failures.length) return null;
  const retained = rail ? availableCrew(context.research ?? all) : [];
  const rows = [...tasks, ...retained].map((task, index) => {
    const shell =
      task.childThreadId && !task.remoteChild ? byId.get(task.childThreadId) : undefined;
    return {
      key: task.id,
      role: crewRole(task) ?? ("builder" as const),
      assignment: task.title,
      progress: task.progress,
      attention: shell ? subagentRequest(shell) : null,
      child: shell?.activeRunId
        ? {
            ref: scopeThreadRef(context.game.environmentId, shell.id),
            runId: shell.activeRunId,
          }
        : undefined,
      gameSkills: task.gameSkills,
      title: task.title ?? "",
      status: task.status,
      active: index < tasks.length,
      available: index >= tasks.length,
      sortTimeMs: index,
    };
  });
  const status = tasks.length ? (
    <CrewActivity workers={tasks} />
  ) : leadBusy ? (
    gt`Glitchy working`
  ) : (
    gt`Glitchy idle`
  );
  return (
    <>
      {(rail || tasks.length > 0 || incomplete) && (
        <Panel
          type={context.onStudio ? "button" : undefined}
          aria-label={context.onStudio ? gt`View crew studio` : gt`Crew studio`}
          onClick={context.onStudio}
          className={cn(
            "my-1 flex w-full items-center gap-2 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-ring",
            context.onStudio && "cursor-pointer hover:bg-primary/10",
            rail ? "flex-col py-1 text-sm" : "bg-primary/5 p-1.5 text-xs",
          )}
        >
          {(rail || tasks.length > 0) && (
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
              />
            </div>
          )}
          <span
            role="status"
            className={cn("flex w-full min-w-0 flex-col gap-0.5", rail && "px-1")}
          >
            <span className="flex flex-wrap justify-between gap-1">
              <strong className="text-sm text-primary">
                {tasks.length > 1 ? gt`Swarm` : gt`Crew studio`}
              </strong>
              <span className="text-muted-foreground tabular-nums">{status}</span>
            </span>
            <CrewWork rows={rows} leadBusy={leadBusy && tasks.length > 0 && !incomplete} />
            {incomplete && (
              <span className="text-muted-foreground">
                <T>Glitchy working</T>
                {gt` · ${{ started: scheduled }} of ${{ count }} started`}
              </span>
            )}
          </span>
        </Panel>
      )}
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
