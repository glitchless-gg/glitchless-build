import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { isManagedSettingPath } from "@t3tools/contracts";
import type {
  GameDirection,
  GameHistoryRequest,
  GameHistoryResponse,
  ModelSelection,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { HistoryIcon, LoaderCircleIcon, SendIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useBroadcastMode } from "~/broadcast/broadcastMode";
import { useManagedPolicy } from "~/state/managedPolicy";
import { useMounted, useUnsent } from "~/unsentDraft";
import { gameHistory } from "../../state/agentSessions";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { toastManager } from "../ui/toast";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { GameDesignPage } from "./GameDesignPage";
import { GameFeedbackField } from "./GameReview";

type Options = {
  game: Pick<EnvironmentProject, "id" | "title" | "workspaceRoot" | "environmentId">;
  revision: number;
  writer: ModelSelection | undefined;
  onSave: (draft: GameDirection) => Promise<boolean>;
};
type ReviewProps = Options & {
  request: (input: GameHistoryRequest) => Promise<GameHistoryResponse>;
};

function useHistoryRequest({ environmentId }: Options["game"]): ReviewProps["request"] | undefined {
  const permitted = useAtomValue(gameHistory.permissionAtom(environmentId));
  const policy = useManagedPolicy(environmentId);
  const send = useAtomCommand(gameHistory, { reportFailure: false });
  if (!permitted || isManagedSettingPath(policy, "projectSettingsOverrides")) return;
  return async (input) => {
    const result = await send({ environmentId, input });
    return result._tag === "Success" ? result.value : { type: "failed" };
  };
}

export function EarlierChats(props: Options) {
  const request = useHistoryRequest(props.game);
  const broadcast = useBroadcastMode();
  return request && !broadcast ? <HistoryDialog {...props} request={request} /> : null;
}

export function DesignFeedback(props: Omit<Options, "onSave"> & { visible: boolean }) {
  const request = useHistoryRequest(props.game);
  return request ? <DesignChat {...props} request={request} /> : null;
}

export function DesignChat({
  game,
  writer,
  revision,
  visible,
  request,
}: Omit<ReviewProps, "onSave"> & { visible: boolean }) {
  const gt = useGT();
  const field = useRef<HTMLTextAreaElement>(null);
  // Closing the board keeps an unsent note.
  const [note, setNote] = useUnsent(JSON.stringify(["design", game.environmentId, game.id]), "");
  const mounted = useMounted();
  const [pending, setPending] = useState(false);
  // Keep a short conversation only while this board is open. The next edit
  // uses the saved page, never an imported transcript or another thread.
  const [replies, setReplies] = useState<{ base: number; message: string; summary: string }[]>([]);
  const [error, setError] = useState<string>();
  if (!visible) return null;
  const label = gt`Update design`;
  const message = note.trim();
  const retry = gt`Couldn’t update the design. Your note is here to try again.`;
  const fail = (title: string) => {
    if (mounted.current) setError(title);
    else toastManager.add({ type: "error", title });
  };
  const submit = async () => {
    if (!message || pending || !writer) return;
    setPending(true);
    setError(undefined);
    try {
      const result = await request({
        action: "revise",
        projectId: game.id,
        base: revision,
        writer,
        message,
      });
      if (result.type === "updated") {
        setReplies((previous) =>
          [{ base: revision, message, summary: result.summary }, ...previous].slice(0, 5),
        );
        setNote("");
      } else if (result.type === "changed") {
        fail(gt`The board changed. Review the latest update and try again.`);
      } else if (result.type === "unavailable") {
        fail(gt`Check your Writer connection and Game Historian skill.`);
      } else fail(retry);
    } catch {
      fail(retry);
    }
    setPending(false);
  };
  return (
    <div className="shrink-0 space-y-2 border-t px-3 py-3 sm:px-6">
      {(replies.length > 0 || error) && (
        <div className="flex min-w-0 items-start gap-2 text-sm">
          <div
            role="log"
            aria-label={gt`Design feedback`}
            className="flex max-h-28 min-w-0 flex-1 flex-col-reverse gap-2 overflow-y-auto wrap-anywhere"
          >
            {error && <p>{error}</p>}
            {replies.map((reply) => (
              <div key={reply.base} className="shrink-0">
                <p className="text-muted-foreground">{reply.message}</p>
                <p>
                  <strong className="text-primary">
                    <T>Game Historian</T>
                  </strong>{" "}
                  · {reply.summary}
                </p>
              </div>
            ))}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={gt`Dismiss`}
            onClick={() => {
              setReplies([]);
              setError(undefined);
            }}
          >
            <XIcon />
          </Button>
        </div>
      )}
      {!writer ? (
        <p className="text-sm text-muted-foreground">
          {gt`Check your Writer connection and Game Historian skill.`}
        </p>
      ) : pending ? (
        <div role="status" className="flex h-9 items-center gap-2 text-sm">
          <LoaderCircleIcon className="size-4 shrink-0 animate-spin text-primary" />
          <span className="shrink-0">
            <T>Updating design…</T>
          </span>
          <span className="truncate text-muted-foreground">{message}</span>
        </div>
      ) : (
        <GameFeedbackField
          environmentId={game.environmentId}
          destination="design"
          field={field}
          label={gt`Design feedback`}
          placeholder={gt`What should change on this board?`}
          value={note}
          offerVoiceSetup
          onChange={setNote}
        >
          {(controls, recording) => (
            <form
              className="flex min-w-0 items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!recording) void submit();
              }}
            >
              {controls}
              <Button type="submit" aria-label={label} disabled={!message || recording}>
                <SendIcon />
                <span className="hidden sm:inline">{label}</span>
              </Button>
            </form>
          )}
        </GameFeedbackField>
      )}
    </div>
  );
}

