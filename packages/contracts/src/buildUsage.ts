import * as Schema from "effect/Schema";
import { GameEngine } from "./project.ts";

// Only the trusted app renderer can submit these signals. The project key is
// for joining activity on this device and is never a field in a network event.
const game = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256));
export const BuildUsageTask = Schema.Struct({
  type: Schema.Literal("task_result"),
  game,
  task: Schema.Literals([
    "Build",
    "Assets",
    "References",
    "Game design",
    "Quest log",
    "Writing",
    "Playtest",
    "Audio",
    "Other",
  ]),
  provider: Schema.Literals(["Codex", "Claude", "Antigravity", "Other"]),
  result: Schema.Literals(["Finished", "Recovered", "Blocked"]),
  reason: Schema.optionalKey(
    Schema.Literals([
      "Tool unavailable",
      "Usage limit",
      "Provider timeout",
      "Question hidden",
      "Board update failed",
      "Permission loop",
      "Task failed",
      "Other",
    ]),
  ),
});
export type BuildUsageTask = typeof BuildUsageTask.Type;

// Only these bundled names may cross the consent-gated local server channel.
// Never serialize provider labels, user-defined tools or installed skill paths.
export const BUILD_USAGE_SKILLS = [
  "anime-characters",
  "antigravity-image-generation",
  "character-motion",
  "codex-image-generation",
  "crew-theme",
  "first-playable",
  "game-art-review",
  "game-asset-production",
  "game-debug",
  "game-historian",
  "game-media",
  "game-ui-design",
  "glitchless-playtest",
  "glitchless-setup",
  "glitchless-triage",
  "godot-mobile-dev",
  "hypercook",
  "itch-publish",
  "motion-reference",
  "photoreal-scenes",
  "realistic-humans",
  "video-to-game",
] as const;
export const BUILD_USAGE_LOCAL_TOOLS = [
  "glitchless_anime",
  "glitchless_human",
  "humanoit_pair",
  "glitchless_deck",
  "glitchless_skill_read",
  "glitchless_board",
  "glitchless_playtest",
  "glitchless_playtest_kit",
] as const;
export const BUILD_USAGE_REFERENCE_TOOLS = [
  "ui_add",
  "ui_update",
  "ui_get",
  "ui_search",
  "ui_games",
] as const;
export const BUILD_USAGE_STUDIO_TOOLS = [
  "game_check",
  "delegate_task",
  "task_status",
  "task_cancel",
  "tool_search",
  "orchestrator_capabilities",
  "preview_status",
  "preview_open",
  "preview_dialog",
  "preview_navigate",
  "preview_resize",
  "preview_set_appearance",
  "preview_snapshot",
  "preview_act",
  "preview_evaluate",
  "preview_wait_for",
  "preview_recording_start",
  "preview_recording_stop",
  "t3_preview_close",
  "t3_preview_list",
  "html_preview",
  "html_render",
] as const;
export const BUILD_USAGE_TOOLS = [
  ...BUILD_USAGE_LOCAL_TOOLS,
  ...BUILD_USAGE_REFERENCE_TOOLS,
  ...BUILD_USAGE_STUDIO_TOOLS,
  "Tripo",
  "ElevenLabs",
  "Meshy",
  "Suno",
  "Blender",
  "Uthana",
  "fal",
  "Image generation",
  "Glitchless Cloud",
  "Godot",
  "Aseprite",
  "Unity",
  "Unreal",
  "Roblox Studio",
  "Device preview",
] as const;
export type BuildUsageSkill = (typeof BUILD_USAGE_SKILLS)[number];
export type BuildUsageTool = (typeof BUILD_USAGE_TOOLS)[number];

export const BuildUsageWorker = Schema.Union([
  BuildUsageTask,
  Schema.Struct({
    type: Schema.Literals(["skill_attached", "skill_used"]),
    game,
    skill: Schema.Literals(BUILD_USAGE_SKILLS),
  }),
  Schema.Struct({
    type: Schema.Literal("tool_result"),
    game,
    tool: Schema.Literals(BUILD_USAGE_TOOLS),
    result: Schema.Literals(["Succeeded", "Failed"]),
  }),
]);
export type BuildUsageWorker = typeof BuildUsageWorker.Type;

const BUILD_USAGE_INTEGRATIONS = [
  "Glitchless Cloud",
  "Suno",
  "ElevenLabs",
  "fal",
  "Tripo",
  "Meshy",
  "Uthana",
  "Devin",
] as const;

export const BuildUsageSignalSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("integration_connected"),
    integration: Schema.Literals(BUILD_USAGE_INTEGRATIONS),
  }),
  Schema.Struct({ type: Schema.Literals(["setup_started", "agent_ready"]) }),
  Schema.Struct({ type: Schema.Literal("idea_sent"), game, engine: GameEngine }),
  Schema.Struct({
    type: Schema.Literals(["build_verified", "play_requested", "change_verified", "change_played"]),
    game,
  }),
  Schema.Struct({
    type: Schema.Literal("feedback_delivered"),
    game,
    input: Schema.Literals(["Voice", "Text", "Other"]),
  }),
  Schema.Struct({
    type: Schema.Literal("launch_result"),
    game,
    result: Schema.Literals([
      "Confirmed",
      "Wrong version",
      "Unconfirmed",
      "Opened",
      "Engine missing",
      "Failed",
    ]),
  }),
  Schema.Struct({
    type: Schema.Literal("first_blocker"),
    game,
    reason: Schema.Literals([
      "Missing asset",
      "Load check",
      "Provider timeout",
      "Agent unavailable",
      "Launch failed",
      "Wrong version",
      "Unconfirmed",
      "Other",
    ]),
  }),
  Schema.Struct({
    type: Schema.Literal("feedback_blocked"),
    game,
    reason: Schema.Literals(["Delivery timeout", "Attachment failed", "Delivery failed"]),
  }),
  Schema.Struct({
    type: Schema.Literal("feature_used"),
    game,
    feature: Schema.Literals([
      "Swarm",
      "Voice",
      "References",
      "Assets",
      "Game design",
      "Quest log",
      "Crew studio",
      "Snapshot",
      "Tuning",
      "Feedback",
      "Box art",
      "Theme",
      "Player data",
      "Versions",
      "Computers",
      "Tools",
      "Play options",
      "Quest action",
      "Quest fold",
      "Fix it",
    ]),
  }),
  BuildUsageTask,
]);
export type BuildUsageSignal = typeof BuildUsageSignalSchema.Type;
export type BuildUsagePreference = "unavailable" | "undecided" | "enabled" | "disabled";
