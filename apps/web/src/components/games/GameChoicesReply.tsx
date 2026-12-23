import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import { use, useEffect, useEffectEvent, useRef, useState, type ContextType } from "react";
import * as Schema from "effect/Schema";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ImagesIcon,
  PlayIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SquareSplitHorizontalIcon,
} from "lucide-react";
import { AssetReview, type AssetReviewRequest } from "@t3tools/contracts";
import { observeIntersection } from "~/lib/observeIntersection";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { projectEnvironment } from "~/state/projects";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { GameContext } from "./gameContext";
import { useGamePlay } from "./GamePlay";
import { GameVersionMenu } from "./GameVersionMenu";
import { useDesignImage } from "./GameDesignPage";
import { useAssetBoard } from "./useGameLibrary";

type Game = NonNullable<ContextType<typeof GameContext>>["game"];
type Picture = AssetReview["items"][number];
const sameBoard = Schema.toEquivalence(AssetReview);

// The message can name a view. Only the active game's launcher and the local
// board supply its choices, image grants and actions.
export function GameChoicesReply({
  mode,
  live = true,
}: {
  mode: "assets" | "versions";
  live?: boolean;
}) {
  const context = use(GameContext);
  if (!context) return null;
  const { game } = context;
  const key = JSON.stringify([
    game.environmentId,
    game.id,
    game.workspaceRoot,
    context.threadRef?.threadId,
  ]);
  return mode === "versions" ? (
    <Versions key={key} />
  ) : (
    <Assets key={key} game={game} live={live} />
  );
}

