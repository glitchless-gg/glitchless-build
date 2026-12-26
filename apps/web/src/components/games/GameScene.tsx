import type { GameTheme } from "@t3tools/shared/glitchlessLook";
import { T } from "gt-react";
import type { CSSProperties } from "react";
import {
  createVividThemeColors,
  getThemeColorVariable,
  THEME_COLOR_ROLES,
} from "../../themePalette";
import type { Cover } from "./coverStore";
import { CoverArt } from "./GameCover";
import { PixelWorld, type WorldGame } from "./PixelWorld";
import "./gameScene.css";

// Let the existing palette solver supply text, panel and action contrast. Restrict
// the result to the chat column so switching tabs or projects needs no global reset.
export function gameStyles(theme: GameTheme | null): CSSProperties | undefined {
  if (!theme) return undefined;
  const brightness = [1, 3, 5].map((i) => Number.parseInt(theme.canvas.slice(i, i + 2), 16));
  const [r = 0, g = 0, b = 0] = brightness;
  const mode = 299 * r + 587 * g + 114 * b < 128000 ? "dark" : "light";
  const colors = createVividThemeColors(mode, theme.canvas, theme.accent);
  const vars: Record<string, string> = {};
  for (const role of THEME_COLOR_ROLES) vars[getThemeColorVariable(role)] = colors[role];
  return { ...vars, colorScheme: mode };
}

export function GameScene({
  theme,
  cover,
  preview,
}: {
  readonly preview?: WorldGame;
  readonly theme: GameTheme;
  readonly cover: Cover | null;
}) {
  if (theme.scene === "plain") return null;
  return (
    <div
      aria-hidden
      className="container-unskipped"
      data-game-scene=""
      data-scene={theme.scene}
      data-moving={theme.motion}
    >
      {theme.scene === "world" ? <PixelWorld theme={theme} preview={preview} /> : null}
      {theme.scene === "cover" && cover ? <CoverArt value={cover} /> : null}
    </div>
  );
}

export function LookPreview({
  game,
  theme,
  cover,
}: {
  readonly game: WorldGame;
  readonly theme: GameTheme | null;
  readonly cover: Cover | null;
}) {
  return (
    <div
      data-game-theme={theme ? "preview" : undefined}
      style={gameStyles(theme)}
      className="relative isolate flex min-h-28 items-center gap-3 overflow-hidden rounded-xl border border-border bg-background p-3 text-foreground"
    >
      {theme ? <GameScene theme={theme} cover={cover} preview={game} /> : null}
      {theme?.scene === "world" ? (
        <div className="h-36" />
      ) : (
        <>
          <CoverArt value={cover} className="relative size-20 rounded-lg shadow-md sm:size-24" />
          <div className="relative min-w-0 flex-1 space-y-2 text-xs">
            <div className="ml-auto w-fit rounded-xl bg-message px-3 py-1.5 text-message-foreground">
              <T>How does it play?</T>
            </div>
            <div className="flex items-center gap-2">
              <span className="size-2 shrink-0 rounded-full bg-primary" />
              <T>Ready for a playtest.</T>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
