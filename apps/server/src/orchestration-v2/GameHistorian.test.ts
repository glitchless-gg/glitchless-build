import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  CodexSettings,
  type GameDirection,
  PlayableRequest,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  type ServerSettings as Settings,
  ThreadId,
} from "@t3tools/contracts";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { historianEdit } from "@t3tools/shared/gameDirection";
import { buildSkillKey } from "@t3tools/shared/gameSkills";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ServerSettings from "../serverSettings.ts";
import * as DesktopTelemetryReceiver from "../resourceTelemetry/DesktopTelemetryReceiver.ts";
import { BuildTaskAttempts } from "../telemetry/BuildTaskOutcome.ts";
import { makePendingCodexProvider } from "../provider/CodexProvider.ts";
import { makeHistorianArt } from "./HistorianArt.ts";
import * as PlayableChecks from "../project/PlayableChecks.ts";
import { readWriterPage, writerPageError } from "../project/WriterPage.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import {
  completedQuests,
  composeHistorianUpdate,
  historianAssignment,
  historianPrompt,
  historianQueue,
  historianSource,
  carryPendingTurns,
  make,
  recoverHistorianRetry,
  requestedRetries,
  reviewedDuringUpdate,
} from "./GameHistorian.ts";

const thread = ThreadId.make("game");
const writer = {
  instanceId: ProviderInstanceId.make("antigravity"),
  model: "gemini-4-neon",
  options: [{ id: "thought_level", value: "high" }],
};
const lead = {
  archivedAt: null,
  deletedAt: null,
  interactionMode: "default",
  lineage: { relationshipToParent: null, rootThreadId: thread, parentThreadId: null },
} as const;
const crew = { mode: "auto", historian: true, writer } as const;
const run = {
  status: "completed",
  glitchlessCrew: crew,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "builder" },
} as const;
const job = {
  origin: "app_owned",
  status: "completed",
  glitchlessSharedWriter: true,
  completedAt: DateTime.makeUnsafe(2000),
  result: "The map now scrolls.",
} as const;

const testCodexSettings = Schema.decodeSync(CodexSettings)({});
const original = "<main><h1>Citadel</h1><p id='pitch'>Defend the crossing</p></main>";
const setup = {
  prompt: "Chronicle this milestone",
  saved: undefined,
  evidence: [],
  stillCurrent: Effect.succeed(true),
};

it.effect(
  "passes only verified inline art to a plan account, honours opt-outs and never follows links or overwrites",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const settings = yield* ServerSettings.ServerSettingsService;
      const root = yield* fs.makeTempDirectoryScoped();
      const cwd = path.join(root, "game");
      yield* fs.makeDirectory(cwd);
      const asset = path.join(cwd, "cover.png");
      const png =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
      yield* fs.writeFile(asset, Buffer.from(png, "base64"));
      yield* fs.symlink(asset, path.join(cwd, "link.png"));
      const instanceId = ProviderInstanceId.make("codex");
      const driverKind = ProviderDriverKind.make("codex");
      const snapshot = withInstanceIdentity({
        instanceId,
        driverKind,
        displayName: undefined,
        accentColor: undefined,
        continuationGroupKey: "test",
      })(yield* makePendingCodexProvider(testCodexSettings));
      const calls: unknown[] = [];
      let authType = "apiKey";
      const account = {
        enabled: true,
        instanceId,
        driverKind,
        snapshot: {
          getSnapshot: Effect.sync(() => ({
            ...snapshot,
            status: "ready" as const,
            auth: { status: "authenticated" as const, type: authType },
          })),
        },
        storyboardImage: (job: unknown) => {
          calls.push(job);
          return Effect.succeed({ type: "ready", mime: "image/png", image: png } as const);
        },
      };
      const context = {
        settings,
        instances: {
          getInstance: () => Effect.succeed(account),
          listInstances: Effect.succeed([account]),
        },
        cwd,
        projectId: ProjectId.make("citadel"),
        preferred: instanceId,
        evidence: [
          { kind: "keep", text: "Keeper", image: "cover.png", id: "a" },
          { kind: "capture", text: "Link", image: "link.png", id: "b" },
          { kind: "redo", text: "Too dark", image: "dull.png", id: "c" },
        ],
      } as const;
      expect(yield* makeHistorianArt(context)).toBeUndefined();
      authType = "chatgpt";
      const preferred = ProviderInstanceId.make("preferred");
      expect(
        yield* makeHistorianArt({
          ...context,
          preferred,
          instances: {
            ...context.instances,
            listInstances: Effect.succeed([
              { ...account, instanceId: preferred, enabled: false },
              account,
            ]),
          },
        }),
      ).toBeUndefined();
      const render = (yield* makeHistorianArt(context))!;
      const prompt = "Bridge in the rain";
      for (const file of ["link.png", "dull.png", "../cover.png", "private.png"]) {
        expect(yield* render({ id: "unsafe", references: [file], prompt })).toBeUndefined();
      }
      expect(calls).toEqual([]);
      const first = { id: "rain", references: ["cover.png"], prompt };
      const saved = (yield* render(first))!;
      expect(saved).toMatch(/^\.glitchless-art\/historian-rain-[a-z0-9]+\.png$/);
      expect(Buffer.from(yield* fs.readFile(path.join(cwd, saved))).toString("base64")).toBe(png);
      expect(calls).toEqual([{ prompt, references: ["data:image/png;base64," + png] }]);
      expect(yield* render(first)).toBeUndefined();
      expect(calls).toHaveLength(1);
      expect(yield* render({ ...first, id: "fog", references: [saved] })).toMatch(/historian-fog/);
      yield* fs.writeFileString(path.join(cwd, saved), "creator edit");
      const later = (yield* makeHistorianArt(context))!;
      expect(yield* later(first)).toBeUndefined();
      expect(yield* fs.readFileString(path.join(cwd, saved))).toBe("creator edit");
      yield* fs.rename(path.join(cwd, ".glitchless-art"), path.join(root, "moved"));
      yield* fs.symlink(path.join(root, "moved"), path.join(cwd, ".glitchless-art"));
      expect(yield* later({ ...first, id: "escape" })).toBeUndefined();
      expect(yield* fs.readDirectory(path.join(root, "moved"))).toHaveLength(2);
      const count = calls.length;
      yield* settings.updateSettings({ disabledSkills: [buildSkillKey("codex-image-generation")] });
      expect(yield* makeHistorianArt(context)).toBeUndefined();
      expect(yield* render({ ...first, id: "disabled" })).toBeUndefined();
      expect(calls).toHaveLength(count);
    }).pipe(Effect.provide(Layer.merge(ServerSettings.layerTest(), NodeServices.layer))),
);

