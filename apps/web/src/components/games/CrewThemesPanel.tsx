import type { CrewTheme, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  DownloadIcon,
  PaletteIcon,
  PencilLineIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { use, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { CrewBanner, CrewRoom, CrewSprite } from "./CrewScene";
import {
  crewDraft,
  maxCrewThemeBytes,
  parseCrewTheme,
  removeCrewTheme,
  sameTheme,
  saveCrewTheme,
  selectCrewTheme,
  useCrewLibrary,
  useStudioPreference,
} from "./crewThemes";
import { GameContext } from "./gameContext";

function CrewPreview({ theme }: { theme: CrewTheme | null }) {
  const gt = useGT();
  const [sample, setSample] = useState<"working" | "done" | "cook" | "swarm">("working");
  const pref = useStudioPreference();
  const effect = pref === "quiet" ? pref : (theme?.effect ?? pref);
  const poses = { working: gt`Working`, done: gt`Done`, cook: gt`Cooking`, swarm: gt`Swarm` };
  const banner = sample === "cook" || sample === "swarm";
  const roles = {
    lead: gt`Lead`,
    builder: gt`Builder`,
    artist: gt`Artist`,
    gameplay: gt`Gameplay`,
    writer: gt`Writer`,
    references: gt`Researcher`,
  };
  const events = {
    cook: gt`Cooking`,
    swarm: gt`Swarm`,
    chat: gt`Chat’s idea!`,
    play: gt`Playtest time!`,
    start: gt`New quest`,
    done: gt`Quest complete`,
  };
  const line = sample === "done" ? theme?.lines.lead[1] : theme?.lines.lead[0];
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2.5">
      <div
        data-crew="preview"
        className="container-unskipped"
        data-effect={effect}
        style={{ "--signal": theme?.accent ?? "#3affe0" } as CSSProperties}
      >
        <CrewRoom
          mode="auto"
          rows={[]}
          effect={effect}
          theme={theme}
          preview
          pose={sample === "done" ? "done" : "working"}
        />
        {banner ? (
          <div key={sample} data-crew="demo">
            <CrewBanner active={sample === "cook" ? 1 : 3} theme={theme} preview />
          </div>
        ) : line ? (
          <span data-crew="quip">{line}</span>
        ) : null}
      </div>
      <div
        className="flex flex-wrap items-center justify-center gap-1"
        role="group"
        aria-label={gt`Preview`}
      >
        {(["working", "done", "cook", "swarm"] as const).map((pose) => (
          <Button
            key={pose}
            type="button"
            size="xs"
            variant={sample === pose ? "secondary" : "ghost"}
            aria-pressed={sample === pose}
            onClick={() => setSample(pose)}
          >
            {poses[pose]}
          </Button>
        ))}
      </div>
      {theme && (
        <details className="rounded-lg border px-3 py-2 text-xs">
          <summary className="cursor-pointer font-medium">
            <T>Lines and celebrations</T>
          </summary>
          <dl className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-2 gap-y-1.5 leading-relaxed wrap-anywhere">
            {(Object.keys(roles) as (keyof typeof roles)[]).map((role) => {
              const lines = theme.lines[role];
              return (
                lines && (
                  <div key={role} className="contents">
                    <dt className="text-muted-foreground">
                      {role === "lead" ? (theme.tag ?? roles.lead) : roles[role]}
                    </dt>
                    <dd>{lines.join(" · ")}</dd>
                  </div>
                )
              );
            })}
            {(Object.keys(events) as (keyof typeof events)[]).map(
              (key) =>
                theme.calls[key] && (
                  <div key={key} className="contents">
                    <dt className="text-muted-foreground">{events[key]}</dt>
                    <dd>{theme.calls[key]}</dd>
                  </div>
                ),
            )}
          </dl>
        </details>
      )}
    </div>
  );
}

function useSaveTheme() {
  const gt = useGT();
  return (ok: boolean) => {
    if (!ok)
      toastManager.add({
        type: "error",
        title: gt`Couldn’t save your crew. Check device storage or remove a saved theme.`,
      });
    return ok;
  };
}

export function CrewThemeProposal({
  text,
  threadRef,
  children,
}: {
  text: string;
  threadRef: ScopedThreadRef | undefined;
  children: ReactNode;
}) {
  const game = use(GameContext);
  const saved = useSaveTheme();
  const { active } = useCrewLibrary();
  if (
    !threadRef ||
    !game?.threadRef ||
    threadRef.threadId !== game.threadRef.threadId ||
    threadRef.environmentId !== game.threadRef.environmentId ||
    threadRef.environmentId !== game.game.environmentId
  )
    return children;
  const theme = parseCrewTheme(text);
  if (!theme)
    return (
      <>
        <p role="status">
          <T>Couldn’t preview this crew. Ask Glitchy to check the pixel grid and short captions.</T>
        </p>
        {children}
      </>
    );
  const current = !!active.theme && sameTheme(active.theme, theme);
  return (
    <section className="my-3 grid w-full max-w-lg min-w-0 grid-cols-1 gap-3 rounded-xl border bg-background p-3 text-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <PaletteIcon aria-hidden className="size-4 text-primary" />
        <strong className="min-w-0 wrap-anywhere">{theme.name}</strong>
      </div>
      <CrewPreview theme={theme} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CrewThemeButton />
        <Button
          type="button"
          size="sm"
          disabled={current}
          onClick={() => saved(saveCrewTheme(theme))}
        >
          {current ? (
            <>
              <CheckIcon />
              <T>Active</T>
            </>
          ) : (
            <T>Save and use</T>
          )}
        </Button>
      </div>
    </section>
  );
}

type DraftAction = { onDrafted?: (() => void) | undefined };
export function CrewThemeButton({ onDrafted }: DraftAction) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" size="xs" variant="outline" onClick={() => setOpen(true)}>
        <PaletteIcon />
        <T>Crew themes</T>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && (
          <DialogPopup className="max-w-lg">
            <CrewThemesPanel close={() => setOpen(false)} onDrafted={onDrafted} />
          </DialogPopup>
        )}
      </Dialog>
    </>
  );
}

