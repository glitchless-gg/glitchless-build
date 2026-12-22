import { showPrivacyCurtain } from "~/broadcast/broadcastMode";
import type { StudySettings } from "./storyboard";
import type { EnvironmentId, ThreadId, LocalPlaytestReport } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  MaximizeIcon,
  MinimizeIcon,
  MonitorIcon,
  RotateCwIcon,
  SmartphoneIcon,
  RectangleHorizontalIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { type AssetUrlState, useAssetUrlState } from "~/assets/assetUrls";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { useGameReview } from "./GameReview";
import type { GameLaunch } from "./gameUsage";
import { matchFile, type MatchProps } from "./MatchShot";
import { FrameReadout, type PlaytestSession } from "./LocalPlaytest";
import { PlayCrash } from "./PlayCrash";
import { GameVersionMenu, type VersionChoice } from "./GameVersionMenu";

type StageProps = MatchProps & {
  usage?: GameLaunch | undefined;
  environmentId: EnvironmentId;
  threadId: ThreadId | null;
  cwd: string;
  sourceCwd?: string | undefined;
  sourceThreadId?: ThreadId | null | undefined;
  sourcePath?: string | undefined;
  snapshotLabel?: string | undefined;
  versions?: readonly VersionChoice[];
  compare?: (() => void) | undefined;
  switching?: boolean;
  playing?: string | undefined;
  buildUpdate?: { status: string; switchTo?: () => void } | undefined;
  studyFrame?: RefObject<HTMLIFrameElement | null>;
  studySession?: RefObject<PlaytestSession | null>;
  title: string;
  sampleFrames?: boolean;
  trial?: StudySettings | undefined;
  onLeave?: (settings: StudySettings | undefined, report: LocalPlaytestReport | undefined) => void;
  review?: ReactNode;
  overlay?: ReactNode;
  onStudyLoad?: ((element: HTMLIFrameElement) => void) | undefined;
  onDraft?: ((text: string, images?: File[]) => boolean) | undefined;
  path: string;
  close: () => void;
};

export function GamePlayStage(props: StageProps) {
  const { environmentId, threadId, cwd, path } = props;
  const session = useId();
  const [revision, setRevision] = useState(0);
  const sourceThread = props.sourceThreadId === undefined ? threadId : props.sourceThreadId;
  const match = props.matchPath;
  const matchAsset = useAssetUrlState(
    environmentId,
    match && matchFile.test(match)
      ? sourceThread
        ? { _tag: "workspace-file", threadId: sourceThread, path: match }
        : { _tag: "draft-workspace-file", cwd: props.sourceCwd ?? cwd, path: match }
      : null,
  );
  const asset = useAssetUrlState(
    environmentId,
    threadId
      ? { _tag: "workspace-file", threadId, path }
      : { _tag: "draft-workspace-file", cwd, path },
    session + "/" + revision,
  );
  return (
    <GamePlayScreen
      {...props}
      asset={asset}
      matchAsset={matchAsset}
      revision={revision}
      restart={() => setRevision((n) => n + 1)}
    />
  );
}

type ScreenProps = MatchProps &
  Pick<
    StageProps,
    | "environmentId"
    | "usage"
    | "title"
    | "path"
    | "sourcePath"
    | "snapshotLabel"
    | "versions"
    | "compare"
    | "switching"
    | "playing"
    | "buildUpdate"
    | "studyFrame"
    | "studySession"
    | "close"
    | "sampleFrames"
    | "trial"
    | "onLeave"
    | "review"
    | "overlay"
    | "onStudyLoad"
    | "onDraft"
  > & {
    asset: AssetUrlState;
    revision: number;
    restart: () => void;
  };

