import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  GAME_SPENDING_LIMIT,
  type GameSpending as Spending,
  isManagedSettingPath,
} from "@t3tools/contracts";
import { productionTools } from "@t3tools/shared/glitchlessCrew";
import { gameProviders } from "@t3tools/shared/glitchless";
import { T, useGT, useMessages } from "gt-react";
import { use, useState, type ReactNode } from "react";
import { useManagedPolicy } from "../../state/managedPolicy";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { GameContext } from "./gameContext";
import { spendingRequest } from "./gameReply";

/** The creator's own OK for paid tools in this game. Nothing an agent can call changes it. */
export function GameSpending({
  game: { environmentId, id },
  asked,
  children,
}: {
  game: EnvironmentProject;
  /** In chat, the services Glitchy named. The rest wait behind a button. */
  asked?: readonly string[];
  /** What to offer once limits are saved from chat. */
  children?: (limits: string) => ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const policy = useManagedPolicy(environmentId);
  const canEdit =
    useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId)) &&
    !isManagedSettingPath(policy, "projectSettingsOverrides");
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const save = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [edits, setEdits] = useState<Spending>({});
  const [busy, setBusy] = useState(false);
  const [all, showAll] = useState(false);
  const [done, setDone] = useState(false);
  if (!settings) return null;
  const saved = settings.projectSettingsOverrides[id]?.spending ?? {};
  const connected: readonly string[] = productionTools(settings);
  const tools = gameProviders.filter(({ id, name }) => connected.includes(name) || saved[id]);
  if (tools.length === 0) return null;
  const valueOf = (tool: string) => edits[tool] ?? saved[tool] ?? "";
  const changed = tools.some((tool) => valueOf(tool.id).trim() !== (saved[tool.id] ?? ""));
  const allowed = tools.filter((tool) => saved[tool.id]).map(({ name }) => name);
  const named = asked && !all ? tools.filter((tool) => asked.includes(tool.id)) : [];
  const shown = named.length > 0 ? named : tools;
  const limits = shown.flatMap((tool) =>
    saved[tool.id] ? [`${tool.name}: ${saved[tool.id]}`] : [],
  );
  const submit = async () => {
    const spending = Object.fromEntries(
      tools.flatMap((tool) => {
        const limit = valueOf(tool.id).trim();
        return limit ? [[tool.id, limit]] : [];
      }),
    );
    setBusy(true);
    const result = await save({
      environmentId,
      input: {
        patch: {
          projectSettingsOverrides: {
            [id]: { ...settings.projectSettingsOverrides[id], spending },
          },
        },
      },
    });
    setBusy(false);
    if (result._tag === "Failure")
      toastManager.add({
        type: "error",
        title: gt`Couldn't save the spending limits`,
        description: formatEnvironmentQueryError(result.cause, messages),
      });
    else {
      setEdits({});
      setDone(true);
    }
  };
  return (
    <details open={!!asked} className="rounded-lg border bg-muted/30 px-3 text-left">
      <summary className="cursor-pointer py-2.5 text-sm font-medium focus-visible:outline-ring">
        <T>Paid tools</T>
        <span className="ml-2 font-normal text-muted-foreground">
          {allowed.length > 0 ? allowed.join(", ") : <T>Ask me first</T>}
        </span>
      </summary>
      <div className="flex flex-col gap-3 pb-3">
        <p className="text-xs text-muted-foreground">
          <T>
            Glitchy asks before it uses credits, unless you’ve approved spending in that chat. Set a
            limit to let Glitchy and its helpers use a tool in every chat for this game, and send
            this game’s art to it.
          </T>
        </p>
        {shown.map((tool) => (
          <label key={tool.id} className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2">
            <span className="truncate text-sm">{tool.name}</span>
            <Input
              size="sm"
              value={valueOf(tool.id)}
              maxLength={GAME_SPENDING_LIMIT}
              readOnly={busy || !canEdit}
              placeholder={gt`e.g. 200 credits a day`}
              onChange={(event) => {
                setDone(false);
                setEdits({ ...edits, [tool.id]: event.currentTarget.value });
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                // The question card sits inside the message box's own form.
                event.preventDefault();
                if (changed && canEdit && !busy) void submit();
              }}
            />
          </label>
        ))}
        {shown.length < tools.length && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="self-start"
            onClick={() => showAll(true)}
          >
            <T>Show all paid tools</T>
          </Button>
        )}
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            <T>
              Glitchy follows these limits, but Build can’t block a charge. Set a hard cap with the
              tool itself.
            </T>
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !canEdit || !changed}
            onClick={() => void submit()}
          >
            <T>Save limits</T>
          </Button>
        </div>
        {done && !changed && limits.length > 0 && children?.(limits.join("; "))}
      </div>
    </details>
  );
}

/** The same limits on a question card, which has its own answer buttons. */
export function SpendingQuestion({ text }: { text: string }) {
  const context = use(GameContext);
  const named = spendingRequest(text);
  if (!context || named.length === 0) return null;
  return (
    <GameSpending game={context.game} asked={named.map(({ id }) => id)}>
      {() => (
        <p role="status" className="text-xs">
          <T>Saved for every chat in this game. Answer above to continue.</T>
        </p>
      )}
    </GameSpending>
  );
}
