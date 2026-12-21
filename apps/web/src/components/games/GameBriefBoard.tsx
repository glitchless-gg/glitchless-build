import { CrewThemeButton } from "./CrewThemesPanel";
import { SpectatorControls } from "./GameSpectator";
import { GameDesignPage, useDesignImage, type DesignImageSource } from "./GameDesignPage";
import { storyboardWithArt } from "./gameStoryboardDocument";
import { GameDesignRounds } from "./GameDesignRounds";
import { GameDesignPoster } from "./GameDesignPoster";
import { libraryPreview, useGameLibrary, useAssetBoard } from "./useGameLibrary";
import { useGamePlay } from "./GamePlay";
import { useProjectEntriesQuery } from "../files/projectFilesQueryState";
import { GameChoices, type GameDirection, type ProjectEntry } from "@t3tools/contracts";
import { boardPaths, type DirectionProposal } from "@t3tools/shared/gameDirection";
import { gameEngineName } from "@t3tools/shared/gameSkills";
import * as Schema from "effect/Schema";
import { T, useGT, useLocale } from "gt-react";
import {
  BotIcon,
  TargetIcon,
  Maximize2Icon,
  Minimize2Icon,
  PlayIcon,
  PaletteIcon,
  Gamepad2Icon,
  GalleryHorizontalEndIcon,
  ImagesIcon,
  ArrowUpRightIcon,
  BrushIcon,
  PanelsTopLeftIcon,
  SettingsIcon,
} from "lucide-react";
import { use, useRef, useState, type ContextType } from "react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogHeader, DialogPanel, DialogTitle } from "../ui/dialog";
import { CoverArt } from "./GameCover";
import { useSavedCover, useStoryImage } from "./coverStore";
import { GameContext } from "./gameContext";
import { HistorianReview } from "./GameHistorian";
import { DesignFeedback } from "./GameHistory";
import { QuestActivity } from "./GameQuestLog";
import { DirectionEditor, type BoardPage } from "./GameDirection";
import { GameTech } from "./GameTech";
import { gameRequests } from "./gameRequests";
import { designArtRequest } from "./gameBrief";
import { toastManager } from "../ui/toast";
import { ensureLocalApi } from "../../localApi";

import {
  StorySetup,
  historianKey,
  setupKey,
  storyEvidence,
  storySources,
  submittedSetup,
} from "./storyBrief";
import { storyboardConcepts, type StoryTake } from "./storyboard";

const Snapshot = Schema.NullOr(Schema.Struct({ version: Schema.String, cards: GameChoices }));
type Props = {
  threadId: DesignImageSource["threadId"];
  cwd: string;
  entries: readonly ProjectEntry[];
  revision: string | null | undefined;
  takes: StoryTake[];
  saved: GameDirection | undefined;

  close: () => void;
  proposal: DirectionProposal | undefined;
  initialPage?: BoardPage;
};
type Context = NonNullable<ContextType<typeof GameContext>>;

export function GameBriefBoard(props: Props) {
  const game = use(GameContext);
  return game ? <Overview {...props} context={game} /> : null;
}

function ReferencePreview({ src, label }: { src: string; label: string }) {
  const [failed, fail] = useState(false);
  return failed ? null : (
    <img
      alt={label}
      src={src}
      loading="lazy"
      referrerPolicy="no-referrer"
      className="aspect-video w-24 shrink-0 rounded-lg border bg-build-night object-contain sm:w-44"
      onError={() => fail(true)}
    />
  );
}

function Capture({
  source,
  path,
  label,
}: {
  source: DesignImageSource;
  path: string;
  label: string;
}) {
  const [failed, fail] = useState(false);
  const asset = useDesignImage(source, path);
  return asset._tag === "Success" && !failed ? (
    <img
      className="h-full w-full object-contain"
      src={asset.url}
      alt={label}
      referrerPolicy="no-referrer"
      onError={() => fail(true)}
    />
  ) : (
    <span className="p-4 text-sm text-white">{label}</span>
  );
}

