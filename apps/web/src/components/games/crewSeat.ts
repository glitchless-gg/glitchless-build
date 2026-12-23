import { resolveSubagentMetadata } from "@t3tools/client-runtime/state/subagent-display";
import type { ModelSelection, OrchestrationV2Subagent, ServerProvider } from "@t3tools/contracts";
import type { MessageResolver } from "~/i18n/messages";
import type { SeatModel } from "./CrewScene";

/** A delegated task runs its child thread's model, which can change after the task was assigned. */
export function crewSeatModel(input: {
  readonly task?:
    | Pick<
        OrchestrationV2Subagent,
        "origin" | "model" | "modelSelection" | "providerInstanceId" | "driver"
      >
    | null
    | undefined;
  readonly threadSelection?: ModelSelection | undefined;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly resolve: MessageResolver;
}): SeatModel | undefined {
  const { task } = input;
  const selection =
    task?.origin === "provider_native"
      ? task.modelSelection
      : (input.threadSelection ?? task?.modelSelection);
  const instanceId = selection?.instanceId ?? task?.providerInstanceId;
  if (!instanceId) return undefined;
  const provider = input.providers?.find((entry) => entry.instanceId === instanceId);
  const { modelLabel, modelSlug } = resolveSubagentMetadata(
    { model: task?.model ?? null, modelSelection: selection, provider },
    input.resolve,
  );
  if (modelSlug === null) return undefined;
  return {
    // Short names drop the family ("6 Astra"), which newcomers to a mixed crew can't place.
    label: provider?.models.find((entry) => entry.slug === modelSlug)?.name ?? modelLabel,
    instanceId,
    driver: provider?.driver ?? task?.driver,
    iconUrl: provider?.iconUrl,
  };
}
