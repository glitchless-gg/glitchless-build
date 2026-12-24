import { LocalPlaytestReport as Report } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  ActivityIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlayIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { use, useState } from "react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { Button } from "../ui/button";
import { GameContext } from "./gameContext";
import { GameMessageProblem } from "./GameMessageProblem";
import { useGamePlay, type PlayTrial as Trial } from "./GamePlay";
import { playtestKey, sharePlaytestKey, useLastPlaytest } from "./playtestContext";
import { PlaytestReceipt } from "./LocalPlaytest";
import { waveControl, waveTiming, type WaveTiming } from "./waveTiming";

const sameReport = Schema.toEquivalence(Report);
type Props = {
  mode: "playtest" | "tune";
  report?: Report | null | undefined;
};

export function PlaytestReply(props: Props) {
  const context = use(GameContext);
  const play = useGamePlay();
  const gt = useGT();
  if (!context || context.starter?.status === "off") return null;
  // Native playtest kits own their controls. A browser recording from a
  // previous engine must never be offered as a native tuning trial.
  if (props.mode === "tune" && play?.native) {
    const engine = context.project ?? context.starter?.engine;
    if (!engine || !["godot", "unity", "unreal", "roblox"].includes(engine)) return null;
    // Older Godot kits use F8 and newer ones F3. Both show the key on the button.
    const text =
      engine === "godot"
        ? gt`In a connected game, use the Feedback button or the key shown on it to adjust live controls.`
        : undefined;
    const shortcut = engine === "unreal" ? "Shift + F8" : "F8";
    return (
      <section
        data-game-reply="tune"
        className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border bg-card p-3 text-sm"
      >
        <span className="min-w-0 flex-1 basis-52 text-pretty">
          {text ?? gt`In a connected game, press ${{ shortcut }} to adjust live controls.`}
        </span>
        {play.canPlay && (
          <Button size="sm-multiline" variant="outline" onClick={play.play}>
            <PlayIcon aria-hidden />
            {play.playLabel}
          </Button>
        )}
      </section>
    );
  }
  return <LocalRun {...props} game={context.game} />;
}

function LocalRun({ game, mode, report }: Props & { game: { id: string; environmentId: string } }) {
  const { report: latest, previous } = useLastPlaytest(playtestKey(game));
  const [sharing] = useLocalStorage(sharePlaytestKey(game), true, Schema.Boolean);
  const play = useGamePlay();
  // A reply to a historical question must never describe a newer run. Clearing
  // a recording or disabling sharing also removes its interactive display.
  if (!sharing || report === null || (!latest && !previous && report)) return null;
  const run = report ?? latest;
  const trial = play?.trial;
  const matching = run
    ? trial?.report && latest && sameReport(run, latest) && sameReport(run, trial.report)
    : !trial?.report;
  const active = matching ? trial : undefined;
  const times = mode === "playtest" && run ? waveTiming(run) : undefined;
  if (mode === "playtest" && !run) return null;
  const key = JSON.stringify([game.environmentId, game.id, run, active?.settings]);
  return (
    <section
      key={key}
      data-game-reply={mode}
      className="grid min-w-0 max-w-xl gap-3 rounded-xl border bg-card p-3 text-sm text-card-foreground"
    >
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        {mode === "tune" ? (
          <>
            <SlidersHorizontalIcon className="size-4 text-primary" />
            <strong>
              <T>Try new values</T>
            </strong>
          </>
        ) : (
          <>
            <ActivityIcon className="size-4 text-primary" />
            <strong>
              <T>Local playtest</T>
            </strong>
          </>
        )}
        {run && <PlaytestReceipt report={run} />}
        {run && <Metrics run={run} />}
      </header>
      {mode === "playtest" && run && (
        <p className="text-xs text-muted-foreground">
          {report ? (
            <T>Included with your message.</T>
          ) : (
            <T>Saved on this device. This message didn’t include the report.</T>
          )}
        </p>
      )}
      {mode === "tune" ? (
        active ? (
          <Tune trial={active} />
        ) : (
          <p className="text-xs text-muted-foreground">
            <T>Play a version with live controls, then return to chat to try new values.</T>
          </p>
        )
      ) : (
        run && (
          <>
            {times && <Waves timing={times} trial={active} version={run.version} />}
            <Moments run={run} />
          </>
        )
      )}
    </section>
  );
}

function Metrics({ run }: { run: Report }) {
  const gt = useGT();
  return (
    <span className="ml-auto text-muted-foreground tabular-nums">
      {run.errors === null
        ? gt`${{ seconds: run.seconds }} s · ${{ fps: run.fps }} FPS`
        : run.errors === 1
          ? gt`${{ seconds: run.seconds }} s · ${{ fps: run.fps }} FPS · 1 error`
          : gt`${{ seconds: run.seconds }} s · ${{ fps: run.fps }} FPS · ${{ errors: run.errors }} errors`}
    </span>
  );
}

