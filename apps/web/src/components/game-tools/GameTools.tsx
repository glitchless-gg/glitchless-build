import { useConnectedTools } from "../game-tools/useConnectedTools";
import { StreamSetup } from "./StreamSetup";
import { GameSkills } from "./GameSkills";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  isManagedSettingPath,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import {
  gameProviders,
  gameServer,
  localGameServer,
  localGameTools,
  type GameProvider,
  type LocalEditorTool,
} from "@t3tools/shared/glitchless";
import { T, useGT, useMessages } from "gt-react";
import {
  AudioLinesIcon,
  BoxIcon,
  CheckIcon,
  ExternalLinkIcon,
  Gamepad2Icon,
  ImageIcon,
  MusicIcon,
  PersonStandingIcon,
  RefreshCwIcon,
  ShapesIcon,
  UnplugIcon,
} from "lucide-react";
import { use, useState } from "react";
import { useEnvironment } from "~/state/environments";
import { GameContext } from "../games/gameContext";
import { DevinCloudButton } from "../games/DevinCloud";
import { EditorTools } from "./EditorTools";

import { cn } from "../../lib/utils";
import { ensureLocalApi } from "../../localApi";
import { useManagedPolicy } from "../../state/managedPolicy";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMcpSignInDialog } from "../chat/McpSignInDialog";
import { Button, InlineButton } from "../ui/button";
import { toastManager } from "../ui/toast";
import { connectionFor, gameEditorEngine } from "./connections";

// Optional local brand assets never trigger a network request or a broken image in a fork.
const marks = import.meta.glob<string>("./provider-marks/*.{png,svg,webp}", {
  query: "?url",
  import: "default",
  eager: true,
});
const artwork = {
  glitchless: ["/glitchless/mark.svg", "", Gamepad2Icon],
  suno: [marks["./provider-marks/suno.png"], "rounded-full", MusicIcon],
  elevenlabs: [
    marks["./provider-marks/elevenlabs.svg"],
    "bg-white ring-1 ring-black/10",
    AudioLinesIcon,
  ],
  fal: [marks["./provider-marks/fal.png"], "", ImageIcon],
  tripo: [marks["./provider-marks/tripo.png"], "bg-black", BoxIcon],
  meshy: [marks["./provider-marks/meshy.webp"], "bg-[#191732] p-1", ShapesIcon],
  uthana: [undefined, "", PersonStandingIcon],
} as const;
const uthanaFiles = "https://mcp.uthana.com/files";

export function CreationToolMark({ name }: { name: string }) {
  const provider = gameProviders.find((p) => p.name.toLowerCase() === name.toLowerCase());
  const [src, style, Icon] = provider
    ? artwork[provider.id]
    : ([undefined, "", ImageIcon] as const);
  return src ? (
    <img
      alt=""
      width={22}
      height={22}
      src={src}
      className={cn("size-[22px] shrink-0 rounded-md object-contain", style)}
    />
  ) : (
    <Icon aria-hidden className="size-5 shrink-0 text-primary" />
  );
}

type PanelProps = {
  readonly environmentId: EnvironmentId;
  readonly readOnly?: boolean;
  readonly showSkills?: boolean | undefined;
  readonly showEditors?: boolean;
  readonly onOpenBrowser?: (() => void) | undefined;
  readonly focusEditor?: LocalEditorTool["id"] | undefined;
  readonly engine?: string | undefined;
  readonly editorProjectId?: ProjectId | undefined;
  /** In chat, connect just these services. */
  readonly only?: readonly GameProvider[] | undefined;
};

export function GameTools({ environmentId, readOnly, showEditors = false, ...rest }: PanelProps) {
  const allowed = useAtomValue(
    serverEnvironment.mcpGatewaySignInStart.permissionAtom(environmentId),
  );
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  if (!allowed)
    return (
      <p className="text-sm text-muted-foreground">
        <T>This connection cannot manage game tools.</T>
      </p>
    );
  return (
    <ToolList
      key={environmentId}
      environmentId={environmentId}
      readOnly={readOnly || !canWrite}
      showEditors={showEditors}
      {...rest}
    />
  );
}

