import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { use, useState, type ReactNode } from "react";
import { ArrowUpRightIcon } from "lucide-react";
import { GameContext } from "./gameContext";
import { gameQuestion, gameInterview, visualQuestion } from "@t3tools/shared/gameDirection";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

export function GameQuestion({
  text,
  threadRef,
  children,
}: {
  text: string;
  threadRef: ScopedThreadRef | null | undefined;
  children: ReactNode;
}) {
  const game = use(GameContext);
  const gt = useGT();
  if (
    !threadRef ||
    !game?.onDraft ||
    threadRef.threadId !== game.threadRef?.threadId ||
    threadRef.environmentId !== game.game.environmentId
  )
    return children;

  const draft = (text: string) => {
    if (!game.onDraft?.(text))
      toastManager.add({
        type: "info",
        title: gt`The message box is busy. Try again when it’s ready.`,
      });
  };
  const batch = gameInterview(text);
  if (batch) return <Interview key={text} questions={batch} draft={draft} />;
  const prompt = gameQuestion(text);
  if (!prompt) return children;
  return (
    <div className="my-3 flex max-w-xl flex-col items-stretch gap-2 text-sm">
      <p className="mb-1 font-semibold wrap-anywhere">{prompt.question}</p>
      {prompt.options.map((option) => (
        <button
          key={option}
          type="button"
          className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2.5 text-left wrap-anywhere hover:border-primary/60 hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => draft(option)}
        >
          {option}
          <ArrowUpRightIcon className="size-4 shrink-0 text-primary" aria-hidden />
        </button>
      ))}
      {visualQuestion(prompt.question) && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => {
            draft(
              [
                "Zerg all " +
                  prompt.options.length +
                  " looks. Build an interactive HTML mockup with one take per agent, same camera and controls.",
                ...prompt.options.map((option) => "- " + JSON.stringify(option)),
              ].join("\n"),
            );
          }}
        >{gt`Try all ${{ count: prompt.options.length }} looks`}</Button>
      )}
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer py-1">
          <T>Show details</T>
        </summary>
        {children}
      </details>
    </div>
  );
}

function Interview({
  questions,
  draft,
}: {
  questions: NonNullable<ReturnType<typeof gameInterview>>;
  draft: (value: string) => void;
}) {
  const gt = useGT();
  const [answers, set] = useState<Record<string, string>>({});
  const pick = (key: string, value: string) => set((old) => ({ ...old, [key]: value }));
  return (
    <div className="my-4 grid max-w-xl gap-5 text-sm">
      {questions.map(({ question, options }, i) => (
        <fieldset className="min-w-0" key={question}>
          <legend className="mb-2 font-semibold wrap-anywhere">
            <span className="mr-2 text-primary">0{i + 1}</span>
            {question}
          </legend>
          <div className="flex flex-wrap gap-2">
            {options.map((label) => (
              <button
                type="button"
                key={label}
                aria-pressed={answers[question] === label}
                className="max-w-full cursor-pointer rounded-lg border bg-card px-3 py-2 text-left wrap-anywhere hover:border-primary/60 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
                onClick={() => pick(question, label)}
              >
                {label}
              </button>
            ))}
          </div>
          <input
            aria-label={question}
            className="mt-2 w-full rounded-md bg-muted/40 px-3 py-2 placeholder:text-muted-foreground"
            placeholder={gt`Or write your own…`}
            value={options.includes(answers[question] ?? "") ? "" : (answers[question] ?? "")}
            maxLength={240}
            onChange={(e) => pick(question, e.currentTarget.value)}
          />
        </fieldset>
      ))}
      <Button
        type="button"
        className="justify-self-start"
        onClick={() =>
          draft(
            questions
              .map(
                ({ question }) =>
                  question + " · " + (answers[question]?.trim() || "Glitchy, you decide."),
              )
              .join("\n"),
          )
        }
      >
        {questions.some((q) => answers[q.question]?.trim())
          ? gt`Draft answers`
          : gt`Let Glitchy decide`}
        <ArrowUpRightIcon />
      </Button>
    </div>
  );
}
