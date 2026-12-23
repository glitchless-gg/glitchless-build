import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { turnItemOutputImages } from "@t3tools/client-runtime/work-log/item-detail";
import { resolveViewedImageAsset } from "@t3tools/client-runtime/work-log/presentation";
import type { AssetResource } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { T, useGT } from "gt-react";
import { ChevronRightIcon, ImageIcon } from "lucide-react";
import { useState } from "react";
import { useAssetUrlState, type AssetUrlState } from "~/assets/assetUrls";
import { cn } from "~/lib/utils";
import { useQuietThreadProjection, useQuietThreadVisibleTurnItems } from "~/state/entities";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import type { Seat } from "./CrewScene";

const shownPictures = 3;

type DeskPicture = {
  readonly key: string;
  readonly resource: AssetResource;
  /** Helpers overwrite one screenshot file, so each look at it needs its own URL. */
  readonly revision: string;
  readonly viewedAt: string;
};

/** The newest distinct pictures the helper looked at in one run, newest first. */
function deskPictures(
  items: readonly ThreadStructureVisibleTurnItem[],
  child: NonNullable<Seat["child"]>,
): readonly DeskPicture[] {
  const pictures = new Map<string, DeskPicture>();
  for (const { item } of items.toReversed()) {
    // A running or failed call may name a file that is not there.
    if (item.type !== "dynamic_tool" || item.runId !== child.runId || item.status !== "completed")
      continue;
    const viewed = item.viewedImagePath
      ? resolveViewedImageAsset(item.viewedImagePath, { threadId: child.ref.threadId })?.resource
      : undefined;
    // A picture missing there must not be swapped for a file at the same path on this computer.
    const resources: readonly AssetResource[] =
      viewed?._tag === "media-file"
        ? [{ ...viewed, hostOnly: true }]
        : viewed
          ? [viewed]
          : turnItemOutputImages(item);
    for (const resource of resources) {
      const key = JSON.stringify(resource);
      if (pictures.has(key)) continue;
      pictures.set(key, {
        key,
        resource,
        revision: item.id,
        viewedAt: DateTime.formatIso(item.completedAt ?? item.updatedAt),
      });
      if (pictures.size === shownPictures) return [...pictures.values()];
    }
  }
  return [...pictures.values()];
}

// A picture can be a reference the helper opened, so never call it progress. Its file name
// stays out of the page: streamers show these on screen.
function Snapshot({
  picture,
  asset,
  onEnlarge,
}: {
  picture: DeskPicture;
  asset: AssetUrlState;
  onEnlarge: (src: string) => void;
}) {
  const gt = useGT();
  const src = asset._tag === "Success" ? asset.url : null;
  const [failed, setFailed] = useState<string | null>(null);
  const shown = src !== null && src !== failed;
  return (
    <li className="min-w-0">
      <button
        type="button"
        disabled={!shown}
        aria-label={gt`Enlarge picture`}
        onClick={() => src && onEnlarge(src)}
        className="relative grid aspect-video min-h-11 w-full place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground enabled:cursor-pointer focus-visible:outline-2 focus-visible:outline-ring"
      >
        <ImageIcon aria-hidden className="size-4" />
        {shown && (
          <img
            src={src}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(src)}
            className="absolute inset-0 size-full object-cover"
          />
        )}
      </button>
      <span className="mt-0.5 block text-2xs text-muted-foreground">
        <T>Viewed by agent</T> · <RelativeTime timestamp={picture.viewedAt} />
      </span>
    </li>
  );
}

function SnapshotStrip({
  pictures,
  child,
}: {
  pictures: readonly DeskPicture[];
  child: NonNullable<Seat["child"]>;
}) {
  const gt = useGT();
  const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);
  // The helper's own computer serves its files.
  const { environmentId } = child.ref;
  const [first, second, third] = pictures;
  const assets = [
    useAssetUrlState(environmentId, first?.resource ?? null, first?.revision),
    useAssetUrlState(environmentId, second?.resource ?? null, second?.revision),
    useAssetUrlState(environmentId, third?.resource ?? null, third?.revision),
  ];
  const enlarge = (src: string) => {
    const images = assets.flatMap((asset) =>
      asset._tag === "Success" ? [{ src: asset.url, name: gt`Viewed by agent` }] : [],
    );
    setPreview({ images, index: images.findIndex((image) => image.src === src) });
  };
  return (
    <>
      <ul aria-label={gt`Pictures`} className="m-0 grid list-none grid-cols-3 gap-1.5 p-0">
        {pictures.map((picture, index) => (
          <Snapshot
            key={picture.key}
            picture={picture}
            asset={assets[index]!}
            onEnlarge={enlarge}
          />
        ))}
      </ul>
      {preview && <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} />}
    </>
  );
}

/**
 * The desk's pictures behind a button. A working desk already streams its run for the current
 * step, so the button only shows once there is one. Any other desk loads its run when opened.
 */
export function DeskSnapshots({
  row,
  open,
  onToggle,
}: {
  row: Seat;
  open: boolean;
  onToggle: () => void;
}) {
  const { child } = row;
  const live = row.active && row.status === "running" && !row.attention;
  const ref = child && (live || open) ? child.ref : null;
  const items = useQuietThreadVisibleTurnItems(ref);
  const loaded = useQuietThreadProjection(open && child ? child.ref : null) !== null;
  if (!child) return null;
  const pictures = ref ? deskPictures(items, child) : [];
  if (!pictures.length && (live || loaded)) return null;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 pb-1.5">
      <Button type="button" size="xs" variant="ghost-muted" aria-expanded={open} onClick={onToggle}>
        <ImageIcon aria-hidden />
        <T>Pictures</T>
        {open && !loaded ? (
          <Spinner aria-hidden size="sm" />
        ) : (
          <ChevronRightIcon aria-hidden className={cn("size-3.5", open && "rotate-90")} />
        )}
      </Button>
      {open && pictures.length > 0 && (
        <div className="w-full max-w-xl">
          <SnapshotStrip pictures={pictures} child={child} />
        </div>
      )}
    </div>
  );
}