function CrewThemesPanel({ close, onDrafted }: { close: () => void } & DraftAction) {
  const gt = useGT();
  const game = use(GameContext);
  const library = useCrewLibrary();
  const saved = useSaveTheme();
  const [selected, setSelected] = useState(library.active.id);
  const [incoming, setIncoming] = useState<CrewTheme | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const choice = library.entries.find((entry) => entry.id === selected) ?? library.active;
  const theme = incoming ?? choice.theme;
  const active = !incoming && choice.id === library.active.id;
  const custom = !incoming && library.saved.some((entry) => entry.id === choice.id);
  const pick = (id: string, candidate: CrewTheme | null = null) => {
    setSelected(id);
    setIncoming(candidate);
    setConfirm(null);
    setError(false);
  };
  const draft = () => {
    if (game?.onDraft?.(crewDraft(notes, theme ?? undefined))) {
      close();
      onDrafted?.();
    } else
      toastManager.add({
        type: "info",
        title: gt`The message box is busy. Try again when it’s ready.`,
      });
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Crew themes</T>
        </DialogTitle>
        <DialogDescription>
          <T>For all games on this device. Share separately in Spectator view.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="grid max-h-40 grid-cols-3 gap-2 overflow-y-auto py-0.5">
          {library.entries.map(({ id, theme: skin }) => {
            const name = skin?.name ?? "Glitchy";
            const isActive = id === library.active.id;
            return (
              <button
                type="button"
                key={id}
                aria-pressed={!incoming && id === choice.id}
                aria-label={name}
                aria-current={isActive ? "true" : undefined}
                onClick={() => pick(id)}
                data-crew="swatch"
                style={{ "--swatch": skin?.accent ?? "#38edb6" } as CSSProperties}
              >
                {skin?.mascot ? (
                  <CrewSprite mascot={skin.mascot} />
                ) : (
                  <img alt="" src="/glitchless/glitchy.webp" className="size-9 object-contain" />
                )}
                <span className="block w-full truncate">{name}</span>
                {isActive && (
                  <CheckIcon aria-hidden className="absolute end-1.5 top-1.5 size-3.5" />
                )}
              </button>
            );
          })}
        </div>
        {incoming && <div className="text-sm font-medium wrap-anywhere">{incoming.name}</div>}
        <CrewPreview key={JSON.stringify(theme)} theme={theme} />
        {game?.onDraft ? (
          <div className="grid min-w-0 gap-2">
            <label className="grid min-w-0 gap-1.5 text-sm font-medium">
              {theme ? gt`Remix ${{ name: theme.name }}` : <T>Make your own</T>}
              <Textarea
                rows={2}
                value={notes}
                maxLength={640}
                onChange={(event) => setNotes(event.currentTarget.value)}
                placeholder={gt`Tiny red pandas. Say “Roll out!” when the crew swarms.`}
              />
            </label>
            <div className="justify-self-end">
              <Button size="sm" type="button" variant="outline" onClick={draft}>
                <PencilLineIcon />
                <T>Open draft</T>
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            <T>Ask Glitchy for a crew theme in a game chat to make your own.</T>
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive-foreground">
            <T>Choose a valid crew theme JSON file up to 12 KB.</T>
          </p>
        )}
      </DialogPanel>
      <DialogFooter>
        <div className="flex w-full flex-wrap items-center gap-1.5">
          {confirm && custom && confirm === choice.id ? (
            <>
              <span className="me-auto text-sm">
                <T>Remove theme?</T>
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={() => setConfirm(null)}>
                <T>Cancel</T>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={() => {
                  if (saved(removeCrewTheme(confirm))) pick(active ? "glitchy" : library.active.id);
                }}
              >
                <T>Remove theme</T>
              </Button>
            </>
          ) : (
            <>
              <input
                ref={file}
                type="file"
                hidden
                accept=".json,application/json"
                aria-label={gt`Import crew theme`}
                onChange={async (event) => {
                  const upload = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (!upload) return;
                  const text =
                    upload.size <= maxCrewThemeBytes ? await upload.text().catch(() => "") : "";
                  const parsed = parseCrewTheme(text);
                  if (parsed) pick("", parsed);
                  else setError(true);
                }}
              />
              <Button size="sm" type="button" variant="ghost" onClick={() => file.current?.click()}>
                <UploadIcon />
                <T>Import</T>
              </Button>
              {theme && (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={gt`Export crew theme`}
                  onClick={() => {
                    const url = URL.createObjectURL(
                      new Blob([JSON.stringify(theme, null, 2)], { type: "application/json" }),
                    );
                    const link = document.createElement("a");
                    link.href = url;
                    link.download = theme.name + "-crew.json";
                    link.click();
                    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
                  }}
                >
                  <DownloadIcon />
                </Button>
              )}
              {custom && (
                <Button
                  size="icon-sm"
                  type="button"
                  variant="ghost-destructive"
                  aria-label={gt`Remove theme`}
                  onClick={() => setConfirm(choice.id)}
                >
                  <Trash2Icon />
                </Button>
              )}
              <div className="ms-auto">
                <Button
                  type="button"
                  size="sm"
                  disabled={active}
                  onClick={() => {
                    if (saved(incoming ? saveCrewTheme(incoming) : selectCrewTheme(choice.id)))
                      close();
                  }}
                >
                  {active ? (
                    <>
                      <CheckIcon />
                      <T>Active</T>
                    </>
                  ) : incoming ? (
                    <T>Save and use</T>
                  ) : (
                    <T>Use theme</T>
                  )}
                </Button>
              </div>
            </>
          )}
        </div>
      </DialogFooter>
    </>
  );
}
