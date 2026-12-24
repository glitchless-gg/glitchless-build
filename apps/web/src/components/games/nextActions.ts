import type { GameProfile } from "@t3tools/shared/gameSkills";
import type { GameStarter } from "@t3tools/contracts";

export type ActionContext = {
  readonly project?: GameProfile | undefined;
  readonly starter?: GameStarter | undefined;
  readonly cloud?: boolean | undefined;
  readonly request?: string | undefined;
  readonly suggestion?: string | null | undefined;
};

const dataRequest =
  /\b(?:real players?|player (?:insights?|data|reports?|feedback|sessions?|numbers?|metrics?|analytics|retention)|players? (?:get|leave|stuck|drop)|retention|analytics|metrics|feedback|funnel|glitchless_(?:bug_reports|triage|dashboard|performance|session)|dau|mau)\b/i;
const offline =
  /\b(?:no (?:players?|data|reports?|telemetry|analytics|cloud)|(?:zero|0) (?:real |live )?players?|offline only|skip (?:glitchless|telemetry)|keep (?:it|this|this pass) local|without (?:players|cloud|glitchless))\b/i;

export function playerDataActions({ cloud, project, starter }: ActionContext) {
  return cloud && project !== "new" && starter?.status !== "off"
    ? (["players", "performance", "feedback"] as const)
    : [];
}

// A signed-in account always offers the player insights for an existing game.
// Their drafts confirm the Cloud game first, so the message never decides.
// Only an explicit report of real players lets a suggestion ask about them.
export function nextActions({ project, starter, cloud, request = "", suggestion }: ActionContext) {
  const message = request.slice(0, 4000);
  const local = offline.test(message);
  // A local starter already has a useful playtest view. Keep Cloud setup
  // available in Game tools, without pitching it after every local run.
  const cloudRequested =
    /\b(?:cloud|publish|release|ship|public playtest)\b/i.test(message) && !local;
  const players =
    !!cloud &&
    !local &&
    /\b(?:(?:we (?:have|had|reached)|there (?:are|were)|we['’]ve got|I have|with) )?[1-9]\d*(?:[,.]\d+)?[km]?\+? (?:live |real |daily |active |concurrent )*players?\b/i.test(
      message,
    ) &&
    !/\b(?:test with|simulate|expecting|planning for|target(?:ing)?|want|hope|goal|load test|pretend|imagine|up to|support|bots?|testers?|if)\b/i.test(
      message,
    );
  const fresh = project === "new";
  const text = suggestion?.trim();
  // The provider supplies a next-prompt prediction. Never mine reports, tool
  // output or earlier assistant messages, or turn a slash command into a draft.
  const next =
    text &&
    text.length <= 180 &&
    !/^[/$>!#]|[\r\n<>\x60]|https?:|[\w-]{40,}|\b(?:password|token|api key|secret|credentials?)\b/i.test(
      text,
    ) &&
    (players || !dataRequest.test(text)) &&
    (!starter || cloudRequested || !/\bcloud\b/i.test(text)) &&
    !(local && /\b(?:players?|cloud|glitchless|telemetry)\b/i.test(text))
      ? text
      : null;
  const topics = [
    [
      /\b(?:tune|tuning|sliders?|knobs?|suspension|acceleration|steering|game feel|handling|drift|driving|racing)\b/i,
      "tune",
    ],
    [/\b(?:mockup|mock-up|wireframe|storyboard)\b/i, "mockup"],
    [/\b(?:versions|variants|looks|art directions|styles|maps)\b/i, "compare"],
    [/\b(?:lag|fps|stutter|slow|performance)\b/i, "lag"],
    [/\b(?:crash|error|bug|broken|stuck)\b/i, "debug"],
    [/\b(?:tower defen[sc]e|waves?|towers?)\b/i, "wave"],
    [/\b(?:mobile|phone|iphone|android|touch)\b/i, "touch"],
    [/\b(?:sprite|asset|model|art|textures?|concept)\b/i, "board"],
    [/\b(?:playtest|playbot)\b/i, "debug"],
  ] as const;
  const topic = topics.find(([match]) => match.test(message))?.[1];
  const tasks: Array<(typeof topics)[number][1] | "first" | "playtest" | "setup" | "repair"> = [];
  if (
    starter?.status === "missing" &&
    !/\b(?:skip|no|without|remove) (?:glitchless|telemetry)\b/i.test(message)
  )
    tasks.push("repair");
  if (topic && (!fresh || topic === "mockup" || topic === "compare")) tasks.push(topic);
  if (fresh) tasks.push("first");
  else {
    tasks.push(
      "playtest",
      !local &&
        !players &&
        (!starter || cloudRequested) &&
        starter?.status !== "off" &&
        starter?.status !== "missing"
        ? "setup"
        : "lag",
    );
  }
  return {
    next,
    insights: playerDataActions({ cloud, project, starter }),
    creation: ["swarm", "audio", "juice"] as const,
    tasks: [...new Set(tasks)].slice(0, next ? 3 : 4),
  };
}
