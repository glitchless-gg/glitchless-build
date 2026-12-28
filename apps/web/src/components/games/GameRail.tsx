import { useAtomValue } from "@effect/atom-react";
import { SpectatorReactions } from "./GameSpectator";
import { QuestTracker } from "./GameQuestLog";
import { gameEngineName } from "@t3tools/shared/gameSkills";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { T, useGT } from "gt-react";
import {
  ActivityIcon,
  OrbitIcon,
  Music2Icon,
  ZapIcon,
  LayersIcon,
  SmartphoneIcon,
  FlagIcon,
  PointerIcon,
  BugIcon,
  JoystickIcon,
  PlayIcon,
  SquareTerminalIcon,
  BotIcon,
  CodeIcon,
  ChartNoAxesCombinedIcon,
  ChevronRightIcon,
  Gamepad2Icon,
  GaugeIcon,
  UsersRoundIcon,
  ImagesIcon,
  MessagesSquareIcon,
  PaletteIcon,
  PlugIcon,
  WrenchIcon,
  Settings2Icon,
} from "lucide-react";
import { use, useState, type ReactNode } from "react";
import { recordPanelUse } from "../../buildUsage";
import { openCommandPalette } from "../../commandPaletteBus";
import { nextActions, playerDataActions } from "./nextActions";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { GameTools } from "../game-tools/GameTools";

import { Dialog, DialogPopup, DialogHeader, DialogTitle, DialogPanel } from "../ui/dialog";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

import { BoxArtEditor } from "./BoxArtEditor";
import { sampleWorkspace } from "./coverStore";
import { GameCover } from "./GameCover";
import { GameLinks, RailTip, railRow, railSection, useGameLinks } from "./GameLinks";
import { DevinCloudRow } from "./DevinCloud";
import { TourButton } from "../onboarding/TourButton";
import { GameContext } from "./gameContext";
import { useAssetBoard, useGameLibrary } from "./useGameLibrary";
import { GameFriends } from "./GameFriends";
import { GameSync } from "./GameSync";
import { GameTasks } from "./GameTasks";

import { LiveCrew } from "./LiveCrew";
import { CrewSamples } from "./CrewSamples";
import { NativePlaytestPanel } from "./NativePlaytest";
import { GamePlayButton, useGamePlay } from "./GamePlay";
import { gameRequests } from "./gameRequests";

function RailEditor({
  game,
  close,
  theme,
}: {
  theme: boolean;
  game: EnvironmentProject;
  close: () => void;
}) {
  const group = useSidebarProjectGroups().find((entry) =>
    entry.memberProjects.some(
      (item) => item.environmentId === game.environmentId && item.id === game.id,
    ),
  );
  if (!group)
    return (
      <DialogTitle>
        <T>This game is no longer available.</T>
      </DialogTitle>
    );
  return (
    <BoxArtEditor
      initialPage={theme ? "theme" : "art"}
      game={{ ...group, ...game, displayName: group.displayName }}
      onClose={close}
    />
  );
}

function ToolsDialog({ game, close }: { game: EnvironmentProject; close: () => void }) {
  const canManage = useAtomValue(
    serverEnvironment.mcpGatewaySignInStart.permissionAtom(game.environmentId),
  );
  return (
    <>
      <DialogHeader className="flex-row flex-wrap items-center justify-between me-8">
        <DialogTitle>
          <T>Game tools</T>
        </DialogTitle>
        <TourButton onStart={close} />
      </DialogHeader>
      <DialogPanel>
        <GameTools
          environmentId={game.environmentId}
          readOnly={!canManage}
          showEditors
          onOpenBrowser={close}
        />
      </DialogPanel>
    </>
  );
}

