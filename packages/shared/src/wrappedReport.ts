import type {
  EnvironmentId,
  ProjectId,
  WrappedEngine,
  WrappedFamily,
  WrappedGenre,
  WrappedHistory,
  WrappedModel,
  WrappedRole,
  WrappedTally,
  WrappedTallyGame,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { wrappedModelName } from "./wrappedKinds.ts";
import { wrappedYearWindow } from "./wrappedYear.ts";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** With fewer prompts than this, a year has nothing to tell. */
const WRAPPED_MIN_PROMPTS = 20;
/** Fewer than this says nothing about someone's hours. */
const MIN_HOUR_PROMPTS = 50;
const MIN_MODEL_DAYS = 3;
/** A break this long ends a session. */
const SESSION_BREAK_MS = 60 * MINUTE_MS;
const MIN_SESSION_MS = 30 * MINUTE_MS;

/** One computer's history, and where it came from. */
export interface WrappedSource {
  readonly environmentId: EnvironmentId;
  readonly history: WrappedHistory;
}

/** One game, which can be a project on several computers. */
export interface WrappedGameSummary {
  readonly key: string;
  /** For the page only: a project's own title can be its folder name. */
  readonly title?: string;
  /** The name its design gives the game. The only name a shared picture may use, and only when asked. */
  readonly shareTitle?: string;
  readonly genre?: WrappedGenre;
  readonly engine?: WrappedEngine;
  /** Its projects, to look up a cover this device already has. Deleted ones are here too. */
  readonly projects: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }>;
  readonly prompts: number;
  readonly activeDays: number;
  /** Playable versions helpers worked on this year. */
  readonly versions: number;
  readonly tasks: number;
  readonly plays: number;
  readonly quests: number;
}

/** A playful name for how someone worked, from what they did and never from other people. */
export type WrappedMakerTitle =
  | "playtester"
  | "noteTaker"
  | "crewCaptain"
  | "prototypeMachine"
  | "finisher"
  | "nightShift"
  | "earlyBird"
  | "weekendBuilder"
  | "devoted"
  | "maker";

/**
 * A person's year over all their computers. A part is missing when there is nothing to say, so a
 * slide shows only when its part is here. Days are local `YYYY-MM-DD`; a `since` is set only when
 * counting began partway through the year.
 */
export interface WrappedReport {
  readonly year: number;
  /** False until there is enough for a story. The counts below still stand. */
  readonly hasStory: boolean;
  /** The year has ended, so its numbers no longer grow. */
  readonly isYearOver: boolean;
  /** The day Build was first used, when that was after the year began. */
  readonly since?: string;
  /** Everything the person sent, playtest feedback included. */
  readonly prompts: number;
  readonly activeDays: number;
  /** Active days, oldest first. */
  readonly daily: ReadonlyArray<{ readonly day: string; readonly prompts: number }>;
  readonly games?: {
    readonly count: number;
    /** Most worked on first. */
    readonly list: ReadonlyArray<WrappedGameSummary>;
  };
  /** Games by kind, most first and "other" last. Games without a saved genre are left out. */
  readonly genres?: ReadonlyArray<{ readonly genre: WrappedGenre; readonly games: number }>;
  readonly engines?: ReadonlyArray<{ readonly engine: WrappedEngine; readonly games: number }>;
  readonly topGame?: WrappedGameSummary;
  readonly playtests?: {
    readonly plays: number;
    /** Time in the playtests that report one, so never the length of all of them. */
    readonly minutes?: number;
    readonly since?: string;
    /** Missing when two games tie. */
    readonly mostPlayed?: WrappedGameSummary;
  };
  readonly feedback?: {
    readonly notes: number;
    /** How the notes counted since `inputSince` were given. They can be fewer than `notes`. */
    readonly voice?: number;
    readonly typed?: number;
    readonly inputSince?: string;
  };
  readonly quests?: { readonly done: number; readonly since?: string };
  readonly crew?: {
    readonly tasks: number;
    readonly families: ReadonlyArray<{ readonly family: WrappedFamily; readonly tasks: number }>;
    readonly roles: ReadonlyArray<{ readonly role: WrappedRole; readonly tasks: number }>;
  };
  /** The most agents working at the same moment on one computer. */
  readonly busiest?: { readonly at: number; readonly agents: number };
  readonly mainModel?: {
    readonly days: number;
    readonly model: WrappedModel;
    /** Days on which each model got the most prompts, most first. */
    readonly ranking: ReadonlyArray<{ readonly model: WrappedModel; readonly days: number }>;
  };
  readonly hours?: {
    /** Prompts in each local hour, midnight first. */
    readonly prompts: ReadonlyArray<number>;
    readonly busiest: number;
  };
  /** The longest run of prompts to one game without an hour's break, first to last. */
  readonly longestSession?: {
    readonly game: WrappedGameSummary;
    readonly startedAt: number;
    readonly minutes: number;
    readonly prompts: number;
  };
  readonly title?: WrappedMakerTitle;
}

