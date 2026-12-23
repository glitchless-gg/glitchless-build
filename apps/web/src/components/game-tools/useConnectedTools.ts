import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, McpGatewayServers, McpServers } from "@t3tools/contracts";
import { gameProviders } from "@t3tools/shared/glitchless";
import { useEffect } from "react";
import { onBuildUsageReset, recordBuildUsage, useBuildUsage } from "../../buildUsage";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { connectionFor } from "./connections";

const reported = new Set<string>();
onBuildUsageReset(() => reported.clear());

// Only use the local snapshot already loaded for this screen. No server discovery or auth probes.
export function useConnectedTools(
  environmentId: EnvironmentId,
  configs: McpServers | undefined,
  gateway: McpGatewayServers | null,
) {
  const local = useAtomValue(localEnvironmentIdAtom);
  const { state } = useBuildUsage();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the desktop reporter in sync with local sign-ins while sharing is enabled
  useEffect(() => {
    if (state !== "enabled" || local !== environmentId || !configs || !gateway?.enabled) return;
    for (const provider of gameProviders) {
      if (
        reported.has(provider.id) ||
        connectionFor(provider, configs, gateway).state !== "signed-in"
      )
        continue;
      reported.add(provider.id);
      recordBuildUsage({
        type: "integration_connected",
        integration: provider.name === "Glitchless" ? "Glitchless Cloud" : provider.name,
      });
    }
  }, [environmentId, local, state, configs, gateway]);
}
