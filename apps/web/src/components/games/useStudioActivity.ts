import { useAtomValue } from "@effect/atom-react";
import { minuteTick, toServerClock } from "@t3tools/client-runtime/clock";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { useOrderWhileOpen } from "../../hooks/useOrderWhileOpen";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useDelegatedUnderParent, useQuietThreadShells } from "../../state/entities";
import { liveShellEnvironmentIdsAtom } from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import { useUiStateStore } from "../../uiStateStore";
import { useSnoozeWakeClock } from "../Sidebar.logic";
import { studioActivity, type StudioWork } from "./gameActivity";

export function useStudioActivity() {
  const groups = useOrderWhileOpen(useSidebarProjectGroups(), (game) => game.projectKey, true);
  return useStudioIndex(groups);
}

export function useStudioIndex(groups: readonly SidebarProjectSnapshot[]) {
  const threads = useQuietThreadShells();
  const live = useAtomValue(liveShellEnvironmentIdsAtom);
  const delegatedUnderParent = useDelegatedUnderParent();
  const visits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const now = new Date(useSnoozeWakeClock(threads)).toISOString();
  return studioActivity({ groups, threads, live, delegatedUnderParent, visits, now });
}

const quietAfterMinutes = 10;

// Subscribes once and sets itself. An atom that re-runs on the tick would subscribe again while
// the clock is still calling its listeners, and the clock would never finish.
const minuteAtom = Atom.make((get) => {
  get.addFinalizer(minuteTick.subscribe(() => get.setSelf(minuteTick.getSnapshot())));
  return minuteTick.getSnapshot();
}).pipe(Atom.withLabel("studio:minute"));

// Studio's own rows hold a running thread's time back, so a busy run would look silent there.
// Following the live rows instead would redraw on every streamed word. Look once a minute,
// and follow them only once they have gone quiet, when any change should clear the line.
const quietMinutes = Atom.family((key: string) => {
  const refs = JSON.parse(key) as ScopedThreadRef[];
  return Atom.make((get) => {
    get(minuteAtom);
    const now = Date.now();
    let quiet = Infinity;
    for (const ref of refs) {
      const shell = get.once(environmentThreadShells.threadShellAtom(ref));
      if (!shell) continue;
      const since = toServerClock(ref.environmentId, now) - Date.parse(shell.updatedAt);
      quiet = Math.min(quiet, since / 60_000);
    }
    if (!Number.isFinite(quiet) || quiet < quietAfterMinutes) return null;
    for (const ref of refs) get(environmentThreadShells.threadShellAtom(ref));
    return Math.floor(quiet);
  }).pipe(Atom.withLabel("studio:quiet-minutes"));
});
const notQuiet = Atom.make(null);

/** Minutes since a game's lead or any of its working helpers last changed, from ten up. */
export function useQuietMinutes(work: StudioWork | undefined): number | null {
  return useAtomValue(work?.current ? quietMinutes(JSON.stringify(work.threads)) : notQuiet);
}
