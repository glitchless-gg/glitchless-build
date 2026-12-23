import {
  type DevinCloudError,
  type DevinCloudEvent,
  DevinCloudRequest,
  type DevinCloudResult,
  DevinCloudSession,
} from "@t3tools/contracts";
import { DesktopState } from "./DesktopState.ts";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import { makeDevinApi } from "./DevinApi.ts";
import { makeDevinAcp } from "./DevinAcp.ts";
import { managedDevinFolder, previewDevinFiles, uploadDevinFiles } from "./DevinFiles.ts";

const Profile = Schema.fromJsonString(
  Schema.Struct({
    auth: DevinCloudRequest,
    sessions: Schema.Array(DevinCloudSession),
    pending: Schema.Array(DevinCloudSession.fields.game),
    pendingDrafts: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          game: DevinCloudSession.fields.game,
          proposal: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
        }),
      ),
    ),
  }),
);
type Connection = typeof Profile.Type & {
  readonly auth: Extract<DevinCloudRequest, { type: "connect" }>;
  readonly persistent: boolean;
};
const readProfile = Schema.decodeUnknownOption(Profile);
const writeProfile = Schema.encodeOption(Profile);
const readSession = Schema.decodeUnknownOption(DevinCloudSession);
const canForget = (session: DevinCloudSession) =>
  session.status === "finished" ||
  session.status === "failed" ||
  session.status === "missing" ||
  session.status === "stopped";
const failure = (error: DevinCloudError) => ({ ok: false, error }) as const;

