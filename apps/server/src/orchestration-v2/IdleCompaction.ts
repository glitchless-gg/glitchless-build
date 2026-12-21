import {
  isListedThreadLineage,
  type ModelSelection,
  type OrchestrationV2HistoricalMessage,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { historicalMessage } from "@t3tools/provider-core/server/handoffBudget";
import { COMPACTION_SUGGESTION_MIN_TOKENS } from "@t3tools/shared/claudeCompaction";
import { derivePendingBackgroundWork } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";

// Claude Code's idleCompaction defaults to 200K and won't go below 100K. Below
// that a cold re-read is cheap, so compacting mostly loses context for little
// saving.
const MIN_CONTEXT_TOKENS = COMPACTION_SUGGESTION_MIN_TOKENS;
// Start this long before the cache expires: enough for the session to resume
// and send the compaction while the cache is still warm.
const LEAD_MS = 2 * 60_000;

/** Check the cheap evidence before reading a long transcript. No guessed occupancy. */
export function canReturnWithGameHistory(input: {
  readonly idleMs: number;
  readonly now: DateTime.Utc;
  readonly projection: Pick<
    OrchestrationV2ThreadProjection,
    "thread" | "subagents" | "runtimeRequests" | "contextTransfers" | "providerTurns"
  >;
  readonly providerThread: OrchestrationV2ProviderThread;
  readonly latestRun: OrchestrationV2Run | null;
  readonly modelSelection: ModelSelection;
}): boolean {
  const { providerThread: source, latestRun, modelSelection, projection } = input;
  const { thread } = projection;
  const usage = source.contextUsage;
  if (
    !usage ||
    usage.usedTokens < MIN_CONTEXT_TOKENS ||
    usage.compactsAutomatically ||
    usage.autoCompactThreshold != null ||
    usage.lastCachedInputTokens
  )
    return false;
  // ACP may retain "active" on the provider row after the last turn
  // finishes. Require a completed run, then check for actual pending work.
  if (
    latestRun?.status !== "completed" ||
    latestRun.completedAt === null ||
    DateTime.toEpochMillis(input.now) - DateTime.toEpochMillis(latestRun.completedAt) <
      input.idleMs ||
    latestRun.providerThreadId !== source.id ||
    !modelSelectionsEqual(latestRun.modelSelection, modelSelection) ||
    (source.status !== "idle" && source.status !== "active") ||
    !source.nativeThreadRef?.nativeId ||
    source.appThreadId !== thread.id ||
    source.ownerNodeId !== null ||
    source.providerInstanceId !== modelSelection.instanceId ||
    source.firstRunOrdinal !== 1 ||
    source.lastRunOrdinal !== latestRun.ordinal ||
    thread.activeProviderThreadId !== source.id
  )
    return false;
  // A fork, import, previous handoff or native goal may have context
  // outside these app messages. Never replace one from partial evidence.
  if (
    source.forkedFrom ||
    source.handoffIds.length ||
    source.goal ||
    !thread.glitchlessCrew ||
    thread.glitchlessRole ||
    thread.glitchlessPrototype ||
    thread.lineage.parentThreadId != null ||
    thread.forkedFrom ||
    thread.handoff ||
    thread.historyOrigin === "v1_import" ||
    thread.delegatedFrom
  )
    return false;
  if (
    source.pendingBackgroundTasks?.length ||
    projection.subagents.length ||
    projection.contextTransfers.length ||
    projection.runtimeRequests.some((request) => request.status === "pending") ||
    projection.providerTurns.some(
      (turn) =>
        turn.providerThreadId === source.id &&
        turn.tokenUsage?.promptCacheExpiresAt !== undefined &&
        Date.parse(turn.tokenUsage.promptCacheExpiresAt) > DateTime.toEpochMillis(input.now),
    )
  )
    return false;
  return true;
}

// Keep this query narrow. Large tool bodies are precisely what we want to avoid reading.
export const GAME_RETURN_ITEM_TYPES = [
  "user_message",
  "assistant_message",
  "proposed_plan",
  "user_input_request",
  "todo_list",
  "handoff",
  "compaction",
  "notification",
] as const satisfies ReadonlyArray<OrchestrationV2TurnItem["type"]>;

// Only a response tied to the original question counts. An option value
// can be an opaque key, so carry its actual label and description too.
function answeredQuestions(
  item: Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>,
): string | null {
  const answer = item.questionAnswer;
  if (
    item.status !== "completed" ||
    !answer ||
    answer.requestId !== item.requestId ||
    Object.values(answer.attachmentsByQuestionId).some((files) => files.length) ||
    !item.questions.length ||
    Object.keys(answer.answers).length !== item.questions.length ||
    new Set(item.questions.map((question) => question.id)).size !== item.questions.length
  )
    return null;
  const lines = ["Past questions and creator choices (history only)."];
  for (const question of item.questions) {
    if (
      !Object.hasOwn(answer.answers, question.id) ||
      (answer.questionTextById && answer.questionTextById[question.id] !== question.question)
    )
      return null;
    const value = answer.answers[question.id];
    if (typeof value !== "string" || !value.trim() || question.multiSelect) return null;
    const matches = question.options.filter((option) => (option.value ?? option.label) === value);
    if (matches.length > 1 || (question.options.length && !matches.length)) return null;
    const picked = matches[0];
    lines.push(
      `Question: ${JSON.stringify(question.question)}`,
      `Creator answer: ${JSON.stringify(value)}`,
    );
    if (picked)
      lines.push(
        `Selected option: ${JSON.stringify(picked.label)} (${JSON.stringify(picked.description)})`,
      );
  }
  return lines.join("\n");
}

// Keep provider-authored questions and plans inside historical assistant data.
// Never promote a plan or reinterpret an unselected alternative as user intent.
export function gameHistoricalMessage(
  item: OrchestrationV2TurnItem,
): OrchestrationV2HistoricalMessage | null {
  let text: string | null;
  if (item.type === "user_input_request") {
    text = answeredQuestions(item);
  } else if (item.type === "notification") {
    text =
      `Completed report: ${JSON.stringify(item.summary)}` +
      (item.detail ? `\n${JSON.stringify(item.detail)}` : "");
  } else if (item.type === "todo_list") {
    text = [
      "Plan at that time (history only).",
      ...(item.explanation ? [JSON.stringify(item.explanation)] : []),
      ...item.steps.map((step) => `[${step.status}] ${JSON.stringify(step.text)}`),
    ].join("\n");
  } else {
    return historicalMessage(item);
  }
  if (text === null) return null;
  return {
    role: "assistant",
    text,
    threadId: item.threadId,
    runId: item.runId,
    itemId: item.id,
    providerThreadId: item.providerThreadId,
    status: item.status,
    kind: item.type,
  };
}

/**
 * Keep every conversational turn verbatim. Tool transcripts stay in the
 * thread for on-demand reads. If a creator decision could live outside the
 * text, keep the native session instead of guessing at a summary.
 */
export function gameReturnMessages(
  items: ReadonlyArray<OrchestrationV2TurnItem>,
  runs?: ReadonlyArray<OrchestrationV2Run>,
): ReadonlyArray<OrchestrationV2TurnItem> | null {
  const messages: OrchestrationV2TurnItem[] = [];
  const prompts = new Set<string>();
  const reports = new Set<string>();
  const replies = new Set<string>();
  let latestPlan: Extract<OrchestrationV2TurnItem, { type: "todo_list" }> | undefined;
  for (const item of items) {
    switch (item.type) {
      case "user_message":
        if (
          item.freshContext ||
          item.workflowScript ||
          item.attachments.length > 0 ||
          item.context !== undefined ||
          item.status !== "completed" ||
          item.textOmitted ||
          !item.text.trim() ||
          item.text.trimStart().startsWith("/")
        )
          return null;
        prompts.add(item.messageId);
        messages.push(item);
        break;
      case "assistant_message":
        if (
          item.attachments?.length ||
          item.textOmitted ||
          item.streaming ||
          item.status !== "completed"
        )
          return null;
        if (item.runId && item.text.trim()) replies.add(item.runId);
        messages.push(item);
        break;
      case "proposed_plan":
        if (item.streaming || item.status !== "completed") return null;
        messages.push(item);
        break;
      case "notification":
        // A finished helper can wake the lead without a new creator prompt.
        if (
          item.status !== "completed" ||
          item.outcome !== "completed" ||
          item.detailTruncated ||
          item.runId === null
        )
          return null;
        reports.add(item.runId);
        messages.push(item);
        break;
      case "todo_list":
        if (item.status !== "completed" && item.status !== "running") return null;
        latestPlan = item;
        messages.push(item);
        break;
      case "user_input_request":
        if (!answeredQuestions(item)) return null;
        messages.push(item);
        break;
      case "handoff":
      case "compaction":
        return null;
    }
  }
  if (
    runs?.some(
      (run) =>
        run.status !== "completed" ||
        run.freshContext ||
        run.contextHandoffId ||
        !replies.has(run.id) ||
        (!prompts.has(run.userMessageId) && !reports.has(run.id)),
    )
  )
    return null;
  // Old to-do snapshots may still say "running" after the final plan closed.
  // Keep every snapshot, and never switch away from an open final plan.
  if (
    latestPlan &&
    (latestPlan.status !== "completed" ||
      !latestPlan.steps.length ||
      latestPlan.steps.some((step) => step.status !== "completed"))
  )
    return null;
  return messages[0]?.type === "user_message" &&
    messages.findLast((item) => item.type !== "todo_list")?.type === "assistant_message"
    ? messages
    : null;
}

export type IdleCompactionRecords = Pick<
  OrchestrationV2ThreadProjection,
  | "thread"
  | "runs"
  | "messages"
  | "providerThreads"
  | "providerTurns"
  | "runtimeRequests"
  | "turnItems"
  | "contextTransfers"
>;

/**
 * When an idle Claude thread should compact, or null when it should not. The
 * window ends when the prompt cache of Claude's last request expires (1h on
 * subscriptions, 5m on API keys); compacting after that pays a full uncached
 * read.
 */
export function idleCompactionWindow(
  {
    thread,
    runs,
    messages,
    providerThreads,
    providerTurns,
    runtimeRequests,
    turnItems,
    contextTransfers,
  }: IdleCompactionRecords,
  nowMs: number,
): {
  readonly runId: (typeof runs)[number]["id"];
  readonly startMs: number;
  readonly endMs: number;
} | null {
  if (thread.deletedAt !== null || thread.archivedAt !== null) return null;
  if (thread.settledAt !== null || thread.settledOverride === "settled") return null;
  if (thread.snoozedUntil != null && DateTime.toEpochMillis(thread.snoozedUntil) > nowMs)
    return null;
  if (!isListedThreadLineage(thread.lineage)) return null;
  // A removed or steered queued message leaves a cancelled run that never started.
  const latestRun = runs
    .filter((run) => run.status !== "cancelled" || run.startedAt !== null)
    .reduce<(typeof runs)[number] | null>(
      (latest, run) => (latest === null || run.ordinal > latest.ordinal ? run : latest),
      null,
    );
  if (latestRun?.status !== "completed" || latestRun.completedAt === null) return null;
  const message = messages.find((candidate) => candidate.id === latestRun.userMessageId);
  // Never compact a compaction, so one idle spell compacts at most once.
  if (message === undefined || message.text.trim().toLowerCase() === "/compact") return null;
  if (
    runtimeRequests.some((request) => request.status === "pending") ||
    // A pending merge-back belongs to the user's next message.
    contextTransfers.some(
      (transfer) =>
        transfer.type === "merge_back" &&
        transfer.targetThreadId === thread.id &&
        transfer.status === "pending",
    ) ||
    // Background work reports into the next turn; compaction would swallow it. A delegated
    // child's result arrives later as its own message, so it does not count.
    derivePendingBackgroundWork({
      latestRun,
      runs,
      providerThreads,
      turnItems: turnItems.filter(
        (item) => item.type !== "subagent" || item.origin !== "app_owned",
      ),
      activeProviderThreadId: thread.activeProviderThreadId,
    }).length > 0
  )
    return null;
  const providerThread = providerThreads.find(
    (candidate) => candidate.id === thread.activeProviderThreadId,
  );
  // The thread's current selection receives the /compact, so it must still be this Claude session.
  if (
    providerThread?.driver !== "claudeAgent" ||
    providerThread.id !== latestRun.providerThreadId ||
    providerThread.providerInstanceId !== thread.providerInstanceId ||
    latestRun.providerInstanceId !== thread.providerInstanceId
  )
    return null;
  const usages = providerTurns
    .filter((turn) => turn.providerThreadId === providerThread.id && turn.tokenUsage !== undefined)
    .map((turn) => turn.tokenUsage!)
    .toSorted((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
  if ((usages[0]?.usedTokens ?? 0) < MIN_CONTEXT_TOKENS) return null;
  // A request served fully from cache creates no cache entry and reports no
  // TTL, but it still refreshes the cache. Treat it as unknown and skip.
  const expiresAt = usages[0]?.promptCacheExpiresAt;
  const endMs = expiresAt === undefined ? Number.NaN : Date.parse(expiresAt);
  if (!Number.isFinite(endMs) || nowMs >= endMs) return null;
  return { runId: latestRun.id, startMs: endMs - LEAD_MS, endMs };
}
