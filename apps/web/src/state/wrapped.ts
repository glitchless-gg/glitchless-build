import { useAtomValue } from "@effect/atom-react";
import { createWrappedViewAtom } from "@t3tools/client-runtime/state/wrapped";

import { environmentPresentations } from "./presentation";
import { serverEnvironment } from "./server";
import { environmentSession } from "./session";
import { LOCAL_TIME_ZONE } from "./wrappedYear";

const wrappedViewAtom = createWrappedViewAtom({
  presentationsAtom: environmentPresentations.presentationsAtom,
  sessionStateAtom: environmentSession.sessionStateAtom,
  wrappedHistory: serverEnvironment.wrappedHistory,
});

/** A person's year over every linked computer. Reading starts when this mounts. */
export function useWrapped(year: number) {
  return useAtomValue(wrappedViewAtom(year, LOCAL_TIME_ZONE));
}
