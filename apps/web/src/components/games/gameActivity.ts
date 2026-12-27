import {
  scopedProjectKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import {
  effectiveSnoozed,
  hasUnseenRunFailure,
} from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import {
  pendingSubagentRequestsByThread,
  subagentRequest,
} from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";

import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { resolveBackgroundThreadRunStatus } from "../backgroundThreadAnnouncement";

type Thread = EnvironmentThreadShell;
type Game = SidebarProjectSnapshot;
type Visits = Readonly<Record<string, string>>;

const priority = { approval: 0, input: 1, request: 2, limited: 3, failed: 3, ready: 4 };

export interface StudioItem {
  readonly key: string;
  readonly game: Game;
  readonly thread: Thread;
  readonly kind: keyof typeof priority;
}

export interface StudioGame {
  readonly game: Game;
  readonly thread: Thread | undefined;
  readonly playThread?: Thread | undefined;
  readonly status: "attention" | "ready" | "working" | "idle" | "offline";
  readonly notice?: StudioItem["kind"] | undefined;
  readonly helpers: number;
  readonly cooking: boolean;
  readonly hypercook?: boolean | undefined;
  readonly work?: StudioWork | undefined;
  /** What each computer was doing for this game when its updates stopped. */
  readonly away?: ReadonlyMap<EnvironmentId, StudioAway> | undefined;
}

export interface StudioWork {
  readonly lead: Thread;
  /** Working leads and their working helpers, on any computer. */
  readonly threads: readonly ScopedThreadRef[];
  /** Every one of those computers is sending updates, so silence means something. */
  readonly current: boolean;
}

export interface StudioAway {
  readonly waiting: number;
  readonly cooking: boolean;
}

function threadKey(thread: Thread) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

function signal(thread: Thread, visits: Visits): StudioItem["kind"] | "working" | null {
  const status = resolveThreadListStatus(thread);
  if (status === "input" || status === "approval" || status === "request" || status === "limited")
    return status;
  if (status === "working" || status === "preparing" || status === "waiting") return "working";
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, visits[threadKey(thread)]);
  const run = { latestRun: thread.latestRun, lastVisitedAt };
  if (status === "failed")
    return thread.latestRun?.status !== "failed" || hasUnseenRunFailure(run) ? "failed" : null;
  return status === "ready" &&
    resolveBackgroundThreadRunStatus(thread) === "completed" &&
    hasUnseenCompletion(run)
    ? "ready"
    : null;
}

export function gameActivityStatus(thread: Thread, visits: Visits) {
  const kind = signal(thread, visits);
  if (kind === "approval" || kind === "input" || kind === "request") return "attention";
  return kind === "ready" || kind === "working" ? kind : null;
}

function indexChildren(threads: readonly Thread[]) {
  const children = new Map<string, Thread[]>();
  for (const thread of threads) {
    const { parentThreadId, sideChat, relationshipToParent } = thread.lineage;
    const parent =
      parentThreadId && (sideChat || relationshipToParent === "subagent")
        ? scopeThreadRef(thread.environmentId, parentThreadId)
        : thread.delegatedFrom;
    if (!parent || thread.archivedAt || thread.deletedAt) continue;
    const key = scopedThreadKey(parent);
    const rows = children.get(key);
    if (rows) rows.push(thread);
    else children.set(key, [thread]);
  }
  return children;
}