export function useGameActions() {
  const context = use(GameContext);
  const gt = useGT();
  const [modal, setModal] = useState<"edit" | "tools" | "theme" | null>(null);
  const game = context?.game;
  const references = useGameLibrary(game?.environmentId);
  const assets = useAssetBoard();
  const links = useGameLinks();
  const edit = () => setModal("edit");
  const media = [
    ...(assets
      ? [{ ...links.assets, run: () => void assets() }]
      : context?.onAssets
        ? [{ ...links.assets, label: gt`Art`, run: context.onAssets }]
        : []),
    ...(references ? [{ ...links.references, run: () => void references.open() }] : []),
  ];
  const tools = { ...links.tools, run: () => setModal("tools") };
  const theme = {
    label: gt`Theme`,
    icon: PaletteIcon,
    tip: gt`Change this game’s colors and backdrop.`,
    run: () => setModal("theme"),
  };
  const direct = game
    ? [
        ...(context?.onQuestLog ? [{ ...links.quest, run: context.onQuestLog }] : []),
        ...(context?.onStoryboard ? [{ ...links.design, run: context.onStoryboard }] : []),
      ]
    : [
        {
          label: gt`Add a game`,
          icon: Gamepad2Icon,
          run: () => openCommandPalette({ open: "add-project" }),
        },
      ];
  const dialog = game && modal && (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) setModal(null);
      }}
    >
      <DialogPopup className={modal !== "tools" ? "max-w-md" : "max-w-2xl"}>
        {modal !== "tools" ? (
          <RailEditor game={game} theme={modal === "theme"} close={() => setModal(null)} />
        ) : (
          <ToolsDialog game={game} close={() => setModal(null)} />
        )}
      </DialogPopup>
    </Dialog>
  );
  const starter = context?.starter;
  const switched =
    starter &&
    context?.preferredEngine &&
    context.preferredEngine.toLowerCase() !== gameEngineName(starter.engine).toLowerCase();
  const kit =
    switched && starter.status !== "off"
      ? gt`Check SDK setup`
      : starter &&
        {
          deferred: gt`SDK pending`,
          off: gt`Glitchless off`,
          missing: gt`Check SDK setup`,
          linked: gt`SDK linked`,
          native: gt`SDK included`,
          starter: gt`SDK included`,
        }[starter.status];
  const engine =
    context?.preferredEngine ??
    (starter
      ? starter.engine === "undecided"
        ? gt`Decide later`
        : starter.engine === "custom"
          ? gt`Custom`
          : starter.engine === "web"
            ? gt`Browser`
            : gameEngineName(starter.engine)
      : null);
  return {
    game,
    edit,
    media,
    tools,
    theme,
    direct,
    dialog,
    kit,
    engine,
  };
}

function useGameDrafts() {
  const context = use(GameContext);
  const gt = useGT();
  const ask = (prompt: string) => {
    if (!context?.onDraft?.(prompt)) {
      toastManager.add({
        type: "info",
        title: gt`The message box is busy. Try again when it’s ready.`,
      });
    }
  };
  const playerOptions = {
    players: { label: gt`Player insights`, icon: ChartNoAxesCombinedIcon },
    performance: {
      label: gt({ context: "game performance for real players" })`Live performance`,
      icon: GaugeIcon,
    },
    feedback: { label: gt`Player feedback`, icon: MessagesSquareIcon },
  };
  return { context, ask, playerOptions };
}

function PlayerData() {
  const { context, ask, playerOptions } = useGameDrafts();
  const gt = useGT();
  if (!context?.onDraft) return null;
  const actions = playerDataActions(context);
  if (!actions.length) return null;
  return (
    <Menu onOpenChange={(open) => open && recordPanelUse(context.game, "Player data")}>
      <RailTip
        side="top"
        tip={gt`Ask how real players are doing, from stuck spots to feedback.`}
        render={
          <MenuTrigger
            render={
              <Button
                size="sm-multiline"
                variant="ghost"
                className="min-w-0 justify-start text-start last:odd:col-span-2 pointer-coarse:min-h-11"
              />
            }
          />
        }
      >
        <UsersRoundIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 leading-snug tracking-tight wrap-anywhere">
          <T>Player data</T>
        </span>
      </RailTip>
      <MenuPopup align="end">
        {actions.map((name) => {
          const { label, icon: Icon } = playerOptions[name];
          return (
            <MenuItem key={name} density="touch" onClick={() => ask(gameRequests[name])}>
              <Icon aria-hidden />
              {label}
            </MenuItem>
          );
        })}
      </MenuPopup>
    </Menu>
  );
}

