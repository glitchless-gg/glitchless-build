import { RegistryContext, useAtomSet, useAtomValue } from "@effect/atom-react";
import { useLocation } from "@tanstack/react-router";
import {
  parseScopedProjectKey,
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  type EnvironmentId,
  type PlayableCheckpoint,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { use, useEffect, useEffectEvent, useRef } from "react";
import { isCovered, readBroadcastMode } from "~/broadcast/broadcastMode";
import { randomUUID } from "~/lib/utils";
import { environmentProjects, projectEnvironment } from "~/state/projects";
import { environmentSession, sessionHasScope, useEnvironmentSessionId } from "~/state/session";
import { liveShellEnvironmentIdsAtom } from "~/state/shell";
import { toastManager } from "../ui/toast";

declare module "@tanstack/react-router" {
  interface HistoryState {
    studioPlay?: string;
  }
}

type Page = {
  projectId: ProjectId;
  workspaceRoot: string;
  path: string;
  stamp: string;
};

type Destination = Pick<Page, "projectId" | "workspaceRoot"> & {
  ref: ScopedThreadRef;
  sessionId: string | null;
};
type CheckedTarget = Destination &
  Page & {
    saved: PlayableCheckpoint;
    label: string;
  };
type SavedTarget = Destination & { commit: string };
/** Runs the game's own Play, so an engine game starts at the version picked there. */
type NativeTarget = Destination & { native: true };
export type StudioPlayTarget = CheckedTarget | SavedTarget | NativeTarget;

const remembered = Atom.make<ReadonlyMap<string, CheckedTarget>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("studio:verified-pages"),
);

function activeSession(get: <A>(atom: Atom.Atom<A>) => A, id: EnvironmentId) {
  if (
    !get(liveShellEnvironmentIdsAtom).has(id) ||
    !get(projectEnvironment.playable.permissionAtom(id))
  )
    return;
  const session = get(environmentSession.sessionStateAtom(id));
  if (
    session._tag !== "Success" ||
    !session.value.authenticated ||
    !sessionHasScope(session, AuthFilesystemReadScope) ||
    !sessionHasScope(session, AuthFilesystemWriteScope)
  )
    return;
  return session.value.sessionId ?? null;
}

const available = Atom.make((get) => {
  const result = new Map<string, CheckedTarget>();
  const pages = get(remembered);
  if (!pages.size) return result;
  for (const [key, target] of pages) {
    const id = target.ref.environmentId;
    if (activeSession(get, id) !== target.sessionId) continue;
    const project = get(environmentProjects.projectAtom(scopeProjectRef(id, target.projectId)));
    if (project?.workspaceRoot === target.workspaceRoot && !project.archivedAt)
      result.set(key, target);
  }
  return result;
});

type Thread = Pick<
  EnvironmentThreadShell,
  "id" | "environmentId" | "projectId" | "worktreePath" | "archivedAt" | "deletedAt"
>;

const readHeads = Atom.family((key: string) => {
  const [environmentId, projectIds] = JSON.parse(key) as [EnvironmentId, ProjectId[]];
  return Atom.make((get) =>
    projectEnvironment.playableHeads.run(get.registry, {
      environmentId,
      input: { projectIds, native: true },
    }),
  );
});

// Group by connection, independent of card order and live thread updates. No timers or
// full thread subscriptions. Only the selected game's history is opened on a click.
const previouslySaved = Atom.family((keys: string) =>
  Atom.make((get) => {
    const batches = new Map<EnvironmentId, ProjectId[]>();
    const result = new Map<string, Omit<SavedTarget, "ref"> | Omit<NativeTarget, "ref">>();
    for (const key of JSON.parse(keys) as string[]) {
      const ref = parseScopedProjectKey(key);
      if (!ref) continue;
      const ids = batches.get(ref.environmentId) ?? [];
      ids.push(ref.projectId);
      batches.set(ref.environmentId, ids);
    }
    for (const [environmentId, ids] of batches) {
      const sessionId = activeSession(get, environmentId);
      if (sessionId === undefined) continue;
      const canLaunch = get(projectEnvironment.launchGame.permissionAtom(environmentId));
      for (let i = 0; i < ids.length; i += 128) {
        const projectIds = ids.slice(i, i + 128);
        const heads = get(readHeads(JSON.stringify([environmentId, projectIds, sessionId])));
        if (heads._tag !== "Success") continue;
        for (const { projectId, commit, native } of heads.value) {
          const ref = scopeProjectRef(environmentId, projectId);
          const project = get(environmentProjects.projectAtom(ref));
          if (!project || project.archivedAt || !projectIds.includes(projectId)) continue;
          const at = { projectId, sessionId, workspaceRoot: project.workspaceRoot };
          if (commit) result.set(scopedProjectKey(ref), { ...at, commit });
          else if (native && canLaunch) result.set(scopedProjectKey(ref), { ...at, native });
        }
      }
    }
    return result;
  }),
);

