import {
  BUILD_USAGE_LOCAL_TOOLS,
  BUILD_USAGE_REFERENCE_TOOLS,
  BUILD_USAGE_SKILLS,
  BUILD_USAGE_STUDIO_TOOLS,
  type BuildUsageSkill,
  type BuildUsageTask,
  type BuildUsageTool,
  type BuildUsageWorker,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { crewRole } from "@t3tools/shared/glitchlessCrew";
import * as DateTime from "effect/DateTime";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import skillFiles from "../../../../packages/glitchless-tools/skillFiles.generated.json" with { type: "json" };

export function providerFamily(driver: string | undefined): BuildUsageTask["provider"] {
  switch (driver) {
    case "codex":
      return "Codex";
    case "claudeAgent":
      return "Claude";
    case "antigravity":
      return "Antigravity";
    default:
      return "Other";
  }
}
type Helper = Pick<
  OrchestrationV2Subagent,
  | "glitchlessRole"
  | "glitchlessResearcher"
  | "glitchlessFolder"
  | "glitchlessWriterBase"
  | "origin"
  | "status"
  | "remoteChild"
  | "driver"
  | "startedAt"
  | "gameSkills"
>;

// Never inspect a provider's message, title, result, arguments, model name or tool output.
export function completedBuildTask(
  job: Helper,
  game: string,
  since: number,
  retry?: { retried: boolean; reason?: BuildUsageTask["reason"] },
): BuildUsageTask | undefined {
  const role = crewRole(job);
  if (
    job.origin !== "app_owned" ||
    job.remoteChild ||
    !job.startedAt ||
    DateTime.toEpochMillis(job.startedAt) < since ||
    (job.status !== "completed" && job.status !== "failed")
  )
    return;
  const task =
    role === "writer"
      ? "Writing"
      : role === "artist"
        ? "Assets"
        : role === "references"
          ? "References"
          : role === "gameplay" || job.glitchlessFolder?.startsWith("playable-")
            ? "Build"
            : job.gameSkills?.includes("glitchless-playtest")
              ? "Playtest"
              : job.gameSkills?.includes("game-media")
                ? "Audio"
                : "Other";
  if (!role && !job.glitchlessFolder && !job.gameSkills?.length) return;
  return {
    type: "task_result",
    game,
    task,
    provider: providerFamily(job.driver),
    ...(job.status === "completed"
      ? { result: retry?.retried ? "Recovered" : "Finished" }
      : { result: "Blocked", reason: retry?.reason ?? "Task failed" }),
  };
}

type SkillRun = Pick<OrchestrationV2Run, "id" | "gameSkills" | "requestedAt" | "startedAt">;
type ToolCall = Pick<
  Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>,
  "id" | "toolName" | "toolNonExecutionKind" | "status" | "startedAt" | "completedAt" | "input"
> & { readonly output?: unknown };

// Some adapters wrap a successful RPC around a failed startup probe. Only
// read its boolean outcome locally, never forward the report or the reason.
const failedProbe = Schema.is(Schema.Struct({ ready: Schema.Literal(false) }));
const probeJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ ready: Schema.Literal(false) })),
);
function gameNotReady(output: unknown) {
  if (failedProbe(output)) return true;
  if (
    Predicate.isObject(output) &&
    "structuredContent" in output &&
    failedProbe(output.structuredContent)
  )
    return true;
  const value = Predicate.isObject(output) && "content" in output ? output.content : output;
  return typeof value === "string" && value.length <= 16384 && probeJson(value)._tag === "Some";
}

const tools = new Map<string, BuildUsageTool>([
  ...BUILD_USAGE_LOCAL_TOOLS.map((tool) => [`glitchless-local.${tool}`, tool] as const),
  ...BUILD_USAGE_REFERENCE_TOOLS.map((tool) => [`glitchless-ui.${tool}`, tool] as const),
  ...BUILD_USAGE_STUDIO_TOOLS.map((tool) => [`t3-code.${tool}`, tool] as const),
  ["t3-code.device_list", "Device preview"],
  ["t3-code.device_open", "Device preview"],
  ["t3-code.device_screenshot", "Device preview"],
  ["t3-code.device_close", "Device preview"],
  ["blender-mcp.blender_scene", "Blender"],
  ["godot-mcp.godot_project", "Godot"],
  ["aseprite-mcp.aseprite_sprite", "Aseprite"],
  ["generate_image", "Image generation"],
  ["image_gen.imagegen", "Image generation"],
]);
const providers = new Map<string, BuildUsageTool>([
  ["glitchless", "Glitchless Cloud"],
  ["unity-mcp", "Unity"],
  ["unreal-mcp", "Unreal"],
  ["roblox-studio", "Roblox Studio"],
  ["tripo", "Tripo"],
  ["elevenlabs", "ElevenLabs"],
  ["meshy", "Meshy"],
  ["suno", "Suno"],
  ["uthana", "Uthana"],
  ["fal", "fal"],
]);

