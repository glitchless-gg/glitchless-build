import { useAtomValue } from "@effect/atom-react";
import {
  AuthPreviewOperateScope,
  type EnvironmentId,
  type ScopedThreadRef,
  type StreamSetupResult,
} from "@t3tools/contracts";
import { gameProviders, localEditorTools } from "@t3tools/shared/glitchless";
import { T, useGT } from "gt-react";
import { ListChecksIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";
import { readBroadcastMode, useBroadcastMode } from "~/broadcast/broadcastMode";
import { resolveBrowserDefaults } from "~/browser/browserDefaults";
import { openUrlInPreview } from "~/browser/openFileInPreview";
import { previewRuntimeFor, usePreviewAvailable } from "~/browser/previewRuntime";
import { previewEnvironment } from "~/state/preview";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";

type Snapshot = Extract<StreamSetupResult, { action: "check" }>;
type SignIn = Snapshot["butler"] | "masked";

async function browserSignIn(environmentId: EnvironmentId): Promise<SignIn> {
  const check = window.desktopBridge?.preview.checkItchSignIn;
  if (!check) return "unavailable";
  try {
    const { profileId } = await resolveBrowserDefaults();
    if (readBroadcastMode()) return "masked";
    return await check(environmentId, profileId);
  } catch {
    return "unavailable";
  }
}

const tools = [...gameProviders, ...localEditorTools];

export function StreamSetup({
  threadRef,
  onOpenBrowser,
}: {
  threadRef: ScopedThreadRef;
  onOpenBrowser?: (() => void) | undefined;
}) {
  const { environmentId, threadId } = threadRef;
  const allowed = useAtomValue(serverEnvironment.streamSetup.permissionAtom(environmentId));
  const canPreview = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const preview = usePreviewAvailable(environmentId);
  const primary = useAtomValue(primaryEnvironmentIdAtom);
  const run = useAtomCommand(serverEnvironment.streamSetup, { reportFailure: false });
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  if (!allowed) return null;
  const canCheck =
    canPreview && (environmentId === primary || previewRuntimeFor(environmentId) !== "server");
  return (
    <StreamSetupPanel
      key={threadId}
      run={async (action) => {
        const reply = await run({ environmentId, input: { threadId, action } });
        return reply._tag === "Success" ? reply.value : null;
      }}
      readSignIn={canCheck ? () => browserSignIn(environmentId) : undefined}
      openBrowser={
        canPreview && preview
          ? async () => {
              if (readBroadcastMode()) return false;
              const reply = await openUrlInPreview({
                threadRef,
                url: "https://itch.io/dashboard",
                openPreview,
              });
              if (reply._tag === "Success") onOpenBrowser?.();
              return reply._tag === "Success";
            }
          : undefined
      }
    />
  );
}

export function StreamSetupPanel({
  run,
  readSignIn,
  openBrowser,
}: {
  run: (action: "check" | "apply") => Promise<StreamSetupResult | null>;
  readSignIn: (() => Promise<SignIn>) | undefined;
  openBrowser: (() => Promise<boolean>) | undefined;
}) {
  const masked = useBroadcastMode();
  const [busy, setBusy] = useState<"check" | "apply" | "login" | null>(null);
  const [result, setResult] = useState<{ snapshot: Snapshot; browser: SignIn } | null>(null);
  const [feedback, setFeedback] = useState("");
  const gt = useGT();

  const handle = async (action: "check" | "apply") => {
    setBusy(action);
    setFeedback("");
    try {
      const [reply, browser] = await Promise.all([
        run(action),
        action === "check" && readSignIn && !masked
          ? readSignIn()
          : masked
            ? ("masked" as const)
            : ("unavailable" as const),
      ]);
      if (!reply) {
        setResult(null);
        setFeedback(gt`Couldn’t check this thread. Please retry.`);
      } else if (reply.action === "check") {
        setResult({ snapshot: reply, browser });
      } else {
        if (reply.applied) setResult(null);
        setFeedback(
          reply.applied
            ? gt`Your next message uses the new tools. Your chat stays here.`
            : gt`The agent is busy. Try again when its work finishes.`,
        );
      }
    } catch {
      setResult(null);
      setFeedback(gt`Couldn’t check this thread. Please retry.`);
    }
    setBusy(null);
  };

  const login = async () => {
    if (readBroadcastMode() || !openBrowser) return;
    setBusy("login");
    const opened = await openBrowser().catch(() => false);
    if (!opened) setFeedback(gt`Couldn’t open the game browser.`);
    setBusy(null);
  };

  const labels = {
    available: gt`Tools listed`,
    loaded: gt`In this thread`,
    refresh: gt`Apply new tools`,
    unavailable: gt`Couldn’t verify`,
    "sign-in": gt`Check sign-in`,
    off: gt`Off`,
    custom: gt`Custom · skipped`,
    "signed-in": gt`Signed in`,
    missing: gt`Not installed`,
    masked: gt`Check off air`,
  };
  const snapshot = result?.snapshot;
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!!busy}
          onClick={() => void handle("check")}
        >
          <ListChecksIcon aria-hidden />
          {busy === "check" ? gt`Checking…` : gt`Check stream setup`}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={!!busy}
          onClick={() => void handle("apply")}
        >
          <RefreshCwIcon aria-hidden />
          <T>Apply new tools to thread</T>
        </Button>
      </div>
      {feedback && (
        <p role="status" className="text-xs">
          {feedback}
        </p>
      )}
      {snapshot && result && (
        <div className="space-y-2 rounded-xl border bg-card/40 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <strong className="truncate">{snapshot.model}</strong>
            <Button type="button" variant="ghost" size="xs" onClick={() => setResult(null)}>
              <T>Hide checks</T>
            </Button>
          </div>
          <p className="leading-relaxed text-muted-foreground">
            {snapshot.supported ? (
              <T>Discovery only. No generations or credits used. Paid access can still vary.</T>
            ) : (
              <T>Select a connected agent that supports MCP to check this game’s tools.</T>
            )}
          </p>
          <dl className="divide-y">
            {snapshot.tools.map(({ id, state }) => (
              <div key={id} className="flex flex-wrap justify-between gap-1 py-1">
                <dt>{tools.find((entry) => entry.id === id)?.name ?? id}</dt>
                <dd
                  className={
                    state === "loaded" || state === "available"
                      ? "text-build-green dark:text-build-mint"
                      : "text-muted-foreground"
                  }
                >
                  {labels[state]}
                </dd>
              </div>
            ))}
            <div className="flex flex-wrap justify-between gap-1 py-1">
              <dt>
                <T>Butler uploads</T>
              </dt>
              <dd>{labels[snapshot.butler]}</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-1 py-1">
              <dt>
                <T>itch.io · Build browser</T>
              </dt>
              <dd>{labels[masked ? "masked" : result.browser]}</dd>
            </div>
          </dl>
          <div className="flex flex-wrap items-center gap-2">
            {masked ? (
              <T>Stop sharing your screen, then turn off broadcast mode to sign in privately.</T>
            ) : (
              <>
                <span className="min-w-36 flex-1 text-muted-foreground">
                  <T>Stop screen sharing before opening itch.io.</T>
                </span>
                {openBrowser && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={!!busy}
                    onClick={() => void login()}
                  >
                    <T>Sign in off air</T>
                  </Button>
                )}
              </>
            )}
          </div>
          <details>
            <summary className="cursor-pointer py-1 font-medium">
              <T>How to verify an itch.io release</T>
            </summary>
            <ol className="list-decimal space-y-1 ps-4 text-muted-foreground">
              <li>
                <T>Uploaded · Butler sent the build to your channel.</T>
              </li>
              <li>
                <T>Processed · itch.io finished preparing that upload.</T>
              </li>
              <li>
                <T>Public version verified · a signed-out player loaded the same build.</T>
              </li>
            </ol>
          </details>
        </div>
      )}
    </section>
  );
}