// A parent shell carries only its strongest child request. Keep each visible sender,
// without turning questions a live coordinator can answer into requests for the user.
function inboxEntries(
  root: Thread,
  kind: StudioItem["kind"],
  children: ReadonlyMap<string, Thread[]>,
) {
  const requests: Pick<StudioItem, "thread" | "kind">[] = [];
  if (kind === "ready" || kind === "limited" || kind === "failed") return [{ thread: root, kind }];
  if (root.hasPendingApprovals) requests.push({ thread: root, kind: "approval" });
  if (root.hasPendingUserInput) requests.push({ thread: root, kind: "input" });
  if (root.pendingGuestMessageCount) requests.push({ thread: root, kind: "request" });
  if (!root.pendingSubagentRequest) return requests;
  const pending = [root];
  const seen = new Set([threadKey(root)]);
  for (const parent of pending) {
    for (const child of children.get(threadKey(parent)) ?? []) {
      const key = threadKey(child);
      if (seen.has(key)) continue;
      seen.add(key);
      if (child.pendingSubagentRequest) pending.push(child);
      if (child.lineage.sideChat) {
        if (child.hasPendingApprovals) requests.push({ thread: child, kind: "approval" });
        else if (child.hasPendingUserInput) requests.push({ thread: child, kind: "input" });
        continue;
      }
      const request = subagentRequest(child.source);
      if (!request) continue;
      if (
        request === "user_input" &&
        !child.delegatedFrom &&
        !pendingSubagentRequestsByThread([parent.source, child.source]).has(parent.id)
      )
        continue;
      requests.push({ thread: child, kind: request === "approval" ? "approval" : "input" });
    }
  }
  const rolled = root.pendingSubagentRequest === "approval" ? "approval" : "input";
  if (!requests.some((r) => r.kind === rolled)) requests.push({ thread: root, kind: rolled });
  return requests;
}

function isWorking(thread: Thread, kind: ReturnType<typeof signal>) {
  return kind === "working" || (thread.runningSubagentCount ?? 0) > 0 || !!thread.remoteWorking;
}

function workingThreads(
  roots: readonly Thread[],
  children: ReadonlyMap<string, Thread[]>,
  visits: Visits,
) {
  const pending = [...roots];
  const seen = new Set(roots.map(threadKey));
  for (const parent of pending) {
    for (const child of children.get(threadKey(parent)) ?? []) {
      const key = threadKey(child);
      // The last known state still says whether a helper on a dropped computer was working.
      if (seen.has(key) || !isWorking(child, lastSignal(child, visits))) continue;
      seen.add(key);
      pending.push(child);
    }
  }
  return pending.map((thread) => scopeThreadRef(thread.environmentId, thread.id));
}

// A dropped connection replaces "working" with "offline". Read what it was before that.
function lastSignal(thread: Thread, visits: Visits) {
  return signal({ ...thread, connectionPhase: undefined }, visits);
}

function lastKnown(
  threads: readonly Thread[],
  children: ReadonlyMap<string, Thread[]>,
  visits: Visits,
  now: string,
): StudioAway | null {
  let waiting = 0;
  let cooking = false;
  for (const thread of threads) {
    if (thread.settledOverride === "settled" || effectiveSnoozed(thread, { now })) continue;
    const kind = lastSignal(thread, visits);
    cooking ||= isWorking(thread, kind);
    // Finished work isn't waiting on anyone.
    if (!kind || kind === "working" || kind === "ready") continue;
    waiting += inboxEntries(thread, kind, children).filter(
      (entry) => entry.thread.environmentId === thread.environmentId,
    ).length;
  }
  return waiting || cooking ? { waiting, cooking } : null;
}

function byProjectKey(threads: readonly Thread[], delegatedUnderParent: ReadonlySet<string>) {
  const projects = new Map<string, Thread[]>();
  for (const thread of filterVisibleThreadListThreads(threads, { delegatedUnderParent })) {
    if (thread.deletedAt) continue;
    const key = scopedProjectKey(thread);
    const rows = projects.get(key);
    if (rows) rows.push(thread);
    else projects.set(key, [thread]);
  }
  return projects;
}

const noParents: ReadonlySet<string> = new Set();

