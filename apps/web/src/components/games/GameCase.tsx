import { useGT } from "gt-react";
import { PencilIcon } from "lucide-react";
import { useState } from "react";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { Dialog, DialogPopup } from "../ui/dialog";
import { BoxArtEditor } from "./BoxArtEditor";
import { GameCover } from "./GameCover";

export function GameCase({
  game,
  compact = false,
}: {
  readonly game: SidebarProjectSnapshot;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={gt`Edit title and box art for ${{ game: game.displayName }}`}
        onClick={() => setOpen(true)}
        className={
          compact
            ? "group/case relative cursor-pointer rounded-lg focus-visible:outline-2 focus-visible:outline-ring"
            : "group/case relative mb-4 rotate-[-4deg] cursor-pointer rounded-xl border border-white/20 bg-build-sky p-1 pl-2 shadow-lg shadow-black/20 transition-transform hover:-translate-y-1 hover:rotate-0 focus-visible:rotate-0 focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transform-none motion-reduce:transition-none [@media(max-height:620px)]:hidden"
        }
      >
        <GameCover
          game={game}
          className={compact ? "size-13 rounded-lg" : "size-19 rounded-lg sm:size-25"}
        />
        <span className="absolute -right-1 -bottom-1 rounded-full bg-primary p-1.5 text-primary-foreground opacity-0 shadow-sm transition-opacity group-hover/case:opacity-100 group-focus-visible/case:opacity-100 pointer-coarse:opacity-100">
          <PencilIcon className="size-3.5" aria-hidden />
        </span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="max-w-md">
          <BoxArtEditor game={game} onClose={() => setOpen(false)} />
        </DialogPopup>
      </Dialog>
    </>
  );
}
