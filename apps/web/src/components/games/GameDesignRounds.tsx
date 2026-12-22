import type { GameDirection, GameRound, GameRoundImage, GameRoundOption } from "@t3tools/contracts";
import { boardPaths, designChoiceMessage, designRounds } from "@t3tools/shared/gameDirection";
import { T, useGT, Var } from "gt-react";
import {
  ArrowDownIcon,
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  ImageIcon,
  LockKeyholeIcon,
  PlayIcon,
  ScanEyeIcon,
} from "lucide-react";
import { useState, type ContextType, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { useProjectEntriesQuery } from "../files/projectFilesQueryState";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import type { GameContext } from "./gameContext";
import { useHistorianEdit } from "./GameHistorian";

type Media = {
  thumbnail: (path: string, label: string) => ReactNode;
  verified: readonly string[];
};

type Props = Media & {
  saved: GameDirection;
  cwd: string;
  revision: string | null | undefined;
  context: NonNullable<ContextType<typeof GameContext>>;
};

const isPick = (option: GameRoundOption) => option.state === "Chosen" || option.state === "Locked";

export function GameDesignRounds({ context, saved, ...media }: Props) {
  const actions = useHistorianEdit(context.game, saved.revision);
  return <RoundArchive {...media} {...actions} saved={saved} context={context} />;
}

export function RoundArchive({
  context,
  saved,
  verified,
  thumbnail,
  cwd,
  revision,
  edit,
  busy,
}: Props & ReturnType<typeof useHistorianEdit>) {
  const gt = useGT();
  const { current, earlier } = designRounds(saved);
  const latest = current[0];
  const defaultOpen =
    latest?.options.some((o) => o.state === "Built") && !latest.options.some(isPick)
      ? undefined
      : latest?.id;
  const [fold, setFold] = useState({ initial: defaultOpen, open: defaultOpen });
  const open = fold.initial === defaultOpen ? fold.open : defaultOpen;
  if (!latest && !earlier.length) return null;
  const choose = async (roundId: string, optionId: string) => {
    if (!edit || !(await edit({ type: "choose", roundId, optionId }))) return;
    // These are the bounded IDs from the saved record. Nothing from the iframe
    // or the writer's display text can become a creator message.
    if (!context.onSendFeedback) return;
    try {
      await context.onSendFeedback(designChoiceMessage(roundId, optionId));
    } catch {
      toastManager.add({
        type: "warning",
        title: gt`Pick saved. The crew will see it on the next turn.`,
      });
    }
  };
  const renderRound = (round: GameRound, number: number, version?: string) => {
    const expanded = round.id === open;
    const winner = round.options.find(isPick) ?? round.options.find((o) => o.state === "Built");
    const details = {
      round,
      thumbnail,
      busy,
      choose: edit && !version ? choose : undefined,
      notify: !!context.onSendFeedback,
    };
    return (
      <section key={round.id} className="min-w-0 rounded-xl border bg-card/50">
        <button
          type="button"
          aria-expanded={expanded}
          className="flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-xl px-3 py-3 text-start hover:bg-muted/60 focus-visible:outline-ring sm:px-4"
          onClick={() => setFold({ initial: defaultOpen, open: expanded ? undefined : round.id })}
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-full border border-dashed border-primary/60 font-mono text-xs font-semibold text-primary">
            {String(number).padStart(2, "0")}
          </span>
          <span
            className={cn(
              "min-w-0 flex-1 font-build text-base leading-tight font-semibold",
              expanded && "text-lg sm:text-xl",
            )}
          >
            {version && (
              <span className="block text-xs font-medium text-muted-foreground">
                <T>
                  Version <Var>{version}</Var>
                </T>
              </span>
            )}
            {round.question}
            {!expanded && !version && winner && (
              <span className="mt-1 flex items-center gap-1 text-sm font-medium text-primary">
                <CheckIcon className="size-3" aria-hidden />
                {winner.state === "Built" ? (
                  <T>
                    Built · <Var>{winner.label}</Var>
                  </T>
                ) : (
                  winner.label
                )}
              </span>
            )}
          </span>
          <ChevronDownIcon
            aria-hidden
            className={cn("size-4 shrink-0", expanded && "rotate-180")}
          />
        </button>
        {expanded &&
          (round === latest || !round.images.length ? (
            <RoundSheet {...details} verified={verified} />
          ) : (
            <EarlierRound
              {...details}
              saved={saved}
              environmentId={context.game.environmentId}
              cwd={cwd}
              revision={revision}
            />
          ))}
      </section>
    );
  };
  return (
    <section className="grid min-w-0 gap-2" aria-label={gt`Design rounds`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="flex items-center gap-2 font-build text-xl font-semibold tracking-tight">
          <BookOpenIcon aria-hidden className="size-4 text-primary" />
          <T>Design rounds</T>
        </h3>
        {current.length > 1 && (
          <span className="text-xs text-muted-foreground">
            <T>Newest first</T>
          </span>
        )}
      </div>
      {current.map((round, index) => renderRound(round, current.length - index))}
      {earlier.length > 0 && (
        <details className="min-w-0 rounded-xl border border-border/60 bg-muted/20">
          <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-ring">
            <T>
              Earlier versions (<Var>{earlier.length}</Var>)
            </T>
          </summary>
          <div className="grid min-w-0 gap-2 px-2 pb-2">
            {earlier.map(({ round, version }, index) =>
              renderRound(round, earlier.length - index, version),
            )}
          </div>
        </details>
      )}
    </section>
  );
}

type Sheet = Media & {
  round: GameRound;
  choose: ((roundId: string, optionId: string) => Promise<void>) | undefined;
  notify: boolean;
  busy: boolean;
};

function EarlierRound({
  saved,
  environmentId,
  cwd,
  revision,
  ...sheet
}: Omit<Sheet, "verified"> &
  Pick<Props, "saved" | "cwd" | "revision"> & {
    environmentId: Props["context"]["game"]["environmentId"];
  }) {
  const files = useProjectEntriesQuery(
    environmentId,
    cwd,
    "",
    revision,
    undefined,
    undefined,
    boardPaths(saved, sheet.round.id),
  );
  return <RoundSheet {...sheet} verified={files.data?.designAssets ?? []} />;
}

function State({ state }: Pick<GameRoundOption, "state">) {
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-1 text-xs font-semibold",
        state === "Rejected"
          ? "text-destructive"
          : state === "Idea"
            ? "text-muted-foreground"
            : "text-primary",
      )}
    >
      {state === "Locked" && <LockKeyholeIcon className="size-3" aria-hidden />}
      {state === "Chosen" && <CheckIcon className="size-3" aria-hidden />}
      {state === "Built" && <PlayIcon className="size-3" aria-hidden />}
      {
        {
          Idea: <T>Idea</T>,
          Chosen: <T>Chosen</T>,
          Rejected: <T>Rejected</T>,
          Locked: <T>Locked</T>,
          Built: <T>Built</T>,
        }[state]
      }
    </span>
  );
}

