import {
  scopedProjectKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  LibraryIcon,
  PencilIcon,
  PlusIcon,
  Settings2Icon,
} from "lucide-react";
import { useState } from "react";
import { useBroadcastMode } from "~/broadcast/broadcastMode";
import { cn } from "../../lib/utils";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { resolveBackgroundThreadRunStatus } from "../backgroundThreadAnnouncement";
import { UserExclamationIcon } from "../UserExclamationIcon";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogDescription,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { BoxArtEditor } from "./BoxArtEditor";
import { GameCover } from "./GameCover";

type Game = SidebarProjectSnapshot;
type Current = { readonly projectId: ProjectId; readonly environmentId: EnvironmentId };
type Props = {
  readonly games: readonly Game[];
  readonly current: Current | null | undefined;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly activeThreads: readonly EnvironmentThreadShell[];
  readonly onAdd: () => void;
  readonly onOpen: (game: Game, latest: EnvironmentThreadShell | undefined) => void;
  readonly onSettings: (game: Game) => void;
};
function belongs(game: Game, thread: Current) {
  return game.memberProjects.some(
    (p) => p.environmentId === thread.environmentId && p.id === thread.projectId,
  );
}

const priority = { attention: 0, ready: 1, working: 2 };
type GameActivity = {
  readonly game: Game;
  readonly thread: EnvironmentThreadShell;
  readonly status: keyof typeof priority;
};

