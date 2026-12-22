import {
  BUILD_USAGE_LOCAL_TOOLS,
  BUILD_USAGE_REFERENCE_TOOLS,
  BUILD_USAGE_SKILLS,
  BUILD_USAGE_STUDIO_TOOLS,
  BUILD_USAGE_TOOLS,
  ProviderDriverKind,
  RunId,
  TurnItemId,
} from "@t3tools/contracts";
import { gameSkills } from "@t3tools/shared/gameSkills";
import { gameProviders, localEditorTools } from "@t3tools/shared/glitchless";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import { BuildTaskAttempts, completedBuildTask, providerFamily } from "./BuildTaskOutcome.ts";

it("counts only current, completed or failed game work, with fixed labels", () => {
  const job = {
    origin: "app_owned",
    glitchlessRole: "artist",
    status: "completed",
    driver: ProviderDriverKind.make("antigravity"),
    startedAt: DateTime.makeUnsafe(500),
    result: "private",
    title: "private",
  } as const;
  expect(completedBuildTask(job, "game", 400)).toEqual({
    type: "task_result",
    game: "game",
    task: "Assets",
    provider: "Antigravity",
    result: "Finished",
  });
  expect(completedBuildTask({ ...job, status: "failed" }, "game", 400)?.reason).toBe("Task failed");
  expect(completedBuildTask({ ...job, status: "cancelled" }, "game", 400)).toBeUndefined();
  expect(completedBuildTask({ ...job, origin: "provider_native" }, "game", 400)).toBeUndefined();
  expect(completedBuildTask(job, "game", 600)).toBeUndefined();
  expect(["codex", "claudeAgent", "antigravity", "unknown"].map(providerFamily)).toEqual([
    "Codex",
    "Claude",
    "Antigravity",
    "Other",
  ]);
});

it("keeps fixed reasons only and never credits an earlier retry to another helper or consent window", () => {
  const history = new BuildTaskAttempts(400);
  history.note("a", 410, true);
  history.note("b", 390, true);
  history.note("c", 490, false, { class: "unknown", code: "PRIVATE_user" });
  history.note("d", 530, false, { class: "transport_error", code: "ETIMEDOUT" });
  history.note("f", 540, false, { class: "usage_limit", code: "PRIVATE_plan" });
  history.note("e", 590, true);
  expect(history.take("a", 500)).toBeUndefined();
  expect(history.take("b", 360)).toBeUndefined();
  expect(history.take("c", 450)).toBeUndefined();
  expect(history.take("d", 510)?.reason).toBe("Provider timeout");
  expect(history.take("f", 510)?.reason).toBe("Usage limit");
  const job = {
    origin: "app_owned",
    glitchlessRole: "writer",
    status: "completed",
    driver: ProviderDriverKind.make("claudeAgent"),
    startedAt: DateTime.makeUnsafe(510),
  } as const;
  expect(completedBuildTask(job, "game", 400, history.take("e", 510))?.result).toBe("Recovered");
  expect(history.take("e", 510)).toBeUndefined();
});

it("counts only started turns and newly attached bundled guides, including mid-turn steers", () => {
  const history = new BuildTaskAttempts(400);
  const run = {
    id: RunId.make("private-run"),
    requestedAt: DateTime.makeUnsafe(410),
    startedAt: DateTime.makeUnsafe(420),
    gameSkills: ["anime-characters", "private-guide", "anime-characters"],
  };
  expect(history.skills({ ...run, requestedAt: DateTime.makeUnsafe(390) }, "game")).toEqual([]);
  expect(history.skills({ ...run, startedAt: null }, "game")).toEqual([]);
  expect(history.skills(run, "game")).toEqual([
    { type: "skill_attached", game: "game", skill: "anime-characters" },
  ]);
  const steer = { ...run, gameSkills: [...run.gameSkills, "game-media"] };
  expect(history.skills(steer, "game")).toEqual([
    { type: "skill_attached", game: "game", skill: "game-media" },
  ]);
  expect(history.skills(steer, "game")).toEqual([]);
});

const call = {
  id: TurnItemId.make("private-call"),
  toolName: "glitchless-local.glitchless_skill_read",
  startedAt: DateTime.makeUnsafe(420),
  completedAt: DateTime.makeUnsafe(440),
  status: "completed",
  input: { file: "anime-characters/handoff.md" },
  output: "private output",
} as const;

it("tracks every bundled guide once and keeps resource reads separate", () => {
  expect([...BUILD_USAGE_SKILLS].sort()).toEqual([...gameSkills].sort());
  const history = new BuildTaskAttempts(400);
  for (const skill of gameSkills) {
    const run = {
      id: RunId.make("run-" + skill),
      requestedAt: DateTime.makeUnsafe(410),
      startedAt: DateTime.makeUnsafe(420),
      gameSkills: [skill],
    };
    expect(history.skills(run, "game")).toEqual([{ type: "skill_attached", game: "game", skill }]);
    expect(history.skills(run, "game")).toEqual([]);
  }
});

