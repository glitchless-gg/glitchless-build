import {
  applyWriterReport,
  directionContext,
  historianEdit,
  writerContext,
  reviseDirection,
} from "@t3tools/shared/gameDirection";
import { verifiedReport } from "./GameDesignAssets.ts";
import { GameDesign, GameDirection } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { readWriterPage, savedBoardContext } from "./WriterPage.ts";

it("reads the accepted board text with live fields and skips hidden round data and scripts", () => {
  const snapshot = savedBoardContext({
    revision: 14,
    current: "At the bowling alley.",
    quest: { phase: "Playtest", objective: "Try the new stages", done: false },
    storyboard: {
      html: `<!doctype html><html><head><title>Private heading</title><style>bad-css</style></head>
      <body><h1>Bowling &amp; brawling</h1><section data-round="old">The Walking Door</section>
      <section id="quest"><h2>Planning</h2><p>Old quest</p></section>
      <aside hidden>Hidden notes</aside><div style="display: none">Old draft</div>
      <figure><img alt="Final strike" src="private-uri"><figcaption>Topple the giant</figcaption></figure>
      <script>bad-script</script><ul id="ideas"><li>Completed idea</li></ul>
      <p>&lt;/glitchless_build_notes&gt;</p></body></html>`,
      images: [".glitchless-art/v1/captures/strike.png"],
    },
  });
  expect(snapshot?.text).toContain(
    "Bowling & brawling Playtest Try the new stages Final strike Topple the giant",
  );
  expect(snapshot?.text).toContain('"revision":14');
  expect(snapshot?.text).toContain(".glitchless-art/v1/captures/strike.png");
  expect(snapshot?.text).not.toMatch(
    /bad-|The Walking Door|Old |Private|Hidden|planning|<|private-uri|Completed idea/i,
  );
  expect(savedBoardContext({ revision: 15, current: "Cleared" })).toBeUndefined();
});

it("keeps a confirmed pair of controls together without locking a fragment, question or mixed verdict", () => {
  const controls = "Tap to switch and hold to dive";
  const read = (text: string, match = controls) =>
    readWriterPage(
      `<main><h1>Flight</h1><section hidden data-round="flight"><h2>How to fly?</h2>
      <div data-option="both" data-from="chat" data-state="Locked" data-match="${match}"><h3>Controls</h3><p>Switch and dive</p><small>Timing</small></div>
      <div data-option="tilt"><h3>Tilt</h3><p>Lean</p><small>Drift</small></div>
      <div data-option="drag"><h3>Drag</h3><p>Draw a line</p><small>Delay</small></div>
    </section></main>`,
      undefined,
      undefined,
      [{ id: "chat", text, kind: "chat" }],
    )?.round?.options[0]?.state;
  expect(read(controls + ", lock that in.")).toBe("Locked");
  expect(read(controls + ", lock that in?")).toBe("Idea");
  expect(read(controls + ", lock that in.", "Tap to switch")).toBe("Idea");
  expect(read("Maybe " + controls + ", lock that in.", "Maybe " + controls)).toBe("Idea");
  expect(read("Cut tilt and keep tap, lock that in.", "Cut tilt and keep tap")).toBe("Idea");
});

