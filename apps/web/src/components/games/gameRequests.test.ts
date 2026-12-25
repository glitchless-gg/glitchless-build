import { expect, it } from "vite-plus/test";
import { gameRequests, gameDraftAddition } from "./gameRequests";
it("preserves work in the composer, and repeated clicks do not duplicate the same request", () => {
  const request = gameRequests.references;
  expect(gameDraftAddition("", request)).toBe(request);
  expect(gameDraftAddition("Try version 1", request)).toBe("\n\n" + request);
  expect(gameDraftAddition("Try version 1\n\n" + request + "\n", request)).toBe("");
  expect(gameDraftAddition(request + "\n\nMore notes", request)).toBe("");
  expect(gameDraftAddition("Please do not " + request, request)).toBe("\n\n" + request);
});
