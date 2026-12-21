import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

export class MacSigningError extends Schema.TaggedError<MacSigningError>()("MacSigningError", {
  message: Schema.String,
}) {}

// Pin the team across certificate renewals and checkouts. Never pick the first
// identity in Keychain or let a build environment silently change the pin.
export const macSigningTeam = Effect.fn("macSigningTeam")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const pin = path.join(
    yield* HostProcess.HomeDirectory,
    ".config",
    "glitchless-build",
    "mac-team-id",
  );
  const local = (yield* fs.exists(pin)) ? (yield* fs.readFileString(pin)).trim() : undefined;
  const configured = (yield* HostProcess.Environment).GLITCHLESS_MAC_TEAM_ID?.trim();
  const team = local ?? configured;
  if (!team || !/^[A-Z0-9]{10}$/.test(team) || (configured && team !== configured)) {
    return yield* new MacSigningError({
      message:
        "Set GLITCHLESS_MAC_TEAM_ID to your 10-character Apple Team ID. It must match ~/.config/glitchless-build/mac-team-id if present.",
    });
  }
  return team;
});

// Require the Apple Developer ID intermediate and Developer ID Application leaf.
// Plain codesign --verify also accepts ad hoc and development signatures.
export function macVerificationArgs(file: string, team: string, bundleId?: string) {
  const requirement = [
    "anchor apple generic",
    "certificate 1[field.1.2.840.113635.100.6.2.6] exists",
    "certificate leaf[field.1.2.840.113635.100.6.1.13] exists",
    `certificate leaf[subject.OU] = "${team}"`,
    ...(bundleId ? [`identifier "${bundleId}"`] : []),
  ].join(" and ");
  return ["--verify", "--strict", ...(bundleId ? ["--deep"] : []), "-R=" + requirement, file];
}
