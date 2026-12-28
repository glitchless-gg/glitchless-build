import {
  type GameRoundOption,
  type OrchestrationV2Subagent,
  type PlayVersion,
  type ProjectEntry,
} from "@t3tools/contracts";
import { playHandoffs } from "@t3tools/shared/gamePlay";

// Use the same friendly label in Versions and in playtest feedback, including
// for older takes that are no longer in the current checkout.
export function takeName(path: string) {
  const playable = /^playable-([a-z0-9-]{1,48})-[a-zA-Z0-9]{6}\/index\.html$/.exec(path)?.[1];
  if (playable) return playable.replaceAll("-", " ");
  if (/^(?:storyboard|mockup)(?:-[a-z0-9][a-z0-9_-]{0,60})?\.html$/i.test(path))
    return path
      .slice(0, -5)
      .replace(/^(?:storyboard|mockup)-/i, "")
      .replaceAll(/[_-]+/g, " ");
  return undefined;
}

export function numberedTake(name: string | undefined) {
  const match = name
    ?.trim()
    .match(/^(?:build\s+)?(?:v|version\s+)(\d{1,5}(?:\.\d{1,5}){0,3})(?=$|[\s:·—–-])/i);
  return match ? "v" + match[1] : undefined;
}

type VersionLabel = Pick<PlayVersion, "path" | "name"> & Partial<Pick<PlayVersion, "id">>;
type Builder = Partial<Pick<OrchestrationV2Subagent, "title" | "model" | "executedModel">>;

// Labels are presentation only. A model, round, or ordinal is never an ID.
function edition(version: VersionLabel, owner?: Builder) {
  const text = [version.name, version.id, takeName(version.path), owner?.title].join(" ");
  const round = /\b(?:round|r)[\s.-]*(\d{1,5})\b/i.exec(text)?.[1];
  if (!round) return;
  const family = /\b(astra|opus|sonnet|neon|haiku)\b/i.exec(
    [owner?.executedModel, owner?.model, text].join(" "),
  )?.[1];
  if (family) return { family: family[0]!.toUpperCase() + family.slice(1).toLowerCase(), round };
}

export function editionLabel(version: VersionLabel, owner?: Builder) {
  const label = edition(version, owner);
  if (label) return label.family + " · Round " + label.round;
}

export function playEdition(
  versions: readonly VersionLabel[] | undefined,
  path: string | undefined,
) {
  if (!path) return;
  const version = versions?.find((item) => item.path === path);
  if (!version) return editionLabel({ path, name: "" });
  const label = editionLabel(version);
  // Two builds from one round keep the names that tell them apart.
  const shared =
    label && versions?.some((item) => item.path !== path && editionLabel(item) === label);
  return shared && version.name ? version.name : label;
}

// A route can be renamed or delivered out of order. Only use metadata for
// the actual page being launched, never a position in the saved-build list.
export function playVersion(
  routes: readonly (Pick<PlayVersion, "path" | "name"> & { version?: string })[] | undefined,
  path: string | undefined,
  declared?: string,
) {
  const route = path ? routes?.find((item) => item.path === path) : undefined;
  return (
    numberedTake(route?.version ?? route?.name) ??
    declared ??
    (path && !route?.name ? numberedTake(takeName(path)) : undefined)
  );
}

// The server checks for a regular concept.png file in these assigned folders.
// Never resolve an image path supplied by a helper against the main project.
export function storyboardConcepts(entries: readonly ProjectEntry[]) {
  return entries.filter(
    (e) =>
      e.kind === "directory" &&
      !e.ignored &&
      e.concept &&
      /^concept-[a-z0-9-]{1,48}-[a-zA-Z0-9]{6}$/.test(e.path),
  );
}

