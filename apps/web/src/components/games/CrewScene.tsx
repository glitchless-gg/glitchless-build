import type {
  CrewTheme,
  GlitchlessCrew,
  OrchestrationV2TurnItemStatus,
  SpectatorDesk,
  ScopedThreadRef,
  RunId,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useBroadcastMode } from "~/broadcast/broadcastMode";
import { memo, useEffect, useState, type CSSProperties } from "react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useCrewTheme, type StudioEffect } from "./crewThemes";
import "./crewStudio.css";

export const CrewSprite = memo(function CrewSprite({
  mascot,
  pose = "idle",
}: {
  mascot: NonNullable<CrewTheme["mascot"]>;
  pose?: "idle" | "working" | "done";
}) {
  const rows = (pose !== "idle" && mascot[pose]) || mascot.rows;
  return (
    <canvas
      aria-hidden
      data-crew="mascot"
      data-pose={pose}
      width={rows.length}
      height={rows.length}
      ref={(canvas) => {
        const ctx = canvas?.getContext("2d");
        if (!ctx) return;
        ctx.clearRect(0, 0, rows.length, rows.length);
        for (const [y, row] of rows.entries()) {
          for (const [x, pixel] of [...row].entries()) {
            const color = mascot.colors[Number(pixel) - 1];
            if (!color) continue;
            ctx.fillStyle = color;
            ctx.fillRect(x, y, 1, 1);
          }
        }
      }}
    />
  );
});

function DeskSpeech({
  rows,
  leadBusy,
  theme,
  quiet,
}: {
  rows: readonly Seat[];
  leadBusy: boolean;
  theme: CrewTheme;
  quiet: boolean;
}) {
  const [turn, setTurn] = useState(0);
  const working = rows.filter((s) => s.status === "running").map((s) => s.role ?? "builder");
  if (leadBusy) working.unshift("lead");
  const done = !working.length && rows.find((s) => s.status === "completed");
  const role = done ? (done.role ?? "builder") : working[turn % working.length];
  const rotate = !quiet && working.length > 1;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Rotate only while multiple desks are speaking and motion is enabled.
  useEffect(() => {
    if (!rotate) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const timer = window.setInterval(() => {
      if (!reduced.matches && !document.hidden) setTurn((n) => n + 1);
    }, 4200);
    return () => window.clearInterval(timer);
  }, [rotate]);
  if (!role) return null;
  return (
    <span data-crew="quip" aria-hidden>
      {(theme.lines[role] ?? theme.lines.lead)[done ? 1 : 0]}
    </span>
  );
}

export type Seat = {
  readonly role?: SpectatorDesk["role"];
  readonly key: string;
  readonly status: OrchestrationV2TurnItemStatus | "idle";
  readonly active: boolean;
  readonly available?: boolean;
  readonly attention?: "approval" | "user_input" | null;
  readonly sortTimeMs: number;
  readonly title: string;
  readonly child?: { readonly ref: ScopedThreadRef; readonly runId: RunId } | undefined;
  readonly progress?: string | undefined;
  /** Explicit task label only. Desk titles can fall back to a prompt. */
  readonly assignment?: string | null | undefined;
  readonly gameSkills?: readonly string[] | undefined;
  readonly open?: () => void;
};
type Mode = GlitchlessCrew["mode"];

export function useCrewRoleLabels() {
  const gt = useGT();
  return {
    lead: gt`Glitchy`,
    writer: gt`Writer`,
    artist: gt`Artist`,
    gameplay: gt`Gameplay`,
    references: gt`Researcher`,
    builder: gt`Builder`,
  };
}

