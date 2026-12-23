import { useAtomValue } from "@effect/atom-react";
import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthStandardClientScopes,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { T, Var, part, plural, useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon, EyeOffIcon, LinkIcon, TriangleAlertIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useBroadcastMode } from "../../broadcast/broadcastMode";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useNowSecond } from "../../hooks/useNowSecond";
import { authEnvironment } from "../../state/auth";
import {
  desktopNetworkAccessStateAtom,
  refreshDesktopNetworkAccessState,
} from "../../state/desktopNetworkAccess";
import { useThreadShells } from "../../state/entities";
import { useManagedPolicy } from "../../state/managedPolicy";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  pairingAddressChoices,
  resolveAdvertisedEndpointPairingUrl,
  resolveCurrentOriginPairingUrl,
} from "../settings/ConnectionsSettings.logic";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { QRCodeSvg } from "../ui/qr-code";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { nearbyCode } from "./nearbyCode";

type Purpose = "computer" | "phone";
/** One way for another device to reach this computer, as the link it opens. */
interface Way {
  readonly id: "tailscale" | "network";
  readonly link: (code: string) => string;
}

/** Lets another computer or a phone in: turns network access on, then makes a one-time link. */
export function ShareThisComputer({ purpose }: { readonly purpose: Purpose }) {
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  if (environmentId === null) return <ShareInTheApp purpose={purpose} />;
  if (window.desktopBridge)
    return <ShareFromDesktop purpose={purpose} environmentId={environmentId} />;
  // A browser already on a shareable address can hand that address on to a phone.
  if (purpose === "computer" || resolveCurrentOriginPairingUrl("CODE") === null)
    return <ShareInTheApp purpose={purpose} />;
  return (
    <MakeLink
      purpose={purpose}
      environmentId={environmentId}
      ways={[
        {
          id: window.location.protocol === "https:" ? "tailscale" : "network",
          link: (code) => resolveCurrentOriginPairingUrl(code) ?? "",
        },
      ]}
    />
  );
}

function ShareInTheApp({ purpose }: { readonly purpose: Purpose }) {
  return (
    <p className="text-sm text-muted-foreground">
      {purpose === "computer" ? (
        <T>
          You are using Glitchless Build in a browser. Open the Glitchless Build app on the computer
          you want to share, then choose Add a computer there.
        </T>
      ) : (
        <T>
          You are using Glitchless Build in a browser. Open the Glitchless Build app on your
          computer, then choose Open on phone there.
        </T>
      )}
    </p>
  );
}

function ShareFromDesktop({
  purpose,
  environmentId,
}: {
  readonly purpose: Purpose;
  readonly environmentId: EnvironmentId;
}) {
  const network = useEnvironmentQuery(desktopNetworkAccessStateAtom, useMessages());
  if (network.data === null) {
    return network.error === null ? (
      <p role="status" className="text-sm text-muted-foreground">
        <T>Checking this computer’s network…</T>
      </p>
    ) : (
      <Problem onRetry={refreshDesktopNetworkAccessState}>{network.error}</Problem>
    );
  }
  const { advertisedEndpoints, serverExposureState } = network.data;
  const choices = pairingAddressChoices(advertisedEndpoints);
  const ways = (["tailscale", "network"] as const).flatMap((id): readonly Way[] => {
    const endpoint = choices[id];
    return endpoint
      ? [{ id, link: (code) => resolveAdvertisedEndpointPairingUrl(endpoint, code) }]
      : [];
  });
  if (ways.length > 0)
    return <MakeLink purpose={purpose} environmentId={environmentId} ways={ways} />;
  return serverExposureState.mode === "network-accessible" ? (
    <Problem onRetry={refreshDesktopNetworkAccessState}>
      <T>This computer is not on a network. Connect it to Wi-Fi or a cable, then try again.</T>
    </Problem>
  ) : (
    <TurnOnNetwork purpose={purpose} environmentId={environmentId} />
  );
}

function Problem({
  children,
  onRetry,
}: {
  readonly children: ReactNode;
  readonly onRetry: () => void;
}) {
  return (
    <div className="space-y-3">
      <Alert variant="error">
        <AlertDescription>{children}</AlertDescription>
      </Alert>
      <Button variant="outline" onClick={onRetry}>
        <T>Try again</T>
      </Button>
    </div>
  );
}

