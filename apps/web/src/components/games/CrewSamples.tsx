import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { crewSample } from "@t3tools/shared/glitchlessCrew";
import { T, useGT } from "gt-react";
import { ImageIcon } from "lucide-react";
import { createContext, use, useState, type ContextType, type ReactNode } from "react";
import { useBroadcastMode } from "~/broadcast/broadcastMode";
import { useAssetUrlState } from "~/assets/assetUrls";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { GameContext } from "./gameContext";
import { GameMessageProblem } from "./GameMessageProblem";
import { CoverArt } from "./GameCover";
import { renderPixels, type Cover } from "./coverStore";

// A path returned by a helper is scoped to that helper's own checkout and
// fetched only after the creator opens the sample. No active markup or URLs.
function FileSample({
  environmentId,
  threadId,
  path,
  label,
  thumbnail = false,
}: {
  thumbnail?: boolean;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  path: string;
  label: string;
}) {
  const asset = useAssetUrlState(environmentId, { _tag: "workspace-file", threadId, path });
  const [failed, setFailed] = useState(false);
  if (thumbnail && (failed || asset._tag !== "Success")) return <SampleIcon cover={null} />;
  if (asset._tag === "Loading") return <T>Opening sample…</T>;
  if (failed || asset._tag !== "Success")
    return <T>This sample is unavailable. Ask the lead to check the helper’s file.</T>;
  return (
    <img
      alt={label}
      className={
        thumbnail
          ? "aspect-video w-full max-w-44 rounded-md object-cover"
          : "max-h-[46dvh] max-w-full rounded-lg object-contain"
      }
      referrerPolicy="no-referrer"
      src={asset.url}
      onError={() => setFailed(true)}
    />
  );
}

function SampleIcon({ cover }: { cover: Cover | null }) {
  return cover ? (
    <CoverArt value={cover} className="size-10 rounded-md [image-rendering:pixelated]" />
  ) : (
    <span className="grid size-10 place-items-center rounded-md bg-primary/10 text-primary">
      <ImageIcon aria-hidden className="size-5" />
    </span>
  );
}

