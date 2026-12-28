import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { Gamepad2Icon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { useBroadcastMode } from "../../broadcast/broadcastMode";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { waitForProject } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import {
  ConnectedAs,
  CopyButton,
  type Friends,
  FriendSetup,
  Problem,
  useFriends,
  Working,
} from "./FriendSetup";
import { useJoinGameStore } from "./joinGameStore";

export function JoinGameDialogHost() {
  const on = useJoinGameStore((state) => state.on);
  // Kept through the closing animation.
  const [last, setLast] = useState(on);
  if (on !== null && on !== last) setLast(on);
  const act = useAtomCommand(projectEnvironment.friendsAct, { reportFailure: false });
  const close = () => useJoinGameStore.setState({ on: null });
  return (
    <Dialog
      open={on !== null}
      onOpenChange={(open) => !open && close()}
      // Clears a result that was seen, so the next friend's game starts clean.
      onOpenChangeComplete={(open) => {
        if (!open && last !== null) void act({ environmentId: last, input: { type: "seen" } });
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Join a friend’s game</T>
          </DialogTitle>
          <DialogDescription>
            <T>You each get your own copy, and send changes when you’re ready.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4 text-sm" aria-live="polite">
            {last !== null && <JoinGame environmentId={last} close={close} />}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function JoinGame({
  environmentId,
  close,
}: {
  readonly environmentId: EnvironmentId;
  readonly close: () => void;
}) {
  const friends = useFriends(environmentId, undefined, true);
  const { data, problem } = friends;
  const progress = data?.job?.progress;
  if (!data) return <FriendSetup setup={{ type: "checking" }} friends={friends} />;
  if (progress?.type === "working") return <Working progress={progress} />;
  if (progress?.type === "done")
    return <Joined environmentId={environmentId} projectId={progress.projectId} close={close} />;
  if (data.setup.type !== "ready") return <FriendSetup setup={data.setup} friends={friends} />;
  return (
    <>
      {progress?.type === "failed" && <Problem>{progress.message}</Problem>}
      {problem && <Problem>{problem}</Problem>}
      <Offers
        key={data.setup.login}
        environmentId={environmentId}
        login={data.setup.login}
        friends={friends}
      />
    </>
  );
}

function Offers({
  environmentId,
  login,
  friends,
}: {
  readonly environmentId: EnvironmentId;
  readonly login: string;
  readonly friends: Friends;
}) {
  const gt = useGT();
  const broadcast = useBroadcastMode();
  const {
    data: offers,
    error: problem,
    isPending: looking,
    refresh: look,
  } = useEnvironmentQuery(projectEnvironment.friendsOffers({ environmentId, input: {} }));
  return (
    <>
      {offers !== null && offers.length > 0 && (
        <>
          <ul className="space-y-2">
            {offers.map((offer) => (
              <li
                key={offer.repository}
                className="flex items-center gap-3 rounded-lg border px-3 py-2"
              >
                <Gamepad2Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 grow">
                  <span className="block font-medium wrap-anywhere">{offer.title}</span>
                  {!broadcast && (
                    <span className="block text-xs text-muted-foreground wrap-anywhere">
                      {offer.from === login
                        ? gt`Shared by you`
                        : gt`From ${{ friend: offer.from }}`}
                    </span>
                  )}
                </span>
                <Button
                  size="sm"
                  disabled={friends.pending !== null}
                  aria-label={gt`Join ${{ game: offer.title }}`}
                  onClick={() =>
                    void friends.act({
                      type: "join",
                      repository: offer.repository,
                      title: offer.title,
                      invitation: offer.invitation,
                    })
                  }
                >
                  <T>Join</T>
                </Button>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">
            <T>
              Playing a friend’s game runs their code on this computer, so only join people you
              trust.
            </T>
          </p>
        </>
      )}
      {offers === null && looking && (
        <p role="status" className="flex items-center gap-2 text-muted-foreground">
          <Spinner />
          <T>Looking for invites…</T>
        </p>
      )}
      {problem && <Problem>{problem}</Problem>}
      {offers !== null && (
        <div className="space-y-2">
          <p className="font-medium">
            {offers.length === 0 ? (
              <T>No invites yet. Send your friend your GitHub name:</T>
            ) : (
              <T>Waiting for another game? Send your friend your GitHub name:</T>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code
              data-broadcast-secret
              className="rounded-md border bg-muted px-2 py-1 font-mono select-all"
            >
              {login}
            </code>
            <CopyButton text={login} label={gt`Copy`} />
            <Button size="sm" variant="outline" disabled={looking} onClick={look}>
              {looking ? <Spinner /> : <RefreshCwIcon aria-hidden />}
              <T>Check again</T>
            </Button>
          </div>
        </div>
      )}
      <ConnectedAs login={login} friends={friends} />
    </>
  );
}

function Joined({
  environmentId,
  projectId,
  close,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly close: () => void;
}) {
  const gt = useGT();
  const startThread = useNewThreadHandler();
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const open = () => {
    const ref = scopeProjectRef(environmentId, projectId);
    setOpening(true);
    setProblem(null);
    void waitForProject(ref)
      .then(() => startThread(ref))
      .then(close, () => setProblem(gt`The game is still being added. Try again in a moment.`))
      .then(() => setOpening(false));
  };
  return (
    <>
      <p role="status" className="font-medium">
        <T>You’re in! The game is on this computer.</T>
      </p>
      <p className="text-muted-foreground">
        <T>
          Press Friends in the game panel to send your changes or get theirs. Nothing is sent until
          you do.
        </T>
      </p>
      {problem && <Problem>{problem}</Problem>}
      <Button disabled={opening} onClick={open}>
        <T>Open game</T>
      </Button>
    </>
  );
}