function ToolList({
  environmentId,
  readOnly,
  showSkills,
  showEditors,
  onOpenBrowser,
  focusEditor,
  engine,
  editorProjectId,
  only,
}: PanelProps) {
  const gt = useGT();
  const messages = useMessages();
  const context = use(GameContext);
  const os = useEnvironment(environmentId)?.serverConfig?.environment.platform.os ?? "unknown";
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const query = useEnvironmentQuery(
    serverEnvironment.mcpGatewayServers({ environmentId, input: {} }),
    messages,
  );
  useConnectedTools(environmentId, settings?.mcpServers, query.data);
  const policy = useManagedPolicy(environmentId);
  const save = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [active, setActive] = useState<"gateway" | "local" | null>(null);
  if (!settings)
    return (
      <p role="status">
        <T>Loading game tools…</T>
      </p>
    );
  const configs = settings.mcpServers;
  const projectId =
    editorProjectId ?? (context?.game.environmentId === environmentId ? context.game.id : null);
  const missing = localGameTools.filter((key) => !Object.hasOwn(configs, key));
  const local = localGameTools.every((name) => {
    const config = configs[name];
    const t = config?.transport;
    return (
      config?.enabled &&
      t?.type === "stdio" &&
      t.command === "glitchless-build-tools" &&
      t.args[0] === name
    );
  });
  const enable = async (target: "gateway" | "local") => {
    setActive(target);
    const patch =
      target === "gateway"
        ? { mcpGatewayEnabled: true }
        : { mcpServers: Object.fromEntries(missing.map((name) => [name, localGameServer(name)])) };
    const result = await save({ environmentId, input: { patch } });
    setActive(null);
    if (result._tag === "Failure")
      toastManager.add({
        type: "error",
        title: gt`Couldn't update game tools`,
        description: formatEnvironmentQueryError(result.cause, messages),
      });
  };
  const descriptions = {
    glitchless: gt`Set up new games, measure lag and find crashes`,
    suno: gt`Soundtracks and theme songs`,
    elevenlabs: gt`Voices, sound effects, music, images and video`,
    fal: gt`Concept art, images and video`,
    tripo: gt`3D characters and rigging`,
    meshy: gt`3D props and textures`,
    uthana: gt`Character animation, video motion capture, rigging and retargeting`,
  };
  const row = (provider: GameProvider) => {
    const connection = connectionFor(provider, configs, query.data);
    return (
      <ConnectionRow
        key={connection.key}
        environmentId={environmentId}
        provider={provider}
        description={
          provider.id === "glitchless" &&
          (connection.state === "available" || connection.state === "signed-out")
            ? gt`Track lag and crashes in up to 5 games with Free + Build.`
            : descriptions[provider.id]
        }
        server={connection.key}
        state={connection.state}
        readOnly={
          !!readOnly ||
          !settings.mcpGatewayEnabled ||
          isManagedSettingPath(policy, "mcpServers." + connection.key)
        }
        refresh={query.refresh}
      />
    );
  };
  return (
    <div className="@container/game min-w-0 space-y-3">
      {showEditors && !readOnly && context?.threadRef?.environmentId === environmentId && (
        <StreamSetup
          key={context.threadRef.threadId}
          threadRef={context.threadRef}
          onOpenBrowser={onOpenBrowser}
        />
      )}
      {readOnly ? (
        <p className="text-sm text-muted-foreground">
          <T>
            Manage connections in the computer’s settings for all projects. You need permission to
            change settings.
          </T>
        </p>
      ) : null}
      {!settings.mcpGatewayEnabled ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
          <span className="max-w-md text-sm">
            <T>Sign-in is off. Turning it on applies to all remote MCP servers on this computer.</T>
          </span>
          <Button
            type="button"
            size="sm"
            disabled={
              !!readOnly || active !== null || isManagedSettingPath(policy, "mcpGatewayEnabled")
            }
            onClick={() => void enable("gateway")}
          >
            <T>Enable sign-in</T>
          </Button>
        </div>
      ) : null}
      {query.error ? (
        <div role="alert" className="flex flex-wrap items-center justify-between text-sm">
          <T>Couldn’t check connections.</T>
          <Button type="button" size="sm" variant="outline" onClick={() => query.refresh()}>
            <T>Retry</T>
          </Button>
        </div>
      ) : null}
      {only ? (
        <div className="divide-y divide-border/70 overflow-hidden rounded-xl border bg-card/40">
          {only.map(row)}
        </div>
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border border-build-mint/35 bg-build-mint/5">
            {row(gameProviders[0])}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-build-mint/15 px-4 py-2.5 text-xs leading-relaxed text-muted-foreground">
              {local ? (
                <span>
                  <span className="font-semibold text-build-green dark:text-build-mint">
                    <T>Included locally</T>
                  </span>{" "}
                  · <T>Playbots, References, Assets and Steam Deck tools</T>
                </span>
              ) : (
                <>
                  <span>
                    <T>Local tools are missing or customized. Check MCP servers in Settings.</T>
                  </span>
                  {missing.length > 0 ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={
                        !!readOnly ||
                        active !== null ||
                        missing.some((name) => isManagedSettingPath(policy, "mcpServers." + name))
                      }
                      onClick={() => void enable("local")}
                    >
                      <T>Restore missing tools</T>
                    </Button>
                  ) : null}
                </>
              )}
            </div>
          </div>
          {!readOnly && <DevinCloudButton placement="settings" />}
          {(showEditors || showSkills) && (
            <GameSkills
              environmentId={environmentId}
              disabled={settings.disabledSkills}
              readOnly={!!readOnly}
              expanded={showSkills}
            />
          )}
          <div className="flex items-center justify-between gap-2 pt-1">
            <h3 className="text-sm font-semibold">
              <T>Creative tools</T>
            </h3>
            <span className="text-xs text-muted-foreground">
              <T>Optional</T>
            </span>
          </div>
          <div className="divide-y divide-border/70 overflow-hidden rounded-xl border bg-card/40">
            {gameProviders.slice(1).map(row)}
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            <T>
              Connected tools work across projects on this computer. Generating assets can use
              credits.
            </T>
          </p>
          {showEditors && (
            <EditorTools
              environmentId={environmentId}
              configs={resolveProjectSettings(settings, projectId).settings.mcpServers}
              projectServers={
                projectId ? settings.projectSettingsOverrides[projectId]?.mcpServers : undefined
              }
              os={os}
              engine={
                engine ??
                (context?.game.environmentId === environmentId
                  ? gameEditorEngine(context)
                  : undefined)
              }
              readOnly={!!readOnly}
              focusEditor={focusEditor}
            />
          )}
        </>
      )}
    </div>
  );
}