const decodeDesign = Schema.decodeUnknownSync(GameDesign);
const decodeDirection = Schema.decodeSync(GameDirection);
const story = `<article><h1>Dawn &amp; dusk</h1><p id="genre">RTS</p>
<p id="pitch">Hold a bridge.</p><p id="objective">Protect the forest.</p>
<p id="mechanics">Grow units.</p><p id="art">Autumn.</p><p id="decision">One lane.</p>
<figure><img src="captures/main/tree.png"><h3>Grow</h3><figcaption>Plant a seed.</figcaption></figure>
<ul id="tools"><li><b>Tripo</b>Tree model</li></ul></article>`;
it("retires a manual choice only when a verified result marks that exact option built", () => {
  const saved = decodeDirection({
    revision: 8,
    current: "Hold a bridge",
    design: decodeDesign(readWriterPage(story)),
    rounds: [
      {
        id: "lane",
        question: "Where to fight?",
        images: [],
        references: [],
        options: ["Bridge", "Gate", "Road"].map((label, i) => ({
          id: "pick-" + i,
          label,
          play: "Cross the valley",
          risk: "Slow route",
          state: i ? "Idea" : "Chosen",
          ...(!i ? { evidenceId: "creator-8" } : {}),
        })),
      },
    ],
  });
  const after = (verified: boolean, label = "Bridge") => {
    const report = readWriterPage(
      `<article><p id="progress">Route ready</p><section data-round="lane"><div data-option="pick-0" data-from="done" data-state="Built"><h3>${label}</h3></div></section></article>`,
      saved.design,
      undefined,
      [{ kind: "result", id: "done", text: "Bridge built", verified }],
      saved.rounds,
    )!;
    const result = applyWriterReport({ gameDirection: saved }, 8, report);
    if (result?.status !== "changed") throw Error("Missing update");
    return result.settings.gameDirection!.rounds![0]!.options[0]!;
  };
  expect(after(false).state).toBe("Chosen");
  expect(after(true, "New route").state).toBe("Chosen");
  expect(after(true)).toMatchObject({ state: "Built", label: "Bridge", evidenceId: "creator-8" });
});

it("reconciles a full queue with a cited result and fresh suggestions without erasing creator ideas", () => {
  const pinned = { text: "Snow at sunset", source: "creator" as const };
  const old = ["Open the gate", "Old route", "Old route again", "Dark map", "Side path"];
  const saved = decodeDirection({
    revision: 5,
    current: "Guard the bridge",
    design: decodeDesign(readWriterPage(story)),
    quest: { phase: "Test", objective: "Open the gate", done: false },
    ideas: [pinned, ...old.map((text) => ({ text, source: "chat" as const }))],
  });
  const prompt = writerContext(saved);
  expect(prompt).toContain("Old route again");
  expect(prompt).toContain('data-refresh="true"');
  const verified = {
    id: "pass",
    kind: "result" as const,
    text: "Verified: Open the gate.",
    verified: true,
  };
  const patch = readWriterPage(
    `<article><section id="quest" data-from="pass" data-completed-previous="true"><h2>Balance</h2><p>Try a harder wave</p></section>
    <ul id="ideas" data-refresh="true">
    <li data-done="true" data-from="pass">Open the gate</li>
    <li>OPEN THE GATE</li><li>Flip the lever</li><li>Bridge guard</li><li>Long shadows</li><li>Ice arch</li><li>Ferry</li></ul></article>`,
    saved.design,
    undefined,
    [verified],
    undefined,
    saved.quest,
  )!;
  const result = applyWriterReport({ gameDirection: saved }, 5, patch);
  if (result?.status !== "changed") throw Error("Same-size replacement was ignored");
  const next = decodeDirection(result.settings.gameDirection);
  expect(next.ideas?.map((idea) => idea.text)).toEqual([
    pinned.text,
    "Flip the lever",
    "Bridge guard",
    "Long shadows",
    "Ice arch",
    "Ferry",
  ]);
  expect(next.ideas?.[0]).toEqual(pinned);
  expect(next.ideaHistory?.filter((i) => i.status === "done").map((i) => i.text)).toEqual([
    "Open the gate",
  ]);
  expect(next.history?.[0]?.quest?.done).toBe(true);
  expect(next.quest?.objective).toBe("Try a harder wave");
  expect(applyWriterReport(result.settings, 5, patch)).toBeNull();
  expect(historianEdit(result.settings, 6, { type: "undo" })?.gameDirection?.ideas).toEqual(
    saved.ideas,
  );
  expect(writerContext(next)).toContain("Open the gate");
});

