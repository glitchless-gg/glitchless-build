import { useConnectedTools } from "../game-tools/useConnectedTools";
import type { DirectionProposal } from "@t3tools/shared/gameDirection";
import { fetchCover } from "./GameLookProposal";
import { designCoverPaths, saveLook } from "./coverStore";
import { GameBriefBoard } from "./GameBriefBoard";
import { playLaunches } from "./playTarget";
import { latestPlayMapWrite } from "./usedGameTools";
import { GamePlayProvider, type PlayProps } from "./GamePlay";
import { NativeFeedbackWindow, useNativePlaytest } from "./NativePlaytest";
import { useGameSpectator } from "./GameSpectator";
import { CrewEntrance } from "./CrewStudio";
import { isOrchestrationV2WorkActive } from "@t3tools/contracts";
import {
  comparisonTakes,
  playableVersions,
  storyboardConcepts,
  storyboardTakes,
} from "./storyboard";
import { GameStoryboard } from "./GameStoryboard";
import { useAtomValue } from "@effect/atom-react";
import { gameEngineName, gameProfile } from "@t3tools/shared/gameSkills";
import { gameProviders } from "@t3tools/shared/glitchless";
import { useMessages } from "gt-react";
import {
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
  type ContextType,
  type ReactNode,
} from "react";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useProjectEntriesQuery } from "../files/projectFilesQueryState";
import { connectionFor } from "../game-tools/connections";
import { GameContext } from "./gameContext";
import { recordBuildUsage } from "../../buildUsage";
import { CrewReviewProvider } from "./CrewSamples";
import { getFirstIdea, isFirstBuild, subscribeNewGame } from "./newGameStart";

export function GameWorkspace({
  value,
  play,
  revision,
  children,
}: {
  value: ContextType<typeof GameContext>;
  play: Omit<PlayProps, "children">;
  revision?: string | null | undefined;
  children: ReactNode;
}) {
  return value ? (
    <GameBindings value={value} play={play} revision={revision}>
      {children}
    </GameBindings>
  ) : (
    <GameContext value={null}>{children}</GameContext>
  );
}

