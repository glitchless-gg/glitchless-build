import { T, useGT } from "gt-react";
import { RotateCcwIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../ui/button";
import type { GameConcept } from "./gameReply";

export function GameConceptReply({ concept }: { concept: GameConcept }) {
  const gt = useGT();
  const lighting = concept === "ambient-occlusion" || concept === "bloom";
  const [enabled, enable] = useState(true);
  const [value, set] = useState(lighting ? 90 : concept === "coyote-time" ? 70 : 55);
  const frame = useRef<number | undefined>(undefined);
  const [title, description] = {
    "ambient-occlusion": [
      gt`Ambient occlusion`,
      gt`Look under the stones. The darker seams help them sit on the ground.`,
    ],
    bloom: [gt`Bloom`, gt`Light spills past the edges of the lanterns.`],
    "coyote-time": [
      gt`Coyote time`,
      gt`Jump a little after leaving the ledge. A short grace period can save the jump.`,
    ],
    hitstop: [gt`Hitstop`, gt`A brief pause on impact gives the hit more weight.`],
    "screen-shake": [
      gt`Screen shake`,
      gt`The camera jolts on impact while the crosshair stays still.`,
    ],
  }[concept];

  function stop() {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel the finite replay when the timeline unmounts this row.
  useEffect(
    () => () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    },
    [],
  );
  function replay() {
    stop();
    const start = performance.now();
    function step(now: number) {
      const next = Math.min(100, Math.round(Math.max(0, now - start) / 14));
      set(next);
      if (next < 100) frame.current = requestAnimationFrame(step);
    }
    frame.current = requestAnimationFrame(step);
  }

  return (
    <figure
      data-game-reply={concept}
      className="min-w-0 overflow-hidden rounded-xl border bg-card text-sm"
    >
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-2 px-3 py-2">
        <strong>{title}</strong>
        <span className="text-xs text-muted-foreground">
          <T>Interactive example</T>
        </span>
      </figcaption>
      <Valley concept={concept} strength={enabled ? value / 100 : 0} time={value / 100} />
      <div className="space-y-2 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant={!enabled ? "default" : "outline"}
            aria-pressed={!enabled}
            onClick={() => enable(false)}
          >
            <T>Without</T>
          </Button>
          <Button
            size="sm"
            variant={enabled ? "default" : "outline"}
            aria-pressed={enabled}
            onClick={() => {
              enable(true);
              if (lighting && !value) set(90);
            }}
          >
            <T>With</T>
          </Button>
          {!lighting && (
            <div className="ml-auto motion-reduce:hidden">
              <Button variant="ghost" size="sm" onClick={replay}>
                <RotateCcwIcon className="size-3.5" aria-hidden />
                <T>Replay</T>
              </Button>
            </div>
          )}
        </div>
        <label className="flex items-center gap-3 text-xs text-muted-foreground">
          {lighting ? gt`Strength` : gt`Time`}
          <input
            type="range"
            min={0}
            max={100}
            value={lighting && !enabled ? 0 : value}
            onChange={(e) => {
              stop();
              const next = e.currentTarget.valueAsNumber;
              if (lighting) enable(next > 0);
              set(next);
            }}
            className="h-6 min-w-0 flex-1 cursor-pointer accent-primary"
          />
        </label>
        <p className="text-pretty">{description}</p>
      </div>
    </figure>
  );
}

function Valley({
  concept,
  strength,
  time,
}: {
  concept: GameConcept;
  strength: number;
  time: number;
}) {
  const id = useId();
  const jump = concept === "coyote-time";
  const contact = concept === "ambient-occlusion" ? strength : 0.72;
  const glow = concept === "bloom" ? strength : 0.46;
  const strike = concept === "hitstop" || concept === "screen-shake";
  const impact = 0.43;
  const elapsed = time - impact;
  const hit =
    concept === "hitstop" && strength && elapsed > 0 ? Math.max(0, elapsed - 0.16) : elapsed;
  const shake =
    concept === "screen-shake" && strength && elapsed >= 0 ? Math.max(0, 1 - elapsed * 3) : 0;
  // The ledge ends at x=125. The example registers the jump a little late, at x=140.
  const air = Math.max(0, time - 0.4);
  const arc = strength ? Math.max(0, 4 * (air / 0.46) * (1 - air / 0.46)) : 0;
  const heroX = jump ? 40 + time * 250 : strike ? Math.min(178, 52 + time * 295) : 176;
  const heroY = jump
    ? 95 + (strength ? (arc ? 2 - 48 * arc : 0) : Math.min(60, 480 * Math.max(time - 0.34, 0) ** 2))
    : 95;
  const offset = `translate(${Math.round(9 * shake * Math.sin(95 * elapsed))},${Math.round(7 * shake * Math.cos(65 * elapsed))})`;
  const rock = (x: number, y: number, scale: number) => (
    <g transform={`translate(${x},${y}) scale(${scale})`}>
      <ellipse cy={1} rx={26} ry={6} fill={`url(#${id}-shadow)`} opacity={contact} />
      <path d="M-15 -1L-13 -15L-4 -22L10 -19L15 -9L14 0L-3 3Z" fill="var(--color-slate-500)" />
      <path d="M-13 -15L-4 -22L10 -19L3 -14Z" fill="var(--color-slate-300)" />
      <path d="M3 -14L10 -19L15 -9L14 0L-3 3Z" fill="var(--color-slate-700)" />
      <path
        d="M-15 -1L-14 -7L-4 -4L15 -7L14 0L-3 3Z"
        fill="var(--color-build-night)"
        opacity={contact * 0.68}
      />
    </g>
  );
  const ledge = (x: number, width: number) => (
    <g transform={`translate(${x},0)`}>
      <rect width={width} y={92} height={59} fill="var(--color-build-night)" />
      <rect width={width} y={95} height={16} fill="var(--color-slate-600)" />
      <rect width={width} y={89} height={13} rx={3} fill="var(--color-teal-700)" />
      <rect width={width} y={88} height={5} rx={2} fill="var(--color-emerald-200)" />
      {Array.from({ length: Math.floor(width / 33) }, (_, i) => (
        <path
          key={i}
          transform={`translate(${i * 33},0)`}
          d="M3 103H31L20 113L19 129L8 122Z"
          fill="var(--color-slate-700)"
        />
      ))}
    </g>
  );
  return (
    <svg viewBox="0 0 360 134" aria-hidden className="block w-full overflow-hidden bg-build-sky">
      <defs>
        <linearGradient id={id + "-sky"} x2="0" y2="1">
          <stop stopColor="var(--color-build-sky)" />
          <stop offset=".68" stopColor="var(--color-violet-400)" />
          <stop offset="1" stopColor="var(--color-orange-300)" />
        </linearGradient>
        <radialGradient id={id + "-shadow"}>
          <stop stopColor="var(--color-build-night)" />
          <stop offset=".55" stopColor="var(--color-build-night)" stopOpacity=".8" />
          <stop offset="1" stopColor="var(--color-build-night)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id + "-halo"}>
          <stop stopColor="var(--color-yellow-200)" />
          <stop offset=".3" stopColor="var(--color-amber-400)" stopOpacity=".8" />
          <stop offset="1" stopColor="var(--color-orange-400)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g transform={offset}>
        <rect x="-12" y="-12" width="384" height="160" fill={`url(#${id}-sky)`} />
        <circle cx="254" cy="34" r="17" fill="var(--color-amber-100)" />
        <path
          d="M-12 85L57 24L117 77L163 48L199 69L241 41L307 81L378 24V146H-12Z"
          fill="var(--color-indigo-900)"
        />
        <path
          d="M-8 65L53 59L91 81L152 74L187 91L240 79L275 58L373 65V150H-8Z"
          fill="var(--color-indigo-950)"
        />
        {[12, 32, 74, 108, 225, 299, 330, 356].map((x, i) => (
          <path
            key={x}
            transform={`translate(${x},96) scale(${i % 3 === 0 ? 1.3 : 0.85})`}
            fill="var(--color-build-sky)"
            d="M0 -61L-12 -34H-7L-18 -14H-9L-20 0H20L9 -14H18L7 -34H12Z"
          />
        ))}
        {jump ? (
          <>
            {ledge(-12, 137)}
            {ledge(235, 137)}
          </>
        ) : (
          ledge(-12, 384)
        )}
        {[59, 300].map((x) => (
          <g key={x} transform={`translate(${x},0)`}>
            <path d="M0 91V51H16V58" stroke="var(--color-build-sky)" strokeWidth="4" fill="none" />
            <path d="M8 59L16 55L24 59V74L16 79L8 74Z" fill="var(--color-amber-300)" />
            <circle cx="16" cy="66" r="42" opacity={glow} fill={`url(#${id}-halo)`} />
            <rect x="11" y="59" width="10" height="14" rx="3" fill="var(--color-yellow-100)" />
          </g>
        ))}
        {rock(13, 96, 1.45)}
        {rock(32, 98, 0.64)}
        {rock(342, 94, 1.16)}
        {rock(322, 98, 0.74)}
        {!jump && (
          <>
            {rock(108, 94, 1.45)}
            {rock(126, 99, 0.86)}
            {rock(92, 99, 0.61)}
            {!strike && (
              <>
                {rock(237, 97, 1.71)}
                {rock(257, 99, 0.98)}
              </>
            )}
          </>
        )}
        {strike && (
          <g transform={`translate(${212 + Math.min(43, Math.max(0, hit) * 160)},92)`}>
            <path
              d="M-14 0V-14L-6 -24L7 -26L15 -13V0Z"
              fill={hit >= 0 && hit < 0.05 ? "var(--color-yellow-50)" : "var(--color-rose-400)"}
            />
            <path
              d="M-9 -13L-5 -11M-1 -11L3 -13"
              stroke="var(--color-build-night)"
              strokeWidth={3}
            />
          </g>
        )}
        <g transform={`translate(${heroX},${heroY})`}>
          <ellipse cy={0} rx={18} ry={4} opacity={contact} fill={`url(#${id}-shadow)`} />
          <path d="M-3 -15L-31 -19L-24 -13L-33 -9L-2 -8Z" fill="var(--color-amber-400)" />
          <path d="M-8 -15H8V0H2V-4H-3V0H-9Z" fill="var(--color-build-night)" />
          <rect x="-11" y="-30" width="22" height="18" rx="6" fill="var(--color-teal-300)" />
          <rect x="-4" y="-25" width="16" height="10" rx="4" fill="var(--color-build-night)" />
          <path d="M1 -22V-18M8 -22V-18" stroke="var(--color-amber-50)" strokeWidth={2} />
          {strike && <path d="M7 -9L27 -15" stroke="var(--color-cyan-100)" strokeWidth="4" />}
        </g>
        {strike && hit >= 0 && hit < 0.18 && (
          <path
            fill="var(--color-yellow-100)"
            opacity={1 - hit / 0.18}
            d="M196 72L201 53L204 72L219 62L210 77L225 81L205 84L203 98L196 84L182 89L190 79L180 66Z"
          />
        )}
      </g>
      {concept === "screen-shake" && (
        <path d="M174 45H186M180 39V51" stroke="var(--color-white)" strokeWidth="2" />
      )}
    </svg>
  );
}
