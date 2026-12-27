import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useAtomValue } from "@effect/atom-react";
import type { GameDirection } from "@t3tools/contracts";
import { part, plural, useGT, T } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowUpToLineIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  CircleDashedIcon,
  CircleIcon,
  EyeOffIcon,
  FlagIcon,
  GripVerticalIcon,
  LightbulbIcon,
  MonitorIcon,
  PlayIcon,
  UserRoundIcon,
  WifiOffIcon,
  FlameIcon,
} from "lucide-react";
import { redactBroadcastText } from "../../broadcast/broadcastText";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useThreadPopout } from "../../threadPopoutStore";
import { Button } from "../ui/button";
import { sampleWorkspace } from "./coverStore";
import { GameCover } from "./GameCover";
import { DevinCloudButton } from "./DevinCloud";
import { ComputerName } from "./ComputerName";
import type { StudioGame, StudioItem } from "./gameActivity";
import { GameSync } from "./GameSync";
import { StudioNotice } from "./StudioAttention";
import type { StudioPlayTarget as Target } from "./studioPlay";
import { useQuietMinutes } from "./useStudioActivity";

function GameObjective({
  entry,
  broadcast,
  direction,
}: {
  readonly entry: StudioGame;
  readonly broadcast: boolean;
  readonly direction: GameDirection | undefined;
}) {
  const gt = useGT();
  const quest = direction?.quest;
  const objective = quest && !quest.done ? quest.objective : undefined;
  // A parked idea is a suggestion, and shouldn't displace a live request or a finished run.
  const idea = entry.status === "idle" && !objective ? direction?.ideas?.[0]?.text : undefined;
  const text = objective ?? idea ?? (entry.status === "ready" ? gt`Review changes` : undefined);
  if (!text) return null;
  const Icon = idea ? LightbulbIcon : FlagIcon;
  return (
    <span className="mt-0.5 flex min-w-0 items-start gap-1.5 text-sm leading-snug text-muted-foreground">
      <Icon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-primary" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {quest && !quest.done && (
          <span className="sr-only">
            {broadcast ? redactBroadcastText(quest.phase) : quest.phase}{" "}
          </span>
        )}
        <span className="font-semibold text-primary">{idea ? gt`Idea` : gt`Next`}</span>{" "}
        {broadcast ? redactBroadcastText(text) : text}
      </span>
    </span>
  );
}

function GameState({
  status,
  hypercook,
}: {
  readonly status: StudioGame["status"];
  readonly hypercook?: boolean | undefined;
}) {
  const gt = useGT();
  const {
    label,
    icon: Icon,
    style,
  } = {
    attention: { label: gt`Needs you`, icon: UserRoundIcon, style: "text-warning-foreground" },
    ready: { label: gt`Ready`, icon: CheckCircle2Icon, style: "text-success-foreground" },
    working: hypercook
      ? { label: gt`Hypercooking`, icon: FlameIcon, style: "text-hypercook-foreground" }
      : { label: gt`Cooking`, icon: CircleDashedIcon, style: "text-info-foreground" },
    idle: { label: gt`Idle`, icon: CircleIcon, style: "text-muted-foreground" },
    offline: { label: gt`Offline`, icon: WifiOffIcon, style: "text-muted-foreground" },
  }[status];
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold", style)}>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  );
}

