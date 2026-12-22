import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";

import {
  ComposerDictationLevel,
  ComposerDictationLevelPill,
  ComposerSpeechControls,
  ComposerSpeechNotice,
  resolveSpeechPresentation,
} from "~/components/chat/ComposerSpeechButton";
import { VoiceInputSetup } from "~/components/chat/VoiceInputSetup";
import { cn } from "~/lib/utils";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useDictationShortcut } from "./useDictationShortcut";
import {
  useEnvironmentSpeechInput,
  type VoiceInputPersistentDraft,
} from "./useEnvironmentSpeechInput";

/** Binds dictation to a plain text draft; the shortcut targets it only while it has focus. */
export function useTextFieldSpeech(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId?: ProjectId | null | undefined;
  readonly ownerKey: string;
  readonly label?: string | null | undefined;
  readonly persistentDraft?: VoiceInputPersistentDraft | undefined;
  readonly text: string;
  readonly textareaRef: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  /** Append without replacing a selection or reclaiming focus from a game. */
  readonly appendOnly?: "single-line" | "multiline";
  readonly offerSetup?: boolean;
  readonly onTextChange: (text: string) => void;
  readonly disabled?: boolean | undefined;
}) {
  const latest = useRef(input);
  const appended = useRef<string | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes committed field callbacks to the asynchronous recording controller
  useLayoutEffect(() => {
    latest.current = input;
    const field = input.textareaRef.current;
    if (field && appended.current === input.text) {
      // Show the dictated ending without taking keyboard focus out of the game.
      field.scrollTo({ top: field.scrollHeight, behavior: "instant" });
      appended.current = undefined;
    }
  });
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const speech = useEnvironmentSpeechInput({
    environmentId: input.environmentId,
    projectId: input.projectId,
    ownerKey: input.ownerKey,
    label: input.label,
    persistentDraft: input.persistentDraft,
    disabled: input.disabled,
    offerSetup: input.offerSetup ?? false,
    readsActivity: false,
    readDraft: () => {
      const field = latest.current.textareaRef.current;
      if (latest.current.appendOnly) {
        const text = field?.value ?? latest.current.text;
        return { text, selection: { start: text.length, end: text.length } };
      }
      const cursor = field?.selectionStart ?? latest.current.text.length;
      return {
        text: field?.value ?? latest.current.text,
        selection: { start: cursor, end: field?.selectionEnd ?? cursor },
      };
    },
    commitDraft: (text, selection) => {
      if (latest.current.appendOnly) {
        const field = latest.current.textareaRef.current;
        if (!field?.isConnected) return;
        // Validate the whole draft at submission. A spoken ending can't be recovered after clipping.
        appended.current =
          latest.current.appendOnly === "single-line" ? text.replace(/[\r\n]+/g, " ") : text;
        latest.current.onTextChange(appended.current);
        return;
      }
      latest.current.onTextChange(text);
      window.requestAnimationFrame(() => {
        const field = latest.current.textareaRef.current;
        if (!field || !field.isConnected) return;
        field.focus({ preventScroll: true });
        field.setSelectionRange(selection.start, selection.end);
      });
    },
  });
  const shortcutLabel = useDictationShortcut({
    keybindings,
    speech,
    disabled: input.disabled ?? false,
    terminalOpen: false,
    modelPickerOpen: false,
    targetRef: input.textareaRef,
  });
  return { ...speech, ownerKey: input.ownerKey, shortcutLabel };
}

export type TextFieldSpeech = ReturnType<typeof useTextFieldSpeech>;

export function TextFieldSpeechMeter({
  speech,
  overlay = false,
}: {
  speech: TextFieldSpeech;
  overlay?: boolean;
}) {
  const m = useMessages();
  const { phase } = speech.state;
  const recording = phase === "recording";
  if (!recording && phase !== "transcribing" && phase !== "preparing") return null;
  return (
    <div
      role="status"
      className={cn(
        "pointer-events-none flex min-w-0 items-center gap-2 rounded-md bg-card px-3 text-xs font-medium ring-1 ring-primary/50 ring-inset",
        overlay ? "absolute inset-0" : "h-8 flex-1",
      )}
    >
      {recording && <span className="size-2 shrink-0 rounded-full bg-destructive" aria-hidden />}
      <span className="truncate">
        {resolveSpeechPresentation(speech.state, speech.download ?? null, m).status}
      </span>
      {phase !== "preparing" && (
        <ComposerDictationLevel ownerKey={speech.ownerKey} live={recording} size="compact" />
      )}
    </div>
  );
}

