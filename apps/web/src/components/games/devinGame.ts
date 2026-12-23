import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  DevinRepo,
  DevinVersionEntry,
  type GameQuest,
  type ScopedThreadRef,
  repositoryGroupingKeyOf,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { privateSpans } from "../../broadcast/broadcastText";

type Project = Pick<
  EnvironmentProject,
  "id" | "environmentId" | "title" | "repositoryIdentity" | "workspaceRoot"
>;
type Thread = Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "branch"> &
  Partial<Pick<EnvironmentThreadShell, "worktreePath" | "id">>;
type Source = {
  readonly game: Project & {
    readonly memberProjects?: readonly Project[];
    readonly displayName?: string;
  };
  readonly thread?: Thread | null | undefined;
  readonly name?: string | undefined;
  readonly quest?: Pick<GameQuest, "done" | "objective"> | undefined;
};

export function devinCheckout({ game, thread }: Source) {
  if (!thread) return game;
  return (game.memberProjects ?? [game]).find(
    (member) => member.environmentId === thread.environmentId && member.id === thread.projectId,
  );
}

export type DevinCheckout = Project;
export type DevinBuild = { readonly path: string; readonly name: string };
const standalone = Schema.is(DevinVersionEntry);
const numbers = (text: string) => text.match(/(?<![\d.])\d+\.\d+\.\d+(?!\.\d|\d)/g) ?? [];

export function devinVersions(
  items: readonly DevinBuild[],
  preferred: string | undefined,
  tasks: readonly string[] = [],
) {
  const unique = new Map<string, DevinBuild>();
  for (const item of items) {
    if (standalone(item.path) && !unique.has(item.path)) unique.set(item.path, item);
  }
  const options = [...unique.values()];
  // An exact version in the brief can distinguish a shipped game from an older Play default.
  // Never infer a target from a partial number, file name or a choice between several builds.
  const requested = new Set(tasks.flatMap(numbers));
  const matches = options.filter((item) => numbers(item.name).some((n) => requested.has(n)));
  const suggested =
    matches.length === 1 && requested.size === 1 ? matches[0] : unique.get(preferred ?? "");
  const release = options.find((item) => /\brelease\s+v?\d+\.\d+/i.test(item.name));
  const exact =
    matches.length === 1 && requested.size === 1
      ? matches[0]
      : requested.size === 0 && options.length === 1
        ? options[0]
        : undefined;
  return { options, suggested: suggested ?? options[0], release, exact };
}

export function devinProposal(thread: ScopedThreadRef, messageId: string) {
  return bytesToHex(
    sha256(utf8ToBytes(JSON.stringify([thread.environmentId, thread.threadId, messageId]))),
  );
}

export function devinChatTarget(builds: readonly DevinBuild[], question: string, task: string) {
  if (!/\b(?:devin|cloud)\b/i.test(question)) return;
  // Never silently change a different budget or pick between two versions.
  for (const text of [question, task]) {
    for (const limit of text.matchAll(/(\d+(?:[.,]\d+)?|[a-z]+)[ -]*acus?\b/gi)) {
      if (!/^(?:5|five)$/i.test(limit[1]!)) return;
    }
  }
  return devinVersions(builds, undefined, [question, task]).exact;
}

/** Local dialog suggestions. Only the reviewed request goes to the desktop bridge. */
export interface DevinGame {
  readonly projectKey: string;
  readonly threadRef?: ScopedThreadRef;
  readonly name: string;
  readonly repo?: string | undefined;
  readonly branch?: string | undefined;
  readonly objective?: string | undefined;
}

const validRepo = Schema.is(DevinRepo);

export function devinRepository(input: string) {
  const short = input
    .trim()
    .replace(/^(?:https:\/\/github\.com\/|git@github\.com:)/i, "")
    .replace(/\/$/, "")
    .replace(/\.git$/i, "");
  return validRepo(short) && !privateSpans(short).length ? short : undefined;
}

function githubRepo(project: Project) {
  const identity = project.repositoryIdentity;
  if (!identity) return;
  // A fork can have upstream as its main identity. Prefer its own origin.
  const key = repositoryGroupingKeyOf(identity);
  if (!key.startsWith("github.com/")) return;
  const repo = key.slice("github.com/".length);
  return devinRepository(repo);
}

function safeBranch(branch: string | null | undefined) {
  if (
    !branch ||
    !/^[a-zA-Z0-9_][a-zA-Z0-9._/-]{0,254}$/.test(branch) ||
    /^(?:HEAD$|refs\/)|\.\.|\/\.|\/\/|\.lock(?:\/|$)|[./]$/.test(branch) ||
    privateSpans(branch).length
  )
    return;
  return branch;
}

function displayText(value: string) {
  const text = value.trim();
  if (text && !/[\\/@=\p{Cc}\p{Cf}]/u.test(text) && !privateSpans(text).length) return text;
}

export function devinGame(source: Source): DevinGame {
  const { game, thread, name, quest } = source;
  const checkout = devinCheckout(source);
  const project = checkout ?? game;
  const matches = !!checkout;
  const identity = JSON.stringify(["devin", project.environmentId, project.id]);
  const repo = matches ? githubRepo(project) : undefined;
  return {
    projectKey: bytesToHex(sha256(utf8ToBytes(identity))),
    ...(matches && thread?.id
      ? { threadRef: scopeThreadRef(thread.environmentId, thread.id) }
      : {}),
    name: displayText(name ?? game.displayName ?? project.title) ?? "••••",
    repo,
    branch: repo ? safeBranch(thread?.branch) : undefined,
    objective: matches && quest && !quest.done ? displayText(quest.objective) : undefined,
  };
}
