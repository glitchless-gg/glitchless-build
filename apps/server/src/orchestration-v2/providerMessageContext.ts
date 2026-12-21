import {
  withMessageSenderNote,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
} from "@t3tools/contracts";
import { projectComposerContextForProvider } from "@t3tools/shared/composerContextReferences";
import {
  crewActivitySummary,
  gameReplyContext,
  requestsCrewStatus,
} from "@t3tools/shared/glitchlessCrew";
import * as Effect from "effect/Effect";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";

// A follow-up can start a new turn or steer a busy one. Supply the same
// evidence on both paths, without persisting a crew count in the chat.
export const providerMessageContext = Effect.fn("providerMessageContext")(function* (
  projections: ProjectionStoreV2Shape,
  message: OrchestrationV2ConversationMessage,
  run: OrchestrationV2Run,
) {
  const creator =
    message.createdBy === "user" && !message.scheduledTaskId && !message.context?.guest;
  const body = withMessageSenderNote(
    message,
    projectComposerContextForProvider({
      text: message.text,
      records: message.context?.records ?? [],
      localPlaytest: creator ? message.context?.localPlaytest : undefined,
    }),
  );
  if (
    !creator ||
    message.senderThreadId ||
    message.linkedSender ||
    message.workflowScript ||
    message.notification ||
    !requestsCrewStatus(message.text)
  )
    return body;
  const view = yield* projections
    .getThreadRecords(message.threadId, ["subagents"], { omitSettledSubagents: true })
    .pipe(Effect.orElseSucceed(() => undefined));
  if (
    !view ||
    !gameReplyContext(view.thread, message.text, !!run.glitchlessCrew || !!run.gameSkills?.length)
      .length
  )
    return body;
  return body + "\n\n" + crewActivitySummary(view.subagents);
});
