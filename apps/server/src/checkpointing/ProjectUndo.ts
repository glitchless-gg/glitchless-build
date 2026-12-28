import {
  CheckpointRef,
  CheckpointScopeId,
  OrchestrationV2Checkpoint,
  type OrchestrationV2DomainEvent,
  type ProjectId,
  type ProjectUndo as ProjectUndoStatus,
  ProjectUndoActor,
  type ProjectUndoChange,
  type ProjectUndoChangeResult,
  type ProjectUndoKeep,
  type ProjectUndoPoint,
  ProjectUndoProblem,
  type ProjectUndoScan,
  type ProjectUndoStatusResult,
  type ThreadId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hash from "effect/Hash";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import * as SqlClient from "effect/sql/SqlClient";

import { checkpointRefForScopeOrdinal } from "../orchestration-v2/CheckpointService.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as CheckpointIndexRecovery from "../vcs/checkpointIndexRecovery.ts";
import * as CheckpointLeftOut from "../vcs/checkpointLeftOut.ts";
import * as UndoConfig from "../vcs/undoConfig.ts";
import { LABEL_TRAILER, SAVED_REFS_PREFIX } from "../vcs/VcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as CheckpointStore from "./CheckpointStore.ts";
import * as UndoCleanUp from "./undoCleanUp.ts";
import * as UndoQuestion from "./undoQuestion.ts";
import * as UndoFolderScan from "./undoFolderScan.ts";

const SCAN_FRESH_MS = 10 * 60_000;
const RECENT_CHECKPOINTS = 1_000;
const EVENTS_AT_ONCE = 50;
const FAILURES_WORTH_TELLING = 3;
const MILESTONE_REMINDERS = 2;
const REPAIR_NEWS_MS = 60 * 60_000;

const sizeText = (bytes: number) =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;

export interface Actor {
  readonly by: "person" | "glitchy";
  /** The thread asking, whose own turn does not count as work in progress. */
  readonly threadId?: ThreadId;
}

class ProjectUndoError extends Schema.TaggedError<ProjectUndoError>()("ProjectUndoError", {
  problem: ProjectUndoProblem,
}) {
  override get message(): string {
    return `The project's undo could not be read or changed: ${this.problem}.`;
  }
}
const isProjectUndoError = Schema.is(ProjectUndoError);
const problem = (name: ProjectUndoProblem) => new ProjectUndoError({ problem: name });

const Label = Schema.fromJsonString(Schema.Struct({ name: Schema.String, by: ProjectUndoActor }));
const encodeLabel = Schema.encodeSync(Label);
const decodeLabel = Schema.decodeUnknownOption(Label);
const LABEL_PATTERN = new RegExp(`^${LABEL_TRAILER}: (\\{.*\\})$`, "m");
const decodeCheckpoint = Schema.decodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2Checkpoint)),
);

interface Repository {
  readonly projectId: ProjectId;
  readonly root: string;
  readonly gitCommonDir: string;
  readonly topLevel: string;
  /** The project's folder from the working-tree root, with a trailing slash unless it is the root. */
  readonly prefix: string;
}

interface CheckpointRow {
  readonly cwd: string | null;
  readonly status: string;
  readonly capturedAt: string;
}

/** Checkpoints fail per folder, so a working one elsewhere must not hide a folder that is stuck. */
const healthOf = (newestFirst: ReadonlyArray<CheckpointRow>, dayStart: string) => {
  const folders = new Map<string, { failures: number; ended: boolean }>();
  let lastGoodAt: string | null = null;
  let lastFailureAt: string | null = null;
  let failuresToday = 0;
  for (const { cwd, status, capturedAt } of newestFirst) {
    if (status !== "ready" && status !== "error") continue;
    const folder = folders.get(cwd ?? "") ?? { failures: 0, ended: false };
    folders.set(cwd ?? "", folder);
    if (status === "ready") {
      folder.ended = true;
      lastGoodAt ??= capturedAt;
      continue;
    }
    lastFailureAt ??= capturedAt;
    if (!folder.ended) folder.failures += 1;
    if (capturedAt >= dayStart) failuresToday += 1;
  }
  return {
    lastGoodAt,
    lastFailureAt,
    failuresToday,
    failuresInRow: Math.max(0, ...[...folders.values()].map(({ failures }) => failures)),
  };
};

