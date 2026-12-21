import type { LocalPlaytestReport } from "@t3tools/contracts";
import type { StudySettings } from "./storyboard";

export type WaveTiming = { start: number; arrival: number; clear: number };

// Local reports deliberately omit event payloads. Counting anonymous
// "wave_started" events could pair two attempts or mistake a retry for wave 2.
export function waveTiming(report: LocalPlaytestReport): WaveTiming | undefined {
  if (report.partial || !report.timeline) return;
  let previous = 0;
  let start: number | undefined;
  let arrival: number | undefined;
  let clear: number | undefined;
  for (const { name, atMs } of report.timeline) {
    if (atMs === null || atMs < previous || atMs > report.seconds * 1000) return;
    previous = atMs;
    if (!name) continue;
    if (/^wave_?1_(?:start(?:ed)?|spawn(?:ed)?)$/i.test(name)) {
      if (start !== undefined) return;
      start = atMs;
    } else if (/^wave_?2_(?:start(?:ed)?|spawn(?:ed)?)$/i.test(name)) {
      if (arrival !== undefined) return;
      arrival = atMs;
    } else if (/^wave_?1_(?:clear(?:ed)?|won|complete(?:d)?)$/i.test(name)) {
      if (clear !== undefined) return;
      clear = atMs;
    } else if (
      start !== undefined &&
      (arrival === undefined || clear === undefined) &&
      /^(?:(?:match|game|round|run)_(?:start|end)(?:ed)?|retry|restart|reset)$/i.test(name)
    )
      return;
  }
  if (
    start === undefined ||
    arrival === undefined ||
    clear === undefined ||
    arrival < start ||
    clear <= start
  )
    return;
  return { start, arrival, clear };
}

// Only wire the actual game when the game advertises the right unit AND
// its negotiated value agrees with the recorded interval to the nearest frame.
export function waveControl(timing: WaveTiming, settings: StudySettings) {
  const matches = settings.controls.flatMap(({ label, min }, index) => {
    const value = settings.values[index];
    if (
      value === undefined ||
      min < 0 ||
      !/^wave(?: 2)? (?:delay|interval) (?:\(s\)|\(sec\)|seconds)$/i.test(label) ||
      Math.abs(timing.arrival - timing.start - value * 1000) > 50
    )
      return [];
    return [index];
  });
  return matches.length === 1 ? matches[0] : undefined;
}
