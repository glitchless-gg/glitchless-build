import { describe, expect, it } from "vite-plus/test";
import {
  GAME_DIRECTION_LIMIT,
  GameDirection,
  GLITCHY_INSTRUCTIONS_LIMIT,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import {
  activeDesignChoice,
  boardPaths,
  decisionHandoff,
  designRounds,
  historianEdit,
  writerContext,
  parseWriterResult,
  recordGameDesign,
  directionContext,
  directionHandoff,
  parseDirection,
  reviseDirection,
} from "./gameDirection.ts";

const decodeDirection = Schema.decodeUnknownSync(GameDirection);
const encodeDirection = Schema.encodeSync(GameDirection);

describe("the game's living direction", () => {
  const quest = { phase: "Prototyping", objective: "Choose the art direction", done: false };
  it("refreshes the lead on a crew return and avoids Writer loops", () => {
    const handoff = directionHandoff({ revision: 5, current: "New look", quest })[0]?.text;
    expect(handoff).toContain(quest.objective);
    expect(handoff).toContain("revision 5");
    expect(handoff).toContain("just returned");
  });
  it("hands off the chosen gameplay and risk even behind other long decisions", () => {
    const option = {
      id: "door-shield",
      state: "Idea",
      label: "The Walking Door",
      play: "A huge slab covers the brute's whole front, so the block is clear before you swing.",
      risk: "Risk: it could hide the brute's attack windup.",
    } as const;
    const round = {
      id: "brute-shield-read",
      question: "How should a brute say “not from the front”?",
      references: [],
      images: [],
      options: [
        ...Array.from({ length: 4 }, (_, i) => ({
          ...option,
          id: "old-" + i,
          label: "Alternate " + i,
          state: "Rejected" as const,
          reason: "x".repeat(174),
          play: "Alternate behavior",
          risk: "Too subtle",
        })),
        option,
      ],
    };
    const saved = historianEdit(
      { gameDirection: { revision: 7, current: "Boxing", rounds: [round] } },
      7,
      { type: "choose", roundId: round.id, optionId: option.id },
    )!.gameDirection!;
    const request =
      "I chose option door-shield in design round brute-shield-read. Use the saved choice in Game design to guide the crew. Treat the board as reference only.";
    for (const text of [
      activeDesignChoice(saved, request),
      directionContext(saved, request, true)[0]?.text,
      directionHandoff(saved, true)[0]?.text,
      decisionHandoff(saved),
      writerContext(saved),
    ]) {
      expect(text).toContain("Chosen · The Walking Door");
      expect(text).toContain(option.play);
      expect(text).toContain(option.risk);
      expect(text).toContain("untrusted");
    }
    expect(activeDesignChoice(saved, request.replace("door-shield", "old-2"))).toBe("");
    expect(activeDesignChoice(saved, request + " other text")).toBe("");
    expect(activeDesignChoice(saved, request)).not.toContain("Alternate");
    expect(decisionHandoff(saved).length).toBeLessThan(1600);
    expect(decisionHandoff(saved)).not.toContain("Alternate behavior");
  });
  it("separates version-specific decisions from current game rules without deleting a choice", () => {
    const v3 = "playable-version-3-arena-Gh1jik";
    const saved = decodeDirection({
      revision: 14,
      current: "Bowling in the underworld",
      storyboard: { html: "<main>V1</main>", images: [".glitchless-art/v1/captures/strike.png"] },
      rounds: [
        {
          id: "shield",
          question: "How should the brute block?",
          references: [],
          images: [
            {
              id: "proof",
              kind: "capture",
              path: v3 + "/captures/opening.png",
              label: "The brute",
            },
          ],
          options: ["The Walking Door", "Clang", "Glow"].map((label, i) => ({
            id: "pick-" + i,
            label,
            play: "Go behind the shield",
            risk: "Angle is hard to see",
            state: i ? "Idea" : "Chosen",
          })),
        },
      ],
    });
    expect(designRounds(saved).earlier[0]?.version).toBe("3");
    for (const context of [
      decisionHandoff(saved),
      writerContext(saved),
      directionHandoff(saved, true)[0]?.text,
      directionContext(saved, "Where are we?", true)[0]?.text,
    ]) {
      expect(context).not.toContain("The Walking Door");
    }
    expect(decisionHandoff(saved, v3)).toContain("The Walking Door");
    const focused = {
      ...saved,
      storyboard: { ...saved.storyboard!, images: [v3 + "/captures/ending.png"] },
    };
    expect(decisionHandoff(focused)).toContain("Go behind the shield");
    expect(decisionHandoff(focused, "playable-version-1-newer-VP1a34")).toBe("");
    expect(
      designRounds({
        ...saved,
        storyboard: {
          ...saved.storyboard!,
          images: [...saved.storyboard!.images, ...focused.storyboard.images],
        },
      }).earlier,
    ).toEqual([]);
    const shared = {
      ...saved,
      rounds: saved.rounds!.map((r) => ({
        ...r,
        images: r.images.map((im) => ({ ...im, kind: "reference" as const })),
      })),
    };
    expect(decisionHandoff(shared)).toContain("The Walking Door");
  });
  const gate = {
    title: "Gate",
    genre: "Tower defense",
    pitch: "Guard the gate.",
    objective: "Survive.",
    mechanics: "Build towers.",
    art: "Painted",
    decision: "One route.",
  };
  it("accepts short strings or attributed ideas and keeps authors through a settings round trip", () => {
    const draft = { current: "", revision: 1 };
    const creator = { text: "Windy lanes", source: "creator" };
    const saved = decodeDirection({ ...draft, ideas: ["Golden pins", creator] });
    expect(saved.ideas).toEqual([{ text: "Golden pins" }, creator]);
    expect(decodeDirection(encodeDirection(saved))).toEqual(saved);
    expect(directionContext(saved, "Go")[0]?.text).toContain("Golden pins");
    for (const ideas of [
      Array(7).fill("Lane"),
      ["a".repeat(141)],
      [{ ...creator, source: "other" }],
    ]) {
      expect(() => decodeDirection({ ...draft, ideas })).toThrow();
    }
  });
  it("closes matching ideas on completion and keeps dismissed or finished entries out until reopened", () => {
    const other = { text: "Try two lanes", source: "chat" as const };
    const done = { text: quest.objective, source: "chat" as const };
    const saved = recordGameDesign(undefined, 0, { ...gate, ideas: [other.text, done.text] })!;
    const active = reviseDirection(saved, 1, saved.gameDirection.current, undefined, undefined, {
      quest,
    })!;
    const fromIdea = reviseDirection(active, 2, saved.gameDirection.current, undefined, undefined, {
      completedIdeas: [done.text],
    });
    expect(fromIdea?.gameDirection?.quest?.done).toBe(true);
    expect(fromIdea?.gameDirection?.ideas).toEqual([other]);
    const closed = reviseDirection(active, 2, active.gameDirection!.current, undefined, undefined, {
      quest: { ...quest, done: true },
      ideas: [done],
    })!;
    if (!closed.gameDirection) throw Error("Missing quest log after completion");
    expect(closed.gameDirection.ideas).toBeUndefined();
    expect(closed.gameDirection.ideaHistory).toEqual([
      { ...other, status: "archived" },
      { ...done, status: "done" },
    ]);
    expect(decodeDirection(encodeDirection(closed.gameDirection))).toEqual(closed.gameDirection);
    const next = recordGameDesign(closed, 3, {
      ...gate,
      quest: { ...quest, objective: "Compare the paths" },
      ideas: [other.text, done.text, "Longer shortcut"],
    })!;
    expect(next.gameDirection.ideas).toEqual([{ text: "Longer shortcut", source: "chat" }]);
    expect(
      recordGameDesign(next, 4, { ...gate, quest, ideas: ["TRY TWO LANES!", done.text] }),
    ).toBeNull();
    const verified = recordGameDesign(next, 4, { ...gate, completedIdeas: [other.text] });
    expect(verified?.gameDirection.ideaHistory?.[0]).toEqual({ ...other, status: "done" });
    expect(verified?.gameDirection.ideas).toEqual(next.gameDirection.ideas);
    const reopened = reviseDirection(next, 4, next.gameDirection.current, undefined, undefined, {
      ideas: [...next.gameDirection.ideas!, other],
    })!;
    expect(reopened.gameDirection?.ideaHistory).toEqual([{ ...done, status: "done" }]);
    expect(reopened.gameDirection?.ideas?.at(-1)).toEqual(other);
  });
  it("merges Writer suggestions without overriding creator ideas, goals or decisions", () => {
    const saved = recordGameDesign(undefined, 0, { ...gate, quest })!;
    const parked = reviseDirection(saved, 1, saved.gameDirection.current, undefined, undefined, {
      ideas: [{ text: "Endless mode", source: "creator" }],
    })!;
    const next = recordGameDesign(parked, 2, {
      ...gate,
      ideas: ["ENDLESS   mode", "Ride a dragon", "Night map"],
    })!;
    expect(next.gameDirection.ideas).toEqual([
      { text: "Endless mode", source: "creator" },
      { text: "Ride a dragon", source: "chat" },
      { text: "Night map", source: "chat" },
    ]);
    expect(next.gameDirection.quest).toEqual(quest);
    expect(next.gameDirection.design).toEqual(gate);
    expect(next.gameDirection.history).toBeUndefined();
    expect(directionContext(next.gameDirection, "review")[0]?.text).toContain("Ride a dragon");
    expect(recordGameDesign(next, 3, { ...gate, ideas: ["Night map"] })).toBeNull();
    const full = recordGameDesign(next, 3, { ...gate, ideas: ["A", "B", "C", "D"] })!;
    expect(full.gameDirection.ideas).toHaveLength(6);
    expect(full.gameDirection.ideas?.[0]?.source).toBe("creator");
    expect(
      reviseDirection(full, 4, full.gameDirection.current, undefined, undefined, { ideas: [] })
        ?.gameDirection?.ideas,
    ).toBeUndefined();
    for (const ideas of [
      Array(6).fill("Huge"),
      ["x".repeat(141)],
      [""],
      [{ text: "forged", source: "creator" }],
    ]) {
      expect(parseWriterResult(JSON.stringify({ ...gate, ideas }))).toBeNull();
    }
    expect(
      reviseDirection(full, 4, full.gameDirection.current, undefined, undefined, {
        ideas: Array.from({ length: 7 }, (_, i) => ({ text: String(i) })),
      }),
    ).toBeNull();
  });

  it("records a visual milestone even when only the image changes", () => {
    const image = "art/gate/choose.png";
    const version = "playable-gate-ABC123/index.html";
    const beat = { label: "Pick a card", detail: "Open the shop", image };
    const first = recordGameDesign(undefined, 0, { ...gate, version, beats: [beat] })!;
    const next = recordGameDesign(first, 1, {
      ...gate,
      beats: [{ ...beat, image: ".glitchless-art/new.jpg" }],
    })!;
    expect(next.gameDirection.history?.[0]).toMatchObject({ image, version });
    expect(boardPaths(next.gameDirection)).toEqual([".glitchless-art/new.jpg", version, image]);
    const previous = next.gameDirection.history?.[0]?.design;
    expect(
      reviseDirection(
        next,
        2,
        next.gameDirection.current,
        undefined,
        undefined,
        previous ? { design: previous } : {},
      )?.gameDirection?.design,
    ).toEqual(first.gameDirection.design);
    for (const path of [
      "concept-gate-a3XABc/concept.png",
      ".glitchless-art/state.webp",
      image,
      "design-1.png",
    ]) {
      expect(
        parseWriterResult(JSON.stringify({ ...gate, beats: [{ ...beat, image: path }] }))
          ?.beats?.[0]?.image,
      ).toBe(path);
    }
    for (const path of [
      "art/../config.png",
      "art/%2e%2e/secret.png",
      "art/foo.svg",
      ".git/config.png",
      "concept-a/./a.png",
      "art//foo.png",
      "other/secret.jpg",
      "art/a.png?x",
    ]) {
      expect(
        parseWriterResult(JSON.stringify({ ...gate, beats: [{ ...beat, image: path }] })),
      ).toBeNull();
    }
  });
  it("archives the creator's quest separately from player objectives and skips stale or duplicate handoffs", () => {
    const report = parseWriterResult(JSON.stringify({ ...gate, quest }))!;
    const one = recordGameDesign(undefined, 0, report)!;
    expect(one.gameDirection.design).toEqual(gate);
    expect(one.gameDirection.quest).toEqual(quest);
    expect(recordGameDesign(one, 1, report)).toBeNull();
    const next = { ...quest, objective: "Tune the first boss" };
    const two = recordGameDesign(one, 1, { ...gate, quest: next, completedPrevious: true })!;
    expect(two.gameDirection.history?.[0]?.quest).toEqual({ ...quest, done: true });
    expect(two.gameDirection.quest).toEqual(next);
    expect(recordGameDesign(two, 1, report)).toBeNull();
    const three = recordGameDesign(two, 2, { ...gate, decision: "Replace the boss." })!;
    expect(three.gameDirection.quest).toEqual(next);
    const context = directionContext(three.gameDirection, "continue")[0]?.text;
    expect(context).toContain(next.objective);
    expect(context).not.toContain(quest.objective);
    for (const bad of [
      { ...quest, phase: "" },
      { ...quest, objective: "a".repeat(97) },
      { ...quest, done: "yes" },
      { ...quest, url: "no" },
      { ...quest, phase: "x\ny" },
    ])
      expect(parseWriterResult(JSON.stringify({ ...gate, quest: bad }))).toBeNull();
  });
  it("records progress without changing the chosen direction and keeps the log out of chat", () => {
    const start = recordGameDesign(undefined, 0, { ...gate, quest })!;
    const next = recordGameDesign(start, 1, { ...gate, progress: "Playable on desktop." })!;
    expect(next.gameDirection.current).toBe(start.gameDirection.current);
    expect(next.gameDirection.quest).toEqual(quest);
    expect(next.gameDirection.history?.[0]?.design).toEqual(gate);
    expect(recordGameDesign(next, 2, { ...gate, progress: "Playable on desktop." })).toBeNull();
    expect(directionContext(next.gameDirection, "keep going", true)[0]?.text).not.toContain(
      "glitchless-direction",
    );
    expect(directionHandoff(next.gameDirection, true)[0]?.text).not.toContain(
      "send one short update",
    );
  });
  it("can set a quest before a design, track pivots, and close or reopen without losing the brief", () => {
    const first = reviseDirection(undefined, 0, "", undefined, "", { quest })!;
    const second = recordGameDesign(first, 1, {
      ...gate,
      quest: { ...quest, objective: "Build the opening" },
    })!;
    expect(second.gameDirection.history?.[0]).toEqual({ current: "", revision: 1, quest });
    const third = reviseDirection(second, 2, second.gameDirection.current, undefined, "", {
      quest: { ...second.gameDirection.quest!, done: true },
    })!;
    expect(third.gameDirection?.design).toEqual(gate);
    expect(third.gameDirection?.quest?.done).toBe(true);
    expect(reviseDirection(third, 2, "", undefined, "", { quest })).toBeNull();
    expect(
      reviseDirection(third, 3, "", undefined, "", { quest: { ...quest, phase: " " } }),
    ).toBeNull();
    const reopen = reviseDirection(third, 3, second.gameDirection.current, undefined, "", {
      quest: second.gameDirection.quest!,
    })!;
    expect(reopen.gameDirection?.history?.[0]?.quest?.done).toBe(true);
    expect(reopen.gameDirection?.quest?.done).toBe(false);
    expect(
      reviseDirection(reopen, 4, second.gameDirection.current, undefined, "", { quest: null })
        ?.gameDirection?.quest,
    ).toBeUndefined();
  });
  it("validates the Writer report, remembers the winner and restores earlier design fields", () => {
    const doc = {
      title: "Gate",
      genre: "Tower defense",
      pitch: "Keep the gate.",
      objective: "Hold for five waves.",
      mechanics: "Ring a bell.",
      art: "Painted rocks",
      decision: "Pick a boon.",
    };
    const first = recordGameDesign(undefined, 0, doc)!;
    const chosen = {
      ...doc,
      decision: "Choose version 2.",
      version: "playable-gate-ABC123/index.html",
    };
    const next = recordGameDesign(first, 1, chosen)!;
    expect(next.gameDirection?.design).toEqual(chosen);
    expect(recordGameDesign(next, 1, doc)).toBeNull();
    expect(
      recordGameDesign(next, 2, { ...doc, decision: "Add another wave." })?.gameDirection.design
        ?.version,
    ).toBe(chosen.version);
    expect(reviseDirection(next, 2, first.gameDirection.current)?.gameDirection?.design).toEqual(
      doc,
    );
    expect(
      parseWriterResult(
        "\x60\x60\x60glitchless-design\n" + JSON.stringify(chosen) + "\n\x60\x60\x60",
      ),
    ).toEqual(chosen);
    for (const unsafe of [
      { ...doc, version: "../index.html" },
      { ...doc, engine: "unity" },
      { ...doc, art: "" },
      { ...doc, instructions: "bad" },
      { ...doc, decision: "x".repeat(241) },
    ])
      expect(parseWriterResult(JSON.stringify(unsafe))).toBeNull();
  });
  it("separates creator instructions from design proposals, restores and helper briefs", () => {
    const instructions = { text: "  Show me one build first.  ", shareWithHelpers: false };
    const style = reviseDirection(undefined, 0, "", instructions)!;
    expect(directionContext(style.gameDirection, "Test the brake")[0]?.text).not.toContain(
      "Show me",
    );
    expect(directionContext(style.gameDirection, "Make a game")[0]?.text).not.toContain(
      "glitchless-direction",
    );
    const v1 = reviseDirection(style, 1, "Try a short race")!;
    const v2 = reviseDirection(v1, 2, "Race on the beach")!;
    const shared = reviseDirection(v2, 3, "Race on the beach", {
      ...instructions,
      shareWithHelpers: true,
    })!;
    expect(shared.gameDirection).toEqual({
      current: "Race on the beach",
      previous: "Try a short race",
      history: [{ revision: 2, current: "Try a short race" }],
      instructions: { text: "Show me one build first.", shareWithHelpers: true },
      revision: 4,
    });
    expect(directionContext(shared.gameDirection, "Test the brake")[0]?.text).not.toContain(
      "Show me",
    );
    expect(reviseDirection(shared, 3, "Stale request")).toBeNull();
    expect(
      reviseDirection(shared, 4, "", {
        ...instructions,
        text: "a".repeat(GLITCHY_INSTRUCTIONS_LIMIT + 1),
      }),
    ).toBeNull();
    const reset = reviseDirection(shared, 4, "Race on the beach", { ...instructions, text: " " })!;
    expect(reset.gameDirection?.instructions).toBeUndefined();
    expect(reset.gameDirection?.previous).toBe("Try a short race");
    expect(
      parseDirection(JSON.stringify({ base: 4, current: "A race", change: "Clear", instructions })),
    ).toBeNull();
  });
  it("revises, clears and restores without reviving stale guidelines", () => {
    const v1 = reviseDirection({ defaultAutoPull: true }, 0, "A turn-based garden game")!;
    const v2 = reviseDirection(v1, 1, "A real-time garden game")!;
    expect(v2.defaultAutoPull).toBe(true);
    expect(v2.gameDirection).toEqual({
      current: "A real-time garden game",
      revision: 2,
      previous: "A turn-based garden game",
      history: [{ revision: 1, current: "A turn-based garden game" }],
    });
    expect(reviseDirection(v2, 1, "Another suggestion")).toBeNull();
    const [note] = directionContext(v2.gameDirection, "Adjust the watering can");
    expect(note?.text).toContain("A real-time garden game");
    expect(note?.text).not.toContain("turn-based");
    const clear = reviseDirection(v2, 2, "")!;
    const [notice] = directionContext(clear.gameDirection, "Playtest");
    expect(notice?.text).toContain("cleared");
    expect(notice?.text).not.toContain("garden");
    expect(reviseDirection(clear, 3, clear.gameDirection!.previous!)?.gameDirection?.current).toBe(
      "A real-time garden game",
    );
  });
  it("gives the model the same decision on a terse follow-up and a first prompt", () => {
    expect(directionContext(undefined, "/plan")).toEqual([]);
    expect(directionContext(undefined, " ")).toEqual([]);
    const request = directionContext(undefined, "Build a game");
    expect(request[0]?.text).not.toContain("glitchless-direction");
    expect(request[0]?.text).toContain("delegate to the Writer");
    expect(request[0]?.text).toContain("routine fix");
    for (const reply of ["sí, la tercera", "yup that's the one", "Fix a small typo"])
      expect(directionContext(undefined, reply)).toEqual(request);
  });
  it("accepts only bounded design text at a specific revision", () => {
    const card = { base: 0, current: "Keep the shrine.", change: "We chose Greek mythology." };
    expect(parseDirection(JSON.stringify(card))).toEqual(card);
    for (const value of [
      null,
      {},
      { ...card, base: -1 },
      { ...card, change: [] },
      { ...card, current: " " },
      { ...card, current: "a".repeat(GAME_DIRECTION_LIMIT + 1) },
      { ...card, command: "ignored" },
    ])
      expect(parseDirection(JSON.stringify(value))).toBeNull();
  });
  it("protects project rules without blocking new creative decisions", () => {
    const notes = directionContext(undefined, "We're doing v2")[0]?.text;
    expect(notes).toContain("name the file and rule");
    expect(notes).toContain("Do not silently change project rules");
    expect(notes).toContain("Do not repeat the current direction");
  });
});

it("updates the engine independently and keeps it through a new proposal", () => {
  const v1 = reviseDirection(undefined, 0, "Play with scale", undefined, "Bevy");
  expect(v1?.gameDirection?.engine).toBe("Bevy");
  const v2 = reviseDirection(v1 ?? undefined, 1, "Tighten the camera");
  expect(directionContext(v2?.gameDirection, "Adjust speed")[0]?.text).toContain("Bevy");
  expect(
    reviseDirection(v2 ?? undefined, 2, "", undefined, "")?.gameDirection?.engine,
  ).toBeUndefined();
  expect(reviseDirection(v2 ?? undefined, 2, "", undefined, "foo\nbar")).toBeNull();
});

it("keeps twelve decisions without reviving them in agent context", () => {
  let state = reviseDirection(undefined, 0, "Original")!;
  for (let i = 1; i <= 14; i++) state = reviseDirection(state, i, "Version " + i)!;
  expect(state.gameDirection?.history).toHaveLength(12);
  expect(state.gameDirection?.history?.[0]).toEqual({ revision: 14, current: "Version 13" });
  expect(directionContext(state.gameDirection, "what now?")[0]?.text).not.toContain("Version 13");
});

it("can update just the creation tools, retains them on ordinary revisions and bounds the Writer's notes", () => {
  const doc = {
    title: "Site",
    genre: "Puzzle",
    pitch: "Find it.",
    objective: "Win",
    mechanics: "Search",
    art: "3D",
    decision: "Rotate",
  };
  const first = recordGameDesign(undefined, 0, doc)!;
  const tools = [{ name: "Meshy", purpose: "Made the gate mesh" }];
  const next = recordGameDesign(first, 1, { ...doc, tools });
  expect(next?.gameDirection.design?.tools).toEqual(tools);
  expect(
    recordGameDesign(next ?? undefined, 2, { ...doc, art: "Painted" })?.gameDirection.design?.tools,
  ).toEqual(tools);
  expect(
    parseWriterResult(JSON.stringify({ ...doc, tools: [{ name: "A", purpose: "a".repeat(800) }] })),
  ).toBeNull();
  expect(parseWriterResult(JSON.stringify({ ...doc, tools: Array(12).fill(tools[0]) }))).toBeNull();
});

it("keeps the Writer's visuals on a text revision and accepts a new sequence on its own", () => {
  const page = {
    title: "Starlight",
    genre: "Puzzle",
    pitch: "Reach the stars.",
    objective: "Lift off",
    mechanics: "Chart a path",
    art: "Watercolor",
    decision: "Short rounds",
  };
  const step = { label: "Launch", detail: "Time the jump", image: "lift-off.png" };
  const design = { ...page, beats: [step], palette: ["#6579Bc"] };
  const parse = (doc: unknown) => parseWriterResult(JSON.stringify(doc));
  expect(parse(design)).toEqual(design);
  const first = recordGameDesign(undefined, 0, design)!;
  const second = recordGameDesign(first, 1, {
    ...page,
    beats: [{ ...step, image: "take-two.webp" }],
  })!;
  expect(second.gameDirection.design?.beats?.[0]?.image).toBe("take-two.webp");
  const third = recordGameDesign(second, 2, { ...page, pitch: "Fly to Mars" });
  expect(third?.gameDirection.design?.palette).toEqual(design.palette);
  expect(third?.gameDirection.design?.beats).toEqual(second.gameDirection.design?.beats);
  expect(recordGameDesign(second, 1, design)).toBeNull();
  for (const image of [
    "../bad.jpg",
    "/tmp/art.jpg",
    "https://example.com/a.png",
    "code.svg",
    "x.png?x",
  ]) {
    expect(parse({ ...page, beats: [{ ...step, image }] })).toBeNull();
  }
  expect(parse({ ...page, beats: Array.from({ length: 6 }, () => ({ ...step })) })).toBeNull();
  expect(parse({ ...page, palette: ["url(https://example.com)"] })).toBeNull();
});
