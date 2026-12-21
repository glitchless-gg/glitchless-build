import type {
  GameDirection,
  OrchestrationV2Subagent,
  OrchestrationV2ConversationMessage,
  ProjectEntry,
} from "@t3tools/contracts";
import { crewRole } from "@t3tools/shared/glitchlessCrew";
import { parseDirection } from "@t3tools/shared/gameDirection";
import * as Schema from "effect/Schema";
import { readLocalStorageValue, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { gameIntents } from "./gameBrief";

type Game = { environmentId: string; id: string };
export const setupKey = (game: Game) =>
  "glitchless-build:setup:" + JSON.stringify([game.environmentId, game.id]);
export const historianKey = (game: Game) => setupKey(game) + ":historian";
export const historianEnabled = (game: Game) =>
  readLocalStorageValue(historianKey(game), true, Schema.Boolean);
export const StorySetup = Schema.Struct({
  choices: Schema.Array(Schema.String.check(Schema.isMaxLength(750))).check(Schema.isMaxLength(5)),
  writer: Schema.optional(Schema.String),
});
export function rememberSetup(game: Game, choices: readonly string[], writer?: string) {
  writeLocalStorageValue(setupKey(game), { choices, writer }, { choices: [] }, StorySetup);
}

// Drafts stay on the device if suggestions were off or the connection changed.
// A guided brief submitted to this thread is already known to its game lead.
export function storySources(
  initial: typeof StorySetup.Type,
  submitted: readonly string[],
  instanceId?: string,
) {
  if (submitted.length) return { setup: submitted, share: true };
  return { setup: initial.choices, share: !!instanceId && initial.writer === instanceId };
}

type Message = Pick<
  OrchestrationV2ConversationMessage,
  "role" | "text" | "streaming" | "createdBy"
>;

// Older games already have the creator's guided choices in the first submitted
// brief. Recover only that structured portion. Never copy unrelated prompts.
export function submittedSetup(messages: readonly Message[]) {
  const first = messages.find((m) => m.role === "user" && m.createdBy === "user");
  if (!first) return [];
  const [intent, idea, format, ...picks] = first.text.slice(0, 2200).split("\n");
  if (
    !idea ||
    !format?.includes(" · ") ||
    ![
      ...Object.values(gameIntents),
      "Glitchy, guide me to a first playable with an interactive HTML sketch in Storyboard.",
      "Help me design a first playable game. Interview me one question at a time with clickable choices.",
      "Make an interactive HTML storyboard for my first playable game. Let me try the core flow and compare three looks before building.",
    ].some((v) => v === intent)
  )
    return [];
  return [
    idea,
    format,
    ...picks.slice(0, 3).filter((p) => p.includes(" · ") && !p.startsWith("Engine preference · ")),
  ];
}

export function storyEvidence(
  messages: readonly Message[],
  root: string,
  entries: readonly ProjectEntry[],
  saved: GameDirection | undefined,
  research: readonly Pick<
    OrchestrationV2Subagent,
    "status" | "glitchlessRole" | "glitchlessResearcher" | "result"
  >[] = [],
) {
  const gallery = new Map<string, string>();
  const references = new Map<
    string,
    { id: string; title: string; lesson: string; url: string; host: string }
  >();
  const collectReferences = (text: string) => {
    // Display cited library items, never auto-fetch a URL from the transcript.
    if (references.size < 24) {
      for (const [, label, href, id, lesson] of text.matchAll(
        /^- \[([^\]\n]{1,90})\]\((https:\/\/[^\s()]{1,900})\) · `(link|[a-zA-Z0-9_-]{1,96}\/[a-zA-Z0-9_.-]{1,96})` · ([^\n]{1,300})$/gm,
      )) {
        if (!label || !href || !id || !lesson || !URL.canParse(href)) continue;
        const url = new URL(href);
        if (url.username || url.password) continue;
        const key = id === "link" ? url.href : id;
        if (references.has(key)) continue;
        references.set(key, { id, title: label, lesson, url: url.href, host: url.host });
        if (references.size >= 24) break;
      }
    }
  };
  // A lead may summarize instead of repeating the child's citation bullets.
  // Research reports cannot contribute proposals or local asset paths.
  for (let i = research.length - 1; i >= 0 && references.size < 24; i--) {
    const task = research[i]!;
    if (crewRole(task) === "references" && task.status === "completed" && task.result)
      collectReferences(task.result.slice(-12000));
  }
  // Only render local raster captures the assistant actually attached and
  // that still exist in this game. Reject outside paths, remote URLs and SVG.
  const files = new Set(
    entries
      .filter(
        (e) => e.kind === "file" && !e.ignored && /^[^\\/:?#]+\.(?:png|webp|jpe?g)$/i.test(e.path),
      )
      .map((e) => e.path),
  );
  const base = root.replaceAll("\\", "/").replace(/\/$/, "") + "/";
  let latest;
  let capturedUpdate = "";
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!;
    if (msg.role !== "assistant" || msg.streaming) continue;
    const text = msg.text.slice(-12000);
    if (!latest) {
      const block = text.match(/^`{3}glitchless-direction\s*\n([^]*?)\n`{3}/m)?.[1];
      const proposal = block ? parseDirection(block) : null;
      if (
        proposal &&
        proposal.base === (saved?.revision ?? 0) &&
        proposal.current !== saved?.current
      )
        latest = proposal;
    }
    collectReferences(text);
    if (gallery.size >= 8 || !files.size) continue;
    for (const [, caption, path] of text.matchAll(/!\[([^\]\n]{0,100})\]\(([^)\n]{1,1024})\)/g)) {
      const src = path!.replaceAll("\\", "/");
      const local = src.startsWith(base) ? src.slice(base.length) : src.replace(/^\.\//, "");
      if (files.has(local) && !gallery.has(local)) {
        if (!gallery.size) {
          // A local display caption for the screenshot, never forwarded as a prompt.
          capturedUpdate = text
            .split("\n")
            .filter((s) => s.startsWith("- ") || s.startsWith("**"))
            .slice(0, 6)
            .map((s) => s.replaceAll("**", "").replace(/^- /, ""))
            .join(" · ")
            .slice(0, 460);
        }
        gallery.set(local, caption || local);
      }
      if (gallery.size >= 8) break;
    }
  }
  return {
    latest,
    capturedUpdate,
    references: [...references.values()],
    gallery: [...gallery].map(([path, label]) => ({ path, label })),
  };
}