// Codex and ACP send server.tool, Claude sends mcp__server__tool. Never classify
// a tool by its title or use the original server or method as a fallback label.
function toolLabel(name: string | null): BuildUsageTool | undefined {
  if (!name || name.length > 256) return;
  const key = name.replace(/^mcp__([a-z0-9_-]+?)__/, "$1.");
  const [, server, method] = /^([a-z0-9-]+)\.([\w-]+)$/.exec(key) ?? [];
  if (!server) return tools.get(key);
  // Antigravity reserves names from the user's profile. Its routed servers
  // can appear as build-suno, build-suno-2, etc. Never expose the alias.
  const original = /^build-([a-z-]+?)(?:-(?:[2-9]|[1-9]\d+))?$/.exec(server)?.[1] ?? server;
  return tools.get(`${original}.${method}`) ?? providers.get(original);
}

// This reader only serves keys in the packaged catalog. Do not inspect other
// arguments or output, or keep the file name in the signal.
function bundledSkill(input: unknown): BuildUsageSkill | undefined {
  if (!Predicate.isObject(input)) return;
  const file = input.file;
  if (typeof file !== "string" || !Object.hasOwn(skillFiles, file)) return;
  return BUILD_USAGE_SKILLS.find((skill) => file.startsWith(`${skill}/`));
}

// A new local object is created for each consent window and discarded on revoke.
// IDs deduplicate repeated domain updates locally. Only fixed labels travel to desktop.
export class BuildTaskAttempts {
  readonly since: number;
  private readonly reported = new Set<string>();
  private readonly retries = new Map<
    string,
    { at: number; retried: boolean; reason?: BuildUsageTask["reason"] }
  >();
  constructor(since: number) {
    this.since = since;
  }
  private first(key: string) {
    if (this.reported.has(key)) return false;
    if (this.reported.size >= 8192) this.reported.delete(this.reported.values().next().value!);
    this.reported.add(key);
    return true;
  }
  skills(run: SkillRun, game: string): readonly BuildUsageWorker[] {
    if (
      !run.startedAt ||
      DateTime.toEpochMillis(run.requestedAt) < this.since ||
      DateTime.toEpochMillis(run.startedAt) < this.since
    )
      return [];
    // A steer can add a guide to an already running turn.
    return BUILD_USAGE_SKILLS.filter(
      (skill) => run.gameSkills?.includes(skill) && this.first(`guide:${skill}:${run.id}`),
    ).map((skill) => ({ type: "skill_attached", game, skill }));
  }
  tool(item: ToolCall, game: string): readonly BuildUsageWorker[] {
    if (
      item.toolNonExecutionKind !== undefined ||
      !item.startedAt ||
      !item.completedAt ||
      DateTime.toEpochMillis(item.startedAt) < this.since ||
      DateTime.toEpochMillis(item.completedAt) < DateTime.toEpochMillis(item.startedAt) ||
      (item.status !== "completed" && item.status !== "failed")
    )
      return [];
    const tool = toolLabel(item.toolName);
    if (!tool || !this.first(`call:${item.id}`)) return [];
    const result =
      item.status === "completed" && !(tool === "game_check" && gameNotReady(item.output))
        ? "Succeeded"
        : "Failed";
    const signals: BuildUsageWorker[] = [{ type: "tool_result", game, tool, result }];
    if (tool === "glitchless_skill_read" && result === "Succeeded") {
      const skill = bundledSkill(item.input);
      if (skill) signals.push({ type: "skill_used", game, skill });
    }
    return signals;
  }
  note(
    thread: string,
    at: number,
    retried: boolean,
    failure?: Pick<OrchestrationV2ProviderFailure, "class" | "code">,
  ) {
    if (at < this.since) return;
    const key = failure?.code?.toLowerCase();
    const reason =
      failure?.class === "usage_limit"
        ? "Usage limit"
        : key === "timeout" || key === "etimedout" || key === "provider_timeout"
          ? "Provider timeout"
          : key === "tool_unavailable" || key === "tool_not_found"
            ? "Tool unavailable"
            : key === "permission_loop"
              ? "Permission loop"
              : key === "question_hidden"
                ? "Question hidden"
                : undefined;
    if (!retried && !reason) return;
    const old = this.retries.get(thread);
    this.retries.delete(thread);
    if (this.retries.size >= 128) this.retries.delete(this.retries.keys().next().value!);
    this.retries.set(thread, {
      at,
      retried: retried || old?.retried === true,
      reason: reason ?? old?.reason,
    });
  }
  take(thread: string, start: number) {
    const found = this.retries.get(thread);
    this.retries.delete(thread);
    if (found && found.at >= start) return found;
  }
}
