import {
  type GlitchlessRole,
  ProjectId,
  type WrappedHistory,
  type WrappedModel,
  WrappedReadError,
  type WrappedRole,
} from "@t3tools/contracts";
import { crewRole } from "@t3tools/shared/glitchlessCrew";
import { readOnly } from "@t3tools/shared/nodeSqliteClient";
import { wrappedEngineOf, wrappedFamilyOf, wrappedGenreOf } from "@t3tools/shared/wrappedKinds";
import { wrappedYearAnywhere } from "@t3tools/shared/wrappedYear";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { makeModelResolver } from "./modelNames.ts";
import * as WrappedTally from "./WrappedTally.ts";

const DAY_MS = 86_400_000;
const readFailed = (cause: unknown) => new WrappedReadError({ cause });

export class WrappedService extends Context.Service<
  WrappedService,
  {
    /** This computer's year, from Build's own history. Runs only when someone opens Wrapped. */
    readonly read: (year: number) => Effect.Effect<WrappedHistory, WrappedReadError>;
  }
>()("t3/wrapped/WrappedService") {}

interface PromptRow {
  readonly messageId: string;
  readonly threadId: string;
  readonly projectId: string;
  readonly sentAt: string;
  readonly source: string | null;
  readonly opening: string | null;
  readonly runId: string | null;
  readonly driver: string | null;
  readonly model: string | null;
}

interface TaskRow {
  readonly threadId: string;
  readonly projectId: string;
  readonly endedAt: string;
  readonly driver: string | null;
  readonly model: string | null;
  readonly role: GlitchlessRole | null;
  readonly folder: string | null;
  readonly isResearch: number;
  readonly isWriting: number;
  readonly isArt: number;
}

interface TurnRow {
  readonly threadId: string;
  readonly startedAt: string;
  readonly endedAt: string;
}

interface ProjectRow {
  readonly projectId: string;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly deletedAt: string | null;
  readonly startedAt: string | null;
}

const WRAPPED_ROLES = {
  gameplay: "builder",
  artist: "artist",
  writer: "writer",
  references: "researcher",
} as const satisfies Record<Exclude<GlitchlessRole, "story">, WrappedRole>;

function roleOf(task: TaskRow): WrappedRole {
  const role = crewRole({
    ...(task.role === null ? {} : { glitchlessRole: task.role }),
    ...(task.isResearch ? { glitchlessResearcher: true } : {}),
    ...(task.isWriting ? { glitchlessWriter: true } : {}),
    ...(task.folder === null ? {} : { glitchlessFolder: task.folder }),
  });
  if (role !== undefined) return WRAPPED_ROLES[role];
  if (task.isArt) return "artist";
  return task.folder?.startsWith("playable-") ? "builder" : "helper";
}

