import { expect, it } from "@effect/vitest";
import { GameDirection, ProjectId, RunId, ThreadId, type GameEvidence } from "@t3tools/contracts";
import {
  boardPaths,
  directionContext,
  directionHandoff,
  historianEdit,
  reviseDirection,
} from "@t3tools/shared/gameDirection";
import { productionBrief } from "@t3tools/shared/glitchlessCrew";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { readWriterPage } from "../project/WriterPage.ts";
import * as Settings from "../serverSettings.ts";
import { illustrateRound, illustrationPlan, sameWrittenRecord } from "./HistorianImages.ts";

const decodeRecord = Schema.decodeUnknownEffect(GameDirection);
const projectId = ProjectId.make("crossing");
const threadId = ThreadId.make("thread");
const runId = RunId.make("take");
const evidence: readonly GameEvidence[] = [
  { kind: "chat", id: "talk", text: "I like the bridge fight but clearing camps is boring" },
  { kind: "keep", id: "good", text: "dusk · Take 1 · Strong colors", image: "art/dusk.png" },
  { kind: "redo", id: "bad", text: "valley · Take 1 · Too quiet", image: "art/empty.png" },
  { kind: "feedback", id: "pin", text: "Not yet · Speed up the opening", path: "index.html" },
  { kind: "capture", id: "frame", text: "Bridge vista", image: "captures/bridge.png" },
  { kind: "reference", id: "ref", text: "Dramatic skies" },
];
const first =
  '<html><body><h1>Crossing</h1><p id="pitch">Fight for the bridge.</p><button>Explore</button></body></html>';
const update = `<article><p id="progress">The crossing is playable.</p>
<section id="quest"><h2>Pacing</h2><p>Test the shorter route</p></section>
<section hidden data-round="opening" data-size="minor"><h2>Where should the opening go?</h2>
<i data-from="ref"></i>
<div data-option="bridge" data-state="Chosen" data-from="talk" data-match="bridge fight" data-reason="best" data-art="frame" data-sketch="M0 40L100 45L120 80"><h3>Hold the crossing</h3><p>Fight on the bridge</p><small>Crowding</small></div>
<div data-option="camp" data-state="Rejected" data-from="talk" data-match="clearing camps" data-reason="boring"><h3>Clear camps</h3><p>Fight for gold</p><small>Slow opening</small></div>
<div data-option="direct" data-state="Locked" data-from="unknown"><h3>Short route</h3><p>Head straight in</p><small>Little time to learn</small></div>
<div data-option="dusk" data-from="good"><h3>Dusk</h3><p>Use silhouettes</p><small>Low contrast</small></div>
<div data-option="valley" data-from="bad"><h3>Valley</h3><p>Wait for dawn</p><small>Too slow</small></div></section></article>`;
const page = readWriterPage(first)!;
const report = readWriterPage(update, undefined, page.storyboard, evidence)!;
const seed = Effect.gen(function* () {
  const settings = yield* Settings.ServerSettingsService;
  const project = (s: import("@t3tools/contracts").ServerSettings) =>
    s.projectSettingsOverrides[projectId]!;
  const before = project(yield* settings.updateGameDesign(projectId, 0, page));
  const latest = project(yield* settings.updateGameDesign(projectId, 1, report));
  const saved = latest.gameDirection!;
  return {
    settings,
    project,
    before,
    saved,
    job: { settings, cwd: "/fixture", threadId, runId, projectId, saved, evidence, report },
  };
});

