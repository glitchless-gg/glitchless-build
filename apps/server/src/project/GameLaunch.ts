import type { LaunchGameRequest, LaunchGameResult } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { resolveEngineLauncher } from "./EngineLauncher.ts";
import { nativeGameEntry } from "./PlayVersions.ts";
import { prepareRobloxFeedback } from "./RobloxFeedback.ts";

// A game gets the desktop session it needs, never the server's provider tokens,
// Electron switches, preload paths, or shell initialization.
export function gameEnvironment(environment: NodeJS.ProcessEnv) {
  const allowed =
    /^(?:HOME|USER|USERNAME|USERPROFILE|LOGNAME|PATH|SYSTEMROOT|WINDIR|PROGRAMFILES(?:\(X86\))?|PROGRAMDATA|LOCALAPPDATA|APPDATA|HOMEDRIVE|HOMEPATH|TEMP|TMP|TMPDIR|LANG|LC_ALL|LC_CTYPE|DISPLAY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|XDG_DATA_DIRS|XDG_CONFIG_HOME|XDG_DATA_HOME|XDG_CACHE_HOME|DBUS_SESSION_BUS_ADDRESS|XAUTHORITY|PULSE_SERVER)$/i;
  return Object.fromEntries(Object.entries(environment).filter(([name]) => allowed.test(name)));
}

// A user click names a listed version, never a shell command. Resolve the
// project again at click time so a changed mapping cannot redirect a click.
export const launchGame = Effect.fn("launchGame")(function* (
  root: string,
  choice: Pick<LaunchGameRequest, "id" | "stamp">,
  godotFolder?: string,
): Effect.fn.Return<LaunchGameResult, never, ChildProcessSpawner.ChildProcessSpawner | Path.Path> {
  const selection = yield* Effect.promise(() => nativeGameEntry(root, choice).catch(() => null));
  if (!selection) return "changed";
  const launch = yield* Effect.promise(() =>
    resolveEngineLauncher(selection.engine, selection.entry, godotFolder).catch(() => null),
  );
  if (!launch) return "missing-engine";
  if (selection.engine === "roblox") yield* prepareRobloxFeedback(root, selection.entry);
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const environment = yield* HostProcess.Environment;
  const cmd = ChildProcess.make(launch.command, launch.args, {
    cwd: launch.cwd,
    env: gameEnvironment(environment),
    extendEnv: false,
    detached: true,
    shell: false,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  const ok = yield* spawner.spawn(cmd).pipe(
    Effect.flatMap((handle) =>
      Effect.gen(function* () {
        yield* Effect.asVoid(handle.unref);
        // Catch immediate errors (missing shared libraries, a rejected scene,
        // an unavailable editor) without owning or closing a running game.
        const early = yield* handle.exitCode.pipe(Effect.timeoutOption("600 millis"));
        return Option.isNone(early) || early.value === 0;
      }),
    ),
    Effect.scoped,
    Effect.catchCause(() => Effect.succeed(false)),
  );
  return ok ? (launch.opensEditor ? "editor" : "opened") : "failed";
});