// Only the + menu needs to evaluate suggestions from the conversation.
function GameDraftMenu() {
  const { context, ask, playerOptions } = useGameDrafts();
  const gt = useGT();
  if (!context?.onDraft) return null;
  const options = {
    swarm: { label: gt`Swarm 3 takes`, icon: OrbitIcon },
    audio: { label: gt`Add SFX & music`, icon: Music2Icon },
    juice: { label: gt`Make it juicier`, icon: ZapIcon },
    tune: { label: gt`Tune game feel`, icon: JoystickIcon },
    repair: { label: gt`Check missing SDK files`, icon: ActivityIcon },
    first: { label: gt`Build a playable scene`, icon: PlayIcon },
    playtest: { label: gt`Run a playtest`, icon: Gamepad2Icon },
    debug: { label: gt`Reproduce a bug`, icon: BugIcon },
    lag: { label: gt`Check for lag`, icon: ActivityIcon },
    board: { label: gt`Review game art`, icon: ImagesIcon },
    setup: {
      label: context?.cloud
        ? gt`Check Glitchless setup`
        : context?.starter
          ? gt`Connect to Glitchless Cloud`
          : gt`Set up Glitchless`,
      icon: PlugIcon,
    },
    wave: { label: gt`Test the first wave`, icon: FlagIcon },
    touch: { label: gt`Check phone controls`, icon: SmartphoneIcon },
    compare: { label: gt`Compare versions`, icon: LayersIcon },
    mockup: { label: gt`Review the mockup`, icon: PointerIcon },
  };
  const { next, tasks, insights, creation } = nextActions(context);
  const drafts = [
    ...creation.map((name) => ({ ...options[name], prompt: gameRequests[name] })),
    ...(next ? [{ label: next, icon: BotIcon, prompt: next }] : []),
    ...tasks.map((name) => ({
      ...options[name],
      prompt: gameRequests[name === "lag" ? "localLag" : name],
    })),
    ...insights.map((name) => ({ ...playerOptions[name], prompt: gameRequests[name] })),
  ];
  return (
    <MenuSub>
      <MenuSubTrigger>
        <MessagesSquareIcon />
        <T>Ask Glitchy</T>
      </MenuSubTrigger>
      <MenuSubPopup>
        {drafts.map(({ label, icon: Icon, prompt }) => (
          <MenuItem key={prompt} onClick={() => ask(prompt)}>
            <Icon />
            <span className="max-w-56 whitespace-normal wrap-anywhere">{label}</span>
          </MenuItem>
        ))}
      </MenuSubPopup>
    </MenuSub>
  );
}

export function GameRailMenu({
  actions,
  children,
  onKey,
}: {
  actions: ReturnType<typeof useGameActions>;
  children: ReactNode;
  onKey: React.KeyboardEventHandler<HTMLDivElement>;
}) {
  const { game, direct, edit } = actions;
  return (
    <>
      {game && (
        <MenuItem onClick={edit}>
          <PaletteIcon />
          <T>Box art</T>
        </MenuItem>
      )}
      {[...actions.media, ...direct, ...(game ? [actions.theme, actions.tools] : [])].map(
        ({ label, icon: Icon, run }) => (
          <MenuItem key={label} onClick={run}>
            <Icon />
            {label}
          </MenuItem>
        ),
      )}
      {game && <GameDraftMenu />}
      <MenuSub>
        <MenuSubTrigger>
          <WrenchIcon />
          <T>Developer tools</T>
        </MenuSubTrigger>
        <MenuSubPopup onKeyDownCapture={onKey}>{children}</MenuSubPopup>
      </MenuSub>
    </>
  );
}

export function GameRail({
  compact = false,
  crew,
}: {
  compact?: boolean;
  /** This chat's agents, which belong with the crew. */
  crew?: ReactNode;
}) {
  const actions = useGameActions();
  const gt = useGT();
  const context = use(GameContext);
  const spectator = context?.spectator;
  const { game, direct, edit, theme, dialog, kit, engine } = actions;
  return (
    <section className={compact ? "p-3 pb-0" : undefined} aria-label={gt`Game overview`}>
      {game ? (
        <div
          className={cn("mb-2 flex items-center gap-1", !compact && "rounded-lg bg-muted/50 pe-1")}
        >
          <RailTip
            tip={gt`Change the box art and theme.`}
            render={
              <button
                type="button"
                onClick={() => {
                  recordPanelUse(game, "Box art");
                  edit();
                }}
                className="group/art flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg p-1 text-start hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-ring"
              />
            }
          >
            <span className="relative shrink-0">
              <GameCover game={game} className="size-11 rounded-lg" />
              <PaletteIcon
                aria-hidden
                className="absolute -end-1 -bottom-1 size-4 rounded-full bg-background text-primary opacity-0 group-hover/art:opacity-100 group-focus-visible/art:opacity-100 pointer-coarse:opacity-100"
              />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-lg leading-tight font-semibold tracking-tight wrap-anywhere">
                {game.title}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {kit ? engine + " · " + kit : (engine ?? <T>Box art and theme</T>)}
              </span>
            </span>
          </RailTip>
        </div>
      ) : (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          <T>Add a game to playtest and review player feedback.</T>
        </p>
      )}
      {game && (
        <>
          <div data-tour="play" className="empty:hidden">
            <GamePlayButton rail />
          </div>
          <NativePlaytestPanel />
          <QuestTracker />
        </>
      )}
      <div className={game ? "mt-2 border-t" : undefined}>
        <GameLinks
          items={[
            ...actions.media,
            ...direct,
            ...(game
              ? [
                  {
                    ...theme,
                    run: () => {
                      recordPanelUse(game, "Theme");
                      theme.run();
                    },
                  },
                ]
              : []),
          ]}
        >
          {game && <PlayerData />}
        </GameLinks>
      </div>
      {game && spectator ? <SpectatorReactions view={spectator} /> : null}
      {game && (
        <div data-tour="crew" className={cn("scroll-my-3 empty:hidden", railSection)}>
          <LiveCrew rail models />
        </div>
      )}
      {crew}
      <CrewSamples rail />
      <GameTasks compact={compact} />
      {game && game.workspaceRoot !== sampleWorkspace && (
        <DevinCloudRow source={{ game, quest: context?.quest }}>
          {(cloud) => (
            <GameSync
              key={game.environmentId + game.id}
              placement="rail"
              environmentId={game.environmentId}
              projectId={game.id}
              name={game.title}
              cloud={cloud}
            />
          )}
        </DevinCloudRow>
      )}
      {game && game.workspaceRoot !== sampleWorkspace && (
        <GameFriends key={game.environmentId + game.id} game={game} />
      )}
      {dialog}
    </section>
  );
}

