import {
  isOrchestrationV2WorkActive,
  GAME_IDEA_COUNT,
  GAME_IDEA_LIMIT,
  type GameIdea,
  type GameDirection,
  type GameQuest,
  GameQuestAction,
} from "@t3tools/contracts";
import { crewRole } from "@t3tools/shared/glitchlessCrew";
import { ideaKey, milestone, sameQuest } from "@t3tools/shared/gameDirection";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { cn } from "~/lib/utils";
import {
  ArrowRightIcon,
  LightbulbIcon,
  PlayIcon,
  PlusIcon,
  XIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  FlagIcon,
  GalleryHorizontalEndIcon,
  ImagesIcon,
  LayersIcon,
  SquarePlayIcon,
  PencilIcon,
  RotateCcwIcon,
  ScrollTextIcon,
  TrophyIcon,
} from "lucide-react";
import { use, useState, type ReactNode } from "react";
import { recordPanelUse } from "../../buildUsage";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { Button } from "../ui/button";
import { GameContext } from "./gameContext";
import { RailTip } from "./GameLinks";
import { GameMessageProblem } from "./GameMessageProblem";
import { useGamePlay } from "./GamePlay";
import { useAssetBoard, useGameLibrary } from "./useGameLibrary";

// Derived from the thread, including work that finishes while the log is
// open. These events never change a saved quest or enter the OBS payload.
export function QuestActivity() {
  const gt = useGT();
  const context = use(GameContext);
  const jobs = (context?.research ?? context?.helpers ?? []).filter(
    (job) => job.origin === "app_owned",
  );
  const pending = jobs.filter((job) => isOrchestrationV2WorkActive(job.status));
  const recent = jobs
    .filter((job) => !!job.completedAt && (job.status === "completed" || job.status === "failed"))
    .sort(
      (a, b) =>
        (b.completedAt ? DateTime.toEpochMillis(b.completedAt) : 0) -
        (a.completedAt ? DateTime.toEpochMillis(a.completedAt) : 0),
    )
    .slice(0, 3);
  if (!pending.length && !recent.length) return null;
  const labels = {
    implementation: gt`Builder`,
    writer: gt`Writer`,
    artist: gt`Artist`,
    gameplay: gt`Gameplay`,
    references: gt`Researcher`,
  };
  return (
    <section className="min-w-0 space-y-2">
      <h3 className="font-semibold">
        <T>Crew progress</T>
      </h3>
      <ul className="grid gap-2 text-sm">
        {[...pending, ...recent].map((job) => {
          const role = labels[crewRole(job) ?? "implementation"];
          const status =
            job.status === "pending"
              ? gt`Queued`
              : job.status === "waiting"
                ? gt`Waiting`
                : job.status === "completed"
                  ? gt`Done`
                  : job.status === "failed"
                    ? gt`Needs attention`
                    : gt`Working`;
          return (
            <li key={job.id} className="flex min-w-0 items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate">
                <strong className="font-medium">{role}</strong>
                {job.title && job.title !== role && (
                  <span className="text-muted-foreground"> · {job.title}</span>
                )}
              </span>
              <span
                className={
                  job.status === "failed"
                    ? "text-xs text-warning"
                    : job.status === "completed"
                      ? "text-xs text-muted-foreground"
                      : "text-xs text-primary"
                }
              >
                {status}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function useQuestLabels(lastLabel?: string) {
  const gt = useGT();
  return {
    assets: gt`Open Assets`,
    references: gt`Open References`,
    play: lastLabel ?? gt`Play last build`,
    design: gt`View game design`,
    prototypes: gt`Compare versions`,
  };
}

type QuestDestination = NonNullable<GameQuest["action"]>;
type QuestPage = (page: "story" | "art") => void;

function QuestLinks({
  quest,
  close,
  show,
  onUse,
  disabled,
}: {
  quest: GameQuest;
  close?: () => void;
  show?: QuestPage;
  onUse?: () => void;
  disabled?: boolean;
}) {
  const context = use(GameContext);
  const play = useGamePlay();
  const labels = useQuestLabels(play?.lastLabel);
  const board = useAssetBoard(close);
  const library = useGameLibrary(context?.game.environmentId, false, close);
  const gt = useGT();
  const last = play?.playLast;
  const compare = context?.onCompare;
  const art = show ? () => show("art") : context?.onAssets;
  const actions = {
    assets: board ?? art,
    references: library ? () => library.open() : art,
    design: show ? () => show("story") : context?.onStoryboard,
    prototypes: compare
      ? () => {
          close?.();
          compare();
        }
      : undefined,
    play: last
      ? () => {
          close?.();
          last();
        }
      : undefined,
  };
  const icons = {
    assets: GalleryHorizontalEndIcon,
    references: ImagesIcon,
    play: PlayIcon,
    design: LayersIcon,
    prototypes: SquarePlayIcon,
  };
  const target = quest.action;
  const links: readonly QuestDestination[] =
    target && actions[target] ? [target] : show ? ["design", "assets", "play"] : [];
  if (!links.length) return null;
  return (
    <div className="flex min-w-0 flex-wrap gap-1.5">
      {links.map((key) => {
        const run = actions[key];
        if (!run) return null;
        const Icon = icons[key];
        const fallback = (key === "assets" && !board) || (key === "references" && !library);
        return (
          <Button
            type="button"
            key={key}
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              onUse?.();
              void run();
            }}
          >
            <Icon aria-hidden />
            {fallback ? gt`Art` : labels[key]}
          </Button>
        );
      })}
    </div>
  );
}

// Only the preference is local to this device. The quest belongs to the game.
export function QuestTracker() {
  const context = use(GameContext);
  const gt = useGT();
  const [hidden, setHidden] = useLocalStorage(
    "glitchless-build:quest-folded:" +
      JSON.stringify([context?.game.environmentId, context?.game.id]),
    false,
    Schema.Boolean,
  );
  const quest = context?.quest;
  const onQuestLog = context?.onQuestLog;
  if (!quest || !onQuestLog) return null;
  const Icon = quest.done ? TrophyIcon : FlagIcon;
  return (
    <div className="mt-2 grid min-w-0 gap-2 rounded-xl border border-primary/15 bg-primary/5 p-1 hover:border-primary/55">
      <div className="flex min-w-0 items-start">
        <button
          type="button"
          onClick={onQuestLog}
          className={cn(
            "flex min-h-9 min-w-0 flex-1 cursor-pointer gap-2 rounded-lg px-2 py-2 text-start focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11",
            hidden ? "items-center" : "items-start",
          )}
        >
          <Icon
            aria-hidden
            className={cn(
              "size-4 shrink-0",
              !hidden && "mt-0.5",
              quest.done ? "text-warning" : "text-primary",
            )}
          />
          {/* Folded, the objective still shows on one line, so nobody loses it. */}
          <span
            className={cn(
              "min-w-0 leading-snug font-medium",
              hidden ? "truncate text-sm" : "text-base text-balance wrap-anywhere",
            )}
          >
            {!hidden && (
              <span className="mb-0.5 block text-sm font-semibold text-primary">
                {quest.done ? <T>Quest complete</T> : quest.phase}
              </span>
            )}
            {quest.objective}
          </span>
        </button>
        <RailTip
          tip={hidden ? gt`Show the whole quest` : gt`Fold the quest to one line`}
          side="top"
          render={
            <button
              type="button"
              aria-label={gt`Current objective`}
              aria-expanded={!hidden}
              onClick={() => {
                if (!hidden) recordPanelUse(context.game, "Quest fold");
                setHidden(!hidden);
              }}
              className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:size-11"
            />
          }
        >
          <ChevronDownIcon
            aria-hidden
            className={cn("size-3.5 text-muted-foreground", hidden && "-rotate-90")}
          />
        </RailTip>
      </div>
      {!hidden && !quest.done && quest.action && (
        <div className="px-2 pb-1.5 ps-8 empty:hidden">
          <QuestLinks quest={quest} onUse={() => recordPanelUse(context.game, "Quest action")} />
        </div>
      )}
    </div>
  );
}

type QuestProps = {
  saved: GameDirection | undefined;
  canEdit: boolean;
  disabled: boolean;
  save: (quest: GameQuest | null) => Promise<boolean>;
  show: QuestPage;
  fromChat: () => void;
  saveIdeas: (ideas: readonly GameIdea[], completed?: string) => Promise<boolean>;
  close: () => void;
};
export function CurrentQuest({
  saved,
  canEdit,
  disabled,
  save,
  fromChat,
  saveIdeas,
  close,
  show,
}: QuestProps) {
  const labels = useQuestLabels();
  const context = use(GameContext);
  const gt = useGT();
  const quest = saved?.quest;
  const [draft, setDraft] = useState<{ base: number; value: GameQuest }>();
  const stale = draft && draft.base !== (saved?.revision ?? 0);
  const goal = draft && {
    ...draft.value,
    phase: draft.value.phase.trim(),
    objective: draft.value.objective.trim(),
  };
  const empty = { phase: "", objective: "", done: false };
  const edit = (value: GameQuest) => setDraft({ base: saved?.revision ?? 0, value });
  const input =
    "w-full min-w-0 rounded-lg border bg-background px-3 py-2 text-sm font-normal text-foreground focus-visible:outline-ring";
  return (
    <>
      <section className="grid min-w-0 gap-3 rounded-2xl border border-primary/25 bg-primary/5 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            {quest?.done ? <TrophyIcon className="size-5" /> : <FlagIcon className="size-4" />}
          </span>
          <h3 className="me-auto text-sm font-semibold text-primary">
            {quest?.done ? <T>Quest complete</T> : <T>Current objective</T>}
          </h3>
          {canEdit && !draft && quest && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => edit(quest)}
            >
              <PencilIcon />
              <T>Edit quest</T>
            </Button>
          )}
        </div>
        {draft && goal && canEdit ? (
          <form
            className="grid min-w-0 gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (disabled || stale || !goal.phase || !goal.objective || sameQuest(goal, quest))
                return;
              void save(goal).then((ok) => {
                if (ok) setDraft(undefined);
              });
            }}
          >
            <div className="grid min-w-0 gap-2 sm:grid-cols-[1fr_2.3fr]">
              <label className="grid min-w-0 gap-1.5 text-xs font-medium">
                <T>Phase</T>
                <input
                  className={input}
                  required
                  maxLength={36}
                  value={draft.value.phase}
                  placeholder={gt`Prototyping`}
                  onChange={(e) =>
                    setDraft({ ...draft, value: { ...draft.value, phase: e.currentTarget.value } })
                  }
                />
              </label>
              <label className="grid min-w-0 gap-1.5 text-xs font-medium">
                <T>Current objective</T>
                <input
                  className={input}
                  required
                  maxLength={96}
                  value={draft.value.objective}
                  placeholder={gt`Lock down the art direction`}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      value: { ...draft.value, objective: e.currentTarget.value },
                    })
                  }
                />
              </label>
            </div>
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              <T>Quest shortcut</T>
              <select
                className={input}
                value={draft.value.action ?? ""}
                onChange={(e) => {
                  const action = GameQuestAction.literals.find(
                    (item) => item === e.currentTarget.value,
                  );
                  const { phase, objective, done } = draft.value;
                  setDraft({
                    ...draft,
                    value: { phase, objective, done, ...(action ? { action } : {}) },
                  });
                }}
              >
                <option value="">{gt`Automatic`}</option>
                {GameQuestAction.literals.map((key) => (
                  <option key={key} value={key}>
                    {labels[key]}
                  </option>
                ))}
              </select>
            </label>
            {stale && (
              <span role="alert" className="text-warning">
                <T>A newer brief is saved. Reopen Game design to review it.</T>
              </span>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {quest && (
                <Button
                  className="me-auto"
                  size="sm"
                  type="button"
                  variant="ghost"
                  disabled={disabled || !!stale}
                  onClick={() =>
                    void save(null).then((ok) => {
                      if (ok) setDraft(undefined);
                    })
                  }
                >
                  <T>Clear quest</T>
                </Button>
              )}
              <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(undefined)}>
                <T>Cancel</T>
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={
                  disabled || !!stale || !goal.phase || !goal.objective || sameQuest(quest, goal)
                }
              >
                <T>Save quest</T>
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex min-w-0 flex-wrap items-center gap-4">
            <div className="min-w-0 flex-1 basis-60 wrap-anywhere">
              {quest ? (
                <>
                  <div className="mb-1 text-xs font-semibold text-muted-foreground">
                    {quest.phase}
                  </div>
                  <p className="font-build text-xl leading-tight font-bold tracking-tight sm:text-2xl">
                    {quest.objective}
                  </p>
                  {!quest.done && (
                    <div className="mt-3">
                      <QuestLinks quest={quest} close={close} show={show} disabled={disabled} />
                    </div>
                  )}
                </>
              ) : (
                <p className="text-muted-foreground">
                  <T>Glitchy keeps track of your goal as you build. You can set one here too.</T>
                </p>
              )}
            </div>
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                {quest && (
                  <Button
                    type="button"
                    size="sm"
                    variant={quest.done ? "outline" : "default"}
                    disabled={disabled}
                    onClick={() => void save({ ...quest, done: !quest.done })}
                  >
                    {quest.done ? (
                      <>
                        <RotateCcwIcon />
                        <T>Reopen quest</T>
                      </>
                    ) : (
                      <>
                        <CheckIcon />
                        <T>Mark complete</T>
                      </>
                    )}
                  </Button>
                )}
                {(!quest || quest.done) && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={disabled}
                    onClick={() => edit({ ...empty, phase: quest?.phase ?? "" })}
                  >
                    <T>New quest</T>
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </section>
      <QuestActivity />
      <ParkedIdeas
        ideas={saved?.ideas ?? []}
        history={saved?.ideaHistory}
        canEdit={canEdit}
        disabled={disabled || !!draft}
        saveIdeas={saveIdeas}
        close={close}
      />
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <h3 className="me-auto flex items-center gap-2 font-semibold">
          <ScrollTextIcon className="size-4 text-primary" />
          <T>Decisions</T>
        </h3>
        {context?.threadRef && canEdit && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled || !!draft}
            onClick={fromChat}
          >
            <T>Update from chat</T>
          </Button>
        )}
      </div>
    </>
  );
}