export class ProjectUndo extends Context.Service<
  ProjectUndo,
  {
    readonly status: (
      projectId: ProjectId,
      options?: { readonly scan?: boolean },
    ) => Effect.Effect<ProjectUndoStatusResult>;
    /** What a person has to agree to before Glitchy may make `change`; null when nothing. */
    readonly approvalNeeded: (
      projectId: ProjectId,
      change: ProjectUndoChange,
    ) => Effect.Effect<
      | { readonly outcome: "ready"; readonly question: string | null }
      | { readonly outcome: "problem"; readonly problem: ProjectUndoProblem }
    >;
    /**
     * What Glitchy should know before a turn: undo that keeps failing, a repair Build started, a
     * finished copy that can go, or a `milestone` worth a point of its own.
     */
    readonly notice: (
      projectId: ProjectId,
      milestone: string | undefined,
    ) => Effect.Effect<string | undefined>;
    readonly change: (
      projectId: ProjectId,
      change: ProjectUndoChange,
      actor: Actor,
    ) => Effect.Effect<ProjectUndoChangeResult>;
    /** Leaves a question in the chat that nobody was there to answer. False when it could not. */
    readonly askLater: (
      threadId: ThreadId,
      state: string,
      question: string,
    ) => Effect.Effect<boolean>;
    /** The person's answer to `askLater` about exactly `state`. */
    readonly laterAnswer: (
      threadId: ThreadId,
      state: string,
    ) => Effect.Effect<"yes" | "no" | "waiting" | undefined>;
  }
