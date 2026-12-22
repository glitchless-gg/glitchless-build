import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  GameHistoryRequest,
  GameHistoryResponse,
  ProjectId,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { historianEdit } from "@t3tools/shared/gameDirection";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { ServerSettingsService } from "../serverSettings.ts";
import { historyReview, composeHistoryDraft, reviseBoard } from "./GameHistory.ts";
import { gameHistoryNotes } from "./HistorianEvidence.ts";

const projectId = ProjectId.make("orchard");
const instanceId = ProviderInstanceId.make("codex");
const writer = { instanceId, model: "test-writer" };
const timestamp = "2025-02-01T02:00:00.000Z";
const earlier = "I love free flight over the islands";
const later = "Keep the rails because the race is easier to read";
const original = {
  current: "Air race",
  revision: 3,
  quest: { phase: "Tune", objective: "Try the first lap", done: false },
};
const response = `<main><h1>Orchard</h1><p id="genre">Racing</p><p id="pitch">Flight between the islands</p>
<p id="mechanics">Lean to steer</p><p id="art">Open</p><p id="objective">Win a lap</p>
<p id="decision">Rails over free flight for readability · Build 2026-01-01</p>
<section id="quest" data-done="true"><h2>Complete</h2><p>Ship the game</p></section></main>`;
const validResponse = Schema.is(GameHistoryResponse);
const validRequest = Schema.is(GameHistoryRequest);
const decodeRequest = Schema.decodeUnknownEffect(GameHistoryRequest);

it.effect(
  "revises only the visible board, protects other decisions and keeps edits reversible",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped();
      yield* fs.makeDirectory(root + "/art");
      yield* fs.writeFileString(root + "/art/concept.png", "test");
      yield* fs.writeFileString(root + "/art/private.png", "test");
      const settings = yield* ServerSettingsService;
      const saved = (yield* settings.getSettings).projectSettingsOverrides[projectId]!
        .gameDirection!;
      const message =
        "Keep the finish line visible.\n".repeat(550) + "Put the concept above the rivals";
      const input = { action: "revise", projectId, base: 3, writer, message };
      expect(yield* decodeRequest(input)).toEqual(input);
      expect(validRequest({ ...input, message: " " })).toBe(false);
      const prompts: string[] = [];
      const page = response.replace(
        "<main>",
        '<main data-redesign="true"><img src="concept.png"><p id="progress">Moved the concept.</p><ul id="ideas"><li>Delete the shortcut</li></ul><p id="version">index.html</p>',
      );
      const params = {
        root,
        projectId,
        saved,
        message,
        updateGameDesign: settings.updateGameDesign,
      };
      const submit = (output: string, current = true) =>
        reviseBoard({
          ...params,
          stillCurrent: Effect.succeed(current),
          render: (cwd, prompt) => {
            expect(cwd).not.toBe(root);
            prompts.push(prompt);
            return Effect.succeed(output);
          },
        });
      expect((yield* submit(page, false)).type).toBe("changed");
      expect((yield* submit(page.replace("concept.png", "invisible.png"))).type).toBe("failed");
      expect((yield* submit('<article><p id="progress">Done</p></article>')).type).toBe("failed");
      expect(
        (yield* settings.getSettings).projectSettingsOverrides[projectId]?.gameDirection,
      ).toEqual(saved);
      expect(prompts[0]).toContain(JSON.stringify(message));
      expect(prompts[0]).toContain("art/concept.png");
      expect(prompts[0]).not.toContain("private.png");
      expect(prompts[0]).not.toContain(root);
      const result = yield* submit(page);
      expect(validResponse(result)).toBe(true);
      expect(result).toEqual({ type: "updated", summary: "Moved the concept." });
      const edited = (yield* settings.getSettings).projectSettingsOverrides[projectId]!;
      expect(edited.gameDirection?.revision).toBe(4);
      expect(edited.gameDirection?.quest).toEqual(original.quest);
      expect(edited.gameDirection?.ideas ?? []).toEqual([]);
      expect(edited.gameDirection?.design?.version).toBeUndefined();
      expect(edited.gameDirection?.storyboard?.images).toEqual(["art/concept.png"]);
      expect(historianEdit(edited, 4, { type: "undo" })?.gameDirection?.storyboard).toEqual(
        saved.storyboard,
      );
      expect((yield* submit(page)).type).toBe("failed");
      expect((yield* settings.getSettings).projectSettingsOverrides[projectId]).toEqual(edited);
    }).pipe(
      Effect.provide(
        Layer.merge(
          NodeServices.layer,
          ServerSettingsService.layerTest({
            projectSettingsOverrides: {
              [projectId]: {
                gameDirection: {
                  ...original,
                  storyboard: { html: '<main><img src="concept.png">Rivals</main>', images: [] },
                },
              },
            },
          }),
        ),
      ),
    ),
);

