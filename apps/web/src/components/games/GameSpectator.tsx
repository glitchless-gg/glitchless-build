import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  GameDirection,
  GameQuest,
  SpectatorCheer,
  SpectatorDisplay,
  SpectatorCommand,
  SpectatorSource,
} from "@t3tools/contracts";
import { SpectatorCorner } from "@t3tools/contracts";
import { sameQuest } from "@t3tools/shared/gameDirection";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  CopyIcon,
  FlameIcon,
  Gamepad2Icon,
  MessageCircleHeartIcon,
  RadioIcon,
  SquareIcon,
} from "lucide-react";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { randomUUID } from "../../lib/utils";
import { ensureLocalApi } from "../../localApi";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { toastManager } from "../ui/toast";
import { sessionStats, spectatorCrew, type SessionActivity } from "./spectatorStats";
import { onCrewThemeChange, useCrewTheme, useStudioPreference } from "./crewThemes";

const preference = "glitchless-build:spectator-corner";
export function useSpectatorCorner() {
  const [corner, set] = useState<SpectatorCorner>(() => {
    try {
      const saved = localStorage.getItem(preference);
      return SpectatorCorner.literals.find((c) => c === saved) ?? "tl";
    } catch {
      return "tl";
    }
  });
  const setCorner = (value: SpectatorCorner) => {
    set(value);
    try {
      localStorage.setItem(preference, value);
    } catch {
      /* This window still keeps its selection. */
    }
  };
  return { corner, setCorner };
}

type Session = {
  environmentId: EnvironmentId;
  project: string;
  session: string;
  quest: GameQuest | undefined;
  follow: boolean;
  desks: boolean;
  sharedTheme?: string | undefined;
  startedAt: number;
  // undefined means off. A draft (null) may share its timer without ever
  // opting a later chat into broadcasting its usage.
  statsThread: string | null | undefined;
  cheer: number;
  cheerKind: SpectatorCheer;
  source?: SpectatorSource;
};

type GameFrame = Pick<
  SpectatorDisplay,
  "active" | "quest" | "crew" | "stats" | "showStats" | "theme" | "showTheme"
>;
type LocalSource = {
  environmentId: EnvironmentId | null;
  control: (id: EnvironmentId, input: SpectatorCommand) => Promise<SpectatorSource | null>;
};
type Channel = LocalSource & {
  live: Session | undefined;
  setLive: Dispatch<SetStateAction<Session | undefined>>;
  readFrame: () => GameFrame | undefined;
  updateFrame: (read: (() => GameFrame) | null, snapshot: string | null) => void;
} & ReturnType<typeof useSpectatorCorner>;
const SpectatorChannel = createContext<Channel | null>(null);

// The window owns the private OBS link. A keyed chat may disappear entirely
// between games, or be replaced as a draft becomes a real thread.
export function SpectatorProvider({ children }: { children: ReactNode }) {
  const primary = useAtomValue(primaryEnvironmentIdAtom);
  const permitted = useAtomValue(projectEnvironment.spectator.permissionAtom(primary));
  const local =
    !!window.desktopBridge || ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const send = useAtomCommand(projectEnvironment.spectator, { reportFailure: false });
  return (
    <SpectatorSession
      environmentId={permitted && local ? primary : null}
      control={async (environmentId, input) => {
        const result = await send({ environmentId, input });
        return result._tag === "Success" ? result.value : null;
      }}
    >
      {children}
    </SpectatorSession>
  );
}

export function SpectatorSession({
  children,
  environmentId,
  control,
}: LocalSource & { children: ReactNode }) {
  const [live, setLive] = useState<Session>();
  const [snapshot, changed] = useState<string | null>(null);
  const frame = useRef<(() => GameFrame) | null>(null);
  const placement = useSpectatorCorner();
  const updateFrame = useStableCallback((read: (() => GameFrame) | null, key: string | null) => {
    frame.current = read;
    changed(key);
  });
  const readFrame = () => frame.current?.();
  return (
    <SpectatorChannel
      value={{ live, setLive, readFrame, updateFrame, environmentId, control, ...placement }}
    >
      {children}
      {live && <SpectatorPublisher key={live.session} live={live} snapshot={snapshot} />}
    </SpectatorChannel>
  );
}