interface Prompt {
  readonly game: Game | undefined;
  readonly threadId: string;
  readonly at: number;
  readonly day: string;
  readonly hour: number;
  readonly model: WrappedModel | undefined;
  readonly isNote: boolean;
  readonly typed: boolean;
}

interface Game {
  readonly key: string;
  readonly sources: Set<number>;
  readonly names: Set<string>;
  readonly projects: Map<string, WrappedGameSummary["projects"][number]>;
  title: string | undefined;
  shareTitle: string | undefined;
  genre: WrappedGenre | undefined;
  engine: WrappedEngine | undefined;
  isWorkedOn: boolean;
  prompts: number;
  tasks: number;
  readonly days: Set<string>;
  readonly versions: Set<string>;
  plays: number;
  notes: number;
  quests: number;
}

const nameKey = (title: string) => title.trim().toLowerCase();

const tally = <Key>(values: Iterable<Key>) => {
  const counts = new Map<Key, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Array.from(counts).sort((a, b) => b[1] - a[1]);
};

const otherLast = <Key extends string>(counts: ReadonlyArray<readonly [Key, number]>) =>
  [...counts].sort((a, b) => Number(a[0] === "other") - Number(b[0] === "other"));

function supportedTimeZone(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

/**
 * Finds or adds the game a computer's project is. A game copied to another computer gets a new
 * project id there and keeps its name, so a name joins games of two computers, never two games of
 * one. A project title can be a common folder name, so it never joins a game that has a design.
 */
function gameFor(
  games: Game[],
  source: number,
  environmentId: EnvironmentId,
  id: ProjectId,
  title: string | undefined,
  designTitle: string | undefined,
): Game {
  const name =
    designTitle === undefined
      ? title && `project:${nameKey(title)}`
      : `design:${nameKey(designTitle)}`;
  const projectKey = `${environmentId}\n${id}`;
  let game =
    games.find(({ key, projects }) => key === id || projects.has(projectKey)) ??
    games.find((item) => !item.sources.has(source) && !!name && item.names.has(name));
  if (game === undefined) {
    game = {
      key: id,
      sources: new Set(),
      names: new Set(),
      projects: new Map(),
      title: undefined,
      shareTitle: undefined,
      genre: undefined,
      engine: undefined,
      isWorkedOn: false,
      prompts: 0,
      tasks: 0,
      days: new Set(),
      versions: new Set(),
      plays: 0,
      notes: 0,
      quests: 0,
    };
    games.push(game);
  }
  game.sources.add(source);
  if (name) game.names.add(name);
  game.projects.set(projectKey, { environmentId, projectId: id });
  game.title ??= designTitle ?? title;
  game.shareTitle ??= designTitle;
  return game;
}

const COUNTS = [
  "plays",
  "timedPlays",
  "seconds",
  "voice",
  "typed",
  "otherNotes",
  "quests",
] as const satisfies ReadonlyArray<keyof WrappedTallyGame>;

/** One tally per file. Two reads of a file differ only in age, and its counts only grow. */
function mergeTallies(sources: ReadonlyArray<WrappedSource>) {
  const files = new Map<string, Map<ProjectId, WrappedTallyGame>>();
  for (const { history } of sources) {
    if (history.tally === undefined) continue;
    const games = files.get(history.tally.id) ?? new Map<ProjectId, WrappedTallyGame>();
    files.set(history.tally.id, games);
    for (const game of history.tally.games) {
      const known = games.get(game.id);
      games.set(
        game.id,
        known === undefined
          ? game
          : {
              ...known,
              ...game,
              ...Object.fromEntries(COUNTS.map((key) => [key, Math.max(known[key], game[key])])),
            },
      );
    }
  }
  return files;
}

/** When a computer that was already in use began to count, if that was inside the window. */
function tallyGap(tallyFile: WrappedTally, history: WrappedHistory, from: number) {
  const inUseFrom = Math.max(from, history.startedAt ?? tallyFile.since);
  return tallyFile.since - inUseFrom > DAY_MS ? tallyFile.since : undefined;
}

function longestSession(prompts: ReadonlyArray<Prompt>) {
  let best: { game: Game; startedAt: number; endedAt: number; prompts: number } | undefined;
  for (const [game, list] of Map.groupBy(prompts, (prompt) => prompt.game)) {
    if (game === undefined) continue;
    let startedAt = 0;
    let endedAt = -Infinity;
    let count = 0;
    for (const { at } of list) {
      if (at - endedAt > SESSION_BREAK_MS) {
        startedAt = at;
        count = 0;
      }
      endedAt = at;
      count += 1;
      if (endedAt - startedAt > (best ? best.endedAt - best.startedAt : MIN_SESSION_MS - 1))
        best = { game, startedAt, endedAt, prompts: count };
    }
  }
  return best;
}

function mainModel(prompts: ReadonlyArray<Prompt>): WrappedReport["mainModel"] {
  const models = new Map<string, WrappedModel>();
  const winners: string[] = [];
  for (const list of Map.groupBy(prompts, (prompt) => prompt.day).values()) {
    const named = list.flatMap(({ model }) => (model === undefined ? [] : [model]));
    for (const model of named) models.set(model.name, model);
    const [top] = tally(named.map(({ name }) => name));
    if (top) winners.push(top[0]);
  }
  const ranking = tally(winners).map(([name, days]) => ({ model: models.get(name)!, days }));
  const [first] = ranking;
  return first && winners.length >= MIN_MODEL_DAYS
    ? { model: first.model, days: first.days, ranking }
    : undefined;
}

/** Rates rather than totals, so a year of steady work does not make everyone the same thing. */
function makerTitle(input: {
  readonly prompts: ReadonlyArray<Prompt>;
  readonly activeDays: number;
  readonly plays: number;
  readonly notes: number;
  readonly tasks: number;
  readonly versions: number;
  readonly quests: number;
  readonly topGame: Game | undefined;
}): WrappedMakerTitle {
  const total = input.prompts.length;
  const share = (matches: (prompt: Prompt) => boolean) =>
    input.prompts.filter(matches).length / total;
  const isWeekend = ({ day }: Prompt) =>
    [0, 6].includes(DateTime.getPartUtc(DateTime.makeUnsafe(day), "weekDay"));
  const rate = (count: number, per: number, least: number, typical: number) =>
    count < least ? 0 : count / per / typical;
  const scores: ReadonlyArray<readonly [WrappedMakerTitle, number]> = [
    ["finisher", rate(input.quests, input.activeDays, 8, 0.5)],
    ["prototypeMachine", rate(input.versions, input.activeDays, 10, 1)],
    ["playtester", rate(input.plays, input.activeDays, 20, 4)],
    ["noteTaker", rate(input.notes, total, 15, 0.25)],
    ["crewCaptain", rate(input.tasks, total, 30, 1.5)],
    ["nightShift", share(({ hour }) => hour >= 22 || hour < 5) / 0.4],
    ["earlyBird", share(({ hour }) => hour >= 5 && hour < 9) / 0.3],
    ["weekendBuilder", share(isWeekend) / 0.6],
    ["devoted", input.activeDays < 10 ? 0 : (input.topGame?.prompts ?? 0) / total / 0.85],
  ];
  const [name, score] = scores.reduce((best, item) => (item[1] > best[1] ? item : best));
  return score >= 1 ? name : "maker";
}

const present = <Fields extends object>(fields: Fields) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as {
    [Key in keyof Fields]?: Exclude<Fields[Key], undefined>;
  };

export function buildWrappedReport(
  sources: ReadonlyArray<WrappedSource>,
  options: { readonly year: number; readonly timeZone: string; readonly now: number },
): WrappedReport {
  const { year, now } = options;
  const timeZone = supportedTimeZone(options.timeZone);
  const { from, until } = wrappedYearWindow(year, timeZone);
  const isInYear = (at: number) => at >= from && at < until;
  const localFormat = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "numeric",
    hourCycle: "h23",
  });
  // Every time zone offset is a multiple of 15 minutes, so one bucket has one local day and hour.
  const buckets = new Map<number, { readonly day: string; readonly hour: number }>();
  const localOf = (at: number) => {
    const bucket = Math.floor(at / (15 * MINUTE_MS));
    const known = buckets.get(bucket);
    if (known !== undefined) return known;
    const parts = new Map(localFormat.formatToParts(at).map(({ type, value }) => [type, value]));
    const local = {
      day: `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`,
      hour: Number(parts.get("hour")),
    };
    buckets.set(bucket, local);
    return local;
  };
  const dayOf = (at: number) => localOf(at).day;

  const games: Game[] = [];
  const all: Prompt[] = [];
  const tasks: Array<{ readonly family: WrappedFamily; readonly role: WrappedRole }> = [];
  let busiest: WrappedReport["busiest"];
  let firstUse = Infinity;
  // Only another computer's copy is a duplicate: one computer can have two events at one moment.
  const seen = new Set<string>();
  for (const [index, { environmentId, history }] of sources.entries()) {
    const own = new Set<string>();
    const isNew = (kind: string, threadId: string, at: number) => {
      const key = `${kind} ${threadId} ${at}`;
      own.add(key);
      return !seen.has(key);
    };
    if (history.startedAt !== null) firstUse = Math.min(firstUse, history.startedAt);
    const byIndex = history.games.map((entry) => {
      const game = gameFor(games, index, environmentId, entry.id, entry.title, entry.designTitle);
      game.genre ??= entry.genre;
      game.engine ??= entry.engine;
      if (entry.startedAt !== undefined && isInYear(entry.startedAt)) game.isWorkedOn = true;
      return game;
    });
    const models = history.models.map(({ name, family }) => ({
      name: wrappedModelName(name),
      family,
    }));
    const threadOf = (t: number) => {
      const thread = history.threads[t];
      return {
        threadId: thread?.id ?? "",
        game: thread?.g === undefined ? undefined : byIndex[thread.g],
      };
    };
    for (const { t, at, m, note, untyped } of history.prompts) {
      const { threadId, game } = threadOf(t);
      if (!isInYear(at) || !isNew("prompt", threadId, at)) continue;
      if (game !== undefined) game.isWorkedOn = true;
      all.push({
        game,
        threadId,
        at,
        ...localOf(at),
        model: m === undefined ? undefined : models[m],
        isNote: note === 1,
        typed: untyped !== 1,
      });
    }
    for (const { t, at, f, r, v } of history.tasks) {
      const { threadId, game } = threadOf(t);
      if (!isInYear(at) || !isNew("task", threadId, at)) continue;
      tasks.push({ family: f, role: r });
      if (game === undefined) continue;
      game.tasks += 1;
      if (v !== undefined) game.versions.add(`${index}:${v}`);
    }
    for (const [at, agents] of history.peaks) {
      if (isInYear(at) && agents > (busiest?.agents ?? 1)) busiest = { at, agents };
    }
    for (const key of own) seen.add(key);
  }
  all.sort((a, b) => a.at - b.at);

  // One paste can arrive as many messages, so messages in quick succession count once.
  const lastSent = new Map<string, number>();
  const prompts = all.filter((prompt) => {
    if (!prompt.typed) return false;
    const gap = prompt.at - (lastSent.get(prompt.threadId) ?? -Infinity);
    lastSent.set(prompt.threadId, prompt.at);
    return gap >= 2_000;
  });
  for (const { game, day } of prompts) {
    if (game === undefined) continue;
    game.prompts += 1;
    game.days.add(day);
  }

  const totals = { plays: 0, seconds: 0, voice: 0, typed: 0, otherNotes: 0 };
  let countingSince: number | undefined;
  for (const [index, { environmentId, history }] of sources.entries()) {
    if (history.tally === undefined || history.tally.since >= until) continue;
    const gap = tallyGap(history.tally, history, from);
    if (gap !== undefined) countingSince = Math.max(countingSince ?? 0, gap);
    for (const { id, genre, engine } of history.tally.games) {
      const game = gameFor(games, index, environmentId, id, undefined, undefined);
      game.genre ??= genre;
      game.engine ??= engine;
    }
  }
  for (const file of mergeTallies(sources).values()) {
    for (const counted of file.values()) {
      const game = games.find(({ projects }) =>
        Array.from(projects.values()).some(({ projectId }) => projectId === counted.id),
      );
      if (game === undefined) continue;
      // A game started from its editor reports its time without a press of Play.
      const plays = Math.max(counted.plays, counted.timedPlays);
      game.plays += plays;
      game.notes += counted.voice + counted.typed + counted.otherNotes;
      // A game copied to another computer takes its finished quests along.
      game.quests = Math.max(game.quests, counted.quests);
      totals.plays += plays;
      totals.seconds += counted.seconds;
      totals.voice += counted.voice;
      totals.typed += counted.typed;
      totals.otherNotes += counted.otherNotes;
    }
  }

  const worked = games
    .filter(
      (game) =>
        game.isWorkedOn || game.tasks > 0 || game.plays > 0 || game.notes > 0 || game.quests > 0,
    )
    .sort(
      (a, b) =>
        b.days.size - a.days.size ||
        b.versions.size - a.versions.size ||
        b.prompts - a.prompts ||
        b.quests - a.quests,
    );
  const summaries = new Map<Game, WrappedGameSummary>(
    worked.map((game) => [
      game,
      {
        key: game.key,
        ...present({
          title: game.title,
          shareTitle: game.shareTitle,
          genre: game.genre,
          engine: game.engine,
        }),
        projects: Array.from(game.projects.values()),
        prompts: game.prompts,
        activeDays: game.days.size,
        versions: game.versions.size,
        tasks: game.tasks,
        plays: game.plays,
        quests: game.quests,
      },
    ]),
  );

  const daily = Array.from(
    Map.groupBy(prompts, (prompt) => prompt.day),
    ([day, list]) => ({ day, prompts: list.length }),
  );
  const [topGame] = worked;
  const questsDone = worked.reduce((total, { quests }) => total + quests, 0);
  const versions = worked.reduce((total, game) => total + game.versions.size, 0);
  const countedNotes = totals.voice + totals.typed + totals.otherNotes;
  // Either count can miss some: chats can be deleted, and the tally can have started later.
  const notes = Math.max(prompts.filter(({ isNote }) => isNote).length, countedNotes);
  const [mostPlayed, second] = [...worked].sort((a, b) => b.plays - a.plays);
  const session = longestSession(all);
  const hourCounts = Array.from({ length: 24 }, () => 0);
  for (const { hour } of prompts) hourCounts[hour]! += 1;
  const genres = otherLast(tally(worked.flatMap(({ genre }) => genre ?? [])));
  const engines = otherLast(tally(worked.flatMap(({ engine }) => engine ?? [])));
  const hasStory = prompts.length >= WRAPPED_MIN_PROMPTS;
  const since = countingSince === undefined ? undefined : dayOf(countingSince);

  return {
    year,
    hasStory,
    isYearOver: now >= until,
    prompts: prompts.length,
    activeDays: daily.length,
    daily,
    ...present({
      since:
        Number.isFinite(firstUse) && isInYear(firstUse) && firstUse - from > DAY_MS
          ? dayOf(firstUse)
          : undefined,
      games:
        worked.length === 0
          ? undefined
          : { count: worked.length, list: Array.from(summaries.values()) },
      genres:
        genres.length === 0 ? undefined : genres.map(([genre, count]) => ({ genre, games: count })),
      engines:
        engines.length === 0
          ? undefined
          : engines.map(([engine, count]) => ({ engine, games: count })),
      topGame: topGame && topGame.prompts > 0 ? summaries.get(topGame) : undefined,
      playtests:
        totals.plays === 0
          ? undefined
          : {
              plays: totals.plays,
              ...present({
                minutes: totals.seconds >= 60 ? Math.floor(totals.seconds / 60) : undefined,
                since,
                mostPlayed:
                  mostPlayed && mostPlayed.plays > (second?.plays ?? 0)
                    ? summaries.get(mostPlayed)
                    : undefined,
              }),
            },
      feedback:
        notes === 0
          ? undefined
          : {
              notes,
              ...(totals.voice + totals.typed === 0
                ? {}
                : {
                    voice: totals.voice,
                    typed: totals.typed,
                    ...present({ inputSince: since }),
                  }),
            },
      quests: questsDone === 0 ? undefined : { done: questsDone, ...present({ since }) },
      crew:
        tasks.length === 0
          ? undefined
          : {
              tasks: tasks.length,
              families: tally(tasks.map(({ family }) => family)).map(([family, count]) => ({
                family,
                tasks: count,
              })),
              roles: tally(tasks.map(({ role }) => role)).map(([role, count]) => ({
                role,
                tasks: count,
              })),
            },
      busiest,
      mainModel: mainModel(prompts),
      hours:
        prompts.length < MIN_HOUR_PROMPTS
          ? undefined
          : { prompts: hourCounts, busiest: hourCounts.indexOf(Math.max(...hourCounts)) },
      longestSession: session && {
        game: summaries.get(session.game)!,
        startedAt: session.startedAt,
        minutes: Math.floor((session.endedAt - session.startedAt) / MINUTE_MS),
        prompts: session.prompts,
      },
      title: hasStory
        ? makerTitle({
            prompts,
            activeDays: daily.length,
            plays: totals.plays,
            notes,
            tasks: tasks.length,
            versions,
            quests: questsDone,
            topGame,
          })
        : undefined,
    }),
  };
}