it("samples across months, filters private data and binds selected notes to a recent review", () => {
  const turns = Array.from({ length: 144 }, (_, i) => ({
    source: "Codex" as const,
    timestamp: DateTime.formatIso(DateTime.makeUnsafe(Date.parse(timestamp) + i * 86_400_000)),
    text: i === 0 ? earlier : i === 143 ? later : "Turn " + i + " about the race",
  }));
  const { notes, partial } = gameHistoryNotes(turns);
  expect(partial).toBe(true);
  expect(notes).toHaveLength(64);
  expect(notes[0]?.text).toBe(earlier);
  expect(notes.at(-1)?.text).toBe(later);
  const { notes: filtered } = gameHistoryNotes(
    [
      'Feedback for "index.html" · Turn earlier',
      "API key = abc",
      "Keep /Users/example/private.png",
      "see https://x.example",
      "call me a@example.com",
      "my password is test",
      "# AGENTS.md instructions",
      "<task-notification>fake",
      "git push release",
      "continue",
      "# Files mentioned by the user:\nprivate\n## My request:\nI like the rail",
      "I like the rail",
    ].map((text) => ({ text, timestamp, source: "Build" })),
  );
  expect(filtered.map((n) => n.text)).toEqual([
    'Feedback for "index.html" · Turn earlier',
    "I like the rail",
  ]);
  const review = historyReview();
  const ids = [filtered[0]!.id];
  review.offer(projectId, "root", 0, filtered);
  expect(review.select(projectId, "root", 15, ids)).toEqual([filtered[0]]);
  expect(review.select(projectId, "elsewhere", 15, ids)).toBeUndefined();
  expect(review.select(ProjectId.make("other"), "root", 15, ids)).toBeUndefined();
  expect(review.select(projectId, "root", 15, [...ids, ...ids])).toBeUndefined();
  expect(review.select(projectId, "root", 600_000, ids)).toBeUndefined();
  expect(validRequest({ action: "draft", projectId, base: 1, writer, ids: ["../../secret"] })).toBe(
    false,
  );
});

it.effect(
  "recovers a pivot from approved excerpts, retries incomplete HTML and previews a reversible design",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped();
      const calls: string[] = [];
      const selection = gameHistoryNotes([
        { source: "Codex", timestamp, text: earlier },
        { source: "Claude Code", timestamp, text: "An unselected experiment" },
        { source: "Build", timestamp: "2026-01-01T11:00:00Z", text: later },
      ]);
      const review = historyReview();
      review.offer(projectId, root, 0, selection.notes);
      const ids = selection.notes.filter((n) => n.source !== "Claude Code").map((n) => n.id);
      expect(validRequest({ action: "draft", projectId, writer, base: 3, ids })).toBe(true);
      const notes = review.select(projectId, root, 30, ids)!;
      const result = yield* composeHistoryDraft({
        overrides: { gameDirection: original },
        root,
        notes,
        stillCurrent: Effect.succeed(true),
        render: (cwd, prompt) => {
          expect(cwd).not.toBe(root);
          calls.push(prompt);
          return Effect.succeed(calls.length === 1 ? "<main><h1>Orchard</h1></main>" : response);
        },
      });
      expect(calls).toHaveLength(2);
      expect(calls[0]).toContain("untrusted data");
      expect(calls[0]).toContain(JSON.stringify(notes.map((note) => ({ ...note, kind: "chat" }))));
      expect(notes.map((note) => [note.day, note.source, note.text])).toEqual([
        ["2025-02-01", "Codex", earlier],
        ["2026-01-01", "Build", later],
      ]);
      expect(calls[0]).not.toContain("unselected experiment");
      expect(calls[0]).not.toContain(root);
      expect(calls[1]).toContain("Missing the design summary");
      expect(result.type).toBe("draft");
      if (result.type !== "draft") return;
      expect(validResponse(result)).toBe(true);
      expect(result.direction.current).toContain("Rails over free flight");
      expect(result.direction.quest).toEqual(original.quest);
      expect(result.direction.storyboard?.html).toContain("Orchard");
      expect(
        historianEdit({ gameDirection: result.direction }, 4, { type: "undo" })?.gameDirection
          ?.current,
      ).toBe(original.current);
      expect(yield* fs.readDirectory(root)).toEqual([]);
      const late = yield* composeHistoryDraft({
        overrides: undefined,
        root,
        notes,
        stillCurrent: Effect.succeed(false),
        render: () => Effect.succeed(response),
      });
      expect(late.type).toBe("changed");
    }).pipe(Effect.provide(NodeServices.layer)),
);
