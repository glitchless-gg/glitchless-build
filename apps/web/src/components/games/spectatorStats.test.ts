import { NodeId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import { sessionStats, spectatorCrew } from "./spectatorStats";

const completedAt = DateTime.makeUnsafe(1500);
const earlier = DateTime.makeUnsafe(999);
const turnTokenUsage = {
  usageStatus: "complete",
  usageScope: "main_agent",
  hasSubagents: false,
  inputTokens: 200,
  outputTokens: 90,
  reasoningTokens: 18,
  cachedInputTokens: 140,
  cacheCreationTokens: 10,
} as const;
const turn = { model: "priced", completedAt, turnTokenUsage };
const builder = {
  origin: "app_owned",
  completedAt,
  id: NodeId.make("builder"),
  status: "completed",
  glitchlessFolder: "playable-caves-abc123",
} as const;

it("keeps Glitchy in the first slot, favors active jobs, and drops every private field", () => {
  const note = {
    ...builder,
    title: "secret",
    prompt: "/Users/private",
    status: "running" as const,
  };
  const active = {
    thread: "secret",
    turns: [],
    lead: "waiting" as const,
    jobs: [
      builder,
      { ...note, glitchlessRole: "artist" as const },
      { ...note, glitchlessRole: "gameplay" as const, status: "waiting" as const },
      { ...note, glitchlessWriterBase: 0 },
      { ...note, glitchlessResearcher: true },
      note,
    ],
  };
  expect(spectatorCrew(active, 1000)).toEqual([
    { role: "lead", state: "waiting" },
    { role: "artist", state: "working" },
    { role: "gameplay", state: "waiting" },
    { role: "writer", state: "working" },
    { role: "references", state: "working" },
  ]);
  expect(spectatorCrew({ ...active, jobs: [builder] }, 1000)[1]).toEqual({
    role: "builder",
    state: "done",
  });
  expect(spectatorCrew({ ...active, jobs: [builder] }, 2000)).toHaveLength(1);
});

it("counts only completed builder jobs and reported turns in the live session", () => {
  expect(
    sessionStats(
      {
        thread: "thread",
        turns: [
          turn,
          turn,
          { ...turn, completedAt: earlier },
          { ...turn, completedAt: null },
          { ...turn, turnTokenUsage: { ...turnTokenUsage, localCommand: true } },
          { ...turn, promptDropped: true },
        ],
        jobs: [
          builder,
          builder,
          {
            ...builder,
            id: NodeId.make("main"),
            glitchlessSharedWriter: true,
            glitchlessFolder: undefined,
          },
          { ...builder, id: NodeId.make("old"), completedAt: earlier },
          { ...builder, id: NodeId.make("failed"), status: "failed" },
          { ...builder, id: NodeId.make("helper"), origin: "provider_native" },
          { ...builder, id: NodeId.make("artist"), glitchlessFolder: "concept-paints-xyz987" },
          { ...builder, id: NodeId.make("writer"), glitchlessRole: "writer" },
          { ...builder, id: NodeId.make("review"), glitchlessRole: "gameplay" },
        ],
      },
      1000,
      61999,
    ),
  ).toEqual({
    builds: 2,
    tokens: 580,
    elapsedSeconds: 60,
    pricing: [
      {
        model: "priced",
        calls: 2,
        totals: {
          uncachedInputTokens: 100,
          cachedInputTokens: 280,
          cacheCreationTokens: 20,
          outputTokens: 180,
          reasoningTokens: 36,
        },
      },
    ],
  });
});

it("omits pricing if a model is mixed or unknown or usage is incomplete", () => {
  const activity = { jobs: [], thread: "thread" };
  for (const uncertain of [
    { completedAt, turnTokenUsage },
    { ...turn, turnTokenUsage: { ...turnTokenUsage, models: ["a", "b"] } },
    { ...turn, turnTokenUsage: { ...turnTokenUsage, usageStatus: "partial" as const } },
    { completedAt },
  ]) {
    const totals = sessionStats({ ...activity, turns: [turn, uncertain] }, 1000, 9000);
    expect(totals.tokens).toBeGreaterThanOrEqual(290);
    expect(totals).not.toHaveProperty("pricing");
  }
  expect(
    sessionStats(
      {
        ...activity,
        turns: [
          {
            ...turn,
            turnTokenUsage: { ...turnTokenUsage, otherUsage: { inputTokens: 12, outputTokens: 6 } },
          },
        ],
      },
      1000,
      9000,
    ),
  ).toEqual({ elapsedSeconds: 8, builds: 0, tokens: 308 });
  expect(sessionStats({ ...activity, turns: [] }, 1000, 800)).toEqual({
    elapsedSeconds: 0,
    builds: 0,
  });
});
