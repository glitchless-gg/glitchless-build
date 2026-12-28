import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type GameFriendsAction,
  GameFriendsError,
  type GameFriendsJob,
  type GameFriendsSetup,
  type ProjectId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg, T, useGT, Var } from "gt-react";
import { CheckIcon, CircleAlertIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useBroadcastMode } from "../../broadcast/broadcastMode";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { DeviceCode } from "../settings/SourceControlAppSignInSettings";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

const isFriendsError = Schema.is(GameFriendsError);
const SIGN_UP = "https://github.com/signup?return_to=https%3A%2F%2Fgithub.com%2Flogin%2Fdevice";

/** What the server says a failed request was about, in words made for the player. */
export function friendsFailure(result: Parameters<typeof squashAtomCommandFailure>[0]) {
  const error = squashAtomCommandFailure(result);
  return isFriendsError(error) ? error.message : undefined;
}

/** Follows sharing for one game, or joining when there is no game yet. */
export function useFriends(
  environmentId: EnvironmentId,
  projectId: ProjectId | undefined,
  enabled: boolean,
) {
  const gt = useGT();
  const { data } = useEnvironmentQuery(
    enabled
      ? projectEnvironment.friends({
          environmentId,
          input: projectId === undefined ? {} : { projectId },
        })
      : null,
  );
  const send = useAtomCommand(projectEnvironment.friendsAct, { reportFailure: false });
  const [pending, setPending] = useState<GameFriendsAction["type"] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const act = async (action: GameFriendsAction): Promise<boolean> => {
    setPending(action.type);
    setProblem(null);
    const result = await send({ environmentId, input: action });
    setPending(null);
    if (result._tag === "Success") return true;
    setProblem(friendsFailure(result) ?? gt`That didn’t work. Try again.`);
    return false;
  };
  return { data, act, pending, problem };
}
export type Friends = ReturnType<typeof useFriends>;

export function Problem({ children }: { readonly children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 font-medium">
      <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  );
}