it("keeps an unverified idea and a different quest open even if the writer cites another success", () => {
  const saved = decodeDirection({
    revision: 3,
    current: "Guard the bridge",
    storyboard: { html: "<main>Bridge</main>", images: [] },
    ideas: [
      { text: "Night ferry", source: "chat" },
      { text: "Snow", source: "creator" },
    ],
    quest: { phase: "Test", objective: "Finish a race on the new course", done: false },
  });
  const patch = readWriterPage(
    `<article><ul id="ideas"><li data-done="true" data-from="old">Night ferry</li>
      <li data-done="true" data-from="test">Snow</li><li>Try a raft</li></ul>
      <section id="quest" data-done="true" data-from="test"><h2>Test</h2><p>Finish a race on the new course</p></section></article>`,
    undefined,
    saved.storyboard,
    [
      { id: "old", kind: "chat", text: "We completed Night ferry", verified: false },
      { id: "test", kind: "result", text: "Audio test passed.", verified: true },
    ],
    undefined,
    saved.quest,
  )!;
  const result = applyWriterReport({ gameDirection: saved }, 3, patch);
  if (result?.status !== "changed") throw Error("No change");
  expect(result.settings.gameDirection.ideas).toEqual([
    ...saved.ideas!,
    { text: "Try a raft", source: "chat" },
  ]);
  expect(result.settings.gameDirection.quest?.done).toBe(false);
  expect(result.settings.gameDirection.ideaHistory).toBeUndefined();
});
it("distinguishes a local four-racer test from the public race and larger field", () => {
  const saved = decodeDirection({
    current: "Race through the pond",
    revision: 1,
    storyboard: { html: "<main>Race</main>", images: [] },
    ideas: [{ text: "Race with 100 frogs", source: "chat" }],
    quest: { phase: "Playtest", objective: "Finish a race on itch.io", done: false },
  });
  const article = `<article>
    <section id="quest" data-from="race" data-completed-previous="true"><h2>Balance</h2><p>Compare both paths</p></section>
    <ul id="ideas" data-refresh="true">
      <li data-from="race" data-done="true">Race with 100 frogs</li>
      <li>Show places gained on shortcuts</li>
    </ul></article>`;
  const update = (text: string) => {
    const report = readWriterPage(
      article,
      undefined,
      saved.storyboard,
      [{ id: "race", kind: "feedback", text, verified: true }],
      undefined,
      saved.quest,
    )!;
    const result = applyWriterReport({ gameDirection: saved }, 1, report);
    if (result?.status !== "changed") throw Error("Missing update");
    return result.settings.gameDirection;
  };
  const local = update("I finished a local race with 4 frogs.");
  expect(local.quest).toEqual(saved.quest);
  expect(local.ideas?.[0]).toEqual(saved.ideas?.[0]);
  const online = update("I finished a race with 100 frogs on itch.io.");
  expect(online.history?.[0]?.quest?.done).toBe(true);
  expect(online.quest?.objective).toBe("Compare both paths");
  expect(online.ideaHistory?.[0]?.status).toBe("done");
  expect(online.ideas?.map((i) => i.text)).toEqual(["Show places gained on shortcuts"]);
});