it.effect(
  "publishes the chosen and rejected directions before art, then treats the whole round as a single undo point",
  () =>
    Effect.gen(function* () {
      const { job, settings, project, before, saved } = yield* seed;
      expect(saved.storyboard?.html).toEqual(first);
      expect(saved.quest?.objective).toEqual("Test the shorter route");
      const round = saved.rounds![0]!;
      expect(round.options.map((o) => o.state)).toEqual([
        "Chosen",
        "Rejected",
        "Idea",
        "Chosen",
        "Rejected",
      ]);
      expect(round.options[0]?.reason).toBeUndefined();
      expect(round.options[1]?.reason).toBe("boring");
      expect(round.references).toEqual(["Dramatic skies"]);
      expect(illustrationPlan(round, undefined)).toEqual([]);
      expect(illustrationPlan(round, "minor")).toHaveLength(2);
      expect(illustrationPlan(round, "major")).toHaveLength(5);
      const calls: string[][] = [];
      const prompts: string[] = [];
      yield* illustrateRound({
        ...job,
        render: ({ references, id, prompt }) =>
          Effect.sync(() => {
            calls.push([...references]);
            prompts.push(prompt);
            if (calls.length > 1) throw new Error("second illustration failed");
            return ".glitchless-art/historian-" + id + "-abc.png";
          }),
      });
      // The round is about the bridge, so its capture leads.
      expect(calls[0]).toEqual(["captures/bridge.png", "art/dusk.png"]);
      expect(prompts[0]).toContain("Copy its characters");
      expect(calls[1]?.[0]).toContain("historian-drawn-2-0");
      const current = project(yield* settings.getSettings);
      const final = yield* decodeRecord(current.gameDirection);
      expect(final.revision).toBe(3);
      expect(sameWrittenRecord(saved, final)).toBe(true);
      expect(boardPaths(final)).toContain("art/empty.png");
      expect(final.rounds?.[0]?.images).toHaveLength(4);
      for (const prompt of [
        directionContext(final, "continue")[0]?.text,
        directionHandoff(final)[0]?.text,
        productionBrief("artist", "concept-new", final),
      ]) {
        expect(prompt).toContain("Rejected · Clear camps");
        expect(prompt).toContain("Chosen · Hold the crossing");
        expect(prompt).toContain("art/dusk.png");
        expect(prompt).toContain("art/empty.png");
        expect(prompt).not.toContain("<button>");
      }
      const undo = historianEdit(current, 3, { type: "undo" })!;
      const restored = project(
        yield* settings.updateSettings({ projectSettingsOverrides: { [projectId]: undo } }),
      );
      expect(restored.gameDirection?.storyboard).toEqual(before.gameDirection?.storyboard);
      expect(restored.gameDirection?.rounds).toBeUndefined();
      expect(restored.gameDirection?.quest).toBeUndefined();
      expect(restored.gameDirection?.historian?.undo).toBeUndefined();
    }).pipe(Effect.provide(Settings.layerTest())),
);

it.effect("does not create more art or overwrite a creator edit after a slow first image", () =>
  Effect.gen(function* () {
    const { job, project, settings, saved } = yield* seed;
    let count = 0;
    yield* illustrateRound({
      ...job,
      render: () =>
        Effect.gen(function* () {
          count++;
          const current = project(yield* settings.getSettings);
          const edit = reviseDirection(current, 2, "Play the bridge at noon")!;
          yield* settings.updateSettings({ projectSettingsOverrides: { [projectId]: edit } });
          return ".glitchless-art/historian-stale.png";
        }).pipe(Effect.orDie),
    });
    const latest = project(yield* settings.getSettings).gameDirection!;
    expect(count).toBe(1);
    expect(sameWrittenRecord(saved, latest)).toBe(false);
    expect(latest.current).toBe("Play the bridge at noon");
    expect(boardPaths(latest)).not.toContain(".glitchless-art/historian-stale.png");
    expect(historianEdit({ gameDirection: latest }, 2, { type: "undo" })).toBeNull();
  }).pipe(Effect.provide(Settings.layerTest())),
);

