import { isDelegatedAppThread, type ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { issueAssetUrl } from "../assets/AssetAccess.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { failed, GameCheckBrowser, type Result } from "../preview/GameCheckBrowser.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { loopbackUrlHostForAddress } from "../startupAccess.ts";
import { ManagedProjectFolders } from "./ManagedProjectFolders.ts";
import { inspectStarter } from "./NewGame.ts";
import { checkPlayMap, isPlayMap, webGameEntry, webPlayStatus } from "./PlayVersions.ts";
import { ProjectService } from "./ProjectService.ts";

export class GameCheck extends Context.Service<
  GameCheck,
  { readonly check: (id: ThreadId, path: string, testMovement?: boolean) => Effect.Effect<Result> }
>()("t3/project/GameCheck") {}

// Use Play's workspace-file signer, never a project web server or a caller URL.
// The asset handler scopes relative requests to the selected HTML file's folder.
const run = Effect.fn("GameCheck.run")(function* (
  id: ThreadId,
  path: string,
  testMovement = false,
) {
  const address = (yield* HttpServer.HttpServer).address;
  if (typeof address === "string" || !("port" in address)) return failed("unavailable");
  const host = loopbackUrlHostForAddress(address);
  if (host !== "127.0.0.1" && host !== "[::1]") return failed("unavailable");
  const projections = yield* ProjectionStoreV2;
  const thread = yield* projections.getThread(id);
  if (thread.deletedAt || thread.archivedAt || thread.glitchlessArt) return failed("entry");
  const project = yield* (yield* ProjectService).getById(thread.projectId);
  if (Option.isNone(project) || project.value.archivedAt || project.value.deletedAt)
    return failed("entry");
  const root = project.value.workspaceRoot;
  const workspaceRoot = thread.worktreePath ?? root;
  const helper = isDelegatedAppThread(thread) || !!thread.glitchlessPrototype;
  // Only the lead edits the version list, so a helper's check never mentions it.
  const subagents = helper
    ? []
    : (yield* projections.getThreadRecords(id, ["subagents"])).subagents;
  const playMap = helper
    ? undefined
    : yield* Effect.promise(() => checkPlayMap(workspaceRoot, subagents).catch(() => undefined));
  if (isPlayMap(path)) {
    if (!playMap) return failed("entry");
    return playMap.skipped.length
      ? { ...failed("map"), playMap }
      : { ...failed("map"), ready: true, reason: null, playMap };
  }
  const report = (result: Result): Result =>
    playMap?.skipped.length ? { ...result, playMap } : result;
  const entry = yield* Effect.promise(() =>
    webGameEntry(workspaceRoot, path, thread.glitchlessPrototype),
  );
  if (!entry) return report(failed("entry"));
  const starter = yield* inspectStarter(
    yield* Path.Path,
    (yield* ManagedProjectFolders).namedProjectsRoot,
    root,
  );
  const preferred = (yield* (yield* ServerSettingsService).getSettings).projectSettingsOverrides[
    thread.projectId
  ]?.gameDirection?.engine;
  const local =
    !!starter &&
    starter.status !== "off" &&
    (starter.engine === "web" ||
      starter.engine === "undecided" ||
      /^(browser|web)$/i.test(preferred ?? ""));
  const issue = issueAssetUrl({
    resource: { _tag: "workspace-file", threadId: thread.id, path: entry },
    workspaceRoot,
  });
  const asset = yield* issue;
  const url = new URL(asset.relativeUrl, `http://${host}:${address.port}`);
  url.searchParams.set("glitchless-play", "probe");
  if (local) url.searchParams.set("glitchless-local", "1");
  const result = yield* (yield* GameCheckBrowser).check(
    url.href,
    local,
    testMovement,
    asset.fileRevision,
  );
  if (!result.ready) return report(result);
  if (asset.fileRevision && (yield* issue).fileRevision !== asset.fileRevision)
    return report({ ...result, ready: false, reason: "stale" });
  if (helper) return result;
  if (starter?.status === "starter" && entry === "index.html")
    return report({ ...result, active: false });
  // The probe takes seconds, so a helper may have stopped or started since.
  const latest = yield* projections.getThreadRecords(id, ["subagents"]);
  const status = yield* Effect.promise(() => webPlayStatus(workspaceRoot, entry, latest.subagents));
  return report({ ...result, ...status });
});

export const layer = Layer.effect(
  GameCheck,
  Effect.gen(function* () {
    const services = yield* Effect.context<Effect.Services<ReturnType<typeof run>>>();
    return GameCheck.of({
      check: Effect.fn("GameCheck.check")((id, path, testMovement) =>
        run(id, path, testMovement).pipe(
          Effect.provideContext(services),
          Effect.orElseSucceed(() => failed("unavailable")),
        ),
      ),
    });
  }),
);
