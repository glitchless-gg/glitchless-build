import { T, useGT } from "gt-react";
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  GaugeIcon,
  MessageCircleQuestionIcon,
  ShieldCheckIcon,
  UserRoundIcon,
  WifiOffIcon,
} from "lucide-react";
import { useId, useState } from "react";
import type { EnvironmentId } from "@t3tools/contracts";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { ComputerName } from "./ComputerName";
import type { StudioItem } from "./gameActivity";

function useStudioSignals() {
  const gt = useGT();
  return {
    approval: { icon: ShieldCheckIcon, label: gt`Needs approval`, action: gt`Review` },
    input: {
      icon: MessageCircleQuestionIcon,
      label: gt`Waiting for your answer`,
      action: gt`Answer`,
    },
    request: { icon: UserRoundIcon, label: gt`Guest request`, action: gt`Review` },
    limited: { icon: GaugeIcon, label: gt`Usage limit reached`, action: gt`Open` },
    failed: { icon: CircleAlertIcon, label: gt`Run failed`, action: gt`Review` },
    ready: { icon: CheckCircle2Icon, label: gt`Finished work`, action: gt`Review` },
  };
}

export function StudioNotice({ kind }: { readonly kind: StudioItem["kind"] }) {
  const { icon: Icon, label } = useStudioSignals()[kind];
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-warning-foreground">
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  );
}

export function StudioAttention({
  queue,
  away,
  names,
  computers,
  broadcast,
  onOpen,
}: {
  readonly queue: readonly StudioItem[];
  readonly away: readonly { readonly id: EnvironmentId; readonly text: string }[];
  readonly names: ReadonlyMap<string, string>;
  /** Empty while there is only one computer, so its name isn't repeated on every row. */
  readonly computers: ReadonlyMap<EnvironmentId, string>;
  readonly broadcast: boolean;
  readonly onOpen: (thread: StudioItem["thread"]) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const labels = useStudioSignals();
  if (queue.length === 0 && away.length === 0) return null;
  const show = expanded ? queue : queue.slice(0, 3);
  return (
    <section className="sticky top-0 z-10 bg-background py-2" aria-label={gt`Inbox`}>
      <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
        <div className="flex min-h-10 items-center gap-2 px-4">
          <h2 className="font-build text-base font-semibold">
            <T>Inbox</T>
          </h2>
          {queue.length > 0 && (
            <span className="text-sm text-muted-foreground tabular-nums">{queue.length}</span>
          )}
          {queue.length > 3 && (
            <div className="ms-auto">
              <Button
                variant="ghost-muted"
                size="compact"
                aria-expanded={expanded}
                aria-controls={listId}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? gt`Show less` : gt`Show all`}
              </Button>
            </div>
          )}
        </div>
        <ul
          id={listId}
          className="max-h-[min(38dvh,20rem)] divide-y overflow-y-auto overscroll-contain border-t"
        >
          {show.map((item) => {
            const { icon: Icon, label, action } = labels[item.kind];
            const computer = computers.get(item.thread.environmentId);
            return (
              <li key={item.key}>
                <button
                  type="button"
                  className="group flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-start text-sm hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  onClick={() => onOpen(item.thread)}
                >
                  <Icon
                    aria-hidden
                    className={cn(
                      "size-4 shrink-0",
                      item.kind === "ready" ? "text-success-foreground" : "text-warning-foreground",
                    )}
                  />
                  <span className="grid min-w-0 flex-1 items-baseline gap-x-3 @2xl/studio:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
                    <span className="truncate font-semibold">
                      {names.get(item.game.projectKey)}
                    </span>
                    <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground @2xl/studio:text-sm">
                      <span className="truncate">{label}</span>
                      {computer && (
                        <ComputerName
                          name={computer}
                          className="max-w-1/2 shrink-0 truncate border-s ps-2"
                        />
                      )}
                      {!broadcast && item.thread.title && (
                        <span className="hidden min-w-0 flex-1 truncate border-s ps-2 text-xs @4xl/studio:block">
                          {item.thread.title}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1 font-medium text-primary">
                    {action}
                    <ArrowRightIcon className="size-3.5 rtl:rotate-180" aria-hidden />
                  </span>
                </button>
              </li>
            );
          })}
          {away.map(({ id, text }) => (
            <li
              key={id}
              className="flex items-center gap-3 px-4 py-2 text-sm text-muted-foreground"
            >
              <WifiOffIcon aria-hidden className="size-4 shrink-0" />
              <span className="min-w-0 wrap-anywhere">{text}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
