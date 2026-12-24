import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { addPlaytestKit, playtestFiles } from "./playtest.mjs";

function temp(t) {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "build-native-kit-"));
  t.after(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
for (const engine of ["godot", "unity", "unreal", "roblox"])
  NodeTest.test(
    engine + " connects without a creator-entered code and preserves manual edits",
    (t) => {
      const dir = temp(t);
      const files = addPlaytestKit(dir, engine);
      if (engine === "unity") {
        const entry = "Assets/Editor/GlitchlessBuildPlay.cs";
        NodeAssert.ok(files.includes(entry));
        const editor = NodeFS.readFileSync(NodePath.join(dir, entry), "utf8");
        NodeAssert.match(editor, /public static class GlitchlessBuildPlay\b/);
        NodeAssert.match(editor, /public static void Start\(\)/);
        NodeAssert.match(editor, /EditorUtility\.scriptCompilationFailed/);
        NodeAssert.match(editor, /EditorApplication\.EnterPlaymode\(\)/);
        NodeAssert.doesNotMatch(editor, /SaveScene|SaveAssets|SaveOpenScenes/);
      }
      if (engine === "roblox") NodeAssert.ok(!files.includes("GlitchlessBuildPlay.luau"));
      const guide = NodeFS.readFileSync(NodePath.join(dir, "GLITCHLESS-PLAYTEST.md"), "utf8");
      const channel = /^<!-- build-playtest:\w+:([0-9a-f]{24}-[0-9a-f]{24}) -->/.exec(guide)?.[1];
      NodeAssert.ok(channel);
      const source = files
        .filter((p) => !p.endsWith(".md"))
        .map((p) => NodeFS.readFileSync(NodePath.join(dir, p), "utf8"))
        .join("\n");
      NodeAssert.ok(source.includes(channel));
      NodeAssert.match(guide, /Last playtest/);
      NodeAssert.match(source, /play_started/);
      NodeAssert.match(source, /elapsedMs/);
      NodeAssert.match(source, /atMs/);
      NodeAssert.match(source, /16,000 characters/);
      NodeAssert.match(source, /\b16000\b/);
      NodeAssert.doesNotMatch(source, /_note\.max_length\s*=|TextArea\(note,\s*\d/);
      NodeAssert.ok(!source.includes("GLITCHLESS_PLAYTEST_CHANNEL"));
      if (engine === "roblox") {
        NodeAssert.doesNotMatch(
          source,
          /RequestAsync|HttpEnabled|localhost|127\.0\.0\.1|X-Glitchless-Pair/,
        );
        NodeAssert.ok(
          files.includes("src/ServerScriptService/GlitchlessPlaytestStart.server.luau"),
        );
        NodeAssert.match(source, /RunService\.RenderStepped/);
        NodeAssert.match(source, /request:Invoke\(player, channel, note, values\)/);
        NodeAssert.doesNotMatch(source, /OnInvoke\s*=/);
      } else {
        NodeAssert.ok(source.includes("/feedback/compose"));
        NodeAssert.ok(source.includes("/playtest"));
        NodeAssert.ok(source.includes("127.0.0.1") && source.includes("/ready"));
      }
      NodeAssert.doesNotMatch(source, /Review in Build|Switch to Build/);
      NodeAssert.match(guide, /Send to Glitchy/);
      NodeAssert.ok(!playtestFiles(engine)["GLITCHLESS-PLAYTEST.md"].includes(channel));
      NodeFS.writeFileSync(NodePath.join(dir, files[0]), "my edit");
      NodeAssert.throws(() => addPlaytestKit(dir, engine));
      NodeAssert.equal(NodeFS.readFileSync(NodePath.join(dir, files[0]), "utf8"), "my edit");
    },
  );
NodeTest.test(
  "uses the installed feedback SDK when available and stays standalone otherwise",
  (t) => {
    const dir = temp(t);
    const path = "Assets/GlitchlessPlaytest.cs";
    NodeAssert.doesNotMatch(playtestFiles("unity")[path], /^#define GLITCHLESS_GAME_SDK/);
    const sdk = NodePath.join(dir, "Packages/gg.glitchless.sdk/Runtime/BugReports.cs");
    NodeFS.mkdirSync(NodePath.dirname(sdk), { recursive: true });
    NodeFS.writeFileSync(sdk, "// SDK fixture");
    NodeAssert.ok(addPlaytestKit(dir, "unity").includes(path));
    const unity = NodeFS.readFileSync(NodePath.join(dir, path), "utf8");
    NodeAssert.match(unity, /^#define GLITCHLESS_GAME_SDK/);
    NodeAssert.match(unity, /BugScreenshot\.Fit/);
    NodeAssert.match(unity, /GlitchlessSdk\.Glitchless\.OpenBugReport\(\)/);
    const unreal = playtestFiles("unreal");
    const source = "Plugins/GlitchlessPlaytest/Source/GlitchlessPlaytest/Private/";
    NodeAssert.match(unreal[source + "GlitchlessPlaytestImage.inl"], /FString EncodeJpegDataUrl/);
    const runtime = unreal[source + "GlitchlessPlaytestSubsystem.cpp"];
    NodeAssert.match(runtime, /ShowBugReportDialog/);
    // The click frame can still contain the creator's private draft on Metal.
    const click = runtime.slice(
      runtime.indexOf("FReply ToggleScreenshot()"),
      runtime.indexOf("bool CaptureFrame("),
    );
    NodeAssert.doesNotMatch(click, /TakeScreenshot\(/);
    NodeAssert.match(
      click,
      /SetVisibility\(EVisibility::Hidden\)[\s\S]*CaptureFrame, GFrameCounter \+ 2/,
    );
    NodeAssert.match(
      runtime,
      /GFrameCounter < ReadyFrame[\s\S]*TakeScreenshot\(Game\.ToSharedRef\(\)/,
    );
  },
);

NodeTest.test("Godot feedback uses F3, clear of the editor's Stop key and the SDK form", () => {
  const kit = playtestFiles("godot");
  const script = kit["addons/glitchless_playtest/playtest.gd"];
  NodeAssert.deepEqual(script.match(/\bKEY_F\d+\b/g), ["KEY_F3"]);
  NodeAssert.match(script, /"Feedback {3}F3"/);
  NodeAssert.match(script, /"Close {3}F3"/);
  NodeAssert.doesNotMatch(script, / F8"/);
  NodeAssert.match(kit["GLITCHLESS-PLAYTEST.md"], /Press F3 or click \*\*Feedback\*\*/);
  NodeAssert.doesNotMatch(kit["GLITCHLESS-PLAYTEST.md"], /F8/);
});

NodeTest.test("a kit never writes through a linked folder, or overlays an existing guide", (t) => {
  const dir = temp(t);
  const outside = temp(t);
  NodeFS.symlinkSync(outside, NodePath.join(dir, "addons"), "junction");
  NodeAssert.throws(() => addPlaytestKit(dir, "godot"));
  NodeAssert.deepEqual(NodeFS.readdirSync(outside), []);
  NodeAssert.throws(() => addPlaytestKit(dir, "../outside"));
  NodeFS.writeFileSync(NodePath.join(dir, "GLITCHLESS-PLAYTEST.md"), "unrelated");
  NodeAssert.throws(() => addPlaytestKit(dir, "unity"));
  NodeAssert.ok(!NodeFS.existsSync(NodePath.join(dir, "Assets")));
});

NodeTest.test(
  "local tools read only bundled skill files and add the controls kit to the assigned version",
  async (t) => {
    const root = temp(t);
    const take = NodePath.join(root, "playable-version-1-a3H85g");
    NodeFS.mkdirSync(take);
    const child = NodeChildProcess.spawn(
      process.execPath,
      [
        NodePath.join(import.meta.dirname, "bin/glitchless-build-tools"),
        "glitchless-local",
        "--game-root",
        NodeURL.pathToFileURL(take).href,
        "--board-root",
        root,
      ],
      { cwd: root, timeout: 8000, env: { HOME: root, PATH: "/usr/bin:/bin" } },
    );
    const lines = NodeReadline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const ask = async (method, params, id) => {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params, id }) + "\n");
      if (id) return JSON.parse((await lines.next()).value).result;
    };
    try {
      await ask(
        "initialize",
        {
          protocolVersion: "2025-06-18",
          clientInfo: { name: "test", version: "1" },
          capabilities: {},
        },
        1,
      );
      await ask("notifications/initialized", {});
      const name = "glitchless_playtest_kit";
      const { tools } = await ask("tools/list", {}, 2);
      NodeAssert.ok(tools.some((tool) => tool.name === name));
      const reader = "glitchless_skill_read";
      NodeAssert.equal(tools.find((tool) => tool.name === reader).annotations.readOnlyHint, true);
      let nextId = 10;
      const read = (file) => ask("tools/call", { name: reader, arguments: { file } }, nextId++);
      // Even a game file with the exact advertised name cannot replace a bundled helper.
      const shadow = "game-ui-design/scripts/ui_audit.gd";
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(take, shadow)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(take, shadow), "workspace content");
      for (const key of [
        shadow,
        "character-motion/integration.md",
        "character-motion/scripts/CharacterMotion.h",
        "character-motion/scripts/CharacterTake.h",
        "character-motion/terrain.md",
        "character-motion/scripts/TerrainMotion.h",
        "character-motion/three-terrain.md",
        "character-motion/scripts/terrain-three.mjs",
        "character-motion/scripts/check-terrain.mjs",
        "character-motion/scripts/character-motion.mjs",
        "game-ui-design/references/screens.md",
        "game-ui-design/references/checks.md",
        "codex-image-generation/scripts/sheet_frames.py",
      ]) {
        const reply = await read(key);
        const source = NodePath.join(import.meta.dirname, "../../skills", key);
        NodeAssert.equal(reply.isError, false);
        NodeAssert.equal(
          reply.content[0].text,
          NodeFS.readFileSync(source, "utf8").replaceAll("\r\n", "\n"),
        );
      }
      for (const key of ["../SKILL.md", "constructor", "__proto__", NodePath.join(take, shadow)]) {
        NodeAssert.equal((await read(key)).isError, true);
      }
      NodeAssert.equal(
        NodeFS.readFileSync(NodePath.join(take, shadow), "utf8"),
        "workspace content",
      );
      NodeAssert.deepEqual(NodeFS.readdirSync(take), ["game-ui-design"]);
      const args = { name, arguments: { engine: "godot" } };
      const added = await ask("tools/call", args, 3);
      NodeAssert.ok(added && !added.isError);
      NodeAssert.ok(NodeFS.existsSync(NodePath.join(take, "GLITCHLESS-PLAYTEST.md")));
      NodeAssert.ok(!NodeFS.existsSync(NodePath.join(root, "GLITCHLESS-PLAYTEST.md")));
      NodeAssert.equal((await ask("tools/call", args, 4)).isError, true);
    } finally {
      // Windows holds the test folder open while it is the helper's working directory.
      const stopped =
        child.exitCode === null && child.signalCode === null
          ? NodeEvents.once(child, "close")
          : undefined;
      child.stdin.end();
      await stopped;
    }
  },
);
