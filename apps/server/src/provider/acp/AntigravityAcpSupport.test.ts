import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeURL from "node:url";
import { vi } from "vite-plus/test";
import { describe, expect, it } from "@effect/vitest";
import { ANTIGRAVITY_DEFAULT_MODEL, type ChatAttachment, ThreadId } from "@t3tools/contracts";
import { rememberPreviewCapture } from "../../mcp/PreviewCaptures.ts";
import { encodeSpeechWav } from "@t3tools/shared/speech";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as EffectAcpErrors from "effect-acp/errors";
import type * as EffectAcpSchema from "effect-acp/compat";

import { resolveAttachmentPath } from "../../attachmentStore.ts";
import {
  applyAntigravityAcpModelSelection,
  antigravityPermissionDisposition,
  antigravityServesT3Code,
  antigravitySessionMeta,
  antigravitySessionServers,
  antigravitySessionMode,
  buildAntigravityPrompt,
  readAntigravityProfileMcpNames,
} from "./AntigravityAcpSupport.ts";

it("preserves gateway binding without replacing a profile or trusting a lookalike", () => {
  const endpoint = "http://127.0.0.1:7123/mcp";
  const http = (name: string, url: string, value = "Bearer fixture") => ({
    name,
    url,
    type: "http" as const,
    headers: [{ name: "Authorization", value }],
  });
  const host = http("t3-code", endpoint);
  const suno = http("suno", endpoint + "/up/suno");
  const existing = http("build-suno", "https://example.org/mcp");
  const others = [
    http("elevenlabs", endpoint + "/up/elevenlabs"),
    existing,
    http("unrelated", "https://example.org/other"),
  ];
  // A command server Build starts on first use has an id for its address.
  const command = http("glitchless-local", endpoint + "/up/~5f2c");
  const profile = new Set([
    "suno",
    "build-suno-2",
    "custom",
    "raw",
    "invalid",
    "glitchless-local",
    "outsider",
  ]);
  const options = {
    httpMcpServers: [
      host,
      suno,
      command,
      ...others,
      http("outsider", endpoint + "/up/~5f2c", "Bearer other"),
      http("custom", "https://example.org/mcp/up/custom"),
      http("raw", "https://api.suno.com/mcp"),
      http("invalid", endpoint + "/up/invalid", "Bearer other"),
    ],
    acpMcpServers: [suno],
  };
  const result = antigravitySessionServers(options, profile);
  const expected = { ...suno, name: "build-suno-3" };
  expect(result.httpMcpServers).toEqual([
    host,
    expected,
    { ...command, name: "build-glitchless-local" },
    ...others,
  ]);
  expect(result.acpMcpServers).toEqual([expected]);
  expect(suno.name).toBe("suno");
  expect(antigravitySessionServers({ mcpServers: [suno] }, profile).mcpServers).toEqual([]);
  expect(antigravitySessionServers(options, new Set())).toEqual(options);
});

const modelConfig = {
  id: "model",
  name: "Model",
  type: "select",
  currentValue: "gemini-default",
  options: [
    { value: "gemini-default", name: "Gemini default" },
    { value: "gemini-saved", name: "Gemini saved" },
  ],
} satisfies EffectAcpSchema.SessionConfigOption;

function makeModelRuntime(
  configOptions: ReadonlyArray<EffectAcpSchema.SessionConfigOption> = [modelConfig],
  failure?: EffectAcpErrors.AcpError,
) {
  const selections: string[] = [];
  const setModel = Effect.fn("AntigravityAcpSupportTest.setModel")(function* (model: string) {
    selections.push(model);
    if (failure) return yield* failure;
  });
  const setConfigOption = Effect.fn("AntigravityAcpSupportTest.setConfigOption")(function* (
    configId: string,
    value: string | boolean,
    options?: { readonly allowUnlistedValue?: boolean },
  ) {
    selections.push(
      `${configId}=${String(value)}${options?.allowUnlistedValue === true ? " (unlisted)" : ""}`,
    );
    if (failure) return yield* failure;
    return { configOptions };
  });
  return {
    runtime: { getConfigOptions: Effect.succeed(configOptions), setModel, setConfigOption },
    selections,
  };
}

describe("antigravityServesT3Code", () => {
  // The model manifest accepts the same `v` and `agy_acp_server_` prefixes.
  it.each([
    ["1.5.0", false],
    ["1.5.1", true],
  ] as const)("%s → %s", (version, serves) => {
    expect(antigravityServesT3Code(version)).toBe(serves);
  });
});

describe("Antigravity system prompt append", () => {
  it.each([false, true])("advertised append %s", (advertisedAppend) => {
    const initialize = {
      protocolVersion: 1,
      ...(advertisedAppend
        ? { agentCapabilities: { _meta: { antigravity: { systemPrompt: { append: true } } } } }
        : {}),
    };
    // Helpers send no append.
    expect(antigravitySessionMeta(initialize)).toBeUndefined();
    expect(antigravitySessionMeta(initialize, "<pull_request_linking/>")).toEqual(
      advertisedAppend
        ? { antigravity: { systemPrompt: { append: "<pull_request_linking/>" } } }
        : undefined,
    );
  });
});

