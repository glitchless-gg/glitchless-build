import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { requestsLocalPlaytest } from "@t3tools/shared/gameSkills";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { use, useRef, useState } from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PanelsTopLeftIcon,
  RotateCcwIcon,
} from "lucide-react";
import { useAssetUrlState } from "~/assets/assetUrls";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { useStudyControls } from "./useStudyControls";
import { GameFeedbackField, GamePin, FeedbackForm } from "./GameReview";
import { GamePlayStage } from "./GamePlayStage";
import type { PlaytestSession } from "./LocalPlaytest";
import { GameVersionMenu } from "./GameVersionMenu";
import { matchFeedback, useMatchShot } from "./MatchShot";
import { GameContext } from "./gameContext";
import { storyDraft, type StoryTake } from "./storyboard";

const Notes = Schema.Record(Schema.String, Schema.String);
const percent = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(100));
const Pins = Schema.Record(Schema.String, Schema.Struct({ x: percent, y: percent }));
type Source = {
  environmentId: EnvironmentId;
  threadId: ThreadId | null;
  cwd: string;
  revision?: string | null | undefined;
};

function Poster({ source, path }: { source: Source; path: string }) {
  const { environmentId, threadId, cwd, revision } = source;
  const asset = useAssetUrlState(
    environmentId,
    threadId
      ? { _tag: "workspace-file", threadId, path }
      : { _tag: "draft-workspace-file", cwd, path },
    revision,
  );
  return asset._tag === "Success" ? (
    <img src={asset.url} alt="" className="h-10 w-16 shrink-0 rounded object-cover max-sm:hidden" />
  ) : null;
}

