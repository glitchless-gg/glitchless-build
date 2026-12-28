import { playLaunches } from "./playTarget";
import { expect, it } from "vite-plus/test";
import {
  playableVersions,
  playVersion,
  storyboardTakes,
  storyDraft,
  readStudyControls,
  studyChanges,
} from "./storyboard";
import * as DateTime from "effect/DateTime";

function lastPlayable(...args: Parameters<typeof playableVersions>) {
  return playableVersions(...args)[0]?.path;
}

it("offers a chosen game or a finished build, skipping open jobs and blank starters", () => {
  const older = "playable-a-ABC123";
  const newer = "playable-b-DEF123";
  const entries = [
    { kind: "file", path: "index.html" },
    { kind: "file", path: "mockup-test.html" },
    { kind: "directory", path: older, playable: true },
    { kind: "directory", path: newer, playable: true },
  ] as const;
  const takes = storyboardTakes(entries);
  const a = {
    glitchlessFolder: older,
    status: "completed",
    completedAt: DateTime.makeUnsafe(1200),
  } as const;
  const b = {
    glitchlessFolder: newer,
    status: "completed",
    completedAt: DateTime.makeUnsafe(1800),
  } as const;
  expect(lastPlayable(entries, takes, [b, a], undefined, true)).toBe(newer + "/index.html");
  expect(lastPlayable(entries, takes, [b, a], undefined, false)).toBe("index.html");
  expect(lastPlayable(entries, takes, [b, a], older + "/index.html", false)).toBe(
    older + "/index.html",
  );
  expect(
    lastPlayable(entries, takes, [{ ...b, status: "running" }, a], newer + "/index.html", true),
  ).toBe(older + "/index.html");
  expect(
    lastPlayable(
      entries,
      takes,
      [
        { ...a, status: "cancelled" },
        { ...b, status: "waiting" },
      ],
      "mockup-test.html",
      true,
    ),
  ).toBeUndefined();
  expect(lastPlayable([], [], [], "../other/index.html", false)).toBeUndefined();
});
it("recognizes an interrupted version finished by another builder while the second version is still running", () => {
  const folder = "playable-version-1-ABC123";
  const next = "playable-version-2-DEF123";
  const entries = [
    { kind: "file", path: "index.html", playableModifiedAt: 4000 },
    { kind: "directory", path: folder, playable: true, playableModifiedAt: 2000 },
    { kind: "directory", path: next, playable: true, playableModifiedAt: 3000 },
  ] as const;
  const interrupted = {
    glitchlessFolder: folder,
    status: "interrupted",
    completedAt: DateTime.makeUnsafe(1000),
  } as const;
  const running = { glitchlessFolder: next, status: "running", completedAt: null } as const;
  const finished = {
    glitchlessSharedWriter: true,
    status: "completed",
    startedAt: DateTime.makeUnsafe(1500),
    completedAt: DateTime.makeUnsafe(2500),
  } as const;
  const ready = (...helpers: Parameters<typeof playableVersions>[2]) =>
    playableVersions(
      entries,
      storyboardTakes(entries),
      [interrupted, running, ...helpers],
      undefined,
      true,
    ).map((t) => t.path);
  const page = folder + "/index.html";
  expect(ready()).toEqual([]);
  expect(ready({ ...finished, glitchlessRole: "artist" })).toEqual([]);
  expect(ready({ ...finished, startedAt: DateTime.makeUnsafe(2100) })).toEqual([]);
  expect(ready({ ...finished, completedAt: DateTime.makeUnsafe(1900) })).toEqual([]);
  expect(ready(finished)).toEqual([page]);
  expect(ready(finished, { ...running, glitchlessFolder: folder })).toEqual([]);
  expect(ready({ ...finished, glitchlessSharedWriter: false, glitchlessFolder: folder })).toEqual([
    page,
  ]);
});

