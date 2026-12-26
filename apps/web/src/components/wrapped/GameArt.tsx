import type { WrappedGameSummary } from "@t3tools/shared/wrappedReport";

import { useBroadcastMode } from "~/broadcast/broadcastMode";
import { useProjects } from "~/state/entities";

import { useSavedCover } from "../games/coverStore";
import { CoverArt } from "../games/GameCover";
import { landscapeSeed } from "../games/pixelLandscape";

const LABELS = ["#ff6b57", "#ffb87a", "#6ed6ab", "#6ea0ff", "#b48cff", "#ff82b4"] as const;

/** A cover this device already has. A deleted game has none, and a broadcast shows none. */
export function useGameCover(game: WrappedGameSummary | undefined) {
  const isPrivate = useBroadcastMode();
  const projects = useProjects();
  const project = game?.projects
    .map((ref) =>
      projects.find(
        ({ environmentId, id }) => environmentId === ref.environmentId && id === ref.projectId,
      ),
    )
    .find((found) => found !== undefined);
  const cover = useSavedCover(project);
  return isPrivate ? null : cover;
}

/** A game as a cartridge, with its cover on the label. */
export function Cartridge({ game }: { readonly game: WrappedGameSummary }) {
  const cover = useGameCover(game);
  return (
    <span
      data-wr="cartridge"
      data-bare={cover === null}
      style={{ backgroundColor: LABELS[landscapeSeed(game.key) % LABELS.length] }}
    >
      <CoverArt value={cover} className="size-full rounded-none bg-transparent ring-0" />
    </span>
  );
}
