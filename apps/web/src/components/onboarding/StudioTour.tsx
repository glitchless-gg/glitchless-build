import { useNavigate, useRouter } from "@tanstack/react-router";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, NodeId, ProjectId, RunId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, ArrowRightIcon, PlugIcon, PlusIcon, UsersRoundIcon } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { openCommandPalette } from "../../commandPaletteBus";
import { isElectron } from "../../env";
import { observeResize } from "../../lib/observeResize";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { sampleWorkspace } from "../games/coverStore";
import { GameContext } from "../games/gameContext";
import type { StudioGame, StudioItem } from "../games/gameActivity";
import { PlayContext } from "../games/GamePlay";
import { GameRail, RailTools } from "../games/GameRail";
import { StudioView } from "../games/StudioView";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle } from "../ui/popover";
import { usePortalContainer } from "../ui/portal-container";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";

const none = () => {};
const sampleId = ProjectId.make("glitchless-tour");
const sampleRun = RunId.make("glitchless-tour");

function useSampleGame(): EnvironmentProject {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId() ?? EnvironmentId.make("glitchless-tour");
  return {
    id: sampleId,
    environmentId,
    title: gt`${{ game: "Neon Rush" }} (sample)`,
    workspaceRoot: sampleWorkspace,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

function sampleCard(game: EnvironmentProject): StudioGame {
  return {
    game: {
      ...game,
      projectKey: "glitchless-tour",
      displayName: game.title,
      groupedProjectCount: 1,
      environmentPresence: "local-only",
      allRemoteMembersAreDesktopLocal: false,
      allRemoteMembersAreWsl: false,
      memberProjects: [],
      memberProjectRefs: [],
      remoteEnvironmentLabels: [],
      pinned: false,
      archived: false,
    },
    thread: undefined,
    status: "working",
    helpers: 3,
    cooking: true,
  };
}

const samplePlay: NonNullable<ComponentProps<typeof PlayContext>["value"]> = {
  trial: undefined,
  playing: false,
  isolated: false,
  canPlay: true,
  canSnapshot: true,
  snapshots: true,
  busy: false,
  versions: [
    { id: "v2", name: "v2", play: none },
    { id: "v1", name: "v1", play: none },
  ],
  match: false,
  unpin: none,
  snapshot: none,
  playLabel: "",
  lastLabel: "",
  checked: true,
  checkable: true,
  testing: undefined,
  beginCheck: () => none,
  verified: none,
  playChecked: none,
  play: none,
  playPage: none,
  options: none,
  native: false,
  feedbackVersion: undefined,
  opening: false,
};

/** The live side panel around made-up work. It is inert, so nothing here can open or start. */
function SampleGame({ game }: { readonly game: EnvironmentProject }) {
  const gt = useGT();
  const helper = (role: "gameplay" | "artist" | "references", title: string, progress: string) => ({
    id: NodeId.make("tour-" + role),
    glitchlessRole: role,
    status: "running" as const,
    title,
    progress,
    runId: sampleRun,
    origin: "app_owned" as const,
    model: null,
    completedAt: null,
  });
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        <span className="truncate text-sm font-medium">{game.title}</span>
      </WorkspacePageHeader>
      <div className="@container/tour min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
        <div className="mx-auto flex max-w-6xl items-start gap-6 px-4 pt-2 pb-8">
          <div className="flex min-w-0 flex-1 flex-col gap-5 pt-6 text-base leading-relaxed @max-2xl/tour:hidden">
            <p className="max-w-[80%] self-end rounded-2xl bg-primary/10 px-4 py-2.5">
              <T>A neon racing game where drifting charges a boost.</T>
            </p>
            <p>
              <T>Version 2 is ready to play. Three helpers are working on the next one.</T>
            </p>
          </div>
          <div className="mx-auto w-full max-w-80 shrink-0 rounded-2xl border bg-card pb-3">
            <GameContext
              value={{
                game,
                threadRef: null,
                project: "web",
                starter: { engine: "web", status: "starter" },
                leadBusy: true,
                gameRun: { id: sampleRun, status: "running" },
                helpers: [
                  helper("gameplay", gt`Handling`, gt`Tuning the drift boost`),
                  helper("artist", gt`Art`, gt`Painting the city lights`),
                  helper("references", gt`Night streets`, gt`Collecting photos of neon signs`),
                ],
                crewModels: (
                  <Button size="sm" variant="ghost">
                    <UsersRoundIcon aria-hidden className="text-primary" />
                    <T>Worker models</T>
                  </Button>
                ),
                onStoryboard: none,
                onQuestLog: none,
              }}
            >
              <PlayContext value={{ ...samplePlay, playLabel: gt`Play ${{ version: "v2" }}` }}>
                <GameRail compact />
                <RailTools drawer>{null}</RailTools>
              </PlayContext>
            </GameContext>
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}

const stops = ["studio", "cooking", "crew", "play", "tools", "add"] as const;

/** Points at the real Studio page and side panel, using one sample game and any games already here. */
export function StudioTour({
  from,
  games,
  queue,
}: {
  readonly from: "app" | "welcome";
  readonly games: readonly StudioGame[];
  readonly queue: readonly StudioItem[];
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { history } = useRouter();
  const portal = usePortalContainer();
  const [step, setStep] = useState(0);
  const ring = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const game = useSampleGame();
  const stop = stops[step]!;
  const inGame = stop === "crew" || stop === "play" || stop === "tools";
  const last = step === stops.length - 1;
  const text = {
    studio: {
      title: gt`Studio shows every game`,
      body: gt`See what’s cooking, what’s ready to play and which game needs you.`,
    },
    cooking: {
      title: gt`Leave games cooking`,
      body: gt`Cooking means Glitchy and its helpers are working. Open another game or start a new one while you wait.`,
    },
    crew: {
      title: gt`Meet your crew`,
      body: gt`Glitchy splits big jobs between helpers. See who’s on what here, and choose which AI does the work in Worker models.`,
    },
    play: {
      title: gt`Play and give feedback`,
      body: gt`Play opens the latest version. Press F8 in the game to tell Glitchy what to change. Versions brings back older ones, and Snapshot tries unfinished work.`,
    },
    tools: {
      title: gt`Connect your tools`,
      body: gt`Add AI agents, art, music and voice tools, your game engine or your own MCP servers.`,
    },
    add: {
      title: gt`Start with an idea`,
      body: gt`Choose Add game and describe what the player does. You can take this tour again from Game tools.`,
    },
  }[stop];

  const leave = () => {
    if (history.canGoBack()) history.back();
    else void navigate({ to: "/", replace: true });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The spotlight follows a control on the live page, which only exists once that page has rendered.
  useEffect(() => {
    const find = (name: string) => document.querySelector(`[data-tour="${name}"]`);
    // Broadcast mode hides Add game.
    const el = find(stop) ?? find("studio");
    if (!el) return;
    if (el instanceof HTMLDetailsElement) el.open = true;
    // A tall part leaves the card room above it on a phone.
    el.scrollIntoView({ block: el.clientHeight > innerHeight / 2 ? "end" : "center" });
    const place = () => {
      const box = el.getBoundingClientRect();
      Object.assign(ring.current?.style ?? {}, {
        top: `${box.top - 6}px`,
        left: `${box.left - 6}px`,
        width: `${box.width + 12}px`,
        height: `${box.height + 12}px`,
      });
    };
    place();
    // Anything above it can still load and push it down.
    const around: Element[] = [];
    for (let node: Element | null = el; node; node = node.parentElement) around.push(node);
    const stopWatching = observeResize(around, place);
    window.addEventListener("scroll", place, true);
    return () => {
      stopWatching();
      window.removeEventListener("scroll", place, true);
    };
  }, [stop]);

  return (
    <>
      <div inert className="contents">
        {inGame ? (
          <SampleGame game={game} />
        ) : (
          <StudioView games={[sampleCard(game), ...games]} queue={queue} />
        )}
      </div>
      {createPortal(
        <div
          ref={ring}
          aria-hidden
          data-tour-spotlight
          className="pointer-events-none fixed z-[120] rounded-xl outline-2 outline-primary"
          style={{ boxShadow: "0 0 0 100vmax rgb(0 0 0 / 50%)" }}
        />,
        portal ?? document.body,
      )}
      <Popover
        open
        onOpenChange={(open, { reason }) => {
          if (!open && reason === "escape-key") leave();
        }}
      >
        <PopoverPopup
          anchor={ring}
          side={inGame ? "left" : "bottom"}
          align={stop === "studio" ? "start" : "center"}
          sideOffset={14}
          // The default glass would let the dimmed page show through.
          style={{ "--glass-opacity": "100%" } as CSSProperties}
          width="md"
          initialFocus={next}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
              <img src="/glitchless/glitchy.webp" alt="" className="size-7" />
              {step + 1} / {stops.length}
            </span>
            <Button size="sm" variant="ghost-muted" onClick={leave}>
              <T>Skip tour</T>
            </Button>
          </div>
          <div aria-live="polite" aria-atomic="true" className="mt-2 mb-4 space-y-1.5">
            <PopoverTitle>{text.title}</PopoverTitle>
            <p className="text-sm leading-relaxed text-pretty text-muted-foreground">{text.body}</p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={step === 0}
              onClick={() => setStep(step - 1)}
            >
              <ArrowLeftIcon aria-hidden className="rtl:rotate-180" />
              <T>Back</T>
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              {last && from === "app" && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void navigate({ to: "/settings/tools", replace: true })}
                >
                  <PlugIcon aria-hidden />
                  <T>Connect tools</T>
                </Button>
              )}
              <Button
                ref={next}
                size="sm"
                onClick={() => {
                  if (!last) return setStep(step + 1);
                  if (from === "welcome") return leave();
                  void navigate({ to: "/studio", replace: true }).then(() =>
                    openCommandPalette({ open: "add-project" }),
                  );
                }}
              >
                {last && from === "app" ? (
                  <>
                    <PlusIcon aria-hidden />
                    <T>Add a game</T>
                  </>
                ) : (
                  <>
                    {last ? <T>Continue setup</T> : <T>Next</T>}
                    <ArrowRightIcon aria-hidden className="rtl:rotate-180" />
                  </>
                )}
              </Button>
            </div>
          </div>
        </PopoverPopup>
      </Popover>
    </>
  );
}
