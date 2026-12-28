import {
  isDelegatedAppThread,
  isOrchestrationV2WorkActive,
  withMessageSenderNote,
  type OrchestrationV2ThreadShell,
  type ModelSelection,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
} from "@t3tools/contracts";
import { projectComposerContextForProvider } from "@t3tools/shared/composerContextReferences";
import { requestsLocalPlaytest } from "@t3tools/shared/gameSkills";
import {
  canMessageCrewAssignment,
  crewActivitySummary,
  gameReplyContext,
  requestsCrewStatus,
} from "@t3tools/shared/glitchlessCrew";
import { attachedVideoGuide, videoMimeType } from "@t3tools/shared/video";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";

const encodeRoutes = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

// These bound the text sent each turn, never the crew. A lead once read a bare
// `limit` here as a cap on workers and stopped hiring.
const LISTED_ACTIVE_HELPERS = 32;
const LISTED_IDLE_HELPERS = 8;

export function canSupplyLeadContext(message: OrchestrationV2ConversationMessage) {
  return (
    message.delegatedCompletion !== undefined ||
    (message.createdBy === "user" &&
      !message.context?.guest &&
      !message.senderThreadId &&
      !message.linkedSender &&
      !message.scheduledTaskId &&
      !message.workflowScript &&
      !message.notification &&
      !message.text.trimStart().startsWith("/"))
  );
}

// A past refusal in a long-running chat isn't evidence about today's helpers.
// Supply a bounded, live address book in provider context only. Never include a
// worker's prompt, title or output. Delivery still rechecks every assignment.
export const crewMessageRoutes = Effect.fn("crewMessageRoutes")(function* (
  projections: Pick<ProjectionStoreV2Shape, "getThreadShell" | "getThreadRecords">,
  message: OrchestrationV2ConversationMessage,
  run: OrchestrationV2Run,
  knownLead?: Pick<OrchestrationV2ThreadShell, "glitchlessCrew" | "lineage" | "delegatedFrom">,
) {
  if (!canSupplyLeadContext(message)) return;
  const lead =
    knownLead ??
    (yield* projections.getThreadShell(message.threadId).pipe(Effect.orElseSucceed(() => null)));
  if (!lead || isDelegatedAppThread(lead)) return;
  const crew = run.glitchlessCrew ?? lead.glitchlessCrew;
  if (!crew || crew.mode === "solo" || lead.glitchlessCrew?.mode === "solo") return;
  const view = yield* projections
    .getThreadRecords(message.threadId, ["subagents"], { crewRecipientsOnly: true })
    .pipe(Effect.orElseSucceed(() => undefined));
  if (!view) return;
  const recipients: Record<string, string | boolean | undefined>[] = [];
  const idle: typeof recipients = [];
  const seen = new Set<string>();
  let working = 0;
  for (const task of view.subagents.toReversed()) {
    const id = task.childThreadId;
    if (!id || task.origin !== "app_owned" || task.remoteChild || seen.has(id)) continue;
    seen.add(id);
    const retained = task.status === "completed" && task.glitchlessKeepAwake;
    if (!retained && !isOrchestrationV2WorkActive(task.status)) continue;
    if (task.cancelledRunId !== undefined) continue;
    if (!retained) working++;
    const list = retained ? idle : recipients;
    if (list.length === (retained ? LISTED_IDLE_HELPERS : LISTED_ACTIVE_HELPERS)) continue;
    const child = yield* projections.getThreadShell(id).pipe(Effect.orElseSucceed(() => null));
    if (!child || !canMessageCrewAssignment(view.thread, crew, child, task)) continue;
    list.push({
      taskId: task.id,
      threadId: id,
      keepAwake: task.glitchlessKeepAwake,
      model: child.modelSelection.model,
      status: task.status,
      role: task.glitchlessRole,
      folder: task.glitchlessFolder,
    });
  }
  // Let the lead distinguish two models on one account before it launches
  // the very first playable. Do not send account settings or model options.
  const target = (pick: ModelSelection | undefined) =>
    pick && { providerInstanceId: pick.instanceId, model: pick.model };
  const hasRoster =
    crew.workers?.length || crew.writer || crew.storyWriter || crew.artist || crew.reviewModel;
  if (hasRoster || recipients.length || idle.length)
    return {
      key: "build_guide_crew_routes",
      text: encodeRoutes({
        ...(hasRoster
          ? {
              selectedModels: {
                buildersInOrder: crew.workers?.slice(0, 50).map(target),
                story: target(crew.storyWriter),
                writer: target(crew.writer),
                artist: target(crew.artist),
                review: target(crew.reviewModel),
              },
            }
          : {}),
        ...(recipients.length || idle.length
          ? {
              tool: "t3_thread_send",
              mode: "auto",
              working,
              note:
                "Build has no limit on helpers working at once. These are contacts, not slots." +
                (working > recipients.length && recipients.length === LISTED_ACTIVE_HELPERS
                  ? " Only the newest are listed. Find the rest with t3_thread_list and includeSubagents."
                  : ""),
            }
          : {}),
        activeRecipients: recipients,
        ...(idle.length ? { idleRecipients: idle } : {}),
      }),
    };
});

// A follow-up can start a new turn or steer a busy one. Supply the same
// evidence on both paths, without persisting a crew count in the chat.
export const providerMessageContext = Effect.fn("providerMessageContext")(function* (
  projections: ProjectionStoreV2Shape,
  message: OrchestrationV2ConversationMessage,
  run: OrchestrationV2Run,
) {
  const creator =
    message.createdBy === "user" && !message.scheduledTaskId && !message.context?.guest;
  const showsVideo =
    !message.text.startsWith("/") &&
    message.attachments.some((item) => item.type === "file" && videoMimeType(item) !== null);
  const text = withMessageSenderNote(
    message,
    projectComposerContextForProvider({
      text: message.text,
      records: message.context?.records ?? [],
      localPlaytest: creator ? message.context?.localPlaytest : undefined,
      askedForPlaytest: requestsLocalPlaytest(message.text),
    }),
  );
  const body = showsVideo ? [text, attachedVideoGuide].filter(Boolean).join("\n\n") : text;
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
