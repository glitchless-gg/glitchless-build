import * as Schema from "effect/Schema";

// These strings may appear in a Browser Source. Accept short public captions only.
const caption = (limit: number) =>
  Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(limit),
    Schema.isPattern(/^[\p{L}\p{N}\p{M}\p{Extended_Pictographic} !?.,…’'–—&+-]+$/u),
    Schema.makeFilter(
      (s) =>
        s.trim() === s &&
        !/(?:[\p{L}\p{N}]\.[\p{L}\p{N}]|\d{7}|[a-z0-9-]{18}|(?:^| )(?:sk-|ghp-|xox[baprs]-|AKIA|bearer ))/iu.test(
          s,
        ),
    ),
  );
const color = Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/i));
const pixels = Schema.Array(Schema.String.check(Schema.isPattern(/^[.1-8]{8,16}$/))).check(
  Schema.isMinLength(8),
  Schema.isMaxLength(16),
);
const mascot = Schema.Struct({
  colors: Schema.Array(color).check(Schema.isMinLength(2), Schema.isMaxLength(8)),
  rows: pixels,
  working: Schema.optionalKey(pixels),
  done: Schema.optionalKey(pixels),
}).check(
  Schema.makeFilter(({ colors, rows, working, done }) =>
    [rows, working, done].every(
      (pose) =>
        !pose ||
        (pose.length === rows.length &&
          pose.some((row) => /[1-8]/.test(row)) &&
          pose.every(
            (row) =>
              row.length === rows.length &&
              [...row].every((cell) => cell === "." || Number(cell) <= colors.length),
          )),
    ),
  ),
);
const saying = Schema.Array(caption(24)).check(Schema.isMinLength(2), Schema.isMaxLength(2));
const call = Schema.optionalKey(caption(24));
export const CrewThemeStyle = Schema.Struct({
  accent: color,
  effect: Schema.Literals(["rush", "warp", "bounce", "quiet"]),
  tag: Schema.optionalKey(caption(8)),
  mascot: Schema.optionalKey(mascot),
  calls: Schema.Struct({
    cook: caption(24),
    swarm: caption(24),
    chat: call,
    play: call,
    start: call,
    done: call,
  }),
  lines: Schema.Struct({
    lead: saying,
    builder: Schema.optionalKey(saying),
    artist: Schema.optionalKey(saying),
    gameplay: Schema.optionalKey(saying),
    writer: Schema.optionalKey(saying),
    references: Schema.optionalKey(saying),
  }),
});
export type CrewThemeStyle = typeof CrewThemeStyle.Type;

// The local library name never belongs in the spectator feed.
export const CrewTheme = Schema.Struct({ name: caption(32), ...CrewThemeStyle.fields });
export type CrewTheme = typeof CrewTheme.Type;