export function HistoryDialog(props: ReviewProps) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button type="button" size="sm" variant="outline" />}>
        <HistoryIcon />
        <T>Earlier chats</T>
      </DialogTrigger>
      {open && <Review {...props} close={() => setOpen(false)} />}
    </Dialog>
  );
}

function Review({
  game,
  writer,
  revision,
  request,
  onSave,
  close,
}: ReviewProps & { close: () => void }) {
  const gt = useGT();
  const [base] = useState(revision);
  const [local, setLocal] = useState(false);
  const [scan, setScan] = useState<Extract<GameHistoryResponse, { type: "notes" }>>();
  const [ids, select] = useState<readonly string[]>([]);
  const [draft, setDraft] = useState<GameDirection>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const stale = revision !== base;
  const retry = gt`Couldn't recover this design. Try again.`;
  const changed = gt`The design changed or the preview expired. Reopen Earlier chats.`;
  const run = async () => {
    if (!writer || busy || stale) return;
    setBusy(true);
    setError(undefined);
    try {
      if (draft) {
        if (await onSave(draft)) close();
        else setError(changed);
      } else {
        const result = await request(
          scan && scan.notes.length
            ? { action: "draft", projectId: game.id, base, writer, ids }
            : { action: "scan", projectId: game.id, includeLocal: local },
        );
        switch (result.type) {
          case "notes":
            setScan(result);
            select(result.notes.map((n) => n.id));
            break;
          case "draft":
            setDraft(result.direction);
            break;
          case "unavailable":
            setError(gt`Check your Writer connection and Game Historian skill.`);
            break;
          case "changed":
            setError(changed);
            break;
          case "failed":
            setError(retry);
            break;
        }
      }
    } catch {
      setError(retry);
    }
    setBusy(false);
  };
  const reviewing = !!scan?.notes.length;
  return (
    <DialogPopup className="max-w-2xl" initialFocus={false}>
      <DialogHeader>
        <DialogTitle>
          {draft ? (
            <T>Review game design</T>
          ) : reviewing ? (
            <T>Choose excerpts</T>
          ) : (
            <T>Recover game design</T>
          )}
        </DialogTitle>
        <div className="truncate text-sm font-medium text-muted-foreground">{game.title}</div>
      </DialogHeader>
      <DialogPanel
        key={draft ? "draft" : reviewing ? "notes" : "sources"}
        className="min-w-0 [overflow-wrap:anywhere]"
      >
        {!writer ? (
          <p>
            <T>Connect a Writer to recover your game design.</T>
          </p>
        ) : draft ? (
          <>
            <p className="whitespace-pre-line">{draft.current}</p>
            {draft.quest && (
              <div className="rounded-lg border bg-muted/40 p-3">
                <strong className="text-primary">{draft.quest.phase}</strong>
                <p>{draft.quest.objective}</p>
              </div>
            )}
            {draft.storyboard && (
              <GameDesignPage
                environmentId={game.environmentId}
                cwd={game.workspaceRoot}
                threadId={null}
                revision={null}
                expanded={false}
                page={draft.storyboard}
                verified={[]}
                visuals={[]}
              />
            )}
            <p className="text-muted-foreground">
              <T>This updates Game design and the quest log. Your game files stay untouched.</T>
            </p>
          </>
        ) : reviewing ? (
          <>
            <p>
              <T>
                Only selected excerpts and your current design go to{" "}
                <strong>
                  <Var>{writer.model}</Var>
                </strong>
                . This uses model quota.
              </T>
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span role="status" className="text-sm tabular-nums">
                {gt`${{ selected: ids.length }} of ${{ total: scan.notes.length }} selected`}
              </span>
              <Button
                type="button"
                size="sm-touch"
                variant="link"
                disabled={busy}
                onClick={() => select(ids.length ? [] : scan.notes.map((n) => n.id))}
              >
                <span className="text-primary">
                  {ids.length ? <T>Clear selection</T> : <T>Select all</T>}
                </span>
              </Button>
            </div>
            <div className="divide-y rounded-xl border">
              {scan.notes.map((note) => (
                <label
                  key={note.id}
                  className="flex cursor-pointer items-start gap-3 p-3 hover:bg-muted/30"
                >
                  <Checkbox
                    className="mt-1"
                    disabled={busy}
                    checked={ids.includes(note.id)}
                    onCheckedChange={(checked) =>
                      select((old) =>
                        checked ? [...old, note.id] : old.filter((id) => id !== note.id),
                      )
                    }
                  />
                  <span className="grid min-w-0 gap-1">
                    <span className="text-xs text-muted-foreground">
                      <time dateTime={note.day}>{note.day}</time> · {note.source}
                    </span>
                    <span>{note.text}</span>
                  </span>
                </label>
              ))}
            </div>
          </>
        ) : (
          <>
            <p>
              <T>
                Find decisions in this game's Build chats, including archived threads. Review the
                excerpts before anything goes to your Writer.
              </T>
            </p>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border bg-muted/30 p-3">
              <Checkbox
                className="mt-1"
                checked={local}
                disabled={busy}
                onCheckedChange={(checked) => {
                  setLocal(checked === true);
                  setScan(undefined);
                }}
              />
              <span>
                <T>Include local Codex and Claude Code chats from this exact folder</T>
              </span>
            </label>
            {scan && (
              <p role="status">
                <T>No matching creator messages found.</T>
              </p>
            )}
          </>
        )}
        {!draft && scan?.partial && (
          <p className="text-xs text-muted-foreground">
            <T>Showing a sample. Some history was skipped.</T>
          </p>
        )}
      </DialogPanel>
      {(stale || error) && (
        <p role="alert" className="px-6 text-sm text-destructive">
          {stale ? changed : error}
        </p>
      )}
      <DialogFooter className="flex-wrap">
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            if (busy || stale || !reviewing) close();
            else if (draft) setDraft(undefined);
            else {
              setScan(undefined);
              setError(undefined);
            }
          }}
        >
          {!busy && !stale && reviewing ? <T>Back</T> : <T>Cancel</T>}
        </Button>
        {writer && (
          <Button
            type="button"
            disabled={busy || stale || (reviewing && !ids.length)}
            onClick={run}
          >
            {busy && <LoaderCircleIcon className="animate-spin" />}
            {draft ? (
              <T>Use this design</T>
            ) : reviewing ? (
              busy ? (
                <T>Writing…</T>
              ) : (
                <T>Draft design</T>
              )
            ) : busy ? (
              <T>Finding chats…</T>
            ) : (
              <T>Find chats</T>
            )}
          </Button>
        )}
      </DialogFooter>
    </DialogPopup>
  );
}
