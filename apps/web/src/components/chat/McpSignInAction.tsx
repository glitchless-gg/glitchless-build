import { AuthSettingsWriteScope, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { writeAgentMcpServerOff } from "@t3tools/client-runtime/state/server";
import { isAgentMcpServerOff, isT3McpServer } from "@t3tools/shared/agentTools";
import { T, useGT } from "gt-react";
import * as Schema from "effect/Schema";
import { CircleAlertIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button, InlineButton } from "../ui/button";
import { WorkLogRow } from "./WorkLog";

const dismissedWarnings = Schema.Array(Schema.String);

export function McpSignInAction({
  environmentId,
  threadId,
  server,
  warning,
  allowed,
  begin,
  children,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly server: string;
  readonly warning: { readonly id: string; readonly message: string };
  readonly allowed: boolean;
  readonly begin: () => Promise<void>;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  // Forget only this notice across virtualized row remounts and app restarts.
  const key = JSON.stringify([environmentId, threadId, server, warning.id]);
  const [hidden, setHidden] = useLocalStorage(
    "glitchless-build:hidden-sign-in-warnings",
    [],
    dismissedWarnings,
  );
  const canDismiss = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const dismissedServers = settings?.dismissedMcpSignIns;
  // A server T3 gives agents is switched in Settings → Tools; the agent's own one is turned off.
  // Codex config overrides split keys on every dot, so a dotted name cannot be turned off there.
  const ownServer = settings != null && !isT3McpServer(settings, server) && !server.includes(".");
  const turnedOff = settings != null && isAgentMcpServerOff(settings, server);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  if (turnedOff || hidden.includes(key) || dismissedServers?.includes(server)) return null;

  return (
    <WorkLogRow
      data-work-entry-id={warning.id}
      data-v2-item-type="system_notice"
      wrapLabel
      icon={<CircleAlertIcon className="size-4 text-warning" />}
      label={
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="min-w-0 font-medium text-warning">{warning.message}</span>
          {allowed ? (
            <>
              <InlineButton
                aria-label={gt`Sign in to ${{ server }}`}
                onClick={() => {
                  void begin();
                }}
              >
                <T>Sign in</T>
              </InlineButton>
              {canDismiss && settings != null && ownServer ? (
                <InlineButton
                  aria-label={gt`Turn off ${{ server }} for agents in Glitchless Build`}
                  onClick={() => {
                    void writeAgentMcpServerOff(
                      environmentId,
                      settings.disabledAgentMcpServers,
                      { server, off: true },
                      (disabledAgentMcpServers) =>
                        updateSettings({
                          environmentId,
                          input: { patch: { disabledAgentMcpServers } },
                        }),
                    );
                  }}
                >
                  <T context="stops agents loading an MCP server">Turn off</T>
                </InlineButton>
              ) : canDismiss && dismissedServers !== undefined ? (
                <InlineButton
                  aria-label={gt`Don't ask to sign in to ${{ server }} again`}
                  onClick={() => {
                    void updateSettings({
                      environmentId,
                      input: { patch: { dismissedMcpSignIns: [...dismissedServers, server] } },
                    });
                  }}
                >
                  <T>Don't ask again</T>
                </InlineButton>
              ) : null}
            </>
          ) : null}
        </div>
      }
      trailing={
        <Button
          type="button"
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`Dismiss warning`}
          onClick={() => setHidden((current) => [...current.slice(-99), key])}
        >
          <XIcon aria-hidden />
        </Button>
      }
    >
      {children}
    </WorkLogRow>
  );
}