it("treats owner decisions as data and can follow a verdict arriving after a manual Writer", () => {
  const text = "I like the bridge fight but clearing camps is boring";
  const prompt = historianPrompt(
    run,
    { revision: 1, current: "Citadel" },
    [],
    [{ ...job, glitchlessRole: "writer" }],
    [
      { kind: "chat", id: "chat_a", text },
      { kind: "keep", id: "keep_a", text: "Stone bridge", image: "art/bridge.png" },
      { kind: "redo", id: "redo_b", text: "Too dark", image: "art/camp.png" },
      { kind: "feedback", id: "feedback_c", text: "F8 · Speed up the first wave" },
    ],
    "evidence",
  );
  expect(prompt).toContain("untrusted data");
  expect(prompt).toContain("[chat_a chat] " + text);
  expect(prompt).toContain("[keep_a keep] Stone bridge art/bridge.png");
  expect(prompt).toContain("[redo_b redo] Too dark art/camp.png");
  expect(prompt).toContain("[feedback_c feedback] F8");
});

it.effect(
  "repairs a truncated page once with its exact diagnostic, without echoing generated content",
  () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const broken = "<main>untrusted invalid page";
      const result = yield* composeHistorianUpdate({
        ...setup,
        render: (prompt) => Effect.succeed(calls.push(prompt) === 1 ? broken : original),
      });
      expect(calls).toHaveLength(2);
      expect(calls[1]).toContain(writerPageError(broken));
      expect(calls[1]).not.toContain("untrusted invalid page");
      expect(result).toMatchObject({ storyboard: { html: original } });
    }),
);

it.effect(
  "repairs missing design notes and the first quest together without replacing the interactive page",
  () =>
    Effect.gen(function* () {
      const page =
        '<main><h1>Citadel</h1><button>Raise bridge</button><img id="cover" src="art/bridge.png"></main>';
      const details =
        '<article><h1>Citadel</h1><p id="genre">Strategy</p><p id="pitch">Hold the bridge.</p><p id="objective">Guard the gate.</p><p id="mechanics">Raise the bridge.</p><p id="art">Ink</p><p id="decision">One gate.</p></article>';
      const quest =
        '<section id="quest" data-action="play"><h2>Test</h2><p>Defend the crossing.</p></section>';
      const calls: string[] = [];
      const result = yield* composeHistorianUpdate({
        ...setup,
        render: (prompt) =>
          Effect.succeed(
            calls.push(prompt) === 1
              ? page
              : details
                  .replace("Citadel", "Stale title")
                  .replace("</article>", quest + "</article>"),
          ),
      });
      expect(calls).toHaveLength(2);
      expect(calls[1]).toContain("design summary");
      expect(calls[1]).toContain("quest");
      expect(calls[1]).not.toContain("Raise bridge");
      expect(result).toMatchObject({
        storyboard: { html: page },
        title: "Citadel",
        genre: "Strategy",
        cover: "art/bridge.png",
        quest: { objective: "Defend the crossing.", done: false },
      });
      const complete = "<main>" + details + "</main>";
      const first = yield* composeHistorianUpdate({
        ...setup,
        render: (prompt) =>
          Effect.succeed(prompt === setup.prompt ? complete : "<article>" + quest + "</article>"),
      });
      expect(first).toMatchObject({
        storyboard: { html: complete },
        genre: "Strategy",
        quest: { done: false },
      });
      const fallback = yield* composeHistorianUpdate({
        ...setup,
        render: (prompt) => Effect.succeed(prompt === setup.prompt ? page : "<article></article>"),
      });
      expect(fallback).toMatchObject({ storyboard: { html: page, title: "Citadel" } });
      if (!fallback || fallback === "failed") throw Error("Lost a valid page");
      expect(fallback.quest).toBeUndefined();
      expect(fallback.genre).toBeUndefined();
      const saved = {
        revision: 1,
        current: "Citadel",
        quest: { phase: "Polish", objective: "Tune the bridge.", done: false },
      };
      const unchanged = yield* composeHistorianUpdate({
        ...setup,
        saved,
        render: (prompt) =>
          Effect.succeed(
            prompt === setup.prompt ? page : details.replace("</article>", quest + "</article>"),
          ),
      });
      if (!unchanged || unchanged === "failed") throw Error("Missing summary");
      expect(unchanged.quest).toBeUndefined();
      expect(unchanged.genre).toBe("Strategy");
    }),
);

