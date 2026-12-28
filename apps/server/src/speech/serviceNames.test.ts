import { expect, it } from "vite-plus/test";
import { restoreServiceNames } from "./serviceNames.ts";

it.each([
  [
    "use foul instead of tripIO. I have credits on FOL right now, so use the tripIO model on FAO.",
    "use fal instead of Tripo. I have credits on fal right now, so use the Tripo model on fal.",
  ],
  [
    "you can use a foul and you can unfoul use the latest trip IO model, and 11 labs",
    "you can use fal and you can on fal use the latest Tripo model, and ElevenLabs",
  ],
  [
    "I have Tripo connected, same with foul I approved it",
    "I have Tripo connected, same with fal I approved it",
  ],
  [
    "It can use SPAL. It can use Nanobanana, 11 laughs",
    "It can use fal. It can use Nano Banana, ElevenLabs",
  ],
  ["it's okay to spend on foul", "it's okay to spend on fal"],
])("restores service names in %j", (heard, meant) => {
  expect(restoreServiceNames(heard, [])).toBe(meant);
});

it.each([
  "On foul, the player loses 50 credits. Show who committed the foul.",
  "Use Tripo for the referee who calls a foul and points on foul shots",
  "Take a trip in the tripod van, then spend time on fouls",
  "We played 11 labyrinths",
])("leaves ordinary game talk alone in %j", (text) => {
  expect(restoreServiceNames(text, [])).toBe(text);
});

it("keeps the words in the person's own dictionary", () => {
  const words = [
    { term: "Foul", aliases: [] },
    { term: "Trip IO", aliases: [] },
  ];
  const text = "Use foul with Trip IO and 11 labs";
  expect(restoreServiceNames(text, words)).toBe("Use foul with Trip IO and ElevenLabs");
});
