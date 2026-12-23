import { type EnvironmentId, isManagedSettingPath } from "@t3tools/contracts";
import {
  type GameSkill,
  enabledGameSkill,
  gameGuide,
  gameSkills,
  toggleGameSkill,
} from "@t3tools/shared/gameSkills";
import { T, useGT, useMessages } from "gt-react";
import { BookOpenIcon, ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import { useManagedPolicy } from "../../state/managedPolicy";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";

export function useSkillLabels() {
  const gt = useGT();
  return {
    "first-playable": gt`First playable`,
    hypercook: gt`Hypercook`,
    "game-historian": gt`Game Historian`,
    "game-debug": gt`Local debugging`,
    "game-ui-design": gt`Game UI`,
    "crew-theme": gt`Crew themes`,
    "godot-mobile-dev": gt`Godot mobile`,
    "codex-image-generation": gt`Codex images`,
    "antigravity-image-generation": gt`Antigravity images`,
    "game-media": gt`Creative tools`,
    "game-asset-production": gt`3D asset production`,
    "anime-characters": gt`Anime characters`,
    "realistic-humans": gt`Realistic humans`,
    "photoreal-scenes": gt`Photorealistic scenes`,
    "game-art-review": gt`Art review`,
    "character-motion": gt`Character motion`,
    "motion-reference": gt`Motion reference`,
    "video-to-game": gt`Video to game`,
    "glitchless-playtest": gt`Playtesting`,
    "itch-publish": gt`Publish to itch.io`,
    "glitchless-triage": gt`Player insights`,
    "glitchless-setup": gt`Glitchless setup`,
  } satisfies Record<GameSkill, string>;
}

export function GameSkills({
  environmentId,
  disabled,
  readOnly,
  expanded,
}: {
  environmentId: EnvironmentId;
  disabled: readonly string[];
  readOnly: boolean;
  expanded?: boolean | undefined;
}) {
  const gt = useGT();
  const labels = useSkillLabels();
  const messages = useMessages();
  const policy = useManagedPolicy(environmentId);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(expanded === true);
  const save = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const count = gameSkills.filter((skill) => enabledGameSkill(skill, disabled)).length;
  const change = async (skill: GameSkill, value: boolean) => {
    if (busy || readOnly || isManagedSettingPath(policy, "disabledSkills")) return;
    setBusy(true);
    const result = await save({
      environmentId,
      input: { patch: { disabledSkills: toggleGameSkill(skill, disabled, value) } },
    });
    setBusy(false);
    if (result._tag === "Failure")
      toastManager.add({
        type: "error",
        title: gt`Couldn't update game skills`,
        description: formatEnvironmentQueryError(result.cause, messages),
      });
  };
  return (
    <section className="rounded-xl border bg-card/40">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full cursor-pointer items-center gap-2 rounded-xl p-3 text-left hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <BookOpenIcon className="size-4 shrink-0 text-primary" aria-hidden />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-semibold">
            <T>Game skills</T>
          </span>
          <span className="text-xs text-muted-foreground">
            <T>UI, Godot, image generation and playtesting</T>
          </span>
        </span>
        <span className="shrink-0 text-xs font-medium text-primary">{gt`${{ count }} enabled`}</span>
        <ChevronDownIcon className={open ? "size-4 rotate-180" : "size-4"} aria-hidden />
      </button>
      {open && (
        <div className="divide-y px-3 pb-2">
          <p className="pb-3 text-xs leading-relaxed text-muted-foreground">
            <T>
              Build suggests up to two guides per request, plus SDK setup for new games. Codex and
              Antigravity can use their own image tools when available. Access and usage limits
              depend on the agent. These switches apply across games on this computer.
            </T>
          </p>
          {gameSkills.map((skill) => {
            const guide = gameGuide(skill);
            return (
              <div key={skill} className="flex items-start gap-3 py-2">
                <details className="group/guide min-w-0 flex-1">
                  <summary className="flex cursor-pointer list-none flex-wrap items-center gap-1 rounded-sm py-1 text-sm hover:text-primary [&::-webkit-details-marker]:hidden">
                    {labels[skill]}
                    <ChevronDownIcon
                      className="size-3.5 text-muted-foreground group-open/guide:rotate-180"
                      aria-hidden
                    />
                  </summary>
                  <div className="space-y-2 pb-1 text-xs leading-relaxed wrap-anywhere">
                    <code className="break-all select-all text-primary">${skill}</code>
                    <p>{guide.description}</p>
                    <div className="space-y-2 text-muted-foreground">
                      {guide.body
                        .split("\n\n")
                        .slice(1)
                        .map((block) =>
                          block.startsWith("## ") ? (
                            <h4 key={block} className="font-semibold text-foreground">
                              {block.slice(3)}
                            </h4>
                          ) : (
                            <p key={block} className="whitespace-pre-line">
                              {block}
                            </p>
                          ),
                        )}
                    </div>
                  </div>
                </details>
                <Switch
                  className="mt-1"
                  size="sm"
                  aria-label={labels[skill]}
                  checked={enabledGameSkill(skill, disabled)}
                  disabled={readOnly || busy || isManagedSettingPath(policy, "disabledSkills")}
                  onCheckedChange={(value) => void change(skill, value)}
                />
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
