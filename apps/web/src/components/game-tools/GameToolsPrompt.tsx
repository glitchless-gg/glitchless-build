import { parseSideChatCommand } from "@t3tools/shared/composerTrigger";
import { PlaytestDisclosure } from "../games/LocalPlaytest";
import { usePlaytestNotice } from "../games/playtestContext";
import { enabledGameSkill, isGameSkill, selectGameSkills } from "@t3tools/shared/gameSkills";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { projectEnvironment } from "../../state/projects";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import type { ProviderInstanceEntry } from "../../providerInstances";
import type {
  ProjectId,
  ProviderInstanceId,
  ThreadToolOverrides,
  GlitchlessCrew,
} from "@t3tools/contracts";
import { applyThreadToolOverrides } from "@t3tools/shared/agentTools";
import { BookOpenIcon, UsersRoundIcon } from "lucide-react";
import { LiveCrew } from "../games/LiveCrew";
import { CrewSamples } from "../games/CrewSamples";
import { useSkillLabels } from "./GameSkills";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  isManagedSettingPath,
  isOrchestrationV2WorkActive,
  type EnvironmentId,
  type McpServers,
} from "@t3tools/contracts";
import type { GameProvider, LocalEditorTool } from "@t3tools/shared/glitchless";
import { T, useGT, useMessages, useLocale } from "gt-react";
import { Gamepad2Icon, PlugIcon } from "lucide-react";
import { use, useRef, useState, type ReactNode } from "react";
import { GameContext } from "../games/gameContext";
import { crewAtLaunch, gameCrewKey, useSavedCrew } from "../games/crewChoice";
import { crewForMessage } from "../games/gameCoordinator";
import { GameWalkthrough } from "../games/GameWalkthrough";
import { nativeImageTool } from "../games/gameBrief";
import { getFirstIdea, isNewGame } from "../games/newGameStart";
import { gameRequests, requestsPlayerReports } from "../games/gameRequests";

import { useEnvironmentQuery } from "../../state/query";
import { useEnvironment } from "../../state/environments";
import { useManagedPolicy } from "../../state/managedPolicy";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { GameTools } from "./GameTools";
import {
  connectionFor,
  gameEditorEngine,
  missingEditor,
  requestedEditorTools,
  requestedProviders,
} from "./connections";

type Props = {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly driver: string;
  readonly providers?: readonly ProviderInstanceEntry[];
  readonly selectedInstanceId?: ProviderInstanceId;
  readonly selectedModel?: string;
  readonly prompt: string;
  readonly fresh: boolean;
  readonly simple?: boolean;
  /** Off in a helper's thread, which never receives the creator's recordings. */
  readonly sharesPlaytest?: boolean;
  readonly crew?: ReactNode;
  readonly team?: GlitchlessCrew | undefined;
  readonly overrides?: ThreadToolOverrides | undefined;
  readonly begin?: ((text: string) => void) | undefined;
  readonly insert: (text: string) => void;
  readonly focusComposer: () => void;
};