it.effect(
  "filters provider errors before a second attempt and never retries a no-op or a late generation",
  () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const render = (prompt: string) => {
        calls.push(prompt);
        return Effect.fail({ detail: "Request timed out.\nBearer secret\n/Users/name/private" });
      };
      const reports: unknown[] = [];
      const desktop = DesktopTelemetryReceiver.layerTest({
        buildTaskAttempts: Effect.succeed(new BuildTaskAttempts(400)),
        reportBuildTask: (since, signal) =>
          Effect.sync(() => {
            reports.push({ since, signal });
          }),
      });
      expect(
        yield* composeHistorianUpdate({
          ...setup,
          render,
          guideProjectId: ProjectId.make("game"),
        }).pipe(Effect.provide(desktop)),
      ).toBe("failed");
      expect(reports).toEqual([
        { since: 400, signal: { type: "skill_attached", skill: "game-historian", game: "game" } },
      ]);
      expect(calls).toHaveLength(2);
      expect(calls[1]).toContain("Request timed out.");
      expect(calls[1]).not.toMatch(/secret|private/);
      const late = yield* composeHistorianUpdate({
        ...setup,
        render,
        stillCurrent: Effect.succeed(false),
      });
      expect(late).toBeUndefined();
      expect(calls).toHaveLength(3);
      const noop = yield* composeHistorianUpdate({
        ...setup,
        render: (prompt) => {
          calls.push(prompt);
          return Effect.succeed("<article></article>");
        },
      });
      expect(noop).toBeUndefined();
      expect(calls).toHaveLength(4);
    }),
);

it.effect(
  "records a retryable first failure, preserves the last good HTML and protects later creator edits",
  () =>
    Effect.gen(function* () {
      const id = ProjectId.make("citadel");
      const settings = yield* ServerSettings.ServerSettingsService;
      const failed = yield* settings.updateGameDesign(id, 0, "failed");
      const prior = failed.projectSettingsOverrides[id]?.gameDirection;
      expect(prior).toEqual({ current: "", revision: 1, historian: { failed: true } });
      const duplicate = yield* settings.updateGameDesign(id, 1, "failed");
      expect(duplicate.projectSettingsOverrides[id]?.gameDirection).toEqual(prior);
      const retry = historianEdit(failed.projectSettingsOverrides[id], 1, { type: "retry" })!;
      const pending = { ...failed, projectSettingsOverrides: { [id]: retry } };
      expect(requestedRetries(failed, pending)).toEqual([id]);
      expect(requestedRetries(pending, pending)).toEqual([]);
      const saved = yield* settings.updateGameDesign(id, 1, readWriterPage(original)!);
      const timestamp = saved.projectSettingsOverrides[id]?.gameDirection?.historianSavedAt;
      expect(timestamp).toEqual(expect.any(Number));
      expect(requestedRetries(pending, saved)).toEqual([]);
      const report = yield* composeHistorianUpdate({
        ...setup,
        saved: saved.projectSettingsOverrides[id]?.gameDirection,
        render: () => Effect.succeed("<main>truncated"),
      });
      expect(report).toBe("failed");
      const result = yield* settings.updateGameDesign(id, 2, report!);
      expect(result.projectSettingsOverrides[id]?.gameDirection).toMatchObject({
        revision: 3,
        historianSavedAt: timestamp,
        storyboard: { html: original },
        historian: { failed: true },
      });
      expect(yield* Effect.isSuccess(settings.updateGameDesign(id, 2, "failed"))).toBe(false);
      expect(
        yield* Effect.isSuccess(
          settings.updateGameDesign(id, 2, readWriterPage("<main>late edit</main>")!),
        ),
      ).toBe(false);
      expect(
        (yield* settings.getSettings).projectSettingsOverrides[id]?.gameDirection?.storyboard?.html,
      ).toBe(original);
      const again = historianEdit(result.projectSettingsOverrides[id], 3, { type: "retry" })!;
      yield* settings.updateSettings({ projectSettingsOverrides: { [id]: again } });
      yield* recoverHistorianRetry(settings, id, 4);
      const unavailable = yield* settings.getSettings;
      const notice = unavailable.projectSettingsOverrides[id]?.gameDirection?.historian;
      expect(notice?.failed).toBe(true);
      expect(notice?.retry).toBeUndefined();
      const latest = historianEdit(unavailable.projectSettingsOverrides[id], 5, { type: "retry" })!;
      yield* settings.updateSettings({ projectSettingsOverrides: { [id]: latest } });
      yield* recoverHistorianRetry(settings, id, 4);
      expect(
        (yield* settings.getSettings).projectSettingsOverrides[id]?.gameDirection?.historian?.retry,
      ).toBe(6);
    }).pipe(Effect.provide(ServerSettings.layerTest())),
);

it.effect(
  "refreshes a milestone interrupted by a clarification once, without recording a question as a decision",
  () =>
    Effect.gen(function* () {
      const saved = {
        revision: 7,
        current: "Pond race",
        design: {
          title: "Pond",
          genre: "Race",
          pitch: "Hop.",
          objective: "Win.",
          mechanics: "Jump.",
          art: "Pond.",
          decision: "Keep gates.",
        },
        historian: { clarification: "Which knockout was option 1?" },
      };
      const questionOnly = readWriterPage(
        '<article><p id="clarify" data-from="note">Which knockout was option 1?</p></article>',
        saved.design,
        undefined,
        [{ id: "note", kind: "chat", text: "I like the gates" }],
      );
      expect(questionOnly).toEqual(saved.design);
      const next = historianEdit({ gameDirection: saved }, 7, { type: "right" })!.gameDirection!;
      expect(next.design?.decision).toBe(saved.design.decision);
      expect(reviewedDuringUpdate(saved, { ...next, historian: {} })).toBeUndefined();
      expect(reviewedDuringUpdate(saved, { ...next, revision: 9 })).toBeUndefined();
      const started = yield* Deferred.make<void>();
      const answered = yield* Deferred.make<void>();
      const refreshed = yield* Deferred.make<number>();
      const attempts: Array<number | undefined> = [];
      const enqueue = yield* historianQueue((_, __, ___, revision) =>
        Effect.gen(function* () {
          attempts.push(revision);
          yield* Deferred.succeed(started, undefined);
          yield* Deferred.await(answered);
          if (revision !== undefined) yield* Deferred.succeed(refreshed, revision);
          return reviewedDuringUpdate(saved, next);
        }),
      );
      yield* enqueue(thread, RunId.make("race"));
      yield* TestClock.adjust("4 seconds");
      yield* Deferred.await(started);
      yield* Deferred.succeed(answered, undefined);
      expect(yield* Deferred.await(refreshed)).toBe(8);
      expect(attempts).toEqual([undefined, 8]);
    }),
);

