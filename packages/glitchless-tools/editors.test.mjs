import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { editorRequest } from "./editors.mjs";

NodeTest.test(
  "editor bridges reject arbitrary commands, paths, overwrites and missing project scopes before launch",
  async (t) => {
    const base = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "editor-guard-"));
    t.after(() => NodeFS.rmSync(base, { recursive: true, force: true }));
    const root = NodePath.join(base, "game");
    NodeFS.mkdirSync(root);
    for (const name of ["sprite.png", "project.godot", "scene.blend", "out.glb", "existing.json"]) {
      NodeFS.writeFileSync(NodePath.join(root, name), "keep");
    }
    NodeFS.writeFileSync(NodePath.join(base, "outside.blend"), "keep");
    NodeFS.linkSync(NodePath.join(base, "outside.blend"), NodePath.join(root, "alias.blend"));
    NodeFS.symlinkSync(base, NodePath.join(root, "link"), "junction");
    const blender = { action: "export", file: "scene.blend", output: "out.glb" };
    for (const [id, args] of [
      ["godot-mcp", { action: "playtest", frames: 90000 }],
      ["godot-mcp", { action: "check_script", file: "../unsafe.gd" }],
      ["blender-mcp", blender],
      ["blender-mcp", { action: "inspect", file: "scene.blend", code: "arbitrary" }],
      ["blender-mcp", { action: "inspect", file: "link/outside.blend" }],
      ["blender-mcp", { action: "inspect", file: "alias.blend" }],
      ["blender-mcp", { ...blender, output: "link/save.glb" }],
      ["blender-mcp", { ...blender, output: "../save.glb" }],
      ["aseprite-mcp", { action: "sheet", file: "sprite.png", output: "existing.png" }],
      ["aseprite-mcp", { action: "sheet", file: "sprite.png", output: "{frame}.png" }],
      ["aseprite-mcp", { action: "sheet", file: "sprite.png", output: "--frame.png" }],
      ["aseprite-mcp", { action: "inspect", file: "/tmp/input.png" }],
    ]) {
      const result = await editorRequest(id, args, root, "does-not-exist");
      NodeAssert.equal(result.isError, true);
      NodeAssert.match(result.content[0].text, /Check the action|Choose a/);
    }
    const noGame = await editorRequest("blender-mcp", blender, undefined, "does-not-exist");
    NodeAssert.equal(noGame.isError, true);
    NodeAssert.match(noGame.content[0].text, /Select a game/);
    NodeAssert.equal(NodeFS.readFileSync(NodePath.join(root, "out.glb"), "utf8"), "keep");
  },
);
