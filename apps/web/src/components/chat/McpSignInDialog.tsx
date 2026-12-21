import { buildAuthorizationRequest, buildRedirect } from "@t3tools/shared/glitchless";
import { T, useGT } from "gt-react";
import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useStableCallback } from "../../hooks/useStableCallback";
import { ensureLocalApi } from "../../localApi";
import { SignInGuide, TripoHelp } from "../game-tools/SignInGuide";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";

/** A step's outcome: the page to approve on (null: already signed in), or why it failed. */
export type McpSignInStep<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly message: string };

type SignIn =
  | { readonly phase: "starting" }
  | { readonly phase: "ready" | "finishing"; readonly url: string }
  | { readonly phase: "failed"; readonly url: string | null; readonly message: string };

/**
 * The paste-back sign-in for an MCP server: the user approves in a browser, then pastes the
 * address it lands on, which is often a localhost page on another machine. Callers decide who
 * signs in, the agent or T3.
 */
export function useMcpSignInDialog(options: {
  readonly server: string;
  readonly gameTool?: string;
  readonly start: () => Promise<McpSignInStep<string | null>>;
  readonly complete: (callbackUrl: string) => Promise<McpSignInStep<unknown>>;
}) {
  const { server } = options;
  const gt = useGT();
  const formId = useId();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [signIn, setSignIn] = useState<SignIn | null>(null);
  const [callbackUrl, setCallbackUrl] = useState("");
  // Counts attempts, so a result that lands after a close or a restart changes nothing.
  const attempt = useRef(0);

  const waiting = useRef<string | null>(null);
  const [manual, setManual] = useState(false);
  const cancelReturn = useStableCallback(() => {
    const pending = waiting.current;
    waiting.current = null;
    if (pending)
      void window.desktopBridge?.cancelProviderAuthCallback(pending).catch(() => undefined);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the local callback port when the dialog's owner unmounts
  useEffect(() => () => cancelReturn(), [cancelReturn]);
  const close = () => {
    cancelReturn();
    attempt.current += 1;
    setSignIn(null);
  };
  const done = () => {
    close();
    toastManager.add({ type: "success", title: gt`Signed in to ${{ server }}` });
  };
  const begin = async () => {
    const current = ++attempt.current;
    cancelReturn();
    setManual(false);
    setSignIn({ phase: "starting" });
    setCallbackUrl("");
    const result = await options.start();
    if (current !== attempt.current) return;
    if (!result.ok) {
      setSignIn({ phase: "failed", url: null, message: result.message });
    } else if (result.value === null) {
      done();
    } else {
      setSignIn({ phase: "ready", url: result.value });
    }
  };
  const finish = async (url: string, returned = callbackUrl) => {
    if (returned.trim().length === 0) return;
    const current = attempt.current;
    cancelReturn();
    setSignIn({ phase: "finishing", url });
    const result = await options.complete(returned.trim());
    if (current !== attempt.current) return;
    if (!result.ok) {
      const rejected = URL.canParse(returned) && new URL(returned).searchParams.has("error");
      setSignIn({ phase: "failed", url: rejected ? null : url, message: result.message });
    } else {
      done();
    }
  };
  const url = signIn !== null && signIn.phase !== "starting" ? signIn.url : null;

  const build = url === null ? null : buildAuthorizationRequest(url);
  const buildFlow = !!build;
  const automaticReturn =
    buildFlow &&
    !!(
      window.desktopBridge?.receiveProviderAuthCallback ||
      (window.location.origin === new URL(buildRedirect).origin &&
        typeof BroadcastChannel === "function")
    );
  const openPage = async (address: string) => {
    const native = window.desktopBridge?.receiveProviderAuthCallback;
    if (!native || manual || !buildAuthorizationRequest(address) || waiting.current === address) {
      await ensureLocalApi().shell.openExternal(address);
      return;
    }
    const current = attempt.current;
    waiting.current = address;
    const returned = await native(address).catch(() => null);
    if (current !== attempt.current || waiting.current !== address) return;
    waiting.current = null;
    if (returned === null) {
      setManual(true);
      return;
    }
    await finish(address, returned);
  };
  const receive = useEffectEvent((address: string) => {
    if (signIn?.phase === "ready") void finish(signIn.url, address);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the local OAuth page sends the return address to its originating sign-in
  useEffect(() => {
    if (!buildFlow || !url || signIn?.phase !== "ready" || typeof BroadcastChannel !== "function")
      return;
    const state = new URL(url).searchParams.get("state");
    if (!state || window.location.origin !== new URL(buildRedirect).origin) return;
    const channel = new BroadcastChannel("glitchless-oauth-" + state);
    channel.onmessage = (event) => {
      if (typeof event.data !== "string" || !URL.canParse(event.data)) return;
      const callback = new URL(event.data);
      if (
        callback.origin + callback.pathname !== buildRedirect ||
        callback.searchParams.get("state") !== state
      )
        return;
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel has one argument and is already restricted to this origin.
      channel.postMessage("received");
      channel.close();
      receive(event.data);
    };
    return () => channel.close();
  }, [buildFlow, url, signIn?.phase]);

  const dialog = (
    <Dialog
      open={signIn !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{gt`Sign in to ${{ server }}`}</DialogTitle>
          <DialogDescription>
            {signIn?.phase === "starting" ? (
              <T>Checking the provider’s sign-in settings…</T>
            ) : automaticReturn && !manual ? (
              <T>
                Review access for Glitchless Build in your browser. The result returns here
                automatically.
              </T>
            ) : (
              <T>
                Approve access in your browser. Copy the final page’s address and paste it here,
                even if the page doesn’t load.
              </T>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {url === null && signIn?.phase === "failed" && options.gameTool === "tripo" ? (
            <TripoHelp />
          ) : null}
          {url !== null ? (
            <form
              id={formId}
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                void finish(url);
              }}
            >
              {build ? <SignInGuide provider={build.provider} /> : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={build ? "default" : "outline"}
                  size="sm"
                  disabled={signIn?.phase === "finishing"}
                  onClick={() => void openPage(url)}
                >
                  <ExternalLinkIcon aria-hidden />
                  <T>Open sign-in page</T>
                </Button>
                <Button variant="ghost" size="sm" onClick={() => copyToClipboard(url)}>
                  {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
                  <T>Copy link</T>
                </Button>
              </div>
              {manual ? (
                <p role="alert" className="text-sm text-muted-foreground">
                  <T>
                    Automatic return is unavailable. Open the sign-in page again, then paste the
                    return address below.
                  </T>
                </p>
              ) : null}
              {automaticReturn && !manual ? (
                <details className="min-w-0 text-sm">
                  <summary className="cursor-pointer text-muted-foreground">
                    <T>Didn’t return automatically?</T>
                  </summary>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                    <T>
                      Paste the final address starting with 127.0.0.1 here. Never share it in chat.
                    </T>
                  </p>
                  <Input
                    className="mt-2"
                    aria-label={gt`Return address`}
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={callbackUrl}
                    maxLength={16_384}
                    disabled={signIn?.phase === "finishing"}
                    onChange={(event) => setCallbackUrl(event.target.value)}
                  />
                </details>
              ) : (
                <label className="grid gap-1.5 text-sm">
                  <T>Address of the page your browser opened</T>
                  <Input
                    // Browsers can hide `http://`, which the environment adds back.
                    inputMode="url"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={callbackUrl}
                    maxLength={16_384}
                    disabled={signIn?.phase === "finishing"}
                    onChange={(event) => setCallbackUrl(event.target.value)}
                  />
                </label>
              )}
            </form>
          ) : null}
          {signIn?.phase === "failed" ? (
            <p role="alert" className="mt-3 text-sm text-destructive-foreground">
              {signIn.message}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={close}>
            <T>Cancel</T>
          </Button>
          {url === null && signIn?.phase === "failed" ? (
            <Button onClick={() => void begin()}>
              <T>Try again</T>
            </Button>
          ) : automaticReturn && !manual && !callbackUrl && signIn?.phase !== "finishing" ? null : (
            <Button
              type="submit"
              form={formId}
              disabled={
                url === null || signIn?.phase === "finishing" || callbackUrl.trim().length === 0
              }
            >
              <T>Finish sign-in</T>
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );

  return { begin, dialog };
}
