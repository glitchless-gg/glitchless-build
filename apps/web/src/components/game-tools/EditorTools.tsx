import {
  isManagedSettingPath,
  mcpServerTransportSummary,
  type EditorConnectionRequest,
  type EditorConnectionResult,
  type EnvironmentId,
  type ExecutionEnvironmentPlatformOs,
  type McpServers,
  type McpServerProjectOverrides,
} from "@t3tools/contracts";
import {
  localEditorServer,
  localEditorState,
  localEditorTools,
  type LocalEditorTool,
} from "@t3tools/shared/glitchless";
import { T, useGT, useMessages } from "gt-react";
import {
  BoxIcon,
  BoxesIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  Gamepad2Icon,
  PaintbrushIcon,
  PlugIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { ensureLocalApi } from "~/localApi";
import { cn } from "~/lib/utils";
import { useManagedPolicy } from "~/state/managedPolicy";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { useMcpServerDialog } from "../settings/McpServerDialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { editorForEngine } from "./connections";

type EditorProps = {
  environmentId: EnvironmentId;
  configs: McpServers;
  projectServers?: McpServerProjectOverrides | undefined;
  os: ExecutionEnvironmentPlatformOs;
  readOnly: boolean;
  engine?: string | undefined;
  focusEditor?: LocalEditorTool["id"] | undefined;
};

export function EditorTools(props: EditorProps) {
  const { environmentId, configs, engine, focusEditor } = props;
  const id = useId();
  const [open, setOpen] = useState(!!focusEditor);
  const [selected, select] = useState(focusEditor);
  const policy = useManagedPolicy(environmentId);
  const form = useMcpServerDialog({ environmentId, names: new Set(Object.keys(configs)) });
  const pinned = editorForEngine(engine);
  const tools = pinned
    ? [pinned, ...localEditorTools.filter((tool) => tool !== pinned)]
    : localEditorTools;
  return (
    <section className="rounded-xl border bg-card/40">
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-2 rounded-xl p-3 text-start text-sm font-medium hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => setOpen(!open)}
        aria-controls={id}
        aria-expanded={open}
      >
        <BoxesIcon className="size-4 shrink-0 text-primary" aria-hidden />
        <span className="grow">
          <T>Engine &amp; editor tools (local)</T>
        </span>
        {!open && pinned && (
          <span className="hidden text-xs text-muted-foreground @min-[30rem]/game:block">
            {pinned.name}
          </span>
        )}
        <ChevronDownIcon className={cn("size-4 shrink-0", open && "rotate-180")} aria-hidden />
      </button>
      <div id={id} hidden={!open} className="divide-y border-t">
        {open &&
          tools.map((tool) => (
            <EditorRow
              key={tool.id}
              {...props}
              tool={tool}
              pinned={pinned === tool}
              expanded={selected === tool.id}
              toggle={() => select(selected === tool.id ? undefined : tool.id)}
              readOnly={
                props.readOnly ||
                !!props.projectServers?.[tool.id] ||
                isManagedSettingPath(policy, "mcpServers." + tool.id)
              }
              add={() => form.addCommand(tool.id)}
            />
          ))}
      </div>
      {form.dialog}
    </section>
  );
}

