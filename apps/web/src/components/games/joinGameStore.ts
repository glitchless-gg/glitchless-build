import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { create } from "zustand";

import { projectEnvironment } from "../../state/projects";
import { useComputers } from "./computers";

/** The computer a friend's game would arrive on, while the join window is open. */
export const useJoinGameStore = create<{ readonly on: EnvironmentId | null }>(() => ({ on: null }));

export const openJoinGame = (on: EnvironmentId) => useJoinGameStore.setState({ on });

export function useCanJoinGame(environmentId: EnvironmentId | null): boolean {
  const allowed = useAtomValue(projectEnvironment.friendsAct.permissionAtom(environmentId));
  const computer = useComputers().find(({ id }) => id === environmentId);
  return allowed && computer?.config?.environment.capabilities.gameFriends === true;
}
