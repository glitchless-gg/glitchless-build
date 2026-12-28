import { LocalPlaytestReport, type PlayVersion } from "@t3tools/contracts";
import { declinesLocalPlaytest, requestsLocalPlaytest } from "@t3tools/shared/gameSkills";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";
import { numberedTake, playEdition, takeName } from "./storyboard";

type Game = { environmentId: string; id: string };
type Route = Pick<PlayVersion, "path" | "name" | "id">;
const Report = Schema.NullOr(LocalPlaytestReport);
const decodeReport = Schema.decodeOption(Report);
const Run = Schema.Struct({
  sessionId: Schema.String.check(Schema.isUUID()),
  versionName: LocalPlaytestReport.fields.versionName,
  versionId: LocalPlaytestReport.fields.versionId,
});
export type PlaytestRun = typeof Run.Type;
const Last = Schema.NullOr(
  Schema.Union([LocalPlaytestReport, Schema.Struct({ missing: Run, previous: Report })]),
);
const isId = Schema.is(Run.fields.versionId);
const isName = Schema.is(Run.fields.versionName);

export function playtestRun(versions: readonly Route[] | undefined, path: string): PlaytestRun {
  const route = versions?.find((item) => item.path === path);
  const name = playEdition(versions, path) ?? route?.name ?? numberedTake(takeName(path));
  return {
    sessionId: SecureRandom.uuidV4Unsafe(),
    ...(name && isName(name) ? { versionName: name } : {}),
    ...(route && isId(route.id) ? { versionId: route.id } : {}),
  };
}

export function playtestKey(game: Game) {
  return "glitchless-build:local-playtest:" + JSON.stringify([game.environmentId, game.id]);
}

export function sharePlaytestKey(game: Game) {
  return playtestKey(game) + ":include-in-chat";
}

// The newest run on this device, and how much of it a message already carried.
const News = Schema.NullOr(
  Schema.Struct({
    sessionId: Run.fields.sessionId,
    sentSeconds: Schema.NullOr(LocalPlaytestReport.fields.seconds),
  }),
);
type News = typeof News.Type;
const newsKey = (key: string) => key + ":news";
/** A run sent as in-game feedback goes out again only if play went on this much longer. */
const MORE_PLAY_SECONDS = 30;

function hasNews(news: News, report: LocalPlaytestReport) {
  return (
    news !== null &&
    news.sessionId === report.sessionId &&
    (news.sentSeconds === null || report.seconds - news.sentSeconds >= MORE_PLAY_SECONDS)
  );
}

// Commands, quotes and code aren't messages about the game.
const isCommand = (text: string) => /^\s*[/>~\x60]/.test(text);

// A new session can end without a sample. Keep the prior report for inspection
// but never silently send it as the latest playtest.
export function savePlaytest(key: string, run: PlaytestRun, report?: LocalPlaytestReport) {
  writeLocalStorageValue(
    key,
    (last) =>
      report ?? {
        missing: run,
        previous: last && "missing" in last ? last.previous : last,
      },
    null,
    Last,
  );
  if (report && readLocalStorageValue(newsKey(key), null, News)?.sessionId !== run.sessionId)
    writeLocalStorageValue(
      newsKey(key),
      () => ({ sessionId: run.sessionId, sentSeconds: null }),
      null,
      News,
    );
}

export function useLastPlaytest(key: string) {
  const [value, set] = useLocalStorage(key, null, Last);
  const unavailable = value && "missing" in value;
  return {
    report: unavailable ? null : value,
    missing: unavailable ? value.missing : null,
    previous: unavailable ? value.previous : null,
    clear: () => set(null),
  };
}

export function playtestForQuestion(
  game: Game,
  text: string,
  current?: LocalPlaytestReport | null,
) {
  if (
    !requestsLocalPlaytest(text, current !== undefined) ||
    !readLocalStorageValue(sharePlaytestKey(game), true, Schema.Boolean)
  )
    return undefined;
  // A live playtest can still be waiting for its first sample. Never substitute an older run.
  if (current !== undefined) return Option.getOrNull(decodeReport(current));
  const saved = readLocalStorageValue(playtestKey(game), null, Last);
  return saved && "missing" in saved ? null : saved;
}

/**
 * The run a message carries: the one its words ask for, else a run Glitchy hasn't seen.
 * Call `sent` once the message is out, so the same run isn't attached twice and a run
 * the creator kept back stays back.
 */
export function playtestForMessage(
  game: Game,
  text: string,
  current?: LocalPlaytestReport | null,
): { report: LocalPlaytestReport | null | undefined; sent: () => void } {
  const key = playtestKey(game);
  const saved = readLocalStorageValue(key, null, Last);
  const latest =
    current === undefined
      ? saved && !("missing" in saved)
        ? saved
        : null
      : Option.getOrNull(decodeReport(current));
  const sent = () => {
    const sessionId = latest?.sessionId;
    if (!latest || !sessionId || isCommand(text)) return;
    writeLocalStorageValue(
      newsKey(key),
      () => ({ sessionId, sentSeconds: latest.seconds }),
      null,
      News,
    );
  };
  const asked = playtestForQuestion(game, text, current);
  if (asked !== undefined) return { report: asked, sent };
  const fresh =
    latest &&
    (current !== undefined || hasNews(readLocalStorageValue(newsKey(key), null, News), latest));
  const share =
    fresh &&
    !isCommand(text) &&
    !declinesLocalPlaytest(text) &&
    readLocalStorageValue(sharePlaytestKey(game), true, Schema.Boolean);
  return { report: share ? latest : undefined, sent };
}

/** Whether feedback sent from a running game says something about its recording. */
export function feedbackPlaytestNotice(text: string, live: LocalPlaytestReport | null) {
  return (
    requestsLocalPlaytest(text, true) ||
    (live !== null && !isCommand(text) && !declinesLocalPlaytest(text))
  );
}

/** Whether sending this text would carry a run, so the composer can say so first. */
export function usePlaytestNotice(game: Game | undefined, text: string) {
  const key = game ? playtestKey(game) : "";
  const { report } = useLastPlaytest(key);
  const [news] = useLocalStorage(newsKey(key), null, News);
  if (!game || !text.trim()) return false;
  return (
    requestsLocalPlaytest(text) ||
    (!!report && hasNews(news, report) && !isCommand(text) && !declinesLocalPlaytest(text))
  );
}
