import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ProjectScript } from "@t3tools/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { T, useGT, Var } from "gt-react";
import {
  CheckIcon,
  Maximize2Icon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  SmartphoneIcon,
} from "lucide-react";
import { useState } from "react";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { serverEnvironment } from "~/state/server";
import {
  EMPTY_PROJECT_SCRIPT_INPUT,
  editorRequestForScript,
  ProjectScriptEditorDialog,
  ScriptIcon,
  type ProjectScriptEditorRequest,
} from "../projectScriptEditor";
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
import type { ActionControls, PlayView } from "./GamePlay";
import { LastPlaytest } from "./LocalPlaytest";
import { playtestKey } from "./playtestContext";
import {
  gamePagePath,
  phoneTestBrief,
  localActionPreview,
  reviewedActionExists,
  type PlayTarget,
} from "./playTarget";

type OptionsProps = ActionControls & {
  game: EnvironmentProject;
  cwd: string;
  target: PlayTarget;
  setTarget: (target: PlayTarget) => void;
  script: ProjectScript | null;
  remember: boolean;
  expand: (() => void) | null;
  show: (view: PlayView) => void;
  close: () => void;
};

function ConfirmAction({
  script,
  scripts,
  remember,
  canOperateTerminal,
  cwd,
  onRun,
  close,
  setTarget,
  show,
}: OptionsProps & { script: ProjectScript }) {
  const gt = useGT();
  const current = reviewedActionExists(script, scripts);
  const preview = localActionPreview(script);
  const run = () => {
    if (!canOperateTerminal || !current) return;
    if (remember) setTarget({ kind: "script", id: script.id });
    close();
    const action = preview
      ? { ...script, previewUrl: preview }
      : { ...script, autoOpenPreview: false };
    void onRun(action, { cwd, preferNewTerminal: true }).catch(() =>
      toastManager.add({ type: "error", title: gt`Couldn’t start this action.` }),
    );
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle className="break-words">
            <T>
              Run <Var>{script.name}</Var>?
            </T>
          </DialogTitle>
          <DialogDescription>
            {remember ? (
              <T>Only run commands you trust. Play will remember this action and ask each time.</T>
            ) : (
              <T>Only run commands you trust. Trying a version keeps your Play settings.</T>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-2">
            <p dir="ltr" className="break-all font-mono text-xs text-muted-foreground">
              {cwd}
            </p>
            <pre
              dir="ltr"
              className="whitespace-pre-wrap break-all rounded-lg bg-muted p-3 text-sm"
            >
              {script.command}
            </pre>
            {preview ? (
              <p className="break-all text-sm">
                <T>
                  Opens <Var>{preview}</Var> in the game browser.
                </T>
              </p>
            ) : script.autoOpenPreview && script.previewUrl ? (
              <p className="text-sm text-muted-foreground">
                <T>
                  Play only opens local preview addresses. This action will run without a preview.
                </T>
              </p>
            ) : null}
          </div>
          {!current ? (
            <p role="alert">
              <T>This action changed. Choose it again to review the latest command.</T>
            </p>
          ) : !canOperateTerminal ? (
            <p role="alert">
              <T>This connection cannot run launch actions.</T>
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={remember ? () => show({ kind: "options" }) : close}>
            {remember ? <T>Play options</T> : <T>Cancel</T>}
          </Button>
          <Button onClick={run} disabled={!current || !canOperateTerminal}>
            <PlayIcon aria-hidden />
            <T>Run action</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function PhoneTesting({ game, close }: Pick<OptionsProps, "game" | "close">) {
  const gt = useGT();
  const newThread = useNewThreadHandler();
  const [busy, setBusy] = useState(false);
  const ask = async () => {
    if (busy) return;
    setBusy(true);
    const result = await newThread(scopeProjectRef(game.environmentId, game.id), {
      prompt: phoneTestBrief(),
    }).catch(() => null);
    setBusy(false);
    if (result) close();
    else toastManager.add({ type: "error", title: gt`Couldn’t open a draft for this game.` });
  };
  return (
    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void ask()}>
      <SmartphoneIcon aria-hidden />
      <T>Set up phone testing</T>
    </Button>
  );
}

export function GamePlayOptions(props: OptionsProps) {
  const gt = useGT();
  const {
    game,
    scripts,
    script,
    canOperateThread,
    canOperateTerminal,
    target,
    setTarget,
    show,
    close,
    expand,
  } = props;
  const [page, setPage] = useState(target?.kind === "page" ? target.path : "index.html");
  const [editor, setEditor] = useState<ProjectScriptEditorRequest | null>(null);
  const keybindings =
    useAtomValue(serverEnvironment.configValueAtom(game.environmentId))?.keybindings ??
    DEFAULT_RESOLVED_KEYBINDINGS;
  const path = gamePagePath(page);
  const activeId = target?.kind === "script" ? target.id : null;
  if (script) return <ConfirmAction {...props} script={script} />;
  if (editor)
    return (
      <ProjectScriptEditorDialog
        environmentId={game.environmentId}
        request={editor}
        scripts={scripts}
        onSubmit={(scriptId, input, created, retrying) =>
          scriptId === null
            ? props.saveProjectScript(input, (id) => {
                setTarget({ kind: "script", id });
                created(id);
              })
            : props.updateProjectScript(scriptId, input, retrying)
        }
        onDelete={(id) => {
          void props.deleteProjectScript(id).then((result) => {
            if (result._tag === "Success" && id === activeId) setTarget(null);
          });
        }}
        onClose={() => setEditor(null)}
      />
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Play options</T>
          </DialogTitle>
          <DialogDescription className="break-words">
            <T>
              Choose what Play opens for <Var>{game.title}</Var> on this device.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <LastPlaytest storageKey={playtestKey(game)} close={close} />
          {expand ? (
            <Button variant="secondary" onClick={expand} className="w-full">
              <Maximize2Icon aria-hidden />
              <T>Expand current preview</T>
            </Button>
          ) : null}
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!path) return;
              setTarget({ kind: "page", path });
              show({ kind: "page", path });
            }}
          >
            <label className="block space-y-1.5 text-sm font-medium">
              <T>Game page</T>
              <Input
                value={page}
                placeholder="index.html"
                onChange={(event) => setPage(event.target.value)}
                spellCheck={false}
                aria-invalid={!path}
                dir="ltr"
              />
            </label>
            <div className="flex items-center gap-3">
              <p className="flex-1 text-xs text-muted-foreground">
                {path ? (
                  <T>Open a static HTML game directly from your game folder.</T>
                ) : (
                  <T>Enter an HTML file path inside your game folder.</T>
                )}
              </p>
              <Button type="submit" size="sm" disabled={!path}>
                <PlayIcon aria-hidden />
                <T>Play page</T>
              </Button>
            </div>
          </form>
          <div className="space-y-2 border-t pt-4">
            <h3 className="text-sm font-medium">
              <T>Launch actions</T>
            </h3>
            <p className="text-xs text-muted-foreground">
              {canOperateTerminal ? (
                <T>
                  Run an engine, start a server or send a test build to your phone. You’ll review
                  the command first.
                </T>
              ) : (
                <T>This connection cannot run launch actions.</T>
              )}
            </p>
            {scripts.map((action) => (
              <div key={action.id} className="flex min-w-0 items-center gap-1">
                <Button
                  className="min-w-0 flex-1 justify-start"
                  variant="outline"
                  disabled={!canOperateTerminal}
                  onClick={() => show({ kind: "script", script: action })}
                >
                  <ScriptIcon icon={action.icon} />
                  <span className="truncate">{action.name}</span>
                  {activeId === action.id ? (
                    <CheckIcon className="ml-auto" aria-label={gt`Default launch action`} />
                  ) : null}
                </Button>
                {canOperateThread ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={gt`Edit ${{ name: action.name }}`}
                    onClick={() => setEditor(editorRequestForScript(action, keybindings))}
                  >
                    <PencilIcon aria-hidden />
                  </Button>
                ) : null}
              </div>
            ))}
            {canOperateThread ? (
              <Button
                variant="outline"
                className="w-full"
                onClick={() => setEditor({ scriptId: null, initial: EMPTY_PROJECT_SCRIPT_INPUT })}
              >
                <PlusIcon aria-hidden />
                <T>Add launch action</T>
              </Button>
            ) : null}
          </div>
          {canOperateThread ? <PhoneTesting game={game} close={close} /> : null}
        </DialogPanel>
        {target ? (
          <DialogFooter variant="bare">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setTarget(null);
                setPage("index.html");
              }}
            >
              <T>Reset Play preference</T>
            </Button>
          </DialogFooter>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
