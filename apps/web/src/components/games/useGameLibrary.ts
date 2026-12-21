import { useAtomValue } from "@effect/atom-react";
import {
  AuthFilesystemWriteScope,
  AuthFilesystemReadScope,
  AuthPreviewOperateScope,
  AuthOrchestrationOperateScope,
  type ScopedThreadRef,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { use, useEffect, useEffectEvent, useState } from "react";
import { isCovered, readBroadcastMode } from "~/broadcast/broadcastMode";
import { openPreviewSession } from "../preview/openPreviewSession";
import type { OpenPreviewMutation } from "~/browser/openFileInPreview";
import { usePreviewAvailable } from "~/browser/previewRuntime";
import {
  markLocalViewer,
  previewNavStatus,
  readThreadPreviewState,
  setActivePreviewTab,
} from "~/previewStateStore";
import { rightPanelHostRef, useRightPanelStore } from "~/rightPanelStore";
import { previewEnvironment } from "~/state/preview";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { GameContext } from "./gameContext";
import { recordBuildUsage } from "../../buildUsage";
import { referenceProjectKey } from "@t3tools/shared/glitchless";
import { storyEvidence } from "./storyBrief";
import { ensureLocalApi } from "../../localApi";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { projectEnvironment } from "../../state/projects";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { toastManager } from "../ui/toast";

function useLocalViewer(environmentId: EnvironmentId | undefined) {
  const primary = useAtomValue(primaryEnvironmentIdAtom);
  // The library belongs to the machine running the game agent. Never direct
  // a remote viewer to an unrelated process on their own loopback address.
  return environmentId &&
    primary === environmentId &&
    (window.desktopBridge || ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname))
    ? environmentId
    : null;
}

const screenId = /^[a-zA-Z0-9_-]{1,96}\/[a-zA-Z0-9_.-]{1,96}$/;

// A fragment is local to the viewer tab. Only pass the opaque game key,
// exact title slugs for old tags, and validated citation IDs. No paths,
// prompt text or source URLs are sent to the library server.
export function referenceProfile(
  game: { id: string; title: string },
  designTitle: string | undefined,
  references: readonly { id: string }[],
) {
  const params = new URLSearchParams({ project: referenceProjectKey(game.id) });
  for (const title of [designTitle, game.title]) {
    const tag = title
      ?.toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (tag && tag.length <= 96 && !params.has("tag", tag)) params.append("tag", tag);
  }
  for (const { id } of references.slice(0, 24)) {
    if (screenId.test(id)) params.append("ref", id);
  }
  return params;
}

// Select an existing viewer or open its own tab. Navigating the selected
// tab here would throw away a playtest in progress.
export async function openGameViewer(
  port: number,
  id: string | undefined,
  preview: { threadRef: ScopedThreadRef; openPreview: OpenPreviewMutation } | null,
  boardProject?: string,
  profile?: URLSearchParams,
) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || isCovered()) return false;
  const screen = id && screenId.test(id) ? "#/screen/" + id : "";
  const origin = "http://127.0.0.1:" + port;
  const url = origin + "/" + screen;
  // Refresh a stale lens after the Researcher reuses captures from the shared
  // library or the Historian updates the title. The viewer consumes its hash.
  const digest = profile && !boardProject ? referenceProjectKey(profile.toString()) : undefined;
  const launch =
    profile && !boardProject
      ? origin + "/#/project?" + profile + (screen ? "&open=" + encodeURIComponent(id!) : "")
      : url;
  const thread = preview && rightPanelHostRef(preview.threadRef);
  if (preview && thread && thread.environmentId === preview.threadRef.environmentId) {
    const state = readThreadPreviewState(thread);
    const existing = Object.values(state.sessions).find((tab) => {
      if (
        state.viewerOrigins?.[tab.tabId] !== origin ||
        (digest && state.referenceProfiles?.[tab.tabId] !== digest) ||
        state.boardViewers?.[tab.tabId]?.project !== boardProject ||
        tab.automationOwner !== undefined ||
        tab.openerTabId !== undefined ||
        state.closingTabIds.has(tab.tabId) ||
        state.suppressedTabIds.has(tab.tabId)
      )
        return false;
      const nav = previewNavStatus(tab, state.desktopByTabId[tab.tabId] ?? null);
      if (nav._tag !== "Success" && nav._tag !== "Loading") return false;
      if (nav.url === launch || nav.url === url) return true;
      // The References shortcut opens the collection. Keep an existing search
      // or detail view intact without mistaking it for the complete game list.
      return !screen && (digest ? nav.url === url + "#/" : nav.url.startsWith(url + "#"));
    });
    if (existing) {
      setActivePreviewTab(thread, existing.tabId);
      useRightPanelStore.getState().openBrowser(thread, existing.tabId);
      return true;
    }
    const result = await openPreviewSession({ ...preview, threadRef: thread, url: launch });
    if (result._tag === "Success" && !isCovered()) {
      const { tabId } = result.value;
      markLocalViewer(thread, tabId, origin, boardProject, digest);
      useRightPanelStore.getState().openBrowser(thread, tabId);
      return true;
    }
  }
  // The curtain may have gone up while the local server was starting.
  if (!readBroadcastMode()) {
    await ensureLocalApi().shell.openExternal(launch);
  }
  return false;
}

