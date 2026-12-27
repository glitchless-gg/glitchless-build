import type {
  EnvironmentId,
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2ProviderGoal,
  OrchestrationV2ProviderSession,
  ProviderDriverKind,
  ThreadId,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell, ThreadStructure } from "@t3tools/client-runtime/state/shell";
import {
  sideThreadOpenIntentOf,
  type SideThreadOpenIntent,
} from "@t3tools/client-runtime/side-thread";
import {
  compactBackgroundWorkLabels,
  presentPendingBackgroundWork,
  presentProviderGoal,
  providerGoalControls,
  type RunStopPresentation,
} from "@t3tools/client-runtime/state/thread-execution";
import { childThreadInputsTitle } from "@t3tools/client-runtime/state/threads";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { msg, T, Var } from "gt-react";
import {
  ActivityIcon,
  CircleDashedIcon,
  CircleStopIcon,
  GitBranchIcon,
  MessageCircleIcon,
  ShieldQuestionIcon,
  TargetIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Fragment } from "react";
import { m, type MessageResolver } from "~/i18n/messages";
import { tickTextContent } from "~/lib/tickTextContent";
import { isMacPlatform } from "~/lib/utils";
import { BackgroundWorkDetails, backgroundWorkRows } from "./BackgroundWorkDetails";
import { UserExclamationIcon } from "../UserExclamationIcon";
import { Button, InlineButton } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import type { ThreadNowItem } from "./ThreadNow";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function extensionStatusBannerItem(
  statuses: NonNullable<OrchestrationV2ProviderSession["extensionStatuses"]>,
): ComposerBannerStackItem | null {
  if (statuses.length === 0) return null;
  return {
    id: "pi-extension-status",
    variant: "default",
    icon: <span>▸</span>,
    title: <output>{`Pi · ${statuses.map((status) => status.text).join(" · ")}`}</output>,
  };
}

const FIX_UNDO_PROMPT =
  "Undo points aren't being saved for this project. Read its undo status with t3_project_read and scanUndo, then tell me in plain words what is wrong and which folders take the most space. Turn on repair mode if it would help. Ask me before you skip or delete anything.";

export function undoPointsFailingBannerItem(
  input: {
    readonly onAsk: (prompt: string) => void;
    readonly onOpenSettings: () => void;
    readonly onDismiss: () => void;
  },
  resolve: MessageResolver = m,
): ComposerBannerStackItem {
  return {
    id: "undo-points-failing",
    variant: "warning",
    icon: <TriangleAlertIcon />,
    title: resolve(msg("Undo points aren't being saved")),
    description: resolve(
      msg("The project is probably too big to save in one go. Repair it or skip a big folder."),
    ),
    actions: (
      <>
        <Button size="xs" variant="ghost" onClick={input.onOpenSettings}>
          {resolve(msg("Undo settings"))}
        </Button>
        <Button size="xs" variant="ghost" onClick={() => input.onAsk(FIX_UNDO_PROMPT)}>
          {resolve(msg("Ask agent to fix it"))}
        </Button>
      </>
    ),
    dismissLabel: resolve(msg("Dismiss undo points notice")),
    onDismiss: input.onDismiss,
  };
}

/** Subagents and side chats waiting on the user, unless the parent is itself waiting on them. */
export function childInputNowItem(
  input: {
    readonly childThreadInputs: ReadonlyArray<EnvironmentThreadShell>;
    readonly parentAwaitingUser: boolean;
    // A task delegated to a linked environment lives there, not where the parent runs.
    readonly onOpenThread: (
      threadId: ThreadId,
      environmentId: EnvironmentId,
      intent?: SideThreadOpenIntent,
    ) => void;
  },
  resolve: MessageResolver = m,
): (ThreadNowItem & { readonly waitingLabel: string }) | null {
  const { childThreadInputs, onOpenThread } = input;
  const first = childThreadInputs[0];
  if (!first || input.parentAwaitingUser) return null;
  return {
    id: `child-input:${first.id}`,
    // The only line at the end of the timeline that needs you gets the info color.
    icon: first.hasPendingApprovals ? (
      <ShieldQuestionIcon className="text-info-foreground" />
    ) : (
      <MessageCircleIcon className="text-info-foreground" />
    ),
    title: childThreadInputsTitle(childThreadInputs, resolve),
    waitingLabel: childThreadInputs.every((child) => child.lineage.sideChat === true)
      ? resolve(msg("Side chat waiting"))
      : resolve(msg("Subagent waiting")),
    description: childThreadInputs.map((child, index) => (
      <Fragment key={child.id}>
        {index > 0 ? " " : null}
        <span className="whitespace-nowrap">
          <InlineButton
            tone="muted"
            onClick={(event) =>
              onOpenThread(
                child.id,
                child.environmentId,
                sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)),
              )
            }
          >
            {child.title}
          </InlineButton>
          {index < childThreadInputs.length - 1 ? "," : null}
        </span>
      </Fragment>
    )),
    actions: (
      <InlineButton
        onClick={(event) =>
          onOpenThread(
            first.id,
            first.environmentId,
            sideThreadOpenIntentOf(event, isMacPlatform(navigator.platform)),
          )
        }
      >
        {first.hasPendingApprovals ? <T>Open approval</T> : <T>Open question</T>}
      </InlineButton>
    ),
  };
}