/** Counts chats rather than turns, since one chat can hold two turns for a moment. */
function dailyPeaks(turns: ReadonlyArray<TurnRow>): WrappedHistory["peaks"] {
  const events = turns
    .flatMap(({ threadId, startedAt, endedAt }) => [
      { threadId, at: Date.parse(startedAt), change: 1 },
      { threadId, at: Date.parse(endedAt), change: -1 },
    ])
    .sort((a, b) => a.at - b.at || a.change - b.change);
  const open = new Map<string, number>();
  const peaks = new Map<number, readonly [number, number]>();
  for (const { threadId, at, change } of events) {
    const count = (open.get(threadId) ?? 0) + change;
    if (count > 0) open.set(threadId, count);
    else open.delete(threadId);
    const day = Math.floor(at / DAY_MS);
    if (open.size > (peaks.get(day)?.[1] ?? 1)) peaks.set(day, [at, open.size]);
  }
  return Array.from(peaks.values());
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const path = yield* Path.Path;
  const settings = yield* ServerSettings.ServerSettingsService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const tallies = yield* WrappedTally.WrappedTally;

  // Threads from before runs were stored have none. Their model is the last one the thread used.
  // Omit ORDER BY here: buildWrappedReport sorts prompts, avoiding a SQLite temp B-tree.
  const readPrompts = (from: string, until: string) => sql<PromptRow>`
    SELECT
      message.message_id AS "messageId",
      message.thread_id AS "threadId",
      thread.project_id AS "projectId",
      message.created_at AS "sentAt",
      json_extract(message.payload_json, '$.creationSource') AS "source",
      substr(ltrim(json_extract(message.payload_json, '$.text')), 1, 14) AS "opening",
      run.run_id AS "runId",
      COALESCE(run.provider, thread.default_provider) AS "driver",
      json_extract(COALESCE(run.payload_json, thread.payload_json), '$.modelSelection.model')
        AS "model"
    FROM orchestration_v2_projection_messages AS message
    JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = message.thread_id
    LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
    WHERE message.role = 'user'
      AND message.created_at >= ${from}
      AND message.created_at < ${until}
      AND json_extract(message.payload_json, '$.createdBy') = 'user'
      -- A scheduled task sends its prompt as the person who made it.
      AND json_extract(message.payload_json, '$.scheduledTaskId') IS NULL
      AND json_extract(message.payload_json, '$.context.guest') IS NULL
      -- Imported history was typed in another app or on another computer.
      AND NOT (
        run.run_id IS NULL
        AND (message.thread_id LIKE 'import:%' OR message.thread_id LIKE 'thread:import:%')
      )
  `;

  const readTurns = (from: string, until: string) => sql<TurnRow>`
    SELECT
      thread_id AS "threadId",
      started_at AS "startedAt",
      completed_at AS "endedAt"
    FROM orchestration_v2_projection_provider_turns
    WHERE completed_at >= ${from} AND started_at < ${until}
      -- dailyPeaks would never close a turn that ends as it starts.
      AND started_at < completed_at
  `;

  const readTasks = (from: string, until: string) => sql<TaskRow>`
    SELECT
      task.thread_id AS "threadId",
      thread.project_id AS "projectId",
      task.completed_at AS "endedAt",
      task.driver AS "driver",
      json_extract(task.payload_json, '$.model') AS "model",
      COALESCE(
        json_extract(task.payload_json, '$.glitchlessRole'),
        json_extract(child.payload_json, '$.glitchlessRole')
      ) AS "role",
      json_extract(task.payload_json, '$.glitchlessFolder') AS "folder",
      COALESCE(json_extract(child.payload_json, '$.glitchlessResearcher'), 0) AS "isResearch",
      COALESCE(json_extract(child.payload_json, '$.glitchlessWriter'), 0)
        OR json_extract(task.payload_json, '$.glitchlessWriterBase') IS NOT NULL AS "isWriting",
      json_extract(child.payload_json, '$.glitchlessArt') IS NOT NULL AS "isArt"
    FROM orchestration_v2_projection_subagents AS task
    JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = task.thread_id
    LEFT JOIN orchestration_v2_projection_threads AS child
      ON child.thread_id = task.child_thread_id
    WHERE task.origin = 'app_owned'
      AND task.status = 'completed'
      AND task.completed_at >= ${from}
      AND task.completed_at < ${until}
  `;

  // Deleting a chat keeps its row, so this knows a game whose prompts are gone.
  const readProjects = (from: string, until: string) => sql<ProjectRow>`
    SELECT
      project.project_id AS "projectId",
      project.title AS "title",
      project.workspace_root AS "workspaceRoot",
      project.deleted_at AS "deletedAt",
      (
        SELECT MIN(thread.created_at)
        FROM orchestration_v2_projection_threads AS thread
        WHERE thread.project_id = project.project_id
          AND thread.created_at >= ${from}
          AND thread.created_at < ${until}
          AND json_extract(thread.payload_json, '$.createdBy') = 'user'
      ) AS "startedAt"
    FROM projection_projects AS project
  `;

  const readStarterEngines = sql<{ readonly projectId: string; readonly engine: string }>`
    SELECT
      thread.project_id AS "projectId",
      json_extract(run.payload_json, '$.gameStarter.engine') AS "engine"
    FROM orchestration_v2_projection_runs AS run
    JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = run.thread_id
    WHERE json_extract(run.payload_json, '$.gameStarter.engine') <> 'undecided'
    ORDER BY run.requested_at
  `;

  const readFirstUse = sql<{ readonly at: string | null }>`
    SELECT MIN(created_at) AS "at" FROM orchestration_v2_projection_threads
  `;

  const compute = Effect.fn("WrappedService.compute")(function* (year: number) {
    const window = wrappedYearAnywhere(year);
    const from = DateTime.formatIso(DateTime.makeUnsafe(window.from));
    const until = DateTime.formatIso(DateTime.makeUnsafe(window.until));
    const resolveModel = makeModelResolver(yield* providers.getProviders);
    const scratchRoot = Option.map(yield* folders.scratchRoot, (root) => path.resolve(root));
    const { projectSettingsOverrides } = yield* settings.getSettings.pipe(
      Effect.mapError(readFailed),
    );
    const [promptRows, taskRows, turnRows, projectRows, engineRows, [firstUse]] = yield* Effect.all(
      [
        readPrompts(from, until),
        readTasks(from, until),
        readTurns(from, until),
        readProjects(from, until),
        readStarterEngines,
        readFirstUse,
      ],
    ).pipe(readOnly, Effect.mapError(readFailed));
    const tally = yield* tallies.read(year);

    const starterEngines = new Map(engineRows.map(({ projectId, engine }) => [projectId, engine]));
    const projects = new Map(
      projectRows
        .filter(
          ({ workspaceRoot }) =>
            !Option.exists(scratchRoot, (root) => root === path.resolve(workspaceRoot)),
        )
        .map((project) => [project.projectId, project]),
    );
    const games: Array<WrappedHistory["games"][number]> = [];
    const gameIndexes = new Map<string, number>();
    const game = (id: string) => {
      const known = gameIndexes.get(id);
      if (known !== undefined) return known;
      const project = projects.get(id);
      if (project === undefined) return undefined;
      const direction = projectSettingsOverrides[ProjectId.make(id)]?.gameDirection;
      const designTitle = direction?.design?.title.trim();
      const genre = wrappedGenreOf(direction?.design?.genre);
      const engine = wrappedEngineOf(direction?.engine) ?? wrappedEngineOf(starterEngines.get(id));
      gameIndexes.set(id, games.length);
      return (
        games.push({
          id: ProjectId.make(id),
          ...(project.deletedAt === null && project.title.trim() ? { title: project.title } : {}),
          ...(project.deletedAt === null && designTitle ? { designTitle } : {}),
          ...(genre === undefined ? {} : { genre }),
          ...(engine === undefined ? {} : { engine }),
          ...(project.startedAt === null ? {} : { startedAt: Date.parse(project.startedAt) }),
        }) - 1
      );
    };
    for (const project of projects.values())
      if (project.startedAt !== null) game(project.projectId);
    if (Option.isSome(tally)) for (const { id } of tally.value.games) game(id);

    const threads: Array<WrappedHistory["threads"][number]> = [];
    const threadIndexes = new Map<string, number>();
    const thread = ({ threadId, projectId }: PromptRow | TaskRow) => {
      const known = threadIndexes.get(threadId);
      if (known !== undefined) return known;
      const g = game(projectId);
      threadIndexes.set(threadId, threads.length);
      return threads.push({ id: threadId, ...(g === undefined ? {} : { g }) }) - 1;
    };
    const models: WrappedModel[] = [];
    const modelIndexes = new Map<string, number>();
    const model = (driver: string | null, id: string | null) => {
      const named = id === null ? null : resolveModel(id);
      if (named === null) return undefined;
      const known = modelIndexes.get(named.name);
      if (known !== undefined) return known;
      modelIndexes.set(named.name, models.length);
      return models.push({ name: named.name, family: wrappedFamilyOf(driver, named.slug) }) - 1;
    };
    const versions = new Map<string, number>();
    const version = ({ projectId, folder }: TaskRow) => {
      if (!folder?.startsWith("playable-")) return undefined;
      const key = `${projectId}\n${folder}`;
      const index = versions.get(key) ?? versions.size;
      versions.set(key, index);
      return index;
    };

    return {
      year,
      startedAt: firstUse?.at ? Date.parse(firstUse.at) : null,
      prompts: promptRows.map((row) => {
        const m = model(row.driver, row.model);
        const isTyped =
          !row.opening?.startsWith("/") &&
          !row.messageId.startsWith("async-answer:") &&
          (row.source !== "server" || row.runId === null);
        return {
          t: thread(row),
          at: Date.parse(row.sentAt),
          f: m === undefined ? wrappedFamilyOf(row.driver, row.model ?? "") : models[m]!.family,
          // A thread without stored runs only knows the last model it used.
          ...(row.runId === null || m === undefined ? {} : { m }),
          ...(row.opening === 'Feedback for "' ? { note: 1 as const } : {}),
          ...(isTyped ? {} : { untyped: 1 as const }),
        };
      }),
      tasks: taskRows.map((row) => {
        const v = version(row);
        return {
          t: thread(row),
          at: Date.parse(row.endedAt),
          f: wrappedFamilyOf(row.driver, row.model ?? ""),
          r: roleOf(row),
          ...(v === undefined ? {} : { v }),
        };
      }),
      peaks: dailyPeaks(turnRows),
      games,
      threads,
      models,
      ...(Option.isSome(tally) ? { tally: tally.value } : {}),
    } satisfies WrappedHistory;
  });

  // Entries share one read between callers and stop it only when the last caller leaves.
  const years = yield* Cache.makeWith(compute, {
    capacity: 2,
    timeToLive: (exit) => (Exit.isSuccess(exit) ? "1 minute" : 0),
  });

  return WrappedService.of({
    read: Effect.fn("WrappedService.read")((year) => Cache.get(years, year)),
  });
});

export const layer = Layer.effect(WrappedService, make);
