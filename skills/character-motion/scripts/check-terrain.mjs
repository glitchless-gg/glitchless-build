// Usage: node check-terrain.mjs run.csv [--jumps 2] [--max-p95 2] [--blocked-x 880]
// Rows are numeric CSV from a game-thread trace. All distances in cm.
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import * as NodePath from "node:path";
const fields = [
  "Frame",
  "Time",
  "X",
  "Air",
  "Blocked",
  "LeftWeight",
  "LeftRaw",
  "LeftError",
  "RightWeight",
  "RightRaw",
  "RightError",
];
export function summarize(text, { jumps, maxP95, blockedX } = {}) {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const names = header.split(",");
  if (
    new Set(names).size !== names.length ||
    !fields.every((f) => names.includes(f)) ||
    lines.length < 2
  )
    throw Error("Missing terrain trace columns or samples");
  // The stance mask comes from the source clip, independent of the IK weights.
  const keys = ["Left", "Right"].flatMap((side) =>
    ["Stance", "ForeX", "ForeY", "ToeGap", "HeelGap"].map((k) => side + k),
  );
  const shoes = keys.some((k) => names.includes(k));
  if (shoes && !keys.every((k) => names.includes(k))) throw Error("Incomplete footwear columns");
  const soles = ["LeftSoleGap", "RightSoleGap"];
  const measureGap = soles.some((k) => names.includes(k));
  if (measureGap && (!shoes || !soles.every((k) => names.includes(k))))
    throw Error("Incomplete sole gap columns");
  const hips = names.includes("HipSide");
  if (hips !== names.includes("HipHeight")) throw Error("Incomplete hip columns");
  let low = Infinity,
    high = -Infinity,
    maxStep = null;
  const gaps = [];
  const drift = [],
    toeDepth = [],
    heelDepth = [];
  const raw = [],
    ik = [];
  let previous,
    takeoffs = 0,
    landings = 0,
    furthest = -Infinity;
  for (const line of lines) {
    const values = line.split(",");
    if (values.length !== names.length || values.some((v) => !v.trim() || !Number.isFinite(+v)))
      throw Error("Invalid numeric trace row");
    const row = Object.fromEntries(names.map((n, i) => [n, +values[i]]));
    if (![0, 1].includes(row.Air) || !Number.isInteger(row.Frame) || (!previous && row.Air))
      throw Error("Start on ground and supply binary Air");
    if (previous) {
      if (row.Time <= previous.Time || row.Frame !== previous.Frame + 1)
        throw Error("Missing frame or non-increasing time");
      if (row.Air > previous.Air) takeoffs++;
      if (row.Air < previous.Air) landings++;
    }
    if (hips && !row.Air) {
      low = Math.min(low, row.HipSide);
      high = Math.max(high, row.HipSide);
      if (previous && !previous.Air)
        maxStep = Math.max(maxStep ?? 0, Math.abs(row.HipHeight - previous.HipHeight));
    }
    furthest = Math.max(row.X, furthest);
    for (const leg of ["Left", "Right"]) {
      if (shoes) {
        const contact = row[leg + "Stance"];
        if (![0, 1].includes(contact) || (contact && row.Air)) throw Error("Invalid source stance");
        if (measureGap && contact) gaps.push(Math.max(0, row[leg + "SoleGap"]));
        if (contact && previous?.[leg + "Stance"]) {
          const delta = (k) => row[leg + k] - previous[leg + k];
          drift.push(Math.hypot(delta("ForeX"), delta("ForeY")));
        }
        toeDepth.push(Math.max(0, -row[leg + "ToeGap"]));
        heelDepth.push(Math.max(0, -row[leg + "HeelGap"]));
      }
      const w = row[leg + "Weight"];
      if (w < 0 || w > 1 || (row.Air && w > 0))
        throw Error("Invalid contact weight or airborne foot lock");
      if (w > 0.88) {
        raw.push(Math.abs(row[leg + "Raw"]));
        ik.push(Math.abs(row[leg + "Error"]));
      }
    }
    previous = row;
  }
  if (!ik.length || takeoffs !== landings) throw Error("No contacts or unfinished jump");
  const stats = (a) => {
    a.sort((x, y) => x - y);
    return {
      mean: a.reduce((x, y) => x + y, 0) / a.length,
      p95: a[Math.ceil(a.length * 0.95) - 1],
      max: a.at(-1),
    };
  };
  const report = {
    ...(hips ? { hips: { sideRangeCm: high - low, maxGroundedStepCm: maxStep } } : {}),
    frames: lines.length,
    takeoffs,
    landings,
    contacts: ik.length,
    beforeCm: stats(raw),
    afterCm: stats(ik),
    furthestX: furthest,
  };
  if (shoes) {
    const over = (a) => a.filter((v) => v > 0.5).length;
    report.shoes = {
      ...(measureGap
        ? { stanceGapCm: gaps.length ? stats(gaps) : null, stanceOver5mm: over(gaps) }
        : {}),
      stancePairs: drift.length,
      forefootCmPerFrame: drift.length ? stats(drift) : null,
      footFrames: toeDepth.length,
      toeOver5mm: over(toeDepth),
      heelOver5mm: over(heelDepth),
      toeDepthCm: stats(toeDepth),
      heelDepthCm: stats(heelDepth),
    };
  }
  if (jumps != null && takeoffs !== jumps) throw Error("Unexpected jump count " + takeoffs);
  if (maxP95 != null && report.afterCm.p95 > maxP95)
    throw Error("Contact p95 exceeded " + maxP95 + " cm");
  if (
    blockedX != null &&
    (takeoffs ||
      previous.Blocked < 1 ||
      Math.abs(furthest - blockedX) > 2 ||
      Math.abs(previous.X - blockedX) > 2)
  )
    throw Error("Expected stationary block at capsule center X " + blockedX);
  return report;
}
if (
  process.argv[1] &&
  NodeURL.pathToFileURL(NodePath.resolve(process.argv[1])).href === import.meta.url
) {
  const [filename, ...args] = process.argv.slice(2),
    opts = {};
  const keys = { "--jumps": "jumps", "--max-p95": "maxP95", "--blocked-x": "blockedX" };
  if (!filename || args.length % 2) throw Error("Supply a CSV and option/value pairs");
  for (let i = 0; i < args.length; i += 2) {
    if (!Object.hasOwn(keys, args[i]) || !Number.isFinite(+args[i + 1]))
      throw Error("Bad terrain option");
    opts[keys[args[i]]] = +args[i + 1];
  }
  console.log(JSON.stringify(summarize(NodeFS.readFileSync(filename, "utf8"), opts), null, 2));
}