function Moments({ run }: { run: Report }) {
  const gt = useGT();
  const events = run.timeline ?? [];
  const [position, select] = useState(0);
  const event = events[position];
  const name = event?.name
    ? event.name.replaceAll("_", " ")
    : event?.frameMs
      ? gt`Slow frame · ${{ ms: event.frameMs }} ms`
      : gt`Runtime error`;
  return (
    <div className="grid min-w-0 gap-1.5 border-t pt-2 text-xs">
      {run.partial && (
        <span className="text-muted-foreground">
          <T>Partial recording. Some events may be missing.</T>
        </span>
      )}
      {event ? (
        <>
          <div className="flex items-center gap-2">
            <span className="tabular-nums text-muted-foreground">
              {event.atMs === null ? gt`Untimed` : gt`${{ seconds: event.atMs / 1000 }} s`}
            </span>
            <strong className="min-w-0 flex-1 wrap-anywhere capitalize">{name}</strong>
            <span className="tabular-nums text-muted-foreground">
              {position + 1} / {events.length}
            </span>
          </div>
          {events.length > 1 && (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={gt`Previous event`}
                disabled={!position}
                onClick={() => select(position - 1)}
              >
                <ChevronLeftIcon />
              </Button>
              <input
                type="range"
                min={0}
                max={events.length - 1}
                value={position}
                aria-label={gt`Recorded events`}
                aria-valuetext={name}
                onChange={(e) => select(e.currentTarget.valueAsNumber)}
                className="h-6 min-w-0 flex-1 cursor-pointer accent-primary"
              />
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={gt`Next event`}
                disabled={position === events.length - 1}
                onClick={() => select(position + 1)}
              >
                <ChevronRightIcon />
              </Button>
            </div>
          )}
        </>
      ) : run.events.length ? (
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {run.events.map(({ name, count }) => (
            <span key={name} className="wrap-anywhere capitalize">
              {name.replaceAll("_", " ")} × {count}
            </span>
          ))}
        </div>
      ) : (
        <span className="text-muted-foreground">
          <T>No gameplay events recorded.</T>
        </span>
      )}
    </div>
  );
}

