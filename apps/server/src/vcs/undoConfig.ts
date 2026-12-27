import * as CheckpointCaptureIndex from "./checkpointCaptureIndex.ts";

/**
 * A project's undo settings live in its repository's own Git config, so every capture, restore and
 * worktree of it follows them, and `git config` can read or fix them with the app closed.
 */
export const KEYS = {
  mode: "glitchless.undoMode",
  /** Predates the other settings, so people may have set it by hand, here or with --global. */
  repair: "glitchless.checkpointRecovery",
  repairBy: "glitchless.checkpointRecoveryBy",
  skip: "glitchless.undoSkip",
  temporary: "glitchless.undoTemporary",
  merged: "glitchless.undoMerged",
  keepCount: "glitchless.undoKeepCount",
  keepDays: "glitchless.undoKeepDays",
  /** The last milestone Glitchy was reminded to save a point for. */
  milestone: "glitchless.undoMilestone",
} as const;

export const READ_ARGS = ["config", "--null", "--get-regexp", "^glitchless\\."];

export type Mode = "on" | "ask" | "off";
export type RepairBy = "person" | "glitchy" | "build";

export interface UndoConfig {
  readonly mode: Mode;
  /** Undefined until someone chooses, or until enough captures ran out of time. */
  readonly repair: boolean | undefined;
  readonly repairBy: RepairBy | undefined;
  /** From the working-tree root, `/`-separated. Temporary ones included. */
  readonly skipped: ReadonlyArray<string>;
  readonly temporary: ReadonlyArray<string>;
  /** The temporary folders whose work is finished, which can be offered for deletion. */
  readonly merged: ReadonlyArray<string>;
  readonly keepCount: number | null;
  readonly keepDays: number | null;
  readonly milestone: string | undefined;
}

/** A folder below the root that no Git pathspec or config value can misread, or undefined. */
export const normalizeFolder = (input: string) => {
  const folder = input
    .trim()
    .replaceAll("\\", "/")
    .replace(/^(?:\.\/+)+/, "")
    .replace(/\/{2,}/g, "/")
    .replace(/\/$/, "");
  if (folder === "" || folder.startsWith("/") || /^[a-z]:/i.test(folder)) return undefined;
  if (/\p{Cc}/u.test(folder) || folder.length > 1_024) return undefined;
  const segments = folder.split("/");
  return segments.some(
    (segment) => segment === "." || segment === ".." || segment.toLowerCase() === ".git",
  )
    ? undefined
    : folder;
};

const wholeNumber = (value: string | null | undefined) =>
  value != null && /^[1-9]\d{0,5}$/.test(value) ? Number(value) : null;

export const parse = (stdout: string): UndoConfig => {
  // Git reports section and key names in lower case.
  const last = (key: string) => CheckpointCaptureIndex.lastConfigValue(stdout, key.toLowerCase());
  const folders = (key: string) => {
    const prefix = `${key.toLowerCase()}\n`;
    return [
      ...new Set(
        stdout
          .split("\0")
          .filter((record) => record.startsWith(prefix))
          .flatMap((record) => normalizeFolder(record.slice(prefix.length)) ?? []),
      ),
    ];
  };
  const mode = last(KEYS.mode);
  const repair = last(KEYS.repair);
  const repairBy = last(KEYS.repairBy);
  const temporary = folders(KEYS.temporary);
  return {
    mode: mode === "off" || mode === "ask" ? mode : "on",
    repair: repair === undefined ? undefined : CheckpointCaptureIndex.gitBool(repair),
    repairBy:
      repairBy === "person" || repairBy === "glitchy" || repairBy === "build"
        ? repairBy
        : undefined,
    skipped: [...new Set([...folders(KEYS.skip), ...temporary])],
    temporary,
    merged: folders(KEYS.merged).filter((folder) => temporary.includes(folder)),
    keepCount: wholeNumber(last(KEYS.keepCount)),
    keepDays: wholeNumber(last(KEYS.keepDays)),
    milestone: last(KEYS.milestone) ?? undefined,
  };
};
