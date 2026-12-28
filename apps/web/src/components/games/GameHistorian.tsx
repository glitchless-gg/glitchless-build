import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  type GameDesignFailure,
  type GameDirection,
  type GameQuest,
  isManagedSettingPath,
} from "@t3tools/contracts";
import { historianEdit, sameQuest } from "@t3tools/shared/gameDirection";
import * as Hash from "effect/Hash";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  BookOpenCheckIcon,
  FlagIcon,
  TrophyIcon,
  MessageCircleQuestionIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { use, useState } from "react";
import { useBroadcastMode } from "~/broadcast/broadcastMode";
import { playtestKey, useLastPlaytest } from "./playtestContext";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useManagedPolicy } from "~/state/managedPolicy";
import { formatEnvironmentQueryError } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { ComposerBanner } from "../chat/ComposerBanner";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { GameContext } from "./gameContext";
import { useGamePlay } from "./GamePlay";
import { historianKey } from "./storyBrief";

type Action = Parameters<typeof historianEdit>[2];
type Historian = NonNullable<GameDirection["historian"]>;
const SeenNotice = Schema.Union([
  Schema.Number, // Previous versions stored only the revision.
  Schema.Struct({ revision: Schema.Number, question: Schema.optionalKey(Schema.Number) }),
]);

