import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  EnvironmentId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { buildSidebarProjectSnapshots } from "../../sidebarProjectGrouping";
import { makeThreadFixture } from "../../test-fixtures";
import type { Project } from "../../types";
import { gameActivityStatus, studioActivity } from "./gameActivity";

const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");
const before = "2026-01-01T00:00:00.000Z";
const now = "2026-01-01T01:00:00.000Z";
const at = DateTime.makeUnsafe(now);
const base = { visits: {}, live: new Set([local]), now, delegatedUnderParent: new Set<string>() };

function game(name: string, overrides: Partial<Project> = {}): Project {
  return {
    id: ProjectId.make(name),
    title: name,
    environmentId: local,
    workspaceRoot: "/games/" + name,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: before,
    updatedAt: before,
    scripts: [],
    ...overrides,
  };
}

function group(projects: Project[]) {
  return buildSidebarProjectSnapshots({
    projects,
    primaryEnvironmentId: local,
    resolveEnvironmentLabel: () => null,
    settings: { sidebarProjectGroupingMode: "repository", sidebarProjectGroupingOverrides: {} },
  });
}

function run(project: Project, name: string, overrides: Partial<OrchestrationV2ThreadShell> = {}) {
  const id = ThreadId.make(name);
  return presentThreadShell(project.environmentId, {
    ...makeThreadFixture({ id, projectId: project.id }).source,
    status: "running",
    latestRunId: RunId.make(name),
    updatedAt: at,
    lastVisitedAt: DateTime.makeUnsafe(before),
    ...overrides,
  });
}

const approval = { id: RuntimeRequestId.make("approve"), kind: "command", createdAt: at } as const;
const question = {
  id: RuntimeRequestId.make("answer"),
  kind: "user_input",
  createdAt: at,
} as const;