function Versions() {
  const gt = useGT();
  const compare = use(GameContext)?.onCompare;
  const play = useGamePlay();
  const [selection, select] = useState<string[]>([]);
  if (!play?.versions.length) return null;
  const { versions } = play;
  const first = versions.find((v) => v.id === selection[0]) ?? versions[0]!;
  const second =
    versions.find((v) => v.id === selection[1] && v.id !== first.id) ??
    versions.find((v) => v.id !== first.id);
  const pair = second ? [first, second] : [first];

  return (
    <section
      data-game-reply="versions"
      className="@container min-w-0 w-full max-w-xl space-y-2 rounded-xl border bg-card p-3 text-sm"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-medium">
          <SquareSplitHorizontalIcon aria-hidden className="size-4 text-primary" />
          <T>Game versions</T>
        </span>
        {compare && second && (
          <Button variant="ghost" size="sm-multiline" disabled={play.busy} onClick={compare}>
            <T>Compare versions</T>
          </Button>
        )}
      </header>
      <div className={second ? "grid gap-2 @[15rem]:grid-cols-2" : "grid"}>
        {pair.map((choice, i) => (
          <div
            key={choice.id}
            className="flex min-w-0 flex-col gap-2 rounded-lg border bg-background/60 p-2.5"
          >
            <div className="flex min-w-0 items-center gap-1.5">
              {second && (
                <span className="rounded bg-primary/10 px-1.5 py-0.5 text-xs font-semibold text-primary">
                  {i === 0 ? "A" : "B"}
                </span>
              )}
              <span className="min-w-0 font-medium leading-snug wrap-anywhere first-letter:uppercase">
                {choice.name}
              </span>
              {versions.length > 2 && (
                <div className="ml-auto">
                  <GameVersionMenu
                    choices={versions
                      .filter((v) => v.id !== pair[1 - i]?.id)
                      .map((v) => ({
                        ...v,
                        current: v.id === choice.id,
                        play: () => select(pair.map((entry, j) => (j === i ? v.id : entry.id))),
                      }))}
                    trigger={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={gt`Switch from ${{ version: choice.name }}`}
                      >
                        <ChevronDownIcon aria-hidden />
                      </Button>
                    }
                  />
                </div>
              )}
            </div>
            <span className="grow text-xs text-muted-foreground wrap-anywhere">
              {choice.detail ?? (choice.saved ? gt`Saved build` : gt`Browser`)}
            </span>
            <Button
              size="sm-multiline"
              variant={i === 0 ? "default" : "outline"}
              aria-label={gt`Play ${{ version: choice.name }}`}
              disabled={play.busy || choice.disabled || choice.current}
              onClick={choice.play}
            >
              <PlayIcon aria-hidden className="fill-current" />
              {choice.current ? gt`Playing` : gt`Play`}
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}

function Assets({ game, live }: { game: Game; live: boolean }) {
  // Reviewing works from any computer. The full board only opens on the one that has the files.
  const open = useAssetBoard();
  const allowed = useAtomValue(projectEnvironment.assetReview.permissionAtom(game.environmentId));
  return allowed ? <Review game={game} open={open} live={live} /> : null;
}

function Review({
  game,
  open,
  live,
}: {
  game: Game;
  open: (() => Promise<void>) | null;
  live: boolean;
}) {
  const gt = useGT();
  const owner = useOwnerWindow();
  const card = useRef<HTMLElement>(null);
  const reading = useRef<AbortController | null>(null);
  const review = useAtomCommand(projectEnvironment.assetReview, { reportFailure: false });
  const [board, show] = useState<AssetReview | null>();
  const [submitting, setSubmitting] = useState(false);
  const busy = submitting || board === undefined;
  const [path, select] = useState<string>();
  async function load(action: AssetReviewRequest, signal?: AbortSignal) {
    try {
      const result = await review(
        {
          environmentId: game.environmentId,
          input: { projectId: game.id, review: action },
        },
        signal ? { signal } : undefined,
      );
      return result._tag === "Success" ? result.value : null;
    } catch {
      return null;
    }
  }
  async function request(action: AssetReviewRequest) {
    reading.current?.abort();
    reading.current = null;
    setSubmitting(true);
    show(await load(action));
    setSubmitting(false);
  }
  const refresh = useEffectEvent(async () => {
    if (submitting || reading.current || (!live && board !== undefined)) return;
    const controller = new AbortController();
    reading.current = controller;
    const result = await load({ action: "list" }, controller.signal);
    if (controller.signal.aborted) return;
    reading.current = null;
    show((previous) => {
      if (!result) return previous ?? null;
      // Only the creator's next action clears a conflicting review.
      const next =
        previous?.status === "changed" && result.status === "ready"
          ? { ...result, status: previous.status }
          : result;
      return previous && sameBoard(previous, next) ? previous : next;
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Observe the existing board only while the card is visible. Only a click can start or change it.
  useEffect(() => {
    const node = card.current;
    if (!node) return;
    let inView = typeof IntersectionObserver === "undefined";
    let timer: number | undefined;
    const pause = () => {
      owner.clearInterval(timer);
      timer = undefined;
      reading.current?.abort();
      reading.current = null;
    };
    const sync = () => {
      if (!inView || owner.document.hidden) return pause();
      if (timer !== undefined) return;
      void refresh();
      if (live) timer = owner.setInterval(refresh, 3000);
    };
    const stop = observeIntersection(node, (entry) => {
      inView = entry.isIntersecting;
      sync();
    });
    owner.document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      stop();
      owner.document.removeEventListener("visibilitychange", sync);
      pause();
    };
  }, [owner, live]);
  const items = board?.items ?? [];
  const index = Math.max(
    0,
    items.findIndex((item) => item.path === path),
  );
  const selected = items[index];
  // Follow arrivals at the front until the creator browses or reviews a picture.
  const move = (delta: number) => {
    const next = (index + delta + items.length) % items.length;
    select(next === 0 ? undefined : items[next]?.path);
  };
  return (
    <section
      ref={card}
      data-game-reply="assets"
      aria-busy={busy}
      className="min-w-0 w-full max-w-xl space-y-2 rounded-xl border bg-card p-3 text-sm"
    >
      <header className="flex flex-wrap items-center justify-between gap-1">
        <span className="flex items-center gap-2 font-medium">
          <ImagesIcon aria-hidden className="size-4 text-primary" />
          <T>Recent art</T>
        </span>
        <div className="flex items-center gap-1">
          {open && board?.status !== "closed" && (
            <Button variant="ghost" size="sm-multiline" onClick={open}>
              <T>Open Assets</T>
            </Button>
          )}
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Refresh assets`}
            disabled={busy}
            onClick={() => void request({ action: "list" })}
          >
            <RefreshCwIcon aria-hidden />
          </Button>
        </div>
      </header>
      {board?.status === "changed" && (
        <p role="status" className="text-muted-foreground">
          <T>This picture or its review changed. Check the latest before choosing again.</T>
        </p>
      )}
      {selected ? (
        <>
          <PictureReview
            key={selected.key}
            game={game}
            picture={selected}
            busy={busy}
            request={request}
            pin={() => select(selected.path)}
          />
          {items.length > 1 && (
            <div className="flex items-center justify-center gap-3">
              <Button
                size="icon"
                variant="ghost"
                aria-label={gt`Previous picture`}
                disabled={busy}
                onClick={() => move(-1)}
              >
                <ChevronLeftIcon aria-hidden />
              </Button>
              <span aria-live="polite" className="tabular-nums text-muted-foreground">
                {index + 1} / {items.length}
              </span>
              <Button
                size="icon"
                variant="ghost"
                aria-label={gt`Next picture`}
                disabled={busy}
                onClick={() => move(1)}
              >
                <ChevronRightIcon aria-hidden />
              </Button>
            </div>
          )}
        </>
      ) : board?.status === "closed" ? (
        <Button
          size="sm-multiline"
          disabled={busy}
          onClick={() => void request({ action: "start" })}
        >
          <T>Review assets here</T>
        </Button>
      ) : (
        <p role="status" className="text-muted-foreground">
          {busy
            ? gt`Checking Assets…`
            : board
              ? gt`No pictures to review yet.`
              : gt`Couldn’t load the latest art. Refresh to try again.`}
        </p>
      )}
    </section>
  );
}

function PictureReview({
  game,
  picture,
  busy,
  request,
  pin,
}: {
  game: Game;
  picture: Picture;
  busy: boolean;
  request: (action: AssetReviewRequest) => Promise<void>;
  pin: () => void;
}) {
  const gt = useGT();
  const [loaded, setLoaded] = useState<string | null>();
  // Board files are relative to the project, even from a worktree thread.
  const image = useDesignImage(
    {
      environmentId: game.environmentId,
      threadId: null,
      cwd: game.workspaceRoot,
      revision: picture.key,
    },
    picture.path,
  );
  const vote = (action: "keep" | "redo") =>
    void request({ action: picture.verdict === action ? "clear" : action, key: picture.key });
  const kept = picture.verdict === "keep";
  const redo = picture.verdict === "redo";
  const name = picture.name || gt`Artwork`;
  const disabled = busy || image.waiting || image._tag !== "Success" || loaded !== image.url;
  return (
    <figure className="space-y-2" onFocusCapture={pin} onPointerDownCapture={pin}>
      <div className="grid aspect-video max-h-60 w-full place-items-center overflow-hidden rounded-lg bg-background/70">
        {image._tag === "Success" && loaded !== null ? (
          <img
            src={image.url}
            alt={name}
            referrerPolicy="no-referrer"
            className="size-full min-h-0 object-contain"
            onLoad={() => setLoaded(image.url)}
            onError={() => setLoaded(null)}
          />
        ) : (
          <span role="status" className="p-3 text-muted-foreground">
            {image._tag === "Loading" ? gt`Loading…` : gt`Picture unavailable`}
          </span>
        )}
      </div>
      <figcaption className="flex flex-wrap items-center justify-between gap-2">
        <span aria-live="polite" className="min-w-0 font-medium wrap-anywhere">
          {name}
        </span>
        <div className="flex flex-wrap gap-2">
          <Button
            aria-pressed={kept}
            variant={kept ? "default" : "outline"}
            size="sm-touch"
            disabled={disabled}
            onClick={() => vote("keep")}
          >
            <CheckIcon aria-hidden />
            {kept ? gt`Kept` : gt`Keep`}
          </Button>
          <Button
            aria-pressed={redo}
            variant={redo ? "default" : "outline"}
            size="sm-touch"
            disabled={disabled}
            onClick={() => vote("redo")}
          >
            <RotateCcwIcon aria-hidden />
            <T>Redo</T>
          </Button>
        </div>
      </figcaption>
    </figure>
  );
}
