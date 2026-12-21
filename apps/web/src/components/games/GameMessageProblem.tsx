import { T, useGT } from "gt-react";
import { ComposerBanner } from "../chat/ComposerBanner";

// Closing a warning never submits the surrounding form or discards its draft.
export function GameMessageProblem({
  problem = "busy",
  dismiss,
}: {
  problem?: "busy" | "send";
  dismiss: () => void;
}) {
  const gt = useGT();
  return (
    <span className="flex min-w-0 basis-full items-center gap-1 text-xs text-warning-foreground">
      <span role={problem === "send" ? "alert" : "status"} className="min-w-0 flex-1 wrap-anywhere">
        {problem === "send" ? (
          <T>Couldn’t send. Your note is still here.</T>
        ) : (
          <T>The message box is busy. Try again when it’s ready.</T>
        )}
      </span>
      <ComposerBanner.Dismiss type="button" aria-label={gt`Dismiss notice`} onClick={dismiss} />
    </span>
  );
}