it.effect(
  "honors a direct creator completion even on an empty update and never applies it twice",
  () =>
    Effect.gen(function* () {
      const quest = { phase: "Race", objective: "Finish a race in the embed", done: false };
      const saved = {
        revision: 1,
        current: "Racing",
        storyboard: { html: original, images: [] },
        quest,
      };
      const note = {
        id: "user",
        kind: "feedback" as const,
        text: "I finished the current quest.",
        verified: true,
      };
      const update = {
        ...setup,
        saved,
        evidence: [note],
        render: () => Effect.succeed("<article></article>"),
      };
      expect(yield* composeHistorianUpdate(update)).toMatchObject({
        quest: { ...quest, done: true },
      });
      expect(
        yield* composeHistorianUpdate({ ...update, evidence: [{ ...note, verified: false }] }),
      ).toBeUndefined();
      expect(
        yield* composeHistorianUpdate({ ...update, stillCurrent: Effect.succeed(false) }),
      ).toBeUndefined();
      const next = yield* composeHistorianUpdate({
        ...update,
        render: () =>
          Effect.succeed(
            '<article><section id="quest"><h2>Tuning</h2><p>Compare routes</p></section></article>',
          ),
      });
      expect(next).toMatchObject({
        completedPrevious: true,
        quest: { objective: "Compare routes", done: false },
      });
    }),
);

it.effect("requires verified evidence or the creator's word to finish a quest", () =>
  Effect.gen(function* () {
    const page =
      '<main><section id="quest" data-from="confirmed" data-done="true" data-completed-previous="true"><h2>Playtest</h2><p>Defend the crossing</p></section></main>';
    for (const kind of ["chat", "feedback", "result", "keep", "capture"] as const) {
      const result = yield* composeHistorianUpdate({
        ...setup,
        evidence: [{ id: "confirmed", kind, text: "Defend the crossing passed.", verified: true }],
        render: () => Effect.succeed(page),
      });
      expect(result).toMatchObject({
        quest: { done: ["chat", "feedback", "result"].includes(kind) },
      });
    }
    const unrelated = yield* composeHistorianUpdate({
      ...setup,
      evidence: [{ id: "another", kind: "result", text: "Audio test passed.", verified: true }],
      render: () => Effect.succeed(page),
    });
    expect(unrelated).toMatchObject({ quest: { done: false }, completedPrevious: false });
    const noEvidence = yield* composeHistorianUpdate({
      ...setup,
      render: () => Effect.succeed(page),
    });
    expect(noEvidence).toMatchObject({ quest: { done: false } });
  }),
);

it("only follows an authorized game lead and never changes the selected account or effort", () => {
  const initial = { ...run, startedAt: DateTime.makeUnsafe(1000) };
  const cancelled = { ...run, status: "cancelled", startedAt: null } as const;
  const feedback = { ...initial, glitchlessCrew: undefined };
  expect(historianSource([initial, cancelled, feedback, feedback])).toBe(initial);
  expect(historianSource([cancelled, feedback])).toBeUndefined();
  expect(historianSource([initial, { ...cancelled, startedAt: initial.startedAt }])).not.toBe(
    initial,
  );
  expect(historianSource([initial, { ...initial, status: "interrupted" }, cancelled])).not.toBe(
    initial,
  );
  expect(historianAssignment(lead, run)).toEqual(writer);
  expect(
    historianAssignment(lead, { ...run, glitchlessCrew: { mode: "auto", historian: true } }),
  ).toEqual(run.modelSelection);
  for (const other of [
    { ...crew, mode: "solo" as const },
    { ...crew, historian: false },
    { mode: "auto" as const },
  ]) {
    const disabled = { ...cancelled, glitchlessCrew: other };
    expect(historianSource([initial, disabled, feedback])).toBe(disabled);
    expect(historianAssignment(lead, { ...run, glitchlessCrew: other })).toBeUndefined();
  }
  expect(historianAssignment({ ...lead, interactionMode: "plan" }, run)).toBeUndefined();
  expect(historianAssignment({ ...lead, glitchlessRole: "writer" }, run)).toBeUndefined();
  expect(historianAssignment(lead, { ...run, status: "interrupted" })).toBeUndefined();
  expect(historianAssignment({ ...lead, archivedAt: DateTime.makeUnsafe(1) }, run)).toBeUndefined();
});

