import { NodeId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import { spectatorCrew } from "./spectatorStats";

const completedAt = DateTime.makeUnsafe(1500);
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
