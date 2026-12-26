import type { WrappedReport } from "@t3tools/shared/wrappedReport";
import { T, useGT } from "gt-react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  PauseIcon,
  PlayIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";

import { Button } from "../ui/button";
import type { CardFrame } from "./shareCard";
import { ShareStep } from "./ShareStep";
import {
  BusiestSlide,
  CrewSlide,
  DaysSlide,
  EnginesSlide,
  FeedbackSlide,
  HoursSlide,
  KindsSlide,
  ModelSlide,
  PlaytestsSlide,
  SessionSlide,
  ShelfSlide,
  type SlideId,
  slideSeconds,
  slidesOf,
  slideStyle,
  TitleSlide,
  TopGameSlide,
} from "./slides";

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const SHUTTERS = 10;
/** A finger that moved further than this was a swipe, not a tap. */
const TAP_SLOP = 12;
const SWIPE = 44;

const SLIDE: Record<
  Exclude<SlideId, "finale">,
  (props: { readonly report: WrappedReport }) => ReactNode
> = {
  shelf: ShelfSlide,
  kinds: KindsSlide,
  engines: EnginesSlide,
  topGame: TopGameSlide,
  playtests: PlaytestsSlide,
  feedback: FeedbackSlide,
  crew: CrewSlide,
  busiest: BusiestSlide,
  model: ModelSlide,
  days: DaysSlide,
  hours: HoursSlide,
  session: SessionSlide,
  title: TitleSlide,
};

/** Plays the slides of a finished report. The report must not change while it plays. */
export function WrappedStory({
  report,
  appearance,
  onClose,
}: {
  readonly report: WrappedReport;
  readonly appearance: CardFrame;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const slides = slidesOf(report);
  const last = slides.length - 1;
  const [at, setAt] = useState({ index: 0, run: 0 });
  const [leaving, setLeaving] = useState<{ id: SlideId; run: number; isBack: boolean } | null>(
    null,
  );
  const [isPaused, setPaused] = useState(prefersReducedMotion);
  const press = useRef<{ x: number; y: number } | null>(null);
  const id = slides[at.index]!;
  const isEnd = at.index === last;

  const goTo = useStableCallback((next: number) => {
    const index = Math.max(0, Math.min(last, next));
    if (index === at.index) return;
    if (!prefersReducedMotion()) setLeaving({ id, run: at.run, isBack: index < at.index });
    setAt({ index, run: at.run + 1 });
  });
  const step = useStableCallback((by: number) => goTo(at.index + by));
  const toggle = useStableCallback(() => {
    if (!isEnd) return setPaused((value) => !value);
    setPaused(false);
    goTo(0);
  });
  const close = useStableCallback(onClose);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- arrow, space and escape keys work wherever focus is
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      // The command palette and other dialogs open over the story and keep their own keys.
      if (target?.closest('[role="dialog"]')) return;
      // A control reached with Tab keeps its own Space, and a choice its own arrows.
      const onControl = target?.closest("button, a[href], input, [role='switch']");
      if (event.key === "Escape") close();
      else if (event.key === "ArrowRight" && !target?.closest('[role="group"]')) step(1);
      else if (event.key === "ArrowLeft" && !target?.closest('[role="group"]')) step(-1);
      else if (event.key === " " && !onControl) toggle();
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [close, step, toggle]);

  const Current = id === "finale" ? null : SLIDE[id];

  return (
    <div
      data-wr="root"
      style={slideStyle(id)}
      onClick={(event) => {
        // A pointer click must not leave a control focused, or the next Space presses it again.
        if (event.detail > 0 && document.activeElement instanceof HTMLButtonElement) {
          document.activeElement.blur();
        }
      }}
    >
      <div
        data-wr="stage"
        onPointerDown={(event) => {
          press.current =
            isEnd || (event.target as Element).closest("button, label")
              ? null
              : { x: event.clientX, y: event.clientY };
        }}
        onPointerUp={(event) => {
          const start = press.current;
          press.current = null;
          if (!start) return;
          const x = event.clientX - start.x;
          const y = event.clientY - start.y;
          if (Math.abs(x) > SWIPE && Math.abs(x) > Math.abs(y) * 1.3) step(x < 0 ? 1 : -1);
          else if (Math.hypot(x, y) < TAP_SLOP) {
            const box = event.currentTarget.getBoundingClientRect();
            step(event.clientX < box.left + box.width * 0.3 ? -1 : 1);
          }
        }}
        onPointerCancel={() => {
          press.current = null;
        }}
      >
        <section
          key={at.run}
          data-wr="scene"
          aria-label={gt`Slide ${{ number: at.index + 1 }} of ${{ total: slides.length }}`}
          aria-live={isPaused || isEnd ? "polite" : "off"}
        >
          {Current ? (
            <Current report={report} />
          ) : (
            <ShareStep
              report={report}
              initialLayout={window.innerWidth < window.innerHeight ? "portrait" : "landscape"}
              initialFrame={appearance}
            />
          )}
        </section>

        {leaving ? (
          <div
            key={leaving.run}
            data-wr="shutters"
            data-back={leaving.isBack}
            style={slideStyle(leaving.id)}
            aria-hidden="true"
          >
            {Array.from({ length: SHUTTERS }, (_, index) => (
              <span
                key={index}
                style={{ "--wr-shutter": index } as CSSProperties}
                onAnimationEnd={() =>
                  index === (leaving.isBack ? 0 : SHUTTERS - 1) && setLeaving(null)
                }
              />
            ))}
          </div>
        ) : null}
      </div>

      <header data-wr="hud" className="drag-region">
        <ol data-wr="pips" aria-hidden="true">
          {slides.map((slide, index) => (
            <li key={slide} data-done={index < at.index || (isEnd && index === last)}>
              {index === at.index && !isEnd ? (
                <span
                  key={at.run}
                  data-wr="fill"
                  data-paused={isPaused}
                  style={{ animationDuration: `${slideSeconds(id)}s` }}
                  onAnimationEnd={() => step(1)}
                />
              ) : null}
            </li>
          ))}
        </ol>
        <Button variant="secondary" size="icon-xl" aria-label={gt`Close`} onClick={close}>
          <XIcon />
        </Button>
      </header>

      <nav data-wr="controls" aria-label={gt`Story controls`}>
        <Button variant="secondary" size="xl" disabled={at.index === 0} onClick={() => step(-1)}>
          <ChevronLeftIcon />
          <T>Back</T>
        </Button>
        <Button variant="secondary" size="xl" onClick={toggle}>
          {isEnd ? <RotateCwIcon /> : isPaused ? <PlayIcon /> : <PauseIcon />}
          {isEnd ? (
            <T>Replay</T>
          ) : isPaused ? (
            gt({ context: "resume a slideshow" })`Play`
          ) : (
            <T>Pause</T>
          )}
        </Button>
        {isEnd ? null : (
          <Button variant="secondary" size="xl" onClick={() => step(1)}>
            <T>Next</T>
            <ChevronRightIcon />
          </Button>
        )}
      </nav>
    </div>
  );
}