function gameActivityStatus(
  thread: EnvironmentThreadShell,
  localVisits: Record<string, string>,
): GameActivity["status"] | null {
  const status = resolveThreadListStatus(thread);
  if (status === "input" || status === "approval" || status === "request") return "attention";
  if (status === "working" || status === "preparing" || status === "waiting") return "working";
  if (status !== "ready" || resolveBackgroundThreadRunStatus(thread) !== "completed") return null;
  const lastVisitedAt = resolveThreadLastVisitedAt(
    thread.lastVisitedAt,
    localVisits[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
  );
  return hasUnseenCompletion({ latestRun: thread.latestRun, lastVisitedAt }) ? "ready" : null;
}

function compareActivity(left: GameActivity, right: GameActivity) {
  return (
    priority[left.status] - priority[right.status] ||
    right.thread.updatedAt.localeCompare(left.thread.updatedAt)
  );
}

// Use the sidebar's active rows so filters, snoozes and crew roll-ups also apply here.
function gameActivity(
  games: readonly Game[],
  selected: Game | undefined,
  activeThreads: readonly EnvironmentThreadShell[],
  localVisits: Record<string, string>,
) {
  const byProject = new Map<string, Game>();
  for (const game of games) {
    for (const ref of game.memberProjectRefs) byProject.set(scopedProjectKey(ref), game);
  }
  const byGame = new Map<Game, GameActivity>();
  let next: GameActivity | null = null;
  for (const thread of activeThreads) {
    if (thread.delegatedFrom || thread.deletedAt) continue;
    const game = byProject.get(scopedProjectKey(thread));
    if (!game) continue;
    const status = gameActivityStatus(thread, localVisits);
    if (!status) continue;
    const entry = { game, thread, status };
    const previous = byGame.get(game);
    if (previous && compareActivity(entry, previous) >= 0) continue;
    byGame.set(game, entry);
    if (game !== selected && status !== "working" && (!next || compareActivity(entry, next) < 0))
      next = entry;
  }
  return { byGame, next };
}

function ActivityLabel({ status, label }: { status: GameActivity["status"]; label: string }) {
  const Icon =
    status === "attention"
      ? UserExclamationIcon
      : status === "ready"
        ? CircleCheckIcon
        : CircleDashedIcon;
  return (
    <span
      className={cn(
        "inline-flex max-w-full min-w-0 items-center gap-1 text-xs font-medium",
        status === "attention"
          ? "text-warning-foreground"
          : status === "ready"
            ? "text-success-foreground"
            : "text-info-foreground",
      )}
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  );
}

export function GameLibrary({
  games,
  current,
  threads,
  activeThreads,
  onAdd,
  onOpen,
  onSettings,
}: Props) {
  const gt = useGT();
  const broadcast = useBroadcastMode();
  const visits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const library = games.filter((g) => !g.isScratch && !g.archived);
  const selected = current ? library.find((g) => belongs(g, current)) : undefined;
  const activity = gameActivity(library, selected, activeThreads, visits);
  const next = activity.next;
  const labels = { attention: gt`Needs you`, ready: gt`Ready`, working: gt`Working` };
  const game = editing ? library.find((g) => g.projectKey === editing) : undefined;
  const change = (visible: boolean) => {
    setOpen(visible);
    if (!visible) {
      setEditing(null);
      setFilter("");
    }
  };
  if (!library.length) return null;
  const query = library.length > 6 ? filter.trim().toLowerCase() : "";
  const shown =
    open && !game ? library.filter((entry) => entry.displayName.toLowerCase().includes(query)) : [];
  // Keep the sidebar cheap while closed. Index once when browsing a large library.
  const latestByProject = new Map<string, EnvironmentThreadShell>();
  if (open && !game) {
    for (const thread of threads) {
      if (thread.archivedAt || thread.delegatedFrom || thread.lineage.parentThreadId) continue;
      const key = scopedProjectKey(thread);
      const previous = latestByProject.get(key);
      if (!previous || thread.updatedAt > previous.updatedAt) latestByProject.set(key, thread);
    }
  }
  return (
    <>
      <div className="mx-1 mb-1 flex min-w-0 items-center gap-1 rounded-xl border border-sidebar-border bg-sidebar-control-surface p-1">
        <button
          type="button"
          aria-label={gt`Game library`}
          onClick={() => change(true)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg p-1 text-left hover:bg-sidebar-row-hover focus-visible:outline-2 focus-visible:outline-ring"
        >
          {selected ? (
            <GameCover game={selected} className="size-10 rounded-lg" />
          ) : (
            <LibraryIcon aria-hidden className="m-2 size-5 text-build-green dark:text-build-mint" />
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-2xs font-medium text-sidebar-muted-foreground">
              {selected ? gt`Game library` : gt`Games`}
            </span>
            <span className="block truncate font-build text-sm font-semibold text-sidebar-foreground">
              {selected?.displayName ?? gt`Open library`}
            </span>
          </span>
          <ChevronDownIcon
            aria-hidden
            className="size-3.5 shrink-0 text-sidebar-muted-foreground"
          />
        </button>
        <Button size="icon-sm" variant="ghost" aria-label={gt`Add game`} onClick={onAdd}>
          <PlusIcon aria-hidden />
        </Button>
      </div>
      {next ? (
        <button
          type="button"
          onClick={() => (broadcast ? change(true) : onOpen(next.game, next.thread))}
          className="mx-1 mb-1 flex min-h-8 min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-xs hover:bg-sidebar-row-hover focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
        >
          <ActivityLabel status={next.status} label={labels[next.status]} />
          <span className="min-w-0 flex-1 truncate text-sidebar-foreground">
            {broadcast ? gt`Game library` : next.game.displayName}
          </span>
          <ChevronRightIcon
            aria-hidden
            className="size-3.5 shrink-0 text-sidebar-muted-foreground"
          />
        </button>
      ) : null}
      <Dialog open={open} onOpenChange={change}>
        <DialogPopup className={game ? "max-w-md" : "max-w-3xl"}>
          {game ? (
            <BoxArtEditor
              key={game.projectKey}
              game={game}
              onClose={() => setEditing(null)}
              onDraft={() => change(false)}
            />
          ) : (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center justify-between gap-2 pr-7">
                  <DialogTitle>
                    <T>Game library</T>
                  </DialogTitle>
                  <Button
                    size="sm"
                    onClick={() => {
                      change(false);
                      onAdd();
                    }}
                  >
                    <PlusIcon aria-hidden className="size-4" />
                    <T>Add game</T>
                  </Button>
                </div>
                <DialogDescription>
                  <T>Choose a game to review a request, resume work or start a new thread.</T>
                </DialogDescription>
              </DialogHeader>
              <DialogPanel>
                {library.length > 6 ? (
                  <Input
                    className="mb-4"
                    aria-label={gt`Search games`}
                    placeholder={gt`Search games`}
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                ) : null}
                <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4">
                  {shown.map((g) => {
                    const work = activity.byGame.get(g);
                    let latest: EnvironmentThreadShell | undefined;
                    for (const member of g.memberProjectRefs) {
                      const candidate = latestByProject.get(scopedProjectKey(member));
                      if (candidate && (!latest || candidate.updatedAt > latest.updatedAt))
                        latest = candidate;
                    }
                    return (
                      <article key={g.projectKey} className="group relative min-w-0">
                        <button
                          type="button"
                          aria-current={g === selected ? "true" : undefined}
                          className="block w-full cursor-pointer rounded-xl text-left transition-transform hover:-translate-y-0.5 focus-visible:outline-2 -outline-offset-2 focus-visible:outline-ring motion-reduce:transform-none motion-reduce:transition-none"
                          onClick={() => {
                            change(false);
                            onOpen(g, work?.thread ?? latest);
                          }}
                          aria-label={gt`Open ${{ name: g.displayName }}`}
                          aria-description={work && labels[work.status]}
                        >
                          <GameCover
                            game={g}
                            className={
                              g === selected
                                ? "aspect-square h-auto w-full rounded-xl shadow-md ring-2 ring-inset ring-build-green dark:ring-build-mint"
                                : "aspect-square h-auto w-full rounded-xl shadow-md"
                            }
                          />
                          <span className="mt-2 block truncate font-build text-base font-semibold">
                            {g.displayName}
                          </span>
                          {work ? (
                            <ActivityLabel status={work.status} label={labels[work.status]} />
                          ) : null}
                          {!broadcast ? (
                            <span className="block truncate text-xs text-muted-foreground">
                              {work?.thread.title ?? latest?.title ?? gt`New thread`}
                            </span>
                          ) : null}
                        </button>
                        <div className="absolute top-1.5 right-1.5 flex gap-0.5 rounded-lg bg-build-night/85 p-0.5 text-white shadow-sm backdrop-blur-xs">
                          <button
                            type="button"
                            aria-label={gt`Edit ${{ name: g.displayName }}`}
                            onClick={() => setEditing(g.projectKey)}
                            className="cursor-pointer rounded-md p-1.5 pointer-coarse:p-2.5 hover:bg-white/20 focus-visible:outline-2"
                          >
                            <PencilIcon aria-hidden className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={gt`Settings for ${{ name: g.displayName }}`}
                            onClick={() => {
                              change(false);
                              onSettings(g);
                            }}
                            className="cursor-pointer rounded-md p-1.5 pointer-coarse:p-2.5 hover:bg-white/20 focus-visible:outline-2"
                          >
                            <Settings2Icon aria-hidden className="size-3.5" />
                          </button>
                        </div>
                      </article>
                    );
                  })}
                  {shown.length === 0 ? (
                    <p
                      role="status"
                      className="col-span-full py-6 text-center text-sm text-muted-foreground"
                    >
                      {gt`No results found.`}
                    </p>
                  ) : null}
                </div>
              </DialogPanel>
            </>
          )}
        </DialogPopup>
      </Dialog>
    </>
  );
}
