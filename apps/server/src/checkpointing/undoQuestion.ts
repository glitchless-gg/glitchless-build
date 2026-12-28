import {
  NodeId,
  type OrchestrationV2DomainEvent,
  RuntimeRequestId,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Digest from "effect/crypto/Digest";
import * as SqlClient from "effect/sql/SqlClient";

import * as EventSink from "../orchestration-v2/EventSink.ts";

/**
 * A question about undo that nobody answered while the tool call could wait. It stays in the chat
 * and its answer arrives as the person's next message, so a late yes still counts.
 */
const ID_PREFIX = "undo-approval:";
const QUESTION = "approve";
const YES = "Yes, go ahead";
const ANSWER_COUNTS_FOR_HOURS = 24;

/** Only a person may answer these: an agent's yes would approve what the agent itself asked for. */
export const isUndoQuestion = (requestId: string) => requestId.startsWith(ID_PREFIX);

const idFor = Effect.fnUntraced(function* (state: string) {
  const digest = yield* (yield* Digest.Digest).digest(
    Digest.sha256,
    new TextEncoder().encode(state),
  );
  return `${ID_PREFIX}${Hex.encode(digest).slice(0, 32)}:`;
});

/** What the person said about exactly `state`, or "waiting" while the question is still open. */
export const answer = Effect.fnUntraced(function* (threadId: ThreadId, state: string) {
  const sql = yield* SqlClient.SqlClient;
  const prefix = yield* idFor(state);
  const since = DateTime.formatIso(
    DateTime.subtract(yield* DateTime.now, { hours: ANSWER_COUNTS_FOR_HOURS }),
  );
  const rows = yield* sql<{ readonly status: string; readonly said: string | null }>`
    SELECT status, json_extract(payload_json, ${`$.answers.${QUESTION}`}) AS said
    FROM orchestration_v2_projection_runtime_requests
    WHERE thread_id = ${threadId} AND substr(runtime_request_id, 1, ${prefix.length}) = ${prefix}
      AND (status = 'pending' OR resolved_at >= ${since})
    ORDER BY created_at DESC LIMIT 1
  `;
  const latest = rows[0];
  if (latest === undefined) return undefined;
  if (latest.status === "pending") return "waiting" as const;
  return latest.status === "resolved" && latest.said === YES ? ("yes" as const) : ("no" as const);
});

export const ask = Effect.fnUntraced(function* (
  threadId: ThreadId,
  state: string,
  question: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const eventSink = yield* EventSink.EventSinkV2;
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const now = yield* DateTime.now;
  const id = `${yield* idFor(state)}${DateTime.toEpochMillis(now).toString(36)}`;
  const requestId = RuntimeRequestId.make(id);
  const nodeId = NodeId.make(`node:${id}`);
  const last = yield* sql<{ readonly ordinal: number | null }>`
    SELECT MAX(ordinal) AS ordinal FROM orchestration_v2_projection_turn_items
    WHERE thread_id = ${threadId}
  `;
  const event = Effect.map(idAllocator.allocate.event({ threadId }), (eventId) => ({
    id: eventId,
    threadId,
    nodeId,
    occurredAt: now,
  }));
  // No run owns the question, so ending the current one does not close it.
  const events: ReadonlyArray<OrchestrationV2DomainEvent> = [
    {
      ...(yield* event),
      type: "node.updated",
      payload: {
        id: nodeId,
        threadId,
        runId: null,
        parentNodeId: null,
        rootNodeId: nodeId,
        kind: "user_input_request",
        status: "waiting",
        countsForRun: false,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: requestId,
        checkpointScopeId: null,
        startedAt: now,
        completedAt: null,
      },
    },
    {
      ...(yield* event),
      type: "runtime-request.updated",
      payload: {
        id: requestId,
        nodeId,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "message" },
        createdAt: now,
        resolvedAt: null,
      },
    },
    {
      ...(yield* event),
      type: "turn-item.updated",
      payload: {
        id: TurnItemId.make(`turn-item:${id}`),
        threadId,
        runId: null,
        nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: (last[0]?.ordinal ?? 0) + 1,
        status: "waiting",
        title: null,
        startedAt: now,
        completedAt: null,
        updatedAt: now,
        type: "user_input_request",
        requestId,
        questions: [
          {
            id: QUESTION,
            header: "Undo",
            question,
            options: [
              { label: YES, description: "Glitchy makes this change." },
              { label: "No, keep undo", description: "Nothing changes." },
            ],
            multiSelect: false,
            allowCustomAnswer: false,
          },
        ],
      },
    },
  ];
  yield* eventSink.write({ events });
});