export function StudioGameCard({
  entry,
  name,
  computer,
  broadcast,
  masked,
  target,
  dragId,
  controls,
  onOpen,
  onOpenChat,
  onPlay,
}: {
  readonly entry: StudioGame;
  readonly name: string;
  readonly computer: string | undefined;
  readonly broadcast: boolean;
  readonly masked: boolean;
  readonly target: Target | undefined | null;
  readonly dragId: number;
  readonly controls:
    | {
        index: number;
        count: number;
        move: (index: number) => void;
        hide: () => void;
      }
    | undefined;
  readonly onOpen: () => void;
  readonly onOpenChat: (thread: StudioItem["thread"]) => void;
  readonly onPlay: (target: Target) => void;
}) {
  const gt = useGT();
  const { game, thread, status, helpers } = entry;
  const settings = useAtomValue(
    serverEnvironment.settingsValueAtom(thread?.environmentId ?? game.environmentId),
  );
  const direction = settings?.projectSettingsOverrides[thread?.projectId ?? game.id]?.gameDirection;
  const popped = useThreadPopout(target?.ref ?? null);
  const { notice, work } = entry;
  // While it waits for an answer, silence is expected.
  const asking = notice === "approval" || notice === "input" || notice === "request";
  const minutes = useQuietMinutes(asking || status === "offline" ? undefined : work);
  const play = !popped && status !== "offline" && target;
  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: dragId, disabled: !controls });
  const cover =
    "size-18 self-center rounded-lg @md/studio:@xs/card:size-26 @md/studio:@sm/card:size-30";
  return (
    <li
      ref={setNodeRef}
      data-tour={game.workspaceRoot === sampleWorkspace ? "cooking" : undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "@container/card relative flex min-w-0 flex-col rounded-xl border bg-card hover:border-primary/50 focus-within:border-primary motion-reduce:transition-none!",
        isDragging && "z-10 border-primary shadow-lg",
      )}
    >
      <div className="relative flex w-full min-w-0 flex-1 items-center gap-3 px-3 py-2 @md/studio:py-3 @sm/card:gap-4">
        <GameCover game={game} className={cover} />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <button
            type="button"
            onClick={onOpen}
            disabled={status === "offline"}
            className="flex w-full min-w-0 flex-col gap-1 text-start after:absolute after:inset-0 after:rounded-xl enabled:cursor-pointer focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
          >
            <span className="flex min-w-0 items-center justify-between gap-1">
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                {status === "attention" && entry.notice ? (
                  <StudioNotice kind={entry.notice} />
                ) : (
                  <GameState status={status} hypercook={entry.hypercook} />
                )}
                {entry.cooking && status !== "working" && (
                  <GameState status="working" hypercook={entry.hypercook} />
                )}
              </span>
              {status !== "offline" && (
                <ChevronRightIcon
                  className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
                  aria-hidden
                />
              )}
            </span>
            <span className="line-clamp-2 font-build text-base leading-snug font-semibold [overflow-wrap:anywhere] @xs/card:text-lg">
              {name}
            </span>
            {computer && (
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                <MonitorIcon aria-hidden className="size-3.5 shrink-0" />
                <ComputerName name={computer} className="truncate" />
              </span>
            )}
            {!masked && status !== "offline" && (
              <GameObjective entry={entry} broadcast={broadcast} direction={direction} />
            )}
            {status === "idle" && !thread && (
              <span className="text-xs font-medium text-primary">{gt`New thread`}</span>
            )}
            {helpers > 0 && (
              <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="flex -space-x-1" aria-hidden>
                  {[0, 1, 2].slice(0, helpers).map((index) => (
                    <span
                      key={index}
                      data-crew="helper"
                      style={{ backgroundPositionX: `${((index * 120 + 44) / 540) * 100}%` }}
                    />
                  ))}
                </span>
                <span className="truncate">{gt`${plural({ helpers }, { one: part`${{ helpers }} helper`, other: part`${{ helpers }} helpers` })}`}</span>
              </span>
            )}
          </button>
          {!controls && (
            <div className="flex flex-wrap items-center gap-1.5 empty:hidden">
              {work && minutes !== null && (
                <span className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  {gt`No update for ${{ minutes }} min`}
                  <Button
                    size="sm"
                    variant="outline"
                    className="relative"
                    onClick={() => onOpenChat(work.lead)}
                  >
                    <T>Open chat</T>
                  </Button>
                </span>
              )}
              {play && (
                <Button
                  size="sm"
                  className="relative max-w-full min-w-0 self-start"
                  aria-label={gt`Play ${{ name }}`}
                  onClick={() => onPlay(play)}
                >
                  <PlayIcon aria-hidden />
                  <span className="truncate">
                    {!broadcast && "label" in play ? gt`Play ${{ version: play.label }}` : gt`Play`}
                  </span>
                </Button>
              )}
              <DevinCloudButton
                placement="card"
                source={{ game, thread, name, quest: direction?.quest }}
              />
              {game.workspaceRoot !== sampleWorkspace && (
                <GameSync
                  placement="card"
                  environmentId={thread?.environmentId ?? game.environmentId}
                  projectId={thread?.projectId ?? game.id}
                  name={name}
                />
              )}
            </div>
          )}
        </div>
      </div>
      {controls && (
        <div className="flex items-center gap-0.5 border-t px-2 py-1.5">
          <span
            ref={setActivatorNodeRef}
            {...listeners}
            aria-hidden
            className="flex size-9 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground active:cursor-grabbing"
          >
            <GripVerticalIcon className="size-5" />
          </span>
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label={gt`Move ${{ name }} to top`}
            disabled={!controls.index}
            onClick={() => controls.move(0)}
          >
            <ArrowUpToLineIcon aria-hidden />
          </Button>
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label={gt`Move ${{ name }} up`}
            disabled={!controls.index}
            onClick={() => controls.move(controls.index - 1)}
          >
            <ArrowUpIcon aria-hidden />
          </Button>
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label={gt`Move ${{ name }} down`}
            disabled={controls.index === controls.count - 1}
            onClick={() => controls.move(controls.index + 1)}
          >
            <ArrowDownIcon aria-hidden />
          </Button>
          <Button
            variant="ghost-muted"
            size="sm"
            className="ms-auto min-w-0"
            aria-label={gt`Hide ${{ name }} from Studio`}
            onClick={controls.hide}
          >
            <EyeOffIcon aria-hidden />
            <span className="truncate">
              <T>Hide</T>
            </span>
          </Button>
        </div>
      )}
    </li>
  );
}