export function GameToolsPrompt({
  environmentId,
  projectId,
  driver,
  providers,
  selectedInstanceId,
  selectedModel,
  prompt,
  fresh,
  simple = false,
  sharesPlaytest = true,
  crew,
  team,
  overrides,
  begin,
  insert,
  focusComposer,
}: Props) {
  const [open, setOpen] = useState(false);
  const canManage = useAtomValue(
    serverEnvironment.mcpGatewaySignInStart.permissionAtom(environmentId),
  );
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const [guides, setGuides] = useState(false);
  const [target, focus] = useState<LocalEditorTool | GameProvider>();
  const panel = useRef<HTMLDivElement>(null);
  const focusEditor = target && "category" in target ? target.id : undefined;
  const focusProvider = () => {
    const button = panel.current?.querySelector<HTMLButtonElement>(
      `[data-game-provider="${target?.id}"]`,
    );
    button?.scrollIntoView({ block: "center" });
    return button ?? true;
  };
  const labels = useSkillLabels();
  const game = use(GameContext);
  const review = usePlaytestNotice(
    sharesPlaytest ? game?.game : undefined,
    parseSideChatCommand(prompt)?.prompt ?? prompt,
  );
  const included = game?.starter?.status === "starter" || game?.starter?.status === "linked";
  const activeHelpers = game?.helpers?.filter((job) =>
    isOrchestrationV2WorkActive(job.status),
  ).length;
  const studio =
    game?.onStudio && !game.showRail && team && (!fresh || !!activeHelpers) ? (
      <Button variant="ghost" size="xs" type="button" onClick={game.onStudio}>
        <UsersRoundIcon aria-hidden className="text-primary" />
        <T>Crew studio</T>
        {activeHelpers ? " · " + activeHelpers : null}
      </Button>
    ) : null;
  const design = game?.showRail ? undefined : game?.onStoryboard;
  const stored = useSavedCrew(projectId ? gameCrewKey(environmentId, projectId) : "");
  // A lost worker blocks sending, so its fix stays beside the message box.
  const blocked =
    !!providers &&
    crewAtLaunch(
      crewForMessage(stored, providers, selectedInstanceId, selectedModel ?? ""),
      providers,
      selectedInstanceId,
    ) === null;
  const inStudio = !!game?.crewModels && (game.showRail || game.onStudio || game.studioOpen);
  const picker = game && (blocked || !inStudio) ? crew : null;
  const effective =
    settings && canManage
      ? applyThreadToolOverrides(resolveProjectSettings(settings, projectId).settings, overrides)
      : null;
  const disabled = effective?.disabledSkills;
  const locale = useLocale();
  const canSuggest = useAtomValue(projectEnvironment.gameChoices.permissionAtom(environmentId));
  const requestChoices = useOrchestrationCommand(projectEnvironment.gameChoices, {
    reportFailure: false,
  });
  const requestCards = useOrchestrationCommand(projectEnvironment.gameCards, {
    reportFailure: false,
  });
  const cardProviders =
    disabled && enabledGameSkill("codex-image-generation", disabled) && fresh
      ? providers?.filter(
          ({ driverKind, enabled, installed, status, isAvailable, snapshot }) =>
            driverKind === "codex" &&
            enabled &&
            installed &&
            isAvailable &&
            status === "ready" &&
            snapshot.auth.status === "authenticated",
        )
      : undefined;
  const codex =
    cardProviders?.find((p) => p.instanceId === selectedInstanceId) ??
    cardProviders?.find((p) => p.isDefault) ??
    (cardProviders?.length === 1 ? cardProviders[0] : undefined);
  const guidesAvailable =
    fresh && canSuggest
      ? providers?.filter(
          (p) =>
            ["codex", "antigravity", "claudeAgent"].includes(p.driverKind) &&
            p.enabled &&
            p.installed &&
            p.isAvailable &&
            p.status === "ready" &&
            p.snapshot.auth.status === "authenticated" &&
            p.snapshot.supportsTextGeneration !== false &&
            p.models.some((m) => m.supportsTextGeneration !== false),
        )
      : undefined;
  const writer =
    guidesAvailable?.find((p) => p.instanceId === selectedInstanceId) ??
    guidesAvailable?.find((p) => p.isDefault && p.driverKind === "codex") ??
    (guidesAvailable?.length === 1 ? guidesAvailable[0] : undefined);
  const models = writer?.models.filter((m) => m.supportsTextGeneration !== false);
  const model =
    (writer?.driverKind === "codex"
      ? models?.find((m) => !m.isCustom && m.slug === "gpt-6-luna")
      : undefined) ??
    (writer?.instanceId === selectedInstanceId
      ? models?.find((m) => m.slug === selectedModel)
      : undefined) ??
    models?.find((m) => m.isDefault && !m.isCustom) ??
    models?.find((m) => !m.isCustom) ??
    models?.[0];
  const imageTool = nativeImageTool(driver, disabled);
  const selected = disabled
    ? selectGameSkills({
        text: prompt,
        driver,
        project: game?.project,
        starter: game?.starter,
        disabled,
      })
    : [];
  const initialIdea = projectId && getFirstIdea(environmentId, projectId);
  const input = prompt.trim() || (simple ? initialIdea : "") || "";
  const explicit = requestedProviders(input);
  // An explicit request for a creative tool takes precedence over a standing engine hint.
  // A project or thread switch can't be changed by connecting an environment-wide preset.
  const projectServers = projectId
    ? settings?.projectSettingsOverrides[projectId]?.mcpServers
    : undefined;
  const requested = requestedProviders(input, true).filter(
    ({ id }) => !projectServers?.[id] && overrides?.mcpServers?.[id] !== false,
  );
  const namedEditors = requestedEditorTools(prompt);
  const editors = (
    namedEditors.length || requested.length
      ? namedEditors
      : requestedEditorTools("", gameEditorEngine(game))
  ).filter(({ id }) => !projectServers?.[id] && overrides?.mcpServers?.[id] !== false);
  const receipt =
    !fresh && !prompt.trim() && canManage
      ? (game?.gameRun?.gameSkills?.filter(isGameSkill) ?? [])
      : [];
  // The composer's own switch already shows a Hypercook request.
  const shown = simple
    ? []
    : receipt.length
      ? receipt
      : selected.filter((skill) => skill !== "hypercook");
  const empty = fresh && !prompt.trim();
  const firstGame =
    empty &&
    ((game && isNewGame(game.game.environmentId, game.game.id)) ||
      (!simple && (!game || game.project === "new" || game.project === "unknown")));
  const receivesReports = requestsPlayerReports(prompt);
  if (
    simple &&
    !open &&
    !firstGame &&
    !shown.length &&
    !review &&
    !receivesReports &&
    (!canManage || (!requested.length && !editors.length))
  )
    return null;
  if (
    !open &&
    !review &&
    !receivesReports &&
    !empty &&
    !design &&
    !picker &&
    !studio &&
    (!canManage || (!requested.length && !editors.length && !shown.length))
  )
    return null;
  return (
    <div className="mx-auto mb-1 w-full max-w-(--chat-content-max-width) px-2 pt-2">
      {!simple && !game?.showRail && <LiveCrew />}
      {!simple && <CrewSamples />}
      <div
        className={
          empty
            ? "flex flex-wrap items-center justify-center gap-1"
            : "flex flex-wrap items-center gap-1"
        }
      >
        {firstGame ? (
          <GameWalkthrough
            key={game?.game.id}
            leadAccount={selectedInstanceId}
            leadModel={selectedModel}
            imageTool={imageTool}
            begin={projectId ? begin : undefined}
            guide={
              projectId && writer && model
                ? {
                    key: JSON.stringify([
                      environmentId,
                      projectId,
                      writer.instanceId,
                      model.slug,
                      locale,
                    ]),
                    name: model.shortName ?? model.name,
                    instanceId: writer.instanceId,
                    generate: async (params) => {
                      const result = await requestChoices({
                        environmentId,
                        input: {
                          ...params,
                          instanceId: writer.instanceId,
                          model: model.slug,
                          projectId,
                          locale,
                        },
                      });
                      return result._tag === "Success" ? result.value : { type: "unavailable" };
                    },
                  }
                : undefined
            }
            cardArt={
              projectId && codex
                ? {
                    key: JSON.stringify([environmentId, projectId, codex.instanceId]),
                    name: codex.displayName,
                    generate: async (params) => {
                      const result = await requestCards({
                        environmentId,
                        input: { ...params, instanceId: codex.instanceId, projectId },
                      });
                      return result._tag === "Success" ? result.value : { type: "unavailable" };
                    },
                  }
                : undefined
            }
            insert={insert}
            focusComposer={focusComposer}
            starter={game?.starter}
          />
        ) : null}
        {!simple && design && (
          <Button size="xs" variant="ghost" type="button" onClick={design}>
            <Gamepad2Icon aria-hidden className="text-primary" />
            <T>Game design</T>
          </Button>
        )}
        {!simple && picker}
        {!simple && studio}
        {!simple && empty ? (
          <>
            {!firstGame && !included && game?.starter?.status !== "off" && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => insert(gameRequests.setup)}
              >
                <Gamepad2Icon aria-hidden />
                {game?.starter ? (
                  game.cloud ? (
                    <T>Check Glitchless setup</T>
                  ) : (
                    <T>Connect to Glitchless Cloud</T>
                  )
                ) : (
                  <T>Set up Glitchless</T>
                )}
              </Button>
            )}
            {canManage && !firstGame ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(true)}>
                <PlugIcon aria-hidden />
                <T>Game tools</T>
              </Button>
            ) : null}
          </>
        ) : null}
        {effective && (requested.length || editors.length) ? (
          <MissingConnections
            key={JSON.stringify([
              environmentId,
              projectId,
              namedEditors.map((tool) => tool.id),
              explicit.map((tool) => tool.id),
            ])}
            requested={requested}
            explicit={explicit.length > 0}
            explicitEditor={namedEditors.length > 0}
            projectId={projectId}
            editors={editors}
            editorConfigs={effective.mcpServers}
            environmentId={environmentId}
            onOpen={(tool) => {
              focus(tool);
              setOpen(true);
            }}
          />
        ) : null}
        {shown.length > 0 && (
          <button
            className="flex cursor-pointer flex-wrap items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
            type="button"
            onClick={() => {
              setGuides(true);
              setOpen(true);
            }}
          >
            <BookOpenIcon aria-hidden className="size-3.5 text-primary" />
            {receipt.length ? <T>Last turn skills</T> : <T>Game skills</T>}
            {shown.map((skill) => (
              <span key={skill} className="font-medium text-foreground">
                {labels[skill]}
              </span>
            ))}
          </button>
        )}
      </div>
      {review && game && <PlaytestDisclosure game={game.game} />}
      {receivesReports && (
        <p role="status" className="px-2 pt-1 text-xs text-muted-foreground">
          <T>
            The agent may receive original player reports. Check the game and provider before
            sending.
          </T>
        </p>
      )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          if (!value) {
            setGuides(false);
            focus(undefined);
          }
        }}
      >
        <DialogPopup
          className="max-w-2xl"
          {...(target && !focusEditor ? { initialFocus: focusProvider } : {})}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Game tools</T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel ref={panel}>
            <GameTools
              environmentId={environmentId}
              showSkills={guides}
              showEditors
              focusEditor={focusEditor}
              onOpenBrowser={() => setOpen(false)}
            />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </div>
  );
}

