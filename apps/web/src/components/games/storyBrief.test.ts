import { buildSkillKey, selectGameSkills } from "@t3tools/shared/gameSkills";
import { it, expect } from "vite-plus/test";
import { storySources, submittedSetup, storyEvidence } from "./storyBrief";
import { guidedGameDraft, startGameDraft } from "./gameBrief";

const initial = { role: "user", createdBy: "user", streaming: false } as const;
it("recovers only the guided brief from older projects", () => {
  const lines = [
    "potato bowling",
    "2D · Single player",
    "First move · Roll a russet",
    "Camera · Overhead",
    "Mood · Moonlit clay",
  ];
  const text = startGameDraft("interview", lines.join("\n"), "Godot");
  expect(submittedSetup([{ ...initial, text }])).toEqual(lines);
  expect(submittedSetup([{ ...initial, text: "unrelated user message" }])).toEqual([]);
  expect(submittedSetup([{ ...initial, text, streaming: true, role: "assistant" }])).toEqual([]);
});
it("follows the latest local gameplay image and keeps revisions separate", () => {
  const change = JSON.stringify({
    base: 1,
    current: "Moonlit bowling",
    change: "Pick the moonlit lane",
  });
  const text = [
    "**Moonlight**",
    "![lane](/my game/moonlight.png)",
    "![no](https://outside.example/lane.png)",
    "![no](../secret.png)",
    "![no](/tmp/shot.png)",
    "\x60\x60\x60glitchless-direction",
    change,
    "\x60\x60\x60",
  ].join("\n");
  const message = { ...initial, text, role: "assistant" as const };
  const files = ["moonlight.png", "shot.png", "secret.png", "lane.png"].map((path) => ({
    path,
    kind: "file" as const,
  }));
  const evidence = storyEvidence([message], "/my game", files, {
    current: "Roll a potato",
    revision: 1,
  });
  expect(evidence.latest?.current).toBe("Moonlit bowling");
  expect(evidence.gallery).toEqual([{ path: "moonlight.png", label: "lane" }]);
  expect(evidence.capturedUpdate).toBe("Moonlight");
  expect(
    storyEvidence([message], "/my game", files, { current: "New", revision: 2 }).latest,
  ).toBeUndefined();
  expect(
    storyEvidence([{ ...message, streaming: true }], "/my game", files, undefined).gallery,
  ).toEqual([]);
});

it("keeps an unsubmitted manual idea local even if a provider becomes available", () => {
  const choices = ["a garden", "3D · shared screen"];
  expect(storySources({ choices }, [], "codex").share).toBe(false);
  expect(storySources({ choices, writer: "other" }, [], "codex").share).toBe(false);
  expect(storySources({ choices, writer: "codex" }, [], "codex").share).toBe(true);
  expect(storySources({ choices }, ["a bowling game"], "codex")).toEqual({
    setup: ["a bowling game"],
    share: true,
  });
});

it("reads the guided idea without turning its art instructions into story notes", () => {
  const text = guidedGameDraft("Roll\na potato", "2D · Single player", false, false);
  expect(submittedSetup([{ ...initial, text }])).toEqual(["Roll a potato", "2D · Single player"]);
  expect(text).toContain("No image generation");
  expect(text).not.toContain("clickable question");
});
it("only shows scoped library citations and safe links from finished assistant turns", () => {
  const line = "- [Focal point](https://example.org/press) · `example/castle` · One bright accent.";
  const text = [
    line,
    line,
    line.replace("example.org", "secret@host").replace("castle", "two"),
    line.replace("https://", "file://").replace("castle", "three"),
  ].join("\n");
  const message = { ...initial, text, role: "assistant" as const };
  expect(storyEvidence([message], "/", [], undefined).references).toEqual([
    {
      title: "Focal point",
      url: "https://example.org/press",
      host: "example.org",
      id: "example/castle",
      lesson: "One bright accent.",
    },
  ]);
  expect(
    storyEvidence(
      [
        { ...initial, text },
        { ...message, streaming: true },
      ],
      "/",
      [],
      undefined,
    ).references,
  ).toEqual([]);
});

it("loads the interactive sketch and visual guides directly for a guided idea in any language", () => {
  const skills = (driver: string, art: boolean, disabled: string[] = []) =>
    selectGameSkills({
      text: guidedGameDraft("ボウリング", "2D · Single player", true, art),
      driver,
      disabled,
      project: "new",
      starter: { engine: "undecided", status: "deferred" },
    });
  expect(skills("antigravity", true)).toEqual([
    "first-playable",
    "game-ui-design",
    "glitchless-setup",
    "antigravity-image-generation",
  ]);
  expect(skills("codex", false)).toEqual(["first-playable", "game-ui-design", "glitchless-setup"]);
  expect(skills("codex", true, [buildSkillKey("game-ui-design")])).toEqual([
    "first-playable",
    "glitchless-setup",
    "codex-image-generation",
  ]);
});

it("keeps completed Researcher links distinct from library saves and skips unsafe sources", () => {
  const result =
    "- [Range](https://example.org/td) · `link` · Show range before spending.\n- [Cost](https://example.org/price) · `peer/build` · Keep the cost near the button.";
  const task = { glitchlessResearcher: true, status: "completed" as const, result };
  const items = storyEvidence([], "/", [], undefined, [
    task,
    task,
    { ...task, status: "running", result: result.replaceAll("peer", "other") },
    { ...task, result: result.replaceAll("https://", "file://").replaceAll("peer", "bad") },
  ]);
  expect(items.references.map((r) => r.id)).toEqual(["link", "peer/build"]);
  expect(items.latest).toBeUndefined();
});