// Only top-level studies and server-verified standalone playable folders.
export function storyboardTakes(entries: readonly ProjectEntry[]) {
  const files = new Set(entries.filter((e) => e.kind === "file").map((e) => e.path));
  const playable = entries
    .flatMap((entry) => {
      if (!entry.playable || entry.kind !== "directory") return [];
      const name = takeName(entry.path + "/index.html");
      return name
        ? [
            {
              name,
              path: entry.path + "/index.html",
              poster: undefined as string | undefined,
            },
          ]
        : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const studies = [...files]
    .filter((path) => !path.includes("/") && takeName(path))
    .sort()
    .slice(0, 12)
    .map((path) => {
      const stem = path.slice(0, -5);
      const poster = [".webp", ".png", ".jpg"].map((ext) => stem + ext).find((p) => files.has(p));
      return { path, name: takeName(path)!, poster };
    });
  return [...playable, ...studies];
}

export type StoryTake = ReturnType<typeof storyboardTakes>[number];

// The chooser retains older builds. Compare opens the same eligible pages
// as Play, prioritizing the current finalists over past rounds.
export function comparisonTakes(
  pages: readonly StoryTake[],
  versions: readonly { path: string; name: string }[],
  mapped: readonly Pick<PlayVersion, "path" | "engine" | "name">[],
  roster: ReadonlySet<string>,
  round: readonly Pick<GameRoundOption, "version" | "state">[] = [],
) {
  const web = new Map(mapped.filter((v) => v.engine === "web").map((v) => [v.path, v]));
  const study = new Map(pages.map((page) => [page.path, page]));
  const available = versions.flatMap(({ path, name }) => {
    if (!study.has(path) && !web.has(path)) return [];
    return [{ path, name, poster: study.get(path)?.poster }];
  });
  const options = new Map(round.map((option) => [option.version, option.state]));
  const current = available.filter(
    ({ path }, index) =>
      index === 0 ||
      (options.get(path) !== "Rejected" &&
        !/\b(?:retired|archived)\b/i.test(web.get(path)?.name ?? "")),
  );
  const shortlist =
    [
      current.filter((v) => options.has(v.path)),
      current.filter((v) => roster.has(v.path)),
      current.filter((v) => web.has(v.path)),
    ].find((list) => list.length >= 2 && list[0] === current[0]) ?? current;
  const newest = new Map<string, number>();
  for (const version of shortlist) {
    const label = edition(version);
    if (label)
      newest.set(label.family, Math.max(newest.get(label.family) ?? 0, Number(label.round)));
  }
  // Only a later round retires a build. The selected take always stays, and so
  // does every build from the same round.
  const finalists = shortlist.filter((version, index) => {
    const label = edition(version);
    return index === 0 || !label || Number(label.round) === newest.get(label.family);
  });
  const extra = pages.filter(
    ({ path }) =>
      (!path.startsWith("playable-") ||
        /^playable-recovery-[a-zA-Z0-9]{6}\/index\.html$/.test(path)) &&
      !versions.some((version) => version.path === path),
  );
  return [...(finalists.length >= 2 ? finalists : shortlist), ...extra];
}

// A design path alone cannot launch anything. Resolve it against this
// checkout, excluding unfinished folders, starter shells and HTML mockups.
export function playableVersions(
  entries: readonly ProjectEntry[],
  takes: readonly StoryTake[],
  helpers: Parameters<typeof playHandoffs>[0],
  chosen: string | undefined,
  starter: boolean,
  listed: readonly Pick<PlayVersion, "path" | "listedAt" | "hidden">[] = [],
) {
  const listedAt = new Map(listed.map((version) => [version.path, version.listedAt]));
  const hidden = new Set(listed.flatMap((version) => (version.hidden ? [version.path] : [])));
  const { available, completed } = playHandoffs(helpers);
  const root =
    !starter && entries.find((e) => e.kind === "file" && e.path === "index.html" && !e.ignored);
  const modified = new Map<string, number>();
  for (const entry of entries) {
    if (entry.playable && entry.playableModifiedAt !== undefined)
      modified.set(entry.path + "/index.html", entry.playableModifiedAt);
  }
  // Share one eligible list between automatic Play and the switcher. A
  // recovery stays in Compare versions until the creator explicitly chooses it.
  const pages = takes.flatMap(({ path, name }) => {
    const written = modified.get(path) ?? 0;
    const delivered = completed.get(path) ?? 0;
    if (
      !path.startsWith("playable-") ||
      hidden.has(path) ||
      !available(path, written, listedAt.get(path)) ||
      (path !== chosen && /^playable-recovery-[a-zA-Z0-9]{6}\/index\.html$/.test(path))
    )
      return [];
    return [{ path, name, time: Math.max(delivered, written) }];
  });
  // Preserve root priority for imported games and older servers. On a tie
  // prefer the main page, then the highest numbered take.
  if (root && !hidden.has(root.path))
    pages.push({ path: root.path, name: "", time: root.playableModifiedAt ?? Infinity });
  pages
    .reverse()
    .sort((a, b) => Number(b.path === chosen) - Number(a.path === chosen) || b.time - a.time);
  // Parallel takes can arrive out of order. Compare only delivered, numbered
  // takes. A deliberate pick or a later edit to the game keeps its priority.
  const latest = pages[0];
  if (latest && latest.path !== chosen && completed.get(latest.path) === latest.time) {
    const number = (path: string) =>
      Number(/^playable-(?:build-)?(?:v|version-)(\d+)-/.exec(path)?.[1] ?? 0);
    let highest = number(latest.path);
    let best = 0;
    for (let i = 1; highest && i < pages.length; i++) {
      const path = pages[i]!.path;
      const version = number(path);
      if (version > highest && completed.has(path)) {
        best = i;
        highest = version;
      }
    }
    if (best) pages.unshift(...pages.splice(best, 1));
  }
  return pages;
}

// The scene may describe a handful of knobs. Only bounded numbers travel
// back into the sandbox, never project paths, event handlers or user notes.
export type StudyControl = { label: string; min: number; max: number; value: number };
export function readStudyControls(input: unknown): StudyControl[] | null {
  if (!Array.isArray(input) || !input.length || input.length > 3) return null;
  const controls: StudyControl[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") return null;
    const { label, min, max, value } = item;
    if (
      typeof label !== "string" ||
      label.length > 26 ||
      !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ()%°-]*$/u.test(label) ||
      label.trim() !== label ||
      ![min, max, value].every(Number.isSafeInteger) ||
      min < -10000 ||
      max > 10000 ||
      min >= max ||
      value < min ||
      value > max ||
      controls.some((c) => c.label === label)
    )
      return null;
    controls.push({ label, min, max, value });
  }
  return controls;
}

export type StudySettings = { controls: StudyControl[]; values: number[] };
export function studyChanges({ controls, values }: StudySettings) {
  return controls.flatMap((control, i) =>
    values[i] === control.value ? [] : [control.label + " = " + values[i]],
  );
}

export function storyDraft(
  takes: readonly StoryTake[],
  notes: Readonly<Record<string, string>>,
  selected: StoryTake,
  build = false,
  pins: Readonly<Record<string, { x: number; y: number }>> = {},
  settings: Readonly<Record<string, StudySettings>> = {},
) {
  return [
    "Let's go with " +
      selected.name +
      " (" +
      selected.path +
      "). " +
      (build
        ? "Lock this version in. Send its exact path, why we chose it and the current design to the Writer to update Game design. Retire the other builders and keep this version for future work."
        : "Refine that interactive mockup and let me try it again.") +
      " Preserve the other takes.",
    ...takes.flatMap((t) => {
      const knobs = settings[t.path];
      const changes = knobs ? studyChanges(knobs) : [];
      return changes.length ? [t.name + " · " + changes.join(", ")] : [];
    }),
    ...takes
      .filter((t) => notes[t.path]?.trim())
      .map((t) => {
        const point = pins[t.path];
        return (
          t.name +
          (point ? " (x " + point.x + "%, y " + point.y + "% from top left)" : "") +
          " · " +
          notes[t.path]?.trim()
        );
      }),
  ].join("\n");
}