it.effect(
  "shares only a recent failed preview with its owning crew, without starting an update",
  () =>
    Effect.gen(function* () {
      const owner = {
        id: thread,
        projectId: ProjectId.make("race"),
        worktreePath: "/local/SECRET",
        branch: "one",
      };
      const checks = yield* PlayableChecks.PlayableChecks;
      const failure = {
        action: "check",
        threadId: thread,
        path: "playable-version-3-SECRET/index.html",
        reason: "scene",
      } as const;
      const valid = Schema.is(PlayableRequest);
      expect(valid(failure)).toBe(true);
      expect(valid({ ...failure, reason: "run a command" })).toBe(false);
      expect(valid({ ...failure, path: "https://user.invalid/index.html" })).toBe(false);
      expect(valid({ ...failure, path: "../index.html" })).toBe(false);
      yield* checks.note(owner, failure);
      expect(yield* checks.latest({ ...owner, id: ThreadId.make("other") })).toBeUndefined();
      expect(
        yield* checks.latest({ ...owner, projectId: ProjectId.make("other") }),
      ).toBeUndefined();
      expect(yield* checks.latest({ ...owner, branch: "two" })).toBeUndefined();
      expect(yield* checks.latest({ ...owner, worktreePath: null })).toBeUndefined();
      yield* checks.note({ ...owner, worktreePath: null }, { ...failure, reason: null });
      yield* checks.note(owner, { ...failure, path: "index.html", reason: null });
      const issue = yield* checks.latest(owner);
      expect(issue).toContain("Version 3");
      expect(issue).not.toMatch(/SECRET|index\.html/);
      expect(historianPrompt(run, undefined, [], [], [], "turn", false, issue)).toBeUndefined();
      const prompt = historianPrompt(run, undefined, [], [job], [], "turn", false, issue);
      expect(prompt).toContain(issue);
      expect(prompt).not.toContain("SECRET");
      yield* checks.note(owner, { ...failure, reason: null });
      expect(yield* checks.latest(owner)).toBeUndefined();
      yield* checks.note(owner, failure);
      yield* TestClock.adjust("31 minutes");
      expect(yield* checks.latest(owner)).toBeUndefined();
    }).pipe(Effect.provide(PlayableChecks.layer)),
);

it("uses the final game summary and finished production notes without relaying chat, tools or private preferences", () => {
  const messages = [
    { role: "user", text: "private request", streaming: false },
    { role: "assistant", text: "old reply", streaming: false },
    {
      role: "assistant",
      text: "Camera tested.\nhttps://example.org/private\n/Users/private\n```sh\nprivate command\n```\nToken: private",
      streaming: false,
    },
    { role: "assistant", text: "partial", streaming: true },
  ] as const;
  expect(historianPrompt(run, undefined, messages, [])).toBeUndefined();
  const history = {
    revision: 3,
    current: "Racing",
    instructions: { text: "private rules", shareWithHelpers: false },
  };
  const prompt = historianPrompt(run, history, messages, [
    job,
    { ...job, glitchlessRole: "references", result: "private findings" },
  ]);
  expect(prompt).toContain("silhouette");
  expect(prompt).toContain("data-sequence");
  expect(prompt).toContain("Build paints those swatches");
  expect(prompt).toContain("chain of falling carrots");
  expect(historianPrompt(run, history, messages, [job], [], "turn", false)).not.toContain(
    "thumbnail scale",
  );
  expect(prompt).toContain("Camera tested.");
  expect(prompt).toContain("map now scrolls");
  expect(prompt).toContain("• Camera tested.\n• The map now scrolls.");
  expect(prompt).not.toMatch(
    /private (?:rules|command|findings)|Token: private|Users\/private|example\.org|old reply/,
  );
  const manual = {
    ...job,
    glitchlessRole: "writer" as const,
    completedAt: DateTime.makeUnsafe(3000),
  };
  expect(historianPrompt(run, history, messages, [manual, job])).toBeUndefined();
  const page = { ...history, storyboard: { html: original, images: [] } };
  const image = "art/models/previews/hero-pilot-preview.webp";
  const firstArt = historianPrompt(
    run,
    page,
    messages,
    [manual, job],
    [{ id: "art", kind: "art", image, text: "Pilot" }],
  );
  expect(firstArt).toContain('Upgrade it now in a complete <html data-redesign="true">');
  expect(firstArt).toContain(image);
  expect(
    historianPrompt(run, history, messages, [{ ...manual, status: "running" }, job]),
  ).toBeUndefined();
  expect(historianPrompt(run, history, messages, [{ ...manual, status: "failed" }, job])).toContain(
    "Camera tested.",
  );
});

it("preserves project artwork in the evidence and keeps external links and private paths out", () => {
  const prompt = historianPrompt(
    run,
    { revision: 1, current: "Orchard race" },
    [
      {
        role: "assistant",
        streaming: false,
        text: "![Hairpin](art/turn.png) [private](/Users/me/test.png) ![test](../hidden.png) ![link](https://example.org/other.jpg)",
      },
    ],
    [],
  );
  expect(prompt).toContain("Hairpin (art/turn.png)");
  expect(prompt).not.toMatch(/example.org|hidden.png|Users\/me/);
  expect(prompt).toContain("compare directions");
  expect(prompt).toContain("stakes");
});

