import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import defaults from "./motion-defaults.json" with { type: "json" };
import { swordAction, swordProfiles } from "./sword.mjs";

function check(condition, message) {
  if (!condition) throw Error("Motion profile: " + message);
}
function object(o, label, allowed) {
  check(o && typeof o === "object" && !Array.isArray(o), label + " must be an object.");
  for (const key of Object.keys(o))
    check(allowed.includes(key), "unknown " + label + " field " + key);
}
const inRange = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
export async function profileFile(file) {
  const info = await NodeFSP.stat(file);
  check(
    file.toLowerCase().endsWith(".json") && info.isFile() && info.size <= 16 * 1024 * 1024,
    "use a JSON file up to 16 MiB.",
  );
  return JSON.parse(await NodeFSP.readFile(file, "utf8"));
}
async function index(root) {
  return JSON.parse(
    await NodeFSP.readFile(NodePath.join(root, "public/library/motion/index.json"), "utf8"),
  );
}
export async function catalog(root, query = "", offset = 0) {
  check(
    typeof query === "string" && Number.isSafeInteger(offset) && offset >= 0,
    "use a text search and nonnegative offset.",
  );
  const results = (await index(root)).filter((c) =>
    (c.id + " " + c.label).toLowerCase().includes(query.toLowerCase()),
  );
  return {
    total: results.length,
    clips: results
      .slice(offset, offset + 24)
      .map(({ id, label, duration }) => ({ id, label, seconds: +duration.toFixed(3) })),
    next: offset + 24 < results.length ? offset + 24 : null,
  };
}
// Custom tracks are normalized VRM local quaternion deltas at uniform times.
// The hip offset is measured from the rest position in metres.
function customClip(id, source, known) {
  object(source, id, ["duration", "tracks", "hipsY"]);
  check(inRange(source.duration, 0.05, 60), id + " needs duration in seconds (0.05 to 60).");
  object(source.tracks, id + ".tracks", known);
  const bones = Object.keys(source.tracks),
    frames = source.tracks[bones[0]]?.length;
  check(
    Number.isInteger(frames) && frames >= 2 && frames <= 3601,
    id + " needs 2 to 3601 samples per track.",
  );
  const offset = source.hipsY !== undefined;
  if (offset)
    check(
      Array.isArray(source.hipsY) &&
        source.hipsY.length === frames &&
        source.hipsY.every((y) => inRange(y, -3, 3)),
      id + " has invalid hipsY offsets.",
    );
  const a = new Float32Array(frames * 4 * (bones.length + Number(offset)));
  let at = 0;
  for (let i = 0; i < frames; i++) {
    for (const name of bones) {
      const t = source.tracks[name],
        q = t[i];
      check(
        Array.isArray(t) &&
          t.length === frames &&
          Array.isArray(q) &&
          q.length === 4 &&
          q.every(Number.isFinite) &&
          inRange(Math.hypot(...q), 0.5, 1.5),
        id + " needs equally sampled nonzero xyzw quaternions for " + name,
      );
      const n = Math.hypot(...q);
      for (const x of q) a[at++] = x / n;
    }
    if (offset) {
      a[at + 1] = source.hipsY[i];
      at += 4;
    }
  }
  return {
    id,
    label: id,
    duration: source.duration,
    bones,
    frames,
    offset,
    data: Buffer.from(a.buffer).toString("base64"),
  };
}
function swordSettings(input = {}) {
  const fit = { grip: 0, spacing: 0.145, roll: 0, stance: 0.38, stagger: 0.22 };
  object(input, "sword", ["guard", "slash", "parry", ...Object.keys(fit)]);
  const settings = { ...fit, guard: swordAction().sample(0), ...input };
  for (const [name, low, high] of [
    ["spacing", 0.04, 0.32],
    ["grip", -1, 1],
    ["roll", -7, 7],
    ["stance", 0.1, 0.65],
    ["stagger", -0.45, 0.45],
  ])
    check(inRange(settings[name], low, high), "invalid sword " + name);
  for (const [name, base] of Object.entries(swordProfiles)) {
    if (name in input) object(input[name], "sword." + name, Object.keys(base));
    settings[name] = { ...base, ...input[name] };
    try {
      const move = swordAction(name, { ...settings[name], guard: settings.guard });
      check(
        move.duration >= 0.2 && move.duration <= 5,
        "use a sword action from 0.2 to 5 seconds.",
      );
      for (const pose of [
        settings.guard,
        ...["draw", "hit", "finish"].map((k) => settings[name][k]),
      ])
        check(
          pose.every((v) => Math.abs(v) <= 7) && inRange(pose[3], 0, 0.6),
          "invalid sword pose.",
        );
    } catch (err) {
      throw Error("Motion profile: sword." + name + " " + err.message, { cause: err });
    }
  }
  return settings;
}
export async function prepareMotions(root, input = {}) {
  object(input, "profile", ["version", "walkSpeed", "runSpeed", "slots", "custom", "sword"]);
  const sword = swordSettings(input.sword);
  const attackSlots = ["jab", "kick", "movingJab", "airAttack"];
  const base = defaults.slots,
    keys = [...Object.keys(base), "movingJab", "airAttack"];
  if ("slots" in input) object(input.slots, "slots", keys);
  const { version, walkSpeed, runSpeed } = { ...defaults, ...input };
  check(version === 1, "use version 1.");
  check(
    inRange(walkSpeed, 0.1, 12) && inRange(runSpeed, walkSpeed + 0.05, 24),
    "runSpeed must be faster than walkSpeed in metres per second.",
  );
  const rows = await index(root);
  const catalog = rows.map(({ id, label, duration }) => ({ id, label, duration }));
  const known = [...new Set(rows.flatMap((c) => c.bones))];
  const custom = input.custom === undefined ? {} : input.custom;
  check(
    custom &&
      typeof custom === "object" &&
      !Array.isArray(custom) &&
      Object.keys(custom).length <= 24,
    "custom accepts up to 24 clips.",
  );
  const extras = new Map();
  for (const [id, c] of Object.entries(custom)) {
    check(
      /^local-[a-z0-9_-]{1,48}$/i.test(id),
      "custom names must start with local- and use letters, numbers, hyphens or underscores.",
    );
    extras.set(id, customClip(id, c, known));
    catalog.push({ id, label: id, duration: c.duration });
  }
  const slots = {},
    clips = {},
    runtime = { version, walkSpeed, runSpeed, slots: {} };
  for (const key of keys) {
    const edit = input.slots?.[key];
    if (!base[key] && edit === undefined) continue;
    const settings = typeof edit === "string" ? { clip: edit } : edit === undefined ? {} : edit;
    const attack = attackSlots.includes(key);
    const oneshot = attack || key === "jump";
    object(settings, key, [
      "clip",
      "rate",
      "start",
      "end",
      "lift",
      "armSpread",
      "relaxLegs",
      "ground",
      ...(oneshot ? ["fadeIn", "fadeOut"] : []),
      ...(attack ? ["legs", "movingLegs"] : []),
    ]);
    const s = {
      start: 0,
      end: 1,
      lift: 1,
      armSpread: 0.084,
      relaxLegs: 0,
      ground: false,
      ...(base[key] ?? base.jab),
      ...settings,
    };
    check(
      inRange(s.rate, 0.1, 5) && inRange(s.start, 0, 0.999) && inRange(s.end, s.start + 0.001, 1),
      key + " needs a rate from 0.1 to 5 and 0 <= start < end <= 1.",
    );
    check(
      typeof s.ground === "boolean" &&
        inRange(s.lift, 0, 4) &&
        inRange(s.armSpread, -1, 1) &&
        inRange(s.relaxLegs, 0, 1),
      key + " has invalid pose corrections.",
    );
    if (oneshot)
      check(
        inRange(s.fadeIn, 0.005, 0.95) &&
          inRange(s.fadeOut, 0.005, 0.95) &&
          s.fadeIn + s.fadeOut <= 1,
        key + " fade fractions must be positive and total at most one.",
      );
    if (attack)
      check(
        inRange(s.legs, 0, 1) && inRange(s.movingLegs, 0, 1),
        key + " needs leg weights between 0 and 1.",
      );
    const c = extras.get(s.clip) ?? rows.find((r) => r.id === s.clip);
    check(
      c && /^[a-z0-9_-]+$/i.test(c.id),
      key + " has an unknown clip. Search with motions --query.",
    );
    const seconds = (c.duration * (s.end - s.start)) / s.rate;
    check(
      inRange(seconds, 0.025, 180) && c.frames >= 2,
      key + " needs a playable clip with two or more samples.",
    );
    const data =
      c.data ??
      (
        await NodeFSP.readFile(NodePath.join(root, "public/library/motion", c.id + ".bin"))
      ).toString("base64");
    check(
      Buffer.byteLength(data, "base64") === c.frames * (c.bones.length + Number(c.offset)) * 16,
      "invalid clip " + c.id,
    );
    slots[key] = s;
    clips[key] = { ...c, data };
    runtime.slots[key] = { ...s, seconds };
  }
  return {
    profile: { version, walkSpeed, runSpeed, slots, custom, sword },
    runtime,
    clips,
    catalog,
  };
}