it("offers a stopped helper's version once the lead saves it in the version list", () => {
  const folder = "playable-version-4-stage-cut-ABC123";
  const path = folder + "/index.html";
  const entries = [
    { kind: "directory", path: folder, playable: true, playableModifiedAt: 900 },
  ] as const;
  const stopped = {
    glitchlessFolder: folder,
    status: "interrupted",
    completedAt: DateTime.makeUnsafe(1000),
  } as const;
  const shown = (listedAt: number, ...later: Parameters<typeof playableVersions>[2]) => {
    const route = { id: "v4", name: "V4", engine: "web", path, stamp: "0".repeat(32) } as const;
    const listed = [{ ...route, preferred: true, listedAt }];
    const jobs = [stopped, ...later];
    const pages = playableVersions(
      entries,
      storyboardTakes(entries),
      jobs,
      undefined,
      true,
      listed,
    );
    return playLaunches(listed, pages, jobs, [], "web", true).versions.map((v) => v.path);
  };
  expect(shown(999)).toEqual([]);
  expect(shown(1001)).toEqual([path]);
  expect(shown(1001, { ...stopped, status: "running", completedAt: null })).toEqual([]);
});

it("leaves out a version the creator asked to remove, even as the saved design pick", () => {
  const [v1, v2] = ["playable-version-1-reel-ABC123", "playable-version-2-opus-DEF123"] as const;
  const entries = [v1, v2].map((path) => ({
    kind: "directory" as const,
    path,
    playable: true,
    playableModifiedAt: 1000,
  }));
  const jobs = [v1, v2].map((glitchlessFolder) => ({
    glitchlessFolder,
    status: "completed" as const,
    completedAt: DateTime.makeUnsafe(1500),
  }));
  const shown = (hidden: boolean, listed = [v1, v2]) => {
    const routes = listed.map((folder) => ({
      id: folder,
      name: folder,
      engine: "web" as const,
      path: folder + "/index.html",
      stamp: "0".repeat(32),
      listedAt: 2000,
      ...(folder === v2 ? { preferred: true } : hidden ? { hidden } : {}),
    }));
    const pick = v1 + "/index.html";
    const pages = playableVersions(entries, storyboardTakes(entries), jobs, pick, true, routes);
    const play = playLaunches(routes, pages, jobs, [], "web", true, pick);
    return [play.versions.map((v) => v.path.split("/")[0]), play.pending];
  };
  expect(shown(true)).toEqual([[v2], undefined]);
  expect(shown(false)).toEqual([[v2, v1], undefined]);
  // Leaving a finished version out of the list is an oversight, not a request to remove it.
  expect(shown(true, [v2])).toEqual([[v2, v1], undefined]);
});

it("keeps the higher delivered version when an earlier worker finishes late", () => {
  const v2 = "playable-build-v2-grapple-ABC123";
  const v7 = "playable-build-v7-sunset-XYZ123";
  const entries = [v2, v7].map((path) => ({
    kind: "directory" as const,
    path,
    playable: true,
    playableModifiedAt: path === v2 ? 1000 : 3500,
  }));
  const takes = storyboardTakes(entries);
  const delivered = entries.map(({ path }) => ({
    glitchlessFolder: path,
    status: "completed" as const,
    completedAt: DateTime.makeUnsafe(path === v2 ? 4000 : 3000),
  }));
  const older = v2 + "/index.html";
  const newer = v7 + "/index.html";
  expect(playableVersions(entries, takes, delivered, undefined, true).map((v) => v.path)).toEqual([
    newer,
    older,
  ]);
  expect(lastPlayable(entries, takes, delivered, older, true)).toBe(older);
  const writing = { glitchlessFolder: v7, status: "running" as const, completedAt: null };
  expect(lastPlayable(entries, takes, [...delivered, writing], undefined, true)).toBe(older);
  // A new edit after both workers finish is a new candidate in its own right.
  const edited = entries.map((e) => (e.path === v2 ? { ...e, playableModifiedAt: 5000 } : e));
  expect(lastPlayable(edited, takes, delivered, undefined, true)).toBe(older);
});