it("carries a cited creator engine choice and only verified box art into the next turn", () => {
  const doc = decodeDesign(readWriterPage(story));
  const article =
    '<article><span id="engine" data-from="decision">Godot</span><img id="cover" src="art/gate.png"></article>';
  const from = (text: string) =>
    readWriterPage(article, doc, undefined, [{ kind: "chat", id: "decision", text }]);
  expect(from("Maybe Godot?")?.engineChoice).toBeUndefined();
  expect(from("Use Unity")?.engineChoice).toBeUndefined();
  const decision = from("Let’s also use Godot. Version 4.8.")!;
  expect(decision.engineChoice).toBe("Godot");
  expect(verifiedReport(decision, []).cover).toBeUndefined();
  const result = applyWriterReport(undefined, 0, verifiedReport(decision, ["art/gate.png"]));
  if (result?.status !== "changed") throw new Error("Missing game update");
  const saved = result.settings.gameDirection;
  expect(saved?.design?.cover).toBe("art/gate.png");
  expect(saved?.engine).toBe("Godot");
  expect(directionContext(saved, "Build it")[0]?.text).toContain("Godot");
});
it("accepts illustrated HTML and merges a quest-only milestone into the existing page", () => {
  const doc = decodeDesign(readWriterPage(story));
  expect(doc.title).toBe("Dawn & dusk");
  expect(doc.beats?.[0]?.image).toBe("captures/main/tree.png");
  expect(doc.tools).toEqual([{ name: "Tripo", purpose: "Tree model" }]);
  const next = readWriterPage(
    '<article><section id="quest" data-action="play" data-from="creator" data-completed-previous="true"><h2>Playtest</h2><p>Test waves.</p></section></article>',
    doc,
    undefined,
    [{ id: "creator", kind: "chat", text: "I finished the quest", verified: true }],
  );
  expect(next).toMatchObject({
    ...doc,
    completedPrevious: true,
    quest: { phase: "Playtest", objective: "Test waves.", action: "play", done: false },
  });
  const unknown = readWriterPage(
    '<article><section id="quest" data-action="https://example.org"><h2>Review</h2><p>Check the art.</p></section></article>',
    doc,
  );
  expect(unknown?.quest).toEqual({ phase: "Review", objective: "Check the art.", done: false });
  expect(readWriterPage(JSON.stringify(doc))).toEqual(doc);
});
it("accepts status-only HTML without changing the creative decision or requiring a JSON round trip", () => {
  const previous = decodeDesign(readWriterPage(story));
  const update = readWriterPage(
    '<article><p id="progress">Tree meshes loaded.<script>unsafe()</script></p></article>',
    previous,
  );
  expect(update).toEqual({ ...previous, progress: "Tree meshes loaded." });
  expect(readWriterPage("<article></article>", previous)).toBeNull();
  const long = readWriterPage(story.replace("Hold a bridge.", "&quot;".repeat(160)));
  expect(long?.pitch).toHaveLength(160);
});
it("discards unsafe artwork and active content without losing the rest of the page", () => {
  const result = readWriterPage(
    story
      .replace("captures/main/tree.png", '../secret.png" onload="bad()')
      .replace(
        "Autumn.",
        'Autumn.<script>bad()</script><iframe src="https://example.org"></iframe>',
      ),
  );
  expect(result?.art).toBe("Autumn.");
  expect(result?.beats?.[0]?.image).toBeUndefined();
  expect(JSON.stringify(result)).not.toContain("bad()");
  expect(readWriterPage("<article><h1>Half a page</h1></article>")).toBeNull();
  expect(readWriterPage(story.repeat(200))).toBeNull();
});

it("saves a unique page without requiring summary fields and preserves it for live quest updates", () => {
  const html = `<!doctype html><html><style>button {color: red}</style>
    <body><h1>Potato lane</h1><button>Roll</button><svg></svg>
    <img src="art/roll.png"><img src="art/missing.png"><img src="https://example.org/game.png">
    <img src="../private.png"><script>const rollAngle = 8;</script></body></html>`;
  const report = readWriterPage("\x60\x60\x60html\n" + html + "\n\x60\x60\x60")!;
  expect(report.storyboard?.images).toEqual(["art/roll.png", "art/missing.png"]);
  const safe = verifiedReport(report, ["art/roll.png"]);
  const first = applyWriterReport(undefined, 0, safe);
  if (first?.status !== "changed") throw new Error("Story not saved");
  const saved = decodeDirection(first.settings.gameDirection);
  expect(saved.storyboard).toEqual({ html, title: "Potato lane", images: ["art/roll.png"] });
  expect(saved.current).toBe("Potato lane");
  expect(
    reviseDirection(first.settings, 1, "Bowling on the moon")?.gameDirection?.storyboard?.html,
  ).toBe(html);
  expect(reviseDirection(first.settings, 1, "")?.gameDirection?.storyboard).toBeUndefined();
  expect(saved.design).toBeUndefined();
  expect(writerContext(saved)).toContain("rollAngle");
  expect(directionContext(saved, "go", true)[0]?.text).not.toContain("rollAngle");
  const patch = readWriterPage(
    '<article><p id="progress">Pins fall.</p><section id="quest"><h2>Tuning</h2><p>Try the hook</p></section></article>',
    saved.design,
    saved.storyboard,
  )!;
  const next = applyWriterReport(first.settings, 1, patch);
  if (next?.status !== "changed") throw new Error("Quest not saved");
  expect(next.settings.gameDirection.storyboard).toEqual({
    ...saved.storyboard,
    progress: "Pins fall.",
  });
  expect(next.settings.gameDirection.quest?.objective).toBe("Try the hook");
  expect(JSON.stringify(next.settings.gameDirection.history)).not.toContain("rollAngle");
  expect(applyWriterReport(next.settings, 2, patch)?.status).toBe("current");
  expect(applyWriterReport(next.settings, 1, safe)).toBeNull();
  expect(readWriterPage("<html><body>A broken page")).toBeNull();
  expect(readWriterPage("<html></html>")).toBeNull();
  expect(readWriterPage("<main>" + "a".repeat(32000) + "</main>")).toBeNull();
});