// The preview has illustrative helpers. A live room only seats tasks that exist.
export function CrewRoom({
  helpers,
  rows,
  maxDesks,
  leadBusy = false,
  preview = false,
  effect,
  theme,
  speech,
  pose,
}: {
  mode: Mode;
  helpers?: number | undefined;
  maxDesks?: number | undefined;
  rows: readonly Seat[];
  leadBusy?: boolean;
  preview?: boolean;
  effect: StudioEffect;
  theme?: CrewTheme | null;
  speech?: boolean;
  pose?: "idle" | "working" | "done";
}) {
  const selected = useCrewTheme();
  const style = theme === undefined ? selected : theme;
  const entrance = effect === "quiet" ? effect : (style?.effect ?? effect);
  const count = preview
    ? 3
    : Math.min(maxDesks ?? Infinity, Math.max(helpers ?? 0, rows.length) + 1);
  const columns = Math.min(count, 5);
  const center = Math.floor(columns / 2);
  const gt = useGT();
  const roles = useCrewRoleLabels();
  const broadcast = useBroadcastMode();
  const order = rows
    .toSorted(
      (a, b) =>
        Number(!!b.attention) - Number(!!a.attention) ||
        Number(b.active) - Number(a.active) ||
        Number(b.status === "waiting") - Number(a.status === "waiting") ||
        b.sortTimeMs - a.sortTimeMs,
    )
    .slice(0, count - 1)
    .toSorted((a, b) => a.key.localeCompare(b.key));
  return (
    <div
      data-crew="room"
      aria-hidden={preview || undefined}
      data-effect={entrance}
      style={
        {
          "--crew-accent": style?.accent,
          "--crew-width": Math.min(30, 100 / columns) + "%",
        } as CSSProperties
      }
    >
      {speech && style && (
        <DeskSpeech rows={order} leadBusy={leadBusy} theme={style} quiet={entrance === "quiet"} />
      )}
      {Array.from({ length: Math.ceil(count / columns) }, (_, row) => {
        const start = row * columns;
        const size = Math.min(columns, count - start);
        return (
          <div data-crew="row" key={start}>
            {Array.from({ length: size }, (_, col) => {
              // Seat helpers outward from Glitchy, then fill extra rows left to right.
              const lead = row === 0 && col === center;
              const n = row === 0 ? Math.abs(col - center) * 2 - Number(col < center) : start + col;
              const seat = order[n - 1];
              const signal =
                seat?.attention === "approval"
                  ? gt`Needs approval`
                  : seat?.attention === "user_input"
                    ? gt`Needs input`
                    : seat?.status === "waiting"
                      ? gt`Waiting`
                      : seat?.status === "failed"
                        ? gt`Failed`
                        : null;
              const task = broadcast ? roles[seat?.role ?? "builder"] : (seat?.title ?? "");
              const label = seat
                ? [gt`Open helper for ${{ task }}`, signal].filter(Boolean).join(" · ")
                : undefined;
              const status = preview
                ? pose === "done"
                  ? "completed"
                  : pose === "idle"
                    ? "idle"
                    : "running"
                : lead
                  ? leadBusy
                    ? "running"
                    : "idle"
                  : seat?.status;
              const busy = status === "running",
                starting = status === "pending";
              const lit = busy || starting || status === "waiting";
              return (
                <div
                  key={lead ? "lead" : (seat?.key ?? "seat-" + n)}
                  data-crew="station"
                  style={
                    {
                      "--crew-col": (n ? ((n - 1) % 4) + 1 : 0) * 25 + "%",
                      "--crew-delay": (n % 8) * 65 + "ms",
                      "--crew-start": ((size - 1) / 2 - col) * 100 + "%",
                    } as CSSProperties
                  }
                >
                  <div data-crew="desk" style={{ backgroundPositionY: lit ? "20%" : "0%" }} />
                  {status && (
                    <div data-arrive={!lead && (starting || busy)} data-crew="bot">
                      {style?.mascot ? (
                        <CrewSprite
                          mascot={style.mascot}
                          pose={busy ? "working" : status === "completed" ? "done" : "idle"}
                        />
                      ) : (
                        <div
                          data-crew="sprite"
                          data-busy={busy}
                          style={{
                            backgroundPositionY:
                              status === "waiting" || status === "failed"
                                ? "80%"
                                : status === "completed"
                                  ? "100%"
                                  : busy
                                    ? "60%"
                                    : "40%",
                          }}
                        />
                      )}
                    </div>
                  )}
                  {signal && (
                    <span
                      aria-hidden
                      className="absolute left-1/2 top-0 z-10 flex size-4 -translate-x-1/2 items-center justify-center rounded-full bg-build-night text-xs font-bold text-white ring-1 ring-inset ring-white/60 pointer-events-none"
                    >
                      {seat?.attention ? "!" : status === "failed" ? "×" : "…"}
                    </span>
                  )}
                  {seat?.open && (
                    <Tooltip>
                      <TooltipTrigger
                        aria-label={label}
                        onClick={seat.open}
                        render={
                          <button
                            type="button"
                            className="absolute inset-0 cursor-pointer rounded-md hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-ring"
                          />
                        }
                      />
                      <TooltipPopup>{label}</TooltipPopup>
                    </Tooltip>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export function CrewBanner({
  active,
  theme,
  preview = false,
}: {
  active: number;
  theme: CrewTheme | null;
  preview?: boolean;
}) {
  const gt = useGT();
  return (
    <div data-crew="banner">
      <div data-crew="squad">
        {[1, 2, 3].slice(0, active).map((i) => (
          <span key={i} style={{ "--bot": i } as CSSProperties}>
            {theme?.mascot && <CrewSprite mascot={theme.mascot} pose="done" />}
          </span>
        ))}
      </div>
      <div className="min-w-0">
        <strong>
          {active > 1
            ? (theme?.calls.swarm ?? <T>Swarm</T>)
            : (theme?.calls.cook ?? <T>Cooking</T>)}
        </strong>
        <div>{preview ? <T>Preview</T> : gt`${{ active }} active`}</div>
      </div>
      <span data-crew="streaks" />
    </div>
  );
}
