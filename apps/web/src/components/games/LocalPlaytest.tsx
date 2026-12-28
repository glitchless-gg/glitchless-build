import {
  LocalPlaytestMetrics,
  PLAYTEST_TIMELINE_LIMIT,
  LocalPlaytestReport as Report,
} from "@t3tools/contracts";
import {
  feedbackPlaytestNotice,
  playtestKey,
  playtestRun,
  savePlaytest,
  sharePlaytestKey,
  useLastPlaytest,
  type PlaytestRun,
} from "./playtestContext";
import { gameRequests } from "./gameRequests";
import { Checkbox } from "../ui/checkbox";
import * as Schema from "effect/Schema";
import { T, part, plural, useGT } from "gt-react";
import { ActivityIcon, ChevronDownIcon, TriangleAlertIcon } from "lucide-react";
import { use, useEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { recordPanelUse } from "../../buildUsage";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { countPlayTime } from "./wrappedCounts";
import { ComposerBanner } from "../chat/ComposerBanner";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { GameContext } from "./gameContext";
import type { GameLaunch } from "./gameUsage";

const isMetrics = Schema.is(LocalPlaytestMetrics);
const isVersion = Schema.is(Report.fields.version);
const sameReport = Schema.toEquivalence(Report);
type Readout = { fps: number; local: boolean } | "focus" | null | undefined;

export function PlaytestReceipt({
  report,
}: {
  report: Partial<PlaytestRun> & { version?: string };
}) {
  const gt = useGT();
  const name = report.versionName ?? report.versionId;
  const version = report.version === name ? undefined : report.version;
  const run = report.sessionId?.slice(0, 8);
  return (
    <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1 text-xs wrap-anywhere text-muted-foreground">
      {name && (
        <span>
          <bdi>{name}</bdi>
          {(version || run) && " ·"}
        </span>
      )}
      {version && (
        <span>
          <bdi>{version}</bdi>
          {run && " ·"}
        </span>
      )}
      {!name && !version && <T>Version unknown</T>}
      {run && <span>{gt`Run ${{ id: run }}`}</span>}
    </span>
  );
}

export function PlaytestDisclosure({
  game,
  live,
}: {
  game: { environmentId: string; id: string };
  live?: Report | null;
}) {
  const { report, missing } = useLastPlaytest(playtestKey(game));
  const [include, setInclude] = useLocalStorage(sharePlaytestKey(game), true, Schema.Boolean);
  const source = live === undefined ? report : live;
  return (
    <div className="min-w-0 px-2 py-1 text-xs">
      {source ? (
        <>
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox checked={include} onCheckedChange={(value) => setInclude(value === true)} />
            {live ? (
              <T>Include this playtest with my feedback</T>
            ) : (
              <T>Include this game’s last local playtest in chat with the selected model</T>
            )}
          </label>
          <PlaytestReceipt report={source} />
          {!include && (
            <p>
              <T>The agent won’t receive this report.</T>
            </p>
          )}
        </>
      ) : (
        <p role="status" className="text-muted-foreground">
          {live !== undefined ? (
            <T>No sample from this run yet. The agent won’t receive a report.</T>
          ) : missing ? (
            <>
              <PlaytestReceipt report={missing} />{" "}
              <T>No sample saved. The agent won’t receive an earlier run.</T>
            </>
          ) : (
            <T>No local playtest saved for this game on this device.</T>
          )}
        </p>
      )}
    </div>
  );
}

function elapsed(atMs: number | null) {
  if (atMs === null) return "–:––";
  const seconds = Math.floor(atMs / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function Events({ report }: { report: Report }) {
  const gt = useGT();
  const [totals, setTotals] = useState(false);
  const timeline = report.timeline;
  const showTimeline = !totals && !!timeline?.length;
  return (
    <>
      {!!timeline?.length && (
        <div className="mt-3 flex items-center gap-1">
          <Button
            size="xs"
            variant={showTimeline ? "secondary" : "ghost"}
            aria-pressed={showTimeline}
            onClick={() => setTotals(false)}
          >
            <T>Timeline</T>
          </Button>
          <Button
            size="xs"
            variant={!showTimeline ? "secondary" : "ghost"}
            aria-pressed={!showTimeline}
            onClick={() => setTotals(true)}
          >
            <T>Totals</T>
          </Button>
        </div>
      )}
      {report.partial && (
        <p className="mt-1 text-xs text-muted-foreground">
          <T>Partial recording. Some events may be missing.</T>
        </p>
      )}
      {showTimeline ? (
        <ol className="mt-1 min-h-8 max-h-[min(30vh,14rem)] overflow-auto border-t pt-1 text-sm">
          {timeline.map(({ atMs, name, frameMs }, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- Stateless rows represent positions. Repeated events may have identical names and timestamps.
            <li key={index} className="flex items-baseline gap-2 py-1">
              <span className="min-w-10 text-end font-mono text-xs text-muted-foreground">
                {elapsed(atMs)}
              </span>
              <span
                aria-hidden
                className={
                  name === null
                    ? "size-1.5 shrink-0 rounded-full bg-destructive"
                    : "size-1.5 shrink-0 rounded-full bg-primary"
                }
              />
              <span className="wrap-anywhere capitalize">
                {name !== null ? (
                  name.replaceAll("_", " ")
                ) : frameMs ? (
                  gt`Slow frame · ${{ ms: frameMs }} ms`
                ) : (
                  <T>Runtime error</T>
                )}
              </span>
            </li>
          ))}
        </ol>
      ) : report.events.length ? (
        <ul className="mt-2 min-h-6 max-h-[min(30vh,14rem)] overflow-auto border-t pt-1 text-sm">
          {report.events.map(({ name, count }) => (
            <li key={name} className="flex justify-between gap-3 py-1">
              <span className="wrap-anywhere capitalize">{name.replaceAll("_", " ")}</span>
              <strong className="tabular-nums">{count}</strong>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs">
          <T>No gameplay events yet.</T>
        </p>
      )}
    </>
  );
}

function ReportButton({
  report,
  clear,
  close,
  previous,
}: {
  report: Report;
  clear?: () => void;
  close?: (() => void) | undefined;
  previous?: boolean;
}) {
  const context = use(GameContext);
  const draft = context?.onDraft;
  const [open, setOpen] = useState(false);
  // A message may hold an earlier sample of this run. Only claim the actual
  // report was attached if its contents match the saved one.
  const included =
    open &&
    report.sessionId &&
    context?.storyMessages?.some((message) => {
      const attached = message.context?.localPlaytest;
      return (
        message.role === "user" &&
        attached &&
        attached.sessionId === report.sessionId &&
        sameReport(attached, report)
      );
    });
  const gt = useGT();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          clear ? (
            <Button variant="ghost-muted" size="sm-multiline" className="mt-1 w-full" />
          ) : (
            <Button variant="link" size="compact" className="max-w-full" />
          )
        }
        aria-label={
          previous
            ? gt`Earlier local playtest`
            : clear
              ? gt`Last local playtest`
              : gt`View local playtest`
        }
      >
        {clear ? (
          <>
            <ActivityIcon className="size-3.5" />
            <span className="me-auto min-w-0 text-start whitespace-normal">
              {previous ? <T>Earlier playtest</T> : <T>Last playtest</T>}
              <span className="block">
                <PlaytestReceipt report={report} />
              </span>
            </span>
          </>
        ) : (
          <span className="max-sm:hidden">
            <T>Local</T> ·
          </span>
        )}
        <span className="shrink-0 whitespace-nowrap">{gt`${{ fps: report.fps }} FPS`}</span>
        <ChevronDownIcon className="size-3 shrink-0" />
      </PopoverTrigger>
      <PopoverPopup width="md" align="start" className="max-w-[calc(100vw-2rem)]">
        {/* Keep the actions in reach even when Play options opens in a phone drawer. */}
        <div className="flex max-h-[calc(var(--available-height)-2rem)] flex-col overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <PopoverTitle>
              <T>Local playtest</T>
            </PopoverTitle>
            <PlaytestReceipt report={report} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {included ? (
              <T>Included with your message.</T>
            ) : previous ? (
              <T>This earlier run stays on this device. The latest run had no sample.</T>
            ) : clear ? (
              <T>Saved on this device. A new run goes to the agent with your next message.</T>
            ) : (
              <T>Recording locally. Feedback you send from the game can include this run.</T>
            )}{" "}
            <T>Glitchless Cloud sharing is separate.</T>
          </p>
          <div className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-primary/5 p-2 text-center text-xs tabular-nums">
            <span>
              <strong className="block text-base text-primary">{report.fps}</strong>
              <T>FPS</T>
            </span>
            <span>
              <strong className="block text-base">{report.seconds}</strong>
              <T>Seconds</T>
            </span>
            <span>
              <strong className="block text-base">{report.errors ?? "–"}</strong>
              <T>Errors</T>
            </span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{gt`95% of recent frames took ${{ ms: report.p95 }} ms or less.`}</p>
          <Events report={report} />
          {clear && (
            <div className="mt-3 flex flex-wrap justify-between gap-2">
              {draft && !previous && (
                <Button
                  size="xs"
                  onClick={() => {
                    if (draft(gameRequests.lastPlaytest)) {
                      setOpen(false);
                      close?.();
                    }
                  }}
                >
                  <T>Ask Glitchy</T>
                </Button>
              )}
              <Button variant="outline" size="xs" onClick={clear}>
                <T>Clear playtest</T>
              </Button>
            </div>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function LastPlaytest({ storageKey, close }: { storageKey: string; close?: () => void }) {
  const { report, previous, missing, clear } = useLastPlaytest(storageKey);
  if (report) return <ReportButton report={report} clear={clear} close={close} />;
  if (!missing) return null;
  return (
    <div className="min-w-0 px-2 py-1 text-xs">
      <PlaytestReceipt report={missing} />
      <p>
        <T>No sample saved. The agent won’t receive an earlier run.</T>
      </p>
      {previous ? (
        <ReportButton report={previous} previous clear={clear} close={close} />
      ) : (
        <Button size="xs" variant="ghost" onClick={clear}>
          <T>Dismiss</T>
        </Button>
      )}
    </div>
  );
}

/** The game panel mentions a playtest only when it left something to fix. */
export function PlaytestErrors({ storageKey }: { storageKey: string }) {
  const gt = useGT();
  const context = use(GameContext);
  const draft = context?.onDraft;
  const { report } = useLastPlaytest(storageKey);
  const [seen, dismiss] = useLocalStorage(storageKey + ":errors-seen", "", Schema.String);
  const errors = report?.errors;
  if (!report || !errors) return null;
  // Older reports have no run ID. Their counts still tell one from the next.
  const stamp = report.sessionId ?? JSON.stringify([errors, report.seconds, report.fps]);
  if (seen === stamp) return null;
  return (
    <div
      role="status"
      className="mt-2 flex min-w-0 items-center gap-1 rounded-xl bg-warning/10 py-1 ps-3 pe-1 text-sm text-warning-foreground"
    >
      <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />
      <span className="me-auto min-w-0 ps-1 wrap-anywhere">
        {gt`${plural({ errors }, { one: part`${{ errors }} error in your last playtest`, other: part`${{ errors }} errors in your last playtest` })}`}
      </span>
      {draft && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            recordPanelUse(context.game, "Fix it");
            draft(gameRequests.fixPlaytest);
          }}
        >
          <T>Fix it</T>
        </Button>
      )}
      <ComposerBanner.Dismiss aria-label={gt`Dismiss notice`} onClick={() => dismiss(stamp)} />
    </div>
  );
}

export type PlaytestSession = {
  read: () => Report | null;
  subscribe: (notify: () => void) => () => void;
  finish: (leave: (report?: Report) => void) => void;
};

export function LivePlaytestDisclosure({
  session,
  text,
  game,
}: {
  session: RefObject<PlaytestSession | null>;
  text: string;
  game: { environmentId: string; id: string };
}) {
  const report = useSyncExternalStore(
    (notify) => session.current?.subscribe(notify) ?? (() => {}),
    () => session.current?.read() ?? null,
  );
  if (!feedbackPlaytestNotice(text, report)) return null;
  return (
    <div className="basis-full">
      <PlaytestDisclosure game={game} live={report} />
    </div>
  );
}

export function FrameReadout({
  frame,
  sessionRef,
  usage,
  path,
  sourcePath,
  fileRevision,
}: {
  usage?: GameLaunch | undefined;
  path: string;
  sourcePath: string;
  fileRevision?: string | undefined;
  frame: RefObject<HTMLIFrameElement | null>;
  sessionRef: RefObject<PlaytestSession | null>;
}) {
  const gt = useGT();
  const context = use(GameContext);
  const game = context?.game;
  const key = game && playtestKey(game);
  const environmentId = game?.environmentId;
  const gameId = game?.id;
  const [sample, setSample] = useState<Readout>();
  const [report, update] = useState<Report>();
  // Keep the signed asset paired with the frame's original URL across refreshes.
  const [launched] = useState(() => ({
    path,
    fileRevision,
    run: playtestRun(context?.playVersions, sourcePath),
  }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Sample the active opaque frame and save only its final bounded report when the play view closes.
  useEffect(() => {
    const owner = frame.current?.ownerDocument.defaultView ?? window;
    let latest: Report | undefined;
    const countTime = environmentId && gameId && countPlayTime(environmentId, gameId);
    const listeners = new Set<() => void>();
    let focused = false;
    let misses = 0;
    let pending = false;
    let leaving: ((report?: Report) => void) | undefined;
    let deadline: number | undefined;
    const complete = () => {
      owner.clearTimeout(deadline);
      const leave = leaving;
      leaving = undefined;
      leave?.(latest);
    };
    let start: number | undefined;
    const receive = (event: MessageEvent) => {
      const active = frame.current;
      if (!active?.contentWindow || event.source !== active.contentWindow) return;
      const signal = event.data;
      if (signal?.type === "glitchless-build:focus") {
        misses = 0;
        setSample("focus");
        return;
      }
      if (
        signal?.type === "glitchless-build:frames" &&
        Number.isInteger(signal.fps) &&
        signal.fps >= 1 &&
        signal.fps <= 2000 &&
        typeof signal.local === "boolean"
      ) {
        if (
          !signal.local &&
          pending &&
          event.origin === "null" &&
          !active.ownerDocument.hidden &&
          active.ownerDocument.activeElement === active
        )
          usage?.running(launched.fileRevision, "", launched.path);
        misses = 0;
        setSample({ fps: signal.fps, local: signal.local });
        return;
      }
      if (
        signal?.type !== "glitchless-build:local-session" ||
        !pending ||
        event.origin !== "null" ||
        active.ownerDocument.hidden ||
        (!focused && active.ownerDocument.activeElement !== active) ||
        !Array.isArray(signal.events) ||
        signal.events.length > 16 ||
        (signal.timeline !== undefined &&
          (!Array.isArray(signal.timeline) || signal.timeline.length > PLAYTEST_TIMELINE_LIMIT)) ||
        !isMetrics(signal)
      )
        return;
      pending = false;
      misses = 0;
      const now = performance.now();
      if (start === undefined) start = now;
      const version = isVersion(event.data.version) ? event.data.version : "";
      // Never persist the message itself. The game can include arbitrary fields.
      const events: Report["events"] = signal.events;
      const counts = new Map(events.map(({ name, count }) => [name, count] as const));
      const seconds =
        Number.isInteger(event.data.seconds) &&
        event.data.seconds >= 0 &&
        event.data.seconds <= 999999
          ? Number(event.data.seconds)
          : Math.min(999999, Math.round((now - start) / 1000));
      let previous = 0;
      const entries: Report["timeline"] = signal.timeline;
      const timeline = entries?.map(({ name, atMs, frameMs }) => {
        const time = atMs !== null && atMs >= previous && atMs <= seconds * 1000 ? atMs : null;
        if (time !== null) previous = time;
        return { name, atMs: time, ...(name === null && frameMs ? { frameMs } : {}) };
      });
      latest = {
        ...launched.run,
        version,
        seconds,
        ...(timeline ? { timeline } : {}),
        ...(signal.partial ? { partial: true } : {}),
        fps: signal.fps,
        p95: signal.p95,
        errors: signal.errors,
        events: Array.from(counts, ([name, count]) => ({ name, count })),
      };
      update(latest);
      if (countTime) countTime(launched.run.sessionId, seconds);
      for (const notify of listeners) notify();
      if (signal.fps > 0) usage?.running(launched.fileRevision, version, launched.path);
      complete();
    };
    const sampleFrames = () => {
      if (owner.document.hidden || !owner.document.hasFocus()) return;
      if (owner.document.activeElement === frame.current) focused = true;
      misses += 1;
      if (misses > 3) setSample(null);
      pending = true;
      frame.current?.contentWindow?.postMessage("glitchless-build:sample", "*");
    };
    // A loss or win often happens just before Back. Ask once more before
    // unmounting, but a suspended game must never trap the creator in Play.
    const finish: PlaytestSession["finish"] = (leave) => {
      if (leaving) return;
      if (!frame.current?.contentWindow || owner.document.hidden) return leave(latest);
      leaving = leave;
      deadline = owner.setTimeout(complete, 120);
      pending = true;
      frame.current.contentWindow.postMessage("glitchless-build:sample", "*");
    };
    sessionRef.current = {
      read: () => latest ?? null,
      subscribe: (notify) => {
        listeners.add(notify);
        return () => listeners.delete(notify);
      },
      finish,
    };
    const save = () => {
      if (key && (latest || focused)) savePlaytest(key, launched.run, latest);
      if (latest && countTime) countTime(launched.run.sessionId, latest.seconds, true);
    };
    owner.addEventListener("pagehide", save);
    owner.addEventListener("message", receive);
    // An early loss or F8 can move focus out of the game before the first tick.
    const gameFrame = frame.current;
    gameFrame?.addEventListener("load", sampleFrames);
    gameFrame?.addEventListener("focus", sampleFrames);
    const timer = owner.setInterval(sampleFrames, 1000);
    return () => {
      sessionRef.current = null;
      owner.clearTimeout(deadline);
      owner.clearInterval(timer);
      gameFrame?.removeEventListener("load", sampleFrames);
      gameFrame?.removeEventListener("focus", sampleFrames);
      owner.removeEventListener("message", receive);
      owner.removeEventListener("pagehide", save);
      save();
    };
  }, [frame, key, sessionRef, usage, launched, environmentId, gameId]);
  if (report) return <ReportButton report={report} />;
  const text =
    sample === "focus"
      ? gt`Play to measure FPS`
      : sample
        ? sample.local
          ? gt`Local · ${{ fps: sample.fps }} FPS`
          : gt`Intake configured · ${{ fps: sample.fps }} FPS`
        : sample === null
          ? gt`No frame signal`
          : gt`Checking frames…`;
  return (
    <div className="truncate text-2xs tabular-nums text-muted-foreground">
      <span className="max-sm:hidden">
        <T>Glitchless · </T>
      </span>
      {text}
    </div>
  );
}
