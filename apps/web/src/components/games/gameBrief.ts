import { enabledGameSkill, guidedGameIntent } from "@t3tools/shared/gameSkills";

export function nativeImageTool(driver: string, disabled: readonly string[] | undefined) {
  if (!disabled) return;
  if (driver === "codex" && enabledGameSkill("codex-image-generation", disabled))
    // oxlint-disable-next-line t3code/no-untranslated-copy -- Product name in the agent prompt.
    return "Codex Image";
  if (driver === "antigravity" && enabledGameSkill("antigravity-image-generation", disabled))
    // oxlint-disable-next-line t3code/no-untranslated-copy -- Product name in the agent prompt.
    return "Nano Banana";
}

const imageModelChoice =
  "Honor any image model I specified. Otherwise use the connected tool’s default.";
export const designArtRequest =
  "Use fresh gameplay captures or original art from Nano Banana or Codex Image if included. " +
  imageModelChoice +
  " Ask before paid generation.";

// Draft text is editable. Only an explicit request in the final message
// can opt in to the active provider's native generator.
export type StartKind = "interview" | "mockup" | "play";
export type ArtChoice = "ask" | "assets" | "native";
export const gameIntents = {
  guided: guidedGameIntent,
  interview:
    "Help me design a first playable game. Interview me with 2–3 clickable questions together about the goal, core mechanic and look. Then record Game design and make a prototype.",
  mockup:
    "Make an interactive HTML mockup for my first playable game. Let me try the core flow and compare three looks before building.",
  play: "Build a first playable game with one polished scene I can play and restart.",
} as const;
export function startGameDraft(
  kind: StartKind,
  idea: string,
  engine: string,
  art: ArtChoice = "ask",
  tool?: string,
) {
  const intent = gameIntents[kind];
  const artRequest =
    art === "native" && tool
      ? "For the art pass, use " +
        tool +
        " if included here. " +
        imageModelChoice +
        " Start with a moving character or another key in-game asset. Check the result in play. Ask before any extra cost."
      : art === "assets"
        ? "Use my existing assets only. No image generation."
        : kind === "interview"
          ? ""
          : "Ask before generating artwork. Plan art for every visible actor as well as the scene.";
  return [
    intent,
    idea.trim(),
    engine.trim() ? "Engine preference · " + engine.trim() : "",
    artRequest,
  ]
    .filter(Boolean)
    .join("\n");
}

const existingArt = "Use existing assets only. No image generation.";
const autoArt = "Use available tools for original in-game art. Ask before extra charges.";
const startCrew =
  "Start the Builder, a Researcher for playable references and an Artist for game assets together unless my idea says otherwise. Keep Game design current.";

export function guidedGameDraft(
  idea: string,
  format: string,
  questions: boolean,
  art: boolean | "auto",
) {
  return [
    gameIntents.guided,
    idea.trim().replace(/[\r\n]+/g, " "),
    format,
    (questions
      ? "Ask 2–3 clickable questions together about the goal, core mechanic and look. After I answer, move straight to version 1. "
      : "Skip the interview. Choose sensible defaults. ") + startCrew,
    art === "auto"
      ? autoArt
      : art
        ? "Have the Artist make one original concept image with included tools, then bring that look into the playable scene and characters. Ask before extra charges."
        : existingArt,
  ].join("\n");
}

// Fold only exact guided starts created by Build. A creator who edits or
// appends to the draft must see all their words, including in old threads.
export function guidedBubble(text: string) {
  if (!text.startsWith(gameIntents.guided + "\n")) return;
  const parts = text.split("\n");
  const [, idea, format, questions, art] = parts;
  if (parts.length !== 5 || !idea?.trim() || !format || !questions || !art) return;
  const current = guidedGameDraft(
    idea,
    format,
    questions.startsWith("Ask "),
    art === autoArt ? "auto" : art.startsWith("Have "),
  );
  if (current !== text) {
    const legacy =
      idea === idea.trim() &&
      (questions ===
        "Ask 2–3 clickable questions together about the goal, core mechanic and look. After I answer, start the Writer for Game design and a Builder for version 1." ||
        questions ===
          "Skip the interview. Choose sensible defaults and start the Writer and Builder now.") &&
      (art === existingArt ||
        art ===
          "Have the Artist make one original concept image in parallel with the prototype if included in my connected tools. Ask before extra charges.");
    if (!legacy) return;
  }
  return { idea, details: [gameIntents.guided, format, questions, art].join("\n") };
}