/** The thread's goal, for the end of the timeline. */
export function goalNowItem(
  input: {
    readonly threadId: ThreadId;
    readonly goal: OrchestrationV2ProviderGoal;
    /** The driver of the thread's provider; it decides which controls the server accepts. */
    readonly driver: ProviderDriverKind | null;
    readonly isWorking: boolean;
    readonly onSendCommand: (text: string, failureMessage: string) => Promise<void>;
  },
  resolve: MessageResolver = m,
): ThreadNowItem {
  const { isWorking, onSendCommand } = input;
  const presentation = presentProviderGoal(input.goal, isWorking, resolve);
  const controls = providerGoalControls({
    goal: input.goal,
    driver: input.driver,
    busy: isWorking,
  });
  return {
    id: `goal:${input.threadId}`,
    icon: <TargetIcon />,
    title: (
      <Popover>
        <PopoverTrigger openOnHover render={<InlineButton />}>
          {presentation.title}
          {presentation.usage === null ? null : ` · ${presentation.usage}`}
        </PopoverTrigger>
        <PopoverPopup
          side="top"
          width="md"
          padding="compact"
          aria-label={resolve(msg("Goal objective"))}
        >
          <p className="whitespace-pre-wrap wrap-anywhere text-sm">{presentation.objective}</p>
        </PopoverPopup>
      </Popover>
    ),
    description: presentation.objective,
    actions: controls.canClear ? (
      <>
        {controls.canResume ? (
          <>
            <InlineButton
              onClick={() =>
                void onSendCommand("/goal resume", resolve(msg("Failed to resume goal.")))
              }
            >
              <T context="verb, resumes the goal">Resume</T>
            </InlineButton>
            <span aria-hidden>·</span>
          </>
        ) : null}
        <InlineButton
          tone="muted"
          onClick={() => void onSendCommand("/goal clear", resolve(msg("Failed to clear goal.")))}
        >
          <T context="verb, clears the goal">Clear</T>
        </InlineButton>
      </>
    ) : undefined,
  };
}

/** A Stop the provider has not finished; Force stop once it stops answering. */
export function runStopNowItem(input: {
  readonly threadId: ThreadId;
  readonly stop: RunStopPresentation;
  readonly canForceStop: boolean;
  readonly forceStopping: boolean;
  readonly onForceStop: () => void;
}): ThreadNowItem {
  const unresponsive = input.stop.state === "unresponsive";
  const requestedAtMs = Date.parse(input.stop.requestedAt);
  return {
    id: `run-stop:${input.threadId}`,
    icon: unresponsive ? (
      <TriangleAlertIcon className="text-warning-foreground" />
    ) : (
      <CircleStopIcon />
    ),
    title: unresponsive ? (
      <T>Agent not responding to Stop</T>
    ) : (
      <T context="run status">Stopping</T>
    ),
    description: unresponsive ? (
      <T>It may be short on memory. Force stop kills its processes.</T>
    ) : undefined,
    actions: (
      <>
        <span
          ref={tickTextContent(
            (nowMs) => formatDuration(Math.max(1_000, nowMs - requestedAtMs), m),
            true,
          )}
          className="tabular-nums"
        />
        {unresponsive && input.canForceStop ? (
          <InlineButton disabled={input.forceStopping} onClick={input.onForceStop}>
            {input.forceStopping ? <T>Force stopping...</T> : <T>Force stop</T>}
          </InlineButton>
        ) : null}
      </>
    ),
  };
}

interface BackgroundWorkNowInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
  readonly turnItems: ThreadStructure["turnItems"];
  readonly stopDisabled: boolean;
  readonly stopping: boolean;
  readonly onStop: () => Promise<void>;
  readonly onOpenThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId,
    intent?: SideThreadOpenIntent,
  ) => void;
}