function ConnectionRow({
  provider,
  description,
  server,
  state,
  environmentId,
  readOnly,
  refresh,
}: {
  readonly provider: GameProvider;
  readonly description: string;
  readonly server: string;
  readonly state: ReturnType<typeof connectionFor>["state"];
  readonly environmentId: EnvironmentId;
  readonly readOnly: boolean;
  readonly refresh: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [src, style, CategoryIcon] = artwork[provider.id];
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const save = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const start = useAtomCommand(serverEnvironment.mcpGatewaySignInStart, { reportFailure: false });
  const finish = useAtomCommand(serverEnvironment.mcpGatewaySignInComplete, {
    reportFailure: false,
  });
  const signOut = useAtomCommand(serverEnvironment.mcpGatewaySignOut, { reportFailure: false });
  const input = { server };
  const { begin, dialog } = useMcpSignInDialog({
    server: provider.name,
    gameTool: provider.id,
    start: async () => {
      const result = await start({ environmentId, input });
      return result._tag === "Failure"
        ? { ok: false, message: formatEnvironmentQueryError(result.cause, messages) }
        : { ok: true, value: result.value.authorizationUrl };
    },
    complete: async (callbackUrl) => {
      const result = await finish({ environmentId, input: { ...input, callbackUrl } });
      return result._tag === "Failure"
        ? { ok: false, message: formatEnvironmentQueryError(result.cause, messages) }
        : { ok: true, value: result.value };
    },
  });
  const change = async (remove: boolean) => {
    if (busy || readOnly || state === "custom") return;
    setBusy(true);
    // Release even a grant created by another client before removing the server.
    const logout = remove ? await signOut({ environmentId, input }) : undefined;
    const result =
      logout?._tag === "Failure"
        ? logout
        : remove || state === "available" || state === "off"
          ? await save({
              environmentId,
              input: {
                patch: { mcpServers: { [server]: remove ? null : gameServer(provider) } },
              },
            })
          : undefined;
    if (result?._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Couldn't change this connection`,
        description: formatEnvironmentQueryError(result.cause, messages),
      });
    } else if (!remove) {
      await begin();
    }
    setBusy(false);
    setConfirm(false);
    refresh();
  };
  const connected = state === "signed-in";
  const label = {
    "signed-in": provider.id === "suno" ? gt`Signed in` : gt`Connected`,
    "signed-out": gt`Sign in`,
    unreachable: gt`Unreachable`,
    available: gt`Not connected`,
    pending: gt`Checking…`,
    "no-sign-in": gt`Sign-in unavailable`,
    off: gt`Disabled`,
    custom: gt`Custom server`,
  }[state];
  const disabled = readOnly || busy;
  const canRemove = state !== "available" && state !== "custom";
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 [@media(max-height:840px)]:py-2 @min-[30rem]/game:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {src ? (
          <img
            alt=""
            width={36}
            height={36}
            src={src}
            className={cn("size-9 shrink-0 rounded-lg object-contain", style)}
          />
        ) : (
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <CategoryIcon aria-hidden className="size-5" />
          </span>
        )}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2">
            <span className="text-sm font-semibold">{provider.name}</span>
            {connected ? (
              <span className="inline-flex items-center gap-1 text-xs text-build-green dark:text-build-mint">
                <CheckIcon aria-hidden className="size-3" />
                {label}
              </span>
            ) : null}
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {connected && provider.id === "suno" ? (
              <T>Music and soundtracks. Glitchy checks tool access before generating.</T>
            ) : (
              description
            )}
          </p>
        </div>
      </div>
      {confirm && canRemove ? (
        <div className="flex w-full flex-wrap items-center gap-2 text-xs">
          <span className="grow">{gt`Disconnect ${{ provider: provider.name }} for all projects here?`}</span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => setConfirm(false)}
          >
            <T>Cancel</T>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            disabled={disabled}
            onClick={() => void change(true)}
          >
            <T>Disconnect</T>
          </Button>
        </div>
      ) : (
        <div className="flex shrink-0 flex-col items-end gap-1 @min-[30rem]/game:flex-row @min-[30rem]/game:items-center @min-[30rem]/game:gap-2">
          {state === "custom" ? (
            <span className="text-xs text-muted-foreground">
              <T>Manage in MCP servers</T>
            </span>
          ) : connected ? (
            <>
              {provider.id === "elevenlabs" && !readOnly && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => void change(false)}
                >
                  <T>Update access</T>
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => setConfirm(true)}
              >
                <T>Disconnect</T>
              </Button>
            </>
          ) : (
            <>
              {state === "unreachable" || state === "no-sign-in" || state === "off" ? (
                <span className="max-w-28 text-xs text-muted-foreground">{label}</span>
              ) : null}
              <div className="flex items-center gap-1">
                {canRemove && provider.id !== "glitchless" ? (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`Remove ${{ provider: provider.name }}`}
                    disabled={disabled}
                    onClick={() => setConfirm(true)}
                  >
                    <UnplugIcon aria-hidden />
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant={provider.id === "glitchless" ? "default" : "outline"}
                  data-game-provider={provider.id}
                  aria-label={gt`Connect ${{ provider: provider.name }}`}
                  disabled={disabled || state === "pending"}
                  onClick={() => void change(false)}
                >
                  {busy || state === "pending" ? <RefreshCwIcon aria-hidden /> : null}
                  {state === "pending" ? (
                    label
                  ) : state === "signed-out" ? (
                    <T>Sign in</T>
                  ) : state === "unreachable" ? (
                    <T>Retry</T>
                  ) : (
                    <T>Connect</T>
                  )}
                </Button>
              </div>
            </>
          )}
        </div>
      )}
      {connected && provider.id === "uthana" && (
        <details className="min-w-0 basis-full ps-12 text-xs leading-relaxed text-muted-foreground">
          <summary className="cursor-pointer text-foreground">
            <T>Use your own video or character</T>
          </summary>
          <p>
            <T>Upload your file to Uthana, then paste the upload details into chat.</T>
          </p>
          <InlineButton
            className="[--inline-button-white-space:normal]"
            onClick={() =>
              void ensureLocalApi()
                .shell.openExternal(uthanaFiles)
                .catch(() => {
                  toastManager.add({
                    type: "error",
                    title: gt`Unable to open link in browser`,
                    description: uthanaFiles,
                  });
                })
            }
          >
            <T>Open Uthana file portal</T>
            <ExternalLinkIcon aria-hidden className="size-3 shrink-0" />
          </InlineButton>
        </details>
      )}
      {dialog}
    </div>
  );
}
