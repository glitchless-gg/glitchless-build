import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CheckpointId,
  CheckpointScopeId,
  NodeId,
  OrchestrationV2Checkpoint,
  ProjectId,
  type ProjectUndoChange,
  ThreadId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import { checkpointRefForScopeOrdinal } from "../orchestration-v2/CheckpointService.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as CheckpointStore from "./CheckpointStore.ts";
import * as ProjectUndo from "./ProjectUndo.ts";

const layerPlatform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const layerTest = ProjectUndo.layer.pipe(
  Layer.provideMerge(CheckpointStore.layer),
  Layer.provideMerge(EventSink.layer),
  Layer.provideMerge(Layer.mergeAll(EventStore.layer, ProjectionStore.layer, ProjectStore.layer)),
  Layer.provideMerge(VcsDriverRegistry.layer),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(IdAllocator.layer),
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provideMerge(
    ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "t3-project-undo-test-" }),
  ),
  Layer.provideMerge(layerPlatform),
);

const projectId = ProjectId.make("game");
const threadId = ThreadId.make("chat");
const scopeId = CheckpointScopeId.make("scope");
const encodeCheckpoint = Schema.encodeSync(
  Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2Checkpoint)),
);

const makeFixture = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const vcsProcess = yield* VcsProcess.VcsProcess;
  const store = yield* CheckpointStore.CheckpointStore;
  const sql = yield* SqlClient.SqlClient;
  const cwd = yield* fileSystem.realPath(
    yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-project-undo-" }),
  );
  const git = (args: ReadonlyArray<string>) =>
    vcsProcess
      .run({
        operation: "ProjectUndo.test",
        command: "git",
        cwd,
        args: ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
      })
      .pipe(Effect.map(({ stdout }) => stdout.trim()));
  const write = Effect.fnUntraced(function* (name: string, content: string) {
    yield* fileSystem.makeDirectory(path.dirname(path.join(cwd, name)), { recursive: true });
    yield* fileSystem.writeFileString(path.join(cwd, name), content);
  });
  const readFile = (name: string) =>
    fileSystem.readFileString(path.join(cwd, name)).pipe(Effect.orElseSucceed(() => null));
  const undo = yield* ProjectUndo.ProjectUndo;
  const change = (input: ProjectUndoChange) => undo.change(projectId, input, { by: "person" });

  yield* git(["init", "--quiet"]);
  yield* write("tracked.txt", "committed\n");
  yield* git(["add", "."]);
  yield* git(["commit", "--quiet", "-m", "first"]);
  const at = "2026-01-01T00:00:00.000Z";
  yield* sql`INSERT INTO projection_projects ${sql.insert({
    project_id: projectId,
    title: "Game",
    workspace_root: cwd,
    scripts_json: "[]",
    created_at: at,
    updated_at: at,
  })}`;
  yield* sql`INSERT INTO orchestration_v2_projection_threads ${sql.insert({
    thread_id: threadId,
    project_id: projectId,
    title: "Chat",
    default_provider: "codex",
    runtime_mode: "full-access",
    interaction_mode: "default",
    created_at: at,
    updated_at: at,
    payload_json: "{}",
  })}`;
  const checkpoint = Effect.fnUntraced(function* (
    ordinal: number,
    status: "ready" | "error" = "ready",
  ) {
    const ref = yield* checkpointRefForScopeOrdinal({ scopeId, ordinalWithinScope: ordinal });
    yield* store.captureCheckpoint({ cwd, checkpointRef: ref });
    const capturedAt = DateTime.makeUnsafe(Date.UTC(2026, 0, 1, 0, ordinal));
    const id = CheckpointId.make(`checkpoint-${ordinal}`);
    yield* sql`INSERT INTO orchestration_v2_projection_checkpoints ${sql.insert({
      checkpoint_id: id,
      thread_id: threadId,
      scope_id: scopeId,
      node_id: "node",
      ordinal_within_scope: ordinal,
      status,
      captured_at: DateTime.formatIso(capturedAt),
      payload_json: encodeCheckpoint({
        id,
        threadId,
        scopeId,
        runId: null,
        nodeId: NodeId.make("node"),
        parentCheckpointId: null,
        ordinalWithinScope: ordinal,
        appRunOrdinal: null,
        ref,
        status,
        files: [],
        capturedAt,
      }),
    })}`;
    return ref;
  });
  return { change, checkpoint, cwd, fileSystem, git, path, readFile, sql, undo, write };
});

