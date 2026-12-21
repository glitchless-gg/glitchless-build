import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { GAME_IDEA_MAX_LENGTH } from "~/commandPaletteBus";
import { cn } from "~/lib/utils";
import {
  TextFieldSpeechControls,
  TextFieldSpeechMeter,
  useTextFieldSpeech,
} from "~/speech/useTextFieldSpeech";
import { Button } from "../ui/button";

/** A draft only. The creator chooses how to start the game after setup. */
export function WelcomeIdea({
  environmentId,
  value,
  onChange,
  onBusyChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onBusyChange: (busy: boolean) => void;
}) {
  const gt = useGT();
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const label = gt`What game do you want to make?`;
  const full = value.length >= GAME_IDEA_MAX_LENGTH;
  const speech = useTextFieldSpeech({
    ownerKey: JSON.stringify(["welcome-idea", environmentId, id]),
    environmentId,
    textareaRef: field,
    label,
    text: value,
    onTextChange: (text) => {
      // Dictation bypasses maxLength. Keep the creator's text after the insertion.
      if (text.length <= GAME_IDEA_MAX_LENGTH) return onChange(text);
      const tail = value.slice(field.current?.selectionEnd ?? value.length);
      const keep = text.endsWith(tail) ? tail : "";
      onChange(
        text.slice(0, GAME_IDEA_MAX_LENGTH - keep.length).replace(/[\uD800-\uDBFF]$/, "") + keep,
      );
    },
    disabled: full,
    offerSetup: true,
  });
  const busy = speech.blocksSubmission;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- prevent leaving setup before the active recorder commits or discards the draft
  useLayoutEffect(() => {
    onBusyChange(busy);
  }, [busy, onBusyChange]);
  const notice =
    speech.state.phase === "error" || speech.state.phase === "post-processing" || speech.download;

  return (
    <div className="w-full min-w-0 space-y-2 text-start text-white">
      <label htmlFor={id} className="block text-base font-semibold">
        {label}
      </label>
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-build-ice/30 bg-build-sky px-3 py-2.5 focus-within:border-build-mint focus-within:ring-1 focus-within:ring-inset focus-within:ring-build-mint">
        <div className="relative min-w-0 flex-1 [--card:var(--color-build-sky)] [--contrast-foreground:var(--color-build-ice)] [--primary:var(--color-build-mint)]">
          <textarea
            ref={field}
            id={id}
            rows={2}
            placeholder={gt`A robot jumps across rooftops collecting coins…`}
            maxLength={GAME_IDEA_MAX_LENGTH}
            value={value}
            readOnly={speech.freezesEditor}
            onChange={(event) => onChange(event.currentTarget.value)}
            className="field-sizing-content block min-h-10 max-h-25 w-full resize-none placeholder:text-build-ice/60 bg-transparent text-base leading-5 wrap-anywhere outline-none"
          />
          <TextFieldSpeechMeter speech={speech} overlay />
        </div>
        <div
          className={cn(
            "flex min-w-0 items-center justify-end gap-3 [--secondary:var(--color-build-night)] [--contrast-secondary-foreground:var(--color-build-mint)] [--primary:var(--color-build-mint)]",
            notice
              ? "w-full"
              : "[--spacing:0.375rem] [--contrast-muted-foreground:var(--color-build-ice)] [--contrast-accent:var(--color-build-night)]",
          )}
        >
          <TextFieldSpeechControls speech={speech} disabled={full} floatingStatus />
          {busy && (
            <Button
              type="button"
              size="icon-xs-pill"
              variant="ghost"
              aria-label={gt`Discard recording`}
              onClick={speech.cancel}
            >
              <XIcon aria-hidden />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
