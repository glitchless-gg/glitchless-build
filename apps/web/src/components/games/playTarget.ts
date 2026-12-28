import type { OrchestrationV2Subagent, PlayVersion, ProjectScript } from "@t3tools/contracts";
import { offeredAfterStop } from "@t3tools/shared/gamePlay";
import type { GameProfile } from "@t3tools/shared/gameSkills";
import { isLoopbackHost, normalizePreviewUrl } from "@t3tools/shared/preview";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { editionLabel, numberedTake, takeName } from "./storyboard";

export const PlayTarget = Schema.NullOr(
  Schema.Union([
    Schema.Struct({ kind: Schema.Literal("page"), path: Schema.String }),
    Schema.Struct({ kind: Schema.Literal("script"), id: Schema.String }),
  ]),
);
export type PlayTarget = typeof PlayTarget.Type;

export function gamePagePath(value: string) {
  const path = value.trim().replaceAll("\\", "/");
  if (!/\.html?$/i.test(path) || path.length > 4096 || /[:?#%\p{Cc}\p{Cf}]/u.test(path))
    return null;
  if (
    path.startsWith("~/") ||
    path.split("/").some((part) => !part || part.startsWith(".") || part.trim() !== part)
  )
    return null;
  return path;
}

type ReadyPage = { path: string; name: string; time: number };
type Assignment = Partial<Pick<OrchestrationV2Subagent, "model" | "executedModel" | "title">> & {
  glitchlessFolder?: string | undefined;
  status: string;
  completedAt?: DateTime.Utc | null | undefined;
};

// The game can map versions to different local engines, HTML exports or
// existing reviewed actions. The manifest never supplies a command line.
export function playLaunches(
  discovered: readonly PlayVersion[],
  pages: readonly ReadyPage[],
  assignments: readonly Assignment[],
  scripts: readonly ProjectScript[],
  profile: GameProfile,
  starter: boolean,
  requested?: string,
) {
  const active = (assignment: Assignment) =>
    ["running", "waiting", "pending"].includes(assignment.status);
  const ownerOf = (path: string) => {
    const folder = path.split("/")[0];
    // Jobs can arrive out of order on reconnect. A previous delivery
    // cannot make a new writer's checkout safe to open.
    return (
      assignments.findLast((item) => item.glitchlessFolder === folder && active(item)) ??
      assignments.findLast((item) => item.glitchlessFolder === folder)
    );
  };
  const editions = new Map<string, Set<string>>();
  for (const item of [...discovered, ...pages]) {
    const name = editionLabel(item, ownerOf(item.path));
    if (name) editions.set(name, (editions.get(name) ?? new Set()).add(item.path));
  }
  const label = <T extends { path: string; name: string }>(item: T) => {
    const name = editionLabel(item, ownerOf(item.path));
    // Two builds from one round keep the names that tell them apart.
    return name && !((editions.get(name)?.size ?? 0) > 1 && item.name) ? { ...item, name } : item;
  };
  const versions = pages.map(label);
  const mapped = discovered.map((item) => {
    const route = label(item);
    // Keep the original SDK version even when the picker shows the model and round.
    const version = route !== item && numberedTake(item.name);
    return version ? { ...route, version } : route;
  });
  const selected = mapped.find((route) => route.preferred);
  const removed = mapped.some((route) => route.hidden && route.path === requested);
  const desired = selected?.path ?? (removed ? undefined : requested);
  const owner = desired && ownerOf(desired);
  const pending =
    desired &&
    owner &&
    active(owner) &&
    !pages.some((page) => page.path === desired) &&
    (selected || takeName(desired))
      ? label({ path: desired, name: selected?.name ?? takeName(desired)! })
      : undefined;
  const routes: PlayVersion[] = [];
  let preferred: PlayVersion | undefined;
  for (const route of mapped) {
    if (route.hidden) continue;
    if (route.action && !scripts.some((action) => action.id === route.action)) continue;
    const owner = ownerOf(route.path);
    if (
      owner &&
      owner.status !== "completed" &&
      (active(owner) || !offeredAfterStop(owner, route.listedAt)) &&
      !pages.some((page) => page.path === route.path)
    )
      continue;
    if (route.engine === "web" && !route.action) {
      if (!gamePagePath(route.path) || (starter && route.path === "index.html")) continue;
      const i = versions.findIndex((page) => page.path === route.path);
      const page = { path: route.path, name: route.name, time: versions[i]?.time ?? 0 };
      if (route.preferred) {
        if (i >= 0) versions.splice(i, 1);
        versions.unshift(page);
      } else if (i >= 0) versions[i] = page;
      else versions.push(page);
    } else routes.push(route);
    if (route.preferred) preferred = route;
  }

  const matching = (route: PlayVersion) =>
    route.engine === (profile === "other" ? "custom" : profile);
  // Without a map, use the latest completed take for the selected engine,
  // with the main project as a fallback. A blank starter never wins.
  const native = routes.filter(matching);
  const candidates = native.length ? native : !versions.length ? routes : [];
  let recent: PlayVersion | undefined;
  let lastDelivery = -1;
  for (const item of assignments) {
    if (item.status !== "completed" || !item.glitchlessFolder) continue;
    const delivered = item.completedAt ? DateTime.toEpochMillis(item.completedAt) : 0;
    if (delivered < lastDelivery) continue;
    const entry = candidates.find((route) => route.path.startsWith(item.glitchlessFolder + "/"));
    if (!entry) continue;
    recent = entry;
    lastDelivery = delivered;
  }
  const preferredPage = preferred?.engine === "web" && !preferred.action;
  const primary = preferredPage ? undefined : (preferred ?? recent ?? candidates[0]);
  const engine = preferredPage ? "web" : primary?.engine;
  const project: GameProfile =
    engine === "custom"
      ? "other"
      : (engine ??
        (versions.length && (profile === "new" || profile === "unknown" || profile === "other")
          ? "web"
          : profile));
  // A take without a map still needs the same display name on a saved
  // playtest or a feedback message. Keep workspace paths out of receipt IDs.
  const takes = versions.flatMap((version) => {
    if (mapped.some((item) => item.path === version.path) || !editionLabel(version)) return [];
    const suffix = /-([a-zA-Z0-9]{6})\/index\.html$/.exec(version.path)?.[1];
    return suffix ? [{ id: "take-" + suffix, name: version.name, path: version.path }] : [];
  });
  return { versions, routes, primary, project, engine, pending, labels: [...mapped, ...takes] };
}

// Never infer a command from a project script name.
export function resolvePlayTarget(
  target: PlayTarget,
  project: GameProfile | undefined,
  scripts: readonly ProjectScript[],
) {
  if (target?.kind === "script") {
    const script = scripts.find((s) => s.id === target.id);
    return script ? { kind: "script" as const, script } : null;
  }
  const path = target ? gamePagePath(target.path) : project === "web" ? "index.html" : null;
  return path ? { kind: "page" as const, path } : null;
}

export function reviewedActionExists(review: ProjectScript, scripts: readonly ProjectScript[]) {
  return scripts.some(
    (action) =>
      action.id === review.id &&
      action.name === review.name &&
      action.command === review.command &&
      action.previewUrl === review.previewUrl &&
      action.autoOpenPreview === review.autoOpenPreview &&
      action.stopOnSettle === review.stopOnSettle,
  );
}

// Launching a game should never navigate to a remote page chosen by a project file.
export function localActionPreview(script: ProjectScript) {
  if (!script.autoOpenPreview || !script.previewUrl) return null;
  try {
    const url = new URL(normalizePreviewUrl(script.previewUrl));
    return isLoopbackHost(url.hostname) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function phoneTestBrief() {
  return [
    "Help me set up Play for a named test phone.",
    "Read the project instructions and existing launch scripts first.",
    "Ask which device and build to use. Check the platform, signing and pairing requirements. Do not change signing, install or transfer anything.",
    "Do not run commands that change the game, install software, start builds, send data or publish. Wait for my approval.",
  ].join(" ");
}