/** The panel's last row: what this game can connect to, then the tools for working on its code. */
export function RailTools({
  drawer = false,
  children,
  onOpenChange,
}: {
  children: ReactNode;
  drawer?: boolean;
  /** Whether the developer tools show, which needs both folds open. */
  onOpenChange?: (value: boolean) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [developer, setDeveloper] = useState(false);
  const context = use(GameContext);
  const { game, tools, dialog } = useGameActions();
  const play = useGamePlay();
  return (
    <details
      data-tour="tools"
      className={cn("group/tools", drawer && "mx-3 mb-3")}
      onToggle={(e) => {
        if (e.currentTarget.open) recordPanelUse(game, "Tools");
        setOpen(e.currentTarget.open);
        onOpenChange?.(e.currentTarget.open && developer);
      }}
    >
      <RailTip
        tip={gt`Connect AI agents and creative tools, or open the developer tools.`}
        render={<summary className={railRow} />}
      >
        <WrenchIcon aria-hidden />
        <T>Tools</T>
        <ChevronRightIcon
          aria-hidden
          className="ms-auto size-3.5 text-muted-foreground group-open/tools:rotate-90"
        />
      </RailTip>
      {game && (
        <GameLinks
          items={[
            {
              label: gt`AI agents`,
              icon: BotIcon,
              tip: gt`Sign in to the agents that build your game.`,
              run: () => context?.onSettings?.("/settings/providers"),
            },
            { ...tools, tip: gt`Connect art, music, voice and engine tools.` },
            {
              label: gt`MCP servers`,
              icon: PlugIcon,
              tip: gt`Connect any other tool that has an MCP server.`,
              run: () => context?.onSettings?.("/settings/tools"),
            },
          ]}
        />
      )}
      <details
        className="group/dev"
        onToggle={(e) => {
          // React bubbles toggle, and the Tools fold around this one listens for its own.
          e.stopPropagation();
          setDeveloper(e.currentTarget.open);
          onOpenChange?.(open && e.currentTarget.open);
        }}
      >
        <RailTip
          tip={gt`Play settings, the terminal and this game’s code changes.`}
          render={<summary className={railRow} />}
        >
          <CodeIcon aria-hidden />
          <T>Developer tools</T>
          <ChevronRightIcon
            aria-hidden
            className="ms-auto size-3.5 text-muted-foreground group-open/dev:rotate-90"
          />
        </RailTip>
        {play && (
          <RailTip
            tip={gt`Choose what Play opens, test on a phone or see your last playtest.`}
            render={
              <button
                type="button"
                onClick={() => {
                  recordPanelUse(game, "Play options");
                  play.options();
                }}
                className={railRow}
              />
            }
          >
            <Settings2Icon aria-hidden />
            <T>Play options</T>
          </RailTip>
        )}
        {drawer && context?.onTerminal && (
          <button type="button" onClick={context.onTerminal} className={railRow}>
            <SquareTerminalIcon aria-hidden />
            <T>Toggle terminal drawer</T>
          </button>
        )}
        {children}
      </details>
      {dialog}
    </details>
  );
}