export function useHistorianEdit({ environmentId, id }: EnvironmentProject, base: number) {
  const gt = useGT();
  const messages = useMessages();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const policy = useManagedPolicy(environmentId);
  const allowed =
    useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId)) &&
    !isManagedSettingPath(policy, "projectSettingsOverrides");
  const save = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const edit = async (action: Action) => {
    if (!allowed || !settings || busy) return false;
    const updated = historianEdit(settings.projectSettingsOverrides[id], base, action);
    if (!updated) {
      toastManager.add({
        type: "info",
        title: gt`The board changed. Review the latest update and try again.`,
      });
      return false;
    }
    setBusy(true);
    const result = await save({
      environmentId,
      input: { patch: { projectSettingsOverrides: { [id]: updated } } },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Couldn’t save the board`,
        description: formatEnvironmentQueryError(result.cause, messages),
      });
      return false;
    }
    return true;
  };
  return { edit: allowed && settings ? edit : undefined, busy };
}

export function QuestNotice() {
  const context = use(GameContext);
  const play = useGamePlay();
  const broadcast = useBroadcastMode();
  if (!context?.quest || !context.onQuestLog || play?.playing) return null;
  if (broadcast && !sameQuest(context.quest, context.spectator?.shared)) return null;
  return (
    <QuestUpdate
      game={context.game}
      quest={context.quest}
      broadcast={broadcast}
      revision={context.directionVersion ?? 0}
      open={context.onQuestLog}
    />
  );
}

function QuestUpdate({
  game,
  quest,
  broadcast,
  revision,
  open,
}: {
  game: EnvironmentProject;
  quest: GameQuest;
  broadcast: boolean;
  revision: number;
  open: () => void;
}) {
  const gt = useGT();
  const { edit, busy } = useHistorianEdit(game, revision);
  const { report } = useLastPlaytest(playtestKey(game));
  const [hidden, dismiss] = useLocalStorage(historianKey(game) + ":quest-seen", "", Schema.String);
  // Art refreshes, chat replies and repeat plays should not revive the same dismissed goal.
  const stamp = String(
    Hash.string(JSON.stringify([quest.phase, quest.objective, quest.action, quest.done])),
  );
  if (hidden === stamp) return null;
  const recent =
    !broadcast && !quest.done && (quest.action === "play" || quest.action === "prototypes")
      ? report
      : null;
  const version = recent?.versionName || recent?.version;
  const lastEvent = recent?.timeline?.findLast((item) => item.name)?.name;
  const event =
    recent?.events.find((item) => item.name === lastEvent) ??
    (recent?.events.length === 1 ? recent.events[0] : undefined);
  return (
    <ComposerBanner.Root
      detached
      variant={quest.done ? "success" : "default"}
      className="mx-1 mb-1"
    >
      <ComposerBanner.Row layout="wrap-actions" className="gap-y-1">
        <ComposerBanner.Icon>
          {quest.done ? (
            <TrophyIcon className="text-primary" />
          ) : (
            <FlagIcon className="text-primary" />
          )}
        </ComposerBanner.Icon>
        <ComposerBanner.Content role="status">
          <span className="grid min-w-0 gap-0.5">
            <span className="wrap-anywhere">
              <strong className="font-medium text-primary">
                {quest.done ? <T>Quest complete</T> : <T>Quest</T>}
              </strong>
              {" · "}
              {quest.objective}
            </span>
            {recent && (
              <span className="text-xs text-muted-foreground wrap-anywhere">
                <T>Last playtest</T>
                {version && <> · {version}</>} · {gt`${{ seconds: recent.seconds }} s`}
                {event && (
                  <>
                    {" "}
                    ·{" "}
                    <bdi>
                      {event.name.replaceAll("_", " ")} × {event.count}
                    </bdi>
                  </>
                )}
                {recent.partial && (
                  <>
                    {" "}
                    · <T>Partial recording</T>
                  </>
                )}
              </span>
            )}
          </span>
        </ComposerBanner.Content>
        <ComposerBanner.Actions>
          <Button type="button" size="compact" variant="ghost" onClick={open}>
            <T>Quest log</T>
          </Button>
          {edit && !quest.done && (
            <Button
              type="button"
              size="compact"
              variant="outline"
              disabled={busy}
              onClick={() => void edit({ type: "completeQuest", quest })}
            >
              <T>Mark done</T>
            </Button>
          )}
          <ComposerBanner.Dismiss
            aria-label={gt`Dismiss quest update`}
            onClick={() => dismiss(stamp)}
          />
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
    </ComposerBanner.Root>
  );
}

export function HistorianNotice() {
  const context = use(GameContext);
  if (!context?.historian || !context.onStoryboard) return null;
  return (
    <Notice
      game={context.game}
      revision={context.directionVersion ?? 0}
      historian={context.historian}
      view={context.onStoryboard}
    />
  );
}

function Notice({
  game,
  revision,
  historian,
  view,
}: {
  game: EnvironmentProject;
  revision: number;
  historian: Historian;
  view: () => void;
}) {
  const actions = useHistorianEdit(game, revision);
  const [stored, setSeen] = useLocalStorage(historianKey(game) + ":seen", 0, SeenNotice);
  const seen = typeof stored === "number" ? { revision: stored } : stored;
  // Images arrive after the text and increment the revision individually.
  // They share the original text update's undo point, hence the same notice.
  const notice =
    historian.undo && !historian.failed ? (historian.undo.record?.revision ?? 0) + 1 : revision;
  if (seen.revision === revision || seen.revision === notice) return null;
  // An unanswered question survives new milestones. Show their summaries
  // without repeating a postponed question or storing its text on this device.
  const { clarification, ...update } = historian;
  const question = clarification && !historian.failed ? Hash.string(clarification) : undefined;
  return (
    <HistorianBanner
      {...actions}
      historian={question !== undefined && question === seen.question ? update : historian}
      view={view}
      dismiss={() => setSeen({ revision: notice, ...(question !== undefined ? { question } : {}) })}
    />
  );
}

// Closing a notice in chat must never answer a question or strand its actions.
export function HistorianReview({
  game,
  revision,
  historian,
}: {
  game: EnvironmentProject;
  revision: number;
  historian: Historian;
}) {
  const actions = useHistorianEdit(game, revision);
  if (
    !actions.edit ||
    (historian.retry && !historian.failed) ||
    !(historian.failed || historian.clarification || (historian.undo && historian.summary))
  )
    return null;
  return (
    <details className="min-w-0 text-sm">
      <summary className="cursor-pointer py-1 text-muted-foreground">
        <T>Game Historian</T>
      </summary>
      <HistorianBanner {...actions} historian={historian} />
    </details>
  );
}

const FAILURE_REASONS: Record<GameDesignFailure, string> = {
  "sign-in": msg("Sign in to the Writer’s provider in Settings, then retry."),
  "usage-limit": msg("The Writer’s plan has reached its usage limit."),
  unavailable: msg("The Writer’s provider is not available. Check it in Settings."),
  model: msg("The Writer’s model is not available. Pick another one in Worker models."),
  provider: msg("The Writer’s model returned an error."),
  page: msg("The Writer returned a page Build could not use."),
};

export function HistorianBanner({
  historian,
  view,
  dismiss,
  busy,
  edit,
}: ReturnType<typeof useHistorianEdit> & {
  historian: Historian;
  view?: () => void;
  dismiss?: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const play = useGamePlay();
  const { failed, summary, undo, clarification } = historian;
  const question = !failed && edit && clarification;
  if (play?.playing || (historian.retry && !failed) || (!failed && !question && !summary))
    return null;
  return (
    <ComposerBanner.Root detached variant={failed ? "warning" : "default"} className="mx-1 mb-1">
      <ComposerBanner.Row layout={question || failed ? "wrap-actions" : "inline"}>
        <ComposerBanner.Icon>
          {failed ? (
            <TriangleAlertIcon />
          ) : question ? (
            <MessageCircleQuestionIcon />
          ) : (
            <BookOpenCheckIcon className="text-primary" />
          )}
        </ComposerBanner.Icon>
        <ComposerBanner.Content role="status">
          {failed ? (
            <span className="wrap-anywhere">
              <T>Board update failed</T>
              {historian.failure && <> · {messages(FAILURE_REASONS[historian.failure])}</>}
            </span>
          ) : question ? (
            <span className="wrap-anywhere">
              <strong className="font-medium text-primary">
                <T>How I read this:</T>
              </strong>{" "}
              {question}
            </span>
          ) : (
            <Tooltip>
              <TooltipTrigger
                render={<span />}
                className="min-w-0 truncate max-sm:flex max-sm:flex-col"
              >
                <strong className="font-medium text-primary">
                  <T>Historian updated:</T>
                </strong>{" "}
                <span className="truncate">{summary}</span>
              </TooltipTrigger>
              <TooltipPopup>{summary}</TooltipPopup>
            </Tooltip>
          )}
        </ComposerBanner.Content>
        <ComposerBanner.Actions>
          {question ? (
            <>
              <Button
                size="compact"
                variant="ghost"
                disabled={busy}
                onClick={() => void edit({ type: "dismiss" })}
              >
                <T>Not quite</T>
              </Button>
              <Button size="compact" disabled={busy} onClick={() => void edit({ type: "right" })}>
                <T>Right</T>
              </Button>
            </>
          ) : (
            <>
              {view && (
                <Button size="compact" variant="ghost" onClick={view}>
                  <T>View</T>
                </Button>
              )}
              {failed && edit ? (
                <Button
                  size="compact"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void edit({ type: "retry" })}
                >
                  <T>Retry update</T>
                </Button>
              ) : undo && edit ? (
                <Button
                  size="compact"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void edit({ type: "undo" })}
                >
                  <RotateCcwIcon aria-hidden />
                  <T>Undo</T>
                </Button>
              ) : null}
            </>
          )}
          {dismiss && (
            <ComposerBanner.Dismiss aria-label={gt`Hide Historian update`} onClick={dismiss} />
          )}
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
    </ComposerBanner.Root>
  );
}