describe("Studio activity", () => {
  it("keeps five games cooking and directs each request to its sender without counting helpers twice", () => {
    const hell = game("HellBowl");
    const games = [hell, game("Kabe Rush"), game("CARTAGEDDON"), game("Parry"), game("Flinch")];
    const roots = games.map((project) => run(project, project.title, { runningSubagentCount: 2 }));
    const root = { ...roots[0]!, pendingSubagentRequest: "approval" as const };
    const child = (
      name: string,
      sideChat: boolean,
      request: OrchestrationV2ThreadShell["pendingRuntimeRequest"],
    ) =>
      run(hell, name, {
        creationSource: "mcp",
        lineage: {
          parentThreadId: root.id,
          rootThreadId: root.id,
          relationshipToParent: sideChat ? "fork" : "subagent",
          sideChat,
        },
        pendingRuntimeRequest: request,
        runningSubagentCount: 3,
      });
    const other = run(hell, "another lead", { pendingRuntimeRequest: question });
    const active = {
      ...base,
      groups: group(games),
      threads: [
        root,
        ...roots.slice(1),
        other,
        child("artist", false, approval),
        child("builder", false, approval),
        child("side", true, question),
        child("ask lead directly", false, question),
        child("private input", false, { ...question, userOnly: true }),
      ],
    };
    const result = studioActivity(active);
    expect(result.games.filter((g) => g.cooking)).toHaveLength(5);
    expect(result.games.reduce((sum, g) => sum + g.helpers, 0)).toBe(10);
    expect(result.games[0]).toMatchObject({
      status: "attention",
      notice: "approval",
      thread: { id: "artist" },
    });
    expect(result.games[0]?.playThread?.id).toBe(root.id);
    expect(result.queue.map((item) => [item.kind, item.thread.id])).toEqual([
      ["approval", "artist"],
      ["approval", "builder"],
      ["input", "side"],
      ["input", "private input"],
      ["input", "another lead"],
    ]);
    expect(new Set(result.queue.map((item) => item.key)).size).toBe(5);
    const afterApproval = studioActivity({
      ...active,
      threads: active.threads.filter((thread) => thread.id !== "artist"),
    });
    expect(afterApproval.queue).toEqual(result.queue.slice(1));
    expect(afterApproval.games[0]?.thread?.id).toBe("builder");
  });

  it("shares unread completion rules with the switcher, excluding stops, snoozes and settled runs", () => {
    const project = game("Parry");
    const done = (name: string, fields: Partial<OrchestrationV2ThreadShell> = {}) =>
      run(project, name, { status: "completed", latestRunCompletedAt: at, ...fields });
    const unseen = done("new");
    const old = done("older server", { lastVisitedAt: undefined });
    const visits = { [scopedThreadKey(scopeThreadRef(local, old.id))]: now };
    const threads = [
      unseen,
      old,
      done("seen", { lastVisitedAt: at }),
      done("stopped", { latestRunStopRequested: true }),
      done("cancelled", { status: "cancelled" }),
      done("settled", { settledOverride: "settled" }),
      done("later", { snoozedUntil: DateTime.makeUnsafe("2026-01-01T02:00:00.000Z") }),
      done("archived", { archivedAt: at }),
      done("deleted", { deletedAt: at }),
    ];
    const result = studioActivity({ ...base, groups: group([project]), visits, threads });
    expect(result.queue.map((item) => item.thread.id)).toEqual(["new"]);
    expect(result.games[0]?.thread).toBe(unseen);
    expect(gameActivityStatus(unseen, visits)).toBe("ready");
    expect(gameActivityStatus(old, visits)).toBeNull();
  });

  it("keeps linked approvals on the owning game, ignoring cached offline work and archived games", () => {
    const owner = game("Local");
    const delegated = game("Remote", { environmentId: remote, id: owner.id });
    const lead = { ...run(owner, "lead"), pendingSubagentRequest: "approval" as const };
    const task = run(delegated, "remote", {
      delegatedFrom: { environmentId: local, threadId: lead.id, title: lead.title },
      pendingRuntimeRequest: approval,
      runningSubagentCount: 2,
    });
    const archived = game("Archived", { archivedAt: before });
    const state = {
      ...base,
      groups: group([owner, delegated, archived, game("scratch", { isScratch: true })]),
      threads: [lead, task, run(archived, "hidden", { pendingRuntimeRequest: approval })],
      delegatedUnderParent: new Set([threadKey(scopeThreadRef(remote, task.id))]),
    };
    const online = studioActivity({ ...state, live: new Set([local, remote]) });
    expect(online.queue).toHaveLength(1);
    expect(online.queue[0]).toMatchObject({
      game: { environmentId: local },
      thread: { id: "remote" },
    });
    expect(online.games.map((g) => g.status)).toEqual(["attention", "idle"]);
    expect(online.games[0]?.thread).toBe(lead);
    expect(online.games.map((g) => g.away)).toEqual([undefined, undefined]);
    const cached = studioActivity(state);
    expect(cached.queue).toEqual([]);
    expect(cached.games[1]).toMatchObject({ status: "offline", helpers: 0 });
    // Nothing can be approved there, but the inbox can still say what it was waiting for.
    const dropped = (thread: typeof task) => ({ ...thread, connectionPhase: "offline" as const });
    const offline = studioActivity({
      ...state,
      threads: [
        lead,
        dropped(task),
        dropped(run(delegated, "asks", { pendingRuntimeRequest: question })),
        dropped(run(delegated, "settled", { settledOverride: "settled" })),
      ],
    });
    expect(offline.queue).toEqual([]);
    expect(offline.games[1]).toMatchObject({ status: "offline", helpers: 0 });
    expect(offline.games[1]?.away).toEqual(new Map([[remote, { waiting: 2, cooking: true }]]));
    expect(offline.games[0]?.away).toBeUndefined();
    // A dropped connection reports a running thread as offline, not as working.
    const cooking = studioActivity({ ...state, threads: [dropped(run(delegated, "compile"))] });
    expect(cooking.games[1]?.away).toEqual(new Map([[remote, { waiting: 0, cooking: true }]]));
    // Silence only means something while every helper's computer is sending updates.
    const helper = { ...task, hasPendingApprovals: false };
    const busy = { ...state, threads: [run(owner, "lead"), helper] };
    const threads = [{ threadId: "lead" }, { threadId: "remote" }];
    const both = studioActivity({ ...busy, live: new Set([local, remote]) });
    expect(both.games[0]?.work).toMatchObject({ current: true, threads });
    expect(studioActivity(busy).games[0]?.work).toMatchObject({ current: false, threads });
  });

  it("keeps independent approvals, failures and quota blocks accessible and drops a reviewed failure", () => {
    const project = game("Flinch");
    const failed = (id: string, fields: Partial<OrchestrationV2ThreadShell> = {}) =>
      run(project, id, { status: "failed", latestRunCompletedAt: at, ...fields });
    const result = studioActivity({
      ...base,
      groups: group([project]),
      threads: [
        failed("failed"),
        failed("read", { lastVisitedAt: at }),
        failed("limit", { lastErrorClass: "usage_limit" }),
        { ...run(project, "fallback", { pinnedAt: at }), pendingSubagentRequest: "approval" },
      ],
    });
    expect(result.queue.map((item) => item.kind)).toEqual(["approval", "failed", "limited"]);
    expect(result.games[0]?.thread?.id).toBe("fallback");
  });
});
