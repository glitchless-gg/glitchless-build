import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useAtomCommand } from "~/state/use-atom-command";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { projectEnvironment } from "~/state/projects";
import { usePreparedConnection } from "~/state/session";
import { serverEnvironment } from "~/state/server";
import { recordWrapped } from "./wrappedCounts";
import { gameEngineName } from "@t3tools/shared/gameSkills";
import { isLoopbackHost } from "@t3tools/shared/preview";
import { toastManager } from "../ui/toast";
import type {
  EnvironmentId,
  LocalPlaytestReport,
  ProjectScript,
  PlayableCheckpoint,
  ScopedThreadRef,
  PlayVersion,
  PlayVersionProblem,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ChevronDownIcon,
  CopyIcon,
  PlayIcon,
  ImageIcon,
  XIcon,
  LoaderCircleIcon,
} from "lucide-react";
import { createContext, use, useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { usePreviewMiniPlayerStore } from "~/previewMiniPlayerStore";
import {
  boardShot,
  consumeBoardShot,
  useThreadPreviewState,
  setActivePreviewTab,
} from "~/previewStateStore";
import { rightPanelHostRef, useRightPanelStore } from "~/rightPanelStore";
import type { useChatTerminalActions } from "../chat/useChatTerminalActions";
import type { useProjectScriptEditing } from "../chat/useProjectScriptEditing";
import { Button } from "../ui/button";
import { Group, GroupSeparator } from "../ui/group";
import { GameContext, localBrowserPlay } from "./gameContext";
import { GamePlayOptions } from "./GamePlayOptions";
import { PlaytestErrors } from "./LocalPlaytest";
import { playtestKey } from "./playtestContext";
import { GamePlayStage } from "./GamePlayStage";
import { PlayNotes } from "./PlayNotes";
import { GameVersionMenu, type VersionChoice } from "./GameVersionMenu";
import {
  numberedTake,
  playEdition,
  playVersion,
  type playableVersions,
  type StudySettings,
} from "./storyboard";
import { useBuildCopies, type PlayCopy } from "./useBuildCopies";
import { useComputers, useThisComputer } from "./computers";
import { useShotSession } from "./MatchShot";
import { completeFirstBuild } from "./newGameStart";
import { recordBuildUsage, recordPanelUse } from "../../buildUsage";
import {
  livePageTarget,
  nativeGameOpened,
  requestGameUsage,
  verifiedGameUsage,
  type GameLaunch,
} from "./gameUsage";
import { gamePagePath, PlayTarget, resolvePlayTarget } from "./playTarget";
import { useStudioPlayback } from "./studioPlay";

const noHost = Atom.make(false);

export type ActionControls = ReturnType<typeof useProjectScriptEditing> & {
  scripts: readonly ProjectScript[];
  canOperateTerminal: boolean;
  canOperateThread: boolean;
  onRun: ReturnType<typeof useChatTerminalActions>["runProjectScriptStable"];
};

export type PlayProps = ActionControls & {
  enabled: boolean;
  cwd: string | undefined;
  isServerThread: boolean;
  previewTabId: string | null;
  children: ReactNode;
};

export type PlayView =
  | (NonNullable<ReturnType<typeof resolvePlayTarget>> & {
      remember?: boolean;
      route?: PlayVersion;
    })
  | { kind: "options" };

// Never put control labels, file names or a replay target in a chat message.
// A temporary trial belongs to the exact checkout and version just played.
type Trial = {
  scope: string;
  path: string;
  revision: string | undefined;
  commit: string | undefined;
  settings: StudySettings;
  report: LocalPlaytestReport | undefined;
};

export type PlayTrial = Pick<Trial, "settings" | "report"> & {
  preview: (settings: StudySettings) => void;
};

type LoadCheck = {
  scope: string;
  path: string;
  revision: string;
  fileRevision: string | undefined;
};

const versionName = (value: string) => "v" + value.replace(/^v/, "");

export const PlayContext = createContext<{
  trial: PlayTrial | undefined;
  playing: boolean;
  isolated: boolean;
  canPlay: boolean;
  canSnapshot: boolean;
  snapshots: boolean;
  busy: boolean;
  versions: readonly VersionChoice[];
  match: boolean;
  unpin: () => void;
  snapshot: () => void;
  playLast?: (() => void) | undefined;
  playLabel: string;
  lastLabel: string;
  checked: boolean;
  checkable: boolean;
  testing: string | undefined;
  beginCheck: (path: string, revision: string, fileRevision: string | undefined) => () => void;
  verified: (
    path: string,
    revision: string,
    saved: PlayableCheckpoint | null,
    version: string | undefined,
    fileRevision?: string,
  ) => void;
  playChecked: (path: string, revision: string) => void;
  play: () => void;
  playPage: (path: string) => void;
  options: () => void;
  native: boolean;
  feedbackVersion: PlayVersion | undefined;
  opening: boolean;
  /** The other computer a native game opens on. */
  opensOn?: { name: string; opened: boolean } | undefined;
  problems?: readonly PlayVersionProblem[] | undefined;
  /** The game folder is a link whose target, often another drive, is not there. */
  linkUnavailable?: boolean | undefined;
  checkAgain?: (() => void) | undefined;
} | null>(null);

export function useGamePlay() {
  return use(PlayContext);
}

export function GamePlayButton({ rail = false }: { rail?: boolean }) {
  const controls = use(PlayContext);
  const context = use(GameContext);
  const gt = useGT();
  if (!controls || (!rail && context?.showRail)) return null;
  const label = controls.opening ? gt`Opening…` : controls.playLabel;
  const pick = rail ? gt`Versions` : gt`Play a version`;
  const troubled = !!controls.linkUnavailable || !!controls.problems?.length;
  const attention = controls.linkUnavailable
    ? gt`This game’s folder isn’t available.`
    : troubled
      ? gt`Some versions need attention.`
      : undefined;
  const title =
    controls.canPlay || controls.opening
      ? label
      : controls.linkUnavailable && attention
        ? attention
        : controls.native
          ? gt`Play unlocks when there’s a version this connection can launch.`
          : gt`Play unlocks when the game passes its load check.`;
  const snapshotTitle = controls.busy
    ? gt`Preparing a copy…`
    : controls.canSnapshot
      ? gt`Try the current files in a separate copy while the crew works.`
      : gt`Snapshot unlocks when the first browser scene exists.`;
  const place =
    controls.opensOn &&
    (controls.opensOn.opened
      ? gt`Opened on ${{ name: controls.opensOn.name }}`
      : gt`Opens on ${{ name: controls.opensOn.name }}`);
  const elsewhere = place && (
    <p
      className={cn(
        "min-w-0 text-xs text-muted-foreground",
        rail
          ? "truncate text-center"
          : "line-clamp-2 max-w-20 leading-tight wrap-anywhere lg:max-w-40",
      )}
    >
      {place}
    </p>
  );
  const primary = (
    <Button
      size={rail ? "xl" : "sm"}
      aria-label={label}
      title={controls.testing && controls.canPlay ? label + " · " + controls.testing : title}
      disabled={!controls.canPlay}
      onClick={controls.play}
      className={rail ? "w-full min-w-0" : undefined}
    >
      {controls.opening ? (
        <LoaderCircleIcon aria-hidden className="motion-safe:animate-spin" />
      ) : (
        <PlayIcon aria-hidden className="fill-current" />
      )}
      <span className={rail ? "truncate" : "max-w-48 truncate max-sm:hidden"}>{label}</span>
    </Button>
  );
  const hasVersions =
    controls.versions.length > 0 || troubled || (!context?.firstBuild && !!context?.onCompare);
  const trigger = (
    <Button
      size={rail ? "sm-multiline" : "icon-sm"}
      variant={rail ? "outline" : "default"}
      aria-label={pick}
      title={rail ? gt`Play or compare earlier versions.` : pick}
      disabled={controls.busy}
    >
      {rail && <span className="min-w-0 leading-snug wrap-anywhere">{pick}</span>}
      <ChevronDownIcon aria-hidden />
    </Button>
  );
  const chooser = hasVersions ? (
    <GameVersionMenu
      choices={controls.versions}
      compare={context?.onCompare}
      notes={
        troubled ? (
          <PlayNotes
            problems={controls.problems}
            linkUnavailable={controls.linkUnavailable}
            checkAgain={controls.checkAgain}
            divided={controls.versions.length > 0}
          />
        ) : undefined
      }
      trigger={trigger}
      onOpen={rail ? () => recordPanelUse(context?.game, "Versions") : undefined}
    />
  ) : null;
  const snapshot = controls.snapshots && (
    <Button
      size={rail ? "sm-multiline" : "sm"}
      variant="outline"
      title={snapshotTitle}
      aria-label={gt`Play snapshot`}
      disabled={!controls.canSnapshot}
      onClick={controls.snapshot}
    >
      {controls.busy ? (
        <LoaderCircleIcon aria-hidden className="motion-safe:animate-spin" />
      ) : (
        <CopyIcon aria-hidden />
      )}
      <span
        className={rail ? "min-w-0 leading-snug wrap-anywhere" : "max-lg:hidden"}
      >{gt`Snapshot`}</span>
    </Button>
  );
  return (
    <>
      <div
        className={cn(
          "flex min-w-0 shrink-0 gap-1.5 [-webkit-app-region:no-drag]",
          rail ? "w-full flex-col" : "items-center",
        )}
      >
        {rail ? (
          <>
            {primary}
            {elsewhere}
            {controls.testing && (
              <span role="status" className="truncate text-center text-xs text-muted-foreground">
                {controls.testing}
              </span>
            )}
            {attention && (
              <span role="status" className="text-center text-xs text-muted-foreground">
                {attention}
              </span>
            )}
            {(chooser || snapshot) && (
              <div
                className={cn(
                  "grid auto-rows-[minmax(2.75rem,auto)] gap-1.5 sm:auto-rows-[minmax(2.25rem,auto)]",
                  controls.snapshots && hasVersions ? "grid-cols-2" : "grid-cols-1",
                )}
              >
                {chooser}
                {snapshot}
              </div>
            )}
          </>
        ) : (
          <>
            <Group className="min-w-0">
              {primary}
              {hasVersions && <GroupSeparator />}
              {chooser}
            </Group>
            {elsewhere}
            {snapshot}
          </>
        )}
        {controls.match &&
          (rail ? (
            <div className="flex w-full items-center gap-1">
              <Button
                disabled={!controls.canPlay}
                size="compact"
                variant="ghost"
                onClick={controls.play}
              >
                <ImageIcon aria-hidden />
                {gt`Compare in Play`}
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Unpin reference`}
                onClick={controls.unpin}
              >
                <XIcon aria-hidden />
              </Button>
            </div>
          ) : (
            <ImageIcon
              aria-label={gt`Reference pinned`}
              className="size-4 text-primary max-md:hidden"
            />
          ))}
      </div>
      {rail && context?.game && context.starter?.status !== "off" && (
        <PlaytestErrors storageKey={playtestKey(context.game)} />
      )}
    </>
  );
}

function BoardPin({
  thread,
  project,
  pin,
}: {
  thread: ScopedThreadRef;
  project: string;
  pin: (path: string) => void;
}) {
  const host = rightPanelHostRef(thread);
  const state = useThreadPreviewState(host);
  const url = boardShot(state, project)?.url;
  const receive = useEffectEvent((value: string) => {
    const path = consumeBoardShot(host, project, value);
    if (path) pin(path);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only a trusted local board can pin a reference. Sending and playing remain explicit.
  useEffect(() => {
    if (url) receive(url);
  }, [url]);
  return null;
}

export function GamePlayProvider({
  children,
  enabled,
  cwd,
  isServerThread,
  previewTabId,
  versions = [],
  versionLookup = "ready",
  routes = [],
  primary,
  onLaunchChanged,
  problems,
  linkUnavailable,
  ...actions
}: PlayProps & {
  problems?: readonly PlayVersionProblem[] | undefined;
  linkUnavailable?: boolean;
  versions?: ReturnType<typeof playableVersions>;
  versionLookup?: "ready" | "pending" | "failed";
  routes?: readonly PlayVersion[];
  primary?: PlayVersion | undefined;
  onLaunchChanged?: () => void;
}) {
  const context = use(GameContext);
  const game = enabled ? context?.game : null;
  const ref = context?.threadRef;
  const root = cwd ?? game?.workspaceRoot;
  const key = JSON.stringify([game?.environmentId, game?.id]);
  const [savedTarget, setTarget] = useLocalStorage(
    "glitchless-build:play:" + key,
    null,
    PlayTarget,
  );
  // Never restore a blank starter or a deleted, unfinished Build take as
  // the primary game. Leave custom page paths and explicit actions alone.
  const target =
    (savedTarget?.kind === "script" &&
      !actions.scripts.some((script) => script.id === savedTarget.id)) ||
    (savedTarget?.kind === "page" &&
      ((savedTarget.path === "index.html" &&
        (context?.starter?.status === "starter" ||
          (!!primary && !versions.some((page) => page.path === savedTarget.path)))) ||
        (/^playable-[a-z0-9-]{1,48}-[a-zA-Z0-9]{6}\/index\.html$/.test(savedTarget.path) &&
          !versions.some((take) => take.path === savedTarget.path))))
      ? null
      : savedTarget;
  // Use the same page as the ready card even when the root is itself an
  // older playable. Explicit Play options still override automatic selection.
  const native =
    !!primary || ["godot", "unity", "unreal", "roblox", "other"].includes(context?.project ?? "");
  const browserGame =
    !native && (context?.starter?.engine === "web" || context?.starter?.engine === "undecided");
  const version =
    context?.firstBuild?.path ??
    context?.verifyBuild?.path ??
    context?.lastBuild ??
    context?.chosenVersion;
  const chosen = !target && !native && version && gamePagePath(version);
  const selected = chosen
    ? { kind: "page" as const, path: chosen }
    : !target && (native || context?.starter?.status === "starter")
      ? null
      : resolvePlayTarget(target, context?.project, actions.scripts);
  // A running game or command review belongs to one checkout, even when the
  // same project is open in multiple threads. Only the preference is shared.
  const scope = JSON.stringify([key, ref?.threadId, root]);
  const gt = useGT();
  const shots = useShotSession(scope);
  const [pinned, pin] = useState<{ scope: string; path: string }>();
  const matchPath = pinned?.scope === scope ? pinned.path : undefined;
  const check = context?.firstBuild ?? context?.verifyBuild;
  const pageRevision = (path: string) => {
    // The load-check revision also includes chat completion time. A new
    // question alone shouldn't invalidate a page with a stable file stamp.
    const stamp = context?.playVersions?.find((item) => item.path === path)?.stamp;
    const changed = versions.find((item) => item.path === path)?.time;
    if (stamp || (changed && Number.isFinite(changed))) return JSON.stringify([stamp, changed]);
    return check?.path === path ? check.revision : undefined;
  };
  const connection = usePreparedConnection(ref?.environmentId ?? null);
  // Browsers send the headers this check relies on only to the computer's own address.
  const checkable =
    connection._tag === "None" || isLoopbackHost(new URL(connection.value.httpBaseUrl).hostname);
  const [probe, setProbe] = useState<LoadCheck>();
  const [verified, setVerified] = useState<
    LoadCheck & {
      saved: PlayableCheckpoint | null;
      version: string | undefined;
    }
  >();
  const matches = (item: LoadCheck | undefined) =>
    item?.scope === scope && item.path === check?.path && item.revision === check.revision;
  const checked = matches(verified) ? verified : undefined;
  const checking = !native && !target && !checked && matches(probe) ? probe : undefined;
  const take = (path: string) => {
    const name = versions.find((item) => item.path === path)?.name;
    return numberedTake(name) ?? (name || undefined);
  };
  const number = playVersion(
    context?.playVersions,
    checked?.path,
    checked?.saved?.version ?? checked?.version,
  );
  const checkedEdition = playEdition(context?.playVersions, checked?.path);
  const checkedLabel =
    checkedEdition ?? (number !== undefined ? versionName(number) : checked && take(checked.path));
  const pendingLabel = checking && take(checking.path);
  const testing = checking
    ? pendingLabel
      ? gt`Testing ${{ version: pendingLabel }}`
      : gt`Checking build`
    : undefined;
  const [trial, setTrial] = useState<Trial>();
  const [request, setRequest] = useState<{
    scope: string;
    view: PlayView;
    copy?: PlayCopy;
    usage?: GameLaunch | undefined;
    playing?: string | undefined;
    known?: LoadCheck | undefined;
    latestAtLaunch: number;
    revision?: string | undefined;
    settings?: StudySettings | undefined;
  } | null>(null);
  if (trial && trial.scope !== scope) setTrial(undefined);
  if (request && request.scope !== scope) setRequest(null);
  const view = request?.scope === scope ? request.view : null;
  const copy = request?.scope === scope ? request.copy : undefined;
  const main = game && ref && root === game.workspaceRoot ? game : undefined;
  const web =
    !native &&
    (context?.project === "web" || browserGame || !!context?.snapshotPath || !!context?.firstBuild);
  const snapshots =
    !!main &&
    (web || context?.project === "new" || context?.project === "unknown" || !!context?.lastBuild);
  const countPlay = () => {
    if (game) recordWrapped(game.environmentId, { type: "play", game: game.id });
  };
  const copies = useBuildCopies(
    scope,
    snapshots ? main : undefined,
    ref?.threadId,
    !!context?.starter && web,
    (opened, settings) => {
      setRequest({
        scope,
        view: { kind: "page", path: opened.path },
        copy: opened,
        usage: opened.usage,
        settings,
        latestAtLaunch: opened.latestAtLaunch,
        playing:
          playEdition(context?.playVersions, opened.sourcePath) ??
          (opened.version !== undefined ? versionName(opened.version) : undefined),
        known: checked,
        revision: pageRevision(opened.sourcePath),
      });
      countPlay();
      if (opened.kind === "tested" && context?.firstBuild && game)
        completeFirstBuild(game.environmentId, game.id);
    },
  );
  const show = (view: PlayView, settings?: StudySettings) => {
    copies.close();
    setRequest({
      scope,
      view,
      usage:
        game && ref && view.kind === "page"
          ? requestGameUsage(game.id, ref.threadId, livePageTarget(view.path, checked))
          : undefined,
      settings,
      latestAtLaunch: copies.latest?.number ?? 0,
      playing:
        view.kind === "page"
          ? checked?.path === view.path
            ? checkedLabel
            : take(view.path)
          : undefined,
      known: checked,
      revision: view.kind === "page" ? pageRevision(view.path) : undefined,
    });
    if (view.kind === "page") countPlay();
  };
  const close = () => {
    request?.usage?.finish("Unconfirmed");
    copies.close();
    setRequest(null);
  };
  const options = () => show({ kind: "options" });
  const launch = useAtomCommand(projectEnvironment.launchGame, { reportFailure: false });
  const [opening, setOpening] = useState<string>();
  const [lastLaunch, setLastLaunch] = useState<{ scope: string; route: PlayVersion }>();
  const busy = copies.busy || opening === scope;
  const permitted = useAtomValue(
    game ? projectEnvironment.launchGame.permissionAtom(game.environmentId) : noHost,
  );
  const canLaunch = !!game && !!ref && isServerThread && actions.canOperateTerminal && permitted;
  const thisComputer = useAtomValue(primaryEnvironmentIdAtom);
  const viewer = useThisComputer();
  const holder = useComputers().find(({ id }) => id === ref?.environmentId);
  const elsewhere = holder && holder.id !== viewer ? holder.name : undefined;
  const saveSettings = useAtomCommand(serverEnvironment.updateSettings);
  const canSaveSettings = useAtomValue(
    game ? serverEnvironment.updateSettings.permissionAtom(game.environmentId) : noHost,
  );
  const findGodot = async (route: PlayVersion, environmentId: EnvironmentId) => {
    const godotFolder = await window.desktopBridge?.pickFolder().catch(() => null);
    if (!godotFolder) return;
    const saved = await saveSettings({ environmentId, input: { patch: { godotFolder } } });
    if (saved._tag === "Success") await runVersion(route);
  };
  const runVersion = async (route: PlayVersion) => {
    if (busy || !canLaunch || !game || !ref) return;
    if (route.action) {
      const script = actions.scripts.find((action) => action.id === route.action);
      if (script) show({ kind: "script", script, route, remember: false });
      return;
    }
    setOpening(scope);
    const usage = requestGameUsage(
      game.id,
      ref.threadId,
      { path: route.path, fileRevision: route.stamp },
      true,
    );
    const result = await launch({
      environmentId: ref.environmentId,
      input: { projectId: game.id, threadId: ref.threadId, id: route.id, stamp: route.stamp },
    });
    setOpening((pending) => (pending === scope ? undefined : pending));
    const status = result._tag === "Success" ? result.value : "failed";
    if (status === "opened" || status === "editor") {
      nativeGameOpened(game.id, ref.threadId, usage, route, routes);
      context?.nativeReview?.launched?.(route);
      setLastLaunch({ scope, route });
      if (view?.kind === "page") setRequest((shown) => (shown === request ? null : shown));
    } else
      usage?.finish(
        status === "changed"
          ? "Wrong version"
          : status === "busy"
            ? "Unconfirmed"
            : status === "missing-engine"
              ? "Engine missing"
              : "Failed",
      );
    if (status === "opened") {
      countPlay();
      if (elsewhere)
        toastManager.add({ type: "success", title: gt`Opened on ${{ name: elsewhere }}` });
      return;
    }
    if (status === "changed") onLaunchChanged?.();
    const title =
      status === "changed"
        ? gt`This version changed. Press Play again when it’s ready.`
        : status === "editor"
          ? elsewhere
            ? gt`The project opened in the editor on ${{ name: elsewhere }}. Press Play there to start.`
            : gt`The project opened in the editor. Press Play there to start.`
          : status === "busy"
            ? gt`This game is already opening.`
            : status === "missing-engine" && route.engine === "unity"
              ? gt`Unity couldn’t open this version. Check the editor version and whether the project is already open.`
              : status === "missing-engine" && route.engine !== "custom"
                ? gt`Build couldn’t find a matching version of ${{ engine: gameEngineName(route.engine) }}.`
                : gt`This version couldn’t start.`;
    const failed = status === "failed" || status === "missing-engine";
    const send = context?.onSendFeedback;
    const choose =
      status === "missing-engine" &&
      route.engine === "godot" &&
      canSaveSettings &&
      thisComputer === ref.environmentId &&
      !!window.desktopBridge;
    toastManager.add({
      type: failed ? "error" : "info",
      title,
      ...(choose
        ? {
            description: gt`If Godot is on this computer, choose the folder it’s in.`,
            actionProps: {
              children: gt`Choose folder`,
              onClick: () => void findGodot(route, ref.environmentId),
            },
          }
        : failed && send
          ? {
              actionProps: {
                children: gt`Fix with Glitchy`,
                onClick: () =>
                  void send(
                    "Fix Play for " +
                      gameEngineName(route.engine) +
                      " version " +
                      JSON.stringify(route.id) +
                      ". " +
                      (status === "missing-engine"
                        ? "Build could not locate a compatible launcher."
                        : "The game failed to start.") +
                      " Check the engine and version mapping, repair it and test the first action. Keep the other versions.",
                  ).catch(() =>
                    toastManager.add({
                      type: "error",
                      title: gt`Couldn’t send feedback. Try again.`,
                    }),
                  ),
              },
            }
          : {}),
    });
  };
  const removed = new Set(
    context?.playVersions?.flatMap((version) => (version.hidden ? [version.path] : [])),
  );
  const saves = copies.history.filter((item) => !removed.has(item.sourcePath ?? "index.html"));
  const last = copies.available ? saves[0] : undefined;
  const priorPage =
    !context?.building &&
    !context?.starter &&
    context?.lastBuild &&
    gamePagePath(context.lastBuild);
  const playLast = busy
    ? undefined
    : primary && canLaunch
      ? () => void runVersion(primary)
      : last
        ? () => void copies.launch(last)
        : priorPage
          ? () => show({ kind: "page", path: priorPage })
          : undefined;
  // A delivered page may still be loading or may have failed its probe.
  // Keep Play on the last safe copy until this exact revision passes.
  // Snapshot can still open the working files for troubleshooting.
  const needsCheck = checkable && !native && !target && !!check && !checked;
  const primaryLast =
    !native && !!last && !target && !checked && (!!context?.building || !selected || !!check);
  const newerPath =
    context?.pendingVersion?.path ??
    (primaryLast && context?.building && selected?.kind === "page" ? selected.path : undefined);
  const newer =
    newerPath && newerPath !== last?.sourcePath
      ? (playEdition(context?.playVersions, newerPath) ??
        playVersion(context?.playVersions, newerPath))
      : undefined;
  // A checkpoint may belong to an older take. Only label the revision Play
  // will actually open. A manual path or script bypasses the checked page.
  const primaryChecked = !native && !target && !primaryLast ? checked : undefined;
  const versionLabel = (value: string) => gt`Play ${{ version: versionName(value) }}`;
  const lastVersion = playVersion(context?.playVersions, last?.sourcePath, last?.version);
  const lastEdition = playEdition(context?.playVersions, last?.sourcePath);
  const lastLabel = primary
    ? gt`Play game`
    : lastEdition
      ? gt`Play ${{ edition: lastEdition }}`
      : lastVersion
        ? versionLabel(lastVersion)
        : gt`Play last build`;
  const checkedVersion = primaryChecked && number;
  const playLabel = primaryLast
    ? lastLabel
    : primaryChecked && checkedEdition
      ? gt`Play ${{ edition: checkedEdition }}`
      : checkedVersion !== undefined
        ? versionLabel(checkedVersion)
        : gt`Play game`;
  const manual = target?.kind === "page" && selected?.kind === "page" ? selected.path : null;
  const source = manual ?? context?.snapshotPath ?? context?.lastBuild;
  const snapshotPath = source && /(?:^|\/)index\.html$/.test(source) && gamePagePath(source);
  const canSnapshot = !!snapshotPath && copies.available && !busy;
  const canPlay =
    !busy &&
    (!target && primary
      ? canLaunch
      : selected?.kind === "script"
        ? actions.canOperateTerminal
        : primaryLast || (!needsCheck && !!selected));
  const playChecked = useStableCallback((path: string, revision: string) => {
    if (busy || !checked || path !== checked.path || revision !== checked.revision) return;
    if (checked.saved && copies.available) {
      void copies.launch(checked.saved);
      return;
    }
    show({ kind: "page", path });
    if (context?.firstBuild && game) completeFirstBuild(game.environmentId, game.id);
  });
  const play = () => {
    if (!canPlay || !game) return;
    if (!target && primary) return void runVersion(primary);
    if (primaryLast) return playLast?.();
    if (primaryChecked) return playChecked(primaryChecked.path, primaryChecked.revision);
    if (!selected) return;
    show(selected.kind === "script" ? { ...selected, remember: false } : selected);
    if (context?.firstBuild && !checkable) completeFirstBuild(game.environmentId, game.id);
  };
  const studioStamp = version && pageRevision(version);
  useStudioPlayback(
    ref,
    main &&
      versionLookup === "ready" &&
      isServerThread &&
      !native &&
      !target &&
      copies.available &&
      version &&
      selected?.kind === "page" &&
      selected.path === version &&
      studioStamp
      ? { projectId: main.id, workspaceRoot: main.workspaceRoot, path: version, stamp: studioStamp }
      : undefined,
    versionLookup === "pending",
    primaryChecked?.saved
      ? {
          saved: primaryChecked.saved,
          label: checkedLabel ?? gt`Save ${{ number: primaryChecked.saved.number }}`,
        }
      : undefined,
    busy || view ? undefined : copies.launch,
    main &&
      versionLookup === "ready" &&
      isServerThread &&
      web &&
      context?.starter &&
      !target &&
      copies.available
      ? {
          projectId: main.id,
          workspaceRoot: main.workspaceRoot,
          pending: copies.historyPending,
          latest: last,
        }
      : undefined,
    main && versionLookup === "ready" && isServerThread && native && canPlay && !view
      ? { projectId: main.id, workspaceRoot: main.workspaceRoot, open: play }
      : undefined,
  );
  // Freeze the running label and baseline when Play opens. A chat-only
  // recheck or deliberately choosing an older version isn't a new delivery.
  const candidate = !native && !target && (checking ?? checked);
  const known = request?.known;
  const newDelivery =
    candidate &&
    request &&
    view?.kind === "page" &&
    !(
      known?.path === candidate.path &&
      (candidate.fileRevision
        ? known.fileRevision === candidate.fileRevision
        : known.revision === candidate.revision)
    ) &&
    ((copy?.sourcePath ?? view.path) !== candidate.path ||
      request.revision !== pageRevision(candidate.path) ||
      (known?.path === candidate.path && !!candidate.fileRevision && !!known.fileRevision) ||
      (!!copy && copy.kind === "tested"));
  const buildUpdate = !newDelivery
    ? undefined
    : testing
      ? { status: testing }
      : checked && (!checked.saved || checked.saved.number > request.latestAtLaunch)
        ? {
            status: checkedLabel ? gt`${{ version: checkedLabel }} ready` : gt`New build ready`,
            switchTo: () => playChecked(checked.path, checked.revision),
          }
        : undefined;
  const playPage = (path: string) => {
    const local = gamePagePath(path);
    if (local) show({ kind: "page", path: local });
  };
  // Previewing a take never writes a Play preference or changes the design pick.
  // A saved copy of the current page belongs on that page's row, not twice.
  const choices: VersionChoice[] =
    context?.firstBuild && !checked && checkable
      ? []
      : versions
          .filter(({ path }) => !needsCheck || path !== check.path)
          .map(({ path, name }) => {
            const tested = checked?.path === path ? checked : undefined;
            return {
              id: path,
              name: name || gt`Main game`,
              detail:
                tested?.saved?.version ??
                (path === context?.chosenVersion
                  ? gt`Chosen`
                  : path === context?.lastBuild
                    ? gt`Latest`
                    : undefined),
              current: copy
                ? !!copy.commit && copy.commit === tested?.saved?.commit
                : view?.kind === "page" && view.path === path,
              play: () => (tested ? playChecked(path, tested.revision) : playPage(path)),
            };
          });
  const pending = context?.pendingVersion;
  if (pending && !choices.some((item) => item.id === pending.path)) {
    choices.unshift({
      id: "pending:" + pending.path,
      name: pending.name,
      detail: gt`Still building`,
      disabled: true,
      play: () => {},
    });
  }
  const nativeChoices = routes.map((route) => ({
    id: "launch:" + route.id,
    name: route.name,
    detail: [
      !target && route.id === primary?.id
        ? gt`${{ engine: gameEngineName(route.engine) }} · Default`
        : gameEngineName(route.engine),
      elsewhere && gt`Opens on ${{ name: elsewhere }}`,
    ]
      .filter(Boolean)
      .join(" · "),
    current: false,
    disabled: !canLaunch,
    play: () => void runVersion(route),
  }));
  if (native) choices.unshift(...nativeChoices);
  else choices.push(...nativeChoices);
  if (!context?.firstBuild || checked || last) {
    for (const item of saves) {
      if (
        item.commit === checked?.saved?.commit &&
        choices.some((choice) => choice.id === checked.path)
      )
        continue;
      const savedVersion = playVersion(context?.playVersions, item.sourcePath, item.version);
      choices.push({
        id: item.commit,
        name:
          playEdition(context?.playVersions, item.sourcePath) ??
          savedVersion ??
          gt`Save ${{ number: item.number }}`,
        detail:
          savedVersion || playEdition(context?.playVersions, item.sourcePath)
            ? gt`Save ${{ number: item.number }}`
            : undefined,
        current: copy?.commit === item.commit,
        saved: true,
        play: () => void copies.launch(item),
      });
    }
  }
  // A saved page still plays in this window, wherever its files are.
  const launches = native && (selected?.kind === "script" || (!target && !!primary));
  const launched = lastLaunch?.scope === scope ? lastLaunch.route : undefined;
  // Reopen immutable copies by commit. A working tree is eligible only
  // while the exact page revision is still current. Snapshots are ephemeral.
  const saved =
    trial?.commit && copies.available
      ? copies.history.find((item) => item.commit === trial.commit)
      : undefined;
  const replay =
    trial?.scope === scope &&
    !native &&
    !view &&
    !busy &&
    (saved ||
      (trial.revision &&
        !context?.building &&
        gamePagePath(trial.path) &&
        trial.revision === pageRevision(trial.path)))
      ? {
          settings: trial.settings,
          report: trial.report,
          preview: (settings: StudySettings) => {
            if (saved) void copies.launch(saved, settings);
            else show({ kind: "page", path: trial.path }, settings);
          },
        }
      : undefined;
  const expand =
    ref && previewTabId
      ? () => {
          close();
          usePreviewMiniPlayerStore.getState().close(ref);
          setActivePreviewTab(ref, previewTabId);
          const panel = useRightPanelStore.getState();
          panel.openBrowser(ref, previewTabId);
          panel.setMaximized(ref, true);
        }
      : null;

  return (
    <PlayContext
      value={
        game && root && ref
          ? {
              playing: view?.kind === "page",
              isolated: !!copy,
              trial: replay,
              canPlay,
              canSnapshot,
              snapshots,
              versions: choices,
              busy,
              native,
              problems,
              linkUnavailable,
              checkAgain: onLaunchChanged,
              feedbackVersion: launched,
              opening: opening === scope,
              opensOn:
                elsewhere && launches
                  ? {
                      name: elsewhere,
                      opened:
                        !!launched &&
                        launched.id === primary?.id &&
                        launched.stamp === primary.stamp,
                    }
                  : undefined,
              match: !!matchPath && !native,
              unpin: () => pin(undefined),
              snapshot: () => {
                if (canSnapshot && snapshotPath) {
                  recordBuildUsage({ type: "feature_used", game: game.id, feature: "Snapshot" });
                  void copies.launch(snapshotPath);
                }
              },
              playLast,
              playLabel,
              lastLabel,
              checked: !!checked,
              checkable,
              testing:
                !view && !context?.firstBuild
                  ? (testing ?? (newer && gt`${{ version: newer }} is still in progress`))
                  : undefined,
              beginCheck: (path, revision, fileRevision) => {
                const active = { scope, path, revision, fileRevision };
                setProbe(active);
                setVerified(undefined);
                return () => setProbe((current) => (current === active ? undefined : current));
              },
              verified: (path, revision, saved, version, fileRevision) => {
                verifiedGameUsage(game.id, ref.threadId, {
                  path,
                  version,
                  fileRevision,
                  commit: saved?.commit,
                });
                if (saved) copies.remember([saved]);
                setVerified({ scope, path, revision, fileRevision, saved, version });
              },
              playChecked,
              play,
              options,
              playPage,
            }
          : null
      }
    >
      {main && ref && (
        <BoardPin thread={ref} project={main.id} pin={(path) => pin({ scope, path })} />
      )}
      {children}
      {game && root && ref && view ? (
        view.kind === "page" ? (
          <GamePlayStage
            key={
              copy?.id ??
              JSON.stringify([view.path, request?.revision, request?.known?.fileRevision])
            }
            environmentId={game.environmentId}
            usage={request?.usage}
            threadId={!copy && isServerThread ? ref.threadId : null}
            cwd={copy?.cwd ?? root}
            sourcePath={copy?.sourcePath}
            sourceCwd={root}
            sourceThreadId={isServerThread ? ref.threadId : null}
            snapshotLabel={copy?.label}
            trial={request?.settings}
            onLeave={(settings, report) => {
              setTrial(
                settings
                  ? {
                      scope,
                      path: copy?.sourcePath ?? view.path,
                      revision: request?.revision,
                      commit: copy?.commit,
                      settings,
                      report,
                    }
                  : undefined,
              );
            }}
            versions={choices}
            compare={
              context?.onCompare &&
              (() => {
                close();
                context.onCompare?.();
              })
            }
            switching={busy}
            playing={request?.playing}
            buildUpdate={buildUpdate}
            shots={shots}
            matchPath={matchPath}
            onClearMatch={() => pin(undefined)}
            title={game.title}
            path={view.path}
            onDraft={
              context?.onDraft
                ? (prompt, images) => context.onDraft?.(prompt, "play", images) ?? false
                : undefined
            }
            sampleFrames={localBrowserPlay(context?.starter, context?.preferredEngine)}
            close={close}
          />
        ) : (
          <GamePlayOptions
            {...actions}
            onRun={async (script, options) => {
              const usage = requestGameUsage(game.id, ref.threadId, { path: "" }, true);
              let started: boolean;
              try {
                started = await actions.onRun(script, options);
                usage?.finish(started ? "Opened" : "Failed");
              } catch (error) {
                usage?.finish("Failed");
                throw error;
              }
              if (view.kind === "script" && view.route && view.route.action === script.id) {
                if (started) countPlay();
                context?.nativeReview?.launched?.(view.route);
                setLastLaunch({ scope, route: view.route });
              }
              return started;
            }}
            game={game}
            cwd={root}
            target={target}
            setTarget={setTarget}
            script={view.kind === "script" ? view.script : null}
            scripts={
              view.kind === "script" &&
              view.route &&
              (!canLaunch ||
                !routes.some(
                  (route) =>
                    route.id === view.route?.id &&
                    route.action === view.script.id &&
                    route.stamp === view.route.stamp,
                ))
                ? []
                : actions.scripts
            }
            remember={view.kind === "script" && view.remember !== false}
            expand={expand}
            show={show}
            close={close}
          />
        )
      ) : null}
    </PlayContext>
  );
}