export function ParkedIdeas({
  ideas,
  history = [],
  canEdit,
  disabled,
  saveIdeas,
  close,
}: Pick<QuestProps, "canEdit" | "disabled" | "saveIdeas" | "close"> & {
  ideas: readonly GameIdea[];
  history?: GameDirection["ideaHistory"];
}) {
  const gt = useGT();
  const context = use(GameContext);
  const [text, edit] = useState<string>();
  const [occupied, busy] = useState(false);
  const idea = text?.trim();
  const duplicate = idea && ideas.some((item) => ideaKey(item.text) === ideaKey(idea));
  const full = ideas.length >= GAME_IDEA_COUNT;
  const remove = (index: number, complete = false) => {
    const next = ideas.filter((_, i) => i !== index);
    return complete ? saveIdeas(next, ideas[index]?.text) : saveIdeas(next);
  };
  const cook = async (item: GameIdea, index: number) => {
    // Draft first. A busy composer or a rejected settings write leaves the idea parked.
    if (
      !context?.onDraft?.(
        "Cook this idea as a playable change to the current game. Keep the rest of the loop intact. Use this idea as the brief.\n" +
          item.text,
      )
    ) {
      busy(true);
      return;
    }
    busy(false);
    if (await remove(index)) close();
  };
  if (!canEdit && !ideas.length && !history.length) return null;
  return (
    <section
      aria-label={gt`Ideas / Next up`}
      className="min-w-0 rounded-xl border bg-card/50 px-3 py-2.5"
    >
      <div className="flex min-h-8 flex-wrap items-center gap-2">
        <LightbulbIcon className="size-4 text-primary" aria-hidden />
        <h3 className="me-auto text-sm font-semibold">
          <T>Ideas / Next up</T>
        </h3>
        <span className="text-xs text-muted-foreground tabular-nums">
          {ideas.length}/{GAME_IDEA_COUNT}
        </span>
        {canEdit && text === undefined && !full && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => edit("")}
          >
            <PlusIcon />
            <T>Park idea</T>
          </Button>
        )}
      </div>
      {text !== undefined && canEdit && (
        <form
          className="mt-2 flex min-w-0 flex-wrap items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!idea || full || disabled || duplicate) return;
            if (await saveIdeas([...ideas, { text: idea, source: "creator" }])) edit(undefined);
          }}
        >
          <input
            ref={(node) => node?.focus()}
            className="h-9 min-w-0 grow basis-52 rounded-lg border bg-background px-3 text-sm focus-visible:outline-ring"
            required
            maxLength={GAME_IDEA_LIMIT}
            value={text}
            aria-label={gt`New idea`}
            placeholder={gt`What should we try later?`}
            onChange={(e) => edit(e.currentTarget.value)}
            disabled={disabled}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => edit(undefined)}
          >
            <T>Cancel</T>
          </Button>
          <Button type="submit" size="sm" disabled={disabled || !!duplicate || !idea || full}>
            <T>Save idea</T>
          </Button>
          {duplicate && (
            <span role="status" className="w-full text-xs text-muted-foreground">
              <T>Already parked</T>
            </span>
          )}
        </form>
      )}
      {ideas.map((item, i) => (
        <div
          key={item.text}
          className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5 border-t pt-2"
        >
          <div className="min-w-0 grow basis-44 wrap-anywhere">
            <p>{item.text}</p>
            {item.source === "chat" && (
              <span className="text-xs text-muted-foreground">
                <T>From chat</T>
              </span>
            )}
          </div>
          {canEdit && (
            <div className="ms-auto flex flex-wrap items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={gt`Mark idea ${{ number: i + 1 }} complete`}
                disabled={disabled || text !== undefined}
                onClick={() => void remove(i, true)}
              >
                <CheckIcon aria-hidden />
                <T>Done</T>
              </Button>
              {context?.onDraft && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={disabled || text !== undefined}
                  size="sm"
                  onClick={() => void cook(item, i)}
                >
                  <T>Cook this</T> <ArrowRightIcon aria-hidden />
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={gt`Remove idea ${{ number: i + 1 }}`}
                disabled={disabled || text !== undefined}
                onClick={() => void remove(i)}
              >
                <XIcon aria-hidden />
              </Button>
            </div>
          )}
        </div>
      ))}
      {occupied && <GameMessageProblem dismiss={() => busy(false)} />}
      {!!history.length && (
        <details className="group mt-2 min-w-0 border-t pt-2">
          <summary className="flex cursor-pointer items-center gap-2 py-1 text-xs font-medium text-muted-foreground">
            <ChevronDownIcon className="size-4 group-open:rotate-180" aria-hidden />
            <T>Earlier ideas</T>
            <span className="tabular-nums">{history.length}</span>
          </summary>
          {full && canEdit && (
            <p className="mt-1 text-xs text-muted-foreground">
              <T>Make room in Next up to reopen an idea.</T>
            </p>
          )}
          {history.map(({ status, ...item }) => (
            <div key={item.text} className="mt-2 flex flex-wrap items-center gap-2 py-1 text-sm">
              <div className="min-w-0 grow basis-44 wrap-anywhere">
                <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                  {status === "done" ? (
                    <>
                      <CircleCheckIcon className="size-3.5 text-primary" aria-hidden />
                      <T>Done</T>
                    </>
                  ) : (
                    <T>Archived</T>
                  )}
                </span>
                <p>{item.text}</p>
              </div>
              {canEdit && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={disabled || full || text !== undefined}
                  onClick={() => void saveIdeas([...ideas, item])}
                >
                  <RotateCcwIcon aria-hidden />
                  <T>Reopen</T>
                </Button>
              )}
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

type HistoryItem = NonNullable<GameDirection["history"]>[number];
export type MilestoneActions = {
  thumbnail: (path: string, label: string) => ReactNode;
  verified: readonly string[];
  play: ((path: string) => void) | undefined;
};

export function QuestHistory({
  saved,
  restore,
  disabled,
  media,
}: {
  saved: GameDirection | undefined;
  restore: ((item: HistoryItem) => void) | undefined;
  disabled: boolean;
  media: MilestoneActions;
}) {
  if (!saved) return null;
  const previous: readonly HistoryItem[] =
    saved.history ??
    (saved.previous
      ? [{ revision: Math.max(1, saved.revision - 1), current: saved.previous }]
      : []);
  const log: HistoryItem[] = [saved, ...previous];
  return (
    <ol className="min-w-0">
      {log.map((item, index) => {
        const older = log[index + 1];
        const goal = item.quest;
        const update = goal && !sameQuest(goal, older?.quest) && !(index === 0 && !item.current);
        const { image, version } = { ...milestone(item.design), ...item };
        const thumbnail =
          image &&
          media.verified.includes(image) &&
          media.thumbnail(image, item.design?.title ?? image);
        const playable = version && media.verified.includes(version) && media.play;
        const changed =
          item.current !== older?.current ||
          image !== (older?.image ?? milestone(older?.design).image) ||
          version !== (older?.version ?? older?.design?.version) ||
          JSON.stringify(item.design?.beats) !== JSON.stringify(older?.design?.beats);
        const progress =
          item.design?.progress !== older?.design?.progress ? item.design?.progress : null;
        const decision = item.current && changed ? (item.design?.decision ?? item.current) : null;
        const restorable =
          index > 0 &&
          restore &&
          item.current &&
          (item.current !== saved.current ||
            JSON.stringify(item.design?.beats) !== JSON.stringify(saved.design?.beats));
        if (!update && !decision && !progress && !thumbnail && !playable) return null;
        return (
          <li key={item.revision} className="flex min-w-0 items-start gap-3 border-t py-3">
            <div className="grid shrink-0 gap-2">
              <span className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-muted-foreground">
                {update && goal.done ? (
                  <CircleCheckIcon aria-hidden className="size-4 text-primary" />
                ) : (
                  <FlagIcon aria-hidden className="size-4" />
                )}
                #{item.revision}
              </span>
              {thumbnail && (
                <div className="flex aspect-video w-20 items-center justify-center overflow-hidden rounded-md border bg-build-night sm:w-32 [&_img]:object-cover">
                  {thumbnail}
                </div>
              )}
            </div>
            <div className="grid min-w-0 flex-1 gap-1.5 wrap-anywhere">
              {progress && <p className="text-sm text-foreground">{progress}</p>}
              {update && (
                <p className="font-medium">
                  {goal.done && (
                    <span className="text-primary">
                      <T>Quest complete</T> ·{" "}
                    </span>
                  )}
                  {goal.phase} · {goal.objective}
                </p>
              )}
              {decision && <p className="leading-relaxed text-muted-foreground">{decision}</p>}
              {(playable || restorable) && (
                <div className="flex flex-wrap items-center gap-2">
                  {playable && version && (
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      disabled={disabled}
                      onClick={() => playable(version)}
                    >
                      <PlayIcon />
                      <T>Play</T>
                    </Button>
                  )}
                  {restorable && restore && (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={disabled}
                      onClick={() => restore(item)}
                    >
                      <RotateCcwIcon />
                      <T>Restore</T>
                    </Button>
                  )}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
