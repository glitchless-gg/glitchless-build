import type { ProjectScript } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import {
  gamePagePath,
  phoneTestBrief,
  playLaunches,
  localActionPreview,
  resolvePlayTarget,
  reviewedActionExists,
} from "./playTarget";

const build: ProjectScript = {
  id: "mobile",
  name: "Test on phone",
  command: "./build-for-device",
  icon: "build",
  runOnWorktreeCreate: false,
};

it("opens a web project without relying on a running development server", () => {
  expect(resolvePlayTarget(null, "web", [build])).toEqual({ kind: "page", path: "index.html" });
  expect(resolvePlayTarget({ kind: "page", path: " dist\\My Game.HTM " }, "godot", [])).toEqual({
    kind: "page",
    path: "dist/My Game.HTM",
  });
});

it("only accepts relative HTML entry points in a game folder", () => {
  for (const bad of [
    "",
    "x.js",
    "//host/index.html",
    "/index.html",
    "C:\\game\\index.html",
    "http://localhost:8157/index.html",
    "javascript:alert(0)//test.html",
    "~/index.html",
    "../secret.html",
    ".git/index.html",
    "..\\x.html",
    "a/./x.html",
    "a//x.html",
    "a/%2e%2e/private.html",
    "dir /x.html",
    "game\nname.html",
    "asset?url=x.html",
    "a#foo.html",
    "\u202eevil.html",
    "a".repeat(4096) + ".html",
  ]) {
    expect(gamePagePath(bad), bad).toBeNull();
    expect(resolvePlayTarget({ kind: "page", path: bad }, "web", [build]), bad).toBeNull();
  }
});

it("never guesses a command, even with one action or a stale preference", () => {
  for (const profile of [
    "unknown",
    "new",
    "godot",
    "unity",
    "unreal",
    "roblox",
    "other",
  ] as const) {
    expect(resolvePlayTarget(null, profile, [build])).toBeNull();
  }
  const saved = { kind: "script", id: build.id } as const;
  expect(resolvePlayTarget(saved, "web", [])).toBeNull();
  expect(resolvePlayTarget(saved, "web", [build])).toEqual({ kind: "script", script: build });
});

it("invalidates a review after deletion, command or preview changes", () => {
  expect(reviewedActionExists(build, [{ ...build }])).toBe(true);
  expect(reviewedActionExists(build, [])).toBe(false);
  for (const change of [
    { id: "replacement" },
    { command: "another-command" },
    { previewUrl: "http://localhost:5555" },
    { autoOpenPreview: true },
    { stopOnSettle: true },
    { name: "release" },
  ]) {
    expect(reviewedActionExists(build, [{ ...build, ...change }])).toBe(false);
  }
});

it("only opens a configured loopback preview after review", () => {
  const preview = { ...build, autoOpenPreview: true };
  expect(localActionPreview({ ...build, previewUrl: "localhost:3000" })).toBeNull();
  expect(localActionPreview({ ...preview, previewUrl: "localhost:8157" })).toBe(
    "http://localhost:8157/",
  );
  expect(localActionPreview({ ...preview, previewUrl: "http://127.0.0.1:3030/foo" })).toBe(
    "http://127.0.0.1:3030/foo",
  );
  for (const previewUrl of [
    "https://example.org",
    "https://localhost.example.org",
    "file:///tmp/game.html",
    "javascript:open()",
    "http://user@localhost",
    "http://localhost@other.dev",
    " ",
    "http://[",
  ]) {
    expect(localActionPreview({ ...preview, previewUrl }), previewUrl).toBeNull();
  }
});

it("keeps device transfers behind approval", () => {
  expect(phoneTestBrief()).toContain("Do not change signing, install or transfer anything");
});

const godot = {
  id: "one",
  name: "Version 1",
  engine: "godot",
  path: "playable-forest-123ABC/project.godot",
  stamp: "a".repeat(32),
} as const;
const second = {
  ...godot,
  id: "two",
  name: "Version 2",
  engine: "unity",
  path: "playable-river-345ZZZ/ProjectSettings/ProjectVersion.txt",
} as const;
const web = {
  ...godot,
  id: "three",
  engine: "web",
  name: "Beach",
  path: "build/index.html",
} as const;

it("leaves an unfinished worker out and follows the selected version across engine changes", () => {
  const jobs = [
    { glitchlessFolder: "playable-forest-123ABC", status: "completed" },
    { glitchlessFolder: "playable-river-345ZZZ", status: "running" },
  ];
  const available = playLaunches(
    [godot, { ...second, preferred: true }],
    [],
    jobs,
    [],
    "web",
    true,
  );
  expect(available.routes).toEqual([godot]);
  expect(available.primary).toBe(godot);
  expect(available.project).toBe("godot");
  jobs[1]!.status = "completed";
  const chosen = playLaunches([godot, { ...second, preferred: true }], [], jobs, [], "godot", true);
  expect(chosen.primary?.id).toBe("two");
  expect(chosen.project).toBe("unity");
  expect(chosen.routes).toHaveLength(2);
});

it("opens a custom engine's browser export and keeps other native choices in the picker", () => {
  const available = playLaunches([web, godot], [], [], [], "other", true);
  expect(available.project).toBe("web");
  expect(available.versions[0]?.path).toBe(web.path);
  expect(available.routes).toEqual([godot]);
});

it("uses completion time across native handoffs, while honoring an explicit default", () => {
  const jobs = [
    {
      glitchlessFolder: "playable-forest-123ABC",
      status: "completed",
      completedAt: DateTime.makeUnsafe(3000),
    },
    {
      glitchlessFolder: "playable-river-345ZZZ",
      status: "completed",
      completedAt: DateTime.makeUnsafe(2000),
    },
  ];
  const old = { ...second, engine: "godot" as const, path: "playable-river-345ZZZ/project.godot" };
  expect(playLaunches([old, godot], [], jobs, [], "godot", false).primary?.id).toBe(godot.id);
  expect(
    playLaunches([{ ...old, preferred: true }, godot], [], jobs, [], "godot", false).primary?.id,
  ).toBe(old.id);
});

it("merges a mapped web export once and drops starter, unknown action and unsafe targets", () => {
  const available = playLaunches(
    [
      godot,
      { ...web, path: "index.html" },
      { ...web, path: "../bad.html" },
      { ...web, preferred: true },
      { ...second, action: "unknown", path: "" },
    ],
    [{ path: web.path, name: "", time: 5 }],
    [],
    [],
    "godot",
    true,
  );
  expect(available.primary).toBeUndefined();
  expect(available.project).toBe("web");
  expect(available.versions).toEqual([{ path: web.path, name: "Beach", time: 5 }]);
  expect(available.routes).toEqual([godot]);
});

it.each(["godot", "unreal", "unity", "roblox", "custom"] as const)(
  "selects a preferred %s launch and preserves browser alternatives",
  (engine) => {
    const mapped = { ...second, engine, preferred: true, action: build.id, path: "" };
    const result = playLaunches([web, mapped], [], [], [build], "web", false);
    expect(result.primary).toEqual(mapped);
    expect(result.project).toEqual(engine === "custom" ? "other" : engine);
    expect(result.versions[0]?.path).toBe(web.path);
  },
);
