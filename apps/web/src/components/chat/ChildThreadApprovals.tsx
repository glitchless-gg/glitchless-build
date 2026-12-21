import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import {
  approvalTextParts,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ShieldIcon } from "lucide-react";
import { useState } from "react";
import { useBroadcastMode } from "../../broadcast/broadcastMode";
import { useEnvironmentScope } from "../../state/session";
import {
  childThreadApprovalsAtom,
  environmentThreadDetails,
  threadEnvironment,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { ApprovalText } from "./ApprovalText";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { PushHooksApprovalDetails } from "./PushHooksApprovalDetails";
import { APPROVAL_PRESENTATION } from "./TimelinePendingApprovalRow";

function filePreview(detail: string) {
  const { parts, hiddenLength, tail } = approvalTextParts(detail, {
    length: 128,
    tailLength: 56,
    namedRuns: 6,
    tailNamedRuns: 3,
  });
  return (
    parts.map((part) => part.text).join("") +
    (hiddenLength ? "…" : "") +
    tail.map((part) => part.text).join("")
  );
}

function ChildApproval({
  entry,
  expanded,
  onToggle,
}: {
  entry: ChildThreadApproval;
  expanded: boolean;
  onToggle: () => void;
}) {
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const gt = useGT();
  const messages = useMessages();
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { approval } = entry;
  const folder = useAtomValue(
    environmentThreadDetails.threadAtom(entry.thread),
    (thread) =>
      thread?.projection.thread.glitchlessArt ??
      thread?.projection.thread.glitchlessPrototype ??
      ".",
  );
  const presentation = APPROVAL_PRESENTATION[approval.requestKind];
  const masked = useBroadcastMode();
  const target =
    !masked &&
    approval.detail &&
    (approval.requestKind === "file-change" || approval.requestKind === "file-read")
      ? filePreview(approval.detail)
      : undefined;
  return (
    <section
      aria-label={gt`Approval from ${{ title: entry.title }}`}
      className="min-w-0 border-t border-border p-1 text-xs wrap-anywhere"
    >
      <Button
        type="button"
        variant="ghost"
        size="sm-multiline"
        aria-expanded={expanded}
        onClick={onToggle}
        className="w-full"
      >
        <span className="min-w-0 flex-1 text-start">
          <span className="block truncate">{entry.title}</span>
          <span className="block truncate font-normal text-muted-foreground">
            {approval.appName || messages(presentation.label)}
            {target ? (
              <>
                {" "}
                · <bdi>{target}</bdi>
              </>
            ) : !masked ? (
              <>
                {" "}
                · <T>Workspace</T> <bdi>{folder}/</bdi>
              </>
            ) : null}
          </span>
        </span>
        <ChevronDownIcon aria-hidden className={expanded ? "rotate-180" : undefined} />
      </Button>
      <div hidden={!expanded} className="min-w-0 px-2 pt-1 pb-2">
        {approval.reason ? <p className="mb-1 text-muted-foreground">{approval.reason}</p> : null}
        {approval.pushHooks ? (
          <>
            <p className="mb-1">{messages(PUSH_HOOKS_APPROVAL_QUESTION)}</p>
            <PushHooksApprovalDetails pushHooks={approval.pushHooks} />
          </>
        ) : (
          <ApprovalText
            text={approval.detail || messages(presentation.label)}
            label={messages(presentation.detailLabel)}
          />
        )}
        {approval.appName ? <p className="mt-2 text-muted-foreground">{approval.appName}</p> : null}
        {approval.responseCapability !== "live" ? (
          <p className="mt-2 text-warning">
            <T>Provider process is gone. Interrupt or restart the child thread to respond.</T>
          </p>
        ) : null}
        {approval.fullAccessOverride ? (
          <p className="mt-2 text-muted-foreground">
            {fullAccessOverrideExplanation(approval.fullAccessOverride, messages)}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap gap-2">
          <ComposerPendingApprovalActions
            requestId={approval.requestId}
            isResponding={responding}
            canRespond={approval.responseCapability === "live"}
            disabled={!canRespond}
            options={approval.options}
            onRespondToApproval={async (requestId, decision) => {
              if (!canRespond || responding) return;
              setResponding(true);
              setError(null);
              const result = await respond({
                environmentId: entry.thread.environmentId,
                input: { threadId: entry.thread.threadId, requestId, decision },
              });
              if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                const failure = squashAtomCommandFailure(result);
                setError(
                  failure instanceof Error
                    ? failure.message
                    : gt`Failed to submit approval decision.`,
                );
              }
              setResponding(false);
              return result;
            }}
          />
        </div>
        {error !== null ? (
          <p role="alert" className="mt-2 text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </section>
  );
}

export function ChildThreadApprovals({ threadRef }: { threadRef: ScopedThreadRef | null }) {
  const approvals = useAtomValue(childThreadApprovalsAtom(threadRef));
  if (approvals.length === 0) return null;
  return (
    <PendingTray
      key={JSON.stringify([threadRef?.environmentId, threadRef?.threadId])}
      approvals={approvals}
    />
  );
}

function PendingTray({ approvals }: { approvals: readonly ChildThreadApproval[] }) {
  const [open, setOpen] = useState(true);
  const [selected, select] = useState<string | null | undefined>();
  return (
    <div className="mb-2 min-w-0 rounded-lg border border-border bg-background">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="w-full"
      >
        <ShieldIcon aria-hidden className="text-warning" />
        <T>Review pending</T>
        <span className="me-auto rounded-md bg-muted px-1.5 tabular-nums">{approvals.length}</span>
        <ChevronDownIcon aria-hidden className={open ? "rotate-180" : undefined} />
      </Button>
      <div hidden={!open} className="max-h-[min(38dvh,20rem)] overflow-auto">
        {approvals.map((entry) => {
          const key = JSON.stringify([
            entry.thread.environmentId,
            entry.thread.threadId,
            entry.approval.requestId,
          ]);
          const expanded = selected === undefined ? approvals.length === 1 : selected === key;
          return (
            <ChildApproval
              key={key}
              expanded={expanded}
              onToggle={() => select(expanded ? null : key)}
              entry={entry}
            />
          );
        })}
      </div>
    </div>
  );
}