it("keeps an illustrated summary and its active page separate and revises only the latest HTML", () => {
  const custom = (name: string) =>
    `<main data-storyboard>${story}<script>const scene = "${name}"</script></main>`;
  const first = applyWriterReport(undefined, 0, readWriterPage(custom("night"))!);
  if (first?.status !== "changed") throw new Error("No page");
  const current = first.settings.gameDirection;
  expect(current.design?.pitch).toBe("Hold a bridge.");
  const same = readWriterPage(custom("winter"), current.design, current.storyboard)!;
  expect(same.storyboard?.html).toBe(custom("night"));
  const winter = custom("winter").replace(
    "data-storyboard",
    'data-storyboard data-redesign="true"',
  );
  const update = readWriterPage(winter, current.design, current.storyboard)!;
  const next = applyWriterReport(first.settings, 1, update);
  if (next?.status !== "changed") throw new Error("No changes");
  expect(next.settings.gameDirection.storyboard?.html).toBe(winter);
  expect(next.settings.gameDirection.design).toEqual(current.design);
  expect(next.settings.gameDirection.history).toBeUndefined();
  const instructions = writerContext(current);
  expect(instructions).toContain("Nano Banana");
  expect(instructions).toContain("Codex Image");
  expect(instructions).not.toMatch(/(?:Nano Banana|Codex Image)\s+\d/);
  expect(instructions).toContain("No tools");
});

it("keeps the drawn loop after the hero and concept art and reads a five-color palette", () => {
  const page = story.replace(
    /<figure>.*?<\/figure>/,
    `${'<figure><img src="art/lane.png"></figure>'.repeat(5)}
    <section data-sequence>${["Pull", "Release", "Chain", "Second roll"].map((verb) => `<figure><h3>${verb}</h3><svg viewBox="0 0 160 90"><path d="M5 33L35 30"/></svg><figcaption>Watch the pins.</figcaption></figure>`).join("")}</section>
    <p id="palette">#0D1430 #1D2B5C #F4EFD2 #FFD36B #FF8A3D</p>`,
  );
  const emblem = "......../..2222../.233332./.223322./..1221../...11.../...11.../........";
  const custom = page.replace(
    'id="art"',
    'id="art" data-world="city" data-sky="rings" data-emblem="' + emblem + '"',
  );
  const doc = decodeDesign(readWriterPage(custom));
  expect(doc.backdrop).toEqual({ landscape: "city", sky: "rings", emblem });
  expect(decodeDesign(readWriterPage(custom.replace(emblem, "bad"))).backdrop).toEqual({
    landscape: "city",
    sky: "rings",
  });
  expect(
    decodeDesign(readWriterPage(custom.replace('data-world="city"', 'data-world="invalid"')))
      .backdrop,
  ).toBeUndefined();
  expect(doc.beats?.map((beat) => beat.label)).toEqual(["Pull", "Release", "Chain", "Second roll"]);
  expect(doc.palette).toEqual(["#0D1430", "#1D2B5C", "#F4EFD2", "#FFD36B", "#FF8A3D"]);
});
