import type { LocalPlaytestReport } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { waveControl, waveTiming } from "./waveTiming";

const start = { name: "wave_1_started", atMs: 3000 };
const arrival = { name: "wave_2_started", atMs: 11000 };
const clear = { name: "wave_1_cleared", atMs: 16000 };
const run: LocalPlaytestReport = {
  seconds: 31,
  version: "0.3.1",
  fps: 60,
  p95: 18,
  events: [],
  timeline: [start, arrival, clear],
  errors: 0,
};

it("uses recorded wave boundaries, including an initial countdown and a later second wave", () => {
  expect(waveTiming(run)).toEqual({ start: 3000, arrival: 11000, clear: 16000 });
  expect(waveTiming({ ...run, timeline: [start, clear, { ...arrival, atMs: 21000 }] })).toEqual({
    start: 3000,
    arrival: 21000,
    clear: 16000,
  });
});

it("does not infer wave numbers, timestamps or continuity from ambiguous local data", () => {
  expect(waveTiming({ ...run, partial: true })).toBeUndefined();
  for (const timeline of [
    [],
    [start, clear],
    [start, arrival, { ...clear, atMs: null }],
    [start, arrival, { ...clear, atMs: 32000 }],
    [start, clear, arrival],
    [start, arrival, arrival, clear],
    [start, { name: "retry", atMs: 9800 }, arrival, clear],
    [start, { ...arrival, name: "wave_started" }, clear],
  ])
    expect(waveTiming({ ...run, timeline })).toBeUndefined();
});

it("only links a single known seconds control consistent with the observed interval", () => {
  const controls = [{ label: "Wave delay (s)", min: 0, max: 20, value: 8 }];
  const timing = waveTiming(run)!;
  expect(waveControl(timing, { controls, values: [8] })).toBe(0);
  expect(waveControl(timing, { controls, values: [4] })).toBeUndefined();
  expect(
    waveControl(timing, { controls: [...controls, ...controls], values: [8, 8] }),
  ).toBeUndefined();
  for (const label of ["Wave delay", "Wave 3 delay (s)", "Wave interval (ms)", "Speed"]) {
    expect(
      waveControl(timing, { controls: controls.map((c) => ({ ...c, label })), values: [8] }),
    ).toBeUndefined();
  }
});