function Waves({
  timing,
  trial,
  version,
}: {
  timing: WaveTiming;
  trial: Trial | undefined;
  version: string;
}) {
  const gt = useGT();
  const draft = use(GameContext)?.onDraft;
  const [busy, setBusy] = useState(false);
  const index = trial && waveControl(timing, trial.settings);
  const control = index !== undefined ? trial?.settings.controls[index] : undefined;
  const { start, arrival, clear } = timing;
  const original = (arrival - start) / 1000;
  const [delay, setDelay] = useState(original);
  const changed =
    control && trial && index !== undefined
      ? delay !== original && delay !== trial.settings.values[index]
      : delay !== original;
  const preview = changed ? start + Math.round(delay * 1000) : arrival;
  const delta = (preview - clear) / 1000;
  const proposed = Math.ceil((clear - start) / 1000) + 2;
  const min = control?.min ?? 0;
  const max = control?.max ?? Math.ceil(Math.max(original, proposed)) + 5;
  const width = Math.max(max * 1000, clear - start, arrival - start);
  const x = (time: number) => ((time - start) / width) * 100;
  const ready = trial && index !== undefined;
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <strong>
          <T>Wave timing</T>
        </strong>
        <span className="text-xs tabular-nums" aria-live="polite">
          {delta < 0
            ? gt`${{ seconds: -delta }} s before clear`
            : delta > 0
              ? gt`${{ seconds: delta }} s after clear`
              : gt`At clear`}
        </span>
      </div>
      <div className="rounded-lg bg-muted/60 px-3 py-2 text-xs tabular-nums">
        <div className="flex justify-between gap-2">
          <span>
            <T>Wave 1</T>
          </span>
          <span>{gt`Cleared at ${{ seconds: clear / 1000 }} s`}</span>
        </div>
        <svg
          aria-hidden="true"
          viewBox="-2 0 104 22"
          preserveAspectRatio="none"
          className="my-1 h-12 w-full"
        >
          <rect width={x(clear)} height="6" y="2" rx="1.2" className="fill-info" />
          <rect
            x={Math.min(x(clear), x(preview))}
            y="8"
            width={Math.abs(x(preview) - x(clear))}
            height="12"
            className={delta < 0 ? "fill-warning/25" : "fill-primary/25"}
          />
          <path
            d={`M${x(clear)},2 V21`}
            vectorEffect="non-scaling-stroke"
            strokeDasharray="3 2"
            className="stroke-info"
          />
          <path d="M0,17 H100" className="stroke-muted-foreground/30" />
          {changed && <path d={`M${x(arrival)},13 V21`} className="stroke-muted-foreground" />}
          <rect
            x={x(preview) - 1.4}
            width="2.8"
            y="11"
            height="11"
            rx="1"
            className={delta < 0 ? "fill-warning" : "fill-primary"}
          />
        </svg>
        <div className="flex flex-wrap justify-between gap-1">
          <span>
            <T>Wave 2</T>
          </span>
          <span>
            {changed
              ? gt`Recorded ${{ seconds: arrival / 1000 }} s → ${{ preview: preview / 1000 }} s`
              : gt`Arrived at ${{ seconds: arrival / 1000 }} s`}
          </span>
        </div>
      </div>
      <label className="grid gap-1 text-xs">
        <span className="flex flex-wrap justify-between gap-1">
          <span>
            <T>Try a different arrival</T>
          </span>
          <strong className="text-primary tabular-nums">{gt`${{ seconds: preview / 1000 }} s`}</strong>
        </span>
        <input
          type="range"
          min={min}
          max={max}
          step={control ? 1 : "any"}
          value={delay}
          aria-label={gt`Wave 2 arrival`}
          aria-valuetext={gt`${{ seconds: preview / 1000 }} s`}
          onChange={(event) =>
            setDelay(
              control
                ? event.currentTarget.valueAsNumber
                : Math.round(event.currentTarget.valueAsNumber * 10) / 10,
            )
          }
          className="h-6 w-full min-w-0 cursor-pointer accent-primary"
        />
      </label>
      <div className="flex flex-wrap items-center gap-1.5">
        {proposed >= min && proposed <= max && proposed !== original && (
          <Button
            variant="secondary"
            size="sm"
            disabled={delay === proposed}
            onClick={() => setDelay(proposed)}
          >
            {gt`Try ${{ seconds: (start + proposed * 1000) / 1000 }} s`}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={gt`Reset timing`}
          disabled={!changed}
          onClick={() => setDelay(original)}
        >
          <RotateCcwIcon />
        </Button>
        {ready ? (
          <Button
            size="sm"
            disabled={!changed}
            onClick={() =>
              trial.preview({
                ...trial.settings,
                values: trial.settings.values.map((value, i) => (i === index ? delay : value)),
              })
            }
          >
            <PlayIcon />
            <T>Play once</T>
          </Button>
        ) : (
          draft && (
            <Button
              size="sm"
              disabled={!changed}
              onClick={() =>
                setBusy(
                  !draft(
                    `Try a ${delay} s interval between the starts of waves 1 and 2 in a separate playtest${version ? " of version " + version : ""}. Keep the original version. The recorded interval was ${original} s.`,
                    "play",
                  ),
                )
              }
            >
              <T>Draft timing test</T>
            </Button>
          )
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {busy ? (
          <GameMessageProblem dismiss={() => setBusy(false)} />
        ) : (
          <T>Timing preview only. Wave 1 uses the recorded clear time.</T>
        )}
      </p>
    </div>
  );
}

function Tune({ trial }: { trial: Trial }) {
  const { controls, values } = trial.settings;
  const [next, setNext] = useState(values);
  const changed = values.some((value, index) => value !== next[index]);
  return (
    <>
      {controls.map(({ label, min, max }, index) => (
        <label key={label} className="grid min-w-0 gap-1">
          <span className="flex items-center justify-between gap-2">
            <span className="wrap-anywhere">{label}</span>
            <strong className="shrink-0 tabular-nums">
              {values[index] !== next[index] && (
                <span className="font-normal text-muted-foreground">{values[index]} → </span>
              )}
              {next[index]}
            </strong>
          </span>
          <input
            type="range"
            min={min}
            max={max}
            value={next[index]}
            aria-label={label}
            onChange={(event) =>
              setNext(
                next.map((value, i) => (i === index ? event.currentTarget.valueAsNumber : value)),
              )
            }
            className="h-6 w-full min-w-0 cursor-pointer accent-primary"
          />
        </label>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={!changed} onClick={() => setNext(values)}>
          <RotateCcwIcon />
          <T>Reset</T>
        </Button>
        <Button
          size="sm"
          disabled={!changed}
          onClick={() => trial.preview({ controls, values: next })}
        >
          <PlayIcon />
          <T>Play once</T>
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        <T>Only this playtest changes. Your game files stay the same.</T>
      </p>
    </>
  );
}
