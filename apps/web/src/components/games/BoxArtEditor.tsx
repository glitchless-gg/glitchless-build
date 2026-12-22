import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { gameLookBrief, type DesignBrief, type GameTheme } from "@t3tools/shared/glitchlessLook";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { AgentDesignBrief, GameAppearance } from "./GameAppearance";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CheckIcon, ImagePlusIcon, RotateCcwIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useProjectGroupUpdate } from "../../hooks/useProjectGroupUpdate";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useEnvironmentsWithScope } from "../../state/session";
import { Button } from "../ui/button";
import {
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
  DialogDescription,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import {
  coverTiles,
  readCover,
  saveLook,
  useGameTheme,
  useSavedCover,
  type Cover,
} from "./coverStore";
import { CoverArt } from "./GameCover";

function CoverOptions({
  current,
  onChange,
}: {
  readonly current: Cover | null;
  readonly onChange: (tile: (typeof coverTiles)[number]) => void;
}) {
  const gt = useGT();
  const names = {
    orbit: gt`Liftoff`,
    forest: gt`Forest portal`,
    rush: gt`Sunset drive`,
    tide: gt`Lighthouse`,
    garden: gt`Cottage`,
    forge: gt`Mech`,
  };

  return (
    <div className="grid grid-cols-6 gap-1.5 sm:gap-2">
      {coverTiles.map((tile) => (
        <button
          key={tile}
          type="button"
          aria-label={names[tile]}
          aria-pressed={tile === current}
          className="relative cursor-pointer rounded-lg -outline-offset-2 transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-ring aria-pressed:outline-3 aria-pressed:-outline-offset-3 aria-pressed:outline-primary motion-reduce:transition-none"
          onClick={() => onChange(tile)}
        >
          <CoverArt value={tile} className="aspect-square h-auto w-full rounded-lg" />
          {tile === current ? (
            <CheckIcon
              aria-hidden
              className="absolute right-1 bottom-1 size-4 rounded-full bg-primary p-0.5 text-primary-foreground"
              strokeWidth={3}
            />
          ) : null}
        </button>
      ))}
    </div>
  );
}

export function BoxArtEditor({
  game,
  onClose,
  onDraft = onClose,
  initialPage = "art",
}: {
  readonly game: SidebarProjectSnapshot;
  readonly onClose: () => void;
  readonly onDraft?: () => void;
  readonly initialPage?: "art" | "theme";
}) {
  const gt = useGT();
  const saved = useSavedCover(game);
  const savedTheme = useGameTheme(game);
  const [theme, setTheme] = useState<GameTheme | null | undefined>();
  const [page, setPage] = useState<"art" | "theme" | "agent">(initialPage);
  const [brief, setBrief] = useState<DesignBrief>({ focus: "art", format: "image", notes: "" });
  const draft = useNewThreadHandler();
  const tabs = { art: gt`Box art`, theme: gt`Theme`, agent: gt`Ask Glitchy` };
  const [selected, setSelected] = useState<Cover | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [title, setTitle] = useState(game.displayName);
  const { updateProjectGroup } = useProjectGroupUpdate();
  const editableIds = useEnvironmentsWithScope(game.memberProjects, AuthOrchestrationOperateScope);
  const canRename = game.memberProjects.every((member) => editableIds.has(member.environmentId));
  const picker = useRef<HTMLInputElement>(null);
  const current = selected === undefined ? saved : selected;
  const upload = async (file: File) => {
    setBusy(true);
    const result = await readCover(file).catch(() => null);
    setBusy(false);
    if (result === null) {
      setFailure(gt`Choose a valid PNG, JPEG or WebP up to 12 MB and 48 megapixels.`);
      return;
    }
    setFailure(null);
    setSelected(result);
  };
  const ask = async () => {
    if (busy) return;
    setBusy(true);
    const opened = await draft(scopeProjectRef(game.environmentId, game.id), {
      prompt: gameLookBrief(brief),
    }).catch(() => null);
    setBusy(false);
    if (opened) onDraft();
    else setFailure(gt`Couldn’t open a design draft. Check that the game is connected.`);
  };
  const save = async () => {
    if (busy || !title.trim()) return;
    setBusy(true);
    setFailure(null);
    try {
      if (canRename && title.trim() !== game.displayName) {
        const result = await updateProjectGroup(
          game.memberProjects,
          { title: title.trim() },
          gt`Couldn’t rename this game`,
        );
        if (result._tag === "Failure") {
          setBusy(false);
          return;
        }
      }
      await saveLook(game.memberProjects, { cover: selected, theme });
      toastManager.add({ type: "success", title: gt`Game details saved` });
      onClose();
    } catch {
      setFailure(
        gt`Couldn’t save the cover on this device. Check available storage and try again.`,
      );
    }
    setBusy(false);
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Edit game</T>
        </DialogTitle>
        <DialogDescription>
          {page === "agent" ? (
            <T>Draft a design request for your game.</T>
          ) : page === "theme" ? (
            <T>Choose a backdrop for this game. Try Pixel world to see your crew at work.</T>
          ) : (
            <T>The title changes in Build. Your folder keeps its name.</T>
          )}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <form
          id="build-edit-game"
          className="grid min-w-0 grid-cols-1 gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (page === "agent") void ask();
            else void save();
          }}
        >
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted/60 p-1">
            {(["art", "theme", "agent"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                disabled={busy || (tab === "agent" && !canRename)}
                className="flex cursor-pointer items-center justify-center gap-1 rounded-lg px-1 py-2 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm"
                aria-pressed={tab === page}
                onClick={() => {
                  setFailure(null);
                  setPage(tab);
                }}
              >
                {tab === "agent" ? (
                  <img alt="" className="hidden size-5 sm:block" src="/glitchless/glitchy.webp" />
                ) : null}
                {tabs[tab]}
              </button>
            ))}
          </div>
          {page === "agent" ? (
            <AgentDesignBrief brief={brief} change={setBrief} />
          ) : page === "theme" ? (
            <GameAppearance
              game={game}
              theme={theme === undefined ? savedTheme : theme}
              change={setTheme}
              cover={current}
            />
          ) : (
            <>
              <div className="flex min-w-0 items-center gap-4">
                <CoverArt value={current} className="size-21 rounded-xl shadow-md sm:size-24" />
                <label className="min-w-0 flex-1 space-y-1.5 text-sm font-medium">
                  <T>Game title</T>
                  <Input
                    value={title}
                    required
                    disabled={!canRename || busy}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={120}
                  />
                  <span
                    className="block truncate text-xs font-normal text-muted-foreground"
                    dir="auto"
                  >
                    {game.workspaceRoot}
                  </span>
                </label>
              </div>
              <fieldset className="grid min-w-0 grid-cols-1 gap-3" disabled={busy}>
                <legend className="mb-2 text-sm font-medium">
                  <T>Box art</T>
                </legend>
                <CoverOptions
                  current={current}
                  onChange={(tile) => {
                    setSelected(tile);
                    setFailure(null);
                  }}
                />
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={picker}
                    type="file"
                    className="hidden"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) void upload(file);
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => picker.current?.click()}
                  >
                    <ImagePlusIcon aria-hidden />
                    <T>Choose an image</T>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setFailure(null);
                      setSelected(null);
                    }}
                  >
                    <RotateCcwIcon aria-hidden />
                    <T>Reset cover</T>
                  </Button>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  <T>
                    Only this device stores the square cover. Choose a PNG, JPEG or WebP up to 12
                    MB.
                  </T>
                </p>
              </fieldset>
            </>
          )}
          {failure ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              {failure}
            </p>
          ) : null}
        </form>
      </DialogPanel>
      <DialogFooter variant="bare">
        <Button variant="outline" disabled={busy} onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button
          type="submit"
          form="build-edit-game"
          disabled={busy || (page !== "agent" && title.trim() === "")}
        >
          {page === "agent" ? <T>Open draft</T> : <T>Save changes</T>}
        </Button>
      </DialogFooter>
    </>
  );
}
