import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import type { DevinSessionReport, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { AppWindowIcon, ExternalLinkIcon, FileTextIcon, PaperclipIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { redactBroadcastText } from "../../broadcast/broadcastText";
import { canOpenLinksInApp } from "../../browser/browserLinkTarget";
import { openUrlInPreview } from "../../browser/openFileInPreview";
import { ensureLocalApi } from "../../localApi";
import { previewEnvironment } from "../../state/preview";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { revealThreadPopout } from "../../threadPopoutStore";
import { useThreadSelectionStore } from "../../threadSelectionStore";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { DevinReply, type DevinConversation } from "./DevinLive";

export type DevinBrowserTarget = {
  threadRef: ScopedThreadRef | undefined;
  fromStudio: boolean;
  onClose: () => void;
};

// Only open the official session in a local thread, using the browser's own sign-in.
function OpenInBuild({
  threadRef,
  fromStudio,
  url,
  onClose,
}: DevinBrowserTarget & { threadRef: ScopedThreadRef; url: string }) {
  const gt = useGT();
  const navigate = useNavigate();
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const [status, setStatus] = useState<"opening" | "failed">();
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={status === "opening"}
        onClick={async () => {
          setStatus("opening");
          try {
            const result = await openUrlInPreview({ threadRef, url, openPreview });
            if (result._tag !== "Success") {
              setStatus("failed");
              return;
            }
            if (fromStudio) {
              useThreadSelectionStore.getState().clearSelection();
              if (!revealThreadPopout(threadRef))
                await navigate({
                  to: "/$environmentId/$threadId",
                  params: buildThreadRouteParams(threadRef),
                });
            }
            onClose();
          } catch {
            setStatus("failed");
          }
        }}
      >
        <AppWindowIcon aria-hidden />
        {gt`Open in Build`}
      </Button>
      {status === "failed" && (
        <p
          role="alert"
          className="text-xs text-muted-foreground"
        >{gt`Couldn’t open the session here. Try Open Devin.`}</p>
      )}
    </>
  );
}

export function DevinReport({
  session,
  cloud,
  onDraft,
  children,
  ...browser
}: DevinConversation & DevinBrowserTarget & { children: ReactNode }) {
  const gt = useGT();
  const localId = useAtomValue(primaryEnvironmentIdAtom);
  const [report, setReport] = useState<DevinSessionReport | "loading" | "failed">();
  const { sessionId, game, pullRequest } = session;
  const { threadRef } = browser;
  const url = "https://app.devin.ai/sessions/" + sessionId.replace(/^devin-(?=[a-f0-9]{32}$)/i, "");
  const opened = !!report;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {session.status !== "missing" && (
          <Button
            size="sm"
            variant={opened ? "secondary" : "default"}
            aria-expanded={opened}
            data-glitchless-devin="report"
            disabled={report === "loading" || !!cloud.pending}
            onClick={async () => {
              if (opened) {
                setReport(undefined);
                return;
              }
              setReport("loading");
              setReport((await cloud.report(game, sessionId)) ?? "failed");
            }}
          >
            <FileTextIcon aria-hidden />
            {report === "loading" ? gt`Loading…` : opened ? gt`Hide report` : gt`View report`}
          </Button>
        )}
        {threadRef && threadRef.environmentId === localId && canOpenLinksInApp(threadRef) && (
          <OpenInBuild {...browser} threadRef={threadRef} url={url} />
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => void ensureLocalApi().shell.openExternal(url)}
        >
          {gt`Open Devin`} <ExternalLinkIcon aria-hidden />
        </Button>
        {pullRequest && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void ensureLocalApi().shell.openExternal(pullRequest)}
          >
            <PullRequestGlyph.pullRequest aria-hidden />
            {gt`Review pull request`}
          </Button>
        )}
      </div>
      {report === "failed" && (
        <p role="alert" className="text-sm">{gt`Couldn’t load this report. Try Open Devin.`}</p>
      )}
      {report && typeof report === "object" && (
        <div className="min-w-0 space-y-2">
          {report.reply && (
            <>
              <h4 className="text-sm font-medium">{gt`Latest reply`}</h4>
              <DevinReply text={report.reply} onDraft={onDraft} />
            </>
          )}
          {report.files.length > 0 && (
            <ul className="max-h-36 space-y-1 overflow-auto text-xs text-muted-foreground">
              {Array.from(new Set(report.files)).map((name) => (
                <li key={name} className="flex items-center gap-2 wrap-anywhere">
                  <PaperclipIcon className="size-3.5 shrink-0" aria-hidden />
                  {redactBroadcastText(name)}
                </li>
              ))}
            </ul>
          )}
          {!report.partial && !report.reply && !report.files.length && (
            <p role="status" className="text-sm">{gt`No reply yet.`}</p>
          )}
          {(report.partial || report.files.length > 0) && (
            <p className="text-xs text-muted-foreground">{gt`Open the session to view the full history and files.`}</p>
          )}
        </div>
      )}
      {children && <div hidden={!!report && typeof report === "object"}>{children}</div>}
    </>
  );
}
