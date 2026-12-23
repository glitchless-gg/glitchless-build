import { closestCenter, DndContext, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { rectSortingStrategy, SortableContext } from "@dnd-kit/sortable";
import { useNavigate } from "@tanstack/react-router";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { T, part, plural, useGT } from "gt-react";
import * as Schema from "effect/Schema";
import {
  ArrowLeftIcon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  ListFilterIcon,
  PlusIcon,
  RadioIcon,
} from "lucide-react";
import { useState } from "react";

import { useBroadcastMode } from "../../broadcast/broadcastMode";
import { openCommandPalette } from "../../commandPaletteBus";
import { isElectron } from "../../env";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { resolveThreadOpenRoute } from "../../lib/sideChatPane";
import { revealThreadPopout } from "../../threadPopoutStore";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useThreadSelectionStore } from "../../threadSelectionStore";
import { useNavigateToMainApp } from "../sidebar/mainAppLocation";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { CrewRoom } from "./CrewScene";
import { useComputers } from "./computers";
import type { StudioGame, StudioItem } from "./gameActivity";
import { StudioAttention } from "./StudioAttention";
import { StudioComputers, useAwayComputers } from "./StudioComputers";
import { StudioGameCard } from "./StudioGameCard";
import { StudioQuota } from "./StudioQuota";
import { useStudioLayout } from "./studioLayout";
import { studioPlayState, useStudioPlay } from "./studioPlay";

function StudioSummary({ games }: { readonly games: readonly StudioGame[] }) {
  const gt = useGT();
  const cooking = games.filter((entry) => entry.cooking).length;
  const helpers = games.reduce((sum, entry) => sum + entry.helpers, 0);
  const needs = games.filter((entry) => entry.status === "attention").length;
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="min-w-0" data-tour="studio">
        <h1 className="font-build text-3xl font-semibold tracking-tight">
          <T>Studio</T>
        </h1>
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm font-medium text-muted-foreground tabular-nums">
          <span
            className={cooking ? "text-info-foreground" : undefined}
          >{gt`${{ cooking }} cooking`}</span>
          {helpers > 0 && (
            <span>{gt`${plural({ helpers }, { one: part`${{ helpers }} helper`, other: part`${{ helpers }} helpers` })}`}</span>
          )}
          {needs > 0 && (
            <span className="text-warning-foreground">{gt`${plural({ needs }, { one: part`${{ needs }} needs you`, other: part`${{ needs }} need you` })}`}</span>
          )}
        </p>
      </div>
      <div className="w-28 shrink-0 @lg/studio:w-48 @3xl/studio:w-60" aria-hidden>
        <CrewRoom
          mode="auto"
          rows={[]}
          preview
          theme={null}
          effect="quiet"
          pose={cooking ? "working" : "idle"}
        />
      </div>
    </div>
  );
}

function useGameNames(games: readonly StudioGame[], broadcast: boolean, mask: boolean) {
  const gt = useGT();
  const [order, setOrder] = useState<readonly string[]>([]);
  const ids = new Map(order.map((key, index) => [key, index + 1]));
  const names = new Map<string, string>();
  for (const { game } of games) {
    if (!ids.has(game.projectKey)) ids.set(game.projectKey, ids.size + 1);
    const number = String(ids.get(game.projectKey)).padStart(2, "0");
    // An imported project can still have a path for a name.
    const privateName = mask || /(?:^|\s)(?:[a-z]:[\\/]|[~.]?\/|\\\\)/i.test(game.displayName);
    names.set(
      game.projectKey,
      broadcast && privateName ? gt`Game ${{ number }}` : game.displayName,
    );
  }
  if (ids.size !== order.length) setOrder([...ids.keys()]);
  return names;
}