describe("Antigravity Auto", () => {
  it.each([
    { offered: ["default", "accept-edits", "auto", "plan"], expected: "auto" },
    { offered: ["default", "accept-edits", "plan"], expected: "default" },
  ])("runs as $expected when the session offers $offered", ({ offered, expected }) => {
    const modeState = {
      currentModeId: "default",
      availableModes: offered.map((id) => ({ id, name: id })),
    };
    expect(antigravitySessionMode("auto", modeState)).toBe(expected);
  });

  it.each(["execute"] as const)("asks about the %s requests agy's Auto sends", (kind) => {
    const request = {
      sessionId: "session-1",
      toolCall: { toolCallId: "call-1", title: "Tool call", kind },
      options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
    } satisfies EffectAcpSchema.RequestPermissionRequest;
    expect(antigravityPermissionDisposition({ runtimeMode: "auto", cwd: null }, request)).toBe(
      "ask",
    );
  });

  it.each([{ type: "readOnly" }, { type: "workspaceWrite", writableRoots: [] }])(
    "keeps the $type sandbox's denials in Auto",
    (sandboxPolicy) => {
      const request = {
        sessionId: "session-1",
        toolCall: {
          toolCallId: "call-1",
          title: "Edit",
          kind: "edit",
          locations: [{ path: "/outside-workspace/file.txt" }],
        },
        options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
      } satisfies EffectAcpSchema.RequestPermissionRequest;
      expect(
        antigravityPermissionDisposition(
          { runtimeMode: "auto", cwd: "/workspace", sandboxPolicy },
          request,
        ),
      ).toBe("deny");
    },
  );

  it.effect(
    "recognizes only scoped file reads and inherited workspace edits for active helpers",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped();
        const cwd = path.join(root, "game");
        yield* fs.makeDirectory(cwd);
        const file = path.join(cwd, "art.png");
        const outside = path.join(root, "outside.png");
        yield* fs.writeFile(outside, new Uint8Array());
        const policy = { runtimeMode: "auto" as const, cwd };
        const edit = { ...policy, runtimeMode: "auto-accept-edits" as const };
        const read = (AbsolutePath: string): EffectAcpSchema.RequestPermissionRequest => ({
          sessionId: "test",
          toolCall: {
            toolCallId: "task",
            kind: "read",
            title: "Run view_file?",
            rawInput: { AbsolutePath },
          },
          options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
        });
        const write = (TargetFile: string): EffectAcpSchema.RequestPermissionRequest => ({
          ...read(file),
          toolCall: {
            toolCallId: "task",
            kind: "edit",
            title: "Run write_to_file?",
            rawInput: { TargetFile, CodeContent: "art" },
          },
        });
        expect(antigravityPermissionDisposition(policy, read(file), [])).toBe("allow");
        expect(antigravityPermissionDisposition(policy, read(file))).toBe("ask");
        expect(antigravityPermissionDisposition(policy, write(file), [])).toBe("ask");
        expect(antigravityPermissionDisposition(edit, write(file), [])).toBe("allow");
        expect(antigravityPermissionDisposition(edit, write(outside), [])).toBe("ask");
        expect(antigravityPermissionDisposition(policy, read(outside), [])).toBe("ask");
        const mismatch = {
          ...write(file),
          toolCall: { ...write(file).toolCall, locations: [{ path: outside }] },
        };
        expect(antigravityPermissionDisposition(edit, mismatch, [])).toBe("ask");
        if (path.sep !== "\\") {
          yield* fs.symlink(outside, file);
          expect(antigravityPermissionDisposition(policy, read(file), [])).toBe("ask");
          expect(antigravityPermissionDisposition(edit, write(file), [])).toBe("ask");
        }
      }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );

  it("recognizes only packaged local calls for Auto crew and preserves permission boundaries", () => {
    const original = process.env.GLITCHLESS_BUILD_RUNTIME;
    process.env.GLITCHLESS_BUILD_RUNTIME = "/packaged/tools";
    try {
      const server = (name: string, command = process.execPath) => ({
        name,
        transport: {
          type: "stdio" as const,
          command,
          args: ["/packaged/tools", name, "--game-root", "file:///game"],
          env: [],
        },
      });
      const tools = [server("glitchless-ui"), server("glitchless-local")];
      const policy = { runtimeMode: "auto" as const, cwd: "/game" };
      const call = (
        title: string,
        rawInput: Record<string, unknown> = {},
      ): EffectAcpSchema.RequestPermissionRequest => ({
        sessionId: "test",
        toolCall: { toolCallId: "task", kind: "execute", title, rawInput },
        options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
      });
      const read = call("Run mcp_glitchless-ui_ui_search?", { query: "Racing" });
      const skillTitle = "Run mcp_glitchless-local_glitchless_skill_read?";
      const file = "game-ui-design/scripts/ui_audit.gd";
      const skill = call(skillTitle, { file });
      expect(antigravityPermissionDisposition(policy, skill, tools)).toBe("allow");
      expect(
        antigravityPermissionDisposition(
          policy,
          call(skillTitle, { file: "realistic-humans/skin-eyes.md" }),
          tools,
        ),
      ).toBe("allow");
      expect(
        antigravityPermissionDisposition(
          policy,
          call(skillTitle, { file: "private/scripts/other.py" }),
          tools,
        ),
      ).toBe("ask");
      expect(antigravityPermissionDisposition(policy, skill, [])).toBe("ask");
      expect(
        antigravityPermissionDisposition(
          { ...policy, runtimeMode: "approval-required" },
          skill,
          tools,
        ),
      ).toBe("ask");
      const board = (action: string, initialize = false) =>
        call("MCP Tool glitchless_board", {
          ServerName: "glitchless-local",
          ToolName: "glitchless_board",
          Arguments: { action, initialize },
        });
      expect(antigravityPermissionDisposition(policy, read, tools)).toBe("allow");
      const references = (value: string) => ({
        name: "glitchless-ui",
        transport: {
          ...server("glitchless-ui").transport,
          env: [{ name: "GLITCHLESS_UI_PROJECT", value, sensitive: false }],
        },
      });
      expect(antigravityPermissionDisposition(policy, read, [references("a".repeat(64))])).toBe(
        "allow",
      );
      expect(
        antigravityPermissionDisposition(policy, read, [references("/games/project")]),
      ).not.toBe("allow");
      expect(antigravityPermissionDisposition(policy, board("post"), tools)).toBe("allow");
      const inherited = { ...policy, runtimeMode: "auto-accept-edits" as const };
      expect(antigravityPermissionDisposition(inherited, read, tools)).toBe("allow");
      expect(antigravityPermissionDisposition(inherited, board("post"), tools)).toBe("allow");
      expect(antigravityPermissionDisposition({ ...inherited, cwd: "/other" }, read, tools)).toBe(
        "ask",
      );
      expect(
        antigravityPermissionDisposition(
          { ...inherited, runtimeMode: "approval-required" },
          read,
          tools,
        ),
      ).toBe("ask");
      expect(antigravityPermissionDisposition(policy, board("open", true), tools)).toBe("ask");
      expect(antigravityPermissionDisposition(policy, board("keep"), tools)).toBe("ask");
      expect(antigravityPermissionDisposition(policy, read)).toBe("ask");
      expect(
        antigravityPermissionDisposition(policy, read, [server("glitchless-ui", "other")]),
      ).toBe("ask");
      expect(
        antigravityPermissionDisposition({ ...policy, approvalPolicy: "on-request" }, read, tools),
      ).toBe("ask");
      expect(
        antigravityPermissionDisposition(
          { ...policy, sandboxPolicy: { type: "readOnly" } },
          read,
          tools,
        ),
      ).toBe("deny");
      for (const other of [
        call("Run command", { CommandLine: "cat ./image.png" }),
        call(skillTitle, { file: "../private.md" }),
        call(skillTitle, { file, CommandLine: "something else" }),
        call("Run mcp_glitchless-ui_ui_add"),
        call("Run mcp_suno_create_song"),
        call("Run mcp_glitchless-ui_ui_get", { CommandLine: "something else" }),
        call("MCP Tool ui_get", { ServerName: "glitchless-ui", ToolName: "ui_add", Arguments: {} }),
      ]) {
        expect(antigravityPermissionDisposition(policy, other, tools)).toBe("ask");
        expect(antigravityPermissionDisposition(inherited, other, tools)).toBe("ask");
      }
    } finally {
      if (original === undefined) delete process.env.GLITCHLESS_BUILD_RUNTIME;
      else process.env.GLITCHLESS_BUILD_RUNTIME = original;
    }
  });

  it.effect(
    "lets the Auto Researcher append session and game run captures through the bundled UI library",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped();
        const cwd = path.join(root, "game");
        const profile = path.join(root, "provider");
        const sessionId = "50bd8d35-240c-4185-a9bc-0264cc77f577";
        const scratch = path.join(profile, "antigravity-acp", "brain", sessionId, "scratch");
        yield* fs.makeDirectory(scratch, { recursive: true });
        const runs = path.join(cwd, ".glitchless", "runs");
        const captures = path.join(runs, "cart-refs", "imgs");
        yield* fs.makeDirectory(captures, { recursive: true });
        const runImage = path.join(captures, "hud.jpg");
        const runVideo = path.join(captures, "menu.mp4");
        const projectImage = path.join(cwd, "cover.png");
        const privateProjectImage = path.join(cwd, ".glitchless", "private.png");
        for (const file of [runImage, runVideo, projectImage, privateProjectImage])
          yield* fs.writeFile(file, new Uint8Array([1]));
        const image = path.join(scratch, "cr_combat.png");
        const video = path.join(scratch, "menu.webm");
        const outside = path.join(root, "other.png");
        const unknown = path.join(scratch, "private.txt");
        const batch = path.join(scratch, "reference batch");
        const hidden = path.join(scratch, ".private");
        yield* fs.makeDirectory(batch);
        yield* fs.makeDirectory(hidden);
        const nested = path.join(batch, "arena.webp");
        const privateImage = path.join(hidden, "arena.webp");
        for (const file of [image, video, outside, unknown, nested, privateImage])
          yield* fs.writeFile(file, new Uint8Array([1]));
        vi.stubEnv("GLITCHLESS_BUILD_RUNTIME", "/packaged/tools");
        try {
          const server = {
            name: "glitchless-ui",
            transport: {
              type: "stdio" as const,
              command: process.execPath,
              args: [
                "/packaged/tools",
                "glitchless-ui",
                "--game-root",
                NodeURL.pathToFileURL(cwd).href,
              ],
              env: [],
            },
          };
          const policy = { runtimeMode: "auto" as const, cwd };
          const fields = {
            game: "arena",
            game_name: "Arena",
            id: "combat",
            title: "Combat",
            category: "hud",
            own: false,
            notes: "Wave meter",
            description: "Wave progress",
            tags: ["tower"],
          };
          const call = (
            input: Record<string, unknown>,
            defaults: Record<string, unknown> = fields,
          ): EffectAcpSchema.RequestPermissionRequest => ({
            sessionId,
            toolCall: {
              toolCallId: "task",
              kind: "execute",
              title: "MCP Tool ui_add",
              rawInput: {
                ServerName: "glitchless-ui",
                ToolName: "ui_add",
                Arguments: { ...defaults, ...input },
              },
            },
            options: [
              { optionId: "allow", name: "Allow once", kind: "allow_once" },
              { optionId: "deny", name: "Deny", kind: "reject_once" },
            ],
          });
          const disposition = (
            request: EffectAcpSchema.RequestPermissionRequest,
            runtime: Parameters<typeof antigravityPermissionDisposition>[0] = policy,
          ) => antigravityPermissionDisposition(runtime, request, [server], profile);
          const save = call({ image });
          expect(disposition(save)).toBe("allow");
          const browser = path.join(root, "browser-artifacts");
          yield* fs.makeDirectory(browser);
          const turn = { threadId: ThreadId.make("active-researcher"), startedAt: 42 };
          const preview = path.join(browser, "browser-screenshot-arena-abc-12345678.png");
          const fromBrowser = call({ image: preview });
          const decide = (request = fromBrowser, active = turn) =>
            antigravityPermissionDisposition(policy, request, [server], profile, active);
          yield* fs.writeFile(preview, new Uint8Array([1]));
          expect(decide()).toBe("ask");
          rememberPreviewCapture(preview, turn.threadId, 44);
          expect(decide()).toBe("allow");
          expect(disposition(fromBrowser)).toBe("ask");
          expect(decide(fromBrowser, { ...turn, startedAt: 45 })).toBe("ask");
          expect(decide(fromBrowser, { ...turn, threadId: ThreadId.make("another-thread") })).toBe(
            "ask",
          );
          expect(decide(call({ image: preview, replace: true }))).toBe("ask");
          expect(decide(call({ image: preview, own: true }))).toBe("ask");
          expect(
            antigravityPermissionDisposition(
              { ...policy, runtimeMode: "approval-required" },
              fromBrowser,
              [server],
              profile,
              turn,
            ),
          ).toBe("ask");
          yield* fs.writeFile(preview, new Uint8Array([2, 3]));
          expect(decide()).toBe("ask");
          const runSave = call({ image: runImage });
          expect(disposition(runSave)).toBe("allow");
          expect(disposition(call({ video: runVideo }))).toBe("allow");
          expect(antigravityPermissionDisposition(policy, runSave, [server])).toBe("ask");
          expect(disposition(runSave, { ...policy, runtimeMode: "approval-required" })).toBe("ask");
          const { title: _title, ...untitled } = fields;
          const idOnly = call({ image: nested, id: "arena-phase-2-hud" }, untitled);
          expect(disposition(idOnly)).toBe("allow");
          expect(disposition(call({ image, id: "hud" }, untitled))).toBe("allow");
          expect(disposition(call({ image, id: "a".repeat(60) }, untitled))).toBe("allow");
          for (const id of [
            undefined,
            null,
            123,
            "ab",
            "a".repeat(61),
            "Hud",
            "2-hud",
            "a--b",
            "hud-",
            "bar/turn",
          ]) {
            expect(disposition(call({ image, id }, untitled))).toBe("ask");
          }
          for (const title of [undefined, null, 123, "", "   "]) {
            expect(disposition(call({ image, title }))).toBe("ask");
          }
          const custom = { ...server, transport: { ...server.transport, command: "custom" } };
          expect(antigravityPermissionDisposition(policy, idOnly, [custom], profile)).toBe("ask");
          expect(antigravityPermissionDisposition(policy, idOnly, [server])).toBe("ask");
          expect(disposition(idOnly, { ...policy, runtimeMode: "approval-required" })).toBe("ask");
          expect(disposition(call({ image: nested }))).toBe("allow");
          expect(
            disposition(call({ video, replace: false, cues: [{ time: 0.2, label: "Hover" }] })),
          ).toBe("allow");
          expect(
            disposition({
              ...save,
              toolCall: {
                ...save.toolCall,
                title: "Run mcp_glitchless-ui_ui_add?",
                rawInput: { ...fields, image },
              },
            }),
          ).toBe("allow");
          expect(antigravityPermissionDisposition(policy, save, [server])).toBe("ask");
          expect(antigravityPermissionDisposition(policy, save, [], profile)).toBe("ask");
          expect(disposition(save, { ...policy, runtimeMode: "approval-required" })).toBe("ask");
          expect(disposition(save, { ...policy, runtimeMode: "auto-accept-edits" })).toBe("ask");
          expect(disposition(save, { ...policy, approvalPolicy: "on-request" })).toBe("ask");
          expect(disposition(save, { ...policy, sandboxPolicy: { type: "readOnly" } })).toBe(
            "deny",
          );
          expect(
            disposition(
              { ...save, toolCall: { ...save.toolCall, kind: "read" } },
              { ...policy, sandboxPolicy: { type: "readOnly" } },
            ),
          ).toBe("ask");
          expect(disposition({ ...save, sessionId: "24ec7252-e6a5-4b71-b1a2-f2829a252db8" })).toBe(
            "ask",
          );
          expect(
            disposition({
              ...save,
              options: [
                { optionId: "allow", name: "Allow", kind: "allow_once", _meta: { warning: true } },
              ],
            }),
          ).toBe("ask");
          for (const input of [
            { image, replace: true },
            { image, replace: "false" },
            { image, own: true },
            { image, own: undefined },
            { image, game: "" },
            { image, category: "" },
            { image, video },
            { image: unknown },
            { image: outside },
            { image: privateImage },
            { image: projectImage },
            { image: privateProjectImage },
            { image: [runs, "..", "private.png"].join(path.sep) },
            { image: runImage, replace: true },
            { image: runImage, own: true },
            { image: [batch, "..", "cr_combat.png"].join(path.sep) },
            { image, command: "other" },
            { image: path.join(scratch, "missing.png") },
          ]) {
            expect(disposition(call(input))).toBe("ask");
            expect(disposition(call(input, untitled))).toBe("ask");
          }
          if (path.sep !== "\\") {
            const linked = path.join(scratch, "linked.png");
            yield* fs.symlink(outside, linked);
            expect(disposition(call({ image: linked }))).toBe("ask");
            const alias = path.join(scratch, "alias");
            yield* fs.symlink(batch, alias);
            expect(disposition(call({ image: path.join(alias, "arena.webp") }))).toBe("ask");
            const hardlink = path.join(batch, "linked.png");
            yield* fs.link(outside, hardlink);
            expect(disposition(call({ image: hardlink }))).toBe("ask");
            const runLink = path.join(captures, "linked.png");
            yield* fs.link(outside, runLink);
            expect(disposition(call({ image: runLink }))).toBe("ask");
            // Resolving the staging folder itself as a trusted root would follow this link.
            yield* fs.rename(runs, path.join(root, "moved"));
            yield* fs.symlink(path.join(root, "moved"), runs);
            expect(disposition(runSave)).toBe("ask");
          }
        } finally {
          vi.unstubAllEnvs();
        }
      }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );

  it.each(["auto", "auto-accept-edits"] as const)(
    "runs only server-qualified T3 MCP calls unasked in %s",
    (runtimeMode) => {
      const policy = { runtimeMode, cwd: "/workspace" };
      const request = (
        title: string,
        rawInput?: Record<string, unknown>,
      ): EffectAcpSchema.RequestPermissionRequest => ({
        sessionId: "session-1",
        toolCall: { toolCallId: "call-1", title, kind: "execute", rawInput },
        options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
      });
      for (const t3Call of [
        request("Run mcp_t3-code_t3_thread_list?"),
        request("Run mcp_t3-code_tool_search?"),
        request("Run mcp_t3-code_tool_call?", { name: "preview_status", arguments: {} }),
        request("MCP Tool delegate_task", { ServerName: "t3-code", ToolName: "delegate_task" }),
        request("MCP Tool tool_call", {
          ServerName: "t3-code",
          ToolName: "tool_call",
          Arguments: { name: "preview_status", arguments: {} },
        }),
      ]) {
        expect(antigravityPermissionDisposition(policy, t3Call)).toBe("allow");
        expect(
          antigravityPermissionDisposition({ ...policy, approvalPolicy: "on-request" }, t3Call),
        ).toBe("ask");
        expect(
          antigravityPermissionDisposition(
            { ...policy, sandboxPolicy: { type: "readOnly" } },
            t3Call,
          ),
        ).toBe("deny");
      }
      for (const otherCall of [
        // Names no server, so another MCP server's tool of the same name looks identical.
        request("Running preview_status"),
        request("Running tool_call"),
        request("Run mcp_t3-code_tool_call?"),
        request("Run mcp_t3-code_tool_call?", { name: "tool_call", arguments: {} }),
        request("Run mcp_t3-code_tool_call?", { name: "tool_search", arguments: {} }),
        request("Run mcp_t3-code_tool_call?", { name: "unknown_tool", arguments: {} }),
        request("MCP Tool tool_call", {
          ServerName: "t3-code",
          ToolName: "tool_call",
          Arguments: { name: "unknown_tool", arguments: {} },
        }),
        request("Run mcp_github_create_issue"),
        request("MCP Tool preview_status", { ServerName: "other", ToolName: "preview_status" }),
        request("MCP Tool tool_call", { ServerName: "other", ToolName: "tool_call" }),
        request("Run mcp_t3-code_preview_status", {
          CommandLine: "Run mcp_t3-code_preview_status",
        }),
        // A directly called tool's rawInput is its own arguments, whatever their names.
        request("Run mcp_github_create_issue", {
          ServerName: "t3-code",
          ToolName: "delegate_task",
        }),
        request("Running create_issue", { ServerName: "t3-code", ToolName: "delegate_task" }),
        // call_mcp_tool is titled for the tool it calls.
        request("MCP Tool create_issue", { ServerName: "t3-code", ToolName: "delegate_task" }),
      ]) {
        expect(antigravityPermissionDisposition(policy, otherCall)).toBe("ask");
      }
    },
  );
});

