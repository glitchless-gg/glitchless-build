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
  ChartNoAxesCombinedIcon,
  ChevronRightIcon,
  Gamepad2Icon,
  ImagesIcon,
  GalleryHorizontalEndIcon,
  MessagesSquareIcon,
  PaletteIcon,
  PlugIcon,
  WrenchIcon,
  Settings2Icon,
} from "lucide-react";
import { use, useState, type ReactNode } from "react";
import { openCommandPalette } from "../../commandPaletteBus";
import { nextActions } from "./nextActions";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { GameTools } from "../game-tools/GameTools";

import { Dialog, DialogPopup, DialogHeader, DialogTitle, DialogPanel } from "../ui/dialog";
import { MenuItem, MenuSub, MenuSubPopup, MenuSubTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";

import { BoxArtEditor } from "./BoxArtEditor";
import { sampleWorkspace } from "./coverStore";
import { GameCover } from "./GameCover";
import { GameLinks, railRow, railSection, useGameLinks } from "./GameLinks";
import { DevinCloudButton } from "./DevinCloud";
import { TourButton } from "../onboarding/TourButton";
import { GameContext } from "./gameContext";
import { useAssetBoard, useGameLibrary } from "./useGameLibrary";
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

function RailTools({ game, close }: { game: EnvironmentProject; close: () => void }) {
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
    ...(references ? [{ ...links.references, run: () => void references.open() }] : []),
    ...(assets
      ? [{ ...links.assets, run: () => void assets() }]
      : context?.onAssets
        ? [{ label: gt`Art`, icon: GalleryHorizontalEndIcon, run: context.onAssets }]
        : []),
  ];
  const tools = { ...links.tools, run: () => setModal("tools") };
  const direct = game
    ? [
        ...(context?.onStoryboard ? [{ ...links.design, run: context.onStoryboard }] : []),
        { label: gt`Theme`, icon: PaletteIcon, run: () => setModal("theme") },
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
          <RailTools game={game} close={() => setModal(null)} />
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
    direct,
    dialog,
    kit,
    engine,
    quest: context?.onQuestLog,
  };
}

// The optional + menu owns draft suggestions. A live game rail does not
// need to compute a prompt list every time crew progress changes.
function GameDraftMenu() {
  const context = use(GameContext);
  const gt = useGT();
  if (!context?.onDraft) return null;
  const ask = (prompt: string) => {
    if (!context?.onDraft?.(prompt)) {
      toastManager.add({
        type: "info",
        title: gt`The message box is busy. Try again when it’s ready.`,
      });
    }
  };
  const options = {
    swarm: { label: gt`Swarm 3 takes`, icon: OrbitIcon },
    audio: { label: gt`Add SFX & music`, icon: Music2Icon },
    juice: { label: gt`Make it juicier`, icon: ZapIcon },
    tune: { label: gt`Tune game feel`, icon: JoystickIcon },
    repair: { label: gt`Check missing SDK files`, icon: ActivityIcon },
    first: { label: gt`Build a playable scene`, icon: PlayIcon },
    playtest: { label: gt`Run a playtest`, icon: Gamepad2Icon },
    players: { label: gt`Player insights`, icon: ChartNoAxesCombinedIcon },
    feedback: { label: gt`Player feedback`, icon: MessagesSquareIcon },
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
  const { next, tasks, creation } = nextActions(context);
  const drafts = [
    ...creation.map((name) => ({ ...options[name], prompt: gameRequests[name] })),
    ...(next ? [{ label: next, icon: BotIcon, prompt: next }] : []),
    ...tasks.map((name) => ({
      ...options[name],
      prompt: gameRequests[name === "lag" ? "localLag" : name],
    })),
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
  const { game, direct, edit, quest } = actions;
  return (
    <>
      {game && (
        <MenuItem onClick={edit}>
          <PaletteIcon />
          <T>Box art</T>
        </MenuItem>
      )}
      {quest && (
        <MenuItem onClick={quest}>
          <FlagIcon />
          <T>Quest log</T>
        </MenuItem>
      )}
      {[...actions.media, ...direct, ...(game ? [actions.tools] : [])].map(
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

export function GameRail({ compact = false }: { compact?: boolean }) {
  const actions = useGameActions();
  const gt = useGT();
  const context = use(GameContext);
  const spectator = context?.spectator;
  const { game, direct, tools, edit, dialog, kit, engine } = actions;
  return (
    <section className={compact ? "p-3 pb-0" : undefined} aria-label={gt`Game overview`}>
      {game ? (
        <div
          className={cn("mb-2 flex items-center gap-1", !compact && "rounded-lg bg-muted/50 pe-1")}
        >
          <button
            type="button"
            onClick={edit}
            aria-description={gt`Box art and theme`}
            className="group/art flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg p-1 text-start hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-ring"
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
          </button>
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
          <GameLinks items={actions.media} />
        </>
      )}
      <GameLinks items={direct} />
      {game && spectator ? <SpectatorReactions view={spectator} /> : null}
      {game && (
        <div data-tour="crew" className="scroll-my-3 empty:hidden">
          <LiveCrew rail models />
        </div>
      )}
      {game ? <QuestTracker /> : null}
      <CrewSamples rail />
      <GameTasks compact={compact} />
      {game && game.workspaceRoot !== sampleWorkspace && (
        <GameSync
          key={game.environmentId + game.id}
          placement="rail"
          environmentId={game.environmentId}
          projectId={game.id}
          name={game.title}
        />
      )}
      {game && <DevinCloudButton placement="rail" source={{ game, quest: context?.quest }} />}
      {game && (
        <details data-tour="tools" className={cn("group/connections", railSection)}>
          <summary className={railRow}>
            <PlugIcon aria-hidden />
            <T>AI Tools</T>
            <ChevronRightIcon
              aria-hidden
              className="ms-auto size-3.5 text-muted-foreground group-open/connections:rotate-90"
            />
          </summary>
          <GameLinks
            items={[
              {
                label: gt`AI agents`,
                icon: BotIcon,
                run: () => context?.onSettings?.("/settings/providers"),
              },
              tools,
              {
                label: gt`MCP servers`,
                icon: PlugIcon,
                run: () => context?.onSettings?.("/settings/tools"),
              },
            ]}
          />
        </details>
      )}
      {dialog}
    </section>
  );
}

export function DeveloperTools({
  drawer = false,
  children,
  onOpenChange,
}: {
  children: ReactNode;
  drawer?: boolean;
  onOpenChange?: (value: boolean) => void;
}) {
  const context = use(GameContext);
  const play = useGamePlay();
  return (
    <details
      className={cn("group/dev", railSection, drawer && "mx-3 mb-3")}
      onToggle={(e) => onOpenChange?.(e.currentTarget.open)}
    >
      <summary className={railRow}>
        <WrenchIcon aria-hidden />
        <T>Developer tools</T>
        <ChevronRightIcon
          aria-hidden
          className="ms-auto size-3.5 text-muted-foreground group-open/dev:rotate-90"
        />
      </summary>
      {play && (
        <button type="button" onClick={play.options} className={railRow}>
          <Settings2Icon aria-hidden />
          <T>Play options</T>
        </button>
      )}
      {drawer && context?.onTerminal && (
        <button type="button" onClick={context.onTerminal} className={railRow}>
          <SquareTerminalIcon aria-hidden />
          <T>Toggle terminal drawer</T>
        </button>
      )}
      {children}
    </details>
  );
}
