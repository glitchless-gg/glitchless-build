import { expect, it } from "@effect/vitest";
import { ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { layer, ProjectTrouble, troubleIn } from "./ProjectTrouble.ts";

const game = ProjectId.make("game");
const tool = (toolName: string, status: string, output?: unknown) =>
  troubleIn({ type: "dynamic_tool", toolName, status, output } as never);

it("reads the cause from each shape a connected tool fails in", () => {
  const reason = (output: unknown) => {
    const found = tool("mcp__t3-code__t3_thread_send", "failed", output);
    return found && "failure" in found ? found.failure : undefined;
  };
  const coded = { _tag: "OrchestratorMcpFailure", code: "x", message: 'Outside "the" crew.' };
  for (const output of [
    JSON.stringify(coded),
    { _meta: {}, content: `Error: ${JSON.stringify(coded)}` },
    [{ type: "text", text: 'Outside "the" crew.' }],
    'Error: Outside "the" crew.',
  ])
    expect(reason(output)).toEqual({
      what: "t3-code t3_thread_send",
      reason: 'Outside "the" crew.',
    });
  expect(tool("t3-code.t3_thread_send", "completed")).toEqual({ worked: "t3-code t3_thread_send" });
  // An agent sees and handles its own file reads.
  expect(tool("Read", "failed", "No such file")).toBeUndefined();
});

it.effect("tells the lead about a repeated failure once, and again only when it goes on", () =>
  Effect.gen(function* () {
    const trouble = yield* ProjectTrouble;
    const fail = (file: string) =>
      trouble.failed(game, { what: "board post", reason: `No file at ${file}` });
    yield* fail("art/a1.png");
    yield* fail("art/b2.png");
    expect(yield* trouble.notice(game)).toBeUndefined();
    yield* fail("art/c3.png");
    expect(yield* trouble.notice(ProjectId.make("other"))).toBeUndefined();
    expect(yield* trouble.notice(game)).toContain("board post: failed 3 times the same way");
    yield* fail("art/d4.png");
    expect(yield* trouble.notice(game)).toBeUndefined();
    for (let i = 5; i <= 9; i++) yield* fail(`art/${i}.png`);
    expect(yield* trouble.notice(game)).toContain("failed 9 times");

    // Nobody sees background work fail, so the first failure counts until it works again.
    const update = { what: "page update", reason: "signed out", background: true };
    yield* trouble.failed(game, update);
    yield* trouble.worked(game, update.what);
    expect(yield* trouble.notice(game)).toBeUndefined();
    yield* trouble.failed(game, update);
    expect(yield* trouble.notice(game)).toContain("signed out");
  }).pipe(Effect.provide(layer)),
);