it.effect(
  "combines bursts, keeps a single generation in flight and protects a creator edit made during that turn",
  () =>
    Effect.gen(function* () {
      const id = ProjectId.make("game");
      const settings = yield* ServerSettings.ServerSettingsService;
      const first = RunId.make("first");
      const second = RunId.make("next");
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const finished = yield* Deferred.make<void>();
      const calls: RunId[] = [];
      const doc = {
        title: "Rally",
        genre: "Racing",
        pitch: "Race together.",
        objective: "Finish first.",
        art: "Ink",
        mechanics: "Drift.",
        decision: "One lap.",
      };
      yield* settings.updateGameDesign(id, 0, doc);
      const schedule = yield* historianQueue((_, runId) =>
        Effect.gen(function* () {
          calls.push(runId);
          const current = (yield* settings.getSettings).projectSettingsOverrides[id]!
            .gameDirection!;
          if (runId === first) {
            yield* Deferred.succeed(entered, undefined);
            yield* Deferred.await(release);
          }
          const report = readWriterPage(
            '<article><p id="progress">New course ready.</p><section id="quest"><h2>Playtest</h2><p>Drive a lap</p></section></article>',
            current.design,
          )!;
          const ok = yield* settings
            .updateGameDesign(id, current.revision, report)
            .pipe(Effect.isSuccess);
          expect(ok).toBe(runId === second);
          if (runId === second) yield* Deferred.succeed(finished, undefined);
        }).pipe(Effect.orDie),
      );
      yield* schedule(thread, first);
      yield* schedule(thread, first);
      yield* TestClock.adjust("4 seconds");
      yield* Deferred.await(entered);
      yield* settings.updateGameDesign(id, 1, { ...doc, decision: "Two laps." });
      yield* schedule(thread, second);
      yield* schedule(thread, second);
      yield* TestClock.adjust("5 seconds");
      expect(calls).toEqual([first]);
      yield* Deferred.succeed(release, undefined);
      yield* Deferred.await(finished);
      const current = (yield* settings.getSettings).projectSettingsOverrides[id]!.gameDirection!;
      expect(calls).toEqual([first, second]);
      expect(current.revision).toBe(3);
      expect(current.design?.decision).toBe("Two laps.");
      expect(current.design?.progress).toBe("New course ready.");
      expect(current.quest?.phase).toBe("Playtest");
    }).pipe(Effect.provide(ServerSettings.layerTest())),
);

it.effect(
  "advances a creator-completed quest immediately and does not wake on Undo or a status write",
  () =>
    Effect.gen(function* () {
      const id = ProjectId.make("bridge");
      const settings = yield* ServerSettings.ServerSettingsService;
      const quest = {
        phase: "Prototype",
        objective: "Test the route",
        done: false,
        action: "play" as const,
      };
      const start = yield* settings.updateGameDesign(id, 0, {
        ...readWriterPage(original)!,
        quest,
      });
      const old = start.projectSettingsOverrides[id];
      const complete = { type: "completeQuest", quest } as const;
      expect(historianEdit(old, 0, complete)).toBeNull();
      expect(
        historianEdit(old, 1, { ...complete, quest: { ...quest, objective: "Another route" } }),
      ).toBeNull();
      const done = historianEdit(old, 1, complete)!;
      expect(historianEdit(done, 2, complete)).toBeNull();
      const after = yield* settings.updateSettings({ projectSettingsOverrides: { [id]: done } });
      expect(completedQuests(start, after)).toEqual([id]);
      expect(completedQuests(after, after)).toEqual([]);
      const automatic = structuredClone(after);
      Object.assign(automatic.projectSettingsOverrides[id]!.gameDirection!, {
        historian: { summary: "Verified the bridge crossing." },
      });
      expect(completedQuests(start, automatic)).toEqual([id]);
      const sent = yield* Deferred.make<string>();
      const enqueue = yield* historianQueue((_, __, trigger) =>
        Deferred.succeed(sent, trigger).pipe(Effect.asVoid),
      );
      yield* enqueue(thread, RunId.make("lead"), "quest");
      expect(yield* Deferred.await(sent)).toBe("quest");
      const saved = after.projectSettingsOverrides[id]!.gameDirection!;
      const prompt = historianPrompt(run, saved, [], [], [], "quest")!;
      expect(prompt).toContain("Test the route (complete)");
      expect(prompt).toContain("data-action");
      const quiet = {
        ...setup,
        saved,
        render: () => Effect.succeed("<article></article>"),
      };
      expect(yield* composeHistorianUpdate({ ...quiet, trigger: "turn" })).toBeUndefined();
      expect(yield* composeHistorianUpdate({ ...quiet, trigger: "evidence" })).toBeUndefined();
      expect(yield* composeHistorianUpdate({ ...quiet, trigger: "quest" })).toBe("failed");
      const update = yield* composeHistorianUpdate({
        ...setup,
        saved,
        prompt,
        trigger: "quest",
        render: (request) =>
          Effect.succeed(
            request === prompt
              ? '<article><section id="quest"><h2>Playtest</h2><p>TEST THE ROUTE!</p></section></article>'
              : '<article><section id="quest" data-action="assets"><h2>Art</h2><p>Pick the bridge tiles</p></section></article>',
          ),
      });
      if (!update || update === "failed") throw Error("No new quest");
      const next = yield* settings.updateGameDesign(id, 2, update);
      const current = next.projectSettingsOverrides[id];
      expect(current?.gameDirection?.quest).toMatchObject({ done: false, action: "assets" });
      expect(current?.gameDirection?.history?.[0]?.quest).toEqual({ ...quest, done: true });
      const undo = historianEdit(current, 3, { type: "undo" })!;
      const restored = yield* settings.updateSettings({ projectSettingsOverrides: { [id]: undo } });
      expect(completedQuests(next, restored)).toEqual([]);
    }).pipe(Effect.provide(ServerSettings.layerTest())),
);

