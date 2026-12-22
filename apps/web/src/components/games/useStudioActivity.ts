import { useAtomValue } from "@effect/atom-react";

import { useOrderWhileOpen } from "../../hooks/useOrderWhileOpen";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useDelegatedUnderParent, useQuietThreadShells } from "../../state/entities";
import { liveShellEnvironmentIdsAtom } from "../../state/shell";
import { useUiStateStore } from "../../uiStateStore";
import { useSnoozeWakeClock } from "../Sidebar.logic";
import { studioActivity } from "./gameActivity";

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
