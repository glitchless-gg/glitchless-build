import {
  NonNegativeInt,
  ProjectId,
  type ServerSettings as Settings,
  type WrappedEngine,
  type WrappedGenre,
  type WrappedSignal,
  WrappedTallyGame,
  WrappedTally as WrappedTallyHistory,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { completedObjectives } from "@t3tools/shared/gameDirection";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { readOnly } from "@t3tools/shared/nodeSqliteClient";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import { wrappedEngineOf, wrappedGenreOf } from "@t3tools/shared/wrappedKinds";
import { localYear, wrappedYearWindow } from "@t3tools/shared/wrappedYear";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";

const VERSION = 1;
const MAX_GAMES = 1_000;
const MAX_SESSIONS = 200;

const TallyFile = Schema.Struct({
  version: Schema.Literal(VERSION),
  ...WrappedTallyHistory.fields,
  /** Latest playtests last, so a playtest's next report adds only its new seconds. */
  sessions: Schema.Array(Schema.Struct({ id: Schema.String, seconds: NonNegativeInt })),
});
type TallyFile = typeof TallyFile.Type;

const TallyFileJson = fromJsonStringPretty(TallyFile);
const decodeFile = Schema.decodeUnknownEffect(TallyFileJson);
const encodeFile = Schema.encodeEffect(TallyFileJson);
const decodeVersion = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ version: Schema.Int })),
);

class WrappedTallyError extends Schema.TaggedError<WrappedTallyError>()("WrappedTallyError", {
  operation: Schema.Literals(["read", "write"]),
  cause: Schema.Defect(),
}) {}

const newGame = (id: ProjectId): WrappedTallyGame => ({
  id,
  plays: 0,
  timedPlays: 0,
  seconds: 0,
  voice: 0,
  typed: 0,
  otherNotes: 0,
  quests: 0,
});

/** Adds to one game. Past the limit a new game is left out, so a client cannot grow the file. */
function withGame(
  file: TallyFile,
  id: ProjectId,
  change: (game: WrappedTallyGame) => WrappedTallyGame,
): TallyFile {
  const index = file.games.findIndex((game) => game.id === id);
  if (index === -1 && file.games.length >= MAX_GAMES) return file;
  const before = file.games[index] ?? newGame(id);
  const after = change(before);
  return after === before
    ? file
    : {
        ...file,
        games: index === -1 ? [...file.games, after] : file.games.with(index, after),
      };
}

function applySignal(file: TallyFile, signal: WrappedSignal): TallyFile {
  switch (signal.type) {
    case "play":
      return withGame(file, signal.game, (game) => ({ ...game, plays: game.plays + 1 }));
    case "feedback": {
      const key = ({ Voice: "voice", Text: "typed", Other: "otherNotes" } as const)[signal.input];
      return withGame(file, signal.game, (game) => ({ ...game, [key]: game[key] + 1 }));
    }
    case "play_time": {
      const known = file.sessions.find(({ id }) => id === signal.session);
      const added = signal.seconds - (known?.seconds ?? 0);
      if (added <= 0) return file;
      return {
        ...withGame(file, signal.game, (game) => ({
          ...game,
          timedPlays: game.timedPlays + (known === undefined ? 1 : 0),
          seconds: game.seconds + added,
        })),
        sessions: [
          ...file.sessions.filter(({ id }) => id !== signal.session),
          { id: signal.session, seconds: signal.seconds },
        ].slice(-MAX_SESSIONS),
      };
    }
  }
}

const withKind = (
  file: TallyFile,
  id: ProjectId,
  genre: WrappedGenre | undefined,
  engine: WrappedEngine | undefined,
) =>
  withGame(file, id, (game) =>
    (genre === undefined || genre === game.genre) &&
    (engine === undefined || engine === game.engine)
      ? game
      : {
          ...game,
          ...(genre === undefined ? {} : { genre }),
          ...(engine === undefined ? {} : { engine }),
        },
  );

export class WrappedTally extends Context.Service<
  WrappedTally,
  {
    /** Never fails: losing a count must not disturb a playtest. */
    readonly record: (signal: WrappedSignal) => Effect.Effect<void>;
    /** None before anything was counted that year, or when the file cannot be read. */
    readonly read: (year: number) => Effect.Effect<Option.Option<WrappedTallyHistory>>;
  }