export function TextFieldSpeechControls({
  speech,
  disabled = false,
  floatingStatus = false,
}: {
  speech: TextFieldSpeech;
  disabled?: boolean;
  floatingStatus?: boolean;
}) {
  return (
    <>
      {speech.available || speech.state.phase !== "idle" ? (
        <ComposerSpeechControls
          size="compact"
          floatingStatus={floatingStatus}
          state={speech.state}
          shortcutLabel={speech.shortcutLabel}
          disabled={disabled}
          onStart={() => void speech.start()}
          onPrewarm={speech.prewarm}
          onStop={() => void speech.stop()}
          onCancel={speech.cancel}
          onSkipPostProcessing={speech.skipPostProcessing}
        />
      ) : null}
      {floatingStatus && (
        <ComposerSpeechNotice
          inline
          state={speech.state}
          download={speech.download ?? null}
          disabled={disabled}
          onStart={() => void speech.start()}
          onCancel={speech.cancel}
          onCancelDownload={() => void speech.setup.cancelDownload()}
          onSkipPostProcessing={speech.skipPostProcessing}
        />
      )}
      <VoiceInputSetup
        environmentId={speech.transcriptionEnvironmentId}
        open={speech.setup.open}
        step={speech.setup.step}
        status={speech.status}
        model={speech.setup.model}
        language={speech.setup.language}
        downloading={speech.setup.downloading}
        error={speech.setup.error}
        onOpenChange={speech.setup.setOpen}
        onRetryCatalog={speech.setup.retryCatalog}
        onDownload={() => void speech.setup.download()}
        onCancelDownload={() => void speech.setup.cancelDownload()}
        onStartRecording={() => void speech.setup.startRecording()}
      />
    </>
  );
}

/**
 * Wraps a dictated textarea. From the start of a recording until its transcript lands, a row of
 * level bars stands in for an empty field, which keeps its place and height underneath. A field
 * that already had text stays readable. The compact citation popup puts its level next to Stop.
 */
export function TextFieldDictationCover({
  speech,
  inset = "field",
  children,
}: {
  speech: TextFieldSpeech | undefined;
  /** `field` lines the bars up with a Textarea's text; `flush` with a bare, unpadded textarea. */
  inset?: "field" | "flush";
  children: ReactNode;
}) {
  const phase = speech?.state.phase;
  const hadText = speech?.draftHadText === true;
  const covers =
    !hadText && (phase === "recording" || phase === "transcribing" || phase === "post-processing");
  const levelFloats =
    inset === "field" && hadText && (phase === "recording" || phase === "transcribing");
  return (
    <div
      className={cn(
        "relative",
        covers &&
          "[&_textarea]:text-transparent [&_textarea]:caret-transparent [&_textarea]:placeholder:text-transparent",
      )}
    >
      {children}
      {speech && covers ? (
        <div
          className={cn(
            "pointer-events-none absolute inset-0 flex items-center",
            inset === "field" ? "px-3" : "px-1",
          )}
        >
          <ComposerDictationLevel ownerKey={speech.ownerKey} live={phase === "recording"} />
        </div>
      ) : null}
      {speech && levelFloats ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-full z-20 mb-1 flex justify-center">
          <ComposerDictationLevelPill ownerKey={speech.ownerKey} live={phase === "recording"} />
        </div>
      ) : null}
    </div>
  );
}

/** Render-prop form for editors that only sometimes have an environment to dictate on. */
export function SpeechTextField({
  children,
  ...input
}: Parameters<typeof useTextFieldSpeech>[0] & {
  children: (speech: TextFieldSpeech) => ReactNode;
}) {
  return children(useTextFieldSpeech(input));
}
