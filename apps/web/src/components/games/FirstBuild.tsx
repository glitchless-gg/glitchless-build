import {
  type PlayableCheckpoint,
  type PlayableRequest,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { useCheckpointAccess } from "./useBuildCopies";
import { recordBuildUsage } from "../../buildUsage";
import { gameInterview, gameQuestion } from "@t3tools/shared/gameDirection";
import { GAME_CHECK_TIMEOUT_MS } from "@t3tools/shared/gamePlay";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { FlagIcon, PlayIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";
import { use, useEffect, useEffectEvent, useRef, useState } from "react";
import { useAssetUrlState } from "~/assets/assetUrls";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { ComposerBanner } from "../chat/ComposerBanner";
import { Button } from "../ui/button";
import { GameContext, localBrowserPlay } from "./gameContext";
import { toastManager } from "../ui/toast";
import { useGamePlay } from "./GamePlay";
import { playEdition, playVersion } from "./storyboard";

export function FirstBuildGuide({ question }: { question: boolean }) {
  const context = use(GameContext);
  const play = useGamePlay();
  const ref = context?.threadRef;
  const first = context?.firstBuild;
  const check = first ?? context?.verifyBuild;
  if (!context || !ref || !check || !play || (!first && question)) return null;
  const { path, revision } = check;
  const idea = first?.idea ?? context.game.title;
  const latest = context.storyMessages?.at(-1);
  const interview =
    question ||
    (latest?.role === "assistant" &&
      !latest.streaming &&
      (gameInterview(latest.text) || gameQuestion(latest.text)));
  if (!path)
    return play.playing ? null : (
      <Step
        idea={idea}
        label={
          interview ? (
            <T>Choose a direction</T>
          ) : context.leadBusy || context.helpers?.some((helper) => helper.status === "running") ? (
            <T>Building</T>
          ) : (
            <T>First playable</T>
          )
        }
      />
    );
  if (!play.checkable)
    return first && !play.playing ? (
      <Step
        idea={idea}
        action={
          <Button type="button" size="sm" disabled={!play.canPlay} onClick={play.play}>
            <PlayIcon aria-hidden className="fill-current" />
            {play.playLabel}
          </Button>
        }
      />
    ) : null;
  return (
    <CheckFirstBuild
      key={JSON.stringify([ref.environmentId, ref.threadId, revision, path])}
      initial={!!first}
      projectId={context.game.id}
      idea={idea}
      environmentId={ref.environmentId}
      threadId={ref.threadId}
      revision={revision}
      path={path}
      start={() => play.playChecked(path, revision)}
    />
  );
}

function Step({
  idea,
  label,
  action,
}: {
  idea: string;
  label?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <ComposerBanner.Root detached className="mx-1 mb-1">
      <ComposerBanner.Row>
        <ComposerBanner.Icon>
          <FlagIcon className="text-primary" />
        </ComposerBanner.Icon>
        <ComposerBanner.Content>
          <span className="min-w-0 truncate font-medium">{idea}</span>
        </ComposerBanner.Content>
        <ComposerBanner.Actions>
          {action ?? (
            <span
              role="status"
              className="max-w-40 pe-2 text-sm font-medium wrap-anywhere text-primary"
            >
              {label}
            </span>
          )}
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
    </ComposerBanner.Root>
  );
}

type LoadProblem = NonNullable<Extract<PlayableRequest, { action: "check" }>["reason"]>;
type Recovery = {
  path: string;
  revision: string;
  automatic: boolean;
  report: (reason: LoadProblem | null) => void;
};

function useLoadDismissal(recovery: Recovery | undefined, reason: string) {
  const context = use(GameContext);
  const ref = context?.threadRef;
  const [dismissed, dismiss] = useLocalStorage(
    (reason === "ready" ? "glitchless-build:ready-tip:" : "glitchless-build:load-warning:") +
      JSON.stringify([ref?.environmentId, context?.game.id, ref?.threadId]),
    "",
    Schema.String,
  );
  // Don't store the signed asset URL, diagnostic text or the creator's idea.
  const stamp = JSON.stringify([recovery?.path, recovery?.revision, reason]);
  return { hidden: dismissed === stamp, dismiss: () => dismiss(stamp) };
}

function LoadFailure({
  reason,
  retry,
  recovery,
}: {
  reason: LoadProblem | "stale";
  retry: () => void;
  recovery?: Recovery | undefined;
}) {
  const gt = useGT();
  const context = use(GameContext);
  const send = context?.onSendFeedback;
  const [sending, setSending] = useState(false);
  const { hidden, dismiss } = useLoadDismissal(recovery, reason);
  const automatic = recovery?.automatic === true;
  const again = useEffectEvent(retry);
  const notify = useEffectEvent(() => {
    if (reason !== "stale") recovery?.report(reason);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Retry a fresh asset lease once. Leaving this version cancels the pending check.
  useEffect(() => {
    if (!automatic) {
      notify();
      return;
    }
    const timer = window.setTimeout(() => again(), 900);
    return () => window.clearTimeout(timer);
  }, [automatic]);
  if (automatic) return null;
  const label = {
    asset: gt`A game file failed to load`,
    blocked: gt`Preview blocked a resource`,
    scene: gt`No playable scene appeared`,
    runtime: gt`The game hit a startup error`,
    timeout: gt`The game took too long to start`,
    open: gt`Couldn’t open the build`,
    unknown: gt`Load check failed`,
    stale: gt`Build changed`,
  }[reason];
  // Play stays off until a check passes, so keep the reason and Retry within reach.
  if (hidden)
    return (
      <ComposerBanner.Root detached variant="warning" className="mx-1 mb-1">
        <ComposerBanner.Row>
          <ComposerBanner.Icon>
            <TriangleAlertIcon />
          </ComposerBanner.Icon>
          <ComposerBanner.Content role="status">
            <span className="min-w-0 truncate">
              {reason === "stale" ? label : gt`Load check failed`}
            </span>
          </ComposerBanner.Content>
          <ComposerBanner.Actions>
            <Button type="button" size="compact" variant="ghost" onClick={retry}>
              <RefreshCwIcon aria-hidden />
              <T>Retry</T>
            </Button>
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
      </ComposerBanner.Root>
    );
  const version = playVersion(context?.playVersions, recovery?.path)?.replace(/^v/, "");
  const repair = async () => {
    if (!send || sending) return;
    setSending(true);
    // Never replay a game's error string, its title or a signed link as instructions.
    const take = version ? "browser version " + version : "the current browser version";
    try {
      await send(
        "Investigate the failed local startup check for " +
          take +
          " (" +
          reason +
          "). " +
          "Recheck it muted in Build. If it plays, explain the warning and leave the game intact. Otherwise fix just this version and verify the first action.",
      );
      dismiss();
    } catch {
      toastManager.add({ type: "error", title: gt`Couldn’t send feedback. Try again.` });
    }
    setSending(false);
  };
  return (
    <ComposerBanner.Root detached variant="warning" className="mx-1 mb-1">
      <ComposerBanner.Row layout="wrap-actions" className="gap-y-1">
        <ComposerBanner.Icon>
          <TriangleAlertIcon />
        </ComposerBanner.Icon>
        <ComposerBanner.Content role="status">
          <span className="wrap-anywhere">
            {version && (
              <strong className="font-medium">{gt`Version ${{ number: version }}`} · </strong>
            )}
            <span>{label}</span>
          </span>
        </ComposerBanner.Content>
        <ComposerBanner.Actions>
          <Button type="button" size="compact" disabled={sending} variant="ghost" onClick={retry}>
            <RefreshCwIcon aria-hidden />
            <T>Retry</T>
          </Button>
          {send && reason !== "stale" && (
            <Button
              type="button"
              size="compact"
              disabled={sending}
              variant="outline"
              onClick={() => void repair()}
            >
              <T>Fix with Glitchy</T>
            </Button>
          )}
          <ComposerBanner.Dismiss aria-label={gt`Dismiss`} onClick={dismiss} />
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
    </ComposerBanner.Root>
  );
}

function LoadNotes({
  recovery,
  offline,
  unsaved,
}: {
  recovery: Recovery | undefined;
  offline: boolean;
  unsaved: boolean;
}) {
  const gt = useGT();
  const { hidden, dismiss } = useLoadDismissal(recovery, `loaded-${offline}-${unsaved}`);
  if (hidden) return null;
  return (
    <ComposerBanner.Row className="mt-1 border-t border-border/50 pt-1">
      <ComposerBanner.Content
        role="status"
        className="flex-wrap gap-x-2 text-xs wrap-anywhere text-muted-foreground"
      >
        {unsaved && (
          <span>
            <T>Checkpoint unavailable</T>
          </span>
        )}
        {offline && (
          <span>
            <T>Loaded locally. Online features weren’t checked.</T>
          </span>
        )}
      </ComposerBanner.Content>
      <ComposerBanner.Actions>
        <ComposerBanner.Dismiss aria-label={gt`Dismiss`} onClick={dismiss} />
      </ComposerBanner.Actions>
    </ComposerBanner.Row>
  );
}

function CheckFirstBuild({
  projectId,
  initial,
  idea,
  environmentId,
  threadId,
  revision,
  path,
  start,
}: {
  projectId: ProjectId;
  initial: boolean;
  idea: string;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  revision: string;
  path: string;
  start: () => void;
}) {
  const [attempt, retry] = useState(0);
  const checkpoint = useCheckpointAccess(environmentId);
  const play = useGamePlay();
  const asset = useAssetUrlState(
    environmentId,
    { _tag: "workspace-file", threadId, path },
    revision + "/" + attempt,
  );
  if (asset._tag === "Loading" || asset.waiting)
    return initial ? <Step idea={idea} label={<T>Checking build</T>} /> : null;
  const again = () => retry((n) => n + 1);
  const recovery: Recovery = {
    path,
    // The outer revision also changes on ordinary chat replies. Only edits
    // to the page and its dependencies should resurface a dismissed failure.
    revision: asset._tag === "Success" ? (asset.fileRevision ?? "") : "",
    automatic: attempt === 0,
    report: (reason) => {
      if (reason)
        recordBuildUsage({
          type: "first_blocker",
          game: projectId,
          reason: reason === "asset" ? "Missing asset" : "Load check",
        });
      if (!checkpoint) return;
      void checkpoint({
        environmentId,
        input: { projectId, request: { action: "check", threadId, path, reason } },
      }).catch(() => {});
    },
  };
  if (asset._tag !== "Success")
    return play?.playing ? null : (
      <LoadFailure key={attempt} reason="open" retry={again} recovery={recovery} />
    );
  return (
    <FirstBuildCheck
      key={attempt}
      initial={initial}
      url={asset.url}
      idea={idea}
      start={start}
      retry={again}
      recovery={recovery}
      onChecking={() => play?.beginCheck(path, revision, asset.fileRevision)}
      onVerified={(record, version) =>
        play?.verified(path, revision, record, version, asset.fileRevision)
      }
      save={async (version) => {
        if (!checkpoint || !asset.fileRevision) return null;
        const result = await checkpoint({
          environmentId,
          input: {
            projectId,
            request: {
              action: "save",
              path,
              revision: asset.fileRevision,
              ...(version ? { version } : {}),
            },
          },
        });
        if (result._tag !== "Success" || !result.value) return null;
        return result.value.stale ? "stale" : (result.value.history[0] ?? null);
      }}
    />
  );
}

function checkUrl(url: string, localGame: boolean) {
  if (!URL.canParse(url)) return null;
  const local = new URL(url);
  if (
    !["http:", "https:"].includes(local.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(local.hostname) ||
    local.username ||
    local.password ||
    !/^\/api\/assets\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/index\.html$/.test(local.pathname)
  )
    return null;
  local.searchParams.set("glitchless-play", "probe");
  if (localGame) local.searchParams.set("glitchless-local", "1");
  else local.searchParams.delete("glitchless-local");
  return local.href;
}

export function FirstBuildCheck({
  initial = true,
  onChecking,
  onVerified,
  save,
  url,
  idea,
  start,
  retry,
  recovery,
}: {
  initial?: boolean;
  recovery?: Recovery | undefined;
  onChecking?: () => (() => void) | undefined;
  onVerified?:
    | ((saved: PlayableCheckpoint | null, version: string | undefined) => void)
    | undefined;
  save?: (version: string | undefined) => Promise<PlayableCheckpoint | "stale" | null>;
  url: string;
  idea: string;
  start: () => void;
  retry: () => void;
}) {
  const gt = useGT();
  const play = useGamePlay();
  const playing = play?.playing && !play.isolated;
  const [result, finish] = useState<
    | { controls: string; version: string | undefined; offline: boolean }
    | "asset"
    | "blocked"
    | "scene"
    | "runtime"
    | "timeout"
    | false
  >();
  const [saved, setSaved] = useState<PlayableCheckpoint | "stale" | null>();
  // A checkpoint can finish after a newer handoff, a retry, or a switch of games.
  const mounted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Ignore a late RPC from a disposed load check before updating the parent’s verified revision.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const verified = useEffectEvent(async (controls: string, raw: unknown, offline: boolean) => {
    const version =
      typeof raw === "string" && /^v?\d{1,5}(?:\.\d{1,5}){1,3}$/.test(raw) ? raw : undefined;
    finish({ controls, version, offline });
    const record = save ? await save(version).catch(() => null) : null;
    if (!mounted.current) return;
    if (save) setSaved(record);
    if (record !== "stale") {
      recovery?.report(null);
      onVerified?.(record, version);
    }
  });
  const frame = useRef<HTMLIFrameElement>(null);
  const context = use(GameContext);
  const readyNotice = useLoadDismissal(recovery, "ready");
  const src = checkUrl(url, localBrowserPlay(context?.starter, context?.preferredEngine));
  const reportCheck = useEffectEvent(() => onChecking?.());
  const checking =
    !!src &&
    (result === undefined || (typeof result === "object" && !!save && saved === undefined));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only a mounted probe or its pending checkpoint is testing. A cancelled or failed probe must clear its own status.
  useEffect(() => {
    if (checking) return reportCheck();
  }, [checking]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- An iframe load also fires for 404 pages. Accept the startup channel from this exact nested probe, then dispose the game.
  useEffect(() => {
    const active = frame.current;
    const owner = active?.ownerDocument.defaultView;
    if (!active || !owner || !src || result !== undefined) return;
    let port: MessagePort | undefined;
    const receive = (event: MessageEvent) => {
      if (
        port ||
        event.origin !== "null" ||
        event.data !== "glitchless-build:first-check" ||
        !active.contentWindow ||
        !active.contentWindow.length ||
        !event.source ||
        event.source !== active.contentWindow.frames[0] ||
        !event.ports[0]
      )
        return;
      port = event.ports[0];
      port.onmessage = ({ data }) => {
        const raw = typeof data?.controls === "string" ? data.controls.slice(0, 160).trim() : "";
        const controls =
          /[\p{Cc}\p{Cf}<>{}@]|https?:|[\\/]{2}|(?:password|token|api[_ -]?key|secret|bearer)\b/iu.test(
            raw,
          )
            ? ""
            : raw;
        port?.close();
        if (data?.ready === true) void verified(controls, data.version, data.offline === true);
        else {
          const reason = data?.reason;
          finish(
            reason === "asset" || reason === "blocked" || reason === "scene" || reason === "runtime"
              ? reason
              : false,
          );
        }
      };
    };
    owner.addEventListener("message", receive);
    const deadline = owner.setTimeout(() => finish("timeout"), GAME_CHECK_TIMEOUT_MS);
    active.src = src;
    return () => {
      owner.removeEventListener("message", receive);
      owner.clearTimeout(deadline);
      port?.close();
    };
  }, [src, result]);
  // Keep the muted, sandboxed probe mounted through Play. Only the check
  // result waits for the creator to return to chat.
  if (playing && (!src || result !== undefined)) return null;
  if (typeof result === "string")
    return <LoadFailure reason={result} retry={retry} recovery={recovery} />;
  if (result && save && saved === undefined)
    return <Step idea={idea} label={<T>Saving checkpoint</T>} />;
  if (saved === "stale") return <LoadFailure reason="stale" retry={retry} recovery={recovery} />;
  if (!src || result === false)
    return <LoadFailure reason="unknown" retry={retry} recovery={recovery} />;
  if (result) {
    if (readyNotice.hidden) return null;
    const edition = playEdition(context?.playVersions, recovery?.path ?? saved?.sourcePath);
    const number =
      playVersion(
        context?.playVersions,
        recovery?.path ?? saved?.sourcePath,
        saved?.version ?? result.version,
      )?.replace(/^v/, "") ?? (initial ? 1 : undefined);
    return (
      <ComposerBanner.Root detached variant="success" className="mx-1 mb-1">
        <ComposerBanner.Row layout="wrap-actions" className="gap-y-1 px-1 py-0.5">
          <ComposerBanner.Content className="basis-60" role="status">
            <span className="grid min-w-0 gap-0.5">
              {result.controls && <span className="wrap-anywhere">{result.controls}</span>}
              <span className="text-muted-foreground">
                <T>Press F8 to change something</T>
              </span>
            </span>
          </ComposerBanner.Content>
          <ComposerBanner.Actions>
            <Button type="button" size="sm" onClick={start}>
              <PlayIcon aria-hidden className="fill-current" />
              {edition
                ? gt`Play ${{ edition }}`
                : number
                  ? gt`Play version ${{ number }} · loaded`
                  : gt`Play · loaded`}
            </Button>
            <ComposerBanner.Dismiss
              aria-label={gt`Dismiss play instructions`}
              onClick={readyNotice.dismiss}
            />
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
        {(saved === null || result.offline) && (
          <LoadNotes recovery={recovery} offline={result.offline} unsaved={saved === null} />
        )}
      </ComposerBanner.Root>
    );
  }
  return (
    <>
      {!playing && <Step idea={idea} label={<T>Checking build</T>} />}
      <iframe
        ref={frame}
        title={gt`Checking build`}
        data-first-build-check=""
        aria-hidden
        className="pointer-events-none fixed inset-0 h-dvh w-full max-w-full border-0 opacity-0"
        inert
        tabIndex={-1}
        sandbox="allow-scripts"
        allow="autoplay 'none'"
        referrerPolicy="no-referrer"
      />
    </>
  );
}

export function PlayableHistory({
  environmentId,
  projectId,
  disabled,
  close,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  disabled: boolean;
  close: () => void;
}) {
  const checkpoint = useCheckpointAccess(environmentId);
  const play = useGamePlay();
  const [history, setHistory] = useState<readonly PlayableCheckpoint[]>([]);
  const [busy, working] = useState(false);
  const gt = useGT();
  const load = useEffectEvent(async () => {
    const result = await checkpoint?.({
      environmentId,
      input: { projectId, request: { action: "history" } },
    });
    return result?._tag === "Success" ? (result.value?.history ?? []) : [];
  });
  const allowed = !!checkpoint;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch private refs only while Quest log is open.
  useEffect(() => {
    if (!allowed) return;
    let active = true;
    void load().then((records) => {
      if (active) setHistory(records);
    });
    return () => {
      active = false;
    };
  }, [allowed]);
  if (!play || !checkpoint || !history.length) return null;
  const restore = async (commit: string) => {
    working(true);
    const result = await checkpoint({
      environmentId,
      input: { projectId, request: { action: "restore", commit } },
    });
    working(false);
    if (result._tag === "Success" && result.value?.restored) {
      close();
      play.playPage(result.value.restored);
      return;
    }
    toastManager.add({
      type: "error",
      title: gt`Couldn’t restore this build. The current game is unchanged.`,
    });
  };
  return <PlayableHistoryList history={history} disabled={disabled || busy} restore={restore} />;
}

export function PlayableHistoryList({
  history,
  disabled,
  restore,
}: {
  history: readonly PlayableCheckpoint[];
  disabled: boolean;
  restore: (commit: string) => void;
}) {
  const gt = useGT();
  const context = use(GameContext);
  return (
    <details className="rounded-lg border bg-muted/30 px-3">
      <summary className="cursor-pointer py-2.5 text-sm font-medium focus-visible:outline-ring">
        <T>Playable checkpoints</T>
      </summary>
      <p className="mb-2 text-xs text-muted-foreground">
        <T>Restore opens a separate copy. Your current game stays intact.</T>
      </p>
      <ul className="max-h-64 overflow-y-auto pb-2">
        {history.map((item) => {
          const version =
            playEdition(context?.playVersions, item.sourcePath) ??
            playVersion(context?.playVersions, item.sourcePath, item.version);
          return (
            <li
              key={item.commit}
              className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm"
            >
              <span className="min-w-0 wrap-anywhere">
                {gt`Build ${{ number: item.number }}`}
                {version && " · " + version}
              </span>
              <Button
                type="button"
                disabled={disabled}
                size="xs"
                variant="outline"
                onClick={() => restore(item.commit)}
              >
                <T>Restore copy</T>
              </Button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
