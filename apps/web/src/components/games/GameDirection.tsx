import { gameEngineName } from "@t3tools/shared/gameSkills";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  GAME_DIRECTION_LIMIT,
  GLITCHY_INSTRUCTIONS_LIMIT,
  type GameDirection,
  type GameQuest,
  type GameIdea,
  type GameDesign,
  type ScopedThreadRef,
  isManagedSettingPath,
} from "@t3tools/contracts";
import {
  parseDirection,
  decodeWriterReport,
  designSummary,
  reviseDirection,
  type DirectionProposal,
} from "@t3tools/shared/gameDirection";
import { T, useGT, useMessages } from "gt-react";
import { CompassIcon } from "lucide-react";
import { use, useState, type ReactNode } from "react";
import { useManagedPolicy } from "../../state/managedPolicy";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { GameSpending } from "./GameSpending";
import { GameContext } from "./gameContext";
import { EarlierChats } from "./GameHistory";
import { PlayableHistory } from "./FirstBuild";
import { CurrentQuest, QuestHistory, type MilestoneActions } from "./GameQuestLog";

export type BoardPage = "story" | "tech" | "art" | "decisions" | "settings";
type EditorProps = {
  game: EnvironmentProject;
  close: () => void;
  proposal: DirectionProposal | undefined;
  initialBrief: string;
  media: MilestoneActions;
  page: BoardPage;
  show: (page: BoardPage) => void;
};

export function DirectionEditor(props: EditorProps) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(props.game.environmentId));
  if (!settings)
    return (
      <p>
        <T>Loading game direction…</T>
      </p>
    );
  return (
    <EditVersion
      {...props}
      saved={settings.projectSettingsOverrides[props.game.id]?.gameDirection}
    />
  );
}