it.live("a clean-up frees only what nothing else in the repository still needs", () =>
  Effect.gen(function* () {
    const { change, checkpoint, cwd, fileSystem, git, path, readFile, sql, undo, write } =
      yield* makeFixture;
    // Each of these is in the first checkpoint and is also held in one other way.
    yield* write("old-only.txt", "nothing else has this\n");
    yield* write("committed-later.txt", "committed after the checkpoint\n");
    yield* write("stashed.txt", "stashed after the checkpoint\n");
    yield* write("named.txt", "in a saved point\n");
    yield* write("still-here.txt", "in every checkpoint\n");
    const first = yield* checkpoint(1);
    const saved = yield* change({ type: "save", name: "Combat feels right" });
    assert(saved.outcome === "done");
    yield* git(["stash", "push", "--quiet", "--include-untracked", "--", "stashed.txt"]);
    yield* git(["add", "committed-later.txt"]);
    yield* git(["commit", "--quiet", "-m", "later"]);
    const orphan = yield* git(["commit-tree", "HEAD^{tree}", "-m", "someone's own lost commit"]);
    yield* fileSystem.remove(path.join(cwd, "old-only.txt"));
    yield* fileSystem.remove(path.join(cwd, "named.txt"));
    yield* checkpoint(2);
    const newest = yield* checkpoint(3);

    const objects = path.join(cwd, ".git/objects");
    for (const file of yield* fileSystem.readDirectory(objects, { recursive: true })) {
      if (/^[0-9a-f]{2}\/[0-9a-f]{38}$/.test(file)) {
        yield* fileSystem.utimes(path.join(objects, file), 1, 1);
      }
    }
    const cleanUp = change({ type: "clean-up" });
    assert.deepEqual(yield* cleanUp, { outcome: "problem", problem: "nothing-to-keep" });
    yield* change({ type: "settings", keep: { unit: "checkpoints", amount: 1 } });
    // A turn that is running could be about to save on top of any of it.
    yield* sql`INSERT INTO orchestration_v2_projection_runs ${sql.insert({
      run_id: "run",
      thread_id: threadId,
      ordinal: 1,
      provider: "codex",
      status: "running",
      requested_at: "2026-01-01T00:00:00.000Z",
      payload_json: "{}",
    })}`;
    assert.deepEqual(yield* cleanUp, { outcome: "problem", problem: "busy" });
    yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed'`;

    const preview = yield* change({ type: "clean-up", preview: true });
    assert(preview.outcome === "done");
    yield* git(["rev-parse", "--verify", `${first}^{commit}`]);
    const cleaned = yield* cleanUp;
    assert(cleaned.outcome === "done");
    assert.deepEqual([cleaned.removed, cleaned.freedBytes], [preview.removed, preview.freedBytes]);
    assert.strictEqual(cleaned.removed, 2);
    assert.isAbove(cleaned.freedBytes, 0);
    assert.deepEqual(
      (yield* sql<{ readonly status: string }>`
        SELECT status FROM orchestration_v2_projection_checkpoints ORDER BY ordinal_within_scope
      `).map(({ status }) => status),
      ["missing", "missing", "ready"],
    );

    yield* git(["fsck", "--full", "--no-dangling"]);
    assert.strictEqual(yield* git(["cat-file", "-t", orphan]), "commit");
    assert.strictEqual(yield* git(["show", `${newest}:still-here.txt`]), "in every checkpoint");
    assert.strictEqual(
      yield* git(["show", "stash@{0}^3:stashed.txt"]),
      "stashed after the checkpoint",
    );
    // The next capture starts from the saved index, whose files must all still be stored.
    yield* write("next.txt", "next\n");
    yield* git(["fsck", "--connectivity-only"]);
    yield* checkpoint(4);

    const [point] = cleaned.undo.points;
    assert.deepInclude(point, { name: "Combat feels right", by: "person" });
    assert.strictEqual((yield* change({ type: "restore", id: point!.id })).outcome, "done");
    assert.strictEqual(yield* readFile("named.txt"), "in a saved point\n");
    assert.strictEqual(yield* readFile("next.txt"), null);
    // Going back is itself a step someone can take back.
    const after = yield* undo.status(projectId);
    assert(after.outcome === "ready");
    const before = after.undo.points[0]!;
    assert.strictEqual(before.name, "Before going back to Combat feels right");
    yield* change({ type: "restore", id: before.id });
    assert.strictEqual(yield* readFile("next.txt"), "next\n");
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.live("deletes a temporary folder only once it is finished and nothing in it is unique", () =>
  Effect.gen(function* () {
    const { change, cwd, git, path, readFile, undo, write } = yield* makeFixture;
    const deleted = (folder: string) => change({ type: "delete-folder", folder });
    const ask = (folder: string, temporary: boolean) =>
      undo
        .approvalNeeded(projectId, { type: "skip", folders: [folder], temporary })
        .pipe(
          Effect.map((needed) => (needed.outcome === "ready" ? needed.question !== null : needed)),
        );
    // Glitchy can mark a folder it is about to make; one with files in it is the person's to give up.
    assert.isFalse(yield* ask("copy", true));
    assert.isTrue(yield* ask("copy", false));
    yield* write("copy/level.umap", "copied\n");
    assert.isTrue(yield* ask("copy", true));

    for (const folder of ["..", "../other", ".git", "/", "", "tracked.txt"]) {
      assert.strictEqual(
        (yield* change({ type: "skip", folders: [folder] })).outcome,
        "problem",
        folder,
      );
    }
    yield* change({ type: "skip", folders: ["copy", "kept", "clone"], temporary: true });
    assert.deepEqual(yield* deleted("copy"), { outcome: "problem", problem: "not-found" });

    yield* write("kept/tracked.txt", "tracked\n");
    yield* git(["add", "kept"]);
    yield* git(["init", "--quiet", "clone/inner"]);
    yield* write("clone/inner/work.txt", "only here\n");
    yield* change({ type: "merged", folders: ["copy", "kept", "clone"] });
    assert.deepEqual(yield* deleted("kept"), { outcome: "problem", problem: "tracked-files" });
    assert.deepEqual(yield* deleted("clone"), { outcome: "problem", problem: "has-repository" });
    const done = yield* deleted(path.join(cwd, "copy"));
    assert(done.outcome === "done");
    assert.deepEqual(
      done.undo.skipped.map((folder) => folder.path),
      ["kept", "clone"],
    );
    assert.strictEqual(yield* readFile("copy/level.umap"), null);
    assert.strictEqual(yield* readFile("clone/inner/work.txt"), "only here\n");
    assert.strictEqual(yield* readFile("tracked.txt"), "committed\n");
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.live("a late answer counts for a day, for exactly what was asked", () =>
  Effect.gen(function* () {
    const { undo } = yield* makeFixture;
    const sql = yield* SqlClient.SqlClient;
    const said = (state: string) => undo.laterAnswer(threadId, state);
    const reply = (answer: string, at: string) =>
      sql`UPDATE orchestration_v2_projection_runtime_requests SET status = 'resolved',
        resolved_at = ${at}, payload_json = json_set(payload_json, '$.answers',
        json(${`{"approve":"${answer}"}`})) WHERE status = 'pending'`;
    const now = DateTime.formatIso(yield* DateTime.now);
    assert.isUndefined(yield* said("skip renders"));
    assert.isTrue(yield* undo.askLater(threadId, "skip renders", "Leave renders out of undo?"));
    assert.strictEqual(yield* said("skip renders"), "waiting");
    yield* reply("Yes, go ahead", now);
    assert.strictEqual(yield* said("skip renders"), "yes");
    assert.isUndefined(yield* said("skip renders and saves"));
    yield* undo.askLater(threadId, "skip saves", "Leave saves out of undo?");
    yield* reply("No, keep undo", now);
    assert.strictEqual(yield* said("skip saves"), "no");
    yield* undo.askLater(threadId, "skip music", "Leave music out of undo?");
    yield* reply("Yes, go ahead", "2026-01-01T00:00:00.000Z");
    assert.isUndefined(yield* said("skip music"));
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.live("tells Glitchy when undo keeps failing, and about a milestone until a point is saved", () =>
  Effect.gen(function* () {
    const { change, checkpoint, undo } = yield* makeFixture;
    const notice = (milestone?: string) => undo.notice(projectId, milestone);
    yield* checkpoint(1);
    yield* checkpoint(2, "error");
    yield* checkpoint(3, "error");
    assert.isUndefined(yield* notice());
    yield* checkpoint(4, "error");
    assert.include(yield* notice("finished “Double jump”"), "the last 3 checkpoints failed");
    yield* change({ type: "settings", mode: "off" });
    assert.isUndefined(yield* notice("finished “Double jump”"));
    yield* change({ type: "settings", mode: "on" });
    yield* checkpoint(5);

    assert.include(yield* notice("finished “Double jump”"), "Double jump");
    yield* change({ type: "save", name: "Double jump works" });
    assert.isUndefined(yield* notice("finished “Double jump”"));
    // One nobody saves is let go rather than raised every turn.
    assert.isDefined(yield* notice("finished “Boss”"));
    assert.isDefined(yield* notice("finished “Boss”"));
    assert.isUndefined(yield* notice("finished “Boss”"));
    assert.isUndefined(yield* notice("finished “Boss”"));
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);