function Overview({
  context,
  threadId,
  entries,
  cwd,
  revision,
  saved,
  takes,
  close,
  proposal,
  initialPage,
}: Props & { context: Context }) {
  const gt = useGT();
  const locale = useLocale();
  const { game, storyMessages: messages = [], storyWriter } = context;
  const { environmentId, title } = game;
  const imageSource = { environmentId, cwd, threadId, revision };
  const [historian, setHistorian] = useLocalStorage(historianKey(game), true, Schema.Boolean);
  const [initial] = useLocalStorage(setupKey(game), { choices: [] }, StorySetup);
  const { setup, share } = storySources(initial, submittedSetup(messages), storyWriter?.instanceId);
  const { latest, gallery, capturedUpdate, references } = storyEvidence(
    messages,
    cwd,
    entries,
    saved,
    context.research,
  );
  const [page, show] = useState<BoardPage>(proposal ? "decisions" : (initialPage ?? "story"));
  const [choice, select] = useState<string>();
  const design = saved?.design;
  const storyboard = saved?.storyboard && storyboardWithArt(saved.storyboard);
  const rounds = useRef<HTMLDivElement>(null);
  const [summary, setSummary] = useState(false);
  const illustrated = storyboard && !summary;
  const [expanded, expand] = useState(false);
  const presenting = expanded && page === "story" && !!illustrated;
  const sizeLabel = presenting ? gt`Restore panel size` : gt`Maximize panel`;
  const progress = design?.progress ?? storyboard?.progress;
  const lastSave = saved?.historianSavedAt === undefined ? null : new Date(saved.historianSavedAt);
  const play = useGamePlay();
  const viewer = useGameLibrary(
    environmentId,
    page === "art" && references.some((item) => item.id !== "link"),
    close,
  );
  const library = viewer?.open;
  const board = useAssetBoard(close);
  const assets = useProjectEntriesQuery(
    environmentId,
    cwd,
    "",
    revision,
    undefined,
    undefined,
    boardPaths(saved && storyboard ? { ...saved, storyboard } : saved),
    design?.version ?? "latest",
  );
  const verified = assets.data?.designAssets ?? [];
  const cover = useSavedCover(game);
  const art = [
    { value: useStoryImage(game, "cover") ?? cover, label: gt`Box art` },
    { value: useStoryImage(game, "move"), label: gt`First move` },
    { value: useStoryImage(game, "view"), label: gt`Camera` },
    { value: useStoryImage(game, "mood"), label: gt`Mood` },
  ].filter((a) => a.value);
  const posters = takes.flatMap((t) =>
    t.poster && !gallery.some((p) => p.path === t.poster)
      ? [{ path: t.poster, label: t.name }]
      : [],
  );
  const concepts = storyboardConcepts(entries).map((e) => ({
    path: e.path + "/concept.png",
    label: e.path.slice(8, -7).replaceAll("-", " "),
  }));
  // Existing games may have captures but no inline chat attachments. Show
  // named design frames only, never every unrelated image in the project.
  const named = new Set(design?.beats?.map((step) => step.image));
  const walkthrough = (design?.beats ?? []).flatMap((beat) =>
    beat.image && verified.includes(beat.image) ? [{ path: beat.image, label: beat.label }] : [],
  );
  const artwork = gt`Artwork`;
  const capture = gt`In-game frame`;
  const discovered = (assets.data?.storyVisuals ?? []).map((path) => {
    const kind = path.startsWith("art/") ? artwork : capture;
    const name = path
      .split("/")
      .at(-1)
      ?.replace(/(?:-preview)?\.[^.]+$/, "")
      .replace(/^\d+[-_ ]/, "")
      .replace(/[_-]/g, " ");
    return { path, label: name ? kind + " · " + name : kind };
  });
  const visuals = [...walkthrough, ...discovered];
  const frames = entries
    .filter(
      (e) =>
        e.kind === "file" &&
        !e.ignored &&
        !named.has(e.path) &&
        /^(?:design|screenshot|storyboard|concept|key-art)(?:[-_][a-z0-9_-]+)?\.(?:png|webp|jpe?g)$/i.test(
          e.path,
        ) &&
        ![...gallery, ...posters].some((p) => p.path === e.path),
    )
    .sort((a, b) => a.path.length - b.path.length)
    .slice(0, 10)
    .map((e) => ({
      path: e.path,
      label:
        design?.beats?.find((step) => step.image === e.path)?.label ??
        e.path.replace(/\.[^.]+$/, "").replaceAll("-", " "),
    }));
  const pictures = [
    ...[...visuals, ...frames, ...concepts, ...gallery, ...posters]
      .filter((item) => !named.has(item.path) || verified.includes(item.path))
      .filter((p, i, all) => all.findIndex((item) => item.path === p.path) === i)
      .map((p) => ({
        key: p.path,
        path: p.path,
        label: p.label,
        value: null,
      })),
    ...art.map((a) => ({ key: a.label, label: a.label, path: null, value: a.value })),
  ];
  const selected = pictures.find((p) => p.key === choice) ?? pictures[0];
  const engine =
    saved?.engine ||
    context.preferredEngine ||
    (context.starter?.engine && context.starter.engine !== "undecided"
      ? gameEngineName(context.starter.engine)
      : "");
  const note = saved?.current || (saved?.previous ? undefined : latest?.current || setup[0]);
  // Read previously saved card summaries for older games. Opening the board
  // no longer spawns a separate structured-output generation.
  const direction = JSON.stringify({
    current: saved?.current || undefined,
    engine: engine || undefined,
    startingChoices:
      share && setup.length && !saved?.previous ? setup.join("\n").slice(0, 960) : undefined,
  }).slice(0, 3000);
  const version = JSON.stringify([locale, title, direction, saved?.revision]);
  const [snapshot] = useLocalStorage(setupKey(game) + ":summary", null, Snapshot);
  const current = snapshot?.version === version ? snapshot.cards : null;
  const draft = (message: string) => {
    if (context.onDraft?.(message)) close();
    else
      toastManager.add({
        type: "info",
        title: gt`The message box is busy. Try again when it’s ready.`,
      });
  };
  const fields = [
    { title: gt`Genre`, Icon: TargetIcon },
    { title: gt`Art style`, Icon: PaletteIcon },
    { title: gt`Mechanics`, Icon: Gamepad2Icon },
  ];

  const pages = {
    story: gt`Story`,
    tech: gt`Tech`,
    art: gt`Art`,
    decisions: gt`Quest log`,
  } as const;
  const idea = note || latest?.current || "";
  const firstSentence = idea.split(/(?<=[.!?])\s+/)[0] ?? "";
  const pitch =
    design?.pitch ??
    (firstSentence.length > 120
      ? firstSentence.slice(0, 116).replace(/\s+\S*$/, "") + "…"
      : firstSentence);
  const story = design
    ? ""
    : pitch === firstSentence
      ? idea.slice(firstSentence.length).trim()
      : idea;
  const tags = [
    ...new Set(
      [
        design?.genre,
        engine,
        ...(setup[1]?.split(" · ") ?? []).slice(0, 2),
        takes.find((t) => t.path === context.chosenVersion)?.name,
      ].filter(Boolean),
    ),
  ];
  const chipLabels = [
    ...new Set(
      tags.flatMap(
        (t) =>
          t
            ?.split(/[,·]+/)
            .map((v) => v.trim())
            .filter(Boolean) ?? [],
      ),
    ),
  ].filter(
    (t, _, all) =>
      t === design?.genre ||
      !all.some((other) => other !== t && other.toLowerCase().includes(t.toLowerCase())),
  );
  const proposed = proposal ?? latest;
  const status =
    context.starter &&
    {
      deferred: gt`SDK pending`,
      off: gt`Glitchless off`,
      missing: gt`Check SDK setup`,
      linked: gt`SDK linked`,
      native: gt`SDK included`,
      starter: gt`SDK included`,
    }[context.starter.status];
  const thumbnail = (path: string, label: string) => (
    <Capture key={path} source={imageSource} path={path} label={label} />
  );
  const picture = (item: (typeof pictures)[number]) =>
    item.path ? (
      thumbnail(item.path, item.label)
    ) : (
      <CoverArt value={item.value} className="size-full object-contain" />
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className={presenting ? "max-w-none" : "max-w-5xl"} initialFocus={false}>
        <DialogHeader className="min-w-0">
          <DialogTitle>
            <span className="flex min-w-0 items-center gap-2 max-sm:text-base">
              <PanelsTopLeftIcon className="hidden size-5 text-primary sm:block" />
              <span className="min-w-0 truncate">
                <T>Game design</T>
              </span>
              <span className="ms-auto me-7 flex shrink-0 items-center gap-1.5">
                {page === "story" && illustrated && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={sizeLabel}
                    title={sizeLabel}
                    aria-pressed={presenting}
                    onClick={() => expand(!presenting)}
                  >
                    {presenting ? <Minimize2Icon aria-hidden /> : <Maximize2Icon aria-hidden />}
                  </Button>
                )}
                {play && (
                  <Button
                    type="button"
                    size="sm"
                    aria-label={play.playLabel}
                    disabled={!play.canPlay}
                    onClick={() => {
                      close();
                      play.play();
                    }}
                  >
                    <PlayIcon aria-hidden className="fill-current" />
                    <span className="max-sm:hidden">{play.playLabel}</span>
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant={page === "settings" ? "default" : "outline"}
                  aria-label={gt`Game settings`}
                  title={gt`Game settings`}
                  aria-pressed={page === "settings"}
                  onClick={() => {
                    expand(false);
                    show("settings");
                  }}
                >
                  <SettingsIcon aria-hidden />
                  <span className="max-sm:hidden">
                    <T>Settings</T>
                  </span>
                </Button>
              </span>
            </span>
          </DialogTitle>
          {page !== "story" ? (
            <h2 className="truncate font-build text-xl font-bold tracking-tight">
              {design?.title ?? title}
            </h2>
          ) : (
            !illustrated &&
            !design && (
              <div
                className={
                  selected
                    ? "grid min-w-0 grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[40%_minmax(0,1fr)] sm:gap-x-6"
                    : "grid min-w-0 gap-3"
                }
              >
                {selected && (
                  <button
                    type="button"
                    onClick={() => show("art")}
                    aria-label={gt`Art` + " · " + selected.label}
                    className="flex aspect-square w-full cursor-pointer items-center justify-center overflow-hidden rounded-xl bg-build-night ring-1 ring-border hover:ring-primary focus-visible:outline-ring sm:row-span-2 sm:aspect-video"
                  >
                    {picture(selected)}
                  </button>
                )}
                <div className={selected ? "min-w-0 space-y-2 sm:self-end" : "min-w-0 space-y-2"}>
                  <h2 className="truncate font-build text-xl font-bold tracking-tight sm:text-2xl">
                    {title}
                  </h2>
                  <div className="flex flex-wrap items-center gap-1">
                    {tags.map((t) => (
                      <span
                        key={t}
                        className="max-w-full truncate rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
                <p className="self-start text-sm leading-relaxed wrap-anywhere max-sm:col-span-full">
                  {pitch || gt`What do you play as, and what makes the first minute fun?`}
                </p>
              </div>
            )
          )}
          <div className={presenting ? "hidden" : "grid grid-cols-[1fr_1fr_1fr_1.25fr] border-b"}>
            {(["story", "tech", "art", "decisions"] as const).map((id) => (
              <button
                type="button"
                key={id}
                aria-pressed={page === id}
                onClick={() => show(id)}
                className="flex min-w-0 cursor-pointer items-center justify-center gap-1 border-b-2 border-transparent px-1 py-2 text-xs font-medium wrap-anywhere text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-ring aria-pressed:border-primary aria-pressed:text-primary sm:text-sm"
              >
                {pages[id]}
                {id === "decisions" && proposed && (
                  <span className="size-1.5 shrink-0 rounded-full bg-primary" />
                )}
              </button>
            ))}
          </div>
        </DialogHeader>
        <DialogPanel className="min-h-48 wrap-anywhere">
          {page === "settings" && (
            <div className="grid min-w-0 gap-4">
              <section className="flex flex-wrap items-center gap-2">
                <h3 className="me-auto font-medium">
                  <T>Crew</T>
                </h3>
                {context.onStudio && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      close();
                      context.onStudio?.();
                    }}
                  >
                    <BotIcon />
                    <T>Crew studio</T>
                  </Button>
                )}
                <CrewThemeButton onDrafted={close} />
              </section>
              <label className="flex cursor-pointer items-start gap-3 border-t pt-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-1 accent-primary"
                  checked={historian}
                  aria-label={gt`Game Historian`}
                  onChange={(event) => setHistorian(event.currentTarget.checked)}
                />
                <span className="grid gap-1">
                  <strong className="font-semibold">
                    <T>Game Historian</T>
                  </strong>
                  <span className="text-muted-foreground">
                    <T>
                      Starting with your next message, send game milestones to your Writer to update
                      the design and quest log in the background. Uses model quota.
                    </T>
                  </span>
                </span>
              </label>
              {context.spectator && <SpectatorControls view={context.spectator} />}
            </div>
          )}
          {page === "story" && (
            <article aria-label={gt`Game design`} className="grid min-w-0 gap-4">
              {!presenting && saved?.historian && (
                <HistorianReview
                  game={game}
                  revision={saved.revision}
                  historian={saved.historian}
                />
              )}
              {!presenting && (saved?.quest || progress || lastSave) && (
                <button
                  type="button"
                  onClick={() => show("decisions")}
                  className="flex min-w-0 cursor-pointer items-center gap-3 rounded-xl border border-primary/20 bg-primary/5 px-3 py-2.5 text-start hover:bg-primary/10"
                >
                  <TargetIcon aria-hidden className="size-4 shrink-0 text-primary" />
                  <span
                    className="grid min-w-0 flex-1 gap-1 text-sm wrap-anywhere"
                    aria-live="polite"
                  >
                    {saved?.quest && (
                      <span className="font-medium">
                        <span className="text-primary">
                          {saved.quest.done ? <T>Quest complete</T> : saved.quest.phase} ·{" "}
                        </span>
                        {saved.quest.objective}
                      </span>
                    )}
                    {progress && <span className="text-muted-foreground">{progress}</span>}
                    {lastSave && (
                      <time
                        className="text-xs text-muted-foreground"
                        dateTime={lastSave.toISOString()}
                      >
                        {gt`Historian saved ${{ time: lastSave.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) }}`}
                      </time>
                    )}
                  </span>
                  <ArrowUpRightIcon aria-hidden className="size-4 shrink-0 text-primary" />
                </button>
              )}
              {!presenting && storyboard && (
                <div className="flex w-fit max-w-full flex-wrap items-center gap-1 rounded-lg bg-muted/60 p-1">
                  <Button
                    size="sm"
                    type="button"
                    variant={summary ? "ghost" : "secondary"}
                    aria-pressed={!summary}
                    onClick={() => setSummary(false)}
                  >
                    <T>Storyboard</T>
                  </Button>
                  <Button
                    size="sm"
                    type="button"
                    variant={summary ? "secondary" : "ghost"}
                    aria-pressed={summary}
                    onClick={() => setSummary(true)}
                  >
                    <T>Summary</T>
                  </Button>
                  {!!saved?.rounds?.length && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        rounds.current?.focus({ preventScroll: true });
                        rounds.current?.scrollIntoView({ block: "start" });
                      }}
                    >
                      <T>Rounds</T>
                    </Button>
                  )}
                </div>
              )}
              {illustrated ? (
                <GameDesignPage
                  expanded={presenting}
                  {...imageSource}
                  page={storyboard}
                  visuals={visuals}
                  record={{
                    design,
                    phase: saved?.quest?.done ? gt`Quest complete` : saved?.quest?.phase,
                    objective: saved?.quest?.objective,
                    ideas: saved?.ideas?.map((item) => item.text) ?? [],
                    progress,
                    decision: design?.decision,
                    palette: design?.palette,
                  }}
                  verified={verified}
                />
              ) : (
                <>
                  {design && (
                    <GameDesignPoster
                      key={JSON.stringify(design.beats?.map((beat) => beat.label) ?? [])}
                      design={design}
                      draft={context.onDraft ? draft : undefined}
                      tags={chipLabels}
                      pictures={pictures.map((p) => ({
                        key: p.key,
                        label: p.label,
                        media: picture(p),
                      }))}
                      show={show}
                      illustrate={
                        context.onDraft
                          ? () =>
                              draft(
                                `Illustrate the current Game design. ${designArtRequest} Save distinct original frames for the main player actions as design-*.png in the game root. Attach each image in chat. Give the Writer the verified names and actions to update the interactive storyboard with short captions and a diagram of the core loop. Keep source out of chat. Keep gameplay unchanged.`,
                              )
                          : undefined
                      }
                    />
                  )}
                  {!design && current && (
                    <div className="grid gap-3 sm:grid-cols-3">
                      {fields.map(({ title: heading, Icon }, i) => (
                        <section className="min-w-0 max-sm:border-b max-sm:pb-3" key={heading}>
                          <h3 className="flex items-center gap-2 text-xs font-semibold text-primary">
                            <Icon className="size-4" />
                            {heading}
                          </h3>
                          <p className="mt-2 text-base font-semibold">{current[i]?.label}</p>
                          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                            {current[i]?.hint}
                          </p>
                        </section>
                      ))}
                    </div>
                  )}
                  {story && (
                    <p className="text-sm leading-relaxed text-muted-foreground whitespace-pre-wrap">
                      {story}
                    </p>
                  )}
                  {setup.length > 2 && (
                    <details className="border-t pt-3 text-sm" open={!current && !saved?.current}>
                      <summary className="cursor-pointer font-semibold">
                        <T>Starting choices</T>
                      </summary>
                      <ul className="mt-2 space-y-1 text-muted-foreground">
                        {setup.slice(2).map((p) => (
                          <li key={p}>{p}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {proposed && !design && (
                    <button
                      type="button"
                      className="flex w-full cursor-pointer items-center gap-3 rounded-lg border border-primary/20 bg-primary/5 p-3 text-left text-sm hover:border-primary/60"
                      onClick={() => show("decisions")}
                    >
                      <span className="line-clamp-2 min-w-0 grow">{proposed.change}</span>
                      <span className="text-xs font-semibold text-primary">
                        <T>Proposed direction</T>
                      </span>
                    </button>
                  )}
                </>
              )}
              {!!saved?.rounds?.length && (
                <div ref={rounds} tabIndex={-1} className="min-w-0 scroll-mt-3 outline-none">
                  <GameDesignRounds
                    context={context}
                    saved={saved}
                    verified={verified}
                    thumbnail={thumbnail}
                    cwd={cwd}
                    revision={revision}
                  />
                </div>
              )}
              {!presenting && <QuestActivity />}
            </article>
          )}
          {page === "tech" && (
            <div className="grid gap-3 text-sm">
              <GameTech
                cwd={cwd}
                revision={revision}
                game={context}
                takes={takes}
                status={status}
                design={design}
                libraryUsed={references.some((r) => r.id !== "link")}
                draft={draft}
              />
              {capturedUpdate && (
                <details className="rounded-lg border px-3 py-2">
                  <summary className="cursor-pointer font-medium">
                    <T>Latest capture</T>
                  </summary>
                  <p className="mt-2 leading-relaxed text-muted-foreground">{capturedUpdate}</p>
                </details>
              )}
            </div>
          )}
          {page === "art" && (
            <>
              {(board || library || context.onDraft) && (
                <div className="flex flex-wrap gap-2">
                  {library && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void library()}
                    >
                      <ImagesIcon />
                      <T>References</T>
                      <ArrowUpRightIcon />
                    </Button>
                  )}
                  {board && (
                    <Button type="button" size="sm" onClick={() => void board()}>
                      <GalleryHorizontalEndIcon />
                      <T>Assets</T>
                      <ArrowUpRightIcon />
                    </Button>
                  )}
                  {context.onDraft && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          draft(
                            "Create one original concept image for this game with a connected, included image tool. Apply our current art direction. Use a new top-level PNG or WebP and attach it in chat for Game design. Ask before extra cost. Leave gameplay unchanged.",
                          )
                        }
                      >
                        <BrushIcon />
                        <T>Make concept art</T>
                        <ArrowUpRightIcon />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => draft(gameRequests.references)}
                      >
                        <ImagesIcon />
                        <T>Find and save references</T>
                        <ArrowUpRightIcon />
                      </Button>
                    </>
                  )}
                </div>
              )}
              {design ? (
                <p className="text-sm leading-relaxed">{design.art}</p>
              ) : (
                current?.[1] && (
                  <p className="text-sm text-muted-foreground">
                    <strong className="text-foreground">{current[1].label}</strong> ·{" "}
                    {current[1].hint}
                  </p>
                )
              )}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {pictures.map((p) => (
                  <button
                    type="button"
                    key={p.key}
                    onClick={() => select(p.key)}
                    aria-pressed={p === selected}
                    className="min-w-0 cursor-pointer overflow-hidden rounded-lg border text-left text-xs text-muted-foreground hover:border-primary/60 focus-visible:outline-ring aria-pressed:border-primary aria-pressed:text-primary"
                  >
                    <span
                      className="flex aspect-video items-center justify-center overflow-hidden bg-build-night"
                      aria-hidden
                    >
                      {picture(p)}
                    </span>
                    <span className="block truncate px-2 py-1.5">{p.label}</span>
                  </button>
                ))}
              </div>
              {references.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">
                    <T>Gameplay references</T>
                  </h3>
                  {references.map((item) => {
                    const preview = libraryPreview(viewer?.port, item.id);
                    return (
                      <div
                        key={item.id === "link" ? item.url : item.id}
                        className="flex min-w-0 items-start gap-3 border-t py-3 text-sm"
                      >
                        {preview && (
                          <ReferencePreview key={preview} src={preview} label={item.title} />
                        )}
                        <div className="min-w-0 flex-1 space-y-1.5 wrap-anywhere">
                          <button
                            type="button"
                            className="flex cursor-pointer items-center gap-2 text-left font-medium hover:text-primary"
                            onClick={() => void ensureLocalApi().shell.openExternal(item.url)}
                          >
                            {item.title} · {item.host}{" "}
                            <ArrowUpRightIcon className="size-4 shrink-0" />
                          </button>
                          <p className="text-muted-foreground">{item.lesson}</p>
                          {item.id === "link" ? (
                            <span className="text-xs text-muted-foreground">
                              <T>Source only</T>
                            </span>
                          ) : library ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="max-w-full"
                              onClick={() => void library(item.id)}
                            >
                              <ImagesIcon />{" "}
                              <span className="truncate">
                                <T>References</T> · {item.id}
                              </span>{" "}
                              <ArrowUpRightIcon />
                            </Button>
                          ) : (
                            <code className="select-text text-xs text-primary">
                              <T>References</T> · {item.id}
                            </code>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </section>
              )}
            </>
          )}
          <div className={presenting ? "hidden" : "contents"}>
            <DirectionEditor
              media={{
                verified,
                thumbnail,
                play: play
                  ? (path) => {
                      if (verified.includes(path)) {
                        close();
                        play.playPage(path);
                      }
                    }
                  : undefined,
              }}
              initialBrief={note ?? ""}
              game={game}
              close={close}
              page={page}
              show={show}
              proposal={proposed}
            />
          </div>
        </DialogPanel>
        <DesignFeedback
          key={JSON.stringify([environmentId, game.id])}
          game={game}
          writer={storyWriter}
          revision={saved?.revision ?? 0}
          visible={
            !!(saved?.current || design || storyboard) && (page === "story" || page === "art")
          }
        />
      </DialogPopup>
    </Dialog>
  );
}
