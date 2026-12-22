import {
  isOrchestrationV2WorkActive,
  isRuntimeModeAbove,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import {
  isDirectCrewChild,
  matchesCrewBuilder,
  workerCeiling,
} from "@t3tools/shared/glitchlessCrew";

// Only a direct, local builder owns a version. Never infer ownership from
// the title, display number, model nickname, or text supplied by the game.
export function feedbackBuilder(
  path: string,
  lead: Pick<
    OrchestrationV2ThreadShell,
    | "id"
    | "projectId"
    | "providerInstanceId"
    | "glitchlessCrew"
    | "runtimeMode"
    | "interactionMode"
    | "lineage"
    | "delegatedFrom"
  >,
  tasks: readonly Pick<
    OrchestrationV2Subagent,
    "glitchlessFolder" | "childThreadId" | "remoteChild" | "origin" | "status" | "cancelledRunId"
  >[],
  children: readonly OrchestrationV2ThreadShell[],
) {
  if (
    !lead.glitchlessCrew ||
    lead.glitchlessCrew.mode === "solo" ||
    lead.interactionMode !== "default" ||
    lead.delegatedFrom ||
    lead.lineage.relationshipToParent === "subagent"
  )
    return;
  const folder = /^(playable-[^/\\]+)\/index\.html$/.exec(path)?.[1];
  if (!folder) return;
  const task = tasks.findLast((item) => item.glitchlessFolder === folder);
  if (
    !task?.childThreadId ||
    task.origin !== "app_owned" ||
    task.remoteChild ||
    task.cancelledRunId ||
    (task.status !== "completed" && !isOrchestrationV2WorkActive(task.status))
  )
    return;
  const child = children.find((entry) => entry.id === task.childThreadId);
  if (
    !child ||
    !isDirectCrewChild(lead, child) ||
    child.pendingRuntimeRequest ||
    child.interactionMode !== "default" ||
    isRuntimeModeAbove(child.runtimeMode, workerCeiling(lead.runtimeMode, true))
  )
    return;
  if (
    child.providerInstanceId !== lead.providerInstanceId &&
    !lead.glitchlessCrew.workers?.some((pick) => matchesCrewBuilder(pick, child.modelSelection))
  )
    return;
  return child;
}