export function GameStoryboard({
  source,
  takes,
  close,
  insert,
}: {
  source: Source;
  takes: StoryTake[];
  close: () => void;
  insert: (text: string) => boolean;
}) {
  const gt = useGT();
  const context = use(GameContext);
  const key = "glitchless-build:story:" + JSON.stringify([source.environmentId, source.cwd]);
  const [notes, setNotes] = useLocalStorage(key, {}, Notes);
  const [favorite, setFavorite] = useLocalStorage(key + ":pick", "", Schema.String);
  const [pins, setPins] = useLocalStorage(key + ":pins", {}, Pins);
  const [placing, place] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const [chosen, select] = useState(context?.chosenVersion ?? context?.lastBuild ?? favorite);
  const take =
    takes.find((t) => t.path === chosen) ??
    takes.find((t) => t.path === context?.lastBuild) ??
    takes[0];
  const switchTo = (next: StoryTake) => {
    place(false);
    select(next.path);
  };
  const draftMessage = (message: string, remember = false) => {
    if (insert(message)) {
      if (remember && take) setFavorite(take.path);
      close();
    } else
      toastManager.add({
        type: "info",
        title: gt`The message box is busy. Try again when it’s ready.`,
      });
  };
  const tuning = useStudyControls(take?.path ?? "", draftMessage);
  const frame = useRef<HTMLIFrameElement>(null);
  const session = useRef<PlaytestSession | null>(null);
  const match = useMatchShot(frame, take?.path ?? "", 0, {});
  if (!take) return null;
  const pin = pins[take.path];
  const note = notes[take.path] ?? "";
  const sampleFrames =
    take.path.startsWith("playable-") && !!context?.starter && context.starter.status !== "off";
  const index = takes.indexOf(take);
  const pick = context?.chosenVersion ?? favorite;
  const choose = () => {
    const text = storyDraft(takes, notes, take, true, pins, tuning.settings);
    if (!match.shot || !context?.onDraft) return draftMessage(text, true);
    const pair = matchFeedback(match.shot, text);
    if (context.onDraft(pair.text, "play", pair.files)) {
      setFavorite(take.path);
      close();
    } else
      toastManager.add({
        type: "info",
        title: gt`The message box is busy. Try again when it’s ready.`,
      });
  };

  return (
    <GamePlayStage
      {...source}
      path={take.path}
      studyFrame={frame}
      studySession={session}
      sampleFrames={sampleFrames}
      onDraft={insert}
      onStudyLoad={tuning.onLoad}
      close={close}
      title={gt`Compare versions` + " · " + take.name}
      overlay={
        <GamePin
          placing={placing}
          pin={pin}
          label={gt`Place feedback pin`}
          onPin={(next) => {
            setPins((old) =>
              Object.fromEntries(
                takes.flatMap((t) => {
                  const point = t.path === take.path ? next : old[t.path];
                  return point ? [[t.path, point]] : [];
                }),
              ),
            );
            place(false);
          }}
        />
      }
      review={
        <div className="max-h-[48%] shrink-0 space-y-2 overflow-y-auto scrollbar-gutter-both border-t bg-background p-2 sm:p-3">
          <GameFeedbackField
            key={take.path}
            environmentId={source.environmentId}
            field={field}
            label={gt`Feedback for ${{ name: take.name }}`}
            placeholder={gt`What would you change?`}
            value={note}
            onChange={(note) => {
              setNotes((old) =>
                Object.fromEntries(
                  takes.flatMap((t) => {
                    const body = t.path === take.path ? note : old[t.path];
                    return body ? [[t.path, body]] : [];
                  }),
                ),
              );
            }}
          >
            {(controls, pending) => (
              <>
                {match.bar}
                {tuning.sliders?.(pending)}
                <div className="mx-auto flex max-w-5xl items-center gap-1 p-0.5 sm:gap-2">
                  {context?.onStoryboard && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={gt`Game design`}
                      title={gt`Game design`}
                      onClick={() => {
                        close();
                        context.onStoryboard?.();
                      }}
                    >
                      <PanelsTopLeftIcon />
                      <span className="max-sm:hidden">
                        <T>Game design</T>
                      </span>
                    </Button>
                  )}
                  {takes.length > 2 ? (
                    <div className="flex min-w-0 flex-1 items-center justify-center gap-1">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={gt`Previous version`}
                        onClick={() => switchTo(takes[(index + takes.length - 1) % takes.length]!)}
                      >
                        <ChevronLeftIcon aria-hidden />
                      </Button>
                      <GameVersionMenu
                        choices={takes.map((t) => ({
                          id: t.path,
                          name: t.name,
                          current: t === take,
                          detail: t.path === pick ? gt`Chosen` : undefined,
                          icon: t.poster ? <Poster source={source} path={t.poster} /> : undefined,
                          play: () => switchTo(t),
                        }))}
                        trigger={
                          <Button
                            variant="outline"
                            size="sm"
                            className="min-w-0 max-w-sm flex-1"
                            aria-label={gt`Switch version`}
                            title={take.name}
                          >
                            <span className="min-w-0 flex-1 truncate text-start capitalize">
                              {take.name}
                            </span>
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {index + 1} / {takes.length}
                            </span>
                            <ChevronDownIcon aria-hidden />
                          </Button>
                        }
                      />
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={gt`Next version`}
                        onClick={() => switchTo(takes[(index + 1) % takes.length]!)}
                      >
                        <ChevronRightIcon aria-hidden />
                      </Button>
                    </div>
                  ) : (
                    takes.map((t) => (
                      <button
                        type="button"
                        key={t.path}
                        aria-pressed={take.path === t.path}
                        onClick={() => switchTo(t)}
                        className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border bg-card px-2 py-1.5 text-sm font-medium capitalize hover:bg-muted focus-visible:outline-ring aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
                      >
                        {t.poster ? (
                          <Poster source={source} path={t.poster} />
                        ) : (
                          <PanelsTopLeftIcon
                            className="size-4 shrink-0 max-sm:hidden"
                            aria-hidden
                          />
                        )}
                        <span className="min-w-0 whitespace-normal wrap-anywhere">{t.name}</span>
                        {pick === t.path && (
                          <CheckIcon aria-hidden className="size-4 shrink-0 text-primary" />
                        )}
                      </button>
                    ))
                  )}
                </div>
                <FeedbackForm
                  frame={frame}
                  path={take.path}
                  match={match}
                  placing={placing}
                  togglePin={() => {
                    if (pin)
                      setPins((old) =>
                        Object.fromEntries(Object.entries(old).filter(([p]) => p !== take.path)),
                      );
                    else place(!placing);
                  }}
                  note={note}
                  playtest={
                    sampleFrames && requestsLocalPlaytest(note, true)
                      ? { question: note, session }
                      : undefined
                  }
                  pin={pin}
                  settings={tuning.sliders ? tuning.settings[take.path] : undefined}
                  pending={pending}
                  clear={() => {
                    setNotes((old) =>
                      Object.fromEntries(Object.entries(old).filter(([p]) => p !== take.path)),
                    );
                    setPins((old) =>
                      Object.fromEntries(Object.entries(old).filter(([p]) => p !== take.path)),
                    );
                    frame.current?.focus();
                  }}
                  actions={
                    <>
                      {favorite && (
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label={gt`Clear selection`}
                          onClick={() => setFavorite("")}
                        >
                          <RotateCcwIcon />
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={pending || match.blocked}
                        onClick={choose}
                      >
                        <T>Choose this version</T>
                      </Button>
                    </>
                  }
                >
                  {controls}
                </FeedbackForm>
              </>
            )}
          </GameFeedbackField>
        </div>
      }
    />
  );
}
