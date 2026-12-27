import * as Effect from "effect/Effect";

import * as VcsProcess from "../vcs/VcsProcess.ts";

export const TIME_LIMIT_MS = 60_000;
// Two million object names take about 100 MB of memory.
export const MAX_OBJECTS = 2_000_000;

/** Git commands that read a whole repository, which can be many gigabytes, behind everything else. */
export const reader = Effect.fnUntraced(function* (operation: string, cwd: string) {
  const vcsProcess = yield* VcsProcess.VcsProcess;
  const git = (args: ReadonlyArray<string>, options?: Partial<VcsProcess.VcsProcessInput>) =>
    vcsProcess.run({
      operation,
      command: "git",
      cwd,
      args,
      lowPriority: true,
      timeoutMs: TIME_LIMIT_MS,
      // A partial clone would download what it lacks to measure it.
      env: { GIT_NO_LAZY_FETCH: "1" },
      ...options,
    });
  /** Feeds output through `read` as it arrives, since it can be larger than memory allows. */
  const stream = (
    args: ReadonlyArray<string>,
    read: (text: string) => void,
    options?: Partial<VcsProcess.VcsProcessInput>,
  ) =>
    git(args, {
      ...options,
      maxOutputBytes: 1,
      outputMode: "truncate",
      onStdoutChunk: (chunk) => read(Buffer.from(chunk).toString("latin1")),
    });
  const streamLines = (
    args: ReadonlyArray<string>,
    readLine: (line: string) => void,
    options?: Partial<VcsProcess.VcsProcessInput>,
  ) => {
    let rest = "";
    return stream(
      args,
      (text) => {
        const lines = (rest + text).split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) readLine(line);
      },
      options,
    );
  };
  return { git, stream, streamLines };
});