export function useStudioPlay(threads: readonly (Thread | undefined)[] = []) {
  const targets = useAtomValue(available);
  const keys = new Set<string>();
  for (const thread of threads) {
    if (thread && !thread.archivedAt && !thread.deletedAt && !thread.worktreePath)
      keys.add(scopedProjectKey(thread));
  }
  const saved = useAtomValue(previouslySaved(JSON.stringify([...keys].sort())));
  return (thread: Thread | undefined): StudioPlayTarget | undefined => {
    if (!thread || thread.archivedAt || thread.deletedAt || thread.worktreePath) return;
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    const target = targets.get(scopedThreadKey(ref));
    if (target?.projectId === thread.projectId) return target;
    const prior = saved.get(scopedProjectKey(thread));
    return prior ? { ...prior, ref } : undefined;
  };
}

// Only an opaque nonce goes through history. URLs, Back and reloads cannot replay a launch.
let intent:
  | { token: string; target: StudioPlayTarget; expires: number; broadcast: boolean }
  | undefined;

export function studioPlayState(target: StudioPlayTarget) {
  const token = randomUUID();
  intent = { token, target, expires: Date.now() + 30_000, broadcast: readBroadcastMode() };
  return { studioPlay: token };
}

function takeIntent(token: string | undefined, key: string) {
  if (!intent || intent.token !== token || scopedThreadKey(intent.target.ref) !== key) return;
  const request = intent;
  intent = undefined;
  return request;
}

export function useStudioPlayback(
  ref: ScopedThreadRef | null | undefined,
  page: Page | undefined,
  pending: boolean,
  checked: { saved: PlayableCheckpoint; label: string } | undefined,
  launch: ((saved: PlayableCheckpoint) => void) | undefined,
  history?: Pick<Page, "projectId" | "workspaceRoot"> & {
    pending: boolean;
    latest: PlayableCheckpoint | undefined;
  },
  engine?: Pick<Page, "projectId" | "workspaceRoot"> & { open: () => void },
) {
  const token = useLocation({ select: (location) => location.state.studioPlay });
  const sessionId = useEnvironmentSessionId(page && ref ? ref.environmentId : null);
  const setPages = useAtomSet(remembered);
  const registry = use(RegistryContext);
  const gt = useGT();
  const queued = useRef<ReturnType<typeof takeIntent>>(undefined);
  const open = useEffectEvent((key: string) => {
    const request = queued.current;
    queued.current = undefined;
    if (!request || request.token !== token || scopedThreadKey(request.target.ref) !== key) return;
    const target = request.target;
    const stale =
      request.expires < Date.now() || isCovered() || request.broadcast !== readBroadcastMode();
    if ("native" in target) {
      if (
        !stale &&
        engine?.projectId === target.projectId &&
        engine.workspaceRoot === target.workspaceRoot &&
        activeSession((atom) => registry.get(atom), target.ref.environmentId) === target.sessionId
      )
        engine.open();
      else toastManager.add({ type: "info", title: gt`This version couldn’t start.` });
      return;
    }
    const saved =
      "commit" in target
        ? history?.projectId === target.projectId &&
          history.workspaceRoot === target.workspaceRoot &&
          history.latest?.commit === target.commit &&
          activeSession((atom) => registry.get(atom), target.ref.environmentId) === target.sessionId
          ? history.latest
          : undefined
        : registry.get(available).get(key) === target
          ? target.saved
          : undefined;
    if (!launch || stale || !saved) {
      toastManager.add({
        type: "info",
        title:
          ("stamp" in target && page && page.stamp !== target.stamp) ||
          ("commit" in target && history?.latest && history.latest.commit !== target.commit)
            ? gt`This version changed. Press Play again when it’s ready.`
            : gt`Couldn’t open the saved copy. Your game is unchanged.`,
      });
      return;
    }
    launch(saved);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Sync the checkout with Studio and consume its launch once, after Strict Mode has settled.
  useEffect(() => {
    if (!ref) return;
    const key = scopedThreadKey(ref);
    // Take ownership even while loading. Leaving this thread cancels the request.
    if (queued.current?.token !== token) queued.current = takeIntent(token, key);
    if (pending || (queued.current && "commit" in queued.current.target && history?.pending))
      return;
    setPages((previous) => {
      const prior = previous.get(key);
      const unchanged =
        prior &&
        page &&
        prior.projectId === page.projectId &&
        prior.workspaceRoot === page.workspaceRoot &&
        prior.sessionId === sessionId &&
        prior.path === page.path &&
        prior.stamp === page.stamp;
      if (page && checked && checked.saved.sourcePath === page.path) {
        if (
          unchanged &&
          prior.saved.commit === checked.saved.commit &&
          prior.label === checked.label
        )
          return previous;
        const next = new Map(previous);
        next.set(key, { ref, sessionId, ...page, ...checked });
        return next;
      }
      if (!prior || unchanged) return previous;
      const next = new Map(previous);
      next.delete(key);
      return next;
    });
    if (!queued.current) return;
    let active = true;
    queueMicrotask(() => {
      if (active) open(key);
    });
    return () => {
      active = false;
    };
  }, [ref, page, pending, sessionId, checked, token, setPages, history?.pending]);
}
