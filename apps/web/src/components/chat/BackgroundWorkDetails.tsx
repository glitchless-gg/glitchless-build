import {
  type EnvironmentId,
  type OrchestrationV2PendingBackgroundTask,
  type OrchestrationV2RemoteTaskChild,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import type { SideThreadOpenIntent } from "@t3tools/client-runtime/side-thread";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import {
  backgroundWorkHoldsCompletion,
  isPullRequestWatchTask,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import * as DateTime from "effect/DateTime";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { m, type MessageResolver } from "~/i18n/messages";
import { tickTextContent } from "~/lib/tickTextContent";
import { gameTaskLabel } from "../games/gameTaskLabel";
import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { useLinkedThreadOpener } from "../../state/linkedThreadView";
import { Button, InlineButton } from "../ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { CommandOutputPanel, useCommandOutputStreaming } from "./CommandOutputPanel";
import { ShellCommandBlock } from "./ShellCommandBlock";

function RemoteSubagentOpenButton(props: {
  readonly parentRef: ScopedThreadRef;
  readonly remoteChild: OrchestrationV2RemoteTaskChild;
  readonly title: string;
  readonly onOpened: () => void;
}) {
  const opener = useLinkedThreadOpener(props.parentRef, props.remoteChild, props.title);
  const trigger = useSideThreadTrigger();
  if (!opener) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      {...trigger(
        (intent) => {
          props.onOpened();
          opener.open(intent);
        },
        { panel: opener.mode === "linked" },
      )}
    >
      <T>Open subagent</T>
    </Button>
  );
}

export function backgroundWorkRows(
  tasks: readonly OrchestrationV2PendingBackgroundTask[],
  turnItems: ThreadStructure["turnItems"],
  resolve: MessageResolver,
) {
  return tasks.map((task) => {
    const item = turnItems.findLast((candidate) =>
      task.itemId === undefined
        ? (candidate.nativeItemRef?.nativeId || candidate.id) === (task.nativeItemId ?? task.taskId)
        : candidate.id === task.itemId,
    );
    const command =
      task.command ||
      (item?.type === "command_execution" ? item.input : undefined) ||
      (task.kind === "command" ? task.description : undefined);
    const label =
      task.kind === "subagent" || (task.kind === "monitor" && isPullRequestWatchTask(task))
        ? task.description
        : command
          ? gameTaskLabel(command, resolve)
          : undefined;
    const startedAtMs = item?.startedAt ? DateTime.toEpochMillis(item.startedAt) : null;
    const elapsed =
      startedAtMs === null ? null : (
        <span
          ref={tickTextContent(
            (nowMs) => formatDuration(Math.max(1_000, nowMs - startedAtMs), m),
            true,
          )}
          className="tabular-nums"
        />
      );
    return { task, item, command, label, elapsed };
  });
}

export function BackgroundWorkDetails(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly rows: ReturnType<typeof backgroundWorkRows>;
  readonly onOpenThread: (
    threadId: ThreadId,
    environmentId?: EnvironmentId,
    intent?: SideThreadOpenIntent,
  ) => void;
}) {
  const gt = useGT();
  const trigger = useSideThreadTrigger();
  const kindLabel = (kind: string) => {
    switch (kind) {
      case "subagent":
        return gt({ context: "kind of background work" })`subagent`;
      case "command":
        return gt({ context: "kind of background work" })`command`;
      case "monitor":
        return gt({ context: "kind of background work" })`monitor`;
      case "background_task":
        return gt({ context: "kind of background work" })`background task`;
      default:
        return kind.replaceAll("_", " ");
    }
  };
  const [open, setOpen] = useState(false);
  const forUser = props.rows[0]?.task.needsUserAction === true;
  const streamsOutput = useCommandOutputStreaming(props.environmentId);
  const parentRef = scopeThreadRef(props.environmentId, props.threadId);
  const sections = props.rows.map(({ task, item, command, label, elapsed }) => {
    const description = task.description?.trim();
    const describedApart = !!description && description !== command?.trim();
    const title = describedApart ? description : (label ?? kindLabel(task.kind));
    const itemId = task.itemId ?? (item?.type === "command_execution" ? item.id : undefined);
    const outputItemId = itemId && streamsOutput && item?.status === "running" ? itemId : undefined;
    const childThreadId = task.kind === "subagent" ? task.childThreadId : undefined;
    const remoteChild =
      task.kind === "subagent" && item?.type === "subagent" ? item.remoteChild : undefined;
    return { task, item, command, title, elapsed, outputItemId, childThreadId, remoteChild };
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<InlineButton />}>
        <T>Details</T>
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{forUser ? <T>Waiting on you</T> : <T>Background tasks</T>}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-5">
            {sections.map(
              ({
                task,
                item,
                command,
                title,
                elapsed,
                outputItemId,
                childThreadId,
                remoteChild,
              }) => (
                <section key={task.taskId} className="space-y-2 text-sm">
                  <div className="flex items-baseline justify-between gap-3">
                    <h3 className="min-w-0 font-medium wrap-anywhere">{title}</h3>
                    <span className="flex shrink-0 items-baseline gap-2 text-xs text-muted-foreground">
                      {elapsed}
                      {forUser
                        ? gt`Needs you`
                        : backgroundWorkHoldsCompletion([task])
                          ? gt({ context: "status of background work" })`Waiting`
                          : gt({ context: "status of background work" })`Running`}
                    </span>
                  </div>
                  {item?.type === "subagent" && item.progress ? (
                    <p className="text-xs wrap-anywhere text-muted-foreground">{item.progress}</p>
                  ) : null}
                  {command ? (
                    <div className="rounded-md border border-border bg-muted/20 p-3 font-mono text-xs whitespace-pre-wrap break-words">
                      <ShellCommandBlock command={command} />
                    </div>
                  ) : null}
                  {outputItemId ? (
                    <div className="font-mono text-xs whitespace-pre-wrap break-words">
                      <CommandOutputPanel
                        environmentId={props.environmentId}
                        threadId={task.sourceThreadId ?? item?.threadId ?? props.threadId}
                        itemId={outputItemId}
                      />
                    </div>
                  ) : null}
                  {childThreadId ? (
                    <Button
                      size="sm"
                      variant="outline"
                      {...trigger((intent) => {
                        setOpen(false);
                        props.onOpenThread(childThreadId, undefined, intent);
                      })}
                    >
                      <T>Open subagent</T>
                    </Button>
                  ) : remoteChild ? (
                    <RemoteSubagentOpenButton
                      parentRef={parentRef}
                      remoteChild={remoteChild}
                      title={title}
                      onOpened={() => setOpen(false)}
                    />
                  ) : null}
                </section>
              ),
            )}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
