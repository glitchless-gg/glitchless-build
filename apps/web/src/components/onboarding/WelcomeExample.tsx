import { useGT } from "gt-react";
import { PauseIcon, PlayIcon, RotateCcwIcon } from "lucide-react";
import { useId, useState } from "react";
import { cn } from "~/lib/utils";
import styles from "./welcomeExample.module.css";

const stages = 3;
const platforms = [
  { x: 0, y: 63, width: 29 },
  { x: 35, y: 70, width: 22 },
  { x: 63, y: 58, width: 31 },
];
const coins = [
  { x: 29, y: 33, delay: 0 },
  { x: 58, y: 38, delay: 1350 },
  { x: 77, y: 21, delay: 1910 },
];

// Show the same sprites as Crew studio on the tiny TV built into the studio illustration.
function Bot({ column, x, y, size }: { column: number; x: number; y: number; size: number }) {
  return (
    <svg x={x} y={y} width={size} height={size} viewBox={`${48 + column * 120} 169 48 54`}>
      <image
        href="/glitchless/crew.png"
        width="600"
        height="504"
        style={{ imageRendering: "pixelated" }}
      />
    </svg>
  );
}

function Screen() {
  const id = useId();
  return (
    <svg aria-hidden viewBox="0 0 975 325" className="absolute inset-0 size-full">
      <defs>
        <clipPath id={id}>
          <path d="M0 54Q0 6 14 4Q40 0 82 1Q94 1 92 14L88 74Q87 85 78 85Q10 84 4 78Q0 74 0 54Z" />
        </clipPath>
        <linearGradient id={id + "-sky"} x2="0" y2="1">
          <stop stopColor="currentColor" className={styles.sky} />
          <stop offset="1" stopColor="currentColor" className={styles.horizon} />
        </linearGradient>
      </defs>
      <g transform="translate(754 120)" clipPath={`url(#${id})`}>
        <path fill={`url(#${id}-sky)`} d="M0 0H94V86H0Z" />
        <g shapeRendering="crispEdges">
          <path
            fill="currentColor"
            className={styles.cloud}
            d="M8 21h3v-3h4v-3h6v4h3v2h4v2H8zM57 17h4v-4h4v-3h7v4h4v3h5v2H57z"
          />
          <path
            fill="currentColor"
            className={styles.city}
            d="M0 65h17v-7h6v6h12V51h6v7h7v6h12V53h10v5h9v-5h14v34H0Z"
          />
          <g className={styles.cast}>
            <Bot column={1} x={10} y={34} size={23} />
            <Bot column={2} x={61} y={34} size={23} />
          </g>
          {platforms.map(({ x, y, width }) => (
            <g key={x} transform={`translate(${x} ${y})`}>
              <g
                className={cn(styles.tile, "text-build-sky")}
                style={{ animationDelay: `${x * 10}ms` }}
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <rect width={width} height="28" fill="currentColor" className={styles.brick} />
                <path
                  d={`M0 11H20V19H10V5M20 11H${width}`}
                  fill="none"
                  stroke="currentColor"
                  className={styles.joint}
                />
                <rect width={width} height="6" fill="currentColor" className={styles.turf} />
                <path d={`M1 2h${width - 2}`} stroke="currentColor" className={styles.edge} />
              </g>
            </g>
          ))}
          {coins.map(({ x, y, delay }) => (
            <g key={x} transform={`translate(${x} ${y})`}>
              <g className={styles.coin} style={{ animationDelay: `${delay}ms` }}>
                <rect
                  x="-4"
                  y="-5"
                  width="8"
                  height="11"
                  rx="4"
                  fill="currentColor"
                  className={styles.token}
                  stroke="var(--color-build-sky)"
                  strokeWidth="1.5"
                />
                <path d="M-1-3v5" stroke="currentColor" className={styles.glint} strokeWidth="2" />
              </g>
            </g>
          ))}
          <g className={styles.jumper}>
            <Bot column={0} x={-11} y={-23} size={23} />
          </g>
        </g>
      </g>
    </svg>
  );
}

/** A single, silent example. Nothing in this illustration invokes a tool or uses the draft. */
export function WelcomeExample({ suspended }: { readonly suspended: boolean }) {
  const gt = useGT();
  const captionId = useId();
  const [paused, setPaused] = useState(false);
  const [stage, setStage] = useState(() =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ? stages : 0,
  );
  const finished = stage >= stages;
  const captions = [
    gt`Glitchy gathers the crew`,
    gt`The crew builds a level`,
    gt`You play the first version`,
  ];
  const Icon = finished ? RotateCcwIcon : paused ? PlayIcon : PauseIcon;
  return (
    <div className={styles.example} data-paused={paused || suspended}>
      <div className={cn(styles.art, "pointer-events-none")}>
        <img
          src="/glitchless/studio.webp"
          alt=""
          width="975"
          height="325"
          fetchPriority="high"
          className="block size-full"
        />
        {!finished && <Screen />}
      </div>
      <div
        className={cn(
          styles.caption,
          "flex items-center justify-center gap-2 text-sm text-build-ice",
        )}
      >
        <button
          type="button"
          className="group flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-2 text-left focus-visible:outline-2 focus-visible:outline-build-mint"
          aria-describedby={captionId}
          aria-label={finished ? gt`Replay example` : paused ? gt`Play example` : gt`Pause example`}
          onClick={() => {
            if (finished) {
              setStage(0);
              setPaused(false);
            } else {
              setPaused(!paused);
            }
          }}
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-full border border-white/25 bg-build-sky text-build-mint group-hover:border-build-mint">
            <Icon aria-hidden className="size-4" />
          </span>
          <span className="font-medium text-build-mint">{gt`Example`}</span>
          <span aria-hidden>·</span>
          <span id={captionId} className="grid">
            {captions.map((caption, i) => (
              <span
                key={caption}
                className="col-start-1 row-start-1 self-center"
                style={{ visibility: i === Math.min(stage, stages - 1) ? "visible" : "hidden" }}
              >
                {caption}
              </span>
            ))}
            {!finished && (
              <span
                aria-hidden
                className={cn(
                  styles.progress,
                  "col-start-1 row-start-1 self-end rounded-full bg-build-mint",
                )}
                onAnimationIteration={() => setStage((step) => step + 1)}
                onAnimationEnd={() => setStage(stages)}
              />
            )}
          </span>
        </button>
      </div>
    </div>
  );
}
