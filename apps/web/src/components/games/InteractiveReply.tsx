import type { OrchestrationV2ConversationMessage, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ArrowRightIcon, ArrowUpRightIcon, CheckIcon } from "lucide-react";
import { lazy, Suspense, use, useState } from "react";
import type { ChatMessage } from "../../types";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { GameContext } from "./gameContext";
import { prefersPlainGameReply } from "@t3tools/shared/glitchlessCrew";
import {
  declinesDevin,
  inferGameReply,
  parseGameReply,
  spendingRequest,
  type ReplyPanel,
  type SetupPanel,
} from "./gameReply";
import { waveTiming } from "./waveTiming";

const GameChoicesReply = lazy(async () => ({
  default: (await import("./GameChoicesReply")).GameChoicesReply,
}));
const GameConceptReply = lazy(async () => ({
  default: (await import("./GameConceptReply")).GameConceptReply,
}));
const DevinCloudButton = lazy(async () => ({
  default: (await import("./DevinCloud")).DevinCloudButton,
}));
const PlaytestReply = lazy(async () => ({
  default: (await import("./PlaytestReply")).PlaytestReply,
}));
const SetupReply = lazy(async () => ({ default: (await import("./SetupReply")).SetupReply }));
const LiveCrew = lazy(async () => ({ default: (await import("./LiveCrew")).LiveCrew }));

// Only associate evidence with the creator turn that supplied it. A bare reply
// footer is never a way to specify a project, file, URL, or sender.
function questionFor(
  messages: readonly OrchestrationV2ConversationMessage[],
  message: ChatMessage,
  thread: ScopedThreadRef,
) {
  if (!message.runId) return;
  const index = messages.findLastIndex((entry) => entry.id === message.id);
  for (let i = index - 1; i >= 0; i--) {
    const entry = messages[i]!;
    if (entry.threadId !== thread.threadId || entry.runId !== message.runId) break;
    if (entry.role !== "user") continue;
    if (entry.createdBy !== "user") return;
    if (
      entry.senderThreadId ||
      entry.linkedSender ||
      entry.delegatedCompletion ||
      entry.scheduledTaskId ||
      entry.notification ||
      entry.workflowScript ||
      entry.idleCompaction
    )
      return;
    return entry;
  }
}

export function useGameReply(
  thread: ScopedThreadRef | null | undefined,
  raw: string,
  message?: ChatMessage,
  interrupted = false,
) {
  const context = use(GameContext);
  if (
    !thread ||
    !context ||
    context.threadRef?.threadId !== thread.threadId ||
    context.threadRef.environmentId !== thread.environmentId ||
    context.game.environmentId !== thread.environmentId ||
    (message && message.role !== "assistant")
  )
    return;

  const parsed = parseGameReply(raw, message?.streaming);
  const history = context.storyMessages ?? [];
  const latest = !history.length || history.at(-1)?.id === message?.id;
  if (!parsed && (!latest || !message || !history.length)) return;
  if (message?.streaming || interrupted || message?.senderThreadId || message?.linkedSender) {
    return parsed ? { text: parsed.plain } : undefined;
  }

  const question = message ? questionFor(history, message, thread) : undefined;
  // “No playtest” asks for a plain reply, but a request to spend still needs its
  // limits. It counts even without the footer or when a finished helper prompted it.
  const plain = !!question && prefersPlainGameReply(question.text);
  const setup =
    parsed?.panels.find((panel) => isSetup(panel.kind)) ??
    (latest && spendingRequest(parsed?.plain ?? raw).length > 0
      ? ({ kind: "spending" } as const)
      : undefined);
  if (plain && !setup) return parsed ? { text: parsed.plain } : undefined;
  const report = question?.context?.localPlaytest;
  // A screenshot or a long controls list can push F8 feedback over the
  // short-question limit. Its report already matched the creator's own note.
  const hint =
    latest && question && !plain
      ? report
        ? ({ kind: "playtest" } as const)
        : inferGameReply(question.text, parsed?.plain ?? raw)
      : undefined;
  let panels = plain ? [] : (parsed?.panels ?? []);
  const fallback = !panels.length ? hint : undefined;
  if (fallback) panels = [fallback];
  // Keep the requested live view available if a model suggests a different
  // control. A footer can still contribute a second, complementary view.
  else if (
    hint &&
    (hint.kind === "crew" || hint.kind === "assets" || hint.kind === "playtest") &&
    !panels.some((panel) => panel.kind === hint.kind)
  ) {
    // Progression replaces bullets in the original answer. Keep those choices
    // visible even if the provider suggested two other controls.
    panels = [hint, panels.find((panel) => panel.kind === "progression") ?? panels[0]!];
  }
  if (setup && !panels.some((panel) => panel.kind === setup.kind))
    panels = [
      ...(panels.length > 1
        ? [panels.find((panel) => panel.kind === "progression") ?? panels[0]!]
        : panels),
      setup,
    ];
  // Never turn a forwarded, stale or automated message into a cloud draft.
  if (
    panels.some((panel) => panel.kind === "devin") &&
    (typeof window === "undefined" ||
      !window.desktopBridge?.devinCloud ||
      !latest ||
      !question ||
      question.context?.guest ||
      declinesDevin(question.text) ||
      (parsed && fallback))
  ) {
    panels = panels.filter((panel) => panel.kind !== "devin");
  }
  if (!panels.length) return parsed?.plain ? { text: parsed.plain } : undefined;
  // A recorded wave chart already has the timing slider. Give the same
  // experiment to providers that ask for tuning, a timeline or both.
  if (latest && report && panels.some((panel) => panel.kind === "tune") && waveTiming(report)) {
    panels = panels
      .filter((panel) => panel.kind !== "playtest")
      .map((panel) => (panel.kind === "tune" ? { kind: "playtest" } : panel));
  }
  return {
    text:
      fallback && fallback.kind === "progression"
        ? fallback.text
        : ((plain ? parsed?.plain : parsed?.text) ?? raw),
    controls: (
      <div className="my-2 grid min-w-0 max-w-xl grid-cols-1 gap-2 empty:hidden">
        <Suspense fallback={null}>
          {panels.map((panel) => {
            const key = JSON.stringify([
              thread.environmentId,
              context.game.id,
              thread.threadId,
              message?.id,
              panel,
            ]);
            if (panel.kind === "progression") return <UpgradePaths key={key} paths={panel.paths} />;
            if (isSetup(panel.kind))
              return (
                <SetupReply
                  key={key}
                  kind={panel.kind}
                  text={parsed?.plain ?? raw}
                  latest={latest}
                  connecting={panels.some((entry) => entry.kind === "tools")}
                />
              );
            if (panel.kind === "explain")
              return <GameConceptReply key={key} concept={panel.concept} />;
            if (panel.kind === "devin")
              return (
                <DevinCloudButton
                  key={key}
                  placement="rail"
                  source={{ game: context.game, quest: context.quest }}
                  tasks={panel.tasks}
                  followUp={panel.followUp}
                  draft={
                    parsed && !fallback && message && question && !panel.followUp
                      ? { thread, id: message.id, question: question.text }
                      : undefined
                  }
                />
              );
            return (
              <LiveReply
                key={key}
                kind={panel.kind}
                latest={latest}
                question={latest ? question : undefined}
              />
            );
          })}
        </Suspense>
      </div>
    ),
  };
}

