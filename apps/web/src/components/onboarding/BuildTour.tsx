import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BotIcon,
  ChevronDownIcon,
  CopyIcon,
  CompassIcon,
  Gamepad2Icon,
  MapIcon,
  MessageSquarePlusIcon,
  MicIcon,
  PencilLineIcon,
  PlayIcon,
  ScrollTextIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useBuildUsage } from "../../buildUsage";
import { BuildUsageDetails } from "../BuildUsageDetails";
import { BuildWordmark } from "../game-tools/BuildBrand";
import { CrewRoom } from "../games/CrewScene";
import { CoverArt } from "../games/GameCover";
import { GameLinks, useGameLinks } from "../games/GameLinks";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { toastManager } from "../ui/toast";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";

import { WelcomeExample } from "./WelcomeExample";
import { WelcomeIdea } from "./WelcomeIdea";

const exampleTitle = "Neon Rush";
const pages = ["idea", "crew", "panel", "play"] as const;

/** A local first look. Show the studio before asking the creator to connect anything. */
export function BuildWelcome({
  environmentId,
  isPrimary,
  idea,
  onIdeaChange,
  onStart,
}: {
  readonly environmentId: EnvironmentId;
  readonly isPrimary: boolean;
  readonly idea: string;
  readonly onIdeaChange: (text: string) => void;
  readonly onStart: (sharingAccepted: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const usage = useBuildUsage();
  // Hold the button until we know whether to ask, so it never starts sharing
  // under someone's click. A slow answer skips the question for this visit.
  const [skipSharing, setSkipSharing] = useState(false);
  const checking = isPrimary && usage.state === "loading" && !skipSharing;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- One bounded wait for the desktop's saved preference.
  useEffect(() => {
    if (!checking) return;
    const timer = window.setTimeout(() => setSkipSharing(true), 3000);
    return () => window.clearTimeout(timer);
  }, [checking]);
  const askSharing = isPrimary && usage.state === "undecided" && !skipSharing;
  const [share, setShare] = useState(true);
  const [saving, setSaving] = useState(false);
  const gt = useGT();
  const start = async () => {
    if (!askSharing) return onStart(false);
    setSaving(true);
    const saved = await usage.setSharing(share);
    if (!saved) {
      toastManager.add({ type: "error", title: gt`Could not save your sharing preference` });
    }
    onStart(saved && share);
  };
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both bg-build-night text-white">
      <div className="mx-auto flex min-h-full w-full max-w-[100rem] items-center">
        <div className="@container relative isolate w-full @3xl:py-14 @7xl:py-20">
          <WelcomeExample suspended={tourOpen || busy} />
          <div className="relative mx-auto max-w-lg px-5 pt-4 pb-6 text-center motion-safe:animate-step-in @3xl:mx-0 @3xl:w-[49%] @3xl:max-w-none @3xl:py-6 @3xl:pr-0 @3xl:pl-10 @6xl:pl-16 @7xl:py-10 @7xl:pl-20 @3xl:text-left">
            <h1 className="font-build tracking-tight">
              <span className="flex items-center justify-center gap-2 text-xl font-semibold text-build-ice @3xl:justify-start @5xl:text-2xl">
                <img src="/glitchless/mark.svg" alt="" width="34" height="34" />
                <T>Welcome to</T>
              </span>{" "}
              <span className="mt-2 block text-4xl leading-none font-extrabold tracking-tighter @md:text-5xl @5xl:text-6xl @7xl:text-7xl">
                <BuildWordmark welcome />
              </span>
            </h1>
            <p className="mx-auto mt-3 max-w-sm text-base leading-relaxed text-balance text-build-ice @3xl:mx-0 @5xl:max-w-md @5xl:text-lg">
              <T>Your AI crew builds a few versions. Play them and keep your favorite.</T>
            </p>
            <div className="mx-auto mt-5 max-w-md @3xl:mx-0 @5xl:mt-7">
              <WelcomeIdea
                environmentId={environmentId}
                value={idea}
                onChange={onIdeaChange}
                onBusyChange={setBusy}
              />
              <p className="mt-2 text-start text-sm leading-snug text-build-ice/80">
                <T>Optional. You can edit your idea after setup.</T>
              </p>
              {askSharing ? (
                <div className="mt-4 space-y-1 text-start text-build-ice [--foreground:var(--color-build-ice)] [--primary:var(--color-build-mint)] [--primary-foreground:var(--color-build-night)]">
                  <label className="flex w-fit cursor-pointer items-center gap-2 text-sm font-medium">
                    <Checkbox
                      variant="contrast"
                      checked={share}
                      disabled={saving}
                      onCheckedChange={setShare}
                    />
                    <T>Share usage data with Glitchless</T>
                  </label>
                  <div className="ps-6.5 text-build-ice/85 sm:ps-6">
                    <BuildUsageDetails />
                  </div>
                </div>
              ) : null}
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3 [--primary:var(--color-build-mint)] [--primary-foreground:var(--color-build-night)] [--contrast-foreground:var(--color-build-ice)] [--contrast-muted-foreground:var(--color-build-ice)] [--contrast-input:var(--color-slate-500)] [--popover:var(--color-build-sky)] [--contrast-accent:var(--color-build-sky)] @3xl:justify-start">
              <Button size="xl" disabled={busy || saving || checking} onClick={start}>
                {askSharing && share ? gt`Start and share` : gt`Get started`}
                <ArrowRightIcon aria-hidden />
              </Button>
              <BuildTour welcome disabled={busy || saving} onOpenChange={setTourOpen} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function BuildTour({
  welcome = false,
  disabled = false,
  onOpenChange,
}: {
  readonly welcome?: boolean;
  readonly disabled?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [selected, select] = useState(0);
  const last = step === pages.length - 1;
  const go = (index: number) => {
    setStep(index);
    select(0);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(visible) => {
        if (visible) go(0);
        setOpen(visible);
        onOpenChange?.(visible);
      }}
    >
      <DialogTrigger
        disabled={disabled}
        render={
          welcome ? <Button size="xl" variant="outline" /> : <Button size="sm" variant="ghost" />
        }
      >
        <MapIcon aria-hidden />
        <T>Take a tour</T>
      </DialogTrigger>
      <DialogPopup
        showCloseButton={false}
        bottomStickOnMobile={false}
        onKeyDownCapture={(event) => {
          if (
            !last ||
            event.key !== "F8" ||
            event.altKey ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          select(3);
        }}
      >
        <Tour step={step} selected={selected} select={select} />
        <DialogFooter className="flex-row items-center justify-between sm:justify-between">
          <Button size="sm" variant="ghost" disabled={step === 0} onClick={() => go(step - 1)}>
            <ArrowLeftIcon aria-hidden />
            <T>Back</T>
          </Button>
          <Button
            onClick={() => {
              if (!last) return go(step + 1);
              setOpen(false);
              onOpenChange?.(false);
            }}
          >
            {last ? (
              <T>Done</T>
            ) : (
              <>
                <T>Next</T>
                <ArrowRightIcon aria-hidden />
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

// A local example. The controls explain themselves without creating a project,
// starting an agent, opening the microphone or sending feedback to a real chat.
function Tour({
  step,
  selected,
  select,
}: {
  step: number;
  selected: number;
  select: (index: number) => void;
}) {
  const last = pages[step] === "play";
  const gt = useGT();
  const links = useGameLinks();
  const steps = {
    idea: {
      title: gt`Start with an idea`,
      intro: gt`Choose Add a game, then New game. Type or say what the player does.`,
      options: [
        {
          label: gt`Guided setup`,
          icon: CompassIcon,
          hint: gt`Glitchy asks a few questions to shape the first playable version.`,
        },
        {
          label: gt`Just prompt`,
          icon: PencilLineIcon,
          hint: gt`Already know what you want? Glitchy can start building from your description.`,
        },
      ],
    },
    crew: {
      title: gt`Meet your crew`,
      intro: gt`Ask Glitchy to try three tracks at once. Helpers can work on each one in parallel.`,
      options: [
        {
          label: gt`Crew studio`,
          icon: BotIcon,
          hint: gt`See what each helper is doing and which ones need your input.`,
        },
        {
          label: gt`Quest log`,
          icon: ScrollTextIcon,
          hint: gt`Check the current goal, review past decisions or save an idea for later.`,
        },
      ],
    },
    panel: {
      title: gt`Explore the game panel`,
      intro: gt`The gamepad in chat opens this panel. Try the buttons here to see what they do.`,
      options: [
        {
          ...links.references,
          hint: gt`Collect examples from other games to show Glitchy the look you want.`,
        },
        {
          ...links.assets,
          hint: gt`Review the art and sound your crew makes. Choose Keep or Redo.`,
        },
        {
          ...links.design,
          hint: gt`See the concept, rules and decisions the Historian keeps up to date.`,
        },
        {
          ...links.tools,
          hint: gt`The plug opens optional tools for art, music, voices and your game engine.`,
        },
      ],
    },
    play: {
      title: gt`Play and give feedback`,
      intro: gt`Try these controls on the sample. Press F8 or select Review to see how feedback works.`,
      options: [
        {
          label: gt`Play game`,
          icon: PlayIcon,
          hint: gt`Play opens the latest build. Use Versions to try other takes, compare them or revisit a saved build.`,
        },
        {
          label: gt`Versions`,
          icon: ChevronDownIcon,
          hint: gt`Choose Versions to revisit an earlier build without changing the current one.`,
        },
        {
          label: gt`Snapshot`,
          icon: CopyIcon,
          hint: gt`Try a separate copy of the work in progress. It may still have rough edges.`,
        },
        {
          label: gt`Review` + " · F8",
          icon: MessageSquarePlusIcon,
          hint: gt`In your game, type or dictate a note. Choose Send to Glitchy before leaving play.`,
        },
      ],
    },
  };
  const page = pages[step]!;
  const current = steps[page];
  const buttons = current.options.map((option, index) => ({
    ...option,
    selected: selected === index,
    run: () => select(index),
  }));
  const tools = page === "panel" ? buttons.pop() : undefined;
  const play = last ? buttons.shift() : undefined;
  return (
    <>
      <DialogHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <img src="/glitchless/glitchy.webp" alt="" className="size-7" />
            <span className="text-xs text-muted-foreground tabular-nums">
              {step + 1} / {pages.length}
            </span>
          </div>
          <DialogClose render={<Button size="sm" variant="ghost" />}>
            <T>Skip tour</T>
          </DialogClose>
        </div>
        <div className="flex gap-1" aria-hidden>
          {pages.map((title, index) => (
            <span
              key={title}
              className={
                index <= step ? "h-1 flex-1 rounded bg-primary" : "h-1 flex-1 rounded bg-muted"
              }
            />
          ))}
        </div>
      </DialogHeader>
      <DialogPanel key={step}>
        <div aria-live="polite" aria-atomic="true">
          <DialogTitle>{current.title}</DialogTitle>
          <DialogDescription className="mt-1">{current.intro}</DialogDescription>
        </div>
        <div className="overflow-hidden rounded-xl border bg-card text-card-foreground">
          {page === "crew" ? (
            <CrewRoom mode="swarm" preview effect="quiet" rows={[]} pose="working" />
          ) : tools ? (
            <div className="flex items-center gap-3 border-b bg-muted/40 px-3 py-3">
              <CoverArt value="rush" className="size-10 rounded-lg" />
              <span className="min-w-0 flex-1 truncate font-build font-bold">{exampleTitle}</span>
              <Gamepad2Icon aria-hidden className="size-5 text-primary" />
              <Button
                size="icon"
                aria-label={tools.label}
                aria-pressed={tools.selected}
                variant={tools.selected ? "default" : "outline"}
                onClick={tools.run}
              >
                <tools.icon aria-hidden />
              </Button>
            </div>
          ) : (
            <div className="relative isolate flex h-36 items-end overflow-hidden bg-build-night p-3 sm:h-44">
              <CoverArt
                value="rush"
                className="absolute top-[68%] left-0 -z-10 aspect-square h-auto w-full -translate-y-[67%]"
              />
              <div
                aria-hidden
                className="absolute inset-0 -z-10 bg-linear-to-t from-build-night/80 to-transparent to-75%"
              />
              {last && selected !== 3 ? (
                <span className="font-build text-2xl font-extrabold tracking-tight text-white">
                  {exampleTitle}
                </span>
              ) : (
                <div className="flex items-center gap-3 rounded-lg border border-white/20 bg-build-night/90 px-3 py-2 text-sm text-white">
                  <MicIcon aria-hidden className="size-4 shrink-0 text-build-mint" />
                  {last
                    ? gt`Make the first turn wider.`
                    : gt`A neon racing game where drifting charges a boost.`}
                </div>
              )}
            </div>
          )}
          <div className="p-2 pt-1">
            {play && (
              <Button
                size="xl"
                variant={play.selected ? "default" : "outline"}
                className="w-full"
                aria-pressed={play.selected}
                onClick={play.run}
              >
                <PlayIcon aria-hidden className="fill-current" />
                {play.label}
              </Button>
            )}
            <GameLinks items={buttons} />
          </div>
        </div>
        <p role="status" className="min-h-12 text-sm leading-relaxed text-pretty">
          {current.options[selected]?.hint}
        </p>
      </DialogPanel>
    </>
  );
}