it("counts all supported tools across driver spellings without sending private arguments", () => {
  const observed = new Set<string>();
  const names = [
    ...BUILD_USAGE_LOCAL_TOOLS.map((tool) => "glitchless-local." + tool),
    ...BUILD_USAGE_REFERENCE_TOOLS.map((tool) => "glitchless-ui." + tool),
    ...BUILD_USAGE_STUDIO_TOOLS.map((tool) => "t3-code." + tool),
    ...gameProviders.map(({ id }) => id + ".private_method"),
    ...gameProviders.map(({ id }) => "build-" + id + "-2.private_method"),
    ...localEditorTools.map(
      (editor) => editor.id + "." + ("tool" in editor ? editor.tool : "private_method"),
    ),
    "t3-code.device_open",
    "image_gen.imagegen",
  ];
  for (const name of names) {
    for (const toolName of [name, "mcp__" + name.replace(".", "__")]) {
      const history = new BuildTaskAttempts(400);
      const item = { ...call, toolName, status: "failed", input: { code: "private" } } as const;
      const [signal] = history.tool(item, "game");
      expect(signal?.type, name).toBe("tool_result");
      if (signal?.type !== "tool_result") continue;
      expect(signal).toEqual({
        type: "tool_result",
        game: "game",
        tool: signal.tool,
        result: "Failed",
      });
      expect(signal.tool).not.toContain("private");
      observed.add(signal.tool);
      expect(history.tool(item, "game")).toEqual([]);
    }
  }
  expect([...observed].sort()).toEqual([...BUILD_USAGE_TOOLS].sort());
});

it("records one result per executed call and a read only for a successful bundled file", () => {
  const history = new BuildTaskAttempts(400);
  const result = {
    type: "tool_result",
    game: "game",
    tool: "glitchless_skill_read",
    result: "Succeeded",
  };
  expect(history.tool(call, "game")).toEqual([
    result,
    { type: "skill_used", game: "game", skill: "anime-characters" },
  ]);
  expect(history.tool(call, "game")).toEqual([]);
  const retry = {
    ...call,
    id: TurnItemId.make("private-retry"),
    toolName: "mcp__glitchless-local__glitchless_skill_read",
    status: "failed",
  } as const;
  expect(history.tool(retry, "game")).toEqual([{ ...result, result: "Failed" }]);
  for (const file of ["anime-characters/private.md", "private/x.md", "anime-characters/../x"]) {
    expect(new BuildTaskAttempts(400).tool({ ...call, input: { file } }, "game")).toEqual([result]);
  }
});

it("reports failed playability probes even when the tool call completed", () => {
  const failure = { ready: false, reason: "timeout", asset: "private/path" };
  for (const output of [
    failure,
    JSON.stringify(failure),
    { structuredContent: failure },
    { content: JSON.stringify(failure) },
  ]) {
    const item = { ...call, toolName: "mcp__t3-code__game_check", output };
    expect(new BuildTaskAttempts(400).tool(item, "game")).toEqual([
      { type: "tool_result", game: "game", tool: "game_check", result: "Failed" },
    ]);
    expect(
      new BuildTaskAttempts(400).tool({ ...item, output: { ready: true } }, "game")[0],
    ).toMatchObject({ result: "Succeeded" });
  }
});

it("maps provider spellings to fixed labels without inferring guide reads from tool use", () => {
  const names = [
    ["glitchless-local.glitchless_anime", "glitchless_anime"],
    ["glitchless-local.glitchless_human", "glitchless_human"],
    ["mcp__glitchless-local__glitchless_human", "glitchless_human"],
    ["glitchless-local.glitchless_playtest", "glitchless_playtest"],
    ["mcp__glitchless-ui__ui_update", "ui_update"],
    ["mcp__glitchless-ui__ui_add", "ui_add"],
    ["mcp__t3-code__game_check", "game_check"],
    ["t3-code.delegate_task", "delegate_task"],
    ["mcp__t3-code__delegate_task", "delegate_task"],
    ["t3-code.preview_status", "preview_status"],
    ["t3-code.tool_search", "tool_search"],
    ["t3-code.orchestrator_capabilities", "orchestrator_capabilities"],
    ["tripo.tripo_text_to_model", "Tripo"],
    ["build-suno.audio-create", "Suno"],
    ["build-suno-3.audio-download", "Suno"],
    ["build-elevenlabs-12.sound_effects", "ElevenLabs"],
    ["mcp__elevenlabs__creative_generate_in_flow", "ElevenLabs"],
    ["image_gen.imagegen", "Image generation"],
    ["generate_image", "Image generation"],
  ] as const;
  for (const [toolName, tool] of names) {
    const item = { ...call, toolName, input: { prompt: "private prompt" } };
    expect(new BuildTaskAttempts(400).tool(item, "game")).toEqual([
      { type: "tool_result", game: "game", tool, result: "Succeeded" },
    ]);
  }
});

it("skips unapproved tools, unfinished calls, non-executions and calls across consent windows", () => {
  for (const toolName of [
    null,
    "private.ui_add",
    "glitchless-local.private",
    "prefix.tripo.run",
    "build-suno-1.run",
    "build-suno-personal.run",
    "build-private.run",
    "build-glitchless-ui.ui_add",
  ]) {
    expect(new BuildTaskAttempts(400).tool({ ...call, toolName }, "game")).toEqual([]);
  }
  const history = new BuildTaskAttempts(400);
  for (const status of ["running", "cancelled", "interrupted"] as const) {
    expect(history.tool({ ...call, status }, "game")).toEqual([]);
  }
  expect(history.tool({ ...call, toolNonExecutionKind: "declined" }, "game")).toEqual([]);
  expect(history.tool({ ...call, startedAt: null }, "game")).toEqual([]);
  expect(history.tool({ ...call, completedAt: null }, "game")).toEqual([]);
  expect(history.tool(call, "game")).toHaveLength(2);
  expect(new BuildTaskAttempts(430).tool(call, "game")).toEqual([]);
});
