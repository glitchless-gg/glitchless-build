import { T, useGT } from "gt-react";
import { ArrowLeftIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { useState } from "react";
import type { CommandPaletteGroup } from "../CommandPalette.logic";
import { Button } from "../ui/button";

type Item = CommandPaletteGroup["items"][number];

// Artwork for these actions belongs to the launcher, never to the project.
function SourceArt({ kind }: { kind: "new" | "folder" | "friend" | "repository" }) {
  const tone = { new: "#3ce9b0", folder: "#78c4ff", friend: "#ffb27d", repository: "#c8a5ff" }[
    kind
  ];
  return (
    <span
      aria-hidden
      className="relative flex h-16 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-build-night sm:h-24 sm:w-full"
      style={{
        color: tone,
        backgroundImage:
          "radial-gradient(ellipse at 50% 80%,color-mix(in srgb,currentColor 28%,transparent),transparent 90%)",
      }}
    >
      <svg
        viewBox="0 0 64 38"
        className="h-full w-full transition-transform duration-200 motion-safe:group-hover:scale-110"
        shapeRendering="crispEdges"
      >
        <path
          fill="currentColor"
          opacity=".45"
          d="M5 10h3v1H5zM53 24h3v1h-3zM13 27h1v1h-1zM48 6h1v1h-1zM36 4h1v1h-1zM57 13h1v1h-1zM8 22h1v1H8z"
        />
        <path
          fill="currentColor"
          d="M10 14h2v-2h1v2h2v1h-2v2h-1v-2h-2zm39 3h2v-2h1v2h2v1h-2v2h-1v-2h-2z"
        />
        <path fill="var(--color-build-night)" opacity=".6" d="M19 31h26v2H19z" />
        {kind === "new" ? (
          <>
            <path
              fill="var(--color-build-green)"
              d="M19 16h3v-3h20v3h3v6h2v8h-7v-3H24v3h-7v-8h2z"
            />
            <path fill="currentColor" d="M19 13h3v-3h20v3h3v6h2v8h-7v-3H24v3h-7v-8h2z" />
            <path fill="var(--color-build-paper)" d="M22 10h20v2H22z" />
            <path
              fill="var(--color-build-night)"
              d="M23 16h3v-3h2v3h3v2h-3v3h-2v-3h-3zM35 17h3v3h-3zm4-3h3v3h-3z"
            />
            <path fill="var(--color-destructive)" d="M39 14h3v2h-3z" />
          </>
        ) : kind === "folder" ? (
          <>
            <path fill="currentColor" opacity=".58" d="M18 9h12v3h15v16H18z" />
            <path fill="var(--color-build-paper)" d="M21 14h22v10H21z" />
            <path fill="currentColor" d="M19 17h29v5h-2v5h-2v2H17v-6h2z" />
            <path fill="var(--color-build-ice)" d="M19 17h29v2H19z" />
            <path fill="currentColor" opacity=".58" d="M17 27h27v2H17z" />
          </>
        ) : kind === "friend" ? (
          <>
            <path fill="currentColor" d="M18 9h12v10H18zM16 21h15v9H16z" />
            <path fill="var(--color-build-ice)" d="M34 9h12v10H34zM33 21h15v9H33z" />
            <path
              fill="var(--color-build-night)"
              d="M21 12h2v3h-2zm4 0h2v3h-2zM37 12h2v3h-2zm4 0h2v3h-2z"
            />
            <path fill="var(--color-destructive)" d="M28 23h3v-1h2v1h3v3h-2v2h-4v-2h-2z" />
          </>
        ) : (
          <>
            <path fill="currentColor" opacity=".58" d="M21 10h4V7h14v3h4v21H21z" />
            <path fill="currentColor" d="M21 8h4V6h14v2h4v20H21z" />
            <path fill="var(--color-build-sky)" d="M24 9h16v15H24z" />
            <path
              fill="var(--color-build-ice)"
              d="M27 11h4v4h-1v3h4v-3h-1v-4h4v4h-1v5h-6v2h-2v-7h-1z"
            />
            <path fill="currentColor" opacity=".58" d="M27 26h10v2H27z" />
          </>
        )}
      </svg>
    </span>
  );
}

export function GameIntro({
  items,
  execute,
  back,
  close,
}: {
  items: readonly Item[];
  execute: (item: Item) => void;
  back: (() => void) | undefined;
  close: () => void;
}) {
  const gt = useGT();
  const [remote, setRemote] = useState(false);
  const fresh = items.find((i) => i.value.endsWith(":new"));
  const folder = items.find((i) => i.value.endsWith(":local"));
  const friend = items.find((i) => i.value.endsWith(":friend"));
  const repos = items.filter((i) => i !== fresh && i !== folder && i !== friend);
  const previous = remote ? () => setRemote(false) : back;
  const card =
    "group flex min-w-0 cursor-pointer items-center gap-3 rounded-xl border bg-card p-2 text-left transition-colors hover:border-primary/70 hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-ring sm:flex-col sm:items-stretch sm:gap-2 sm:pb-4";
  return (
    <div
      className="min-h-0 overflow-y-auto p-4 sm:p-5"
      onKeyDown={(e) => {
        if (e.key === "Backspace" && previous) {
          e.preventDefault();
          previous();
          return;
        }
        const buttons = Array.from(
          e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-source]:enabled"),
        );
        const delta =
          e.key === "ArrowRight" || e.key === "ArrowDown"
            ? 1
            : e.key === "ArrowLeft" || e.key === "ArrowUp"
              ? -1
              : 0;
        if (delta && buttons.length) {
          e.preventDefault();
          const index = buttons.findIndex((b) => b === e.target);
          buttons[index < 0 ? 0 : (index + delta + buttons.length) % buttons.length]?.focus();
        }
      }}
    >
      <div className="mb-4 flex items-center gap-2">
        {previous && (
          <Button size="icon-sm" variant="ghost" aria-label={gt`Back`} onClick={previous}>
            <ArrowLeftIcon />
          </Button>
        )}
        <h2 className="grow font-build text-2xl font-bold">
          {remote ? gt`Open repository` : gt`Add a game`}
        </h2>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={gt`Close`} onClick={close}>
          <XIcon />
        </Button>
      </div>
      {remote ? (
        <div className="grid gap-2">
          {repos.map((i) => (
            <div className="flex items-center gap-2 rounded-lg border bg-card pr-2" key={i.value}>
              <button
                type="button"
                data-source
                disabled={i.disabled}
                className="flex min-w-0 grow cursor-pointer items-center gap-3 rounded-lg p-3 text-left hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
                onClick={() => execute(i)}
              >
                {i.icon}
                <span className="min-w-0 grow">
                  <strong className="block text-sm">{i.title}</strong>
                  <span className="block text-xs break-words text-muted-foreground">
                    {i.description}
                  </span>
                </span>
                {!i.disabled && <ChevronRightIcon className="size-4" />}
              </button>
              {i.titleTrailingContent}
            </div>
          ))}
        </div>
      ) : (
        <div
          className={
            fresh && friend
              ? "grid gap-2 sm:grid-cols-4"
              : fresh || friend
                ? "grid gap-2 sm:grid-cols-3"
                : "grid gap-2 sm:grid-cols-2"
          }
        >
          {fresh && (
            <button data-source type="button" className={card} onClick={() => execute(fresh)}>
              <SourceArt kind="new" />
              <span className="px-1">
                <strong className="block text-sm">{fresh.title}</strong>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  <T>Start from an idea or let Glitchy guide you.</T>
                </span>
              </span>
            </button>
          )}
          {folder && (
            <button data-source type="button" className={card} onClick={() => execute(folder)}>
              <SourceArt kind="folder" />
              <span className="px-1">
                <strong className="block text-sm">{folder.title}</strong>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  {folder.description}
                </span>
              </span>
            </button>
          )}
          {friend && (
            <button data-source type="button" className={card} onClick={() => execute(friend)}>
              <SourceArt kind="friend" />
              <span className="px-1">
                <strong className="block text-sm">{friend.title}</strong>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  {friend.description}
                </span>
              </span>
            </button>
          )}
          {repos.length > 0 && (
            <button data-source type="button" className={card} onClick={() => setRemote(true)}>
              <SourceArt kind="repository" />
              <span className="px-1">
                <strong className="block text-sm">
                  <T>Repository</T>
                </strong>
                <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                  {repos.length > 1
                    ? gt`Paste a Git URL or choose a host.`
                    : gt`Clone a game from a remote URL`}
                </span>
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