function useViewerWindow(local: EnvironmentId | null, onOpenBrowser?: () => void) {
  const context = use(GameContext);
  const threadRef = context?.threadRef;
  const gt = useGT();
  const canPreview = useEnvironmentScope(local, AuthPreviewOperateScope);
  const available = usePreviewAvailable(local);
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  return async (port: number, id?: string, boardProject?: string) => {
    const preview =
      threadRef && threadRef.environmentId === local && canPreview && available
        ? { threadRef, openPreview }
        : null;
    const profile =
      !boardProject && context && context.game.environmentId === local
        ? referenceProfile(
            context.game,
            context.designTitle,
            storyEvidence(
              context.storyMessages ?? [],
              context.game.workspaceRoot,
              [],
              undefined,
              context.research,
            ).references,
          )
        : undefined;
    const embedded = await openGameViewer(port, id, preview, boardProject, profile);
    if (context && (embedded || !readBroadcastMode()) && !isCovered())
      recordBuildUsage({
        type: "feature_used",
        game: context.game.id,
        feature: boardProject ? "Assets" : "References",
      });
    if (embedded) onOpenBrowser?.();
    else if (readBroadcastMode() && !isCovered()) {
      toastManager.add({
        type: "error",
        title: gt`This viewer needs Build’s browser during a broadcast.`,
      });
    }
  };
}

export function useAssetBoard(onOpenBrowser?: () => void) {
  const game = use(GameContext)?.game;
  const local = useLocalViewer(game?.environmentId);
  const show = useViewerWindow(local, onOpenBrowser);
  const allowed = useEnvironmentScope(local, AuthFilesystemWriteScope);
  const canRead = useEnvironmentScope(local, AuthFilesystemReadScope);
  const open = useAtomCommand(projectEnvironment.assetBoard, { reportFailure: false });
  const gt = useGT();
  if (!game || !local || !allowed || !canRead) return null;
  return async () => {
    try {
      const result = await open({ environmentId: local, input: { projectId: game.id } });
      if (result._tag === "Success" && result.value) {
        await show(result.value, undefined, game.id);
        return;
      }
    } catch {
      /* The composer and game stay open if the board cannot start. */
    }
    toastManager.add({
      type: "error",
      title: gt`Couldn’t open Assets. Check this game’s folders and write access.`,
    });
  };
}

export function useGameLibrary(
  environmentId: EnvironmentId | undefined,
  previews = false,
  onOpenBrowser?: () => void,
) {
  const viewerId = useLocalViewer(environmentId);
  const local = useEnvironmentScope(viewerId, AuthOrchestrationOperateScope) ? viewerId : null;
  const show = useViewerWindow(local, onOpenBrowser);
  const gt = useGT();
  const start = useOrchestrationCommand(projectEnvironment.gameLibrary, { reportFailure: false });
  const [viewer, setViewer] = useState<{ id: EnvironmentId; port: number }>();
  const load = useEffectEvent(async (id: EnvironmentId) => {
    const result = await start({ environmentId: id, input: {} });
    return result._tag === "Success" ? result.value : null;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- open the scoped viewer only when the creator visits Art with saved library items.
  useEffect(() => {
    if (!local || !previews) return;
    let active = true;
    void load(local)
      .then((port) => {
        if (active && port) setViewer({ id: local, port });
      })
      .catch(() => {
        /* Source links are still available. */
      });
    return () => {
      active = false;
    };
  }, [local, previews]);
  if (!local) return null;
  const open = async (id?: string) => {
    try {
      const result = await start({ environmentId: local, input: {} });
      if (result._tag === "Success" && result.value) {
        await show(result.value, id);
        return;
      }
    } catch {
      // A failed launch must leave the source links and draft intact.
    }
    toastManager.add({ type: "error", title: gt`Couldn’t open References on this computer.` });
  };
  return { open, port: previews && viewer?.id === local ? viewer.port : undefined };
}

// Glitchless UI writes a sibling PNG for large screenshots. Derive the path
// only from two library slugs, never the source URL or the lesson text.
export function libraryPreview(port: number | undefined, id: string) {
  if (
    !port ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !/^[a-z0-9][a-z0-9_-]{0,95}\/[a-z0-9][a-z0-9_-]{0,95}$/i.test(id)
  )
    return null;
  const [game, screen] = id.split("/");
  return "http://127.0.0.1:" + port + "/pic/" + game + "/screens/" + screen + ".preview.png";
}
