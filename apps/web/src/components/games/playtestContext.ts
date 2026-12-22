import { LocalPlaytestReport, type PlayVersion } from "@t3tools/contracts";
import { requestsLocalPlaytest } from "@t3tools/shared/gameSkills";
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