function EditVersion({
  game,
  close,
  proposal,
  page,
  initialBrief,
  media,
  show,
  saved,
}: EditorProps & { saved: GameDirection | undefined }) {
  const { environmentId, id } = game;
  const context = use(GameContext);
  const gt = useGT();
  const messages = useMessages();
  const policy = useManagedPolicy(environmentId);
  const canEdit =
    useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId)) &&
    !isManagedSettingPath(policy, "projectSettingsOverrides");
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const save = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [original, setOriginal] = useState(saved);
  const base = original?.revision ?? 0;
  const [plain, setText] = useState(saved?.current ?? "");
  const [fields, setFields] = useState<GameDesign>();
  const edited = fields && decodeWriterReport(fields);
  const text = fields ? designSummary(edited ?? fields) : plain;
  const [editing, setEditing] = useState(false);
  const [engine, setEngine] = useState(saved?.engine ?? "");
  const [instructions, setInstructions] = useState(saved?.instructions?.text ?? "");
  const [share, setShare] = useState(saved?.instructions?.shareWithHelpers ?? false);
  const version = saved?.revision ?? 0;
  const stale = base !== version;
  const directionChanged =
    text.trim() !== (original?.current ?? "") ||
    (!!edited && JSON.stringify(edited.beats) !== JSON.stringify(original?.design?.beats));
  const instructionsChanged =
    instructions.trim() !== (original?.instructions?.text ?? "") ||
    share !== (original?.instructions?.shareWithHelpers ?? false);
  const engineChanged = engine.trim() !== (original?.engine ?? "");
  const techChanged = instructionsChanged || engineChanged;
  const dirty = directionChanged || techChanged;
  // Refresh passive readers as the Writer advances the log. Never overwrite
  // an open form or silently retarget it to a newer revision.
  if (stale && !busy && !dirty && !editing) {
    setOriginal(saved);
    setText(saved?.current ?? "");
    setFields(undefined);
    setEngine(saved?.engine ?? "");
    setInstructions(saved?.instructions?.text ?? "");
    setShare(saved?.instructions?.shareWithHelpers ?? false);
  }
  const choose = (value: string, design?: GameDesign) => {
    setText(value);
    setFields(
      design ??
        (saved?.current === value
          ? saved.design
          : saved?.history?.find((entry) => entry.current === value)?.design),
    );
    setEditing(true);
    show("story");
  };
  const submit = async (
    quest?: GameQuest | null,
    ideas?: readonly GameIdea[],
    completedIdea?: string,
  ) => {
    const updatingLog = quest !== undefined || ideas !== undefined;
    if (
      !settings ||
      busy ||
      stale ||
      !canEdit ||
      (updatingLog ? dirty || editing : !dirty) ||
      (fields && !edited)
    )
      return false;
    const updated = reviseDirection(
      settings.projectSettingsOverrides[id],
      base,
      text,
      {
        text: instructions,
        shareWithHelpers: share,
      },
      engine,
      {
        ...(quest !== undefined ? { quest } : {}),
        ...(edited ? { design: edited } : {}),
        ...(ideas ? { ideas } : {}),
        ...(completedIdea ? { completedIdeas: [completedIdea] } : {}),
      },
    );
    if (!updated) return false;
    setBusy(true);
    const result = await save({
      environmentId,
      input: { patch: { projectSettingsOverrides: { [id]: updated } } },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Couldn't update the game direction`,
        description: formatEnvironmentQueryError(result.cause, messages),
      });
      return false;
    }
    if (!updatingLog) close();
    return true;
  };
  const fromChat = () => {
    if (
      context?.onDraft?.(
        "Ask the Writer to create or revise this game's custom interactive HTML storyboard in Game design and update the Quest log from this conversation. Show the premise, story, cast and stakes through concept sketches, linked scene beats and short annotations. Let me compare options and step through a key moment. Distinguish proposed ideas from confirmed decisions and playable footage. Use verified art already available from Nano Banana or Codex Image, or draw the diagram inline. Keep source code and JSON out of chat. Identify the creator’s current phase and one next goal. Mark finished ideas and the previous quest complete only with confirmation. Refresh chat suggestions for the current game, combining duplicates and keeping personal ideas. Give them verified project-relative screenshots and the selected art direction for 3 to 5 illustrated player actions. Preserve current decisions, include tools actually used and retire superseded choices. Leave project files alone.",
      )
    )
      close();
    else
      toastManager.add({
        type: "info",
        title: gt`The message box is busy. Try again when it’s ready.`,
      });
  };

  return (
    <div className="grid min-w-0 gap-3 text-sm">
      {page === "tech" && (
        <>
          <label className="flex flex-col gap-1 text-sm font-medium">
            <T>Game engine</T>
            <input
              type="text"
              value={engine}
              maxLength={64}
              readOnly={busy || stale || !canEdit}
              list="build-game-engines"
              placeholder={
                context?.starter && context.starter.engine !== "undecided"
                  ? context.starter.engine === "custom"
                    ? gt`Custom engine (optional)`
                    : gameEngineName(context.starter.engine)
                  : gt`Decide later`
              }
              onChange={(e) => setEngine(e.currentTarget.value)}
              className="min-w-0 rounded-md border bg-background px-3 py-2 font-normal focus-visible:outline-ring"
            />
            <datalist id="build-game-engines">
              {[gt`Browser`, "Godot", "Unity", "Unreal", "Roblox"].map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <span className="text-xs font-normal text-muted-foreground">
              <T>Change the preference anytime. Existing files stay in place.</T>
            </span>
          </label>

          <details className="rounded-lg border bg-muted/30 px-3">
            <summary className="cursor-pointer py-2.5 text-sm font-medium focus-visible:outline-ring">
              <T>How Glitchy works</T>
            </summary>
            <div className="flex flex-col gap-2 pb-3">
              <p className="text-xs text-muted-foreground">
                <T>Give Glitchy instructions for this game. Leave blank for the defaults.</T>
              </p>
              <Textarea
                rows={3}
                maxLength={GLITCHY_INSTRUCTIONS_LIMIT}
                aria-label={gt`Glitchy instructions`}
                readOnly={busy || stale || !canEdit}
                value={instructions}
                placeholder={gt`Show me a playable scene before adding menus. Compare art from the same camera.`}
                onChange={(event) => {
                  setInstructions(event.currentTarget.value);
                  if (!event.currentTarget.value.trim()) setShare(false);
                }}
              />
              <label className="flex min-w-0 items-start gap-2 text-xs">
                <Checkbox
                  checked={share}
                  disabled={busy || stale || !canEdit || !instructions.trim()}
                  onCheckedChange={(value) => setShare(value === true)}
                />
                <span>
                  <T>Also send these instructions to helpers, including other providers</T>
                </span>
              </label>
            </div>
          </details>
          <GameSpending game={game} />
        </>
      )}
      {page === "story" && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {!editing && canEdit && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => choose(initialBrief)}
              >
                <T>Edit brief</T>
              </Button>
            )}
            {editing && saved?.current && canEdit && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy || stale}
                onClick={() => {
                  setFields(undefined);
                  setText("");
                }}
              >
                <T>Start a new direction</T>
              </Button>
            )}
            {!dirty && !editing && canEdit && settings && (
              <EarlierChats
                key={id}
                game={game}
                writer={context?.storyWriter}
                revision={version}
                onSave={async (draft) => {
                  if (busy || stale || draft.revision !== version + 1) return false;
                  const result = await save({
                    environmentId,
                    input: {
                      patch: {
                        projectSettingsOverrides: {
                          [id]: {
                            ...settings.projectSettingsOverrides[id],
                            gameDirection: { ...draft, historianSavedAt: Date.now() },
                          },
                        },
                      },
                    },
                  });
                  return result._tag === "Success";
                }}
              />
            )}
            {context?.threadRef && !dirty && !editing && canEdit && (
              <Button type="button" size="sm" variant="outline" onClick={fromChat} disabled={busy}>
                {saved?.storyboard ? <T>Update from chat</T> : <T>Create storyboard</T>}
              </Button>
            )}
          </div>
          {editing && fields && (
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ["title", gt`Title`, 80],
                  ["genre", gt`Genre`, 80],
                  ["pitch", gt`Premise`, 180],
                  ["objective", gt`Objective`, 180],
                  ["mechanics", gt`How to play`, 320],
                  ["art", gt`Art style`, 240],
                  ["decision", gt`Latest decision`, 240],
                ] as const
              ).map(([field, label, limit]) => (
                <label
                  className={field === "decision" ? "grid gap-1 sm:col-span-2" : "grid gap-1"}
                  key={field}
                >
                  <span className="text-xs font-medium text-primary">{label}</span>
                  <Textarea
                    rows={limit === 80 ? 1 : 3}
                    value={fields[field]}
                    required
                    maxLength={limit}
                    readOnly={busy || stale || !canEdit}
                    onChange={(e) =>
                      setFields({
                        ...fields,
                        [field]: e.currentTarget.value.replace(/[\r\n\t]/g, " "),
                      })
                    }
                  />
                </label>
              ))}
            </div>
          )}
          {editing && !fields && (
            <Textarea
              rows={4}
              maxLength={GAME_DIRECTION_LIMIT}
              aria-label={gt`Game direction`}
              readOnly={busy || stale || !canEdit}
              value={text}
              placeholder={gt`What should players feel? What did you learn? What should we try next?`}
              onChange={(event) => setText(event.currentTarget.value)}
            />
          )}
        </>
      )}
      {page === "decisions" && (
        <>
          <CurrentQuest
            saved={saved}
            canEdit={canEdit}
            disabled={busy || dirty || editing || stale}
            save={submit}
            saveIdeas={(ideas, completed) => submit(undefined, ideas, completed)}
            show={show}
            close={close}
            fromChat={fromChat}
          />
          {proposal && proposal.base === version && (
            <section className="grid gap-2 rounded-xl border border-primary/30 bg-primary/5 p-4">
              <h3 className="font-semibold text-primary">
                <T>Proposed direction</T>
              </h3>
              <p>{proposal.change}</p>
              <p className="leading-relaxed text-muted-foreground">{proposal.current}</p>
              {canEdit && (
                <Button
                  type="button"
                  size="sm"
                  className="justify-self-start"
                  disabled={dirty || busy || stale}
                  onClick={() => choose(proposal.current)}
                >
                  <T>Review direction</T>
                </Button>
              )}
            </section>
          )}
          {context?.starter &&
            (context.starter.engine === "web" || context.starter.engine === "undecided") && (
              <PlayableHistory
                key={JSON.stringify([game.environmentId, game.id])}
                projectId={game.id}
                environmentId={game.environmentId}
                disabled={busy || dirty || editing || stale}
                close={close}
              />
            )}
          <QuestHistory
            saved={saved}
            disabled={busy || dirty || editing || stale}
            restore={canEdit ? (item) => choose(item.current, item.design) : undefined}
            media={media}
          />
          {!saved?.current && !proposal && !saved?.history?.length && !saved?.previous && (
            <p className="text-muted-foreground">
              <T>Saved changes to the brief will appear here.</T>
            </p>
          )}
        </>
      )}
      {stale && (
        <p role="alert" className="text-warning">
          <T>A newer brief is saved. Reopen Game design to review it.</T>
        </p>
      )}
      {canEdit && (dirty || (editing && page === "story")) && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {directionChanged && page !== "story" && (
            <Button type="button" size="sm" variant="ghost" onClick={() => show("story")}>
              <T>Edit brief</T>
            </Button>
          )}
          {techChanged && page !== "tech" && (
            <Button type="button" size="sm" variant="ghost" onClick={() => show("tech")}>
              <T>Tech</T>
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setFields(undefined);
              setText(saved?.current ?? "");
              setEngine(saved?.engine ?? "");
              setInstructions(saved?.instructions?.text ?? "");
              setShare(saved?.instructions?.shareWithHelpers ?? false);
              setEditing(false);
            }}
          >
            <T>Cancel</T>
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy || stale || !dirty || (!!fields && !edited)}
            onClick={() => void submit()}
          >
            {techChanged || !directionChanged ? (
              <T>Save changes</T>
            ) : text.trim() ? (
              <T>Save direction</T>
            ) : (
              <T>Clear direction</T>
            )}
          </Button>
        </div>
      )}
    </div>
  );
}

export function GameDirectionProposal({
  text,
  threadRef,
  children,
}: {
  text: string;
  threadRef: ScopedThreadRef | undefined;
  children: ReactNode;
}) {
  const context = use(GameContext);
  const proposal = parseDirection(text);
  if (
    !context?.threadRef ||
    !context.onReview ||
    !proposal ||
    !threadRef ||
    threadRef.environmentId !== context.game.environmentId ||
    threadRef.threadId !== context.threadRef.threadId
  )
    return children;
  const earlier = proposal.base < (context.directionVersion ?? 0);
  return (
    <section className="my-3 rounded-xl border bg-card/60 p-3 text-sm">
      <div className="mb-2 flex items-center gap-2 font-medium">
        <CompassIcon aria-hidden className="size-4 text-primary" />
        {earlier ? <T>Earlier proposal</T> : <T>Proposed game direction</T>}
      </div>
      <p className="wrap-anywhere">{proposal.change}</p>
      <div className="mt-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={earlier ? context.onStoryboard : () => context.onReview?.(proposal)}
        >
          {earlier ? <T>View current direction</T> : <T>Review direction</T>}
        </Button>
      </div>
    </section>
  );
}