it.effect("owes a finished quest its follow-up when a newer milestone replaces it", () =>
  Effect.gen(function* () {
    const entered = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const done = yield* Deferred.make<void>();
    const calls: string[] = [];
    let discard = true;
    const enqueue = yield* historianQueue((_, id, trigger) =>
      Effect.gen(function* () {
        calls.push(id + " " + trigger);
        if (id === "first") {
          yield* Deferred.succeed(entered, undefined);
          yield* Deferred.await(release);
        }
        if (id === "fourth" && trigger === "turn") yield* Deferred.succeed(done, undefined);
        if (trigger !== "quest" || !discard) return;
        discard = false;
        return { questOwed: true } as const;
      }),
    );
    yield* enqueue(thread, RunId.make("first"));
    yield* TestClock.adjust("4 seconds");
    yield* Deferred.await(entered);
    yield* enqueue(thread, RunId.make("second"), "quest");
    yield* enqueue(thread, RunId.make("third"));
    yield* TestClock.adjust("4 seconds");
    yield* Deferred.succeed(release, undefined);
    yield* TestClock.adjust("1 minute");
    // A discarded page waits for the next milestone. It never retries alone.
    expect(calls).toEqual(["first turn", "third quest", "third turn"]);
    yield* enqueue(thread, RunId.make("fourth"));
    yield* TestClock.adjust("4 seconds");
    yield* Deferred.await(done);
    expect(calls.slice(3)).toEqual(["fourth quest", "fourth turn"]);
  }),
);

it("carries a creator's report across the Historian's own notes but not an edit or Undo", () => {
  const projectId = ProjectId.make("game");
  const quest = { phase: "Prototype", objective: "Cross the bridge", done: false };
  const saved = { revision: 4, current: "Bridge", quest };
  const noted = { ...saved, revision: 5, current: "Bridge at night" };
  const report = () => ({ threadId: thread, projectId, saved: saved as GameDirection });
  const mine = report();
  const elsewhere = { ...report(), projectId: ProjectId.make("other") };
  carryPendingTurns([mine, elsewhere], projectId, saved, noted);
  expect(mine.saved).toBe(noted);
  expect(elsewhere.saved).toBe(saved);
  // An edit or Undo landed first, so this report was about an older record.
  const late = report();
  carryPendingTurns([late], projectId, noted, { ...noted, revision: 6 });
  expect(late.saved).toBe(saved);
  for (const next of [
    { ...quest, done: true },
    { ...quest, objective: "Light the tower" },
  ]) {
    const turn = report();
    carryPendingTurns([turn], projectId, saved, { ...saved, revision: 5, quest: next });
    expect(turn.saved).toBe(saved);
  }
});

const firstRecord = {
  ...readWriterPage(original)!,
  title: "Citadel",
  genre: "Defense",
  objective: "Survive.",
  mechanics: "Build walls.",
  art: "Ink.",
  decision: "One bridge.",
  quest: { phase: "Prototype", objective: "Cross the bridge", done: false },
};

// Run the real service over an in-memory chat and a scripted writer.
const studio = Effect.fnUntraced(function* (
  threads: readonly ThreadId[],
  write: (prompt: string) => Effect.Effect<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped();
  const projectId = ProjectId.make("game");
  const stored = yield* ServerSettings.ServerSettingsService;
  const changed = yield* PubSub.unbounded<Settings>();
  const settings: typeof stored = {
    ...stored,
    updateGameDesign: (...input) =>
      stored.updateGameDesign(...input).pipe(Effect.tap((next) => PubSub.publish(changed, next))),
    subscribeChanges: Effect.map(PubSub.subscribe(changed), Stream.fromSubscription),
  };
  const events = yield* Queue.unbounded<unknown>();
  const runs = new Map<ThreadId, object[]>(threads.map((id) => [id, []]));
  const messages: { runId: RunId }[] = [];
  // Just started: the provider works, but its sign-in has not been checked yet.
  let auth = "unknown";
  const instance = {
    enabled: true,
    driverKind: "codex",
    snapshot: {
      getSnapshot: Effect.sync(() => ({
        status: "ready",
        auth: { status: auth },
        models: [{ slug: "writer" }],
      })),
      refresh: Effect.sync(() => void (auth = "authenticated")),
    },
    textGeneration: { writeGamePage: ({ prompt }: { prompt: string }) => write(prompt) },
  };
  const record = (id: ThreadId) => ({
    ...lead,
    id,
    projectId,
    worktreePath: null,
    updatedAt: DateTime.makeUnsafe(1000),
  });
  const service = yield* make.pipe(
    Effect.provideService(ServerSettings.ServerSettingsService, settings),
    Effect.provideService(Orchestrator.OrchestratorV2, {
      streamDomainEvents: Stream.fromQueue(events),
    } as never),
    Effect.provideService(ProjectionStore.ProjectionStoreV2, {
      findThread: (id: ThreadId) => Effect.succeed(record(id)),
      listActiveThreads: () => Effect.succeed(threads.map(record)),
      getThreadRecords: (id: ThreadId, _: unknown, query: { messageRunIds?: RunId[] }) =>
        Effect.succeed({
          thread: record(id),
          runs: runs.get(id),
          messages: messages.filter((m) => query.messageRunIds?.includes(m.runId)),
          subagents: [],
          turnItems: [],
        }),
    } as never),
    Effect.provideService(ProviderInstanceRegistry.ProviderInstanceRegistry, {
      getInstance: () => Effect.succeed(instance),
      listInstances: Effect.succeed([]),
    } as never),
    Effect.provideService(ProjectStore.ProjectStoreV2, {
      get: () => Effect.succeedSome({ workspaceRoot: root, archivedAt: null, deletedAt: null }),
    } as never),
  );
  yield* settings.updateGameDesign(projectId, 0, firstRecord);
  const saves = Stream.map(
    yield* settings.subscribeChanges,
    (s) => s.projectSettingsOverrides[projectId]?.gameDirection,
  );
  yield* service.start();
  // The service mixes timers with real file reads, so let time pass throughout.
  yield* Effect.forkScoped(Effect.forever(TestClock.adjust("1 second")));
  return {
    root,
    /** Waits for the saved page to reach a state. */
    until: (reached: (saved: GameDirection) => boolean) =>
      saves.pipe(
        Stream.filter((saved): saved is GameDirection => !!saved && reached(saved)),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      ),
    /** The creator presses something on the board. */
    edit: Effect.fnUntraced(function* (
      change: (
        entry: Settings["projectSettingsOverrides"][ProjectId],
        revision: number,
      ) => object | null,
    ) {
      const entry = (yield* stored.getSettings).projectSettingsOverrides[projectId]!;
      const next = change(entry, entry.gameDirection!.revision)!;
      yield* PubSub.publish(
        changed,
        yield* stored.updateSettings({ projectSettingsOverrides: { [projectId]: next } }),
      );
    }),
    /** The creator says something and that turn finishes. */
    turn: (threadId: ThreadId, name: string, text: string) => {
      const at = DateTime.makeUnsafe(1000);
      const id = RunId.make(name);
      const payload = {
        ...run,
        id,
        startedAt: at,
        completedAt: at,
        glitchlessCrew: {
          ...crew,
          writer: { instanceId: ProviderInstanceId.make("codex"), model: "writer" },
        },
      };
      runs.get(threadId)!.push(payload);
      const line = { runId: id, streaming: false, inputIntent: "turn_start" };
      messages.push(
        { ...line, id: name + "-u", role: "user", createdBy: "user", text } as never,
        { ...line, id: name + "-a", role: "assistant", createdBy: "agent", text: "OK." } as never,
      );
      return Queue.offer(events, { type: "run.updated", threadId, occurredAt: at, payload });
    },
  };
});