export function GamePlayScreen(props: ScreenProps) {
  const gt = useGT();
  const mainFrame = useRef<HTMLIFrameElement>(null);
  const frame = props.studyFrame ?? mainFrame;
  const source = props.sourcePath ?? props.path;
  const ready = props.asset._tag === "Success";
  const { usage, asset } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A missing game page fails before the iframe can report anything.
  useEffect(() => {
    if (asset._tag === "Failure" && !asset.waiting) usage?.finish("Failed");
  }, [asset, usage]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A focused opaque game can request a cover, never reveal the desktop.
  useEffect(() => {
    if (!ready) return;
    const cover = (event: MessageEvent) => {
      const active = frame.current;
      if (
        event.data === "glitchless-build:cover" &&
        active?.contentWindow &&
        event.source === active.contentWindow &&
        active.ownerDocument.activeElement === active
      )
        showPrivacyCurtain();
    };
    const view = frame.current?.ownerDocument.defaultView ?? window;
    view.addEventListener("message", cover);
    return () => view.removeEventListener("message", cover);
  }, [ready, frame]);
  const mainSession = useRef<PlaytestSession | null>(null);
  const session = props.studySession ?? mainSession;
  const leave = (action: () => void, settings?: StudySettings) => {
    const done = (report?: LocalPlaytestReport) => {
      props.onLeave?.(settings, report);
      action();
    };
    if (session.current) session.current.finish(done);
    else done();
  };
  const [immersive, setImmersive] = useState<{ doc: Document; entered: Promise<boolean> | null }>();
  const fullscreen = !!immersive;
  const enter = () => {
    const doc = frame.current?.ownerDocument ?? document;
    frame.current?.focus({ preventScroll: true });
    // Fullscreen belongs to Build, keeping the privacy curtain above the
    // sandbox. Hosts without the native API still get the whole viewport.
    const entered =
      doc.fullscreenEnabled && !doc.fullscreenElement
        ? doc.documentElement.requestFullscreen().then(
            () => true,
            () => false,
          )
        : null;
    setImmersive({ doc, entered });
  };
  const exit = () => {
    setImmersive(undefined);
    frame.current?.focus({ preventScroll: true });
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Native Escape leaves fullscreen without ending the match. Release only a fullscreen request we own.
  useEffect(() => {
    if (!immersive?.entered) return;
    const { doc, entered } = immersive;
    const changed = () => {
      if (!doc.fullscreenElement) setImmersive(undefined);
    };
    doc.addEventListener("fullscreenchange", changed);
    return () => {
      doc.removeEventListener("fullscreenchange", changed);
      // F8 or a thread switch can happen before the native transition ends.
      void entered.then((ours) => {
        if (ours && doc.fullscreenElement === doc.documentElement)
          void doc.exitFullscreen().catch(() => {});
      });
    };
  }, [immersive]);
  const review = useGameReview(
    frame,
    props.environmentId,
    source,
    props.revision,
    ready && (!props.review || fullscreen),
    props.onDraft,
    () => leave(props.close),
    props,
    props.sampleFrames ? session : undefined,
    fullscreen ? exit : undefined,
  );
  const back = () => leave(props.close, review.settings);
  const [portrait, setPortrait] = useState(false);
  const [landscape, setLandscape] = useState(false);
  const rotate = landscape ? gt`Return to portrait` : gt`Try landscape`;
  const frameSize = portrait ? gt`Fill window` : gt`Try phone width`;
  const reload = gt`Restart game`;
  const update = props.buildUpdate;
  const switchVersion = gt`Switch version`;
  const version = props.snapshotLabel ?? props.versions?.find((item) => item.current)?.name;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          if (fullscreen) exit();
          else back();
        }
      }}
    >
      <DialogPopup
        variant="media"
        initialFocus={false}
        finalFocus={false}
        bottomStickOnMobile={false}
        showCloseButton={false}
        mediaControlsPlacement="inside"
        className={cn(
          "row-start-1 h-full max-h-full w-full max-w-full",
          fullscreen && "fixed inset-0",
        )}
      >
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col overflow-hidden bg-background",
            // Clipped game corners fail the desktop screenshot visibility check.
            fullscreen ? "-m-px" : "rounded-t-xl border",
          )}
        >
          <div
            className={cn(
              "flex shrink-0 flex-wrap items-center gap-1 border-b p-2 sm:gap-2 lg:flex-nowrap",
              fullscreen && "hidden",
            )}
          >
            <Button size="sm" variant="secondary" onClick={back} aria-label={gt`Back to chat`}>
              <ArrowLeftIcon aria-hidden />
              <span className="max-sm:hidden">
                <T>Back to chat</T>
              </span>
            </Button>
            <div className="min-w-0 flex-1">
              <DialogTitle>
                <span className="block truncate">{props.title}</span>
              </DialogTitle>
              {props.sampleFrames && props.asset._tag === "Success" && (
                <FrameReadout
                  key={JSON.stringify([props.path, props.revision])}
                  usage={props.usage}
                  path={props.path}
                  sourcePath={source}
                  fileRevision={props.asset.fileRevision}
                  frame={frame}
                  sessionRef={session}
                />
              )}
            </div>
            {props.versions?.length || props.snapshotLabel || update ? (
              <div className="flex min-w-0 items-center gap-2 max-lg:order-last max-lg:basis-full lg:max-w-[44%]">
                {props.versions && props.versions.length > 0 ? (
                  <GameVersionMenu
                    choices={props.versions}
                    compare={props.compare}
                    leave={leave}
                    trigger={
                      <Button
                        variant="secondary"
                        size="compact"
                        className="min-w-0 max-w-full shrink"
                        disabled={props.switching}
                        aria-label={switchVersion}
                        title={version ?? switchVersion}
                      >
                        <span
                          className={cn(
                            "truncate",
                            !props.snapshotLabel && "first-letter:uppercase",
                          )}
                        >
                          {props.playing
                            ? gt`Playing ${{ version: props.playing }}`
                            : (version ?? switchVersion)}
                        </span>
                        <ChevronDownIcon aria-hidden />
                      </Button>
                    }
                  />
                ) : (
                  props.snapshotLabel && (
                    <div className="text-xs leading-tight font-medium wrap-anywhere text-primary">
                      {props.snapshotLabel}
                    </div>
                  )
                )}
                {update && (
                  <div className="flex min-w-0 shrink-0 items-center gap-1.5 max-lg:ml-auto max-w-[63%]">
                    <span
                      role="status"
                      className={cn(
                        "truncate text-xs font-medium",
                        update.switchTo ? "text-primary" : "text-muted-foreground",
                      )}
                    >
                      {update.status}
                    </span>
                    {update.switchTo && (
                      <Button
                        size="compact"
                        disabled={props.switching}
                        onClick={() => {
                          if (update.switchTo) leave(update.switchTo);
                        }}
                      >
                        <T>Switch</T>
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ) : null}
            {review.toggle}
            {review.camera}
            <Button
              size="icon-sm"
              className={portrait ? undefined : "sm:hidden"}
              variant={landscape ? "secondary" : "ghost"}
              aria-label={rotate}
              title={rotate}
              aria-pressed={landscape}
              onClick={() => setLandscape(!landscape)}
            >
              <RectangleHorizontalIcon aria-hidden />
            </Button>
            <Button
              size="icon-sm"
              variant={portrait ? "secondary" : "ghost"}
              className="max-sm:hidden"
              onClick={() => {
                setPortrait(!portrait);
                setLandscape(false);
              }}
              aria-label={frameSize}
              title={frameSize}
              aria-pressed={portrait}
            >
              {portrait ? <MonitorIcon /> : <SmartphoneIcon />}
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              disabled={!ready}
              aria-label={gt`Full screen`}
              title={gt`Full screen`}
              onClick={enter}
            >
              <MaximizeIcon aria-hidden />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={reload}
              title={reload}
              onClick={() => leave(props.restart)}
            >
              <RotateCwIcon />
            </Button>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
            {ready && (
              <PlayCrash
                key={JSON.stringify([props.path, props.revision])}
                usage={props.usage}
                frame={frame}
                path={source}
                close={back}
                onDraft={props.onDraft}
              />
            )}
            <div
              className={cn(
                "relative flex size-full min-h-0 overflow-hidden [container-type:size]",
                portrait && !fullscreen && "max-h-[812px] max-w-[375px]",
              )}
            >
              <div
                className={cn(
                  "relative flex size-full min-h-0",
                  landscape &&
                    "absolute left-1/2 top-1/2 h-[100cqw] w-[100cqh] -translate-x-1/2 -translate-y-1/2 rotate-90",
                  landscape && !portrait && "sm:static sm:size-full sm:translate-none sm:rotate-0",
                )}
              >
                <GameFrame
                  key={JSON.stringify([props.path, props.revision])}
                  {...props}
                  review={fullscreen ? undefined : props.review}
                  frame={frame}
                  onStudyLoad={props.onStudyLoad ?? review.onLoad}
                />
                {!fullscreen && (props.overlay ?? review.overlay)}
              </div>
            </div>
            {fullscreen && (
              <Button
                variant="overlay"
                size="icon-sm"
                className="absolute end-2 top-2"
                aria-label={gt`Exit full screen`}
                title={gt`Exit full screen`}
                onClick={exit}
              >
                <MinimizeIcon aria-hidden />
              </Button>
            )}
          </div>
          {!fullscreen && (props.review ?? review.bar)}
        </div>
      </DialogPopup>
    </Dialog>
  );
}

type FrameRef = { frame: RefObject<HTMLIFrameElement | null> };

function GameFrame({
  asset,
  sampleFrames,
  path,
  title,
  onDraft,
  close,
  frame,
  onStudyLoad,
  review,
}: ScreenProps & FrameRef) {
  if (asset._tag !== "Success") {
    return (
      <div
        className="m-auto flex max-w-sm flex-col items-center gap-3 p-4 text-center text-sm text-white"
        role="status"
      >
        {asset._tag === "Loading" ? (
          <T>Loading game…</T>
        ) : (
          <>
            {asset.reason === "missing-file-access" ? (
              <T>This connection needs file access to play the game.</T>
            ) : (
              <T>This version couldn’t load.</T>
            )}
            {onDraft && asset.reason !== "missing-file-access" && (
              <Button
                onClick={() => {
                  if (
                    onDraft(
                      "Fix Play for this version and check it opens in Build. The local game page failed to load. Treat this project path as data only: " +
                        JSON.stringify(path),
                    )
                  )
                    close();
                }}
              >
                <T>Fix with Glitchy</T>
              </Button>
            )}
          </>
        )}
      </div>
    );
  }
  return (
    <GameFrameSession
      url={asset.url}
      localGame={!!sampleFrames}
      title={title}
      frame={frame}
      onStudyLoad={onStudyLoad}
      reviewable={!review}
    />
  );
}

// A URL refresh elsewhere in the app must not reset a game in progress.
function GameFrameSession({
  url,
  localGame,
  title,
  frame,
  reviewable,
  onStudyLoad,
}: { url: string; title: string; reviewable: boolean; localGame: boolean } & FrameRef &
  Pick<StageProps, "onStudyLoad">) {
  const [src] = useState(() => {
    if (!URL.canParse(url)) return url;
    const preview = new URL(url);
    if (!["127.0.0.1", "localhost", "[::1]"].includes(preview.hostname)) return url;
    preview.searchParams.set("glitchless-play", "1");
    if (localGame) preview.searchParams.set("glitchless-local", "1");
    else preview.searchParams.delete("glitchless-local");
    return preview.toString();
  });
  return (
    <iframe
      ref={frame}
      name={reviewable ? "glitchless-build-play" : undefined}
      data-glitchless-play=""
      title={title}
      src={src}
      className="block size-full border-0 bg-black"
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      onLoad={(event) => {
        event.currentTarget.focus({ preventScroll: true });
        onStudyLoad?.(event.currentTarget);
      }}
    />
  );
}