export function studioActivity(input: {
  readonly groups: readonly Game[];
  readonly threads: readonly Thread[];
  readonly live: ReadonlySet<EnvironmentId>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly visits: Visits;
  readonly now: string;
}) {
  const groups = pickableProjectGroups(input.groups).filter((game) => !game.isScratch);
  const byProject = byProjectKey(input.threads, input.delegatedUnderParent);
  // Its parent on another computer can't pass on a request from a computer that dropped.
  const awayByProject = byProjectKey(
    input.threads.filter((thread) => !input.live.has(thread.environmentId)),
    noParents,
  );
  const children = indexChildren(input.threads);
  const queue: StudioItem[] = [];
  const games = groups.map((game): StudioGame => {
    const archived = new Set(
      game.memberProjects
        .filter((p) => p.archivedAt)
        .map((p) => scopedProjectKey({ environmentId: p.environmentId, projectId: p.id })),
    );
    let online = false;
    let helpers = 0;
    let latest: Thread | undefined;
    let playThread: Thread | undefined;
    let working: Thread | undefined;
    let first: StudioItem | undefined;
    let target: Thread | undefined;
    const leads: Thread[] = [];
    const away = new Map<EnvironmentId, StudioAway>();
    for (const ref of game.memberProjectRefs) {
      const key = scopedProjectKey(ref);
      if (archived.has(key)) continue;
      if (!input.live.has(ref.environmentId)) {
        const known = lastKnown(awayByProject.get(key) ?? [], children, input.visits, input.now);
        const other = away.get(ref.environmentId);
        if (known)
          away.set(ref.environmentId, {
            waiting: known.waiting + (other?.waiting ?? 0),
            cooking: known.cooking || !!other?.cooking,
          });
        continue;
      }
      online = true;
      for (const thread of byProject.get(key) ?? []) {
        if (!latest || thread.updatedAt > latest.updatedAt) latest = thread;
        if (
          !thread.worktreePath &&
          !thread.archivedAt &&
          !thread.delegatedFrom &&
          !thread.lineage.sideChat &&
          thread.lineage.relationshipToParent !== "subagent" &&
          (!playThread || thread.updatedAt > playThread.updatedAt)
        )
          playThread = thread;
        if (thread.settledOverride === "settled" || effectiveSnoozed(thread, { now: input.now }))
          continue;
        const kind = signal(thread, input.visits);
        helpers += thread.runningSubagentCount ?? 0;
        if (isWorking(thread, kind)) {
          leads.push(thread);
          if (!working || thread.updatedAt > working.updatedAt) working = thread;
        }
        if (kind === "working" || !kind) continue;
        for (const entry of inboxEntries(thread, kind, children)) {
          if (!input.live.has(entry.thread.environmentId)) continue;
          const item = { ...entry, game, key: itemKey(entry) };
          queue.push(item);
          if (first && compareItems(first, item) <= 0) continue;
          first = item;
          // Linked requests open their sender from the inbox. The card owns the local quest and Play.
          target = scopedProjectKey(item.thread) === key ? item.thread : thread;
        }
      }
    }
    const refs = working && workingThreads(leads, children, input.visits);
    const passive = working ? "working" : online ? "idle" : "offline";
    return {
      game,
      thread: target ?? working ?? latest,
      playThread,
      status: first ? (first.kind === "ready" ? "ready" : "attention") : passive,
      notice: first?.kind,
      helpers,
      cooking: !!working,
      hypercook: leads.some((lead) => lead.hypercook),
      work: working &&
        refs && {
          lead: working,
          threads: refs,
          current: refs.every((ref) => input.live.has(ref.environmentId)),
        },
      away: away.size ? away : undefined,
    };
  });
  return { games, queue: queue.sort(compareItems) };
}

function itemKey({ thread, kind }: Pick<StudioItem, "thread" | "kind">) {
  const id =
    kind === "input" || kind === "approval"
      ? (thread.source.pendingRuntimeRequest?.id ?? thread.pendingUserInputAt)
      : thread.latestRun?.runId;
  return JSON.stringify([threadKey(thread), kind, id]);
}

function compareItems(left: StudioItem, right: StudioItem) {
  return (
    priority[left.kind] - priority[right.kind] ||
    right.thread.updatedAt.localeCompare(left.thread.updatedAt)
  );
}
