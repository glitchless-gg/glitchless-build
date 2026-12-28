import { IsoDateTime, LocalPlaytestReport, type ProjectId } from "@t3tools/contracts";
import { playtestTimeline } from "@t3tools/shared/composerContextReferences";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const MAX_RUNS = 6;
/** Feedback sent during a run repeats it, so more messages are read than runs returned. */
const MAX_MESSAGES = 40;

export const ProjectPlaytest = Schema.Struct({
  version: Schema.String,
  sharedAt: IsoDateTime,
  seconds: Schema.Number,
  fps: Schema.Number,
  p95FrameMs: Schema.Number,
  errors: Schema.NullOr(Schema.Number),
  counts: Schema.Record(Schema.String, Schema.Number),
  timeline: Schema.String,
});
export type ProjectPlaytest = typeof ProjectPlaytest.Type;

const Row = Schema.Struct({
  sharedAt: IsoDateTime,
  report: Schema.fromJsonString(LocalPlaytestReport),
});
const decodeRow = Schema.decodeUnknownOption(Row);

/**
 * The creator's playtests of a game, newest first. Recordings stay on the device that made
 * them, so these are only the runs the creator's own messages carried.
 */
export class ProjectPlaytests extends Context.Service<
  ProjectPlaytests,
  { readonly recent: (projectId: ProjectId) => Effect.Effect<ReadonlyArray<ProjectPlaytest>> }
>()("t3/project/ProjectPlaytests") {}

export const layer = Layer.effect(
  ProjectPlaytests,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return ProjectPlaytests.of({
      recent: Effect.fn("ProjectPlaytests.recent")(function* (projectId) {
        const rows = yield* sql<{ readonly sharedAt: string; readonly report: string }>`
          SELECT
            json_extract(messages.payload_json, '$.createdAt') AS "sharedAt",
            json_extract(messages.payload_json, '$.context.localPlaytest') AS report
          FROM orchestration_v2_projection_threads AS threads
          CROSS JOIN orchestration_v2_projection_messages AS messages
            ON messages.thread_id = threads.thread_id
          WHERE threads.project_id = ${projectId}
            AND threads.deleted_at IS NULL
            AND messages.role = 'user'
            AND instr(messages.payload_json, '"localPlaytest":{') > 0
            AND json_extract(messages.payload_json, '$.createdBy') = 'user'
            AND json_extract(messages.payload_json, '$.context.guest') IS NULL
          ORDER BY messages.created_at DESC
          LIMIT ${MAX_MESSAGES}
        `.pipe(Effect.orDie);
        const runs = new Map<string, ProjectPlaytest>();
        for (const [index, row] of rows.entries()) {
          const decoded = decodeRow(row);
          if (Option.isNone(decoded)) continue;
          const { sharedAt, report } = decoded.value;
          const key = report.sessionId ?? String(index);
          if (runs.has(key)) continue;
          runs.set(key, {
            version:
              [report.versionName ?? report.versionId, report.version]
                .filter(Boolean)
                .join(" · ") || "unknown",
            sharedAt,
            seconds: report.seconds,
            fps: report.fps,
            p95FrameMs: report.p95,
            errors: report.errors,
            counts: Object.fromEntries(report.events.map(({ name, count }) => [name, count])),
            timeline: playtestTimeline(report),
          });
          if (runs.size === MAX_RUNS) break;
        }
        return [...runs.values()];
      }),
    });
  }),
);