type SampleJobs = NonNullable<ContextType<typeof GameContext>>["samples"];
function collectSamples(jobs: SampleJobs, concepts?: ReadonlySet<string>, parent?: ThreadId) {
  // Titles come from different providers. A valid sample is the signal, not
  // the assignment's naming convention or its position in the crew.
  const samples = [];
  for (const task of jobs ?? []) {
    // Only Build's assigned, independently listed concept can use the parent
    // thread. Even a plausible path in a worker reply stays child-scoped.
    const folder = task.glitchlessFolder;
    const concept = parent && folder && concepts?.has(folder) ? folder + "/concept.png" : null;
    const sample = concept ? null : crewSample(task.result);
    const cover = sample?.pixels ? renderPixels(sample.pixels) : null;
    if (!concept && !cover && !(task.childThreadId && sample?.image)) continue;
    const name: string =
      task.title
        ?.slice(0, 64)
        .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
        .trim() || "#" + (samples.length + 1);
    samples.push({
      id: task.id,
      name,
      cover,
      concept,
      image: concept ?? sample?.image,
      child: concept ? parent : task.childThreadId,
      model: task.executedModel || task.model,
    });
    if (samples.length === 6) break;
  }
  return samples.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

const SampleContext = createContext<{
  samples: ReturnType<typeof collectSamples>;
  open: (id: string) => void;
} | null>(null);

export function CrewSamples({
  rail = false,
  studio = false,
}: {
  rail?: boolean;
  studio?: boolean;
}) {
  const game = use(GameContext);
  const gt = useGT();
  const review = use(SampleContext);
  if (
    !review?.samples.length ||
    !game ||
    (!studio && (game.studioOpen || (!rail && game.showRail)))
  )
    return null;
  const { samples, open } = review;
  return (
    <div className="my-1 flex min-w-0 flex-wrap items-center gap-2 rounded-lg bg-primary/5 p-2">
      <span className="text-xs font-medium text-muted-foreground">
        <T>Crew samples</T>
      </span>
      <div
        className={
          rail || studio
            ? "grid w-full grid-cols-[repeat(auto-fit,minmax(min(6rem,100%),1fr))] gap-1"
            : "grid min-w-0 flex-1 basis-56 grid-cols-[repeat(auto-fit,minmax(4rem,1fr))] gap-1"
        }
      >
        {samples.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-label={gt`Review ${{ name: s.name }}`}
            onClick={() => open(s.id)}
            className="flex min-w-0 cursor-pointer flex-col items-center gap-0.5 rounded-md py-1 text-2xs hover:bg-primary/5 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
          >
            {studio && s.concept && s.child ? (
              <FileSample
                thumbnail
                environmentId={game.game.environmentId}
                threadId={s.child}
                path={s.concept}
                label=""
              />
            ) : (
              <SampleIcon cover={s.cover} />
            )}
            <span className="max-w-full truncate">{s.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// The rail and composer trade places as the window resizes. Keep the current
// review and unsent notes above both so neither can discard an open draft.
export function CrewReviewProvider({
  children,
  concepts,
}: {
  children: ReactNode;
  concepts?: ReadonlySet<string>;
}) {
  const game = use(GameContext);
  const samples = collectSamples(game?.samples, concepts, game?.threadRef?.threadId);
  const [selected, setSelected] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [occupied, setOccupied] = useState(false);
  const gt = useGT();
  const broadcast = useBroadcastMode();
  const active = samples.find((s) => s.id === selected);
  const open = (id: string | null) => {
    setSelected(id);
    setOccupied(false);
  };
  const draft = (name: string, note: string) => {
    const prompt = [
      "Let’s focus on the sample titled " +
        JSON.stringify(name) +
        " from our last swarm. Keep the other versions intact.",
      ...(active?.concept ? ["Concept art: " + active.concept] : []),
      note.trim() ||
        (active?.concept
          ? "Use this concept as the visual direction for the next pass."
          : "Show me this version on its own. Let me try it before making it the default."),
    ].join("\n");
    if (!game?.onDraft?.(prompt)) {
      setOccupied(true);
      return;
    }
    if (active) setNotes({ ...notes, [active.id]: "" });
    open(null);
  };
  return (
    <SampleContext value={{ samples, open }}>
      {children}
      <Dialog
        open={!!active}
        onOpenChange={(v) => {
          if (!v) open(null);
        }}
      >
        {active && game && (
          <DialogPopup className="max-w-lg">
            <DialogHeader>
              <DialogTitle className="wrap-anywhere">{active.name}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <div className="space-y-3">
                <div className="grid min-h-28 place-items-center rounded-xl bg-build-night p-2 text-sm text-white">
                  {active.cover ? (
                    <CoverArt
                      value={active.cover}
                      className="size-[min(70vw,35dvh)] [image-rendering:pixelated]"
                    />
                  ) : active.child && active.image ? (
                    <FileSample
                      key={active.id}
                      environmentId={game.game.environmentId}
                      threadId={active.child}
                      path={active.image}
                      label={broadcast ? gt`Image from helper` : active.name}
                    />
                  ) : null}
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {active.concept ? (
                    <T>Concept art</T>
                  ) : active.cover ? (
                    <T>Pixel concept</T>
                  ) : (
                    <T>Image from helper</T>
                  )}
                  {active.model ? " · " + active.model : null}
                </p>
                <div className="flex flex-wrap gap-1">
                  {samples.map((s) => (
                    <Button
                      type="button"
                      key={s.id}
                      size="xs"
                      variant={s.id === selected ? "secondary" : "ghost"}
                      aria-pressed={s.id === selected}
                      onClick={() => open(s.id)}
                    >
                      <span className="max-w-36 truncate">{s.name}</span>
                    </Button>
                  ))}
                </div>
                <Textarea
                  aria-label={gt`Feedback for ${{ name: active.name }}`}
                  placeholder={gt`What should the lead keep or change?`}
                  value={notes[active.id] ?? ""}
                  onChange={(e) => setNotes({ ...notes, [active.id]: e.currentTarget.value })}
                  maxLength={2000}
                />
                {occupied && <GameMessageProblem dismiss={() => setOccupied(false)} />}
              </div>
            </DialogPanel>
            <DialogFooter>
              <Button variant="ghost" type="button" onClick={() => open(null)}>
                <T>Close</T>
              </Button>
              <Button type="button" onClick={() => draft(active.name, notes[active.id] ?? "")}>
                <T>Draft feedback for the lead</T>
              </Button>
            </DialogFooter>
          </DialogPopup>
        )}
      </Dialog>
    </SampleContext>
  );
}
