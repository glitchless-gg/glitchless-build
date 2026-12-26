import { assert, describe, it } from "@effect/vitest";
import { RuntimeRequestId } from "@t3tools/contracts";

import { Provider, Story, Thread } from "../Story.ts";

describe("Spec: Delegated Completion Delivery", () => {
  const story = Story.make({ name: "delegated-completion" });

  it.effect(
    "wakes an idle parent when an async delegated child finishes and marks delivery delivered",
    () => {
      const parent = Thread.ref("wake-parent");
      const child = Thread.ref("wake-child");
      return story(
        Story.runningTurn(parent, "delegate a review"),
        Story.when(Thread.delegate(parent, "review diff", { as: child, completionWake: "always" })),
        Story.turnStarts(child, /review diff/),

        // Parent finishes its own turn while the child is still running.
        Story.emit(Provider.turnCompleted(parent)),

        // Child produces its answer and completes -> continuation worker automatically wakes parent.
        Story.emit(Provider.assistantMessage(child, "FOUND_BUG_42")),
        Story.emit(Provider.turnCompleted(child)),

        Story.turnStarts(parent, /FOUND_BUG_42/),
        Story.emit(Provider.turnCompleted(parent)),

        Story.runs(parent, ["completed", "completed"]),
        Story.projection(parent, (p) => {
          const task = p.subagents[0];
          assert.isDefined(task);
          assert.equal(task.status, "completed");
          assert.equal(task.completionDelivery?.state, "delivered");
        }),
      );
    },
  );

  it.effect(
    "keeps a second question answerable and delivers all three sibling results once afterward",
    () => {
      const parent = Thread.ref("spend-parent");
      const workers = ["Art", "Research", "Gameplay"].map((name) => ({
        name,
        child: Thread.ref(`spend-${name}`),
      }));
      const spendId = RuntimeRequestId.make("spend");
      const answer = { q1: "Hold paid jobs" };
      return story(
        Story.runningTurn(parent, "Build SkyDrop Royale"),
        Story.emit(Provider.userInputRequest(parent, { id: "scope" })),
        Story.when(Thread.respond(parent, "scope", { answers: { q1: "Three helpers" } })),
        Story.call(Provider.respondToRuntimeRequest, { threadId: parent }),
        Story.succeed(Provider.respondToRuntimeRequest),
        ...workers.flatMap(({ name, child }) => [
          Story.when(Thread.delegate(parent, name, { as: child, completionWake: "always" })),
          ...Story.turnStarts(child),
        ]),
        Story.emit(Provider.userInputRequest(parent, { id: spendId })),
        Story.emit(
          Provider.turnItem(parent, {
            type: "user_input_request",
            id: "ask-spend",
            status: "waiting",
            requestId: spendId,
            questions: [
              {
                id: "q1",
                header: "Spend",
                question: "Approve this Tripo, ElevenLabs, and Suno batch?",
                options: ["Approve all", "Generation only", "Start lean", "Hold paid jobs"].map(
                  (label) => ({ label, description: label }),
                ),
              },
            ],
          }),
        ),
        ...workers.flatMap(({ name, child }) => [
          Story.emit(Provider.assistantMessage(child, `${name}_READY`)),
          Story.emit(Provider.turnCompleted(child)),
        ]),
        Story.runs(parent, ["running", "queued"]),
        Story.projection(parent, (p) => {
          assert.equal(p.runtimeRequests.find((r) => r.id === spendId)?.status, "pending");
          assert.equal(p.turnItems.find((i) => i.id === "ask-spend")?.status, "waiting");
          assert.deepEqual(
            p.runs[0]?.delegatedCompletion?.delivery?.taskIds,
            p.subagents.map((task) => task.id),
          );
        }),
        Story.when(Thread.respond(parent, spendId, { answers: answer })),
        Story.call(Provider.respondToRuntimeRequest, {
          threadId: parent,
          requestId: spendId,
          answers: answer,
        }),
        Story.succeed(Provider.respondToRuntimeRequest),
        Story.emit(Provider.turnCompleted(parent)),
        Story.turnStarts(parent, /Art_READY[\s\S]*Research_READY[\s\S]*Gameplay_READY/),
        Story.emit(Provider.turnCompleted(parent)),
        Story.runs(parent, ["completed", "completed"]),
        Story.projection(parent, (p) => {
          assert.equal(p.runtimeRequests.find((r) => r.id === spendId)?.status, "resolved");
          assert.deepEqual(
            p.subagents.map((task) => task.completionDelivery?.state),
            ["delivered", "delivered", "delivered"],
          );
        }),
      );
    },
  );

  it.effect(
    "batches sibling completions into one queued wake, rewrites on partial ack, and cancels once all are acked",
    () => {
      const parent = Thread.ref("batch-parent");
      const first = Thread.ref("batch-first");
      const second = Thread.ref("batch-second");
      return story(
        Story.runningTurn(parent, "spawn two workers"),
        Story.when(Thread.delegate(parent, "worker one", { as: first, completionWake: "always" })),
        Story.turnStarts(first, /worker one/),

        Story.when(Thread.delegate(parent, "worker two", { as: second, completionWake: "always" })),
        Story.turnStarts(second, /worker two/),

        // A message-backed question leaves the parent free to accept a steer.
        Story.emit(Provider.userInputRequest(parent, { id: "async", responseMode: "message" })),
        // First child finishes while parent is running; provider declines live steer -> queues wake.
        Story.emit(Provider.assistantMessage(first, "RESULT_ONE")),
        Story.emit(Provider.turnCompleted(first)),
        Story.call(Provider.steerTurn, { threadId: parent }),
        Story.fail(Provider.steerTurn, Provider.steerDeclined()),

        // Second child finishes while wake is queued -> batched into the same queued wake.
        Story.emit(Provider.assistantMessage(second, "RESULT_TWO")),
        Story.emit(Provider.turnCompleted(second)),

        Story.runs(parent, ["running", "queued"]),

        // Acknowledging the first child rewrites the queued wake to contain only the second child.
        Story.when(Thread.acknowledgeDelegated(parent, first)),
        Story.projection(parent, (p) => {
          const queuedWake = p.runs.find((r) => r.status === "queued");
          assert.isDefined(queuedWake);
          const wakeMessage = p.messages.find((m) => m.id === queuedWake.userMessageId);
          assert.isDefined(wakeMessage);
          assert.notInclude(wakeMessage.text, "RESULT_ONE");
          assert.include(wakeMessage.text, "RESULT_TWO");
        }),

        // Acknowledging the second child cancels the queued wake completely.
        Story.when(Thread.acknowledgeDelegated(parent, second)),
        Story.runs(parent, ["running", "cancelled"]),
        Story.projection(parent, (p) => {
          assert.isNull(p.runs[0]?.delegatedCompletion?.delivery ?? null);
        }),

        Story.emit(Provider.turnCompleted(parent)),
      );
    },
  );

  it.effect(
    "treats repeated acknowledge and dispose with distinct command IDs as idempotent no-ops and never revives disposed",
    () => {
      const parent = Thread.ref("idempotent-parent");
      const child = Thread.ref("idempotent-child");
      return story(
        Story.runningTurn(parent, "start task"),
        Story.when(Thread.delegate(parent, "child job", { as: child, completionWake: "always" })),
        Story.turnStarts(child, /child job/),
        Story.emit(Provider.turnCompleted(parent)),

        Story.emit(Provider.assistantMessage(child, "DONE_JOB")),
        Story.emit(Provider.turnCompleted(child)),
        Story.turnStarts(parent, /DONE_JOB/),
        Story.emit(Provider.turnCompleted(parent)),

        // Repeated acknowledge stays acknowledged.
        Story.when(Thread.acknowledgeDelegated(parent, child)),
        Story.when(Thread.acknowledgeDelegated(parent, child)),
        Story.projection(parent, (p) => {
          assert.equal(p.subagents[0]?.completionDelivery?.state, "acknowledged");
        }),

        // Repeated dispose stays disposed, and a stale acknowledge after dispose never revives it.
        Story.when(Thread.disposeDelegated(parent, child)),
        Story.when(Thread.disposeDelegated(parent, child)),
        Story.when(Thread.acknowledgeDelegated(parent, child)),
        Story.projection(parent, (p) => {
          assert.equal(p.subagents[0]?.completionDelivery?.state, "disposed");
        }),
      );
    },
  );

  it.effect("firing a finished agent keeps its thread and result, and rehiring undoes it", () => {
    const parent = Thread.ref("fire-parent");
    const child = Thread.ref("fire-child");
    return story(
      Story.runningTurn(parent, "start task"),
      Story.when(Thread.delegate(parent, "child job", { as: child, completionWake: "always" })),
      Story.turnStarts(child, /child job/),
      Story.emit(Provider.turnCompleted(parent)),
      Story.emit(Provider.assistantMessage(child, "DONE_JOB")),
      Story.emit(Provider.turnCompleted(child)),
      Story.turnStarts(parent, /DONE_JOB/),
      Story.emit(Provider.turnCompleted(parent)),
      Story.when(Thread.fireDelegated(parent, child, true)),
      Story.when(Thread.fireDelegated(parent, child, true)),
      Story.projection(parent, (p) => {
        assert.isDefined(p.subagents[0]?.firedAt);
        assert.equal(p.subagents[0]?.status, "completed");
        assert.include(p.subagents[0]?.result ?? "", "DONE_JOB");
      }),
      Story.projection(child, (p) => {
        assert.isNotNull(p.thread.firedAt ?? null);
        assert.isNull(p.thread.archivedAt);
        assert.isNull(p.thread.deletedAt);
      }),
      Story.when(Thread.fireDelegated(parent, child, false)),
      Story.projection(parent, (p) => assert.isUndefined(p.subagents[0]?.firedAt)),
      Story.projection(child, (p) => assert.isNull(p.thread.firedAt ?? null)),
    );
  });

  it.effect.each([
    { action: "interrupting a later turn keeps", options: {}, rows: ["running"] },
    {
      action: "stopping only the lead's later turn keeps",
      options: { holdQueue: true, keepDelegatedTasks: true },
      rows: ["running"],
    },
    {
      action: "Stop on a later turn ends",
      options: { holdQueue: true },
      rows: ["interrupted"],
    },
  ])("[#64706] $action the row of a task an earlier turn delegated", ({ options, rows }) => {
    const stop = rows[0] === "interrupted";
    const key = Object.keys(options).join("-");
    const parent = Thread.ref(`interrupt-later-parent-${key}`);
    const child = Thread.ref(`interrupt-later-child-${key}`);
    return story(
      Story.runningTurn(parent, "delegate a review"),
      Story.when(Thread.delegate(parent, "review diff", { as: child, completionWake: "always" })),
      Story.turnStarts(child, /review diff/),
      Story.emit(Provider.turnCompleted(parent)),
      Story.when(Thread.send(parent, "something else")),
      Story.turnStarts(parent, "something else"),

      Story.when(Thread.interrupt(parent, options)),
      Story.turnInterrupts(parent),
      ...(stop ? [Story.turnInterrupts(child)] : []),
      Story.runs(parent, ["completed", "interrupted"]),
      Story.projection(parent, (p) => {
        assert.deepEqual(
          p.turnItems.flatMap((item) => (item.type === "subagent" ? [item.status] : [])),
          rows,
        );
      }),
      ...(stop
        ? []
        : [
            Story.emit(Provider.assistantMessage(child, "DIFF_REVIEWED")),
            Story.emit(Provider.turnCompleted(child)),
            Story.turnStarts(parent, /DIFF_REVIEWED/),
            Story.emit(Provider.turnCompleted(parent)),
          ]),
    );
  });

  it.effect("stopping only the lead keeps two builders running and delivers their results", () => {
    const parent = Thread.ref("lead-only");
    const first = Thread.ref("first-builder");
    const second = Thread.ref("second-builder");
    return story(
      Story.runningTurn(parent, "Build two versions"),
      Story.when(Thread.delegate(parent, "first version", { as: first, completionWake: "always" })),
      Story.turnStarts(first, /first version/),
      Story.when(
        Thread.delegate(parent, "second version", { as: second, completionWake: "always" }),
      ),
      Story.turnStarts(second, /second version/),
      Story.when(Thread.interrupt(parent, { keepDelegatedTasks: true })),
      Story.turnInterrupts(parent),
      Story.runs(parent, ["interrupted"]),
      Story.runs(first, ["running"]),
      Story.runs(second, ["running"]),
      Story.emit(Provider.assistantMessage(first, "FIRST_READY")),
      Story.emit(Provider.turnCompleted(first)),
      Story.turnStarts(parent, /FIRST_READY/),
      Story.emit(Provider.turnCompleted(parent)),
      Story.emit(Provider.assistantMessage(second, "SECOND_READY")),
      Story.emit(Provider.turnCompleted(second)),
      Story.turnStarts(parent, /SECOND_READY/),
      Story.emit(Provider.turnCompleted(parent)),
      Story.projection(parent, (p) => {
        assert.deepEqual(
          p.subagents.map((task) => task.completionDelivery?.state),
          ["delivered", "delivered"],
        );
      }),
    );
  });

  it.effect(
    "interrupting a completion wake disposes both cohorts and ignores late child results",
    () => {
      const parent = Thread.ref("interrupt-wake-parent");
      const round1 = Thread.ref("interrupt-wake-round1");
      const round2 = Thread.ref("interrupt-wake-round2");
      return story(
        Story.runningTurn(parent, "kick off round 1"),
        Story.when(Thread.delegate(parent, "round 1", { as: round1, completionWake: "always" })),
        Story.turnStarts(round1, /round 1/),
        Story.emit(Provider.turnCompleted(parent)),

        // Round 1 finishes -> wake run starts on parent and delegates round 2.
        Story.emit(Provider.assistantMessage(round1, "ROUND_1_DONE")),
        Story.emit(Provider.turnCompleted(round1)),
        Story.turnStarts(parent, /ROUND_1_DONE/),
        Story.when(Thread.delegate(parent, "round 2", { as: round2, completionWake: "always" })),
        Story.turnStarts(round2, /round 2/),

        // User interrupts the wake run -> both cohorts are stopped and both tasks are disposed.
        Story.when(Thread.interrupt(parent)),
        Story.turnInterrupts(parent),
        Story.projection(parent, (p) => {
          assert.equal(p.runs[0]?.delegatedCompletion?.disposition, "stopped");
          assert.equal(p.runs[1]?.delegatedCompletion?.disposition, "stopped");
          assert.equal(p.subagents[0]?.completionDelivery?.state, "disposed");
          assert.equal(p.subagents[1]?.completionDelivery?.state, "disposed");
        }),

        // Round 2 finishes later -> records result while staying disposed and never wakes parent.
        Story.emit(Provider.assistantMessage(round2, "LATE_ROUND_2")),
        Story.emit(Provider.turnCompleted(round2)),
        Story.runs(parent, ["completed", "interrupted"]),
        Story.projection(parent, (p) => {
          const late = p.subagents[1];
          assert.equal(late?.status, "completed");
          assert.equal(late?.completionDelivery?.state, "disposed");
        }),
      );
    },
  );

  it.effect("waits for a child's self-queued run before settling and waking the parent", () => {
    const parent = Thread.ref("self-queued-parent");
    const child = Thread.ref("self-queued-child");
    return story(
      Story.runningTurn(parent, "delegate multi-step child"),
      Story.when(Thread.delegate(parent, "step 1", { as: child, completionWake: "always" })),
      Story.turnStarts(child, /step 1/),
      Story.emit(Provider.turnCompleted(parent)),

      // Child queues a follow-up on its own thread before finishing step 1.
      Story.when(Thread.queue(child, "step 2")),
      Story.emit(Provider.assistantMessage(child, "INTERMEDIATE_STEP_1")),
      Story.emit(Provider.turnCompleted(child)),

      // Step 2 starts on child; parent's delegated task is still running (not settled on step 1).
      Story.turnStarts(child, "step 2"),
      Story.projection(parent, (p) => {
        assert.notEqual(p.subagents[0]?.status, "completed");
      }),

      // Once step 2 finishes, child settles and wakes parent with step 2's final answer.
      Story.emit(Provider.assistantMessage(child, "FINAL_STEP_2")),
      Story.emit(Provider.turnCompleted(child)),
      Story.turnStarts(parent, /FINAL_STEP_2/),
      Story.emit(Provider.turnCompleted(parent)),
      Story.runs(parent, ["completed", "completed"]),
    );
  });
});
