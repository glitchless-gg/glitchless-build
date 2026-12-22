import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { AuthDiagnosticsReadScope } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { msg, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, GaugeIcon } from "lucide-react";
import { useId, useState } from "react";

import { useBroadcastMode } from "../../broadcast/broadcastMode";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentsWithScope } from "../../state/session";
import { Button } from "../ui/button";
import { readUsagePagePreferences } from "../usage/usagePagePreferences";
import { type StudioQuotaRow, studioQuotaRows } from "./StudioQuota.logic";

export type { StudioQuotaRow } from "./StudioQuota.logic";

export function StudioQuota() {
  return useBroadcastMode() ? null : <ConnectedStudioQuota />;
}

function ConnectedStudioQuota() {
  const navigate = useNavigate();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const connected = [...presentations].flatMap(([environmentId, value]) =>
    value.connection.phase === "connected" ? [{ environmentId }] : [],
  );
  const readable = useEnvironmentsWithScope(connected, AuthDiagnosticsReadScope);
  const [preferences] = useState(readUsagePagePreferences);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const rows = studioQuotaRows(presentations, readable, preferences.hiddenProviders ?? [], now);
  return <StudioQuotaStrip rows={rows} onOpen={() => void navigate({ to: "/usage" })} />;
}

const paceLabels = {
  ahead: msg("Running hot"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

function QuotaMeter({ row }: { readonly row: StudioQuotaRow }) {
  const gt = useGT();
  const m = useMessages();
  const hot = row.pace === "ahead" || row.remaining === 0;
  return (
    <li className="grid min-w-0 grid-rows-[1fr_auto_auto] gap-1">
      <div className="flex min-w-0 items-baseline gap-1.5">
        <span className="max-w-[50%] truncate font-semibold">{row.provider}</span>
        <span className="min-w-0 flex-1 wrap-anywhere text-muted-foreground">{row.window}</span>
        <span className={cn("shrink-0 font-medium", hot && "text-warning-foreground")}>
          {row.remaining === null ? gt`Unavailable` : gt`${{ left: row.remaining }}% left`}
        </span>
      </div>
      <div aria-hidden className="h-1 overflow-hidden rounded-full bg-foreground/10">
        {row.remaining !== null && (
          <div
            className={cn("h-full rounded-full", hot ? "bg-warning-foreground" : "bg-primary")}
            style={{ width: `${row.remaining}%` }}
          />
        )}
      </div>
      <div className="flex min-w-0 flex-wrap justify-between gap-x-2 text-muted-foreground">
        {row.pace && (
          <span className={cn(hot && "text-warning-foreground")}>{m(paceLabels[row.pace])}</span>
        )}
        {row.resetInMs !== null && (
          <span className="ms-auto">{gt`resets in ${{ duration: formatDuration(row.resetInMs, m) }}`}</span>
        )}
      </div>
    </li>
  );
}

function StudioQuotaStrip({
  rows,
  onOpen,
}: {
  readonly rows: readonly StudioQuotaRow[];
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  if (rows.length === 0) return null;
  const tightest = rows.toSorted((a, b) => (a.remaining ?? 101) - (b.remaining ?? 101))[0]!;
  return (
    <section
      aria-label={gt`Usage limits`}
      data-broadcast-private={gt`Hidden in broadcast mode`}
      className="@container relative min-w-0 rounded-xl border bg-card text-xs tabular-nums"
    >
      <div className="flex flex-col px-3 @lg:flex-row @lg:items-center @lg:gap-4">
        <div className="flex min-h-11 min-w-0 items-center justify-between gap-2">
          <Button variant="ghost" size="compact" onClick={onOpen}>
            <GaugeIcon aria-hidden />
            {gt`Usage`}
            <ChevronRightIcon aria-hidden className="size-3 rtl:rotate-180" />
          </Button>
          <div className="flex min-w-0 items-center gap-1 @lg:hidden">
            {!expanded && tightest.remaining !== null && (
              <span
                className={cn(
                  "truncate",
                  (tightest.pace === "ahead" || tightest.remaining === 0) &&
                    "text-warning-foreground",
                )}
              >
                {gt`${{ label: tightest.provider }}: ${{ left: tightest.remaining }}% left`}
              </span>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={gt`Usage limits`}
              aria-expanded={expanded}
              aria-controls={id}
              onClick={() => setExpanded((open) => !open)}
            >
              <ChevronDownIcon aria-hidden className={cn(expanded && "rotate-180")} />
            </Button>
          </div>
        </div>
        <ul
          id={id}
          className={cn(
            "min-w-0 flex-1 grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-x-6 gap-y-3 pb-3 @lg:grid @lg:pt-3",
            expanded ? "grid" : "hidden",
          )}
        >
          {rows.map((row) => (
            <QuotaMeter key={row.provider} row={row} />
          ))}
        </ul>
      </div>
    </section>
  );
}