/** Keep user actions in the timeline even when the game rail takes the background work. */
export function backgroundWorkNowItems(
  input: BackgroundWorkNowInput,
  resolve: MessageResolver = m,
): { readonly userAction: ThreadNowItem | null; readonly background: ThreadNowItem | null } {
  const forUser = input.tasks.filter((task) => task.needsUserAction === true);
  const background = input.tasks.filter((task) => task.needsUserAction !== true);
  return {
    // Stop interrupts all tasks, whichever line the user opened.
    userAction: backgroundWorkNowItem(input, forUser, background.length === 0, resolve),
    background: backgroundWorkNowItem(input, background, true, resolve),
  };
}

function backgroundWorkNowItem(
  input: BackgroundWorkNowInput,
  tasks: BackgroundWorkNowInput["tasks"],
  showStop: boolean,
  resolve: MessageResolver,
): ThreadNowItem | null {
  const { onOpenThread } = input;
  if (tasks.length === 0) return null;
  const forUser = tasks[0]?.needsUserAction === true;
  const rows = backgroundWorkRows(tasks, input.turnItems, resolve);
  const presentation = presentPendingBackgroundWork(
    rows.map(({ task, label }) => ({ ...task, description: label })),
    resolve,
  );
  if (!presentation) return null;
  const only = rows.length === 1 ? rows[0] : undefined;
  const subagent = only?.item?.type === "subagent" ? only.item : undefined;
  return {
    id: `${forUser ? "user-action" : "background-work"}:${input.threadId}`,
    backgroundTaskCount: rows.length,
    backgroundWaiting: presentation.waiting,
    icon: forUser ? (
      <UserExclamationIcon className="text-warning-foreground" />
    ) : rows.every(({ task }) => task.kind !== "subagent") ? (
      <ActivityIcon />
    ) : (
      <CircleDashedIcon />
    ),
    title: forUser ? (
      <T>Waiting on you</T>
    ) : only?.command && !presentation.waiting ? (
      presentation.items[0]?.label
    ) : (
      presentation.title
    ),
    description:
      only && !forUser
        ? subagent?.progress?.replace(/\s+/gu, " ").trim()
        : compactBackgroundWorkLabels(presentation.items, resolve)
            .map((row) => row.label)
            .join(", "),
    actions: (
      <>
        {only?.elapsed}
        <BackgroundWorkDetails
          environmentId={input.environmentId}
          threadId={input.threadId}
          rows={rows}
          onOpenThread={onOpenThread}
        />
        {showStop ? (
          <InlineButton
            data-stop-work=""
            disabled={input.stopDisabled}
            onClick={() => void input.onStop()}
          >
            {input.stopping ? (
              <T>Stopping...</T>
            ) : input.tasks.length === 1 ? (
              <T context="verb, stops background work">Stop</T>
            ) : (
              <T>Stop all</T>
            )}
          </InlineButton>
        ) : null}
      </>
    ),
  };
}

/** The local checkout moved off the branch this thread last ran on. */
export function branchMismatchBannerItem(
  input: {
    readonly mismatchKey: string;
    readonly mismatch: { readonly threadBranch: string; readonly currentBranch: string };
    readonly restoreDisabled: boolean;
    readonly restoring: boolean;
    readonly onRestore: () => void;
    readonly onDismiss: () => void;
  },
  resolve: MessageResolver = m,
): ComposerBannerStackItem {
  const { mismatch } = input;
  const branchTooltip = (
    <SharedTooltipTrigger
      render={
        <code className="min-w-0 truncate font-medium text-foreground">
          {mismatch.threadBranch}
        </code>
      }
      label={
        <>
          <T>
            This thread last ran on <Var>{mismatch.threadBranch}</Var>. Sending will continue on{" "}
            <Var>{mismatch.currentBranch}</Var>.
          </T>
        </>
      }
    />
  );
  return {
    id: `branch-mismatch:${input.mismatchKey}`,
    variant: "info",
    icon: <GitBranchIcon />,
    title: (
      <span className="flex min-w-0 items-baseline gap-1.5">
        <T>
          <span className="shrink-0 font-normal text-muted-foreground">Branch changed from</span>
          <Var>{branchTooltip}</Var>
        </T>
      </span>
    ),
    actions: (
      <Button size="xs" variant="ghost" disabled={input.restoreDisabled} onClick={input.onRestore}>
        {input.restoring ? <T>Restoring...</T> : <T>Restore branch</T>}
      </Button>
    ),
    dismissLabel: resolve(msg("Dismiss branch change notice")),
    onDismiss: input.onDismiss,
  };
}
