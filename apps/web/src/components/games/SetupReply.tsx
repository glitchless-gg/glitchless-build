import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { productionTools } from "@t3tools/shared/glitchlessCrew";
import { T, useGT } from "gt-react";
import { BotIcon, PlugIcon, RefreshCwIcon } from "lucide-react";
import { use, useState } from "react";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { requestedProviders } from "../game-tools/connections";
import { GameTools } from "../game-tools/GameTools";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { GameContext } from "./gameContext";
import { useGameActions } from "./GameRail";
import type { SetupPanel } from "./gameReply";
import { GameSpending } from "./GameSpending";

type Props = {
  kind: SetupPanel;
  text: string;
  latest: boolean;
  /** The same reply already offers its missing tools. */
  connecting: boolean;
};

/** The setting Glitchy needs, beside the message that asks for it. */
export function SetupReply(props: Props) {
  const game = use(GameContext)?.game;
  if (!game) return null;
  return props.kind === "agents" ? <AgentsButton /> : <ToolReply {...props} game={game} />;
}

function ToolReply({ kind, text, latest, connecting, game }: Props & { game: EnvironmentProject }) {
  const [open, setOpen] = useState(false);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(game.environmentId));
  if (!settings) return null;
  const named = requestedProviders(text).filter(({ id }) => id !== "glitchless");
  const connected: readonly string[] = productionTools(settings);
  // A limit only means something once the service it covers is connected.
  const limits =
    kind === "spending" &&
    (named.length > 0 ? named.some(({ name }) => connected.includes(name)) : connected.length > 0);
  if (kind === "spending" && !limits && connecting) return null;
  if (!latest && !open)
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="justify-self-start"
        onClick={() => setOpen(true)}
      >
        {limits ? <T>View paid tools</T> : <T>View game tools</T>}
      </Button>
    );
  if (limits)
    return (
      <div data-game-reply="spending">
        <GameSpending game={game} asked={named.map(({ id }) => id)}>
          {(limits) => <GoAhead limits={limits} />}
        </GameSpending>
      </div>
    );
  return <ConnectTools named={named} />;
}

function GoAhead({ limits }: { limits: string }) {
  const context = use(GameContext);
  const gt = useGT();
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  // The running turn read the old limits, so the message carries the new ones.
  const message = gt`I approve this spending for this game, up to these limits. ${{ limits }}. Go ahead.`;
  const send = async () => {
    setBusy(true);
    const ok = context?.onSendFeedback
      ? await context.onSendFeedback(message).then(
          () => true,
          () => false,
        )
      : context?.onDraft?.(message) === true;
    if (ok) setSent(true);
    else
      toastManager.add({
        type: "info",
        title: gt`The message box is busy. Try again when it’s ready.`,
      });
    setBusy(false);
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <p role="status">
        <T>Saved for every chat in this game.</T>
      </p>
      {!sent && (context?.onSendFeedback || context?.onDraft) && (
        <Button type="button" size="sm" disabled={busy} onClick={() => void send()}>
          <T>Tell Glitchy to go ahead</T>
        </Button>
      )}
    </div>
  );
}

function ConnectTools({ named }: { named: ReturnType<typeof requestedProviders> }) {
  const context = use(GameContext);
  const { tools, dialog } = useGameActions();
  if (!context) return null;
  return (
    <section data-game-reply="tools" className="min-w-0 space-y-2 text-sm">
      {named.length > 0 && <GameTools environmentId={context.game.environmentId} only={named} />}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={tools.run}>
          <PlugIcon aria-hidden />
          <T>Game tools</T>
        </Button>
        {context.threadRef && <ApplyTools threadRef={context.threadRef} />}
      </div>
      {dialog}
    </section>
  );
}

function ApplyTools({ threadRef: { environmentId, threadId } }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const allowed = useAtomValue(serverEnvironment.streamSetup.permissionAtom(environmentId));
  const run = useAtomCommand(serverEnvironment.streamSetup, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  if (!allowed) return null;
  const apply = async () => {
    setBusy(true);
    const reply = await run({ environmentId, input: { threadId, action: "apply" } });
    setBusy(false);
    setFeedback(
      reply._tag === "Failure" || reply.value.action !== "apply"
        ? gt`Couldn’t check this thread. Please retry.`
        : reply.value.applied
          ? gt`Your next message uses the new tools. Your chat stays here.`
          : gt`The agent is busy. Try again when its work finishes.`,
    );
  };
  return (
    <>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void apply()}>
        <RefreshCwIcon aria-hidden />
        <T>Apply new tools to thread</T>
      </Button>
      {feedback && (
        <p role="status" className="basis-full text-xs">
          {feedback}
        </p>
      )}
    </>
  );
}

function AgentsButton() {
  const context = use(GameContext);
  if (!context?.onSettings) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="justify-self-start"
      onClick={() => context.onSettings?.("/settings/providers")}
    >
      <BotIcon aria-hidden />
      <T>Open AI agents</T>
    </Button>
  );
}