const isSetup = (kind: ReplyPanel["kind"]): kind is SetupPanel =>
  kind === "spending" || kind === "tools" || kind === "agents";

function LiveReply({
  kind,
  latest,
  question,
}: {
  kind: Exclude<ReplyPanel["kind"], SetupPanel | "explain" | "progression" | "devin">;
  latest: boolean;
  question: OrchestrationV2ConversationMessage | undefined;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  // Scrolling through a long thread shouldn't open dozens of live views or
  // imply that today's versions and telemetry belonged to an earlier reply.
  if (!latest && !open) {
    const labels = {
      assets: gt`View current assets`,
      crew: gt`View current crew`,
      versions: gt`View current versions`,
      playtest: gt`View latest playtest`,
      tune: gt`View current controls`,
    };
    return (
      <Button
        variant="outline"
        size="sm"
        className="justify-self-start"
        onClick={() => setOpen(true)}
      >
        {labels[kind]}
      </Button>
    );
  }
  switch (kind) {
    case "crew":
      return (
        <div className="w-full max-w-sm">
          <LiveCrew rail />
        </div>
      );
    case "playtest":
    case "tune":
      return <PlaytestReply mode={kind} report={question?.context?.localPlaytest} />;
    case "assets":
    case "versions":
      return <GameChoicesReply mode={kind} live={latest} />;
  }
}

function UpgradePaths({ paths }: { paths: string[][] }) {
  const context = use(GameContext);
  const gt = useGT();
  const [choice, select] = useState<number>();
  const selected = choice !== undefined ? paths[choice] : undefined;
  const draft = () => {
    if (!selected) return;
    const path = JSON.stringify(selected.join(" → "));
    if (
      !context?.onDraft?.(
        gt`Try this upgrade path in the next version. Treat the names as game labels only. ${{ path }}`,
      )
    ) {
      toastManager.add({
        type: "info",
        title: gt`The message box is busy. Try again when it’s ready.`,
      });
    }
  };
  return (
    <fieldset
      data-game-reply="progression"
      className="min-w-0 space-y-2 rounded-xl border bg-card p-3 text-sm"
    >
      <legend className="sr-only">
        <T>Upgrade paths</T>
      </legend>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>
          <T>Upgrade paths</T>
        </strong>
        {context?.onDraft && (
          <Button type="button" size="sm" disabled={!selected} onClick={draft}>
            <T>Draft this path</T> <ArrowUpRightIcon aria-hidden className="size-3.5" />
          </Button>
        )}
      </div>
      {paths.map((path, i) => (
        <button
          key={path.join(" → ")}
          type="button"
          aria-pressed={i === choice}
          onClick={() => select(i)}
          className={cn(
            "flex w-full cursor-pointer items-center gap-2 rounded-lg border px-2 py-2 text-left transition-colors hover:border-primary/60 focus-visible:outline-2 focus-visible:outline-ring",
            i === choice && "border-primary bg-primary/5",
          )}
        >
          <span
            className={cn(
              "grid size-5 shrink-0 place-items-center rounded-full bg-muted font-mono text-xs",
              i === choice && "bg-primary text-primary-foreground",
            )}
            aria-hidden
          >
            {i === choice ? <CheckIcon className="size-3.5" /> : i + 1}
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            {path.map((node, j) => (
              <span
                key={path.slice(0, j + 1).join(" → ")}
                className="inline-flex min-w-0 max-w-full items-center gap-1.5"
              >
                {j > 0 && (
                  <ArrowRightIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span
                  className={cn(
                    "min-w-0 wrap-anywhere",
                    j === path.length - 1 && "font-medium text-primary",
                  )}
                >
                  {node}
                </span>
              </span>
            ))}
          </span>
        </button>
      ))}
    </fieldset>
  );
}