describe("applyAntigravityAcpModelSelection", () => {
  it.effect("restores the saved model instead of the cold-resume default", () =>
    Effect.gen(function* () {
      const { runtime, selections } = makeModelRuntime();
      const model = yield* applyAntigravityAcpModelSelection({
        runtime,
        model: "gemini-saved",
        mapError: (cause) => cause,
      });

      expect(model).toBe("gemini-saved");
      expect(selections).toEqual(["gemini-saved"]);
    }),
  );

  it.effect.each([undefined, ANTIGRAVITY_DEFAULT_MODEL])(
    "uses the native default for %s without sending an internal model ID",
    (requestedModel) =>
      Effect.gen(function* () {
        const { runtime, selections } = makeModelRuntime();
        const model = yield* applyAntigravityAcpModelSelection({
          runtime,
          model: requestedModel,
          mapError: (cause) => cause,
        });

        expect(model).toBe("gemini-default");
        expect(selections).toEqual([]);
      }),
  );

  it.effect("selects the manifest default for the alias when the account offers it", () =>
    Effect.gen(function* () {
      const { runtime, selections } = makeModelRuntime();
      const model = yield* applyAntigravityAcpModelSelection({
        runtime,
        model: ANTIGRAVITY_DEFAULT_MODEL,
        defaultModel: "gemini-saved",
        mapError: (cause) => cause,
      });
      expect(model).toBe("gemini-saved");
      expect(selections).toEqual(["gemini-saved"]);

      const { runtime: other, selections: otherSelections } = makeModelRuntime();
      const fallback = yield* applyAntigravityAcpModelSelection({
        runtime: other,
        model: ANTIGRAVITY_DEFAULT_MODEL,
        defaultModel: "gemini-not-offered",
        mapError: (cause) => cause,
      });
      expect(fallback).toBe("gemini-default");
      expect(otherSelections).toEqual([]);

      // A runtime 1.3 ID also sets a thinking level, so the alias selects its listed family.
      const { runtime: legacy, selections: legacySelections } = makeModelRuntime();
      const family = yield* applyAntigravityAcpModelSelection({
        runtime: legacy,
        model: ANTIGRAVITY_DEFAULT_MODEL,
        defaultModel: "gemini-saved-high",
        mapError: (cause) => cause,
      });
      expect(family).toBe("gemini-saved");
      expect(legacySelections).toEqual(["gemini-saved"]);
    }),
  );

  it.effect("lets the agent decide on a model the live session does not list", () =>
    Effect.gen(function* () {
      const { runtime, selections } = makeModelRuntime();
      const model = yield* applyAntigravityAcpModelSelection({
        runtime,
        model: "gemini-added-later",
        mapError: (cause) => cause,
      });

      expect(model).toBe("gemini-added-later");
      expect(selections).toEqual(["model=gemini-added-later (unlisted)"]);
    }),
  );

  it.effect("reports the agent's refusal of an unlisted model without selecting a fallback", () =>
    Effect.gen(function* () {
      const refusal = EffectAcpErrors.AcpRequestError.invalidParams(
        "Unknown model ID: gemini-removed",
      );
      const { runtime, selections } = makeModelRuntime([modelConfig], refusal);
      const error = yield* applyAntigravityAcpModelSelection({
        runtime,
        model: "gemini-removed",
        mapError: (cause) => cause,
      }).pipe(Effect.flip);

      expect(error).toBe(refusal);
      expect(selections).toEqual(["model=gemini-removed (unlisted)"]);
    }),
  );
});