it("reopens the latest eligible build after an unrelated turn or a cold start", () => {
  const take = (path: string, playableModifiedAt: number) => ({
    kind: "directory" as const,
    path,
    playable: true,
    playableModifiedAt,
  });
  const first = take("playable-version-1-ABC123", 1000);
  const latest = take("playable-version-3-DEF123", 3000);
  const older = take("playable-version-2-GHI123", 2000);
  const restored = take("playable-recovery-XYZ123", 5000);
  const entries = [first, latest, older, restored];
  const takes = storyboardTakes(entries);
  const page = latest.path + "/index.html";
  const root = { kind: "file" as const, path: "index.html", playableModifiedAt: 1500 };
  const original = [first, latest, older];
  expect(
    playableVersions([root, ...entries], takes, [], undefined, false).map((v) => v.path),
  ).toEqual([page, older.path + "/index.html", "index.html", first.path + "/index.html"]);
  expect(
    playableVersions(
      [root, ...entries],
      takes,
      [{ glitchlessFolder: older.path, status: "running", completedAt: null }],
      first.path + "/index.html",
      true,
    ).map((v) => v.path),
  ).toEqual([first.path + "/index.html", page]);
  expect(lastPlayable(original, storyboardTakes(original), [], undefined, true)).toBe(page);
  expect(lastPlayable(entries, takes, [], undefined, true)).toBe(page);
  // A newer finish can come from a worker editing scripts without rewriting index.html.
  expect(
    lastPlayable(
      entries,
      takes,
      [
        {
          glitchlessFolder: older.path,
          status: "completed",
          completedAt: DateTime.makeUnsafe(3500),
        },
      ],
      undefined,
      true,
    ),
  ).toBe(older.path + "/index.html");
  expect(lastPlayable([root, ...entries], takes, [], undefined, false)).toBe(page);
  expect(
    lastPlayable([{ ...root, playableModifiedAt: 4000 }, ...entries], takes, [], undefined, false),
  ).toBe("index.html");
  expect(lastPlayable([root, ...entries], takes, [], "index.html", false)).toBe("index.html");
  expect(lastPlayable(entries, takes, [], first.path + "/index.html", true)).toBe(
    first.path + "/index.html",
  );
  expect(
    lastPlayable(
      entries,
      takes,
      [{ glitchlessFolder: latest.path, status: "running", completedAt: null }],
      undefined,
      true,
    ),
  ).toBe(older.path + "/index.html");
});
import { gameInterview, gameQuestion, referencedLooks } from "@t3tools/shared/gameDirection";

it("keeps a short interview together and rejects invalid or repeated choices", () => {
  const block = (...questions: unknown[]) =>
    "\x60\x60\x60glitchless-choice\n" + JSON.stringify({ questions }) + "\n\x60\x60\x60";
  const goal = { question: "Which goal?", options: ["Escape", "Explore"] };
  const look = { question: "Which look?", options: ["Neon", "Watercolor"] };
  expect(gameInterview(block(goal, look))).toEqual([goal, look]);
  expect(gameInterview(block(goal, goal))).toBeNull();
  expect(gameInterview(block(goal, { ...look, options: ["/run", "Rain"] }))).toBeNull();
  expect(gameInterview("Notes: " + block(goal, look))).toBeNull();
});
it("turns labelled provider questions into editable options and leaves arbitrary lists alone", () => {
  const example =
    "### Living Brief\n- sample\n### Question 3 (one more) — What should feel *epic*?\n\nWhich one?\n1. **Stone towers** — Use shadows.\n2. **Ink and paper** — Brushwork\n3. **Bronze** — Golden light";
  expect(gameQuestion(example)).toEqual({
    question: "What should feel epic?",
    options: ["Stone towers", "Ink and paper", "Bronze"],
  });
  const block = (options: string[]) =>
    ["```glitchless-choice", JSON.stringify({ question: "Where?", options }), "```"].join("\n");
  expect(gameQuestion(block(["Forest", "Caves"]))?.options).toEqual(["Forest", "Caves"]);
  for (const text of [
    block(["one"]),
    block(["a", "/run"]),
    block(["a", "a"]),
    block(["Click", "https://site"]),
    "1. make this\n2. make that",
    "### Question 1 — Which?\n1. first\n3. second",
    "```\n" + example + "\n```",
  ])
    expect(gameQuestion(text)).toBeNull();
});
it("binds local takes and filters notes before making an editable feedback draft", () => {
  const takes = storyboardTakes(
    [
      "storyboard-b.html",
      "storyboard-a.html",
      "storyboard-a.webp",
      "mockup.html",
      "../mockup.html",
      "storyboard-../secret.html",
      "storyboard-a.html#x",
      "index.html",
      "https://a",
      "x.html",
    ].map((path) => ({ path, kind: "file" })),
  );
  expect(takes.map((t) => t.name)).toEqual(["mockup", "a", "b"]);
  expect(takes[1]?.poster).toBe("storyboard-a.webp");
  const text = storyDraft(
    takes,
    { "storyboard-a.html": "brighter", "stale.html": "wrong" },
    takes[2]!,
    true,
  );
  expect(text).toContain("storyboard-b.html");
  expect(text).toContain("Lock this version in");
  expect(text).toContain("Writer");
  expect(text).toContain("brighter");
  expect(text).not.toContain("wrong");
});