>()("t3/checkpointing/ProjectUndo") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const checkpointStore = yield* CheckpointStore.CheckpointStore;
  const eventSink = yield* EventSink.EventSinkV2;
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const vcsProcess = yield* VcsProcess.VcsProcess;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const locks = yield* KeyedLock.make<string>();
  const scope = yield* Effect.scope;
  const scanning = new Set<ProjectId>();
  const reminders = new Map<ProjectId, { key: string; since: number; times: number }>();
  const scans = new Map<
    string,
    { readonly found: ProjectUndoScan; readonly skippedBytes: ReadonlyMap<string, number> }
  >();

  const git = (
    cwd: string,
    args: ReadonlyArray<string>,
    options?: Partial<VcsProcess.VcsProcessInput>,
  ) => vcsProcess.run({ operation: "ProjectUndo.git", command: "git", cwd, args, ...options });

  const readConfig = Effect.fnUntraced(function* (cwd: string) {
    const read = yield* git(cwd, UndoConfig.READ_ARGS, { allowNonZeroExit: true });
    if (read.exitCode > 1) return yield* problem("failed");
    return UndoConfig.parse(read.stdout);
  });

  const setConfig = (cwd: string, key: string, value: string | null) =>
    value === null
      ? // Exits 5 when it was not set.
        git(cwd, ["config", "--local", "--unset-all", key], { allowNonZeroExit: true })
      : git(cwd, ["config", "--local", "--replace-all", key, value]);
  const addToConfig = (cwd: string, key: string, value: string) =>
    git(cwd, ["config", "--local", "--add", key, value]);
  const removeFromConfig = (cwd: string, key: string, folder: string) =>
    Effect.forEach(
      // Someone may have typed it with a slash.
      [folder, `${folder}/`],
      (value) =>
        git(cwd, ["config", "--local", "--fixed-value", "--unset-all", key, value], {
          allowNonZeroExit: true,
        }),
      { discard: true },
    );

  const locate = Effect.fnUntraced(function* (projectId: ProjectId) {
    const project = yield* projects.get(projectId);
    if (Option.isNone(project)) return yield* problem("no-repository");
    const root = project.value.workspaceRoot;
    const found = yield* git(
      root,
      [
        "rev-parse",
        "--path-format=absolute",
        "--git-common-dir",
        "--show-toplevel",
        "--show-prefix",
      ],
      { allowNonZeroExit: true },
    );
    const lines = found.stdout.split("\n");
    if (found.exitCode !== 0 || lines.length !== 4) return yield* problem("no-repository");
    return {
      projectId,
      root,
      gitCommonDir: lines[0]!,
      topLevel: lines[1]!,
      prefix: lines[2]!,
    } satisfies Repository;
  });

  /** Settings name folders from the working-tree root, people and agents from the project. */
  const inProject = ({ prefix }: Repository, folders: ReadonlyArray<string>) =>
    folders.flatMap((folder) => (folder.startsWith(prefix) ? [folder.slice(prefix.length)] : []));

  const typeOf = (target: string) =>
    fileSystem.lstat(target).pipe(
      Effect.map((info) => info.type),
      Effect.orElseSucceed(() => undefined),
    );

  /** A folder of the project's own repository, spelled as on disk, from the working-tree root. */
  const resolveFolder = Effect.fnUntraced(function* (repository: Repository, input: string) {
    const given = input.replaceAll("\\", "/");
    const root = repository.root.replaceAll("\\", "/");
    const folder = UndoConfig.normalizeFolder(
      given.startsWith(`${root}/`) ? given.slice(root.length + 1) : given,
    );
    if (folder === undefined) return yield* problem("invalid-folder");
    let parent = folder;
    while ((yield* typeOf(path.join(repository.root, parent))) === undefined) {
      const end = parent.lastIndexOf("/");
      parent = end === -1 ? "" : parent.slice(0, end);
      if (parent === "") return `${repository.prefix}${folder}`;
    }
    const target = path.join(repository.root, parent);
    if ((yield* typeOf(target)) !== "Directory") return yield* problem("invalid-folder");
    // A repository inside this one has checkpoints of its own.
    const owner = yield* git(
      target,
      ["rev-parse", "--path-format=absolute", "--show-toplevel", "--show-prefix"],
      { allowNonZeroExit: true },
    );
    const [topLevel, prefix] = owner.stdout.split("\n");
    if (owner.exitCode !== 0 || topLevel !== repository.topLevel || !prefix) {
      return yield* problem("invalid-folder");
    }
    const spelled = `${prefix}${folder.slice(parent.length + 1)}`.replace(/\/$/, "");
    if (!spelled.startsWith(repository.prefix)) return yield* problem("invalid-folder");
    return spelled;
  });

  const readPoints = Effect.fnUntraced(function* (repository: Repository) {
    const listed = yield* git(repository.root, [
      "for-each-ref",
      "--format=%(refname)%00%(committerdate:unix)%00%(contents)%00",
      `${SAVED_REFS_PREFIX}/`,
    ]);
    const fields = listed.stdout.split("\0");
    const points: ProjectUndoPoint[] = [];
    for (let at = 0; at + 2 < fields.length; at += 3) {
      const id = fields[at]!.trim().slice(SAVED_REFS_PREFIX.length + 1);
      const label = decodeLabel(LABEL_PATTERN.exec(fields[at + 2]!)?.[1]);
      if (Option.isNone(label) || !/^[0-9a-z]{1,32}$/.test(id)) continue;
      points.push({
        id,
        name: label.value.name,
        by: label.value.by,
        savedAt: DateTime.formatIso(DateTime.makeUnsafe(Number(fields[at + 1]) * 1000)),
      });
    }
    // An id is the time it was saved, so it also orders two of the same second.
    return points.toSorted((a, b) => parseInt(b.id, 36) - parseInt(a.id, 36));
  });

  const readHealth = Effect.fnUntraced(function* (
    { projectId, root }: Repository,
    points: ReadonlyArray<ProjectUndoPoint>,
  ) {
    const rows = yield* sql<CheckpointRow>`
      SELECT json_extract(s.payload_json, '$.cwd') AS cwd, c.status AS status,
        c.captured_at AS "capturedAt"
      FROM orchestration_v2_projection_checkpoints c
      JOIN orchestration_v2_projection_threads t ON t.thread_id = c.thread_id
      LEFT JOIN orchestration_v2_projection_checkpoint_scopes s ON s.scope_id = c.scope_id
      WHERE t.project_id = ${projectId} AND t.deleted_at IS NULL
        AND c.status IN ('ready', 'error')
      ORDER BY c.captured_at DESC LIMIT ${RECENT_CHECKPOINTS}
    `;
    const counted = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM orchestration_v2_projection_checkpoints c
      JOIN orchestration_v2_projection_threads t ON t.thread_id = c.thread_id
      WHERE t.project_id = ${projectId} AND t.deleted_at IS NULL AND c.status = 'ready'
    `;
    const dayStart = DateTime.startOf(
      DateTime.setZone(yield* DateTime.now, DateTime.zoneMakeLocal()),
      "day",
    );
    return {
      // A named point proves the project's own folder can be saved, as a checkpoint would.
      ...healthOf(
        [
          ...rows,
          ...points.map(({ savedAt }) => ({ cwd: root, status: "ready", capturedAt: savedAt })),
        ].toSorted((a, b) =>
          a.capturedAt < b.capturedAt ? 1 : a.capturedAt > b.capturedAt ? -1 : 0,
        ),
        DateTime.formatIso(DateTime.toUtc(dayStart)),
      ),
      checkpoints: counted[0]?.count ?? 0,
    };
  });

  const scanFolders = Effect.fnUntraced(function* (
    repository: Repository,
    config: UndoConfig.UndoConfig,
    lastGoodAt: string | null,
  ) {
    const caches = yield* CheckpointLeftOut.find(fileSystem, path, repository.root, []);
    const found = yield* UndoFolderScan.scan({
      cwd: repository.root,
      ignored: caches.all,
      skipped: inProject(repository, config.skipped),
      savedAt: lastGoodAt === null ? null : DateTime.toEpochMillis(DateTime.makeUnsafe(lastGoodAt)),
    }).pipe(
      Effect.provideService(VcsProcess.VcsProcess, vcsProcess),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
    scans.set(repository.projectId, found);
  });

  const read = Effect.fnUntraced(function* (repository: Repository, scan: boolean) {
    const config = yield* readConfig(repository.root);
    const [points, lastRun] = yield* Effect.all([
      readPoints(repository),
      CheckpointIndexRecovery.readReport(repository.gitCommonDir),
    ]);
    const health = yield* readHealth(repository, points);
    if (scan) yield* scanFolders(repository, config, health.lastGoodAt);
    const kept = scans.get(repository.projectId);
    const now = yield* Clock.currentTimeMillis;
    const scanned =
      kept !== undefined &&
      now - DateTime.toEpochMillis(DateTime.makeUnsafe(kept.found.scannedAt)) < SCAN_FRESH_MS
        ? kept
        : undefined;
    const skipped = inProject(repository, config.skipped);
    const temporary = inProject(repository, config.temporary);
    const merged = inProject(repository, config.merged);
    return {
      mode: config.mode,
      keep:
        config.keepCount !== null
          ? { unit: "checkpoints", amount: config.keepCount }
          : config.keepDays !== null
            ? { unit: "days", amount: config.keepDays }
            : null,
      repair: {
        enabled: config.repair ?? null,
        turnedOnBy: config.repair === true ? (config.repairBy ?? null) : null,
        lastRun: Option.match(lastRun, {
          onNone: () => null,
          onSome: (run) => ({
            state: run.state,
            reason: run.reason,
            savedFiles: run.savedFiles,
            filesLeft: run.filesLeft,
            bytesLeft: run.bytesLeft,
            updatedAt: DateTime.formatIso(DateTime.makeUnsafe(run.updatedAt)),
          }),
        }),
      },
      health,
      skipped: yield* Effect.forEach(
        skipped,
        (folder) =>
          Effect.map(typeOf(path.join(repository.root, folder)), (type) => ({
            path: folder,
            temporary: temporary.includes(folder),
            merged: merged.includes(folder),
            exists: type === "Directory",
            bytes: scanned?.skippedBytes.get(folder) ?? null,
          })),
        { concurrency: 16 },
      ),
      points,
      scan:
        scanned === undefined
          ? null
          : {
              ...scanned.found,
              // Skipping one since the scan answers for it.
              folders: scanned.found.folders.filter(
                (folder) => !CheckpointLeftOut.isInside(skipped, folder.path),
              ),
            },
    } satisfies ProjectUndoStatus;
  });

  const scanInBackground = (repository: Repository, lastGoodAt: string | null) =>
    Effect.suspend(() => {
      if (scanning.has(repository.projectId)) return Effect.void;
      scanning.add(repository.projectId);
      return readConfig(repository.root).pipe(
        Effect.flatMap((config) => scanFolders(repository, config, lastGoodAt)),
        Effect.ignore,
        Effect.ensuring(Effect.sync(() => scanning.delete(repository.projectId))),
        Effect.forkIn(scope),
        Effect.asVoid,
      );
    });

  const milestoneNotice = Effect.fnUntraced(function* (
    repository: Repository,
    undo: ProjectUndoStatus,
    milestone: string,
  ) {
    const key = (Hash.string(milestone) >>> 0).toString(16);
    if ((yield* readConfig(repository.root)).milestone === key) return undefined;
    const now = yield* Clock.currentTimeMillis;
    const reminder = reminders.get(repository.projectId);
    const current = reminder?.key === key ? reminder : { key, since: now, times: 0 };
    const saved = undo.points.some(
      (point) =>
        // Its id is when it was saved, to the millisecond; Git keeps only the second.
        point.by !== "build" && parseInt(point.id, 36) >= current.since,
    );
    if (saved || current.times === MILESTONE_REMINDERS) {
      reminders.delete(repository.projectId);
      yield* setConfig(repository.root, UndoConfig.KEYS.milestone, key);
      return undefined;
    }
    reminders.set(repository.projectId, { ...current, times: current.times + 1 });
    return `The game reached a milestone: ${milestone}. Once the current build is verified and works, save a point with t3_project_update undo.save, named in a few plain words the creator would recognise. Mention it in half a sentence. Skip it if the creator is still deciding or the build is broken.`;
  });

  const notice: ProjectUndo["Service"]["notice"] = Effect.fn("ProjectUndo.notice")(
    function* (projectId, milestone) {
      const repository = yield* locate(projectId);
      const undo = yield* read(repository, false);
      const { health, repair } = undo;
      const run = repair.lastRun;
      const parts: string[] = [];
      if (undo.mode === "on" && health.failuresInRow >= FAILURES_WORTH_TELLING) {
        if (undo.scan === null) yield* scanInBackground(repository, health.lastGoodAt);
        const waiting =
          run?.bytesLeft != null && run.bytesLeft > 0 ? ` ${sizeText(run.bytesLeft)} left.` : "";
        parts.push(
          [
            `Undo is not saving this project: the last ${health.failuresInRow} checkpoints failed, ${health.failuresToday} of them today. Last good one: ${health.lastGoodAt ?? "none"}.`,
            repair.enabled === false
              ? "Repair mode is off because someone turned it off."
              : repair.enabled === null
                ? `Repair mode has not started${run?.reason ? `: ${run.reason}` : ""}.`
                : `Repair mode is on, turned on by ${repair.turnedOnBy ?? "someone"}. ${run === null ? "It has not run yet." : `Last run: ${run.state}${run.reason ? ` (${run.reason})` : ""}, ${run.savedFiles} files saved.`}${waiting}`,
            undo.scan === null || undo.scan.folders.length === 0
              ? ""
              : `Largest unsaved folders: ${undo.scan.folders
                  .slice(0, 4)
                  .map(
                    (folder) =>
                      `${JSON.stringify(folder.path)} ${sizeText(folder.bytes)}${folder.kind === null ? "" : ` (looks like ${folder.kind})`}`,
                  )
                  .join(", ")}.`,
            "Unless you already did in this chat, tell the creator now in one or two plain sentences: recent changes cannot be undone, what is being done about it, and the one thing they can decide. You can turn repair mode on yourself with t3_project_update undo.repair, and must say so. Skipping a folder is their decision: name it, its size, and that nothing in it can be undone. Never send them to a terminal.",
          ]
            .filter(Boolean)
            .join(" "),
        );
      } else if (
        repair.turnedOnBy === "build" &&
        run?.state === "finished" &&
        health.lastGoodAt !== null &&
        (yield* Clock.currentTimeMillis) -
          DateTime.toEpochMillis(DateTime.makeUnsafe(run.updatedAt)) <
          REPAIR_NEWS_MS
      ) {
        parts.push(
          "Undo kept timing out on this large project, so Build turned repair mode on by itself and undo works again. Unless you already did in this chat, tell the creator in one plain sentence.",
        );
      }
      const finished = undo.skipped.filter((folder) => folder.merged && folder.exists);
      if (finished.length > 0) {
        parts.push(
          `Finished temporary folders still on disk: ${finished
            .slice(0, 5)
            .map((folder) => JSON.stringify(folder.path))
            .join(
              ", ",
            )}. Offer once to delete them with t3_project_update undo.deleteFolder, which asks the creator.`,
        );
      }
      if (undo.mode !== "off" && milestone !== undefined && parts.length === 0) {
        const reminder = yield* milestoneNotice(repository, undo, milestone);
        if (reminder !== undefined) parts.push(reminder);
      }
      return parts.length === 0 ? undefined : parts.join("\n");
    },
    Effect.orElseSucceed(() => undefined),
  );

  // A queued message can be held for days, and starting it shows up here as `preparing`.
  const isBusy = Effect.fnUntraced(function* (projectId: ProjectId, except: ThreadId | undefined) {
    const rows = yield* sql<{ readonly busy: number }>`
      SELECT 1 AS busy FROM orchestration_v2_projection_threads t
      WHERE t.project_id = ${projectId} AND t.thread_id IS NOT ${except ?? null} AND (
        EXISTS (
          SELECT 1 FROM orchestration_v2_projection_runs r WHERE r.thread_id = t.thread_id
            AND r.status IN ('preparing', 'starting', 'running', 'waiting')
        ) OR EXISTS (
          SELECT 1 FROM orchestration_v2_effect_outbox e
          WHERE e.thread_id = t.thread_id AND e.status IN ('pending', 'running')
        )
      ) LIMIT 1
    `;
    return rows.length > 0;
  });

  const save = Effect.fnUntraced(function* (
    repository: Repository,
    name: string,
    by: ProjectUndoActor,
  ) {
    const id = (yield* Clock.currentTimeMillis).toString(36);
    yield* checkpointStore
      .captureCheckpoint({
        cwd: repository.root,
        checkpointRef: CheckpointRef.make(`${SAVED_REFS_PREFIX}/${id}`),
        requested: true,
        label: encodeLabel({ name, by }),
      })
      .pipe(Effect.catchTags({ VcsProcessTimeoutError: () => Effect.fail(problem("timed-out")) }));
  });

  const findPoint = Effect.fnUntraced(function* (repository: Repository, id: string) {
    const point = (yield* readPoints(repository)).find((saved) => saved.id === id);
    if (point === undefined) return yield* problem("not-found");
    return { point, ref: CheckpointRef.make(`${SAVED_REFS_PREFIX}/${id}`) };
  });

  /** The checkpoints `keep` no longer covers. Each thread keeps its newest, whatever the rule. */
  const findOld = Effect.fnUntraced(function* (repository: Repository, keep: ProjectUndoKeep) {
    // Another T3 home can have checkpoints in this repository, so only recorded scopes count.
    const rows = yield* sql<{
      readonly scopeId: string;
      readonly ordinal: number;
      readonly status: string;
      readonly capturedAt: string;
      readonly payload: string;
    }>`
      SELECT c.scope_id AS "scopeId", c.ordinal_within_scope AS ordinal, c.status AS status,
        c.captured_at AS "capturedAt", c.payload_json AS payload
      FROM orchestration_v2_projection_checkpoints c
      JOIN orchestration_v2_projection_threads t ON t.thread_id = c.thread_id
      WHERE t.project_id = ${repository.projectId} AND t.deleted_at IS NULL
      ORDER BY c.captured_at DESC, c.ordinal_within_scope DESC
    `;
    const oldest = DateTime.formatIso(
      DateTime.subtract(yield* DateTime.now, { days: keep.amount }),
    );
    // Its files can't be freed yet, and once it is gone no later clean-up would find them.
    const tooNew = DateTime.formatIso(
      DateTime.makeUnsafe((yield* Clock.currentTimeMillis) - UndoCleanUp.SETTLED_MS - 60_000),
    );
    const firstKept = new Map<string, number>();
    let kept = 0;
    for (const row of rows) {
      if (row.status !== "ready") continue;
      const covered =
        row.capturedAt >= tooNew ||
        (keep.unit === "checkpoints" ? kept < keep.amount : row.capturedAt >= oldest);
      if (!covered && firstKept.has(row.scopeId)) continue;
      kept += 1;
      firstKept.set(
        row.scopeId,
        Math.min(row.ordinal, firstKept.get(row.scopeId) ?? Number.POSITIVE_INFINITY),
      );
    }
    const refs = new Set<string>();
    for (const [scopeId, ordinal] of firstKept) {
      const prefix = (yield* checkpointRefForScopeOrdinal({
        scopeId: CheckpointScopeId.make(scopeId),
        ordinalWithinScope: 0,
      }).pipe(Effect.provideService(Digest.Digest, digest))).slice(0, -1);
      // Turns that changed nothing have a ref and no record, so the refs themselves are listed.
      const listed = yield* git(
        repository.root,
        ["for-each-ref", "--format=%(refname)", prefix.slice(0, -1)],
        { maxOutputBytes: 16 * 1024 * 1024, outputMode: "error" },
      );
      for (const ref of listed.stdout.split("\n")) {
        const number = ref.slice(prefix.length);
        if (ref.startsWith(prefix) && /^(?:0|[1-9]\d*)$/.test(number) && Number(number) < ordinal) {
          refs.add(ref);
        }
      }
    }
    const checkpoints = (yield* Effect.forEach(
      rows.filter((row) => row.status === "ready" && row.ordinal < firstKept.get(row.scopeId)!),
      (row) => decodeCheckpoint(row.payload),
    )).filter((checkpoint) => refs.has(checkpoint.ref));
    return { refs, checkpoints };
  });

  const markMissing = Effect.fnUntraced(function* (
    checkpoints: ReadonlyArray<OrchestrationV2Checkpoint>,
  ) {
    const occurredAt = yield* DateTime.now;
    const events = yield* Effect.forEach(checkpoints, (checkpoint) =>
      Effect.map(
        idAllocator.allocate.event({ threadId: checkpoint.threadId }),
        (id) =>
          ({
            id,
            type: "checkpoint.captured",
            threadId: checkpoint.threadId,
            ...(checkpoint.runId === null ? {} : { runId: checkpoint.runId }),
            nodeId: checkpoint.nodeId,
            occurredAt,
            payload: { ...checkpoint, status: "missing" },
          }) satisfies OrchestrationV2DomainEvent,
      ),
    );
    for (let start = 0; start < events.length; start += EVENTS_AT_ONCE) {
      yield* eventSink.write({ events: events.slice(start, start + EVENTS_AT_ONCE) });
    }
  });

  const cleanUp = Effect.fnUntraced(function* (
    repository: Repository,
    preview: boolean,
    actor: Actor,
  ) {
    const config = yield* readConfig(repository.root);
    const keep: ProjectUndoKeep | null =
      config.keepCount !== null
        ? { unit: "checkpoints", amount: config.keepCount }
        : config.keepDays !== null
          ? { unit: "days", amount: config.keepDays }
          : null;
    if (keep === null) return yield* problem("nothing-to-keep");
    if (!preview && (yield* isBusy(repository.projectId, actor.threadId))) {
      return yield* problem("busy");
    }
    const { refs, checkpoints } = yield* findOld(repository, keep);
    if (refs.size === 0) return { removed: 0, freedBytes: 0 };
    const reclaimable = yield* UndoCleanUp.findReclaimable({
      cwd: repository.root,
      gitCommonDir: repository.gitCommonDir,
      refs,
    }).pipe(
      Effect.provideService(VcsProcess.VcsProcess, vcsProcess),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
    if (reclaimable === undefined) return yield* problem("too-large");
    if (preview) return { removed: refs.size, freedBytes: reclaimable.bytes };
    yield* git(repository.root, ["update-ref", "--no-deref", "-z", "--stdin"], {
      stdin: [...refs].map((ref) => `delete ${ref}\0\0`).join(""),
    });
    yield* markMissing(checkpoints);
    const freedBytes = yield* UndoCleanUp.reclaim(repository.gitCommonDir, reclaimable).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
    yield* Effect.logInfo("undo clean-up finished", { removed: refs.size, freedBytes });
    return { removed: refs.size, freedBytes };
  });

  const deleteFolder = Effect.fnUntraced(function* (repository: Repository, input: string) {
    const folder = yield* resolveFolder(repository, input);
    const config = yield* readConfig(repository.root);
    if (!config.merged.includes(folder)) return yield* problem("not-found");
    const target = path.join(repository.topLevel, folder);
    if ((yield* typeOf(target)) === "Directory") {
      const holds = (args: ReadonlyArray<string>, read: (line: string) => boolean) =>
        git(repository.topLevel, ["ls-files", "-z", ...args, "--", `:(top,literal)${folder}`], {
          maxOutputBytes: 64 * 1024 * 1024,
          outputMode: "error",
        }).pipe(Effect.map(({ stdout }) => stdout.split("\0").some(read)));
      if (yield* holds([], (file) => file !== "")) return yield* problem("tracked-files");
      // Git lists a repository inside this one as its folder. It may hold commits found nowhere else.
      if (yield* holds(["--others"], (file) => file.endsWith("/"))) {
        return yield* problem("has-repository");
      }
      yield* fileSystem.remove(target, { recursive: true });
    }
    for (const key of [UndoConfig.KEYS.merged, UndoConfig.KEYS.temporary, UndoConfig.KEYS.skip]) {
      yield* removeFromConfig(repository.root, key, folder);
    }
  });

  const apply = Effect.fnUntraced(function* (
    repository: Repository,
    change: ProjectUndoChange,
    actor: Actor,
  ) {
    const cwd = repository.root;
    const nothing = { removed: 0, freedBytes: 0 };
    switch (change.type) {
      case "settings": {
        if (change.mode !== undefined) yield* setConfig(cwd, UndoConfig.KEYS.mode, change.mode);
        if (change.repair !== undefined) {
          yield* setConfig(
            cwd,
            UndoConfig.KEYS.repair,
            change.repair === null ? null : String(change.repair),
          );
          yield* setConfig(cwd, UndoConfig.KEYS.repairBy, change.repair === true ? actor.by : null);
        }
        if (change.keep !== undefined) {
          const { keep } = change;
          const amountFor = (unit: ProjectUndoKeep["unit"]) =>
            keep?.unit === unit ? String(keep.amount) : null;
          yield* setConfig(cwd, UndoConfig.KEYS.keepCount, amountFor("checkpoints"));
          yield* setConfig(cwd, UndoConfig.KEYS.keepDays, amountFor("days"));
        }
        return nothing;
      }
      case "skip": {
        const folders = yield* Effect.forEach(change.folders, (folder) =>
          resolveFolder(repository, folder),
        );
        const config = yield* readConfig(cwd);
        const key = change.temporary === true ? "temporary" : "skip";
        for (const folder of new Set(folders)) {
          const known = change.temporary === true ? config.temporary : config.skipped;
          if (!known.includes(folder)) yield* addToConfig(cwd, UndoConfig.KEYS[key], folder);
        }
        return nothing;
      }
      case "unskip":
      case "merged": {
        const config = yield* readConfig(cwd);
        for (const input of change.folders) {
          const folder = UndoConfig.normalizeFolder(input);
          const known = `${repository.prefix}${folder}`;
          const list = change.type === "merged" ? config.temporary : config.skipped;
          if (folder === undefined || !list.includes(known)) return yield* problem("not-found");
          if (change.type === "merged") {
            if (!config.merged.includes(known)) {
              yield* addToConfig(cwd, UndoConfig.KEYS.merged, known);
            }
            continue;
          }
          for (const key of [
            UndoConfig.KEYS.skip,
            UndoConfig.KEYS.temporary,
            UndoConfig.KEYS.merged,
          ]) {
            yield* removeFromConfig(cwd, key, known);
          }
        }
        return nothing;
      }
      case "save":
        yield* save(repository, change.name, actor.by);
        return nothing;
      case "restore": {
        const { point, ref } = yield* findPoint(repository, change.id);
        if (yield* isBusy(repository.projectId, actor.threadId)) return yield* problem("busy");
        yield* save(repository, `Before going back to ${point.name}`.slice(0, 80), "build");
        if (!(yield* checkpointStore.restoreCheckpoint({ cwd, checkpointRef: ref }))) {
          return yield* problem("not-found");
        }
        return nothing;
      }
      case "forget": {
        const { ref } = yield* findPoint(repository, change.id);
        yield* checkpointStore.deleteCheckpointRefs({ cwd, checkpointRefs: [ref] });
        return nothing;
      }
      case "clean-up":
        return yield* cleanUp(repository, change.preview === true, actor);
      case "delete-folder":
        yield* deleteFolder(repository, change.folder);
        return nothing;
    }
  });

  const reported = <A, E extends { readonly _tag: string }>(
    effect: Effect.Effect<A, E | ProjectUndoError>,
    projectId: ProjectId,
  ) =>
    effect.pipe(
      Effect.catch((error) =>
        isProjectUndoError(error)
          ? Effect.succeed({ outcome: "problem" as const, problem: error.problem })
          : Effect.logWarning("project undo failed", { projectId, cause: error }).pipe(
              Effect.as({ outcome: "problem" as const, problem: "failed" as const }),
            ),
      ),
    );

  const status: ProjectUndo["Service"]["status"] = Effect.fn("ProjectUndo.status")(
    (projectId, options) =>
      reported(
        locate(projectId).pipe(
          Effect.flatMap((repository) => read(repository, options?.scan === true)),
          Effect.map((undo) => ({ outcome: "ready" as const, undo })),
        ),
        projectId,
      ),
  );

  const change: ProjectUndo["Service"]["change"] = Effect.fn("ProjectUndo.change")(
    (projectId, requested, actor) =>
      reported(
        locate(projectId).pipe(
          Effect.flatMap((repository) =>
            locks.withLock(
              repository.gitCommonDir,
              Effect.gen(function* () {
                const result = yield* apply(repository, requested, actor);
                return {
                  outcome: "done" as const,
                  undo: yield* read(repository, false),
                  ...result,
                };
              }),
            ),
          ),
        ),
        projectId,
      ),
  );

  const inChat = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      SqlClient.SqlClient | EventSink.EventSinkV2 | IdAllocator.IdAllocatorV2 | Digest.Digest
    >,
  ) =>
    effect.pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(EventSink.EventSinkV2, eventSink),
      Effect.provideService(IdAllocator.IdAllocatorV2, idAllocator),
      Effect.provideService(Digest.Digest, digest),
      Effect.tapCause((cause) => Effect.logWarning("undo question failed", { cause })),
    );
  const askLater: ProjectUndo["Service"]["askLater"] = (...input) =>
    inChat(UndoQuestion.ask(...input)).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
  const laterAnswer: ProjectUndo["Service"]["laterAnswer"] = (...input) =>
    inChat(UndoQuestion.answer(...input)).pipe(Effect.orElseSucceed(() => undefined));

  const questionFor = Effect.fnUntraced(function* (
    projectId: ProjectId,
    requested: ProjectUndoChange,
  ) {
    switch (requested.type) {
      case "settings":
        return requested.mode === "off"
          ? "Turn undo off for this project? Nothing will be saved automatically, so later turns cannot be undone."
          : requested.mode === "ask"
            ? "Save this project only when you ask? Turns in between cannot be undone."
            : null;
      case "skip": {
        const repository = yield* locate(projectId);
        const folders = yield* Effect.forEach(requested.folders, (folder) =>
          resolveFolder(repository, folder),
        );
        const config = yield* readConfig(repository.root);
        const holding = yield* Effect.filter(
          folders.filter((folder) => !config.skipped.includes(folder)),
          (folder) =>
            fileSystem.readDirectory(path.join(repository.topLevel, folder)).pipe(
              Effect.map((names) => names.length > 0),
              Effect.catchTags({
                PlatformError: (error) => Effect.succeed(error.reason._tag !== "NotFound"),
              }),
            ),
        );
        // Nothing is in it yet, so there is nothing to lose undo for.
        if (holding.length === 0 && requested.temporary === true) return null;
        const named = holding.length === 0 ? folders : holding;
        return `Leave ${named.join(", ")} out of undo? No files are deleted, but changes in ${named.length === 1 ? "it" : "them"} cannot be undone.`;
      }
      case "restore":
        return "Put the project back to a saved point?";
      case "forget": {
        const repository = yield* locate(projectId);
        const { point } = yield* findPoint(repository, requested.id);
        return `Delete the saved point “${point.name}”? You will not be able to go back to it.`;
      }
      case "clean-up": {
        if (requested.preview === true) return null;
        const repository = yield* locate(projectId);
        const { removed, freedBytes } = yield* cleanUp(repository, true, { by: "glitchy" });
        return `Delete ${removed} old undo checkpoints and free about ${sizeText(freedBytes)}? Those turns can no longer be undone. Saved points stay.`;
      }
      case "delete-folder":
        return `Permanently delete the folder ${requested.folder} and everything in it? It is not in undo, so it cannot be brought back.`;
      default:
        return null;
    }
  });

  const approvalNeeded: ProjectUndo["Service"]["approvalNeeded"] = Effect.fn(
    "ProjectUndo.approvalNeeded",
  )((projectId, requested) =>
    reported(
      questionFor(projectId, requested).pipe(
        Effect.map((question) => ({ outcome: "ready" as const, question })),
      ),
      projectId,
    ),
  );

  return ProjectUndo.of({ status, change, approvalNeeded, notice, askLater, laterAnswer });
});

export const layer = Layer.effect(ProjectUndo, make);