function SpectatorPublisher({ live, snapshot }: { live: Session; snapshot: string | null }) {
  const gt = useGT();
  const { environmentId, session } = live;
  const { setLive, readFrame, corner, control, environmentId: localId } = use(SpectatorChannel)!;
  const enabled = environmentId === localId;
  const publish = useEffectEvent(async (open: boolean) => {
    if (!enabled) return;
    const game = readFrame();
    const input = {
      session,
      open,
      display: {
        ...(game ?? { quest: null, active: 0 }),
        corner,
        ...(game && live.desks ? { desks: true } : {}),
        cheer: live.cheer,
        cheerKind: live.cheerKind,
        labels: {
          start: gt`New quest`,
          done: gt`Quest complete`,
          swarm: gt`Swarm launched`,
          cook: gt`Let’s cook!`,
          chat: gt`Chat’s idea!`,
          play: gt`Playtest time!`,
          crew: gt`Crew`,
        },
      },
    };
    const source = await control(environmentId, input);
    if (!source) {
      setLive((s) => (s?.session === session ? undefined : s));
      toastManager.add({
        type: "error",
        title: gt`Spectator view is unavailable. Check for another active view.`,
      });
    } else {
      setLive((s) => (s?.session === session && !s.source ? { ...s, source } : s));
    }
  });
  const release = useEffectEvent(() => {
    void control(environmentId, { session, open: false, display: null });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- End the lease on stop, loss of authority or window exit, never on a chat remount.
  useEffect(() => {
    if (!enabled) {
      setLive((s) => (s?.session === session ? undefined : s));
      return;
    }
    const start = window.setTimeout(() => void publish(true), 0);
    const interval = window.setInterval(() => void publish(false), 4500);
    const unsubscribe = onCrewThemeChange(() => {
      setLive((s) =>
        s?.session === session && s.sharedTheme ? { ...s, sharedTheme: undefined } : s,
      );
    });
    return () => {
      window.clearTimeout(start);
      window.clearInterval(interval);
      unsubscribe();
      release();
    };
  }, [enabled, session, setLive]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Coalesce adjacent crew changes into a single update to the OBS origin.
  useEffect(() => {
    if (!live.source) return;
    const timer = window.setTimeout(() => void publish(false), snapshot === null ? 0 : 90);
    return () => window.clearTimeout(timer);
  }, [snapshot, live]);
  if (snapshot !== null || !live.source) return null;
  return (
    <div className="fixed right-3 bottom-3 z-50">
      <Button size="sm" type="button" variant="outline" onClick={() => setLive(undefined)}>
        <RadioIcon />
        <T>Stop sharing</T>
      </Button>
    </div>
  );
}

export function useGameSpectator(
  environmentId: EnvironmentId,
  project: string,
  direction: GameDirection | undefined,
  active: number,
  activity: SessionActivity,
  main = true,
) {
  const gt = useGT();
  const channel = use(SpectatorChannel);
  const enabled = main && channel?.environmentId === environmentId;
  const live = channel?.live;
  const session = live?.session;
  const setSession = channel?.setLive;
  const current =
    enabled && live?.environmentId === environmentId && live.project === project ? live : undefined;
  const theme = useCrewTheme();
  const preference = useStudioPreference();
  const themeKey = theme ? JSON.stringify(theme) : undefined;
  const quest = direction?.quest;
  const sharedTheme = theme && current?.sharedTheme === themeKey ? theme : null;
  const stats =
    current?.statsThread !== undefined && current.statsThread === (activity.thread ?? null);
  const pinned = current?.quest;
  const shared = current?.follow
    ? quest
    : pinned
      ? ([quest, ...(direction?.history ?? []).map((h) => h.quest)].find(
          (q) => q?.phase === pinned.phase && q.objective === pinned.objective,
        ) ?? pinned)
      : undefined;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A new game inherits the link and desk layout only. Never reuse its predecessor's consents.
  useLayoutEffect(() => {
    if (!main || !session || !setSession) return;
    setSession((s) => {
      if (s?.session !== session) return s;
      if (!enabled || s.environmentId !== environmentId) return undefined;
      if (s.project === project) return s;
      return {
        ...s,
        project,
        quest: undefined,
        follow: false,
        sharedTheme: undefined,
        statsThread: undefined,
      };
    });
  }, [main, session, setSession, project, environmentId, enabled]);

  const updateFrame = channel?.updateFrame;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Publish only the foreground game's committed frame. Read counters at heartbeat time.
  useLayoutEffect(() => {
    if (!current || !updateFrame) return;
    updateFrame(
      () => {
        const now = Date.now();
        const totals = stats ? sessionStats(activity, current.startedAt, now) : null;
        const appearance = sharedTheme && {
          accent: sharedTheme.accent,
          effect: preference === "quiet" ? preference : sharedTheme.effect,
          calls: sharedTheme.calls,
          lines: sharedTheme.lines,
          ...(sharedTheme.mascot ? { mascot: sharedTheme.mascot } : {}),
          ...(sharedTheme.tag ? { tag: sharedTheme.tag } : {}),
        };
        return {
          quest: shared ?? null,
          active,
          ...(appearance ? { showTheme: true, theme: appearance } : {}),
          ...(current.desks
            ? { crew: spectatorCrew(activity, Math.max(current.startedAt, now - 4600)) }
            : {}),
          ...(totals
            ? {
                showStats: true,
                stats: {
                  ...totals,
                  buildLabel: totals.builds === 1 ? gt`build` : gt`builds`,
                  tokenLabel: gt`tokens`,
                },
              }
            : {}),
        };
      },
      JSON.stringify([
        channel?.corner,
        project,
        active,
        current.desks && spectatorCrew(activity, current.startedAt),
        sharedTheme,
        sharedTheme && preference,
        stats,
        shared,
      ]),
    );
  });
  const attached = !!current;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the link alive with a neutral frame while there is no game attached.
  useLayoutEffect(() => {
    if (!attached || !updateFrame) return;
    return () => {
      updateFrame(null, null);
    };
  }, [attached, updateFrame]);
  if (!enabled) return null;
  const { corner, setCorner, setLive } = channel;
  const stop = () => setLive(undefined);
  const url = current?.source
    ? "http://127.0.0.1:" + current.source.port + "/" + current.source.id + "/"
    : null;
  return {
    url,
    live: !!current,
    follow: current?.follow ?? false,
    desks: current?.desks ?? false,
    ...(theme
      ? {
          themeOption: {
            name: theme.name,
            checked: !!sharedTheme,
            change: (on: boolean) =>
              setLive((s) => (s ? { ...s, sharedTheme: on ? themeKey : undefined } : s)),
          },
        }
      : {}),
    corner,
    setCorner,
    stats,
    shared,
    clearHud: () =>
      setLive((s) =>
        s ? { ...s, quest: undefined, follow: false, desks: false, statsThread: undefined } : s,
      ),
    pending: !!quest && ((!pinned && !current?.follow) || !sameQuest(quest, shared)),
    stop,
    start: () =>
      setLive({
        environmentId,
        project,
        session: randomUUID(),
        quest: undefined,
        follow: false,
        desks: false,
        cheer: 0,
        cheerKind: "cook",
        startedAt: Date.now(),
        statsThread: undefined,
      }),
    setStats: (checked: boolean) =>
      setLive((s) =>
        s ? { ...s, statsThread: checked ? (activity.thread ?? null) : undefined } : s,
      ),
    setDesks: (desks: boolean) => setLive((s) => (s ? { ...s, desks } : s)),
    show: () => setLive((s) => (s ? { ...s, quest } : s)),
    hideQuest: () => setLive((s) => (s ? { ...s, quest: undefined, follow: false } : s)),
    setFollow: (follow: boolean) => setLive((s) => (s ? { ...s, quest: undefined, follow } : s)),
    celebrate: (cheerKind: SpectatorCheer) =>
      setLive((s) => (s ? { ...s, cheerKind, cheer: s.cheer + 1 } : s)),
  };
}
export type Spectator = NonNullable<ReturnType<typeof useGameSpectator>>;

/** Keep live reactions one tap away without exposing the private source URL. */
export function SpectatorReactions({ view }: { view: Spectator }) {
  if (!view.live) return null;
  const { url } = view;
  return (
    <div className="mx-1 mb-2 flex flex-wrap gap-1.5">
      <Button
        type="button"
        size="xs"
        className="grow"
        disabled={!url}
        onClick={() => view.celebrate("cook")}
      >
        <FlameIcon />
        <T>Let’s cook!</T>
      </Button>
      <Button
        type="button"
        size="xs"
        className="grow"
        variant="outline"
        disabled={!url}
        onClick={() => view.celebrate("chat")}
      >
        <MessageCircleHeartIcon />
        <T>Chat’s idea!</T>
      </Button>
      <Button
        type="button"
        size="xs"
        className="grow"
        variant="outline"
        disabled={!url}
        onClick={() => view.celebrate("play")}
      >
        <Gamepad2Icon />
        <T>Playtest time!</T>
      </Button>
      {(view.shared || view.follow || view.desks || view.stats) && (
        <Button type="button" size="xs" className="grow" variant="outline" onClick={view.clearHud}>
          <T>Reactions only</T>
        </Button>
      )}
    </div>
  );
}

export function SpectatorControls({ view }: { view: Spectator }) {
  const gt = useGT();
  const [copied, setCopied] = useState<string>();
  const { url } = view;
  const cornerNames = {
    tl: gt`Top left`,
    tr: gt`Top right`,
    bl: gt`Bottom left`,
    br: gt`Bottom right`,
  };
  return (
    <section className="grid min-w-0 gap-2.5 rounded-xl border bg-muted/20 p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <RadioIcon className={view.live ? "size-4 text-primary" : "size-4 text-muted-foreground"} />
        <h3 className="me-auto font-medium">
          <T>Spectator view</T>
        </h3>
        {view.live ? (
          <Button type="button" size="sm" variant="outline" onClick={view.stop}>
            <SquareIcon />
            <T>Stop sharing</T>
          </Button>
        ) : (
          <Button type="button" size="sm" variant="outline" onClick={view.start}>
            <T>Start overlay</T>
          </Button>
        )}
      </div>
      {!view.live ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          <T>Flash reactions in OBS. The screen stays clear between bursts unless you add a HUD.</T>
        </p>
      ) : (
        <>
          <p className="text-xs leading-relaxed text-muted-foreground">
            <T>
              Add this link to OBS at 1920 × 1080. It works across games until you stop sharing or
              restart Build.
            </T>
          </p>
          <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-background p-1.5">
            <input
              className="min-w-0 flex-1 px-1.5 font-mono text-xs"
              readOnly
              aria-label={gt`Spectator view`}
              value={url ? new URL(url).host + "/••••" : ""}
              onFocus={(e) => e.currentTarget.select()}
              onCopy={(e) => {
                // Keep the session key off a captured screen, including when
                // a browser blocks clipboard access and the creator uses ⌘C.
                if (!url) return;
                e.preventDefault();
                e.clipboardData.setData("text/plain", url);
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!url}
              onClick={async () => {
                if (!url) return;
                try {
                  await navigator.clipboard.writeText(url);
                  setCopied(url);
                } catch {
                  toastManager.add({
                    type: "error",
                    title: gt`Select and copy the link manually.`,
                  });
                }
              }}
            >
              {copied === url ? <CheckIcon /> : <CopyIcon />}
              <T>Copy link</T>
            </Button>
          </div>
          {(view.pending || view.shared) && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {view.shared && (
                <span className="min-w-0 flex-1 wrap-anywhere text-muted-foreground">
                  {view.shared.phase} · {view.shared.objective}
                </span>
              )}
              {view.pending && (
                <Button type="button" size="sm" onClick={view.show}>
                  <T>Show current quest</T>
                </Button>
              )}
              {view.shared && (
                <Button type="button" variant="outline" size="sm" onClick={view.hideQuest}>
                  <T>Hide quest</T>
                </Button>
              )}
            </div>
          )}
          {view.shared || view.follow || view.desks || view.stats ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="me-auto text-xs font-medium">
                <T>HUD corner</T>
              </span>
              <div role="group" aria-label={gt`HUD corner`} className="flex gap-1">
                {SpectatorCorner.literals.map((c) => (
                  <Button
                    type="button"
                    size="sm"
                    key={c}
                    aria-label={cornerNames[c]}
                    aria-pressed={view.corner === c}
                    variant={view.corner === c ? "default" : "outline"}
                    className="min-w-8"
                    onClick={() => view.setCorner(c)}
                  >
                    {c.toUpperCase()}
                  </Button>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs font-medium text-primary">
              <T>Reactions only</T>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <div className="me-auto grid min-w-0 gap-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox
                  checked={view.follow}
                  onCheckedChange={(v) => view.setFollow(v === true)}
                />
                <T>Share new quests automatically</T>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox checked={view.desks} onCheckedChange={(v) => view.setDesks(v === true)} />
                <T>Show animated crew desks</T>
              </label>
              {view.themeOption && (
                <label className="flex cursor-pointer items-center gap-2 text-xs wrap-anywhere">
                  <Checkbox
                    checked={view.themeOption.checked}
                    onCheckedChange={(v) => view.themeOption?.change(v === true)}
                  />
                  {gt`Share ${{ name: view.themeOption.name }} bots and captions with OBS`}
                </label>
              )}
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <Checkbox checked={view.stats} onCheckedChange={(v) => view.setStats(v === true)} />
                <T>Show session stats (time, tokens &amp; est. cost)</T>
              </label>
              {view.stats && (
                <p className="text-xs text-muted-foreground">
                  <T>
                    Reported activity in this chat since the overlay started. Cost appears only when
                    pricing is available.
                  </T>
                </p>
              )}
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!url}
              onClick={() => {
                if (url) void ensureLocalApi().shell.openExternal(url);
              }}
            >
              <ArrowUpRightIcon />
              <T>Preview</T>
            </Button>
          </div>
        </>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        <T>Pair with Glitchless Stream to run public playtests on itch.io or OpenGame.</T>
      </p>
    </section>
  );
}