const interruptedByRestart = new Set(["queued", "preparing", "starting", "running"]);

function TurnOnNetwork({
  purpose,
  environmentId,
}: {
  readonly purpose: Purpose;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const messages = useMessages();
  const allowed = useEnvironmentScope(environmentId, AuthEnvironmentMaintainScope);
  const denied = managedCapabilityDenial(
    useManagedPolicy(environmentId),
    "remoteClients",
    messages,
  );
  const working = useThreadShells().filter(
    (thread) =>
      thread.environmentId === environmentId &&
      thread.runtime !== null &&
      interruptedByRestart.has(thread.runtime.status),
  ).length;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const turnOn = async () => {
    setBusy(true);
    setError(null);
    try {
      await window.desktopBridge?.setServerExposureMode("network-accessible");
      refreshDesktopNetworkAccessState();
    } catch (cause) {
      setError(
        (cause instanceof Error ? thrownErrorMessage(cause, messages) : null) ??
          gt`Could not turn on network access. Try again.`,
      );
    }
    setBusy(false);
  };
  return (
    <div className="space-y-3">
      <p className="text-sm">
        <T>
          First, let other devices reach this computer. They still need a link from you to get in.
        </T>
      </p>
      <Alert variant="warning">
        <TriangleAlertIcon />
        <AlertTitle>
          <T>Glitchless Build restarts</T>
        </AlertTitle>
        <AlertDescription>
          {working > 0 ? (
            <span className="block font-semibold">
              {gt`${plural(
                { working },
                {
                  one: part`${{ working }} chat is working right now. It will stop.`,
                  other: part`${{ working }} chats are working right now. They will stop.`,
                },
              )}`}
            </span>
          ) : null}
          {purpose === "computer" ? (
            <T>When it is back, open Add a computer again to get the link.</T>
          ) : (
            <T>When it is back, open Open on phone again to get the code.</T>
          )}
        </AlertDescription>
      </Alert>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {denied ? <p className="text-sm text-muted-foreground">{denied}</p> : null}
      <Button
        className="w-full"
        disabled={busy || !allowed || denied !== undefined}
        onClick={() => void turnOn()}
      >
        {busy
          ? gt`Restarting…`
          : working > 0
            ? gt`Stop the work, turn it on and restart`
            : gt`Turn it on and restart`}
      </Button>
    </div>
  );
}

function MakeLink({
  purpose,
  environmentId,
  ways,
}: {
  readonly purpose: Purpose;
  readonly environmentId: EnvironmentId;
  readonly ways: readonly Way[];
}) {
  const gt = useGT();
  const broadcast = useBroadcastMode();
  const allowed = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const create = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
    reportDefect: false,
  });
  const [picked, setPicked] = useState<Way["id"] | null>(null);
  const [made, setMade] = useState<{ readonly code: string; readonly expiresAt: number } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const way = ways.find(({ id }) => id === picked) ?? ways[0];
  const make = async () => {
    setBusy(true);
    setFailed(false);
    const result = await create({
      environmentId,
      input: {
        scopes: AuthStandardClientScopes.filter((scope) =>
          readEnvironmentScope(environmentId, scope),
        ),
      },
    });
    setBusy(false);
    if (result._tag === "Success") {
      const { credential, expiresAt } = result.value;
      setMade({ code: credential, expiresAt: DateTime.toEpochMillis(expiresAt) });
    } else if (!isAtomCommandInterrupted(result)) setFailed(true);
  };

  if (broadcast)
    return (
      <Alert variant="info">
        <EyeOffIcon />
        <AlertTitle>
          <T>Hidden while you are live</T>
        </AlertTitle>
        <AlertDescription>
          <T>Anyone who sees this link could get in. Turn off Broadcast mode to show it.</T>
        </AlertDescription>
      </Alert>
    );
  return (
    <div className="space-y-4">
      {ways.length > 1 && way ? (
        <div className="space-y-2">
          <ToggleGroup
            aria-label={gt`How the other device connects`}
            value={[way.id]}
            onValueChange={([next]) => {
              if (next === "tailscale" || next === "network") setPicked(next);
            }}
          >
            <ToggleGroupItem value="tailscale">{"Tailscale"}</ToggleGroupItem>
            <ToggleGroupItem value="network">
              <T>Same Wi-Fi or network</T>
            </ToggleGroupItem>
          </ToggleGroup>
          <p className="text-xs text-muted-foreground">
            {way.id === "tailscale" ? (
              <T>Works from anywhere. The other device needs Tailscale with the same account.</T>
            ) : (
              <T>Both devices must be on the same Wi-Fi or network.</T>
            )}
          </p>
        </div>
      ) : null}
      {made && way ? (
        <OneTimeLink
          purpose={purpose}
          url={way.link(made.code)}
          code={
            purpose === "computer"
              ? nearbyCode(made.code, ways.find(({ id }) => id === "network")?.link(made.code))
              : made.code
          }
          expiresAt={made.expiresAt}
          busy={busy}
          onRenew={() => void make()}
        />
      ) : (
        <Button className="w-full" disabled={busy || !allowed} onClick={() => void make()}>
          <LinkIcon />
          {busy ? gt`Making a link…` : purpose === "phone" ? gt`Show the code` : gt`Make a link`}
        </Button>
      )}
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          <T>Could not make a link. Try again.</T>
        </p>
      ) : !allowed ? (
        <p className="text-sm text-muted-foreground">
          <T>This device cannot make links. Use the Glitchless Build app on the computer itself.</T>
        </p>
      ) : null}
    </div>
  );
}

