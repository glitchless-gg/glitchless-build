import { describe, expect, it } from "vite-plus/test";
import { buildSkillKey, selectGameSkills } from "@t3tools/shared/gameSkills";
import { guidedBubble, guidedGameDraft, nativeImageTool, startGameDraft } from "./gameBrief";
import { nextActions } from "./nextActions";

describe("game starts", () => {
  it("shows just the idea while preserving the exact request, including creator edits", () => {
    const idea = "Roll a potato down the lane";
    const prompt = guidedGameDraft(idea, "Browser", true, false);
    expect(guidedBubble(prompt)?.idea).toEqual(idea);
    expect(guidedBubble(prompt)?.details).toContain("No image generation.");
    expect(guidedBubble(prompt + "\nKeep the blue pins")).toBeUndefined();
    expect(prompt).toContain("Researcher");
    expect(guidedBubble(prompt.replace("Researcher", "my artist"))).toBeUndefined();
    const auto = guidedGameDraft(idea, "Browser", false, "auto");
    expect(auto).not.toContain("No image generation");
    expect(guidedBubble(auto)?.idea).toBe(idea);
    expect(
      guidedBubble(
        [
          prompt.split("\n")[0],
          idea,
          "Browser",
          "Skip the interview. Choose sensible defaults and start the Writer and Builder now.",
          "Use existing assets only. No image generation.",
        ].join("\n"),
      )?.idea,
    ).toBe(idea);
    expect(guidedBubble(idea)).toBeUndefined();
  });
  it("supports an interview, a mockup and a quick playable without a permanent spec", () => {
    const idea = "Defend a mythical shrine with towers";
    const guide = startGameDraft("interview", idea, "");
    const mockup = startGameDraft("mockup", idea, "");
    const play = startGameDraft("play", idea, "Bevy");
    expect(guide).toContain("2–3 clickable questions together");
    expect(mockup).toContain("interactive HTML mockup");
    expect(play).toContain("restart");
    expect(play).toContain("Bevy");
    for (const text of [guide, mockup, play]) {
      expect(text).toContain(idea);
      expect(text).not.toContain("Browser");
      const selected = selectGameSkills({ text, project: "new", driver: "codex", disabled: [] });
      expect(selected).toContain("first-playable");
      expect(selected.includes("codex-image-generation")).toBe(text !== guide);
    }
    expect(nativeImageTool("codex", [])).toBe("Codex Image");
    expect(nativeImageTool("antigravity", [])).toBe("Nano Banana");
    expect(nativeImageTool("claudeAgent", [])).toBeUndefined();
    expect(nativeImageTool("codex", undefined)).toBeUndefined();
    expect(nativeImageTool("codex", [buildSkillKey("codex-image-generation")])).toBeUndefined();
    for (const choice of ["Nano Banana 3", "Codex Image 2.6"]) {
      const prompt = startGameDraft("play", idea, "", "native", choice);
      expect(prompt).toContain(choice + " if included");
      expect(prompt).toContain("the connected tool’s default");
    }
    expect(
      selectGameSkills({
        text: startGameDraft("play", idea, "", "assets"),
        project: "new",
        driver: "codex",
        disabled: [],
      }),
    ).not.toContain("codex-image-generation");
  });
});

describe("Ask Glitchy", () => {
  it("keeps playtests local by default even with a connected account", () => {
    const browser = {
      project: "web",
      cloud: true,
      starter: { engine: "web", status: "linked" },
    } as const;
    const advice = nextActions({ ...browser, suggestion: "Connect Glitchless Cloud now" });
    expect(advice.next).toBeNull();
    expect(advice.tasks).not.toContain("setup");
    expect(advice.tasks).toContain("lag");
    expect(nextActions({ ...browser, request: "Let's set up Cloud" }).tasks).toContain("setup");
  });

  it("keeps a provider's next action as editable text", () => {
    const suggestion = "Try marble columns against a darker sky";
    const next = nextActions({ project: "web", request: "Compare three versions", suggestion });
    expect(next.next).toBe(suggestion);
    expect(next.tasks[0]).toBe("compare");
    expect(next.tasks.length).toBeLessThanOrEqual(3);
    expect(nextActions({ project: "web", request: "Try my tower defense game" }).tasks[0]).toBe(
      "wave",
    );
    expect(nextActions({ project: "web", request: "Move it to my phone" }).tasks[0]).toBe("touch");
    for (const text of ["/plan", "one\ntwo", "https://example.com", "<script>", "x".repeat(210)])
      expect(nextActions({ suggestion: text }).next).toBeNull();
  });
  it("offers player insights for signed-in existing games whatever the message says", () => {
    const signedIn = { project: "web", cloud: true } as const;
    const insights = ["players", "performance", "feedback"];
    for (const request of [
      "",
      "no players",
      "0 real players",
      "support 300 players",
      "test with 30 players",
      "100 testers",
      "Keep this pass local",
    ]) {
      const advice = nextActions({ ...signedIn, request, suggestion: "check player feedback" });
      expect(advice.next).toBeNull();
      expect(advice.insights).toEqual(insights);
    }
    const suggested = nextActions({ ...signedIn, suggestion: "Try steering again" });
    expect(suggested.next).toBe("Try steering again");
    expect(suggested.insights).toEqual(insights);
    expect(suggested.tasks).toContain("setup");
    const reported = nextActions({
      ...signedIn,
      request: "We have 500 live players and bug reports",
    });
    expect(reported.insights).toEqual(insights);
    expect(reported.tasks).not.toContain("setup");
    for (const hidden of [
      { cloud: false },
      { project: "new" },
      { starter: { engine: "web", status: "off" } },
    ] as const)
      expect(nextActions({ ...signedIn, ...hidden }).insights).toEqual([]);
    expect(nextActions({ project: "web", request: "Keep this pass local" }).tasks).not.toContain(
      "setup",
    );
  });
});
