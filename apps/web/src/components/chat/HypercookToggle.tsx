import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ScopedThreadRef,
  ThreadToolOverrides,
} from "@t3tools/contracts";
import { enabledGameSkill, selectGameSkills } from "@t3tools/shared/gameSkills";
import { applyThreadToolOverrides } from "@t3tools/shared/agentTools";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { T, useGT } from "gt-react";
import { FlameIcon } from "lucide-react";
import { type DraftId, useComposerThreadDraft } from "~/composerDraftStore";
import { serverEnvironment } from "~/state/server";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerControl } from "./ComposerControl";

// The server reads the request from the message itself, so the switch writes the words it
// looks for. They stay in English in every language.
const request = "Hypercook: ";
const written = /^\s*hypercook:\s*/i;

export function HypercookToggle({
  environmentId,
  projectId,
  driver,
  overrides,
  draft,
  onPromptEdit,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly driver: ProviderDriverKind;
  readonly overrides: ThreadToolOverrides | undefined;
  readonly draft: ScopedThreadRef | DraftId;
  readonly onPromptEdit: (edit: (prompt: string) => string) => void;
}) {
  const gt = useGT();
  // Read here, not passed in: the prompt as a prop would rebuild the whole footer on every key.
  const { prompt } = useComposerThreadDraft(draft);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  if (!settings) return null;
  const { disabledSkills: disabled } = applyThreadToolOverrides(
    resolveProjectSettings(settings, projectId).settings,
    overrides,
  );
  if (!enabledGameSkill("hypercook", disabled)) return null;
  const on =
    written.test(prompt) ||
    selectGameSkills({ text: prompt, driver, disabled }).includes("hypercook");
  // Only the message's own words can turn it off again once the creator typed them.
  const typed = on && !written.test(prompt);
  const command = prompt.trimStart().startsWith("/");
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ComposerControl
            aria-label={gt`Hypercook`}
            aria-pressed={on}
            aria-disabled={typed || command || undefined}
            className="aria-pressed:text-hypercook-foreground aria-pressed:[&_svg]:fill-hypercook/60"
            onClick={() => {
              if (typed || command) return;
              onPromptEdit((text) =>
                written.test(text) ? text.replace(written, "") : request + text.trimStart(),
              );
            }}
          />
        }
      >
        <FlameIcon aria-hidden className={on ? "text-current" : undefined} />
        <span className="hidden @md/composer-surface:inline">
          <T>Hypercook</T>
        </span>
      </TooltipTrigger>
      <TooltipPopup side="top" className="max-w-64">
        {typed
          ? gt`Your message already asks for Hypercook.`
          : gt`Spend longer on this message: study references, play it, polish it, then do a second pass. Uses more time and tokens.`}
      </TooltipPopup>
    </Tooltip>
  );
}