const dismissedTools = Schema.Array(Schema.String);
function MissingConnections({
  requested,
  explicit,
  explicitEditor,
  projectId,
  editors,
  editorConfigs,
  environmentId,
  onOpen,
}: {
  readonly requested: readonly GameProvider[];
  readonly explicit: boolean;
  readonly explicitEditor: boolean;
  readonly projectId: ProjectId | null;
  readonly editors: readonly LocalEditorTool[];
  readonly editorConfigs: McpServers;
  readonly environmentId: EnvironmentId;
  readonly onOpen: (tool?: LocalEditorTool | GameProvider) => void;
}) {
  const gt = useGT();
  // An explicit request can come back when the creator asks again. Hide an
  // inferred engine hint for this game until they name the editor themselves.
  const [skipped, skip] = useState(false);
  const [dismissed, dismiss] = useLocalStorage(
    "glitchless.suggestions." + JSON.stringify([environmentId, projectId]),
    [],
    dismissedTools,
  );
  const os = useEnvironment(environmentId)?.serverConfig?.environment.platform.os ?? "unknown";
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const policy = useManagedPolicy(environmentId);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const query = useEnvironmentQuery(
    serverEnvironment.mcpGatewayServers({ environmentId, input: {} }),
    useMessages(),
  );
  if (!settings || skipped) return null;
  const editor =
    canWrite &&
    missingEditor(
      editors.filter(({ id }) => !isManagedSettingPath(policy, "mcpServers." + id)),
      os,
      editorConfigs,
      query.data,
    );
  if (editor) {
    if (!explicitEditor && dismissed.includes(editor.id)) return null;
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <Button type="button" size="sm-pill" variant="outline" onClick={() => onOpen(editor)}>
          <PlugIcon aria-hidden />
          {gt`Connect ${{ name: editor.name }} MCP`}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => (explicitEditor ? skip(true) : dismiss([...dismissed, editor.id]))}
        >
          <T>Not now</T>
        </Button>
      </div>
    );
  }
  // One model maker covers an inferred 3D need. Still honor explicit requests for another.
  const hasModelTool =
    !explicit &&
    requested.some(
      (provider) =>
        (provider.id === "tripo" || provider.id === "meshy") &&
        connectionFor(provider, settings.mcpServers, query.data).state === "signed-in",
    );
  const missing = requested.filter((provider) => {
    if (hasModelTool && (provider.id === "tripo" || provider.id === "meshy")) return false;
    if (
      !explicit &&
      (dismissed.includes(provider.id) || isManagedSettingPath(policy, "mcpServers." + provider.id))
    )
      return false;
    const { state } = connectionFor(provider, settings.mcpServers, query.data);
    if (!explicit && state === "off") return false;
    return (
      state !== "signed-in" &&
      state !== "custom" &&
      (state !== "pending" || !settings.mcpGatewayEnabled || !!query.error)
    );
  });
  if (!missing.length) return null;
  const suggested = explicit ? missing : missing.slice(0, 1);
  const names = new Intl.ListFormat(undefined, {
    type: explicit ? "conjunction" : "disjunction",
  }).format(suggested.map((provider) => provider.name));
  if (!explicit)
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-1" role="status">
        <Button type="button" size="sm-pill" variant="outline" onClick={() => onOpen(suggested[0])}>
          <PlugIcon aria-hidden />
          {gt`Try ${{ names }}`}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => dismiss([...dismissed, ...suggested.map((x) => x.id)])}
        >
          <T>Not now</T>
        </Button>
      </div>
    );
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-2 text-xs">
      <span className="min-w-0 pl-1" role="status">{gt`Connect ${{ names }} in Game tools.`}</span>
      <Button type="button" size="sm" variant="outline" onClick={() => onOpen(suggested[0])}>
        <PlugIcon aria-hidden />
        <T>Game tools</T>
      </Button>
      <Button type="button" size="xs" variant="ghost" onClick={() => skip(true)}>
        <T>Not now</T>
      </Button>
    </div>
  );
}
