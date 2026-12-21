import { use, useEffect, useState } from "react";
import { GameContext } from "./gameContext";
import { recordBuildUsage } from "../../buildUsage";
import { T, useGT } from "gt-react";
import { CheckIcon, RotateCcwIcon } from "lucide-react";
import { Button } from "../ui/button";
import {
  readStudyControls,
  studyChanges,
  type StudyControl,
  type StudySettings,
} from "./storyboard";

function matches(settings: StudySettings, controls: StudyControl[]) {
  return (
    JSON.stringify(settings.controls) === JSON.stringify(controls) &&
    settings.values.length === controls.length &&
    controls.every(({ min, max }, i) => {
      const value = settings.values[i];
      return value !== undefined && Number.isSafeInteger(value) && min <= value && value <= max;
    })
  );
}

function send(frame: HTMLIFrameElement, values: number[]) {
  // Opaque iframe origin. Never pass anything except the selected values.
  if (frame.isConnected)
    frame.contentWindow?.postMessage({ type: "glitchless-build:tune", values }, "*");
}

export function useStudyControls(
  path: string,
  lock?: (text: string) => void,
  revision = 0,
  trial?: StudySettings,
) {
  const gt = useGT();
  const game = use(GameContext)?.game;
  const [loaded, setLoaded] = useState<{
    path: string;
    frame: HTMLIFrameElement;
    revision: number;
  }>();
  const [settings, setSettings] = useState<Record<string, StudySettings>>({});
  const [connected, connect] = useState<typeof loaded>();
  const onLoad = (frame: HTMLIFrameElement) => setLoaded({ path, frame, revision });
  // A trial is local to this launch. Negotiate the exact controls again
  // before sending any values into the game.
  const current = settings[path] ?? (revision === 0 ? trial : undefined);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- negotiate the controls once with each freshly loaded sandbox.
  useEffect(() => {
    if (
      !loaded ||
      loaded.path !== path ||
      loaded.revision !== revision ||
      !loaded.frame.isConnected ||
      connected === loaded
    )
      return;
    const frame = loaded.frame;
    const owner = frame.ownerDocument.defaultView ?? window;
    const receive = (event: MessageEvent) => {
      if (
        !frame.isConnected ||
        !frame.contentWindow ||
        event.source !== frame.contentWindow ||
        event.origin !== "null" ||
        event.data?.type !== "glitchless-build:controls"
      )
        return;
      const controls = readStudyControls(event.data.controls);
      if (!controls) return;
      owner.removeEventListener("message", receive);
      // A revised scene may use different ranges or labels. Never apply old
      // parameters to a new set of controls, even when the filename matches.
      const reuse = current && matches(current, controls);
      const values = reuse ? current.values : controls.map((c) => c.value);
      setSettings((old) => ({ ...old, [path]: { controls, values } }));
      connect(loaded);
      send(frame, values);
    };
    owner.addEventListener("message", receive);
    frame.contentWindow?.postMessage("glitchless-build:controls?", "*");
    return () => owner.removeEventListener("message", receive);
  }, [loaded, path, connected, current, revision]);

  if (
    !current ||
    !loaded ||
    loaded !== connected ||
    loaded.path !== path ||
    loaded.revision !== revision
  )
    return { onLoad, settings, sliders: null };

  const change = (values: number[]) => {
    if (game && !studyChanges(current).length)
      recordBuildUsage({ type: "feature_used", game: game.id, feature: "Tuning" });
    setSettings((old) => ({ ...old, [path]: { controls: current.controls, values } }));
    send(loaded.frame, values);
  };
  return {
    onLoad,
    settings,
    trialChanged: trial && !matches(trial, current.controls),
    sliders: (pending: boolean) => (
      <div className="mx-auto flex max-w-5xl items-center gap-2 px-1 sm:gap-5">
        {current.controls.map(({ label, min, max }, i) => (
          <label key={label} className="flex min-w-0 flex-1 flex-col gap-0.5 text-xs">
            <span className="flex items-center justify-between gap-1">
              <span className="line-clamp-2 wrap-anywhere">{label}</span>
              <span className="font-medium text-primary tabular-nums">{current.values[i]}</span>
            </span>
            <input
              type="range"
              aria-label={label}
              min={min}
              max={max}
              value={current.values[i]}
              className="h-5 w-full min-w-0 cursor-pointer accent-primary"
              onChange={(event) =>
                change(
                  current.values.map((v, j) => (i === j ? event.currentTarget.valueAsNumber : v)),
                )
              }
            />
          </label>
        ))}
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={!studyChanges(current).length}
            aria-label={gt`Reset controls`}
            title={gt`Reset controls`}
            onClick={() => change(current.controls.map((c) => c.value))}
          >
            <RotateCcwIcon />
          </Button>
          {lock && (
            <Button
              size="sm"
              variant="secondary"
              disabled={pending || !studyChanges(current).length}
              aria-label={gt`Lock in values`}
              title={gt`Lock in values`}
              onClick={() =>
                lock(
                  "Make these the permanent defaults in " +
                    JSON.stringify(path) +
                    ". " +
                    current.controls
                      .map((item, i) => item.label + " = " + current.values[i])
                      .join(", ") +
                    ". Keep the live sliders and verify the new defaults after restart.",
                )
              }
            >
              <CheckIcon aria-hidden />
              <span className="max-sm:hidden">
                <T>Lock in values</T>
              </span>
            </Button>
          )}
        </div>
      </div>
    ),
  };
}