function GameBindings({
  value,
  play,
  revision,
  children,
}: {
  value: NonNullable<ContextType<typeof GameContext>>;
  play: Omit<PlayProps, "children">;
  revision?: string | null | undefined;
  children: ReactNode;
}) {
  const { environmentId } = value.game;
  const first = useSyncExternalStore(subscribeNewGame, () =>
    isFirstBuild(environmentId, value.game.id),
  );
  const cwd = play.cwd ?? value.game.workspaceRoot;
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [comparing, setComparing] = useState<string | null>(null);
  const [proposal, setProposal] = useState<DirectionProposal>();
  const [boardPage, setBoardPage] = useState<"story" | "art" | "decisions">("story");
  const key = JSON.stringify([environmentId, value.game.id]);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const gateway = useEnvironmentQuery(
    serverEnvironment.mcpGatewayServers({ environmentId, input: {} }),
    useMessages(),
  );
  useConnectedTools(environmentId, settings?.mcpServers, gateway.data);
  const cloud =
    !!settings &&
    connectionFor(gameProviders[0], settings.mcpServers, gateway.data).state === "signed-in";
  // Child writes can finish while the lead is idle. Refresh the gallery
  // when a worker hands off, even if the parent mutation id did not change.
  const direction = settings?.projectSettingsOverrides[value.game.id]?.gameDirection;
  const coverPaths = designCoverPaths(direction);
  const directionVersion = direction?.revision;
  // A slow builder can finish after a different swarm has taken the crew strip.
  const jobs = value.research ?? value.helpers ?? [];
  const handoffs = jobs.filter((t) => t.status === "completed").map((t) => t.id);
  const mapWrite =
    value.leadBusy && value.activity ? latestPlayMapWrite(value.activity) : undefined;
  const { data, refresh, isPending, error, linkUnavailable } = useProjectEntriesQuery(
    environmentId,
    cwd,
    "",
    handoffs.length || coverPaths.length || value.gameRun || mapWrite
      ? JSON.stringify([
          revision,
          handoffs,
          mapWrite?.id,
          directionVersion,
          value.gameRun?.id,
          value.gameRun?.status,
        ])
      : revision,
    undefined,
    undefined,
    coverPaths,
    undefined,
    true,
  );
  const active = jobs.filter((t) => isOrchestrationV2WorkActive(t.status));
  const pages = storyboardTakes(data?.entries ?? []);
  const assetThreadId = play.isServerThread ? (value.threadRef?.threadId ?? null) : null;
  const verifiedCovers = coverPaths
    .filter((path) => data?.designAssets?.includes(path))
    .slice(0, 3);
  const gameRoot = value.game.workspaceRoot;
  const identityReady = !!data && !!direction && !isPending;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cache one verified local thumbnail for the project picker. A separate key preserves manual covers and late reads are discarded.
  useEffect(() => {
    if (!assetThreadId || cwd !== gameRoot || !identityReady) return;
    let current = true;
    const game = { environmentId, workspaceRoot: gameRoot };
    const refreshCover = async () => {
      // A verified path can still be a broken or over-size image.
      for (const path of verifiedCovers) {
        const image = await fetchCover({ environmentId, threadId: assetThreadId }, path).catch(
          () => null,
        );
        if (!current) return;
        if (image) return saveLook([game], { automatic: image });
      }
      // A temporary read failure leaves the last good thumbnail in place.
      if (!coverPaths.length) await saveLook([game], { automatic: null });
    };
    void refreshCover().catch(() => undefined);
    return () => {
      current = false;
    };
  }, [environmentId, gameRoot, cwd, assetThreadId, coverPaths, verifiedCovers, identityReady]);
  const boardKey = JSON.stringify([key, cwd, value.threadRef?.threadId]);
  const nativeReview = useNativePlaytest(
    environmentId,
    value.game.id,
    boardKey,
    assetThreadId &&
      cwd === gameRoot &&
      play.enabled &&
      play.canOperateThread &&
      data?.gameStarter?.status !== "off"
      ? (data?.entries ?? [])
      : [],
    data?.playVersions,
  );
  const detected = gameProfile(
    data?.entries.map((entry) => entry.path),
    data?.truncated,
    data?.gameStarter,
  );
  const spectator = useGameSpectator(
    environmentId,
    key,
    direction,
    active.length,
    {
      thread: value.threadRef?.threadId,
      turns: value.sessionTurns ?? [],
      jobs: value.research ?? [],
      lead:
        value.gameRun?.status === "waiting"
          ? "waiting"
          : value.leadBusy
            ? "working"
            : value.gameRun?.status === "completed"
              ? "done"
              : "idle",
    },
    play.enabled,
  );
  const preferred = direction?.engine?.toLowerCase();
  const selectedEngine =
    preferred === "browser"
      ? "web"
      : preferred === "custom" || preferred === "custom engine"
        ? "other"
        : preferred === "godot" ||
            preferred === "unity" ||
            preferred === "unreal" ||
            preferred === "roblox"
          ? preferred
          : undefined;
  const requested = direction?.design?.version;
  const webPages = playableVersions(
    data?.entries ?? [],
    pages,
    jobs,
    requested,
    data?.gameStarter?.status === "starter",
    data?.playVersions,
  );
  const {
    versions,
    routes,
    primary,
    project,
    labels,
    pending,
    engine: launchEngine,
  } = playLaunches(
    data?.playVersions ?? [],
    webPages,
    jobs,
    play.scripts,
    selectedEngine ?? detected,
    data?.gameStarter?.status === "starter",
    requested,
  );
  const nativeProject = !!primary || ["godot", "unity", "unreal", "roblox"].includes(project);
  const candidate = versions[0]?.path;
  const workers = value.gameRun?.glitchlessCrew?.workers;
  const roster = new Set(
    jobs.flatMap((job) =>
      job.glitchlessFolder &&
      job.status === "completed" &&
      workers?.some((worker) => worker.model === job.model || worker.model === job.executedModel)
        ? [job.glitchlessFolder + "/index.html"]
        : [],
    ),
  );
  const takes = comparisonTakes(
    pages.filter(
      (page) => !active.some((worker) => worker.glitchlessFolder + "/index.html" === page.path),
    ),
    versions,
    data?.playVersions ?? [],
    roster,
    direction?.rounds?.[0]?.options,
  );
  const compare =
    value.onDraft && takes.length
      ? () => {
          setReviewing(null);
          setComparing(boardKey);
        }
      : undefined;
  const chosenVersion =
    (launchEngine === "web" || pending) && !primary
      ? candidate
      : requested === candidate
        ? requested
        : takes.find((t) => t.path === requested)?.path;
  // A work-in-progress can be tried before a handoff. It never earns a loaded badge.
  const inFlight = pages.find(
    (t) =>
      t.path.startsWith("playable-") &&
      active.some((worker) => worker.glitchlessFolder + "/index.html" === t.path),
  );
  const snapshotPath =
    pending && pages.some((page) => page.path === pending.path)
      ? pending.path
      : (chosenVersion ?? inFlight?.path ?? candidate);
  const building =
    !!value.leadBusy ||
    active.some(
      (worker) =>
        worker.glitchlessFolder?.startsWith("playable-") ||
        (worker.glitchlessSharedWriter && !worker.glitchlessRole) ||
        worker.glitchlessRole === "gameplay",
    );
  const concepts = new Set(
    assetThreadId ? storyboardConcepts(data?.entries ?? []).map((e) => e.path) : [],
  );
  const watchingArt =
    assetThreadId &&
    value.studioOpen &&
    active.some(
      (worker) =>
        worker.glitchlessFolder?.startsWith("concept-") && !concepts.has(worker.glitchlessFolder),
    );
  const watch =
    watchingArt ||
    (play.enabled && play.isServerThread && building && (nativeProject ? !primary : !snapshotPath));
  const lookForPage = useEffectEvent(() => {
    if (!isPending && document.visibilityState !== "hidden") refresh();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Discover an early playable or an assigned concept while the creator is watching the crew.
  useEffect(() => {
    if (!watch) return;
    const id = window.setInterval(lookForPage, 6000);
    return () => window.clearInterval(id);
  }, [watch]);
  const engine = data?.gameStarter?.engine;
  const onboarding =
    first &&
    !nativeProject &&
    play.enabled &&
    (!engine || engine === "web" || engine === "undecided");
  const handoff = jobs.findLast(
    (t) =>
      t.status === "completed" &&
      ((t.glitchlessSharedWriter && !t.glitchlessRole) ||
        (candidate && t.glitchlessFolder + "/index.html" === candidate)),
  );
  const entry = candidate === "index.html" ? candidate : candidate?.split("/")[0];
  const route = data?.playVersions?.find((v) => v.path === candidate);
  const mapped = !!mapWrite && mapWrite.runId === value.gameRun?.id && !!route?.preferred;
  const buildRevision = JSON.stringify([
    boardKey,
    revision,
    route?.stamp,
    handoff?.id,
    entry && data?.entries.find((e) => e.path === entry)?.playableModifiedAt,
  ]);
  const writingCandidate = jobs.some(
    (t) =>
      isOrchestrationV2WorkActive(t.status) &&
      ((t.glitchlessSharedWriter && !t.glitchlessRole) ||
        t.glitchlessFolder + "/index.html" === candidate),
  );
  const delivered =
    !isPending &&
    !writingCandidate &&
    (mapped ||
      !!handoff ||
      value.gameRun?.status === "completed" ||
      (!!revision && !value.leadBusy));
  const helpers = chosenVersion
    ? value.helpers?.filter(
        (t) =>
          t.status !== "completed" ||
          !t.glitchlessFolder?.startsWith("playable-") ||
          chosenVersion === t.glitchlessFolder + "/index.html",
      )
    : value.helpers;
  return (
    <GameContext
      value={{
        ...value,
        helpers,
        playVersions: labels,
        playableBuilds: cwd === gameRoot ? [...versions, ...routes] : [],
        pendingVersion: pending,
        chosenVersion,
        building,
        snapshotPath: snapshotPath ?? null,
        firstBuild: onboarding
          ? {
              idea: getFirstIdea(environmentId, value.game.id) ?? value.game.title,
              revision: buildRevision,
              path: delivered && play.isServerThread ? candidate : undefined,
            }
          : undefined,
        verifyBuild:
          !onboarding &&
          !nativeProject &&
          !!data?.gameStarter &&
          (engine === "web" || engine === "undecided") &&
          play.enabled &&
          play.isServerThread &&
          cwd === value.game.workspaceRoot &&
          candidate &&
          delivered &&
          (!value.leadBusy ||
            mapped ||
            !!handoff?.glitchlessFolder ||
            (!!handoff && handoff.runId === value.gameRun?.id))
            ? { path: candidate, revision: buildRevision }
            : undefined,
        lastBuild: onboarding || nativeProject ? undefined : candidate,
        project,
        starter: data?.gameStarter,
        cloud,
        directionVersion,
        historian: comparing === boardKey ? undefined : direction?.historian,
        spectator,
        quest: direction?.quest,
        nativeReview,
        preferredEngine: launchEngine ? gameEngineName(launchEngine) : direction?.engine,
        designTitle: direction?.design?.title ?? direction?.storyboard?.title,
        onStoryboard: () => {
          recordBuildUsage({ type: "feature_used", game: value.game.id, feature: "Game design" });
          refresh();
          setBoardPage("story");
          setProposal(undefined);
          setReviewing(boardKey);
        },
        onAssets: () => {
          recordBuildUsage({ type: "feature_used", game: value.game.id, feature: "Assets" });
          refresh();
          setBoardPage("art");
          setProposal(undefined);
          setReviewing(boardKey);
        },
        onQuestLog: () => {
          recordBuildUsage({ type: "feature_used", game: value.game.id, feature: "Quest log" });
          setBoardPage("decisions");
          setProposal(undefined);
          setReviewing(boardKey);
        },
        onReview: (item) => {
          refresh();
          setBoardPage("decisions");
          setProposal(item);
          setReviewing(boardKey);
        },
        onCompare: onboarding && !delivered ? undefined : compare,
      }}
    >
      <NativeFeedbackWindow />
      <CrewEntrance
        key={boardKey}
        runId={active.at(-1)?.runId ?? undefined}
        active={active.length}
        cooking={active.some(
          (t) =>
            t.glitchlessWriterBase === undefined &&
            (t.glitchlessSharedWriter || !!t.glitchlessFolder),
        )}
        hypercook={active.some((t) => !!t.runId && !!value.hypercookTurns?.has(t.runId))}
      />
      <GamePlayProvider
        {...play}
        versions={versions}
        versionLookup={isPending ? "pending" : error || !data ? "failed" : "ready"}
        routes={routes}
        primary={primary}
        onLaunchChanged={refresh}
        problems={data?.playProblems}
        linkUnavailable={linkUnavailable}
      >
        <CrewReviewProvider concepts={concepts}>{children}</CrewReviewProvider>
        {reviewing === boardKey && (
          <GameBriefBoard
            key={boardKey}
            threadId={assetThreadId}
            entries={data?.entries ?? []}
            cwd={cwd}
            revision={revision}
            saved={settings?.projectSettingsOverrides[value.game.id]?.gameDirection}
            takes={takes}
            proposal={proposal}
            initialPage={boardPage}
            close={() => setReviewing(null)}
          />
        )}
        {comparing === boardKey && value.onDraft && takes.length > 0 && (
          <GameStoryboard
            key={boardKey}
            takes={takes}
            source={{
              environmentId,
              cwd,
              threadId: assetThreadId,
              revision,
            }}
            insert={(prompt) => value.onDraft?.(prompt, "play") ?? false}
            close={() => setComparing(null)}
          />
        )}
      </GamePlayProvider>
    </GameContext>
  );
}