it.effect(
  "applies a host pick, then patches a single option without mutating earlier choices or loading old art",
  () =>
    Effect.gen(function* () {
      const { saved, settings, project } = yield* seed;
      const chosen = historianEdit({ gameDirection: saved }, 2, {
        type: "choose",
        roundId: "opening",
        optionId: "direct",
      })!;
      const record = project(
        yield* settings.updateSettings({ projectSettingsOverrides: { [projectId]: chosen } }),
      ).gameDirection!;
      expect(directionHandoff(record)[0]?.text).toContain("Chosen · Short route");
      const patch = readWriterPage(
        '<article><section hidden data-round="opening"><div data-option="camp"><small>Optional shortcut</small></div></section></article>',
        record.design,
        record.storyboard,
        [],
        record.rounds,
      )!;
      const updated = project(yield* settings.updateGameDesign(projectId, 3, patch)).gameDirection!;
      expect(updated.rounds?.[0]?.options.find((o) => o.id === "direct")?.state).toBe("Chosen");
      expect(updated.rounds?.[0]?.options.find((o) => o.id === "camp")).toMatchObject({
        state: "Rejected",
        reason: "boring",
        risk: "Optional shortcut",
      });
      expect(updated.rounds?.[0]?.options.find((o) => o.id === "dusk")?.state).toBe("Chosen");
      expect(updated.rounds?.[0]?.options.find((o) => o.id === "bridge")?.state).toBe("Idea");
      const another = { ...report, round: { ...report.round!, id: "next", images: [] } };
      const newest = project(
        yield* settings.updateGameDesign(projectId, updated.revision, another),
      ).gameDirection!;
      expect(newest.rounds?.map((r) => r.id)).toEqual(["next", "opening"]);
      expect(boardPaths(newest)).not.toContain("art/dusk.png");
      expect(boardPaths(newest, "opening")).toContain("art/dusk.png");
    }).pipe(Effect.provide(Settings.layerTest())),
);

it("keeps the original options when a follow-up on the same question would create a sixth", () => {
  const slate = report.round!;
  const old = {
    ...slate,
    options: [...slate.options.slice(0, 2), { ...slate.options[2]!, id: "unmentioned" }],
  };
  const sparse = update
    .replace("<small>Low contrast</small>", "")
    .replace("<small>Too slow</small>", "");
  const next = readWriterPage(sparse, undefined, page.storyboard, evidence, [old])!;
  expect(next.round?.options[3]).toMatchObject({ state: "Chosen", reason: "Strong colors" });
  expect(next.round?.options[4]?.risk).toContain("gameplay size");
  expect(
    readWriterPage(
      sparse.replace("<small>Little time to learn</small>", ""),
      undefined,
      page.storyboard,
      evidence,
    ),
  ).toBeNull();
  expect(next.round).toMatchObject({ id: "opening-v2" });
  expect(next.round?.options).toHaveLength(5);
  expect(old.options[2]?.id).toBe("unmentioned");
  expect(
    readWriterPage(update, undefined, page.storyboard, [
      {
        kind: "chat",
        id: "talk",
        text: "I do not want to remove the bridge fight and clearing camps isn't boring.",
      },
    ])
      ?.round?.options.slice(0, 2)
      .map((o) => o.state),
  ).toEqual(["Idea", "Idea"]);
});

it.effect("undo at archive capacity restores the oldest round and its original position", () =>
  Effect.gen(function* () {
    const { settings, project, saved } = yield* seed;
    const rounds = Array.from({ length: 48 }, (_, i) => ({ ...report.round!, id: "history-" + i }));
    yield* settings.updateSettings({
      projectSettingsOverrides: {
        [projectId]: { gameDirection: { ...saved, revision: 3, rounds } },
      },
    });
    const full = project(yield* settings.updateGameDesign(projectId, 3, report));
    const restored = historianEdit(full, 4, { type: "undo" });
    expect(restored?.gameDirection?.rounds?.map((r) => r.id)).toEqual(rounds.map((r) => r.id));
  }).pipe(Effect.provide(Settings.layerTest())),
);