>()("t3/wrapped/WrappedTally") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettings.ServerSettingsService;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const platform = yield* HostProcess.Platform;
  const isBuild = Boolean((yield* HostProcess.Environment).GLITCHLESS_BUILD_RUNTIME);
  const lock = yield* Semaphore.make(1);
  const folder = path.join(stateDir, "wrapped");
  const fileOf = (year: number) => path.join(folder, `${year}.json`);

  const readFile = Effect.fn("WrappedTally.readFile")(function* (year: number) {
    const text = yield* fs.readFileString(fileOf(year)).pipe(
      Effect.asSome,
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeedNone,
      ),
      Effect.mapError((cause) => new WrappedTallyError({ operation: "read", cause })),
    );
    if (Option.isNone(text)) return { state: "missing" } as const;
    const file = yield* decodeFile(text.value).pipe(Effect.option);
    if (Option.isSome(file)) return { state: "ready", file: file.value } as const;
    const version = decodeVersion(text.value);
    return {
      state: Option.exists(version, ({ version }) => version > VERSION) ? "newer" : "damaged",
    } as const;
  });

  const writeFile = (year: number, file: TallyFile) =>
    encodeFile(file).pipe(
      Effect.flatMap((contents) =>
        writeFileStringAtomically({ filePath: fileOf(year), contents: `${contents}\n` }),
      ),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.mapError((cause) => new WrappedTallyError({ operation: "write", cause })),
    );

  const createFile = Effect.fn("WrappedTally.createFile")(function* (
    year: number,
    now: number,
    timeZone: string,
  ) {
    const id = yield* random
      .uuidV4()
      .pipe(Effect.mapError((cause) => new WrappedTallyError({ operation: "write", cause })));
    const last = yield* readFile(year - 1);
    return {
      version: VERSION,
      id,
      // With last year's file, counting never stopped.
      since: last.state === "ready" ? wrappedYearWindow(year, timeZone).from : now,
      games:
        last.state === "ready"
          ? last.file.games.map(({ id, genre, engine }) => ({
              ...newGame(id),
              ...(genre === undefined ? {} : { genre }),
              ...(engine === undefined ? {} : { engine }),
            }))
          : [],
      sessions: last.state === "ready" ? last.file.sessions : [],
    } satisfies TallyFile;
  });

  const update = Effect.fn("WrappedTally.update")(
    function* (change: (file: TallyFile) => TallyFile) {
      const now = yield* Clock.currentTimeMillis;
      const timeZone = DateTime.zoneToString(DateTime.zoneMakeLocal());
      const year = localYear(now, timeZone);
      const found = yield* readFile(year);
      // A newer Build wrote it and will count again. Saving here would drop what this one can't read.
      if (found.state === "newer") return;
      if (found.state === "damaged") {
        yield* Effect.logWarning("Setting aside an unreadable Wrapped tally.");
        yield* fs
          .rename(fileOf(year), path.join(folder, `${year}.unreadable-${now}.json`))
          .pipe(Effect.mapError((cause) => new WrappedTallyError({ operation: "write", cause })));
      }
      const file = found.state === "ready" ? found.file : yield* createFile(year, now, timeZone);
      const next = change(file);
      if (next !== file || found.state !== "ready") yield* writeFile(year, next);
    },
    lock.withPermits(1),
    Effect.catchCause((cause) => Effect.logWarning("Could not update the Wrapped tally.", cause)),
  );

  /** The engine a game was started with, for one whose design does not name it. */
  const starterEngine = (id: ProjectId) =>
    sql<{ readonly engine: string | null }>`
      SELECT (
        SELECT json_extract(run.payload_json, '$.gameStarter.engine')
        FROM orchestration_v2_projection_threads AS thread
        JOIN orchestration_v2_projection_runs AS run ON run.thread_id = thread.thread_id
        WHERE thread.project_id = project.project_id
          AND json_extract(run.payload_json, '$.gameStarter.engine') <> 'undecided'
        ORDER BY run.requested_at DESC
        LIMIT 1
      ) AS "engine"
      FROM projection_projects AS project
      WHERE project.project_id = ${id} AND project.deleted_at IS NULL
    `.pipe(readOnly);

  const record = Effect.fn("WrappedTally.record")(
    function* (signal: WrappedSignal) {
      if (!isBuild) return;
      const [project] = yield* starterEngine(signal.game);
      if (project === undefined) return;
      const { projectSettingsOverrides } = yield* settings.getSettings;
      const direction = projectSettingsOverrides[signal.game]?.gameDirection;
      yield* update((file) =>
        applySignal(
          withKind(
            file,
            signal.game,
            wrappedGenreOf(direction?.design?.genre),
            wrappedEngineOf(direction?.engine) ?? wrappedEngineOf(project.engine),
          ),
          signal,
        ),
      );
    },
    Effect.catchCause((cause) => Effect.logWarning("Could not count a playtest.", cause)),
  );

  const seen = new Map<ProjectId, { readonly quests: Set<string>; readonly kind: string }>();

  /** Quests keep no date, so they count as they finish. A game's first sighting counts none. */
  const observe = Effect.fn("WrappedTally.observe")(function* (current: Settings) {
    const changed = Object.entries(current.projectSettingsOverrides).flatMap(([key, override]) => {
      const id = ProjectId.make(key);
      const direction = override?.gameDirection;
      if (direction === undefined) return [];
      const known = seen.get(id);
      const quests = completedObjectives(direction);
      const added = known === undefined ? 0 : quests.difference(known.quests).size;
      const genre = wrappedGenreOf(direction.design?.genre);
      const engine = wrappedEngineOf(direction.engine);
      const kind = `${genre} ${engine}`;
      seen.set(id, { quests: quests.union(known?.quests ?? new Set()), kind });
      return added === 0 && kind === known?.kind ? [] : [{ id, added, genre, engine }];
    });
    if (changed.length === 0) return;
    yield* update((file) =>
      changed.reduce((next, { id, added, genre, engine }) => {
        const kept = withKind(next, id, genre, engine);
        return added === 0
          ? kept
          : withGame(kept, id, (game) => ({ ...game, quests: game.quests + added }));
      }, file),
    );
  });

  const read = Effect.fn("WrappedTally.read")(function* (year: number) {
    const found = yield* readFile(year).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not read the Wrapped tally.", cause).pipe(
          Effect.as({ state: "missing" } as const),
        ),
      ),
    );
    if (found.state !== "ready") return Option.none();
    const { id, since, games } = found.file;
    return Option.some({ id, since, games });
  });

  if (isBuild) {
    const changes = yield* settings.subscribeChanges;
    yield* Effect.gen(function* () {
      yield* settings.ready;
      yield* update((file) => file);
      yield* observe(yield* settings.getSettings);
      yield* Stream.runForEach(changes, observe);
    }).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Stopped counting quests.", cause)),
      Effect.forkScoped,
    );
  }

  return WrappedTally.of({ record, read });
});

export const layer = Layer.effect(WrappedTally, make);
