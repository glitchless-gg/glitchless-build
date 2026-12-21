import {
  GAME_STORYBOARD_IMAGES,
  type GameStoryboardPage,
  type ThreadId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { resolveDesignImage } from "@t3tools/shared/gameDirection";
import { useGT } from "gt-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useAssetUrlState } from "~/assets/assetUrls";
import {
  deliverStoryArt,
  deliverStoryRecord,
  storyboardDocument,
  type StoryRecord,
} from "./gameStoryboardDocument";

export type DesignImageSource = {
  environmentId: EnvironmentId;
  threadId: ThreadId | null;
  cwd: string;
  revision: string | null | undefined;
};

// A local draft can have a tab ID before the server has a thread. Use the
// same workspace grant as Play and never fall back after a denied request.
export function useDesignImage(
  { environmentId, threadId, cwd, revision }: DesignImageSource,
  path: string,
) {
  return useAssetUrlState(
    environmentId,
    threadId
      ? { _tag: "workspace-file", threadId, path }
      : { _tag: "draft-workspace-file", cwd, path },
    revision,
  );
}

// Resolve only verified project images through the usual user grants. Send
// bounded raster pixels to the opaque frame, never a signed URL or file bytes.
function StoryArt({
  path,
  frame,
  load,
  ...source
}: DesignImageSource & { path: string; frame: RefObject<HTMLIFrameElement | null>; load: number }) {
  const asset = useDesignImage(source, path);
  const url = asset._tag === "Success" ? asset.url : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Deliver verified pixels after the isolated document has loaded, without resetting its interactions.
  useEffect(() => {
    if (!load || !url || !frame.current) return;
    return deliverStoryArt(frame.current, path, url);
  }, [frame, load, url, path]);
  return null;
}

export function GameDesignPage({
  page,
  record,
  expanded,
  verified,
  visuals,
  ...project
}: DesignImageSource & {
  expanded: boolean;
  page: GameStoryboardPage;
  record?: StoryRecord;
  verified: readonly string[];
  visuals: NonNullable<StoryRecord["visuals"]>;
}) {
  const gt = useGT();
  const title = gt`Interactive storyboard`;
  const frame = useRef<HTMLIFrameElement>(null);
  const [load, loaded] = useState(0);
  const { phase, objective, ideas, progress, decision, palette, design } = record ?? {};
  const embedded = page.images.flatMap((name) => resolveDesignImage(name, verified) ?? []);
  const paths = [...new Set([...embedded, ...visuals.map(({ path }) => path)])].slice(
    0,
    GAME_STORYBOARD_IMAGES,
  );
  // Only attach project frames outside the custom layout if not already embedded.
  const extra = visuals.filter(
    ({ path }, i) =>
      paths.includes(path) &&
      !embedded.includes(path) &&
      visuals.findIndex((v) => v.path === path) === i,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize editable text without reloading the interactive frame.
  useEffect(() => {
    if (load && frame.current)
      deliverStoryRecord(frame.current, {
        phase,
        objective,
        ideas,
        progress,
        decision,
        palette,
        design,
        visuals: extra,
      });
  }, [load, phase, objective, ideas, progress, decision, palette, design, extra]);
  return (
    <>
      <iframe
        ref={frame}
        title={title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        className={`block w-full min-w-0 rounded-xl border bg-build-night ${expanded ? "h-[calc(100dvh-10rem)]" : "h-[clamp(22rem,59dvh,48rem)]"}`}
        srcDoc={storyboardDocument(page.html, title)}
        onLoad={() => loaded((n) => n + 1)}
      />
      {paths.map((path) => (
        <StoryArt {...project} key={path} path={path} frame={frame} load={load} />
      ))}
    </>
  );
}
