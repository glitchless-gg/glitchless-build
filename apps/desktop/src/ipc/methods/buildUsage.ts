import { BuildUsageSignalSchema, type BuildUsagePreference } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isDoNotTrackSet } from "@t3tools/shared/otelEnvironment";
import * as Random from "effect/Random";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { BuildUsageReporter, usageTarget } from "../../app/BuildUsage.ts";
import * as DesktopCustomFrontend from "../../app/DesktopCustomFrontend.ts";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopManagedPolicy from "../../app/DesktopManagedPolicy.ts";
import * as DesktopState from "../../app/DesktopState.ts";
import * as DesktopShellEnvironment from "../../shell/DesktopShellEnvironment.ts";
import * as DesktopUpdates from "../../updates/DesktopUpdates.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import * as Channels from "../channels.ts";

const preference = Schema.Literals(["enabled", "disabled", "unavailable", "undecided"]);
export const installBuildUsage = Effect.fn("desktop.ipc.installBuildUsage")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const env = yield* HostProcess.Environment;
  const host = yield* DesktopEnvironment.DesktopEnvironment;
  const policy = yield* DesktopManagedPolicy.DesktopManagedPolicy;
  const shell = yield* DesktopShellEnvironment.DesktopShellEnvironment;
  const frontend = yield* DesktopCustomFrontend.DesktopCustomFrontend;
  const state = yield* DesktopState.DesktopState;
  const updates = yield* (yield* DesktopUpdates.DesktopUpdates).subscribe;
  const fs = yield* FileSystem.FileSystem;
  const mutex = yield* Semaphore.make(1);
  const path = host.path.join(
    host.stateDir,
    env.GLITCHLESS_BUILD_USAGE_TEST_URL !== undefined ? "build-usage-test-v1" : "build-usage-v1",
  );
  // Unplayed ideas only: a hashed game key, a random ID, times and fixed labels.
  const ideasPath = path + "-ideas";
  const allowed = () => !isDoNotTrackSet(env) && frontend.current() === undefined;
  let reporter: BuildUsageReporter | undefined;
  let current: BuildUsagePreference = "unavailable";

  const replace = Effect.fn("desktop.buildUsage.replace")(function* (file: string, text: string) {
    yield* fs.makeDirectory(host.stateDir, { recursive: true });
    const temporary = file + "." + (yield* Random.nextIntBetween(0, 0xffffff));
    yield* fs.writeFileString(temporary, text, { mode: 0o600, flag: "wx" }).pipe(
      Effect.andThen(fs.rename(temporary, file)),
      Effect.onError(() => fs.remove(temporary, { force: true }).pipe(Effect.ignore)),
    );
  });
  const forgetIdeas = fs.remove(ideasPath, { force: true });
  const saveIdeas = mutex
    .withPermits(1)(
      Effect.suspend(() => {
        const note = reporter?.unsavedIdeas();
        if (note === undefined) return Effect.void;
        return note ? replace(ideasPath, note) : forgetIdeas;
      }),
    )
    .pipe(Effect.ignore);

  // Versioned, device-local consent, separate from synced client settings.
  const write = Effect.fn("desktop.buildUsage.write")(function* (share: boolean) {
    if (!share) {
      reporter?.stop();
      current = "disabled";
      yield* SubscriptionRef.set(state.buildUsage.since, null);
      // Revocation also works when there isn't enough space for a new file.
      yield* fs.remove(path, { force: true });
      yield* forgetIdeas;
    }
    yield* replace(path, share ? "yes " + host.appVersion : "no");
  });
  const start = yield* Effect.cached(
    Effect.gen(function* () {
      const managed = yield* policy.read;
      if (managed?.document.limits?.telemetry === false) return;
      // The early shell cache may still contain the previous launch's DO_NOT_TRACK.
      // Resolve the target only once the current environment is known.
      if (!(yield* shell.awaitDiscovery) || !allowed()) return;
      const target = usageTarget(host, env);
      if (!target) return;
      reporter = new BuildUsageReporter(target, allowed);
      const saved = (yield* fs.exists(path)) ? yield* fs.readFileString(path) : undefined;
      const previous = saved?.match(/^yes ((?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2})$/)?.[1];
      if (!previous) {
        current = saved === undefined ? "undecided" : "disabled";
        return;
      }
      current = "enabled";
      reporter.enable(yield* fs.readFileString(ideasPath).pipe(Effect.orElseSucceed(() => "")));
      yield* SubscriptionRef.set(state.buildUsage.since, yield* Clock.currentTimeMillis);
      reporter.health("Started");
      if (previous !== host.appVersion) {
        yield* write(true);
        if (host.appVersion.localeCompare(previous, "en", { numeric: true }) > 0)
          reporter.health("Update installed");
      }
    }).pipe(
      Effect.catch(() =>
        Effect.sync(() => {
          reporter?.stop();
          current = "unavailable";
        }),
      ),
      // Do Not Track, a managed policy or sharing being off also clears an earlier note.
      Effect.tap(() => (current === "enabled" ? Effect.void : Effect.ignore(forgetIdeas))),
    ),
  );
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      state.buildUsage.receiver = undefined;
      reporter?.stop();
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: Channels.GET_BUILD_USAGE,
      payload: Schema.Void,
      result: preference,
      handler: () => start.pipe(Effect.map(() => (allowed() ? current : ("unavailable" as const)))),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: Channels.SET_BUILD_USAGE,
      payload: Schema.Boolean,
      result: preference,
      handler: (share) =>
        mutex.withPermits(1)(
          Effect.gen(function* () {
            yield* start;
            if (!reporter || current === "unavailable" || (share && !allowed()))
              return "unavailable" as const;
            yield* write(share);
            if (share && allowed()) {
              current = "enabled";
              reporter.enable();
              yield* SubscriptionRef.set(state.buildUsage.since, yield* Clock.currentTimeMillis);
            }
            return current;
          }),
        ),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: Channels.RECORD_BUILD_USAGE,
      payload: BuildUsageSignalSchema,
      result: Schema.Void,
      handler: (signal) =>
        Effect.sync(() => {
          reporter?.record(signal);
        }).pipe(Effect.andThen(saveIdeas)),
    }),
  );
  // Never delay launching the app or capture a game renderer's failures.
  yield* Effect.forkScoped(
    Effect.gen(function* () {
      yield* start;
      const active = reporter;
      if (!active || current === "unavailable") return;
      state.buildUsage.receiver = active;
      let lastStatus = updates.latest.status;
      yield* Effect.forkScoped(
        updates.changes.pipe(
          Stream.runForEach((update) =>
            Effect.sync(() => {
              if (lastStatus === update.status) return;
              lastStatus = update.status;
              if (update.status === "downloaded") active.health("Update ready");
              if (update.status === "error") active.health("Update failed");
            }),
          ),
        ),
      );
      yield* SubscriptionRef.changes(state.primaryBackendStartup).pipe(
        Stream.runForEach((startup) =>
          Effect.sync(() => {
            if (startup._tag === "Failing") active.health("Startup failed");
          }),
        ),
      );
    }),
  );
});
