import { LocalPlaytestReport } from "@t3tools/contracts";
import { requestsLocalPlaytest } from "@t3tools/shared/gameSkills";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { readLocalStorageValue } from "~/hooks/useLocalStorage";

type Game = { environmentId: string; id: string };
export const Last = Schema.NullOr(LocalPlaytestReport);
const decodeReport = Schema.decodeOption(Last);

export function playtestKey(game: Game) {
  return "glitchless-build:local-playtest:" + JSON.stringify([game.environmentId, game.id]);
}

export function sharePlaytestKey(game: Game) {
  return playtestKey(game) + ":include-in-chat";
}

export function playtestForQuestion(
  game: Game,
  text: string,
  current?: LocalPlaytestReport | null,
) {
  if (
    !requestsLocalPlaytest(text) ||
    !readLocalStorageValue(sharePlaytestKey(game), true, Schema.Boolean)
  )
    return undefined;
  // A live playtest can still be waiting for its first sample. Never substitute an older run.
  if (current !== undefined) return Option.getOrNull(decodeReport(current));
  return readLocalStorageValue(playtestKey(game), null, Last);
}