it("shares only the matching visual titles when a swarm refers to them", () => {
  const options = ["Gold", "Storm", "Fresco"];
  const messages = [
    {
      id: "a",
      role: "assistant",
      text: "### Question 3 — Which visual mood?\n1. **Gold** — detail\n2. **Storm** — detail\n3. **Fresco** — detail",
    },
    { id: "b", role: "user", text: "zerg all three" },
  ];
  const title = referencedLooks("zerg all 3", 3, messages, "b");
  for (const option of options) expect(title).toContain(option);
  expect(title).not.toContain("detail");
  expect(referencedLooks("zerg all 3", 2, messages, "b")).toBeUndefined();
  expect(referencedLooks("start three agents", 3, messages, "b")).toBeUndefined();
  expect(referencedLooks("zerg all 3", 3, messages, "a")).toBeUndefined();
  expect(
    referencedLooks(
      "zerg all 3",
      3,
      messages.map((m) => ({ ...m, role: "user" })),
      "b",
    ),
  ).toBeUndefined();
});

it("accepts bounded numeric tuning controls from previews and drafts only changes", () => {
  const speed = { label: "Wave speed %", min: 10, max: 300, value: 100 };
  const damage = { label: "Damage", min: 0, max: 10, value: 3 };
  const controls = readStudyControls([{ ...speed, action: "ignore" }, damage]);
  expect(controls).toEqual([speed, damage]);
  for (const value of [
    [],
    {},
    null,
    [speed, speed],
    [speed, damage, damage, speed],
    [null],
    [{ ...speed, label: "/run" }],
    [{ ...speed, label: "Ship\nthis" }],
    [{ ...speed, min: -10001 }],
    [{ ...speed, max: 10 }],
    [{ ...speed, value: NaN }],
    [{ ...speed, value: 110.2 }],
    [{ ...speed, value: 400 }],
  ]) {
    expect(readStudyControls(value)).toBeNull();
  }
  const config = { controls: controls!, values: [115, 3] };
  expect(studyChanges(config)).toEqual(["Wave speed % = 115"]);
  const takes = storyboardTakes([{ kind: "file", path: "mockup.html" }]);
  const draft = storyDraft(takes, {}, takes[0]!, true, {}, { "mockup.html": config });
  expect(draft).toContain("Wave speed % = 115");
  expect(draft).not.toContain("Damage");
});

it("shows only verified ready prototypes and preserves all playable versions", () => {
  const path = "playable-gold-abc123";
  const takes = storyboardTakes([
    { path, kind: "directory", playable: true },
    { path: "playable-waiting-abc124", kind: "directory" },
    { path: "../playable-other-abc125", kind: "directory", playable: true },
    { path: "playable-ignore-abc126", kind: "file", playable: true },
    ...Array.from({ length: 13 }, (_, i) => ({
      path: "playable-version-" + i + "-def123",
      kind: "directory" as const,
      playable: true,
    })),
  ]);
  expect(takes).toHaveLength(14);
  expect(takes[0]?.path).toEqual(path + "/index.html");
  expect(takes.at(-1)?.name).toBe("version 12");
  const page = takes.at(-1)!.path;
  expect(playVersion([], page)).toBe("v12");
  expect(playVersion([], page, "v0.3.1")).toBe("v0.3.1");
  expect(playVersion([{ path: page, name: "Version 4: Full Anime HD" }], page)).toBe("v4");
  expect(
    playVersion([{ path: page, name: "Version 4: Full Anime HD" }], "index.html"),
  ).toBeUndefined();
});
