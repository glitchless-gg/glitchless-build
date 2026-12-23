import { DevinCloudRequest } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { ExternalLinkIcon, KeyRoundIcon, UnplugIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { ensureLocalApi } from "../../localApi";
import { Button, InlineButton } from "../ui/button";
import { Input } from "../ui/input";
import type { DevinCloud } from "./devinCloudStore";

const valid = Schema.is(DevinCloudRequest);

export function DevinError({ cloud }: { cloud: DevinCloud }) {
  const gt = useGT();
  if (!cloud.error) return null;
  const message = {
    auth: gt`Check your Devin token and reconnect.`,
    denied: gt`Access denied. Check your organization’s session permissions.`,
    missing: gt`Check the organization or open the session in Devin.`,
    invalid: gt`Check your details and try again.`,
    disconnected: gt`The connection changed. Check your Devin account.`,
    limit: gt`Check your Devin credits and usage limits.`,
    busy: gt`Another Devin request or session is in progress.`,
    unavailable: gt`Couldn’t reach Devin. Check your connection and session status.`,
    uncertain: gt`Devin may have started this task. Check your sessions before trying again.`,
    delivery: gt`Check Devin before sending again. Your message may have arrived.`,
    files: gt`Choose a readable game folder with files to share.`,
    changed: gt`The selection changed. Review the folder again.`,
    tooLarge: gt`Choose a smaller folder, up to 100 MiB and 5,000 files.`,
    storage: gt`Can’t access secure storage. Unlock it and restart Build, or disconnect.`,
  }[cloud.error];
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 p-2 text-sm text-destructive-foreground"
    >
      {message}
      {cloud.state && (
        <Button size="icon-sm" variant="ghost" aria-label={gt`Dismiss`} onClick={cloud.dismiss}>
          <XIcon aria-hidden />
        </Button>
      )}
    </div>
  );
}

export function DevinAccount({ cloud, onDone }: { cloud: DevinCloud; onDone: () => void }) {
  const gt = useGT();
  const [org, setOrg] = useState("");
  const [key, setKey] = useState("");
  const [confirm, setConfirm] = useState(false);
  const request = { type: "connect", orgId: org.trim(), token: key.trim() } as const;
  if (cloud.state?.connected || cloud.error === "storage") {
    return (
      <>
        {cloud.state?.orgId && <p className="wrap-anywhere font-mono">{cloud.state.orgId}</p>}
        <p className="leading-relaxed text-muted-foreground">
          {confirm
            ? gt`Disconnecting clears the saved connection and all session links on this computer. Running sessions keep using Devin credits.`
            : gt`Open a game and choose Cloud → Devin Cloud to send a task.`}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          {confirm && (
            <Button variant="ghost" onClick={() => setConfirm(false)}>{gt`Cancel`}</Button>
          )}
          <Button
            variant={confirm ? "destructive" : "outline"}
            data-glitchless-devin={confirm ? "disconnect" : undefined}
            disabled={!!cloud.pending}
            onClick={async () => {
              if (!confirm) setConfirm(true);
              else if (await cloud.run({ type: "disconnect" })) onDone();
            }}
          >
            <UnplugIcon aria-hidden />
            {confirm ? gt`Confirm disconnect` : gt`Disconnect`}
          </Button>
        </div>
      </>
    );
  }
  return (
    <>
      <p className="leading-relaxed text-muted-foreground">
        <T>
          Run tasks on Devin’s machines using your account. Connect with a personal access token
          that can use Devin sessions.
        </T>{" "}
        <InlineButton
          onClick={() =>
            void ensureLocalApi().shell.openExternal(
              "https://docs.devin.ai/api-reference/personal-access-tokens",
            )
          }
        >
          {gt`Setup guide`} <ExternalLinkIcon aria-hidden className="size-3.5" />
        </InlineButton>
      </p>
      <label className="grid gap-1.5 font-medium">
        {gt`Organization ID`}
        <Input
          value={org}
          onChange={(event) => setOrg(event.currentTarget.value)}
          autoComplete="off"
          spellCheck={false}
          placeholder="org-…"
        />
      </label>
      <label className="grid gap-1.5 font-medium">
        {gt`Personal access token`}
        <Input
          type="password"
          autoComplete="off"
          placeholder="cog_…"
          spellCheck={false}
          value={key}
          onChange={(event) => setKey(event.currentTarget.value)}
        />
      </label>
      <p className="text-xs leading-relaxed text-muted-foreground">
        <T>
          Build stores the token in secure storage when available. Connecting checks access without
          starting a paid session.
        </T>
      </p>
      <Button
        className="w-full"
        data-glitchless-devin="connect"
        disabled={!!cloud.pending || !valid(request)}
        onClick={async () => {
          setKey("");
          if (await cloud.run(request)) onDone();
        }}
      >
        <KeyRoundIcon aria-hidden />
        {cloud.pending === "connect" ? gt`Connecting…` : gt`Connect Devin`}
      </Button>
    </>
  );
}