function OneTimeLink({
  purpose,
  url,
  code,
  expiresAt,
  busy,
  onRenew,
}: {
  readonly purpose: Purpose;
  readonly url: string;
  readonly code: string;
  readonly expiresAt: number;
  readonly busy: boolean;
  readonly onRenew: () => void;
}) {
  const gt = useGT();
  const [copyFailed, setCopyFailed] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    onCopy: () => setCopyFailed(false),
    onError: () => setCopyFailed(true),
  });
  const seconds = Math.max(0, Math.ceil((expiresAt - useNowSecond()) / 1000));
  const renew = (
    <Button
      className="w-full"
      variant={seconds === 0 ? "default" : "outline"}
      disabled={busy}
      onClick={onRenew}
    >
      <LinkIcon />
      {busy ? gt`Making a link…` : gt`Make a new link`}
    </Button>
  );
  if (seconds === 0)
    return (
      <div className="space-y-3">
        <p role="status" className="text-sm">
          <T>That link has expired.</T>
        </p>
        {renew}
      </div>
    );
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <div className="space-y-3" data-broadcast-secret>
      {purpose === "phone" ? (
        <div className="mx-auto w-fit rounded-xl bg-white p-3">
          <QRCodeSvg value={url} size={208} level="M" marginSize={1} title={gt`Open on phone`} />
        </div>
      ) : null}
      <div className="flex gap-2">
        <Input
          readOnly
          font="mono"
          aria-label={gt`Link`}
          value={url}
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button variant="outline" onClick={() => copyToClipboard(url)}>
          {isCopied ? <CheckIcon /> : <CopyIcon />}
          {isCopied ? gt`Copied` : gt`Copy`}
        </Button>
      </div>
      <p className="text-sm">
        <T>
          Code:{" "}
          <span className="font-mono font-semibold select-all">
            <Var>{code.match(/.{1,4}/g)?.join("-") ?? code}</Var>
          </span>
        </T>
      </p>
      {copyFailed ? (
        <p role="alert" className="text-sm text-destructive">
          <T>Could not copy. Select the link and copy it yourself.</T>
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground tabular-nums">
        {gt`Works once. Expires in ${{ time: clock }}. Anyone with it can use Glitchless Build on this computer.`}
      </p>
      {purpose === "computer" ? (
        <p className="text-sm">
          <T>
            Send this link to your other computer. There, open Add a computer, choose Use another
            computer from here and paste it.
          </T>
        </p>
      ) : null}
      {renew}
    </div>
  );
}
