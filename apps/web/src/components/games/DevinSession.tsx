import { DevinReport, type DevinBrowserTarget } from "./DevinReport";
import { DevinLive, type DevinConversation } from "./DevinLive";
import type { DevinCloudStatus } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ExternalLinkIcon, RefreshCwIcon, SquareIcon } from "lucide-react";
import { useState } from "react";
import { ensureLocalApi } from "../../localApi";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import type { DevinCloud } from "./devinCloudStore";

export function useDevinStatus(status?: DevinCloudStatus) {
  const gt = useGT();
  return (
    status &&
    {
      running: gt`Running`,
      waiting: gt`Needs you`,
      finished: gt`Task complete`,
      blocked: gt`Paused`,
      failed: gt`Failed`,
      missing: gt`Session not found`,
      stopped: gt`Stopped`,
      unknown: gt`Check status`,
    }[status]
  );
}

export function DevinUnconfirmed({
  cloud,
  game,
  broadcast,
}: {
  cloud: DevinCloud;
  game: string;
  broadcast: boolean;
}) {
  const gt = useGT();
  const [checked, setChecked] = useState(false);
  const [url, setUrl] = useState("");
  const match = /^https:\/\/app\.devin\.ai\/sessions\/(?:devin-)?([a-f0-9]{32})\/?$/.exec(
    url.trim(),
  );
  const orgId = cloud.state?.orgId;
  return (
    <div className="space-y-3 rounded-xl border border-warning/50 bg-warning/5 p-3">
      <p role="alert" className="leading-relaxed">
        <T>
          Devin may have started an earlier task for this game. Link that session or check Devin
          before starting another.
        </T>
      </p>
      {!broadcast && orgId && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-0 flex-1 basis-52 gap-1.5 font-medium">
            {gt`Earlier session link`}
            <Input
              type="url"
              placeholder="https://app.devin.ai/sessions/…"
              value={url}
              autoComplete="off"
              aria-invalid={!!url && !match}
              onChange={(event) => setUrl(event.currentTarget.value)}
            />
          </label>
          <Button
            variant="outline"
            disabled={!match || !!cloud.pending}
            data-glitchless-devin="link"
            onClick={() => {
              if (match)
                void cloud.run({ type: "link", game, orgId, sessionId: "devin-" + match[1] });
            }}
          >
            {cloud.pending === "link" ? gt`Checking…` : gt`Link session`}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          onClick={async () => {
            await ensureLocalApi().shell.openExternal("https://app.devin.ai/");
            setChecked(true);
          }}
        >
          {gt`Open Devin`} <ExternalLinkIcon aria-hidden />
        </Button>
        {checked && orgId && (
          <Button
            disabled={!!cloud.pending}
            data-glitchless-devin="clearPending"
            onClick={() => void cloud.run({ type: "clearPending", game, orgId })}
          >
            {gt`I checked. No session started.`}
          </Button>
        )}
      </div>
    </div>
  );
}

export function DevinSession({
  session,
  cloud,
  broadcast,
  onDraft,
  followUp,
  ...browser
}: DevinConversation &
  DevinBrowserTarget & {
    broadcast: boolean;
  }) {
  const gt = useGT();
  const status = useDevinStatus(session.status);
  const [confirm, setConfirm] = useState<"stop" | "forget" | null>(null);
  const { game, sessionId, repo, platform, acu, maxAcu } = session;
  const stopped = session.status === "stopped";
  const done =
    stopped ||
    session.status === "finished" ||
    session.status === "failed" ||
    session.status === "missing";
  // A completed machine can be inspected over read-only HTTP. Keep an already
  // open conversation mounted as it finishes, including any unsent follow-up.
  const [conversation, setConversation] = useState(false);
  if (
    !conversation &&
    (followUp ||
      (cloud.pending !== "refresh" &&
        (session.status === "running" || session.status === "waiting")))
  ) {
    setConversation(true);
  }
  const time = formatDateTimeTimestamp(new Date(session.updatedAt).toISOString(), "locale");
  const run = (type: "stop" | "refresh" | "forget") => cloud.run({ type, game, sessionId });
  return (
    <>
      <div className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span role="status" className="font-build text-lg font-semibold">
            {status}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={!!cloud.pending}
            onClick={() => void run("refresh")}
          >
            <RefreshCwIcon aria-hidden />
            {cloud.pending === "refresh" ? gt`Checking…` : gt`Refresh`}
          </Button>
        </div>
        {!broadcast && (
          <p className="wrap-anywhere text-sm">
            {[repo, platform ?? gt`Devin default`].filter(Boolean).join(" · ")}
          </p>
        )}
        <div className="space-y-1.5">
          <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
            <span>{gt`Last checked ${{ time }}`}</span>
            {maxAcu === undefined ? (
              acu !== undefined && (
                <span className="tabular-nums">{gt`${{ used: String(acu) }} ACUs`}</span>
              )
            ) : (
              <span className="tabular-nums">
                {acu === undefined
                  ? gt`Limit ${{ maxAcu }} ACUs`
                  : gt`${{ used: String(acu) }} of ${{ maxAcu }} ACUs`}
              </span>
            )}
          </div>
          {acu !== undefined && maxAcu !== undefined && (
            <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${Math.min(100, (acu / maxAcu) * 100)}%` }}
              />
            </div>
          )}
        </div>
      </div>
      {!broadcast && (
        <DevinReport session={session} cloud={cloud} onDraft={onDraft} {...browser}>
          {!stopped &&
            session.status !== "missing" &&
            window.desktopBridge?.onDevinCloudEvent &&
            (conversation ? (
              <DevinLive
                key={sessionId}
                cloud={cloud}
                session={session}
                followUp={followUp}
                onDraft={onDraft}
              />
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={!!cloud.pending}
                onClick={() => setConversation(true)}
              >
                {gt`Follow-up for this machine`}
              </Button>
            ))}
        </DevinReport>
      )}
      {confirm && (
        <p className="text-sm text-muted-foreground" role="alert">
          {confirm === "stop"
            ? gt`End this Devin session permanently? You won’t be able to resume it.`
            : gt`Remove this link from Build? This won’t stop the machine in Devin.`}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {confirm ? (
          <>
            <Button variant="outline" onClick={() => setConfirm(null)}>{gt`Cancel`}</Button>
            <Button
              variant="destructive"
              data-glitchless-devin={confirm}
              disabled={!!cloud.pending}
              onClick={async () => {
                if (await run(confirm)) setConfirm(null);
              }}
            >
              {confirm === "stop" ? gt`End permanently` : gt`Remove link`}
            </Button>
          </>
        ) : (
          <>
            {done && (
              <Button
                variant="ghost-muted"
                disabled={!!cloud.pending}
                onClick={() => setConfirm("forget")}
              >{gt`Remove link`}</Button>
            )}
            {!stopped && session.status !== "missing" && (
              <Button
                variant="destructive-outline"
                disabled={!!cloud.pending}
                onClick={() => setConfirm("stop")}
              >
                <SquareIcon aria-hidden />
                {gt`End session`}
              </Button>
            )}
          </>
        )}
      </div>
    </>
  );
}