export const make = Effect.fnUntraced(function* (publish: (event: DevinCloudEvent) => void) {
  const api = makeDevinApi();
  const { buildUsage } = yield* DesktopState;
  const random = yield* SecureRandom.SecureRandom;
  const host = yield* DesktopEnvironment.DesktopEnvironment;
  const windows = yield* ElectronWindow.ElectronWindow;
  const dialog = yield* ElectronDialog.ElectronDialog;
  const acp = makeDevinAcp(publish);
  yield* Effect.addFinalizer(() => Effect.sync(() => acp.close()));
  // An inline draft and the editable panel can each hold a reviewed selection.
  // Keep only metadata, and re-read and check the digest before uploading.
  const files = new Map<string, { game: string; root: string; digest: string; managed: boolean }>();
  const fs = yield* FileSystem.FileSystem;
  const storage = yield* ElectronSafeStorage.ElectronSafeStorage;
  const path = host.path.join(host.stateDir, "devin-cloud-v1");
  const writes = yield* Semaphore.make(1);
  let current: Connection | "locked" | undefined;

  const protectedStorage = Effect.gen(function* () {
    if (!(yield* storage.isEncryptionAvailable)) return false;
    if (host.platform !== "linux") return true;
    const backend = Option.getOrUndefined(yield* storage.selectedStorageBackend);
    return (
      backend === "gnome_libsecret" ||
      backend === "kwallet" ||
      backend === "kwallet5" ||
      backend === "kwallet6"
    );
  }).pipe(Effect.orElseSucceed(() => false));

  // Don't prompt for the keychain on launch, nor overwrite a locked profile with a new account.
  const load = yield* Effect.cached(
    Effect.gen(function* () {
      if (!(yield* fs.exists(path))) return;
      current = "locked";
      if (!(yield* protectedStorage)) return;
      const saved = readProfile(yield* storage.decryptString(yield* fs.readFile(path)));
      if (Option.isSome(saved) && saved.value.auth.type === "connect") {
        current = { ...saved.value, auth: saved.value.auth, persistent: true };
      }
    }).pipe(
      Effect.catch(() =>
        Effect.sync(() => {
          current = "locked";
        }),
      ),
    ),
  );

  const save = Effect.fnUntraced(
    function* (next: Connection) {
      if (next.persistent) {
        if (!(yield* protectedStorage)) return yield* Effect.fail("storage" as const);
        const json = writeProfile(next);
        if (Option.isNone(json)) return yield* Effect.fail("storage" as const);
        const encrypted = yield* storage.encryptString(json.value);
        yield* fs.makeDirectory(host.stateDir, { recursive: true });
        const temp = path + "." + (yield* Random.nextIntBetween(0, 0xffffff));
        yield* fs.writeFile(temp, encrypted, { flag: "wx", mode: 0o600 });
        yield* fs
          .rename(temp, path)
          .pipe(Effect.onError(() => fs.remove(temp, { force: true }).pipe(Effect.ignore)));
      }
      current = next;
    },
    Effect.mapError(() => "storage" as const),
  );

  type Extra = Pick<Extract<DevinCloudResult, { ok: true }>, "preview" | "report">;
  function state(extra?: Extra | void): DevinCloudResult {
    if (current === "locked") return failure("storage");
    if (current)
      buildUsage.receiver?.record({ type: "integration_connected", integration: "Devin" });
    return {
      ok: true,
      ...extra,
      state: current
        ? {
            connected: true,
            persistent: current.persistent,
            orgId: current.auth.orgId,
            sessions: current.sessions,
            ...(current.pending.length ? { pending: current.pending } : {}),
          }
        : { connected: false, persistent: false, sessions: [] },
    };
  }

  const mutate = Effect.fnUntraced(function* (
    request: Exclude<DevinCloudRequest, { type: "state" }>,
  ): Effect.fn.Return<void | Extra, DevinCloudError> {
    if (request.type === "disconnect") {
      yield* fs.remove(path, { force: true }).pipe(Effect.mapError(() => "storage" as const));
      acp.close();
      files.clear();
      current = undefined;
      return;
    }
    const profile = current;
    if (profile === "locked") return yield* Effect.fail("storage" as const);
    if (request.type === "connect") {
      if (profile) return yield* Effect.fail("busy" as const);
      const checked = yield* Effect.tryPromise({
        try: () => api.check(request),
        catch: () => "unavailable" as const,
      });
      if (!checked.ok) return yield* Effect.fail(checked.error);
      return yield* save({
        auth: request,
        persistent: yield* protectedStorage,
        sessions: [],
        pending: [],
      });
    }
    if (!profile) return yield* Effect.fail("disconnected" as const);
    const { auth, sessions, pending } = profile;
    if ("orgId" in request && request.orgId !== auth.orgId)
      return yield* Effect.fail("disconnected" as const);
    if (request.type === "preview") {
      const version = request.version;
      const entry = version?.entry.split("/").slice(1).join("/");
      if (
        version &&
        (!host.path.isAbsolute(version.workspaceRoot) ||
          /^[\\/]{2}|[\p{Cc}\p{Cf}]/u.test(version.workspaceRoot))
      )
        return yield* Effect.fail("files" as const);
      const managed =
        version &&
        (yield* Effect.tryPromise({
          try: () => managedDevinFolder(host.baseDir, version.workspaceRoot, version.entry),
          catch: () => "files" as const,
        }));
      if (request.managedOnly && !managed) return;
      const start = version
        ? host.path.join(version.workspaceRoot, version.entry.split("/")[0]!)
        : request.initialPath?.trim();
      const root =
        managed ??
        Option.getOrUndefined(
          yield* dialog
            .pickFolder({
              owner: yield* windows.main,
              defaultPath:
                start && !/^[\\/]{2}/.test(start)
                  ? host.resolvePickFolderDefaultPath({ initialPath: start })
                  : Option.none(),
            })
            .pipe(Effect.mapError(() => "files" as const)),
        );
      if (!root) return;
      if (version && !managed && root !== start) return yield* Effect.fail("files" as const);
      const result = yield* Effect.tryPromise({
        try: () => previewDevinFiles(root, !!managed),
        catch: () => "files" as const,
      });
      if (!result.ok) return yield* Effect.fail(result.error);
      if (entry && !result.value.files.includes(entry)) return yield* Effect.fail("files" as const);
      const selection = yield* random.uuidV4().pipe(Effect.mapError(() => "files" as const));
      const { digest, ...preview } = result.value;
      if (files.size >= 12) files.delete(files.keys().next().value!);
      files.set(selection, { game: request.game, root, digest, managed: !!managed });
      return {
        preview: { game: request.game, folder: host.path.basename(root), selection, ...preview },
      };
    }
    if (request.type === "clearPending" || request.type === "link") {
      if (!pending.includes(request.game)) return yield* Effect.fail("missing" as const);
      const cleared = {
        ...profile,
        pending: pending.filter((game) => game !== request.game),
        pendingDrafts: profile.pendingDrafts?.filter((d) => d.game !== request.game) ?? [],
      };
      if (request.type === "clearPending") return yield* save(cleared);
      if (sessions.some((s) => s.sessionId === request.sessionId))
        return yield* Effect.fail("busy" as const);
      const checked = yield* Effect.tryPromise({
        try: () => api.refresh(auth, request.sessionId),
        catch: () => "unavailable" as const,
      });
      if (!checked.ok) return yield* Effect.fail(checked.error);
      const slot = sessions.reduce(
        (max, s) => (s.game === request.game ? Math.max(max, s.slot ?? 1) : max),
        0,
      );
      const draft = profile.pendingDrafts?.find((d) => d.game === request.game);
      const session = readSession({
        ...checked.value,
        ...(draft && { proposal: draft.proposal }),
        game: request.game,
        slot: slot + 1,
        updatedAt: yield* Clock.currentTimeMillis,
      });
      if (Option.isNone(session)) return yield* Effect.fail("unavailable" as const);
      return yield* save({
        ...cleared,
        sessions: [session.value, ...sessions],
      });
    }
    if (request.type === "start") {
      if (pending.includes(request.game)) return yield* Effect.fail("uncertain" as const);
      const existing = sessions.filter((session) => session.game === request.game);
      const alongside = request.alongside ?? [];
      if (
        (request.proposal && existing.some((s) => s.proposal === request.proposal)) ||
        existing.length !== alongside.length ||
        existing.some((s) => !alongside.includes(s.sessionId))
      ) {
        return yield* Effect.fail("busy" as const);
      }
      const prompts = [request.prompt, ...(request.additional ?? [])];
      if (
        (request.fromChat &&
          (!request.proposal ||
            !request.selection ||
            !files.get(request.selection)?.managed ||
            request.maxAcu !== 5 ||
            request.additional ||
            request.repo ||
            request.platform)) ||
        !Number.isSafeInteger(request.maxAcu * prompts.length) ||
        (request.selection && request.repo)
      ) {
        return yield* Effect.fail("invalid" as const);
      }
      let attachment: string | undefined;
      if (request.selection) {
        const chosen = files.get(request.selection);
        if (!chosen || chosen.game !== request.game) {
          return yield* Effect.fail("changed" as const);
        }
        const uploaded = yield* Effect.tryPromise({
          try: () =>
            uploadDevinFiles(auth, chosen.root, chosen.digest, globalThis.fetch, chosen.managed),
          catch: () => "files" as const,
        });
        if (!uploaded.ok) return yield* Effect.fail(uploaded.error);
        attachment = uploaded.value;
      }
      // Each POST starts independent work. Checkpoint every receipt before the next
      // request so a lost response never causes us to repeat the whole batch.
      let checkpoint = profile;
      let slot = existing.reduce((max, s) => Math.max(s.slot ?? 1, max), 0);
      for (const prompt of prompts) {
        yield* save({
          ...checkpoint,
          pending: [...pending, request.game],
          ...(request.proposal && {
            pendingDrafts: [
              ...(checkpoint.pendingDrafts ?? []),
              { game: request.game, proposal: request.proposal },
            ],
          }),
        });
        const created = yield* Effect.tryPromise({
          try: () => api.start(auth, { ...request, prompt }, attachment),
          catch: () => "uncertain" as const,
        });
        if (!created.ok) {
          if (created.error !== "uncertain") yield* save(checkpoint);
          return yield* Effect.fail(created.error);
        }
        const session = readSession({
          ...created.value,
          game: request.game,
          slot: ++slot,
          ...(request.repo ? { repo: request.repo } : {}),
          ...(request.platform ? { platform: request.platform } : {}),
          ...(request.proposal ? { proposal: request.proposal } : {}),
          maxAcu: request.maxAcu,
          updatedAt: yield* Clock.currentTimeMillis,
        });
        if (
          Option.isNone(session) ||
          checkpoint.sessions.some((s) => s.sessionId === created.value.sessionId)
        ) {
          return yield* Effect.fail("uncertain" as const);
        }
        // One receipt per new machine, including a partial batch. Never count links or refreshes.
        buildUsage.receiver?.record({ type: "devin_session_started" });
        checkpoint = { ...profile, sessions: [session.value, ...checkpoint.sessions] };
        yield* save(checkpoint).pipe(
          Effect.catch(() => {
            // Keep the new link reachable in this process even if the disk fills up.
            current = checkpoint;
            return Effect.fail("uncertain" as const);
          }),
        );
      }
      if (request.selection) files.delete(request.selection);
      return;
    }
    const previous = sessions.find(
      (session) => session.game === request.game && session.sessionId === request.sessionId,
    );
    if (!previous) return yield* Effect.fail("missing" as const);
    if (request.type === "report") {
      const result = yield* Effect.tryPromise({
        try: () => api.report(auth, previous.sessionId),
        catch: () => "unavailable" as const,
      });
      if (!result.ok) return yield* Effect.fail(result.error);
      if (current !== profile) return yield* Effect.fail("busy" as const);
      return { report: { game: previous.game, sessionId: previous.sessionId, ...result.value } };
    }
    const others = sessions.filter((session) => session !== previous);
    if (request.type === "forget") {
      if (!canForget(previous)) return yield* Effect.fail("busy" as const);
      acp.unwatch(previous.sessionId, true);
      return yield* save({ ...profile, sessions: others });
    }
    if (request.type === "unwatch") {
      acp.unwatch(previous.sessionId);
      return;
    }
    if (request.type === "watch" || request.type === "message") {
      if (previous.status === "stopped" || previous.status === "missing")
        return yield* Effect.fail("missing" as const);
      if (request.type === "watch") {
        acp.watch(auth, previous.sessionId);
        return;
      }
      const sent = yield* Effect.tryPromise({
        try: () => acp.send(auth, previous.sessionId, request.prompt),
        catch: () => "delivery" as const,
      });
      if (!sent.ok)
        return yield* Effect.fail(sent.error === "uncertain" ? ("delivery" as const) : sent.error);
      return;
    }
    const { acu: _previousUsage, ...receipt } = previous;
    let updated: DevinCloudSession;
    if (request.type === "stop") {
      if (previous.status === "stopped") return;
      const stopped = yield* Effect.tryPromise({
        try: () => api.stop(auth, previous.sessionId),
        catch: () => "unavailable" as const,
      });
      if (!stopped.ok) return yield* Effect.fail(stopped.error);
      updated = { ...receipt, ...stopped.value, status: "stopped" };
    } else {
      const refreshed = yield* Effect.tryPromise({
        try: () => api.refresh(auth, previous.sessionId),
        catch: () => "unavailable" as const,
      });
      if (!refreshed.ok) {
        if (refreshed.error !== "missing") return yield* Effect.fail(refreshed.error);
        updated = { ...receipt, status: "missing" };
      } else {
        if (refreshed.value.sessionId !== previous.sessionId)
          return yield* Effect.fail("missing" as const);
        updated = { ...receipt, ...refreshed.value };
      }
    }
    const session = readSession({ ...updated, updatedAt: yield* Clock.currentTimeMillis });
    if (Option.isNone(session)) return yield* Effect.fail("unavailable" as const);
    if (updated.status === "stopped" || updated.status === "missing")
      acp.unwatch(previous.sessionId, true);
    yield* save({
      ...profile,
      sessions: sessions.map((s) => (s === previous ? session.value : s)),
    });
  });

  return Effect.fnUntraced(function* (
    request: DevinCloudRequest,
  ): Effect.fn.Return<DevinCloudResult> {
    yield* load;
    if (request.type === "state") return state();
    if (request.type === "watch" || request.type === "unwatch" || request.type === "report") {
      return yield* mutate(request).pipe(Effect.match({ onFailure: failure, onSuccess: state }));
    }
    const result = yield* writes.withPermitsIfAvailable(1)(
      mutate(request).pipe(Effect.match({ onFailure: failure, onSuccess: state })),
    );
    return Option.getOrElse(result, () => failure("busy"));
  });
});