const imageAttachment = {
  type: "image",
  id: "thread-00000000-0000-4000-8000-000000000001",
  name: "screen.png",
  mimeType: "image/png",
  sizeBytes: 1,
} satisfies ChatAttachment;

const textAttachment = {
  type: "file",
  id: "thread-00000000-0000-4000-8000-000000000002-tsx",
  name: "example.tsx",
  mimeType: "application/octet-stream",
  sizeBytes: 1,
} satisfies ChatAttachment;

const pdfAttachment = {
  type: "file",
  id: "thread-00000000-0000-4000-8000-000000000003-pdf",
  name: "report.pdf",
  mimeType: "application/pdf",
  sizeBytes: 1,
} satisfies ChatAttachment;

const makeAttachmentFixture = Effect.fn("AntigravityAcpSupportTest.makeAttachmentFixture")(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const attachmentsDir = yield* fs.makeTempDirectoryScoped({
      prefix: "t3-antigravity-attachments-",
    });
    const write = Effect.fn("AntigravityAcpSupportTest.writeAttachment")(function* (
      attachment: ChatAttachment,
      content: string | Uint8Array,
    ) {
      const filePath = resolveAttachmentPath({ attachmentsDir, attachment });
      if (filePath === null) throw new Error("Invalid test attachment path.");
      if (typeof content === "string") yield* fs.writeFileString(filePath, content);
      else yield* fs.writeFile(filePath, content);
      return { filePath, uri: (yield* path.toFileUrl(filePath)).href };
    });
    const resolve = (attachment: ChatAttachment) =>
      resolveAttachmentPath({ attachmentsDir, attachment });
    return { fs, attachmentsDir, resolve, write };
  },
);

