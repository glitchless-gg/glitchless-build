import { MAX_COVER_BYTES } from "@t3tools/shared/glitchlessLook";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { parseGameLook } from "@t3tools/shared/glitchlessLook";
import { T, useGT } from "gt-react";
import { use, useState, type ReactNode } from "react";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { assetEnvironment } from "../../state/assets";
import { environmentSession } from "../../state/session";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { GameContext } from "./gameContext";
import { LookPreview } from "./GameScene";
import {
  readCover,
  renderPixels,
  saveLook,
  useGameTheme,
  useSavedCover,
  type Cover,
} from "./coverStore";

// Both an explicit preview and verified artwork selected by the Historian
// use the same thread-scoped asset grant and bounded local thumbnail decoder.
export async function fetchCover(ref: ScopedThreadRef, path: string) {
  const environmentId = ref.environmentId;
  const minted = await executeAtomQuery(
    appAtomRegistry,
    assetEnvironment.createUrl({
      environmentId,
      input: { resource: { _tag: "workspace-file", threadId: ref.threadId, path } },
    }),
    { label: "game cover", reportFailure: false, refresh: true },
  );
  const connection = appAtomRegistry.get(
    environmentSession.preparedConnectionValueAtom(environmentId),
  );
  if (minted._tag !== "Success" || connection._tag === "None") return null;
  const url = resolveAssetUrl(connection.value.httpBaseUrl, minted.value.relativeUrl);
  if (!url) return null;
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15000) });
  const size = Number(response.headers.get("content-length"));
  if (!response.ok || !Number.isSafeInteger(size) || size <= 0 || size > MAX_COVER_BYTES)
    return null;
  const image = await response.blob();
  return readCover(new File([image], "cover", { type: image.type }));
}

export function GameLookProposal({
  text,
  threadRef,
  children,
}: {
  readonly text: string;
  readonly threadRef: ScopedThreadRef | undefined;
  readonly children: ReactNode;
}) {
  const context = use(GameContext);
  const gt = useGT();
  const proposal = parseGameLook(text);
  const game = context?.game;
  const cover = useSavedCover(game);
  const theme = useGameTheme(game);
  const [image, setImage] = useState<Cover | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (
    !game ||
    !proposal ||
    !threadRef ||
    context?.threadRef?.threadId !== threadRef.threadId ||
    game.environmentId !== threadRef.environmentId
  )
    return children;
  const art = proposal.pixels ? renderPixels(proposal.pixels) : image;
  const preview = async () => {
    if (!proposal.image || busy) return;
    setBusy(true);
    setFailure(null);
    const result = await fetchCover(threadRef, proposal.image).catch(() => null);
    if (!result)
      setFailure(
        gt`Couldn’t open this cover. Check that it exists in the game folder and is a supported image up to 12 MB.`,
      );
    setImage(result);
    setBusy(false);
  };
  const apply = async (withArt: boolean, withTheme: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await saveLook([game], {
        cover: withArt && art ? art : undefined,
        theme: withTheme ? proposal.theme : undefined,
      });
      setFailure(null);
      toastManager.add({
        type: "success",
        title: gt`Applied to ${{ name: game.title }}`,
        description: gt`Open the game cover to make changes or reset it.`,
      });
    } catch {
      setFailure(gt`Couldn’t save the preview on this device.`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="my-3 grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-border bg-card p-3 text-card-foreground">
      <div className="flex items-center gap-2 font-build text-base font-semibold">
        <img alt="" src="/glitchless/glitchy.webp" className="size-7" />
        <span className="truncate">{gt`Design preview for ${{ name: game.title }}`}</span>
      </div>
      <LookPreview theme={proposal.theme ?? theme} cover={art ?? cover} />
      <div className="flex flex-wrap gap-2">
        {proposal.image && !image ? (
          <Button size="sm" disabled={busy} onClick={() => void preview()}>
            <T>Preview image from game</T>
          </Button>
        ) : null}
        {art && proposal.theme ? (
          <Button size="sm" disabled={busy} onClick={() => void apply(true, true)}>
            <T>Use both</T>
          </Button>
        ) : null}
        {art ? (
          <Button
            size="sm"
            variant={proposal.theme ? "outline" : "default"}
            disabled={busy}
            onClick={() => void apply(true, false)}
          >
            <T>Use box art</T>
          </Button>
        ) : null}
        {proposal.theme ? (
          <Button
            size="sm"
            variant={art ? "outline" : "default"}
            disabled={busy}
            onClick={() => void apply(false, true)}
          >
            <T>Use theme</T>
          </Button>
        ) : null}
      </div>
      {failure ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {failure}
        </p>
      ) : null}
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">
          <T>View design data</T>
        </summary>
        {children}
      </details>
    </section>
  );
}
