import { useAtomValue } from "@effect/atom-react";
import { DevinCloudRequest } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { use, useState } from "react";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { Button } from "../ui/button";
import { DevinError } from "./DevinAccount";
import { registerDevinApproval } from "./devinChatApproval";
import type { DevinCloud } from "./devinCloudStore";
import { devinChatTarget } from "./devinGame";
import { GameContext } from "./gameContext";
import { useDevinPreview } from "./useDevinPreview";

const valid = Schema.is(DevinCloudRequest);
const phrase = "I approve 5 ACUs";

export function DevinChatStart({
  cloud,
  game,
  proposal,
  question,
  task,
}: {
  cloud: DevinCloud;
  game: string;
  proposal: string;
  question: string;
  task: string;
}) {
  const gt = useGT();
  const context = use(GameContext);
  const localId = useAtomValue(localEnvironmentIdAtom);
  const [failed, setFailed] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const { state } = cloud;
  const target =
    context && !context.leadBusy && localId === context.game.environmentId
      ? devinChatTarget(context.playableBuilds ?? [], question, task)
      : undefined;
  const { files, checking } = useDevinPreview(
    game,
    state?.orgId,
    target && context
      ? {
          environmentId: context.game.environmentId,
          workspaceRoot: context.game.workspaceRoot,
          entry: target.path,
        }
      : undefined,
  );
  if (!context || !target || !state?.orgId) return null;
  if (cloud.pending === "start" && cloud.game === game) return <p role="status">{gt`Starting…`}</p>;
  if (failed) return cloud.game === game && cloud.error ? <DevinError cloud={cloud} /> : null;
  if (checking) return <p role="status" className="text-sm">{gt`Checking files…`}</p>;
  if (!files) return null;
  const alongside = state.sessions.filter((s) => s.game === game).map((s) => s.sessionId);
  const request = {
    type: "start",
    fromChat: true,
    proposal,
    orgId: state.orgId,
    game,
    selection: files.selection,
    prompt: task,
    maxAcu: 5,
    ...(alongside.length && { alongside }),
  } as const;
  if (!valid(request)) return null;
  const start = () => {
    void cloud.run(request).then((sent) => {
      if (!sent) setFailed(true);
    });
  };
  return (
    <div className="grid min-w-0 gap-2 rounded-xl border bg-card/50 p-3 text-sm">
      <p className="font-medium wrap-anywhere">{target.name}</p>
      <p className="text-muted-foreground">{gt`Send this task and the game files to one Devin machine. Limit 5 ACUs.`}</p>
      <details
        className="text-xs text-muted-foreground"
        onToggle={(event) => setShowFiles(event.currentTarget.open)}
      >
        <summary className="cursor-pointer wrap-anywhere">
          {gt`Review files (${{ count: files.files.length }})`}
          <span className="ms-2">{gt`${{ size: (files.bytes / 1048576).toFixed(1) }} MiB · ${{ skipped: files.skipped }} skipped`}</span>
        </summary>
        {showFiles && (
          <ul className="mt-2 max-h-36 overflow-y-auto rounded-md bg-background p-2 font-mono">
            {files.files.map((name) => (
              <li key={name} className="break-all">
                {name}
              </li>
            ))}
          </ul>
        )}
      </details>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          ref={(button) => (button ? registerDevinApproval(context, { button, start }) : undefined)}
          data-glitchless-devin="approve"
          disabled={!!cloud.pending}
          onClick={start}
        >
          {gt`Approve 5 ACUs and start`}
        </Button>
        <span className="text-xs text-muted-foreground">{gt`Or send “${{ phrase }}” in chat.`}</span>
      </div>
    </div>
  );
}