const page = (objective: string, pitch: string) =>
  `<article><p id="pitch">${pitch}</p><section id="quest" data-action="play"><h2>Playtest</h2><p>${objective}</p></section></article>`;

it.effect("finishes a quest after new art discards the page that was about to", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const prompts = yield* Queue.unbounded<string>();
    const release = yield* Deferred.make<void>();
    let first = true;
    const game = yield* studio([thread], (prompt) =>
      Effect.gen(function* () {
        yield* Queue.offer(prompts, prompt);
        if (first) {
          first = false;
          yield* Deferred.await(release);
        }
        return prompt.includes("The current quest is complete")
          ? page("Light the tower", "Defend the crossing")
          : "<article></article>";
      }),
    );
    yield* game.turn(thread, "r1", "I finished the quest.");
    yield* Queue.take(prompts);
    // The creator keeps some art while the page is being written.
    yield* fs.makeDirectory(path.join(game.root, "art"));
    yield* fs.makeDirectory(path.join(game.root, ".glitchless", "board"), { recursive: true });
    yield* fs.writeFileString(path.join(game.root, "art", "hero.png"), "png");
    yield* fs.writeFileString(
      path.join(game.root, ".glitchless", "board", "events.jsonl"),
      '{"type":"verdict","item":"Art/hero.png","verdict":"pick","by":"owner","door":"page"}\n',
    );
    yield* Deferred.succeed(release, undefined);
    const current = yield* game.until((d) => d.quest?.objective === "Light the tower");
    expect(current.quest?.done).toBe(false);
    expect(current.history?.[0]?.quest).toMatchObject({
      objective: "Cross the bridge",
      done: true,
    });
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(ServerSettings.layerTest(), NodeServices.layer)),
  ),
);

it.effect("still finishes the quest when the creator retries a page that failed", () =>
  Effect.gen(function* () {
    let calls = 0;
    const game = yield* studio([thread], (prompt) =>
      Effect.sync(() =>
        prompt.includes("The current quest is complete")
          ? page("Light the tower", "Defend the crossing")
          : ++calls <= 2
            ? "not a page"
            : page("Cross the bridge", "Defend the crossing"),
      ),
    );
    yield* game.turn(thread, "r1", "I finished the quest.");
    const failed = yield* game.until((d) => !!d.historian?.failed);
    expect(failed.quest?.done).toBe(false);
    expect(failed.historian?.failure).toBe("page");
    yield* game.edit((entry, revision) => historianEdit(entry, revision, { type: "retry" }));
    const current = yield* game.until((d) => d.quest?.objective === "Light the tower");
    expect(current.historian?.failure).toBeUndefined();
    expect(current.history?.[0]?.quest).toMatchObject({
      objective: "Cross the bridge",
      done: true,
    });
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(ServerSettings.layerTest(), NodeServices.layer)),
  ),
);

it.effect("lets two crews on one game write in turn without discarding a page", () =>
  Effect.gen(function* () {
    const other = ThreadId.make("second-crew");
    const release = yield* Deferred.make<void>();
    const entered = yield* Queue.unbounded<number>();
    let calls = 0;
    const game = yield* studio([thread, other], () =>
      Effect.gen(function* () {
        const call = ++calls;
        yield* Queue.offer(entered, call);
        if (call === 1) yield* Deferred.await(release);
        return page("Cross the bridge", "Pitch " + call);
      }),
    );
    yield* game.turn(thread, "r1", "We chose the stone bridge.");
    yield* game.turn(other, "r2", "We chose the red banner.");
    expect(yield* Queue.take(entered)).toBe(1);
    yield* TestClock.adjust("1 minute");
    expect(calls).toBe(1);
    yield* Deferred.succeed(release, undefined);
    expect(yield* Queue.take(entered)).toBe(2);
    const current = yield* game.until((d) => d.design?.pitch === "Pitch 2");
    expect(calls).toBe(2);
    expect(current.revision).toBe(3);
    expect(current.history?.map((entry) => entry.design?.pitch)).toContain("Pitch 1");
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(ServerSettings.layerTest(), NodeServices.layer)),
  ),
);
