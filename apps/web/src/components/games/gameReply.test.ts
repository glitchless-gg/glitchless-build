import { describe, expect, it } from "vite-plus/test";
import { inferGameReply, parseGameReply } from "./gameReply";

describe("Glitchy reply protocol", () => {
  it("accepts localized captions, separate lines and deduplicated capabilities", () => {
    const body = "Estos son los últimos cambios.";
    for (const gap of [" ", "\n", " · ", "\r\n"]) {
      expect(
        parseGameReply(
          body + "\n\n[Comparar](glitchy:versions)" + gap + "[Ver arte](glitchy:assets) \n",
        ),
      ).toEqual({
        text: body,
        plain: body,
        panels: [{ kind: "versions" }, { kind: "assets" }],
      });
    }
    expect(parseGameReply("Hi.\n[Crew](glitchy:crew) [Team](glitchy:crew)")?.panels).toEqual([
      { kind: "crew" },
    ]);
  });

  it("keeps copyable bullets and turns only short, distinct paths into choices", () => {
    const raw = "Start small.\n\n- **Spark** → Storm\n- Spark -> Arc → Thunder";
    expect(parseGameReply(raw + "\n\n[Choose](glitchy:progression)")).toEqual({
      text: "Start small.",
      plain: raw,
      panels: [
        {
          kind: "progression",
          paths: [
            ["Spark", "Storm"],
            ["Spark", "Arc", "Thunder"],
          ],
        },
      ],
    });
    for (const next of [
      "A → B",
      "X → ",
      "A → B → C → D → E",
      "<svg> → B",
      "x → https://example.org",
      "x → [play](file:///foo)",
      "x → " + "y".repeat(65),
      "x → \u202efoo",
      "a → b\n- c → d\n- e → f\n- g → h",
    ]) {
      const text = ("Choose.\n- A → B\n- " + next).trimEnd();
      expect(parseGameReply(text + "\n[Pick](glitchy:progression)")).toEqual({
        text,
        plain: text,
        panels: [],
      });
    }
  });

  it("never treats code, quotes, actions, command arguments or remote links as controls", () => {
    const real = "[Try](glitchy:tune)";
    const fence = "".padEnd(3, "\x60");
    for (const text of [
      "> " + real,
      "    " + real,
      "inline " + real,
      "example\n~~~\n" + real,
      fence + "md\n" + real + "\n" + fence,
      "[Run](glitchy:execute)",
      "[Click](glitchy:assets/keep)",
      "[Play](glitchy:versions?file=/tmp/mine)",
      "[Help](https://glitchy:assets)",
      "[Card](glitchy:explain/<script>)",
      "[Try](glitchy:assets) and some text",
      real + " " + real + " " + real,
      real + "\n" + real + "\n" + real,
      "x".repeat(65536) + "\n" + real,
    ])
      expect(parseGameReply(text)?.panels ?? []).toEqual([]);
  });

  it("hides unfinished footers only during streaming", () => {
    expect(parseGameReply("Hello\n[Tune](glitchy:tune)", true)?.panels).toEqual([]);
    expect(parseGameReply("Hello\n[Tune](glitchy:tu", true)).toEqual({
      plain: "Hello",
      text: "Hello",
      panels: [],
    });
    expect(parseGameReply("Hello\n[Tune](glitchy:tu")).toBeUndefined();
  });

  it("recognizes only the stated branches of a longer answer from a text-only model", () => {
    const answer =
      "Two ways to grow.\n### Heat\n*   **Spark → Flare → Sun**\n   * Extra range\n\n### Cold\n*   **Spark → Frost → Ice**\n   * Slows targets.";
    expect(inferGameReply("Sketch two upgrade paths.", answer)).toEqual({
      kind: "progression",
      text: answer,
      paths: [
        ["Spark", "Flare", "Sun"],
        ["Spark", "Frost", "Ice"],
      ],
    });
    expect(inferGameReply("Sketch two upgrade paths.", "Consider fire and ice.")).toBeUndefined();
    expect(
      parseGameReply(
        "- **Fire:** Coal → Blaze\n- **Ice:** Shard → Glacier\n\nPick a style.\n[Pick](glitchy:progression)",
      )?.panels,
    ).toEqual([
      {
        kind: "progression",
        paths: [
          ["Fire: Coal", "Blaze"],
          ["Ice: Shard", "Glacier"],
        ],
      },
    ]);
  });

  it.each([
    ["Why did I lose?", "playtest"],
    ["hmm is it me or 2nd stage much harder?", "playtest"],
    ["Can you show my last playtest?", "playtest"],
    [
      "Why is wave 2 hard in my last playtest? Show the timing without editing the game.",
      "playtest",
    ],
    ["Can you make combat feel better?", "tune"],
    ["Which portrait looks better? Show both portraits.", "assets"],
    ["Let me see the updates live as assets get built in.", "assets"],
    ["can i see the art as it comes in?", "assets"],
    ["watch the new pictures arrive", "assets"],
    ["hmm is it me or 2nd stage much harder?", "playtest"],
    ["What's my swarm doing?", "crew"],
    ["are w eswamring i only se eone agent", "crew"],
    ["Why are you the only one working? You should be swarming this swarm. Swarm.", "crew"],
    ["What's changed between versions? Can I compare?", "versions"],
    ["Explain coyote time", "explain"],
    ["Show me hit stop", "explain"],
    ["What is ambient occlusion?", "explain"],
    ["Suggest upgrade paths", "progression"],
  ])("supports direct requests without special syntax: %s", (question, kind) => {
    expect(inferGameReply(question, "Here are two directions.\n- A → B\n- C → D")?.kind).toBe(kind);
  });
  it("leaves opt-outs, commands, ordinary prose and technical examples alone", () => {
    for (const q of [
      "No sliders, make combat feel better",
      "Don't show assets",
      "Which art style should we use?",
      "/review assets",
      "What about my game?",
      "Tell me about lighting",
      "> What's the swarm doing?",
      "Text only, are we swarming?",
      "Why is the enemy swarm stuck?",
    ]) {
      expect(inferGameReply(q, "Hello!")).toBeUndefined();
    }
    expect(inferGameReply("Show crew activity", "~~~\n~~~")).toBeUndefined();
  });
});
