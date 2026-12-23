import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEnvironments } from "../../state/environments";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";

const away: ReadonlySet<EnvironmentConnectionPhase> = new Set([
  "offline",
  "reconnecting",
  "error",
  "unsupported",
]);

/** The computers this app is set up to use, named as the connection list names them. */
export function useComputers() {
  return useEnvironments()
    .environments.filter(({ entry }) => entry.enabled)
    .map(({ environmentId, label, connection, serverConfig }) => ({
      id: environmentId,
      name: label,
      online: connection.phase === "connected",
      // A first connection attempt is still loading, not offline.
      offline: away.has(connection.phase),
      settings: serverConfig?.settings,
      config: serverConfig,
      canSync: serverConfig?.environment.capabilities.gameSync === true,
      needsUpdate:
        connection.phase === "connected" &&
        serverConfig !== null &&
        serverConfig.environment.capabilities.gameSync !== true,
    }));
}
export type Computer = ReturnType<typeof useComputers>[number];

/**
 * The computer the person is looking at. A phone or another PC can show this same page, and
 * then a game opens somewhere else.
 */
export function useThisComputer(): EnvironmentId | null {
  const local = useAtomValue(localEnvironmentIdAtom);
  return window.desktopBridge || ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
    ? local
    : null;
}