export function CopyButton({ text, label }: { readonly text: string; readonly label: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({ timeout: 1500 });
  return (
    <Button size="sm" variant="outline" onClick={() => copyToClipboard(text, undefined)}>
      {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      {isCopied ? gt`Copied` : label}
    </Button>
  );
}

/** Everything between a person and GitHub, one button at a time. */
export function FriendSetup({
  setup,
  friends,
}: {
  readonly setup: Exclude<GameFriendsSetup, { type: "ready" }>;
  readonly friends: Friends;
}) {
  const { act, pending } = friends;
  switch (setup.type) {
    case "checking":
    case "preparing":
      return (
        <p role="status" className="flex items-center gap-2 text-muted-foreground">
          <Spinner />
          {setup.type === "checking" ? (
            <T>Checking this computer…</T>
          ) : (
            <T>Getting your code from GitHub…</T>
          )}
        </p>
      );
    case "needs-git":
      return (
        <div className="space-y-3">
          <p className="font-medium">
            <T>One free tool is missing</T>
          </p>
          <p className="text-muted-foreground">
            {setup.install ? (
              <T>It’s called Git, and it sends your game safely. Build can set it up for you.</T>
            ) : (
              <T>Install Git from your system’s app store, then come back here.</T>
            )}
          </p>
          {setup.install ? (
            <Button disabled={pending !== null} onClick={() => void act({ type: "install-git" })}>
              <T>Set it up for me</T>
            </Button>
          ) : (
            <Button
              variant="outline"
              disabled={pending !== null}
              onClick={() => void act({ type: "refresh" })}
            >
              <T>Check again</T>
            </Button>
          )}
        </div>
      );
    case "installing-git":
      return (
        <div className="space-y-2">
          <p role="status" className="flex items-center gap-2 font-medium">
            <Spinner />
            <T>Setting up Git…</T>
          </p>
          <p className="text-muted-foreground">
            <T>
              If a window asks, choose Install. This page moves on by itself when it’s done, even if
              that takes a few minutes.
            </T>
          </p>
        </div>
      );
    case "signed-out":
      return (
        <div className="space-y-3">
          <p className="font-medium">
            <T>Connect GitHub once and you’re set</T>
          </p>
          <p className="text-muted-foreground">
            <T>
              GitHub is a free website that passes your game between you and your friends. Build
              makes a private place for the game there, so you never have to set anything up.
            </T>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={pending !== null} onClick={() => void act({ type: "sign-in" })}>
              <T>Connect GitHub</T>
            </Button>
          </div>
        </div>
      );
    case "code":
      return <SignInCode code={setup.code} url={setup.url} friends={friends} />;
    case "failed":
      return (
        <div className="space-y-3">
          <Problem>{setup.message}</Problem>
          <Button
            disabled={pending !== null}
            onClick={() =>
              void act({
                type:
                  setup.reason === "no_git"
                    ? "install-git"
                    : setup.reason === "offline"
                      ? "refresh"
                      : "sign-in",
              })
            }
          >
            <T>Try again</T>
          </Button>
        </div>
      );
  }
}

function SignInCode({
  code,
  url,
  friends,
}: {
  readonly code: string;
  readonly url: string;
  readonly friends: Friends;
}) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    timeout: 1500,
    target: {
      target: "sign-in code",
      unavailableMessage: msg("Clipboard API is unavailable while copying sign-in code."),
      failureMessage: msg("Failed to copy sign-in code to the clipboard."),
    },
  });
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <DeviceCode code={code} />
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Copy code`}
          onClick={() => copyToClipboard(code, undefined)}
        >
          {isCopied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
        </Button>
      </div>
      <ol className="list-decimal space-y-1 ps-5">
        <li>
          <T>Press the button. It copies the code and opens GitHub.</T>
        </li>
        <li>
          <T>Sign in, then paste the code.</T>
        </li>
        <li>
          <T>Press Authorize, then come back here.</T>
        </li>
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          render={<a href={url} target="_blank" rel="noreferrer noopener" />}
          onClick={() => copyToClipboard(code, undefined)}
        >
          <T>Copy code & open GitHub</T>
          <ExternalLinkIcon aria-hidden className="size-3.5" />
        </Button>
        <Button
          variant="outline"
          render={<a href={SIGN_UP} target="_blank" rel="noreferrer noopener" />}
          onClick={() => copyToClipboard(code, undefined)}
        >
          <T>I don’t have an account</T>
        </Button>
        <Button variant="ghost" onClick={() => void friends.act({ type: "cancel-sign-in" })}>
          <T>Cancel</T>
        </Button>
      </div>
      <p className="text-muted-foreground">
        <T>
          New account? Any name works, and there’s nothing to make or change on GitHub. If you end
          up on another page, press the first button again.
        </T>
      </p>
    </div>
  );
}

export function ConnectedAs({
  login,
  friends,
  children,
}: {
  readonly login: string;
  readonly friends: Friends;
  readonly children?: ReactNode;
}) {
  const broadcast = useBroadcastMode();
  return (
    <div className="-ms-2 flex flex-wrap items-center text-xs text-muted-foreground">
      <span className="ps-2">
        {broadcast ? (
          <T>Connected to GitHub</T>
        ) : (
          <T>
            Connected to GitHub as <Var>{login}</Var>
          </T>
        )}
      </span>
      <Button size="xs" variant="ghost" onClick={() => void friends.act({ type: "sign-in" })}>
        <T>Use another account</T>
      </Button>
      {children}
    </div>
  );
}

export function Working({
  progress,
}: {
  readonly progress: Extract<GameFriendsJob["progress"], { type: "working" }>;
}) {
  const gt = useGT();
  const { step, percent } = progress;
  const label = {
    checking: gt`Checking what changed…`,
    saving: gt`Getting your files ready…`,
    uploading: gt`Sending…`,
    downloading: gt`Downloading…`,
    placing: gt`Putting files in place…`,
  }[step];
  return (
    <div className="space-y-2 tabular-nums" role="status">
      <p className="font-medium">{percent === null ? label : gt`${{ label }} ${{ percent }}%`}</p>
      <div
        role="progressbar"
        aria-label={label}
        {...(percent === null ? {} : { "aria-valuenow": percent })}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${percent ?? 0}%` }} />
      </div>
      <p className="text-muted-foreground">
        <T>You can close this. It keeps going.</T>
      </p>
    </div>
  );
}
