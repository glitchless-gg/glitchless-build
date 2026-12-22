import { rememberSetup } from "./storyBrief";
import { T, useGT } from "gt-react";
import type { GameStarter } from "@t3tools/contracts";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronRightIcon,
  CompassIcon,
  PencilLineIcon,
  PanelsTopLeftIcon,
  MessagesSquareIcon,
  PlayIcon,
  UserRoundIcon,
  BoxIcon,
  RouteIcon,
  WaypointsIcon,
  CameraIcon,
  PaletteIcon,
  LoaderCircleIcon,
  FlagIcon,
  CheckIcon,
  type LucideIcon,
} from "lucide-react";
import { use, useEffect, useState, useSyncExternalStore } from "react";
import { gameEngineName } from "@t3tools/shared/gameSkills";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogHeader, DialogTitle, DialogPanel } from "../ui/dialog";
import { GameContext } from "./gameContext";
import { CoverArt } from "./GameCover";
import { saveCover, saveLook, useSavedCover, type CoverTile, type Cover } from "./coverStore";
import {
  useSetupChoices,
  type SetupGuide,
  type SetupStage,
  type SetupInput,
} from "./useSetupChoices";
import { useSetupArt, type SetupArtProvider } from "./useSetupArt";
import { dismissNewGame, pendingNewGame, subscribeNewGame } from "./newGameStart";
import { guidedGameDraft, startGameDraft, type StartKind, type ArtChoice } from "./gameBrief";

type Props = {
  begin?: ((text: string) => void) | undefined;
  leadAccount?: string | undefined;
  leadModel?: string | undefined;
  insert: (text: string) => void;
  focusComposer: () => void;
  starter?: GameStarter | undefined;
  imageTool?: string | undefined;
  guide?: SetupGuide | undefined;
  cardArt?: SetupArtProvider | undefined;
};
type Choice = {
  label: string;
  art?: CoverTile;
  custom?: boolean;
  hint?: string;
  icon?: LucideIcon;
};
type Step = "idea" | "move" | "view" | "mood";
const steps: readonly Step[] = ["idea", "move", "view", "mood"];
const chip =
  "min-w-0 max-w-full cursor-pointer rounded-lg border bg-card px-2 py-1.5 text-xs font-medium outline-none hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const actionStyle =
  "group flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-xl border bg-card text-left transition-colors hover:border-primary/70 hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-ring aria-pressed:border-primary aria-pressed:bg-primary/5";

function Illustration({
  pick,
  wide = false,
  art,
}: {
  pick: Choice;
  wide?: boolean;
  art?: Cover | undefined;
}) {
  const Icon = pick.icon;
  if (!art && !pick.art) return null;
  return (
    <span
      aria-hidden
      className={
        wide
          ? "relative block h-28 w-full overflow-hidden bg-build-night"
          : "relative block aspect-[1.6] w-full overflow-hidden bg-build-night"
      }
    >
      <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 transition-transform duration-200 motion-safe:group-hover:scale-105">
        <CoverArt
          value={art ?? pick.art ?? null}
          className="aspect-square h-auto w-full rounded-none ring-0"
        />
      </span>
      {Icon && (
        <span className="absolute bottom-2 left-2 rounded-lg border border-white/20 bg-build-night/90 p-1.5 text-build-mint">
          <Icon className="size-4" />
        </span>
      )}
    </span>
  );
}

