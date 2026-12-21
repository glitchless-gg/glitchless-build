import { T } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { use } from "react";
import { cn } from "../../lib/utils";
import { GameContext } from "./gameContext";

export function GameTasks({ compact = false }: { compact?: boolean }) {
  const work = use(GameContext)?.backgroundWork;
  if (!work?.backgroundTaskCount) return null;

  return (
    <details
      key={work.id}
      open
      className={cn("group/tasks mt-2 border-t text-xs", compact ? "px-2" : "px-3")}
    >
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-sm font-semibold text-primary focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <T>Background tasks</T>
        <span className="tabular-nums text-muted-foreground">{work.backgroundTaskCount}</span>
        <ChevronRightIcon
          aria-hidden
          className="ms-auto size-3.5 shrink-0 group-open/tasks:rotate-90"
        />
      </summary>
      <div className="flex min-w-0 items-start gap-2 pb-2">
        <span
          aria-hidden
          className={cn(
            "mt-0.5 [&_svg]:size-3.5",
            work.backgroundWaiting ? "text-warning-foreground" : "text-primary",
          )}
        >
          {work.icon}
        </span>
        <div className="min-w-0 flex-1 wrap-anywhere">
          <div className="font-medium">{work.title}</div>
          {work.description ? (
            <div className="mt-1 line-clamp-3 text-muted-foreground">{work.description}</div>
          ) : null}
          <div
            className={cn(
              "mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground",
              "[&>button]:min-h-7 [&>button]:min-w-11 [&>button]:justify-center [&>button]:rounded-sm [&>button:focus-visible]:underline pointer-coarse:[&>button]:min-h-11",
              "[&_[data-stop-work]]:ms-auto [&_[data-stop-work]]:text-destructive-foreground [&_[data-stop-work]:hover]:bg-destructive/10",
            )}
          >
            {work.actions}
          </div>
        </div>
      </div>
    </details>
  );
}