function RoundSheet({ round, verified, thumbnail, choose, busy, notify }: Sheet) {
  const gt = useGT();
  const [focusId, focus] = useState<string>();
  const images = round.images.filter((image) => verified.includes(image.path));
  const pick = round.options.find(isPick);
  const selected =
    round.options.find((option) => option.id === focusId) ??
    pick ??
    round.options.find((option) => option.state === "Built") ??
    round.options[0];
  if (!selected) return null;
  const references = images.filter((image) => image.kind === "reference");
  const art = images.filter(
    (image) => image.kind !== "reference" && image.optionId === selected.id,
  );
  const unassigned = images.filter((image) => image.kind !== "reference" && !image.optionId);
  const hasArt = images.some((image) => image.kind !== "reference" && image.optionId);
  return (
    <div className="grid min-w-0 gap-4 px-3 pb-4 sm:px-4">
      {!!(round.references.length || references.length) && (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
            <span className="font-semibold text-primary">
              <T>Inspired by</T>
            </span>
            {[...new Set(round.references)].map((title) => (
              <span key={title} className="min-w-0 text-muted-foreground">
                {title}
              </span>
            ))}
          </div>
          {!!references.length && <Frames items={references} thumbnail={thumbnail} />}
        </div>
      )}
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-3">
        {round.options.map((option, index) => {
          const chosen = isPick(option);
          const rejected = option.state === "Rejected";
          const picture =
            !option.sketch &&
            images.find((image) => image.optionId === option.id && image.kind === "concept");
          const active = option === selected;
          const visual = (
            <>
              {picture ? (
                thumbnail(picture.path, picture.label)
              ) : (
                <Drawing option={option} index={index} />
              )}
              <span className="absolute start-1.5 bottom-1.5 rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white">
                {picture ? <T>Concept</T> : option.sketch ? <T>Sketch</T> : <T>Symbol</T>}
              </span>
              {rejected && (
                <svg
                  viewBox="0 0 160 90"
                  preserveAspectRatio="none"
                  aria-hidden
                  className="pointer-events-none absolute inset-0 size-full text-destructive"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                >
                  <path d="M15 7 Q68 42 146 83 M153 9 Q102 40 10 79" />
                </svg>
              )}
            </>
          );
          const frameClass =
            "relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg bg-build-night";
          return (
            <div
              key={option.id}
              className={cn(
                "flex min-w-0 flex-col gap-2 rounded-xl border bg-background/40 p-2.5",
                chosen && "border-primary bg-primary/5 ring-1 ring-primary",
              )}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-xs font-medium text-muted-foreground">
                  {String.fromCharCode(65 + index)}
                </span>
                <State state={option.state} />
              </div>
              {hasArt ? (
                <button
                  type="button"
                  aria-pressed={active}
                  aria-label={gt`Inspect ${{ option: option.label }}`}
                  className={cn(frameClass, "group cursor-pointer focus-visible:outline-ring")}
                  onClick={() => focus(option.id)}
                >
                  {visual}
                  <span
                    className={cn(
                      "absolute end-1.5 bottom-1.5 rounded p-1 text-white group-hover:bg-black",
                      active ? "bg-build-green" : "bg-black/70",
                    )}
                  >
                    <ScanEyeIcon className="size-4" aria-hidden />
                  </span>
                </button>
              ) : (
                <div className={frameClass}>{visual}</div>
              )}
              <div className="grid gap-1.5">
                <h4
                  className={cn(
                    "font-build text-base leading-tight font-semibold",
                    rejected && "line-through decoration-destructive/80",
                  )}
                >
                  {option.label}
                </h4>
                <p className="text-sm leading-snug">{option.play}</p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  <span className="font-medium">
                    <T>Risk</T>
                  </span>{" "}
                  · {option.risk}
                </p>
                {option.reason && !chosen && (
                  <p className="border-s-2 ps-2 text-xs">{option.reason}</p>
                )}
              </div>
              {choose && !chosen && (
                <div className="mt-auto flex flex-wrap">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    variant="outline"
                    aria-label={gt`Choose this · ${{ option: option.label }}`}
                    onClick={async () => {
                      await choose(round.id, option.id);
                      focus(undefined);
                    }}
                  >
                    <T>Choose this</T>
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {pick?.reason && (
        <p className="flex items-start gap-2 text-sm">
          <CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <span>
            <strong className="font-medium text-primary">
              <T>
                Why <Var>{pick.label}</Var> won
              </T>
            </strong>{" "}
            · {pick.reason}
          </span>
        </p>
      )}
      {choose && (
        <p className="text-xs text-muted-foreground">
          {notify ? (
            <T>Choosing an option saves it and tells the crew.</T>
          ) : (
            <T>Your pick will guide the crew on the next turn.</T>
          )}
        </p>
      )}
      {hasArt && (
        <Progression
          key={selected.id}
          selected={selected}
          index={round.options.indexOf(selected)}
          art={art}
          thumbnail={thumbnail}
        />
      )}
      {!!unassigned.length && <Frames items={unassigned} thumbnail={thumbnail} />}
    </div>
  );
}

// A missing sketch gets a labeled geometric symbol, never an invented scene.
const symbols = [
  "M80 9 L115 43 L80 77 L45 43 Z M80 20 L104 43 L80 66 L56 43 Z",
  "M45 69 L80 10 L115 69 Z M61 59 L80 27 L99 59 Z",
  "M48 44 A32 32 0 1 0 112 44 A32 32 0 1 0 48 44 M60 44 A20 20 0 1 0 100 44 A20 20 0 1 0 60 44",
  "M46 43 L63 14 L97 14 L114 43 L97 72 L63 72 Z M63 14 L97 72 M46 43 L114 43 M63 72 L97 14",
  "M50 14 H110 V74 H50 Z M50 44 L80 14 L110 44 L80 74 Z",
];
function Drawing({ option, index }: { option: GameRoundOption; index: number }) {
  const line = option.sketch ?? symbols[index];
  return (
    <svg aria-hidden className="size-full text-build-ice" viewBox="0 0 160 90" fill="none">
      <path
        d="M0 10H160 M0 20H160 M0 30H160 M0 40H160 M0 50H160 M0 60H160 M0 70H160 M0 80H160 M10 0V90 M20 0V90 M30 0V90 M40 0V90 M50 0V90 M60 0V90 M70 0V90 M80 0V90 M90 0V90 M100 0V90 M110 0V90 M120 0V90 M130 0V90 M140 0V90 M150 0V90"
        stroke="currentColor"
        strokeWidth=".5"
        opacity=".09"
      />
      <g
        className={cn("text-build-ice", isPick(option) && "text-build-mint")}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={line} transform="translate(.8 1.1)" opacity=".25" />
        <path d={line} />
      </g>
    </svg>
  );
}

function MediaLabel({ kind }: { kind: GameRoundImage["kind"] }) {
  return kind === "concept" ? (
    <T>Concept</T>
  ) : kind === "capture" ? (
    <T>In-game frame</T>
  ) : (
    <T>Reference</T>
  );
}

function Frames({ items, thumbnail }: Pick<Media, "thumbnail"> & { items: GameRoundImage[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map((item) => (
        <figure key={item.id} className="min-w-0">
          <div className="flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-build-night">
            {thumbnail(item.path, item.label)}
          </div>
          <figcaption className="mt-1 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              <MediaLabel kind={item.kind} />
            </span>{" "}
            · {item.label}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

function Arrow() {
  return (
    <div className="grid shrink-0 place-items-center self-center text-primary sm:mt-10 sm:self-start md:mt-14">
      <ArrowDownIcon aria-hidden className="size-4 sm:hidden" />
      <svg
        aria-hidden
        viewBox="0 0 44 22"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="hidden w-8 sm:block lg:w-11 rtl:-scale-x-100"
      >
        <path d="M2 17Q17 2 40 11M31 2L41 11L29 16" />
      </svg>
    </div>
  );
}

function Progression({
  selected,
  index,
  art,
  thumbnail,
}: Pick<Media, "thumbnail"> & { selected: GameRoundOption; index: number; art: GameRoundImage[] }) {
  const [conceptId, setConcept] = useState<string>();
  const [frameId, setFrame] = useState<string>();
  const group = (kind: "concept" | "capture") => {
    const list = art.filter((image) => image.kind === kind);
    const active =
      list.find((image) => image.id === (kind === "concept" ? conceptId : frameId)) ?? list[0];
    return (
      <figure className="grid min-w-0 gap-1">
        <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border border-dashed bg-build-night text-build-ice">
          {active ? (
            thumbnail(active.path, active.label)
          ) : (
            <span className="flex flex-wrap items-center justify-center gap-2 p-2 text-xs">
              <ImageIcon aria-hidden className="size-4" />
              {kind === "concept" ? <T>No concept yet</T> : <T>No capture yet</T>}
            </span>
          )}
        </div>
        <figcaption className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">
            <MediaLabel kind={kind} />
          </span>
          {active && <> · {active.label}</>}
        </figcaption>
        {list.length > 1 && (
          <div className="mt-1 flex flex-wrap gap-1.5">
            {list.map((image) => (
              <button
                type="button"
                key={image.id}
                aria-label={image.label}
                aria-pressed={image === active}
                className="flex aspect-video w-14 cursor-pointer items-center justify-center overflow-hidden rounded-md bg-build-night -outline-offset-2 aria-pressed:outline-2 aria-pressed:outline-primary"
                onClick={() => (kind === "concept" ? setConcept(image.id) : setFrame(image.id))}
              >
                {thumbnail(image.path, image.label)}
              </button>
            ))}
          </div>
        )}
      </figure>
    );
  };
  return (
    <div className="grid gap-2 border-t pt-4">
      <h4 className="font-build text-base font-semibold">{selected.label}</h4>
      <div className="grid min-w-0 items-start gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
        <figure className="grid min-w-0 gap-1">
          <div className="aspect-video overflow-hidden rounded-lg bg-build-night">
            <Drawing option={selected} index={index} />
          </div>
          <figcaption className="text-xs">
            {selected.sketch ? <T>Idea</T> : <T>Idea · symbol</T>}
          </figcaption>
        </figure>
        <Arrow />
        {group("concept")}
        <Arrow />
        {group("capture")}
      </div>
    </div>
  );
}