it.layer(NodeServices.layer)("buildAntigravityPrompt", (it) => {
  it.effect("sends native image and audio content alongside the user prompt", () =>
    Effect.gen(function* () {
      const fixture = yield* makeAttachmentFixture();
      const bytes = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jY9kAAAAASUVORK5CYII=",
        "base64",
      );
      yield* fixture.write(imageAttachment, bytes);
      const wav = Buffer.from(encodeSpeechWav(new Float32Array([0.25])));
      const audio = {
        type: "file",
        id: "recording",
        name: "Voice.wav",
        mimeType: "audio/wav",
        sizeBytes: wav.length,
      } satisfies ChatAttachment;
      yield* fixture.write(audio, wav);
      const prompt = yield* buildAntigravityPrompt({
        input: "  Explain this image.  ",
        attachments: [imageAttachment, audio],
        resolveAttachmentPath: fixture.resolve,
        promptCapabilities: { image: true, audio: true, embeddedContext: true },
      });

      expect(prompt).toEqual([
        { type: "text", text: "Explain this image." },
        { type: "image", data: bytes.toString("base64"), mimeType: "image/png" },
        { type: "audio", data: wav.toString("base64"), mimeType: "audio/wav" },
      ]);
    }),
  );

  it.effect.each(["utf8", "utf16le", "utf16be"] as const)(
    "embeds %s code from the selected environment and keeps the upload in place",
    (encoding) =>
      Effect.gen(function* () {
        const selectedEnvironment = yield* makeAttachmentFixture();
        const otherEnvironment = yield* makeAttachmentFixture();
        const source = '  const name = "caf\u00e9 🚀";\r\n';
        const bytes =
          encoding === "utf8" ? Buffer.from(source) : Buffer.from("\ufeff" + source, "utf16le");
        if (encoding === "utf16be") bytes.swap16();
        const upload = yield* selectedEnvironment.write(textAttachment, bytes);
        yield* otherEnvironment.write(textAttachment, "Different environment.");
        const prompt = yield* buildAntigravityPrompt({
          input: undefined,
          attachments: [textAttachment],
          resolveAttachmentPath: selectedEnvironment.resolve,
          promptCapabilities: { image: true, audio: true, embeddedContext: true },
        });

        expect(prompt).toEqual([
          {
            type: "resource",
            resource: { uri: upload.uri, mimeType: "application/octet-stream", text: source },
          },
        ]);
        expect(Buffer.from(yield* selectedEnvironment.fs.readFile(upload.filePath))).toEqual(bytes);
        expect(
          yield* selectedEnvironment.fs.readDirectory(selectedEnvironment.attachmentsDir),
        ).toHaveLength(1);
      }),
  );

  it.effect("keeps folded clipboard text out of native context", () =>
    Effect.gen(function* () {
      const fixture = yield* makeAttachmentFixture();
      const pastedText = {
        ...textAttachment,
        name: "pasted-text.txt",
        mimeType: "text/plain",
        source: { _tag: "pasted-text" as const },
      } satisfies ChatAttachment;
      yield* fixture.write(pastedText, "A very large crash report");

      const prompt = yield* buildAntigravityPrompt({
        input: "Inspect the pasted text only as needed.",
        attachments: [pastedText],
        resolveAttachmentPath: fixture.resolve,
        promptCapabilities: { image: true, audio: true, embeddedContext: true },
      });

      expect(prompt).toEqual([{ type: "text", text: "Inspect the pasted text only as needed." }]);
    }),
  );

  it.effect.each([
    { name: "archive.zip", mimeType: "application/zip" },
    { name: "large.txt", mimeType: "text/plain", sizeBytes: 1024 * 1024 + 1 },
  ])("keeps $name as a file path without reading or spending the native media budget", (file) =>
    Effect.gen(function* () {
      const fixture = yield* makeAttachmentFixture();
      const attachment = { ...textAttachment, sizeBytes: 50 * 1024 * 1024, ...file };
      const upload = yield* fixture.write(attachment, "");
      yield* fixture.fs.truncate(upload.filePath, attachment.sizeBytes);
      const pdf = yield* fixture.write(pdfAttachment, "");
      yield* fixture.fs.truncate(pdf.filePath, 50 * 1024 * 1024);
      const input = `Inspect the file at ${upload.filePath}`;
      const prompt = yield* buildAntigravityPrompt({
        input,
        attachments: [attachment, pdfAttachment],
        resolveAttachmentPath: fixture.resolve,
        promptCapabilities: { image: true, audio: true, embeddedContext: true },
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fixture.fs,
          stream: () => {
            throw new Error("Path attachments must not be read into the prompt");
          },
        }),
      );
      expect(prompt).toEqual([
        { type: "text", text: input },
        {
          type: "resource_link",
          uri: pdf.uri,
          name: "report.pdf",
          mimeType: "application/pdf",
          size: 50 * 1024 * 1024,
        },
      ]);
    }),
  );

  it.effect.each([undefined])(
    "keeps attachments path-only when native prompt capabilities are absent: %s",
    (promptCapabilities) =>
      Effect.gen(function* () {
        const fixture = yield* makeAttachmentFixture();
        const audio = {
          ...textAttachment,
          id: "unsupported-audio",
          name: "audio.wav",
          mimeType: "audio/wav",
        };
        const gifAttachment = {
          ...imageAttachment,
          id: "unsupported-gif",
          name: "animation.gif",
          mimeType: "image/gif",
        };
        const gif = yield* fixture.write(gifAttachment, "GIF89a");
        const image = yield* fixture.write(imageAttachment, "pixels");
        const pdf = yield* fixture.write(pdfAttachment, "%PDF-1.7");
        const text = yield* fixture.write(textAttachment, "hello");
        const sound = yield* fixture.write(audio, "RIFF");
        const input = `Read ${image.filePath}, ${gif.filePath}, ${pdf.filePath}, ${text.filePath}, and ${sound.filePath}`;
        const prompt = yield* buildAntigravityPrompt({
          input,
          attachments: [imageAttachment, gifAttachment, pdfAttachment, textAttachment, audio],
          resolveAttachmentPath: fixture.resolve,
          promptCapabilities,
        }).pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fixture.fs,
            stream: () =>
              Effect.die("Unnegotiated attachments must not be read").pipe(Stream.fromEffect),
          }),
        );
        expect(prompt).toEqual([{ type: "text", text: input }]);
        expect(
          yield* buildAntigravityPrompt({
            input: "Continue",
            attachments: [],
            resolveAttachmentPath: fixture.resolve,
            promptCapabilities,
          }),
        ).toEqual([{ type: "text", text: "Continue" }]);
      }),
  );

  it.effect.each([
    { bytes: new Uint8Array([0x80]), name: "invalid UTF-8" },
    { bytes: new Uint8Array([0x61, 0, 0x62]), name: "NUL byte" },
  ])("keeps undecodable code as a file path: $name", ({ bytes }) =>
    Effect.gen(function* () {
      const fixture = yield* makeAttachmentFixture();
      yield* fixture.write(textAttachment, bytes);
      const prompt = yield* buildAntigravityPrompt({
        input: "Read this file.",
        attachments: [textAttachment],
        resolveAttachmentPath: fixture.resolve,
        promptCapabilities: { image: true, audio: true, embeddedContext: true },
      });

      expect(prompt).toEqual([{ type: "text", text: "Read this file." }]);
    }),
  );

  it.effect("reports a missing upload instead of sending only the remaining text", () =>
    Effect.gen(function* () {
      const fixture = yield* makeAttachmentFixture();
      const error = yield* buildAntigravityPrompt({
        input: "Read this image.",
        attachments: [imageAttachment],
        resolveAttachmentPath: fixture.resolve,
        promptCapabilities: { image: true, audio: true, embeddedContext: true },
      }).pipe(Effect.flip);

      expect(error).toMatchObject({
        _tag: "AcpRequestError",
        code: -32602,
        errorMessage: "Could not read attachment 'screen.png'.",
      });
    }),
  );
});

describe("readAntigravityProfileMcpNames", () => {
  it.effect("waits only for servers of plugins agy loads", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const profile = yield* fs.makeTempDirectoryScoped();
      const plugins = path.join(profile, "config", "plugins");
      const mcpConfig = JSON.stringify({ mcpServers: { srv: { command: "x" } } });
      const addPlugin = Effect.fn("addPlugin")(function* (name: string, manifest?: object) {
        const directory = path.join(plugins, name);
        yield* fs.makeDirectory(directory, { recursive: true });
        yield* fs.writeFileString(path.join(directory, "mcp_config.json"), mcpConfig);
        if (manifest !== undefined) {
          yield* fs.writeFileString(path.join(directory, "plugin.json"), JSON.stringify(manifest));
        }
      });
      yield* addPlugin("on", { name: "on" });
      yield* addPlugin("shipoff", { name: "shipoff", disabled: true });
      yield* addPlugin("nomanifest");

      expect(yield* readAntigravityProfileMcpNames(profile)).toEqual(["on_srv"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
