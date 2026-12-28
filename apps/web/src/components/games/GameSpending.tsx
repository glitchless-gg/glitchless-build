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
import { useState } from "react";
import { useManagedPolicy } from "../../state/managedPolicy";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";

/** The creator's own OK for paid tools in this game. Nothing an agent can call changes it. */
export function GameSpending({ game: { environmentId, id } }: { game: EnvironmentProject }) {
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
  if (!settings) return null;
  const saved = settings.projectSettingsOverrides[id]?.spending ?? {};
  const connected: readonly string[] = productionTools(settings);
  const tools = gameProviders.filter(({ id, name }) => connected.includes(name) || saved[id]);
  if (tools.length === 0) return null;
  const valueOf = (tool: string) => edits[tool] ?? saved[tool] ?? "";
  const changed = tools.some((tool) => valueOf(tool.id).trim() !== (saved[tool.id] ?? ""));
  const allowed = tools.filter((tool) => saved[tool.id]).map(({ name }) => name);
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
    else setEdits({});
  };
  return (
    <details className="rounded-lg border bg-muted/30 px-3">
      <summary className="cursor-pointer py-2.5 text-sm font-medium focus-visible:outline-ring">
        <T>Paid tools</T>
        <span className="ml-2 font-normal text-muted-foreground">
          {allowed.length > 0 ? allowed.join(", ") : <T>Ask me every time</T>}
        </span>
      </summary>
      <form
        className="flex flex-col gap-3 pb-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <p className="text-xs text-muted-foreground">
          <T>
            Glitchy asks before it uses credits. Set a limit to let it use a tool for this game
            without asking, and send this game’s art to it. Leave blank to be asked every time.
          </T>
        </p>
        {tools.map((tool) => (
          <label key={tool.id} className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2">
            <span className="truncate text-sm">{tool.name}</span>
            <Input
              size="sm"
              value={valueOf(tool.id)}
              maxLength={GAME_SPENDING_LIMIT}
              readOnly={busy || !canEdit}
              placeholder={gt`e.g. 200 credits a day`}
              onChange={(event) => setEdits({ ...edits, [tool.id]: event.currentTarget.value })}
            />
          </label>
        ))}
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            <T>
              Glitchy follows these limits, but Build can’t block a charge. Set a hard cap with the
              tool itself.
            </T>
          </p>
          <Button type="submit" size="sm" variant="outline" disabled={busy || !canEdit || !changed}>
            <T>Save limits</T>
          </Button>
        </div>
      </form>
    </details>
  );
}