export function StudioView({
  games,
  queue,
}: {
  readonly games: readonly StudioGame[];
  readonly queue: readonly StudioItem[];
}) {
  const gt = useGT();
  const broadcast = useBroadcastMode();
  const [mask, setMask] = useLocalStorage(
    "glitchless-build:studio:mask-names",
    false,
    Schema.Boolean,
  );
  const names = useGameNames(games, broadcast, mask);
  const layout = useStudioLayout();
  const [organize, setOrganize] = useState(false);
  // Don't leave a list of private games open when a stream starts.
  const [listOpenedIn, setListOpenedIn] = useState<"broadcast" | "normal" | null>(null);
  const mode = broadcast ? "broadcast" : "normal";
  const showHidden = listOpenedIn === mode;
  if (listOpenedIn && !showHidden) setListOpenedIn(null);
  const ordered = layout.sorted(games);
  const visible = ordered.filter(({ game }) => !layout.hidden.has(game.projectKey));
  const hidden = ordered.filter(({ game }) => layout.hidden.has(game.projectKey));
  const inbox = queue.filter(({ game }) => !layout.hidden.has(game.projectKey));
  const computers = useComputers();
  const away = useAwayComputers(visible, computers);
  const computerNames = new Map(
    computers.length > 1 ? computers.map(({ id, name }) => [id, name] as const) : [],
  );
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  // Drag announcements use numbers, never project keys (which can contain paths).
  const ids = new Map(games.map((entry, i) => [entry.game.projectKey, i + 1]));
  const items = visible.map(({ game }) => ids.get(game.projectKey)!);
  const navigate = useNavigate();
  const back = useNavigateToMainApp();
  const playFor = useStudioPlay(organize ? [] : visible.map((entry) => entry.playThread));
  const startThread = useNewThreadHandler();
  const clearSelection = useThreadSelectionStore((state) => state.clearSelection);

  const open = (thread: StudioItem["thread"]) => {
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    const destination = resolveThreadOpenRoute(ref, thread, false);
    clearSelection();
    if (!revealThreadPopout(destination))
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(destination),
      });
  };
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <WorkspacePageHeader
        electron={isElectron}
        className="justify-between"
        style={
          broadcast
            ? { paddingLeft: "max(var(--workspace-controls-left), var(--workspace-gutter-start))" }
            : undefined
        }
      >
        <div className="flex min-w-0 items-center [-webkit-app-region:no-drag]">
          <Button variant="ghost-muted" size="sm" onClick={() => void back()}>
            <ArrowLeftIcon aria-hidden className="rtl:rotate-180" />
            <T>Back</T>
          </Button>
        </div>
        <div className="[-webkit-app-region:no-drag]">
          {broadcast ? (
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              <Button variant="ghost-muted" size="sm" onClick={() => setMask(!mask)}>
                {mask ? <EyeIcon aria-hidden /> : <EyeOffIcon aria-hidden />}
                {mask ? gt`Show names` : gt`Hide names`}
              </Button>
              <RadioIcon aria-hidden className="size-4" />
              <span className="max-sm:sr-only">
                <T>Broadcast mode</T>
              </span>
            </span>
          ) : (
            <Button
              size="sm"
              data-tour="add"
              onClick={() => openCommandPalette({ open: "add-project" })}
            >
              <PlusIcon aria-hidden />
              <T>Add game</T>
            </Button>
          )}
        </div>
      </WorkspacePageHeader>
      <div className="@container/studio scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-2 px-4 pt-2 pb-12 @lg/studio:px-6 @3xl/studio:gap-3 @3xl/studio:px-8">
          <StudioSummary games={visible} />
          <StudioQuota />
          <StudioComputers games={visible} computers={computers} />
          <StudioAttention
            queue={inbox}
            away={away}
            names={names}
            computers={computerNames}
            broadcast={broadcast}
            onOpen={open}
          />
          <section aria-label={gt`Games`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-build text-lg font-semibold">
                <T>Games</T>
                <span className="text-sm font-normal text-muted-foreground tabular-nums">
                  {visible.length}
                </span>
              </h2>
              <div className="flex flex-wrap items-center gap-1">
                {hidden.length > 0 && (
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    aria-expanded={showHidden}
                    onClick={() => setListOpenedIn(showHidden ? null : mode)}
                  >
                    <EyeOffIcon aria-hidden />
                    {showHidden ? gt`Hide list` : gt`Show hidden`}
                    <span className="tabular-nums">{hidden.length}</span>
                  </Button>
                )}
                {(visible.length > 0 || organize) && (
                  <Button
                    size="sm"
                    variant={organize ? "default" : "outline"}
                    aria-pressed={organize}
                    onClick={() => setOrganize(!organize)}
                  >
                    {organize ? <CheckIcon aria-hidden /> : <ListFilterIcon aria-hidden />}
                    {organize ? gt`Done` : gt`Organize`}
                  </Button>
                )}
              </div>
            </div>
            {showHidden && hidden.length > 0 && (
              <ul
                aria-label={gt`Hidden games`}
                className="mb-3 grid gap-x-5 rounded-lg border px-3 py-1 @2xl/studio:grid-cols-2"
              >
                {hidden.map(({ game }) => {
                  const name = names.get(game.projectKey)!;
                  return (
                    <li
                      key={game.projectKey}
                      className="flex min-w-0 items-center justify-between gap-2 py-1 text-sm"
                    >
                      <span className="truncate">{name}</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={gt`Show ${{ name }} in Studio`}
                        onClick={() => {
                          if (hidden.length === 1) setListOpenedIn(null);
                          layout.toggleHidden(game.projectKey);
                        }}
                      >
                        <EyeIcon aria-hidden />
                        <T>Show</T>
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
            {organize && visible.length > 0 && (
              <p className="mb-3 text-sm text-muted-foreground">
                <T>Drag games or use the arrows. Hiding a game only removes it from Studio.</T>
              </p>
            )}
            {games.length === 0 && (
              <p className="text-sm text-muted-foreground">
                <T>No games yet</T>
              </p>
            )}
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={({ active, over }) => {
                if (over && organize)
                  layout.move(
                    ordered,
                    items.indexOf(Number(active.id)),
                    items.indexOf(Number(over.id)),
                  );
              }}
            >
              <SortableContext items={items} strategy={rectSortingStrategy} disabled={!organize}>
                <ul className="grid min-w-0 grid-cols-1 gap-2 @md/studio:gap-3 @2xl/studio:grid-cols-2 @6xl/studio:grid-cols-3">
                  {visible.map((entry, index) => {
                    const { game, thread } = entry;
                    const name = names.get(game.projectKey)!;
                    return (
                      <StudioGameCard
                        key={game.projectKey}
                        entry={entry}
                        name={name}
                        computer={computerNames.get(thread?.environmentId ?? game.environmentId)}
                        broadcast={broadcast}
                        masked={broadcast && (mask || name !== game.displayName)}
                        target={playFor(entry.playThread)}
                        dragId={items[index]!}
                        controls={
                          organize
                            ? {
                                index,
                                count: visible.length,
                                move: (to) => layout.move(ordered, index, to),
                                hide: () => {
                                  setListOpenedIn(null);
                                  layout.toggleHidden(game.projectKey);
                                },
                              }
                            : undefined
                        }
                        onOpen={() => {
                          if (thread) open(thread);
                          else void startThread(scopeProjectRef(game.environmentId, game.id));
                        }}
                        onOpenChat={open}
                        onPlay={(target) => {
                          clearSelection();
                          void navigate({
                            to: "/$environmentId/$threadId",
                            params: buildThreadRouteParams(target.ref),
                            state: studioPlayState(target),
                          });
                        }}
                      />
                    );
                  })}
                </ul>
              </SortableContext>
            </DndContext>
          </section>
        </div>
      </div>
    </SidebarInset>
  );
}