export function GameWalkthrough({
  begin,
  leadAccount,
  leadModel,
  insert,
  focusComposer,
  starter,
  imageTool,
  cardArt,
  guide,
}: Props) {
  const context = use(GameContext);
  const game = context?.game;
  const saved = useSavedCover(game);
  const [saveState, setSaveState] = useState<"saving" | "error" | null>(null);
  const gt = useGT();
  const launch = useSyncExternalStore(
    subscribeNewGame,
    () => game && pendingNewGame(game.environmentId, game.id),
  );
  const [open, setOpen] = useState(() => !!launch && !launch.start);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- consume the project launch handoff once the draft has its chosen agent
  useEffect(() => {
    if (
      !game ||
      !launch?.ready ||
      !launch.start ||
      pendingNewGame(game.environmentId, game.id) !== launch
    )
      return;
    dismissNewGame(game.environmentId, game.id);
    const { idea, mode, engine, lead } = launch.start;
    const format = gameEngineName(engine);
    rememberSetup(game, [idea, format]);
    const message =
      mode === "guided" ? guidedGameDraft(idea, format, true, imageTool ? true : "auto") : idea;
    // A provider may disappear while the folder is being created. Keep the
    // draft for review instead of sending the idea to an unselected account.
    if (
      begin &&
      !launch.review &&
      (!lead || (lead.instanceId === leadAccount && lead.model === leadModel))
    )
      begin(message);
    else {
      insert(message);
      focusComposer();
    }
  }, [launch, game, begin, insert, focusComposer, imageTool, leadAccount, leadModel]);
  const [stage, setStage] = useState<"start" | Step | "review">("start");
  const [editing, setEditing] = useState(false);
  const [answers, setAnswers] = useState<Partial<Record<Step, Choice>>>({});
  const [custom, setCustom] = useState("");
  const [art, setArt] = useState<ArtChoice>("ask");
  const [engine, setEngine] = useState(context?.preferredEngine ?? "");
  const [dimension, setDimension] = useState("2D");
  const [players, setPlayers] = useState<"single" | "coop" | "versus">("single");
  const close = () => {
    if (game) dismissNewGame(game.environmentId, game.id);
    setOpen(false);
  };
  const titles = {
    start: gt`How should we start?`,
    idea: gt`What game do you have in mind?`,
    move: gt`What should players do first?`,
    view: gt`Where is the camera?`,
    mood: gt`How should it feel?`,
    review: gt`Your game so far`,
  };
  const labels = { idea: gt`Idea`, move: gt`First move`, view: gt`Camera`, mood: gt`Mood` };
  const playerChoices = { single: gt`Single player`, coop: gt`Co-op`, versus: gt`Competitive` };
  const ideas: Choice[] = [
    { art: "forge", label: gt`Defend a mythical shrine with towers` },
    { art: "garden", label: gt`Run a ramen shop for ghosts` },
    { art: "rush", label: gt`Race through a city at sunset` },
    { art: "orbit", label: gt`Rescue a crew lost in space` },
    { art: "forest", label: gt`Solve puzzles in a magic forest` },
    { art: "tide", label: gt`Sail through a storm to light a beacon` },
  ];
  const idea = answers.idea;
  const artKey = idea?.art;
  const brief: SetupInput = {
    stage: open ? stage : "start",
    idea: idea?.label,
    format: [dimension, playerChoices[players], engine.trim().slice(0, 64)]
      .filter(Boolean)
      .join(" · "),
    answers,
  };
  const suggestions = useSetupChoices(brief, guide);
  // These examples belong only to the six starter cards in manual mode.
  const moves = {
    forge: [gt`Place a tower at a bend`, gt`Combine two divine powers`, gt`Reroute the first wave`],
    garden: [gt`Serve a mysterious guest`, gt`Discover a secret recipe`, gt`Decorate a tiny shop`],
    rush: [gt`Drift around a hairpin`, gt`Find a rooftop shortcut`, gt`Beat a rival to the bridge`],
    orbit: [
      gt`Dock with a drifting ship`,
      gt`Trace a distress signal`,
      gt`Slingshot around a moon`,
    ],
    forest: [
      gt`Align a trail of mirrors`,
      gt`Follow a familiar through a portal`,
      gt`Wake a sleeping guardian`,
    ],
    tide: [gt`Navigate between reefs`, gt`Read a faded treasure map`, gt`Outrun a giant wave`],
  };
  const moveIcons = [RouteIcon, WaypointsIcon, FlagIcon] as const;
  const overhead = { label: gt`Top down`, hint: gt`See the whole field` };
  const angle = { label: gt`Isometric`, hint: gt`See height and depth` };
  const follow = { label: gt`Chase camera`, hint: gt`Follow the action` };
  const side = { label: gt`Side view` };
  const first = { label: gt`First person`, hint: gt`See through the character’s eyes` };
  const samples = {
    move: artKey ? moves[artKey].map((label) => ({ label })) : [],
    view:
      dimension === "3D"
        ? artKey === "forge" || artKey === "garden"
          ? [angle, overhead, follow]
          : [follow, first, angle]
        : [overhead, angle, side],
    mood: [
      { label: gt`Golden hour`, hint: gt`Warm and inviting` },
      { label: gt`After dark`, hint: gt`Cool and mysterious` },
      { label: gt`Neon rush`, hint: gt`Vivid and fast` },
    ],
  };
  function choices(key: SetupStage): Choice[] {
    const list = suggestions.enabled ? suggestions.options(key) : artKey ? samples[key] : [];
    return list.map((item, i) => ({
      ...item,
      icon: key === "move" ? (moveIcons[i] ?? FlagIcon) : key === "view" ? CameraIcon : PaletteIcon,
    }));
  }
  const options = {
    idea: ideas,
    move: choices("move"),
    view: choices("view"),
    mood: choices("mood"),
  };
  const drawings = useSetupArt({ ...brief, provider: cardArt, options });
  const boxArt = drawings.cover;
  const go = (next: typeof stage, edit = false) => {
    setCustom(
      next === "start" || next === "review" || !answers[next]?.custom
        ? ""
        : (answers[next]?.label ?? ""),
    );
    setStage(next);
    setEditing(edit);
  };
  const back = () => {
    if (editing) go("review");
    else if (stage === "review") go("mood");
    else if (stage !== "start") go(steps[steps.indexOf(stage) - 1] ?? "start");
  };
  const changeFormat = () => {
    if (!idea) return;
    setAnswers({ idea });
    if (stage !== "idea") {
      go("move");
      setCustom("");
    }
  };
  const pick = (key: Step, option?: Choice) => {
    if (key === "idea") {
      suggestions.confirm();
      drawings.confirm();
    }
    const reset = option?.label !== answers[key]?.label || option?.hint !== answers[key]?.hint;
    const following = steps[steps.indexOf(key) + 1] ?? "review";
    setAnswers((old) => {
      const next = { ...old };
      if (reset) for (const later of steps.slice(steps.indexOf(key) + 1)) delete next[later];
      if (option) next[key] = option;
      else delete next[key];
      return next;
    });
    go(editing && !reset ? "review" : following);
    if (reset) setCustom("");
  };
  const finish = (kind?: StartKind) => {
    if (kind && idea) {
      const details = [
        idea.label,
        dimension + " · " + playerChoices[players],
        ...steps.slice(1).flatMap((key) => {
          const choice = answers[key];
          return choice
            ? [labels[key] + " · " + choice.label + (choice.hint ? " (" + choice.hint + ")" : "")]
            : [];
        }),
      ];
      if (game) {
        rememberSetup(game, details, suggestions.enabled ? guide?.instanceId : undefined);
        void saveLook([game], {
          storyboard: {
            move: drawings.chosen("move") ?? null,
            view: drawings.chosen("view") ?? null,
            mood: drawings.chosen("mood") ?? null,
            cover: boxArt ?? null,
          },
        }).catch(() => setSaveState("error"));
      }
      insert(startGameDraft(kind, details.join("\n"), engine, art, imageTool));
    }
    close();
    focusComposer();
  };
  const [ask, setAsk] = useState(true);
  const [illustrate, setIllustrate] = useState(true);
  const useArt = cardArt ? drawings.enabled : !!imageTool && illustrate && !!begin && !editing;
  const useChoices = guide ? suggestions.enabled : ask;
  const cardPicker = () => {
    if (!custom.trim()) return;
    pick("idea", ideas.find((item) => item.label === custom.trim()) ?? customChoice(custom));
  };
  const start = () => {
    if (!begin || editing) return cardPicker();
    if (!custom.trim()) return;
    if (game) rememberSetup(game, [custom.trim(), brief.format]);
    close();
    begin(
      guidedGameDraft(custom, brief.format, useChoices, cardArt || imageTool ? useArt : "auto"),
    );
  };
  const controls = (
    <div className="flex flex-wrap gap-2">
      <label className="flex min-w-0 items-center gap-1.5">
        <BoxIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <select
          className={chip}
          aria-label={gt`Dimensions`}
          value={dimension}
          onChange={(e) => {
            setDimension(e.currentTarget.value);
            changeFormat();
          }}
        >
          <option value="2D">{gt`2D game`}</option>
          <option value="3D">{gt`3D game`}</option>
        </select>
      </label>
      <label className="flex min-w-0 items-center gap-1.5">
        <UserRoundIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <select
          className={chip}
          aria-label={gt`Players`}
          value={players}
          onChange={(e) => {
            changeFormat();
            setPlayers(
              e.currentTarget.value === "coop"
                ? "coop"
                : e.currentTarget.value === "versus"
                  ? "versus"
                  : "single",
            );
          }}
        >
          {Object.entries(playerChoices).map(([key, label]) => (
            <option value={key} key={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
  if (launch?.start) return null;
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => {
          go("idea");
          setOpen(true);
        }}
        aria-haspopup="dialog"
      >
        <CompassIcon aria-hidden className="text-primary" />
        <T>Guided setup</T>
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!value) close();
        }}
      >
        <DialogPopup className="max-w-2xl" initialFocus={false}>
          <DialogHeader>
            <div className="flex items-center gap-2 pr-7">
              {stage === "start" ? (
                <img src="/glitchless/glitchy.webp" className="size-11 object-contain" alt="" />
              ) : (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={gt`Back`}
                  onClick={back}
                >
                  <ArrowLeftIcon />
                </Button>
              )}
              <DialogTitle aria-live="polite">{titles[stage]}</DialogTitle>
            </div>
          </DialogHeader>
          <DialogPanel key={stage}>
            {stage === "start" ? (
              <div className="grid gap-3 pb-1 sm:grid-cols-2">
                {(
                  [
                    {
                      label: gt`Guided setup`,
                      art: "forest",
                      hint: begin
                        ? gt`Answer a few questions. Glitchy will capture the design and build a prototype.`
                        : gt`Pick an idea, a first move and a look. Change any choice before you build.`,
                      icon: CompassIcon,
                    },
                    {
                      label: gt`Just prompt`,
                      art: "orbit",
                      hint: gt`Already have a vision? Describe it directly to Glitchy.`,
                      icon: PencilLineIcon,
                    },
                  ] as const
                ).map((item, index) => (
                  <button
                    key={item.label}
                    type="button"
                    className={actionStyle}
                    onClick={() => (index === 0 ? go("idea") : finish())}
                    aria-label={item.label}
                  >
                    <Illustration pick={item} wide />
                    <span className="p-4">
                      <strong className="block font-build text-lg">{item.label}</strong>
                      <span className="mt-1 block text-sm leading-snug text-muted-foreground">
                        {item.hint}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex min-w-0 flex-col gap-4 pb-1">
                {stage === "idea" && (
                  <div className="grid gap-2">
                    <input
                      className="w-full rounded-xl border border-primary/50 bg-background px-4 py-3 text-base focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      aria-label={gt`Write my own`}
                      value={custom}
                      maxLength={500}
                      onChange={(e) => setCustom(e.currentTarget.value)}
                      placeholder={gt`Describe your game…`}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          e.stopPropagation();
                          start();
                        }
                      }}
                    />
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {controls}
                  {stage !== "review" && (stage !== "idea" || !begin || editing) && (
                    <div aria-hidden className="flex gap-1">
                      {steps.map((key, i) => (
                        <span
                          key={key}
                          className={
                            i <= steps.indexOf(stage)
                              ? "h-1 w-6 rounded-full bg-primary"
                              : "h-1 w-6 rounded-full bg-muted"
                          }
                        />
                      ))}
                    </div>
                  )}
                </div>
                {stage === "idea" && (
                  <div className="grid gap-3">
                    <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                      {(guide || begin) && (
                        <label className="flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            className="size-4 accent-primary"
                            checked={useChoices}
                            onChange={(event) => {
                              setAsk(event.currentTarget.checked);
                              suggestions.toggle(event.currentTarget.checked);
                            }}
                          />
                          <T>Glitchy suggests choices</T>
                        </label>
                      )}
                      {(cardArt || (imageTool && begin)) && (
                        <label className="flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            className="size-4 accent-primary"
                            checked={useArt}
                            onChange={(event) => {
                              setIllustrate(event.currentTarget.checked);
                              drawings.toggle(event.currentTarget.checked);
                            }}
                          />
                          <T>Glitchy illustrates</T>
                        </label>
                      )}
                    </div>
                    {useArt && (cardArt || begin) && (
                      <span className="text-xs text-muted-foreground">
                        {begin && !editing
                          ? cardArt
                            ? gt`Uses one concept image in chat or up to three generations for cards.`
                            : gt`Uses one concept image in chat.`
                          : gt`Uses up to 3 image generations from your account for setup and box art.`}
                      </span>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" disabled={!custom.trim()} onClick={start}>
                        {begin && !editing ? gt`Start with Glitchy` : gt`Next`}
                        <ArrowRightIcon />
                      </Button>
                      {begin && !editing && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={!custom.trim()}
                          onClick={cardPicker}
                        >
                          <T>Choose cards</T>
                        </Button>
                      )}
                    </div>
                  </div>
                )}
                {stage !== "idea" && (drawings.drawing || drawings.failure) && (
                  <div
                    role="status"
                    className="flex items-center justify-between gap-2 text-xs text-muted-foreground"
                  >
                    <span>
                      {drawings.failure === "limit"
                        ? gt`Glitchy’s image limit reached. You can keep choosing.`
                        : drawings.failure
                          ? {
                              busy: gt`Glitchy is already illustrating a set of cards.`,
                              account: gt`Reconnect your image tool to illustrate cards.`,
                              unsupported: gt`This connection doesn’t offer image generation.`,
                              timeout: gt`Glitchy took too long to draw these cards.`,
                              unavailable: gt`Card art unavailable. You can keep choosing.`,
                            }[drawings.failure]
                          : gt`Glitchy is drawing the cards. You can choose now.`}
                    </span>
                    {drawings.failure && drawings.retry && (
                      <Button type="button" size="xs" variant="ghost" onClick={drawings.retry}>
                        <T>Retry art</T>
                      </Button>
                    )}
                    {drawings.drawing && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => drawings.toggle(false)}
                      >
                        <T>Stop new art</T>
                      </Button>
                    )}
                  </div>
                )}
                {stage !== "review" ? (
                  <>
                    {stage !== "idea" && idea && (
                      <button
                        type="button"
                        className="flex min-w-0 items-center gap-2 text-left text-sm text-muted-foreground hover:text-primary"
                        onClick={() => go("idea")}
                      >
                        <CoverArt value={boxArt ?? artKey ?? null} className="size-6 rounded-md" />
                        <span className="truncate">{idea.label}</span>
                        <PencilLineIcon className="size-3.5 shrink-0" />
                      </button>
                    )}
                    {stage !== "idea" && suggestions.loading && guide && (
                      <div
                        role="status"
                        className="flex items-center justify-center gap-2 rounded-xl border border-primary/20 bg-primary/5 px-4 py-9 text-sm text-foreground"
                      >
                        <LoaderCircleIcon
                          aria-hidden
                          className="size-4 shrink-0 text-primary motion-safe:animate-spin"
                        />
                        {gt`Glitchy is thinking up three choices…`}
                      </div>
                    )}
                    {stage !== "idea" && suggestions.failed && (
                      <div
                        role="status"
                        className="flex items-center justify-between gap-3 rounded-xl border bg-card p-3 text-sm"
                      >
                        <span>
                          <T>Couldn’t get suggestions. Write your own or skip this step.</T>
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={suggestions.retry}
                        >
                          <T>Try again</T>
                        </Button>
                      </div>
                    )}
                    {stage !== "idea" && !suggestions.enabled && !artKey && (
                      <p className="text-sm text-muted-foreground">
                        {guide
                          ? gt`Suggestions are off. Write your own or skip this step.`
                          : gt`Connect a model for suggestions, or write your own.`}
                      </p>
                    )}
                    <div
                      className={
                        stage === "idea"
                          ? "grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3"
                          : "grid gap-2 sm:grid-cols-3 sm:gap-3"
                      }
                    >
                      {options[stage].map((choice, index) => {
                        const chosen =
                          (stage === "idea" && begin && !editing
                            ? custom
                            : answers[stage]?.label) === choice.label;
                        const Icon = choice.icon ?? CompassIcon;
                        const picture = drawings.current?.[index];
                        return (
                          <button
                            key={choice.label}
                            type="button"
                            aria-label={choice.label}
                            aria-pressed={chosen}
                            onClick={() =>
                              stage === "idea" && begin && !editing
                                ? setCustom(choice.label)
                                : pick(stage, choice)
                            }
                            className={
                              actionStyle +
                              (stage === "idea" ? "" : " max-sm:flex-row max-sm:items-center")
                            }
                          >
                            {stage === "idea" ? (
                              <Illustration pick={choice} />
                            ) : picture ? (
                              <CoverArt
                                value={picture}
                                className="m-2 size-20 rounded-lg sm:m-0 sm:aspect-square sm:h-auto sm:w-full sm:rounded-none"
                              />
                            ) : (
                              <span
                                aria-hidden
                                className="ml-3 mt-0 flex shrink-0 items-center gap-2 text-primary sm:mt-3"
                              >
                                <Icon className="size-5" />
                                <span className="hidden text-xs font-semibold tabular-nums sm:block">
                                  0{index + 1}
                                </span>
                              </span>
                            )}
                            <span className="flex min-w-0 w-full items-center justify-between gap-1 px-3 py-2.5 wrap-anywhere">
                              <span className="min-w-0">
                                <strong className="block text-sm leading-snug">
                                  {choice.label}
                                </strong>
                                {choice.hint && (
                                  <span className="mt-1 block text-xs text-muted-foreground">
                                    {choice.hint}
                                  </span>
                                )}
                              </span>
                              {chosen && <CheckIcon className="size-4 shrink-0 text-primary" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {stage !== "idea" && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          className="min-w-0 grow basis-32 rounded-lg border bg-background px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          aria-label={gt`Write my own`}
                          value={custom}
                          maxLength={160}
                          onChange={(e) => setCustom(e.currentTarget.value)}
                          placeholder={gt`Or write your own…`}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              e.stopPropagation();
                              if (custom.trim()) pick(stage, customChoice(custom));
                            }
                          }}
                        />
                        {custom.trim() ? (
                          <Button type="button" onClick={() => pick(stage, customChoice(custom))}>
                            <T>Next</T>
                            <ArrowRightIcon />
                          </Button>
                        ) : (
                          <Button type="button" variant="ghost" onClick={() => pick(stage)}>
                            <T>Skip</T>
                          </Button>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="grid gap-1.5">
                      {steps.map((key) => (
                        <button
                          key={key}
                          type="button"
                          className="flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border bg-card p-2 text-left hover:border-primary/60 focus-visible:outline-2 focus-visible:outline-ring"
                          onClick={() => go(key, true)}
                        >
                          <span className="shrink-0">
                            <CoverArt
                              value={
                                (key === "idea" ? boxArt : drawings.chosen(key)) ??
                                answers[key]?.art ??
                                null
                              }
                              className="size-10 rounded-lg"
                            />
                          </span>
                          <span className="min-w-0 grow">
                            <span className="block text-xs text-muted-foreground">
                              {labels[key]}
                            </span>
                            <strong className="line-clamp-2 text-sm wrap-anywhere">
                              {answers[key]?.label ?? gt`Decide later`}
                            </strong>
                          </span>
                          <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
                        </button>
                      ))}
                    </div>
                    {boxArt && game && (
                      <div className="flex items-center gap-3 rounded-lg border bg-card p-2">
                        <CoverArt value={boxArt} className="size-14 rounded-lg" />
                        <div className="min-w-0 grow">
                          <strong className="block text-sm">
                            <T>Library box art</T>
                          </strong>
                          <span role="status" className="block text-xs text-muted-foreground">
                            {saveState === "error"
                              ? gt`Couldn’t save the cover. Try again.`
                              : gt`Only in your game and thread lists.`}
                          </span>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={saved === boxArt || saveState === "saving"}
                          onClick={async () => {
                            setSaveState("saving");
                            try {
                              await saveCover([game], boxArt);
                              setSaveState(null);
                            } catch {
                              setSaveState("error");
                            }
                          }}
                        >
                          {saved === boxArt
                            ? gt`Saved`
                            : saved
                              ? gt`Replace cover`
                              : gt`Use as box art`}
                        </Button>
                      </div>
                    )}
                    {starter?.engine === "custom" && (
                      <input
                        className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                        aria-label={gt`Game engine`}
                        placeholder={gt`Custom engine (optional)`}
                        maxLength={64}
                        value={engine}
                        onChange={(e) => setEngine(e.currentTarget.value)}
                      />
                    )}
                    <label className="flex items-center justify-between gap-2 text-sm">
                      <T>Game art</T>
                      <select
                        className={chip + " max-w-[70%]"}
                        value={art === "native" && !imageTool ? "ask" : art}
                        onChange={(e) => {
                          const value = e.currentTarget.value;
                          setArt(value === "native" || value === "assets" ? value : "ask");
                        }}
                      >
                        <option value="ask">{gt`Ask first`}</option>
                        {imageTool && <option value="native">{gt`Let Glitchy illustrate`}</option>}
                        <option value="assets">{gt`My assets only`}</option>
                      </select>
                    </label>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {(
                        [
                          ["mockup", PanelsTopLeftIcon, gt`Try a mockup first`],
                          ["interview", MessagesSquareIcon, gt`Interview me first`],
                          ["play", PlayIcon, gt`Build the first playable`],
                        ] as const
                      ).map(([kind, Icon, label]) => (
                        <Button
                          key={kind}
                          type="button"
                          size="sm"
                          variant={kind === "mockup" ? "default" : "outline"}
                          onClick={() => finish(kind)}
                          className="h-auto min-h-10 whitespace-normal"
                        >
                          <Icon aria-hidden />
                          {label}
                        </Button>
                      ))}
                    </div>
                    <p className="text-center text-xs text-muted-foreground">
                      <T>Review your request in chat before sending.</T>
                    </p>
                  </>
                )}
              </div>
            )}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

function customChoice(value: string): Choice {
  return {
    label: value.trim(),
    custom: true,
  };
}
