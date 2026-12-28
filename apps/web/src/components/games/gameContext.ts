import type { PlaytestReview } from "./NativePlaytest";
import type { GameActivity } from "./usedGameTools";
import type { Spectator } from "./GameSpectator";
import type { DirectionProposal } from "@t3tools/shared/gameDirection";
import type { GameProfile } from "@t3tools/shared/gameSkills";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type {
  ScopedThreadRef,
  RunId,
  MessageId,
  UploadChatAttachment,
  LocalPlaytestReport,
  GameDirection,
  GameQuest,
  GameStarter,
  PlayVersion,
  OrchestrationV2Run,
  OrchestrationV2ProviderTurn,
  OrchestrationV2ConversationMessage,
  ModelSelection,
  OrchestrationV2Subagent,
} from "@t3tools/contracts";
import { createContext, use, type ReactNode } from "react";
import { takeName } from "./storyboard";
import type { ThreadNowItem } from "../chat/ThreadNow";
import type { ActionContext } from "./nextActions";
export type SendFeedback = (
  text: string,
  images?: readonly UploadChatAttachment[],
  localPlaytest?: LocalPlaytestReport | null,
  messageId?: MessageId,
) => Promise<void | "queued">;

// A steer can attach Hypercook mid-turn. Anchor the receipt to the opening
// message and keep the run ID so continuing helpers can identify their lead.
export function hypercookReceipts(
  runs: readonly Pick<OrchestrationV2Run, "id" | "userMessageId" | "gameSkills" | "status">[],
): ReadonlyMap<RunId, MessageId> | undefined {
  let receipts: Map<RunId, MessageId> | undefined;
  for (const run of runs) {
    if (!run.gameSkills?.includes("hypercook")) continue;
    if (run.status === "queued" || run.status === "cancelled" || run.status === "rolled_back")
      continue;
    receipts ??= new Map();
    receipts.set(run.id, run.userMessageId);
  }
  return receipts;
}

export const GameContext = createContext<{
  readonly hypercookTurns?: ReadonlyMap<RunId, MessageId> | undefined;
  readonly project?: GameProfile | undefined;
  readonly nativeReview?: PlaytestReview | undefined;
  readonly playVersions?:
    | readonly (Pick<PlayVersion, "id" | "name" | "path"> &
        Partial<Pick<PlayVersion, "stamp" | "hidden">>)[]
    | undefined;
  readonly playableBuilds?: readonly Pick<PlayVersion, "name" | "path">[] | undefined;
  readonly preferredEngine?: string | undefined;
  readonly designTitle?: string | undefined;
  readonly starter?: GameStarter | undefined;
  readonly cloud?: boolean | undefined;
  readonly game: EnvironmentProject;
  readonly threadRef: ScopedThreadRef | null;
  readonly backgroundWork?: ThreadNowItem | null;
  readonly gameRun?:
    | Pick<OrchestrationV2Run, "id" | "status" | "gameSkills" | "glitchlessCrew">
    | undefined;
  readonly helpers?:
    | readonly (Pick<
        OrchestrationV2Subagent,
        | "id"
        | "status"
        | "title"
        | "runId"
        | "progress"
        | "origin"
        | "executedModel"
        | "model"
        | "glitchlessRole"
        | "glitchlessResearcher"
        | "glitchlessFolder"
        | "gameSkills"
        | "glitchlessKeepAwake"
        | "firedAt"
        | "completionDelivery"
        | "glitchlessSharedWriter"
        | "glitchlessWriterBase"
        | "completedAt"
      > &
        Partial<Pick<OrchestrationV2Subagent, "childThreadId" | "remoteChild">>)[]
    | undefined;
  readonly studioOpen?: boolean;
  readonly crewModels?: ReactNode;
  readonly samples?: readonly Pick<
    OrchestrationV2Subagent,
    "id" | "title" | "model" | "executedModel" | "result" | "childThreadId" | "glitchlessFolder"
  >[];
  readonly leadBusy?: boolean;
  readonly snapshotPath?: string | null | undefined;
  readonly building?: boolean | undefined;
  readonly lastBuild?: string | undefined;
  readonly verifyBuild?: { path: string; revision: string } | undefined;
  readonly firstBuild?:
    | {
        readonly idea: string;
        readonly revision: string;
        readonly path: string | undefined;
      }
    | undefined;
  readonly showRail?: boolean;
  readonly storyMessages?: readonly OrchestrationV2ConversationMessage[] | undefined;
  readonly sessionTurns?: readonly OrchestrationV2ProviderTurn[] | undefined;
  readonly activity?: readonly GameActivity[] | undefined;
  readonly research?: readonly OrchestrationV2Subagent[] | undefined;
  readonly storyWriter?: ModelSelection | undefined;
  readonly directionVersion?: number | undefined;
  readonly historian?: GameDirection["historian"];
  readonly quest?: GameQuest | undefined;
  readonly onQuestLog?: () => void;
  readonly spectator?: Spectator | null;
  readonly pendingVersion?: { path: string; name: string } | undefined;
  readonly chosenVersion?: string | undefined;
  readonly onStoryboard?: (() => void) | undefined;
  readonly onReview?: (proposal: DirectionProposal) => void;
  readonly onCompare?: (() => void) | undefined;
  readonly request?: ActionContext["request"];
  readonly suggestion?: ActionContext["suggestion"];
  readonly onSendFeedback?: SendFeedback | undefined;
  readonly builderForFeedback?:
    | ((path: string) => { label: string; send: SendFeedback } | undefined)
    | undefined;
  readonly onDraft?: ((prompt: string, origin?: "play", images?: File[]) => boolean) | undefined;
  readonly onSettings?: (to: "/settings/providers" | "/settings/tools") => void;
  readonly onTerminal?: (() => void) | undefined;
  readonly onAssets?: () => void;
  readonly onStudio?: (() => void) | undefined;
} | null>(null);

// A load check must run the same local browser kit as the subsequent play.
export function localBrowserPlay(starter: GameStarter | undefined, preferredEngine?: string) {
  return (
    !!starter &&
    starter.status !== "off" &&
    (starter.engine === "web" ||
      starter.engine === "undecided" ||
      /^(browser|web)$/i.test(preferredEngine ?? ""))
  );
}

// Preserve the exact target in the message for the crew and Historian. Only
// playtest bubbles (including queued and earlier feedback) need a friendly name.
export function useGameFeedback(text: string | undefined) {
  if (!text?.startsWith('Feedback for "')) return;
  const match =
    /^Feedback for "([^"\n]{1,512})"( \(x \d{1,3}%, y \d{1,3}% from top left\))? · /.exec(text);
  if (!match?.[1]) return;
  const context = use(GameContext);
  if (!context) return;
  const path = match[1];
  const root =
    path === "index.html" ||
    ["godot", "unity", "unreal", "roblox", "custom", "other"].includes(path);
  // Native kits send their assigned folder. Browser exports send the page.
  const mapped = context.playVersions?.find(
    (version) =>
      version.path === path ||
      (!version.path && "version " + version.id === path) ||
      (path.startsWith("playable-") && version.path.startsWith(path + "/")),
  );
  const name = root
    ? context.game.title
    : (mapped?.name ??
      takeName(path) ??
      takeName(path.split("/")[0] + "/index.html") ??
      (/\.html?$/i.test(path) || path.startsWith("version ") ? context.game.title : undefined));
  if (name) return { name, pin: match[2], note: text.slice(match[0].length) };
}
