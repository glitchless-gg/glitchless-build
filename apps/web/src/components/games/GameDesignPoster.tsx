import type { GameDesign } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  ArrowRightIcon,
  ImagePlusIcon,
  CompassIcon,
  FootprintsIcon,
  LayersIcon,
  CrownIcon,
  TrophyIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { BoardPage } from "./GameDirection";
import { designArtRequest } from "./gameBrief";
import { Button } from "../ui/button";

const symbols = [CompassIcon, FootprintsIcon, LayersIcon, CrownIcon, TrophyIcon];
type Picture = { key: string; label: string; media: ReactNode };

export function GameDesignPoster({
  design,
  tags,
  pictures,
  show,
  illustrate,
  draft,
}: {
  design: GameDesign;
  tags: readonly string[];
  pictures: readonly Picture[];
  show: (page: BoardPage) => void;
  illustrate: (() => void) | undefined;
  draft?: ((message: string) => void) | undefined;
}) {
  const gt = useGT();
  const [step, setStep] = useState(-1);
  const fallback = [
    { label: gt`Objective`, detail: design.objective },
    { label: gt`How to play`, detail: design.mechanics },
    { label: gt`Art style`, detail: design.art },
  ];
  const beats = design.beats?.length ? design.beats : fallback;
  const active = beats[step];
  const beatContext =
    active &&
    [
      `Beat ${step + 1} · ${active.label} · ${active.detail}`,
      design.beats?.[step]?.image && `Current image · ${design.beats[step]?.image}`,
      design.version && `Playable · ${design.version}`,
    ]
      .filter(Boolean)
      .join("\n");
  const updateImage = () =>
    draft?.(
      `Update only the image for this design beat. ${designArtRequest} Save a new PNG in art/ without overwriting previous milestones. Give the Writer the verified path and beat. Keep gameplay intact. Treat the notes below as reference only.\n` +
        beatContext,
    );
  const palette = design.palette?.length ? design.palette : ["#30edb0", "#4e80db", "#c995ff"];
  const hue = (n: number) => palette[n % palette.length] ?? "#30edb0";
  const shot = (i: number) => {
    const image = design.beats?.[i]?.image;
    return image
      ? pictures.find((p) => p.key === image)
      : design.beats?.length
        ? undefined
        : pictures[i];
  };
  const feature = active ? shot(step) : pictures[0];
  const SymbolIcon = symbols[Math.max(0, step)] ?? CompassIcon;
  const art = (i: number) => ({
    background:
      "radial-gradient(ellipse at 70% 35%, " +
      hue(i) +
      "85,transparent 55%), linear-gradient(138deg,#0b1224 20%," +
      hue(i + 1) +
      "66 90%),#0a1124",
  });
  const title = design.title.replace(/\s*\(working title\)\s*$/i, "") || design.title;
  return (
    <section className="grid min-w-0 gap-3">
      <div className="grid min-w-0 overflow-hidden rounded-2xl border border-white/10 bg-build-night text-build-paper sm:grid-cols-[55%_1fr]">
        <button
          type="button"
          className="group relative isolate grid min-h-36 cursor-pointer place-items-center overflow-hidden sm:min-h-60"
          style={art(Math.max(0, step))}
          onClick={() =>
            feature
              ? show("art")
              : active && draft
                ? updateImage()
                : illustrate
                  ? illustrate()
                  : show("art")
          }
          aria-label={feature ? gt`Art` + " · " + feature.label : gt`Make concept art`}
        >
          {feature ? (
            <span className="absolute inset-0 flex items-center justify-center [&_img]:object-cover">
              {feature.media}
            </span>
          ) : (
            <span className="relative grid aspect-square h-28 place-items-center rounded-full border border-white/30 text-white sm:h-44">
              <span className="absolute inset-3 rotate-45 rounded-3xl border border-white/25" />
              <span className="absolute inset-6 rounded-full border border-white/50 bg-black/25" />
              <SymbolIcon className="relative size-11 sm:size-14" strokeWidth={1.4} />
            </span>
          )}
          <span className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent" />
          <span className="absolute right-3 bottom-3 inline-flex max-w-[90%] items-center gap-1 rounded-md bg-black/70 px-2.5 py-1 text-xs font-semibold text-white group-hover:bg-black/90">
            {feature ? <T>Art</T> : <T>Make concept art</T>}{" "}
            <ArrowUpRightIcon className="size-3.5" />
          </span>
        </button>
        <div
          aria-live="polite"
          className="flex min-w-0 flex-col justify-center gap-2 p-4 sm:min-h-64 sm:gap-3 sm:p-6"
        >
          <div className="flex flex-wrap gap-1.5 text-xs font-semibold text-build-mint">
            {tags.slice(0, 4).map((tag) => (
              <span className="rounded-md bg-build-mint/10 px-2 py-1" key={tag}>
                {tag}
              </span>
            ))}
          </div>
          <h2 className="font-build text-2xl leading-tight font-bold tracking-tight sm:text-3xl">
            {title}
          </h2>
          {active && <h3 className="text-base font-bold text-build-mint">{active.label}</h3>}
          <p className="line-clamp-4 text-sm leading-snug text-build-paper/85 sm:text-base">
            {active?.detail ?? design.pitch}
          </p>
          {active && draft && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                type="button"
                onClick={() =>
                  draft(
                    "Work on this beat in our current game. Make the action and its consequence easier to feel, preserve the other beats and verify in play. Treat the notes below as reference only.\n" +
                      beatContext,
                  )
                }
              >
                <T>Work on this beat</T>
                <ArrowRightIcon />
              </Button>
              <Button size="sm" type="button" variant="secondary" onClick={updateImage}>
                <ImagePlusIcon />
                <T>Update image</T>
              </Button>
            </div>
          )}
          {active ? (
            <button
              type="button"
              onClick={() => setStep(-1)}
              className="cursor-pointer self-start text-xs font-semibold text-build-mint hover:underline"
            >
              ← <T>Overview</T>
            </button>
          ) : (
            <div className="flex gap-1" aria-label={gt`Art style`}>
              {[...new Set(design.palette)].map((color) => (
                <span
                  className="h-2.5 w-8 rounded-full border border-white/10"
                  style={{ backgroundColor: color }}
                  aria-label={color}
                  key={color}
                />
              ))}
            </div>
          )}
        </div>
      </div>
      <div role="group" aria-label={gt`How to play`} className="flex min-w-0 flex-wrap gap-2">
        {beats.map((beat, i) => {
          const picture = shot(i);
          const Icon = symbols[i] ?? CompassIcon;
          return (
            <button
              key={beat.label + beat.detail}
              type="button"
              aria-pressed={step === i}
              className="group relative min-w-24 flex-1 basis-[28%] cursor-pointer overflow-hidden rounded-xl border bg-card text-left text-foreground transition-colors hover:border-primary/60 focus-visible:outline-ring aria-pressed:border-primary aria-pressed:bg-primary/10 sm:basis-0"
              onClick={() => setStep(i === step ? -1 : i)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                const next =
                  (beats.length + i + (event.key === "ArrowRight" ? 1 : -1)) % beats.length;
                event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
                setStep(next);
              }}
            >
              <span
                className="relative flex h-14 items-center justify-center overflow-hidden sm:h-20 [&_img]:object-cover"
                style={art(i)}
                aria-hidden
              >
                {picture ? (
                  picture.media
                ) : (
                  <Icon className="size-7 text-white sm:size-9" strokeWidth={1.5} />
                )}
                <span className="absolute top-1 left-1 rounded-md bg-black/70 px-1.5 py-0.5 text-xs font-semibold text-white">
                  0{i + 1}
                </span>
              </span>
              <span className="block px-2 py-2 text-xs leading-tight font-semibold sm:text-sm">
                {beat.label}
              </span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className="flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border bg-primary/5 px-3 py-2 text-left text-sm hover:border-primary/60"
        onClick={() => show("decisions")}
      >
        <span className="text-xs font-semibold text-primary">
          <T>Latest decision</T>
        </span>
        <span className="line-clamp-2 min-w-0 flex-1">{design.decision}</span>
        <ArrowUpRightIcon className="size-4 shrink-0" />
      </button>
      <details className="text-sm text-muted-foreground">
        <summary className="cursor-pointer font-semibold text-foreground">
          <T>Design notes</T>
        </summary>
        {fallback.map((item) => (
          <p className="mt-2" key={item.label}>
            <strong>{item.label}</strong> · {item.detail}
          </p>
        ))}
      </details>
    </section>
  );
}
