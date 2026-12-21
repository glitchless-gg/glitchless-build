import { expect, it } from "vite-plus/test";
import { createVoicePauseDetector } from "./voiceCommand";

function meter() {
  const detector = createVoicePauseDetector();
  const actions: string[] = [];
  return (level: number, ticks = 1) => {
    for (let i = 0; i < ticks; i++) {
      const result = detector(level);
      if (result) actions.push(result);
    }
    return actions;
  };
}

it("requires speech before a pause, resumes the countdown and sends once", () => {
  const level = meter();
  expect(level(0, 70)).toEqual([]);
  level(0.2, 12);
  expect(level(0, 29)).toEqual([]);
  level(0.15, 7);
  expect(level(0, 30)).toEqual(["send"]);
  expect(level(0, 100)).toEqual(["send"]);
});

it("discards an idle mic, low background noise and a click with a long meter decay", () => {
  const level = meter();
  for (let i = 0; i < 20; i++) level(0.6 * Math.exp(-i / 4));
  expect(level(0.01, 280)).toEqual(["cancel"]);
});

it("stops for review if continuous sound never leaves a pause", () => {
  expect(meter()(0.14, 4800)).toEqual(["stop"]);
});
