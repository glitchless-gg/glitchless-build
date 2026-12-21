import { expect, it } from "vite-plus/test";
import { gameRequests, gameDraftAddition } from "./gameRequests";
import { nextActions } from "./nextActions";

it("keeps creation shortcuts separate from contextual next actions", () => {
  const actions = nextActions({
    project: "web",
    request: "Help me tune handling",
    suggestion: "Try steering again",
  });
  expect(actions.creation).toEqual(["swarm", "audio", "juice"]);
  expect(actions.tasks[0]).toBe("tune");
  expect(gameRequests.swarm).toContain("3 distinct playable variations");
  expect(gameRequests.swarm).toContain("Play game → Versions");
  expect(gameRequests.audio).toContain("mute toggle");
  expect(gameRequests.juice).toContain("preserve the current loop");
  for (const token of [
    "glitchless-build:controls?",
    'glitchless-build:controls"',
    "glitchless-build:tune",
    "values:",
    "parent.postMessage",
  ]) {
    expect(gameRequests.tune).toContain(token);
  }
});

it("asks the Researcher for examples of actual game flows", () => {
  expect(gameRequests.references).toContain("Researcher");
  expect(gameRequests.references).toContain("player");
});
it("preserves work in the composer, and repeated clicks do not duplicate the same request", () => {
  const request = gameRequests.references;
  expect(gameDraftAddition("", request)).toBe(request);
  expect(gameDraftAddition("Try version 1", request)).toBe("\n\n" + request);
  expect(gameDraftAddition("Try version 1\n\n" + request + "\n", request)).toBe("");
  expect(gameDraftAddition(request + "\n\nMore notes", request)).toBe("");
  expect(gameDraftAddition("Please do not " + request, request)).toBe("\n\n" + request);
});