function EditorRow({
  tool,
  pinned,
  expanded,
  toggle,
  environmentId,
  configs,
  projectServers,
  os,
  readOnly,
  focusEditor,
  add,
}: EditorProps & {
  tool: LocalEditorTool;
  pinned: boolean;
  expanded: boolean;
  toggle: () => void;
  add: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const row = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<EditorConnectionResult["state"] | "failed">();
  const run = useAtomCommand(serverEnvironment.editorConnection, { reportFailure: false });
  const preset = localEditorServer(tool, os);
  const state = localEditorState(tool, os, configs);
  const custom = state === "custom" || check === "custom" || !!projectServers?.[tool.id]?.transport;
  const configured = state === "configured";
  const connected = configured && check === "connected";
  const guide = !preset;
  const native = tool.bridge === "native";
  const Icon =
    tool.category === "engine"
      ? Gamepad2Icon
      : tool.id === "blender-mcp"
        ? BoxIcon
        : PaintbrushIcon;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bring the requested setup into the dialog's scrollport after its focus trap mounts
  useEffect(() => {
    if (focusEditor !== tool.id) return;
    const frame = requestAnimationFrame(() => {
      row.current?.querySelector("button")?.focus({ preventScroll: true });
      row.current?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusEditor, tool.id]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a local editor may close, so expire a check without polling or restarting its process
  useEffect(() => {
    if (check !== "connected") return;
    const timer = window.setTimeout(() => setCheck(undefined), 60_000);
    return () => window.clearTimeout(timer);
  }, [check]);

  const act = async (action: EditorConnectionRequest["action"]) => {
    if (readOnly || busy || custom || !preset) return;
    setBusy(true);
    setCheck(undefined);
    const result = await run({ environmentId, input: { id: tool.id, action } });
    setCheck(result._tag === "Failure" ? "failed" : result.value.state);
    if (!expanded && (result._tag === "Failure" || result.value.state === "offline")) toggle();
    setBusy(false);
  };
  const status = custom
    ? gt`Custom`
    : busy
      ? gt`Checking…`
      : check === "offline"
        ? gt`Not verified`
        : connected
          ? gt`Connected`
          : configured
            ? gt`Configured`
            : state === "off"
              ? gt`Off`
              : gt`Needs setup`;
  const name = tool.name;
  return (
    <div ref={row} className={cn("min-w-0 scroll-my-3 p-3", expanded && "bg-primary/5")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Icon className="size-5 shrink-0 text-primary max-sm:hidden" aria-hidden />
        <div className="min-w-0 flex-1 basis-40">
          <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
            {name}
            {pinned && (
              <Badge size="sm" variant="success">
                <T>For this game</T>
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {m(tool.description)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:justify-between">
          <span
            role="status"
            className={cn(
              "text-xs",
              connected ? "text-build-green dark:text-build-mint" : "text-muted-foreground",
            )}
          >
            {status}
          </span>
          {native && !custom && !readOnly && !configured && (
            <Button
              type="button"
              size="sm"
              aria-label={gt`Connect ${{ name }}`}
              disabled={busy}
              onClick={() => void act("connect")}
            >
              <PlugIcon aria-hidden />
              <T>Connect</T>
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={expanded}
            aria-controls={id}
            aria-label={gt`Setup guide for ${{ name }}`}
            onClick={toggle}
          >
            <T>Setup guide</T>
            <ChevronDownIcon className={cn(expanded && "rotate-180")} aria-hidden />
          </Button>
        </div>
      </div>
      <div hidden={!expanded} id={id} className="mt-3 space-y-2 text-xs leading-relaxed">
        <p>{m(tool.setup)}</p>
        {custom ? (
          <p>
            <T>You have a custom server. Manage it in Settings → Tools → MCP servers.</T>
          </p>
        ) : guide ? (
          <p>
            <T>Review the command before adding it. Build won’t install anything.</T>
          </p>
        ) : (
          <>
            {!native && (
              <code className="block rounded-md bg-background px-2 py-1.5 wrap-anywhere">
                {mcpServerTransportSummary(preset.transport)}
              </code>
            )}
            <p className="text-muted-foreground">
              <T>
                Check the bridge’s tool list. Connecting lets agents edit projects on this computer.
              </T>
            </p>
          </>
        )}
        {!custom && check === "offline" && (
          <p role="alert">
            {native ? (
              gt`Check that ${{ name }} is installed in its usual location, then try again.`
            ) : (
              <T>Open the editor, check its MCP settings and try again.</T>
            )}
          </p>
        )}
        {!custom && check === "failed" && (
          <p role="alert">
            <T>Couldn’t update the connection. Check Settings → Tools and try again.</T>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {!readOnly &&
            !custom &&
            (guide ? (
              <Button type="button" size="sm" variant="outline" onClick={add}>
                <T>Add server</T>
              </Button>
            ) : configured ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void act("check")}
                >
                  <RefreshCwIcon aria-hidden />
                  <T>Check connection</T>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void act("disable")}
                >
                  <T>Turn off</T>
                </Button>
              </>
            ) : native ? null : (
              <Button type="button" size="sm" disabled={busy} onClick={() => void act("connect")}>
                <PlugIcon aria-hidden />
                <T>Connect</T>
              </Button>
            ))}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => void ensureLocalApi().shell.openExternal(tool.docs)}
          >
            <ExternalLinkIcon aria-hidden />
            <T>Open guide</T>
          </Button>
        </div>
      </div>
    </div>
  );
}
