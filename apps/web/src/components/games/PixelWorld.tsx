import { useAtomValue } from "@effect/atom-react";
import type { GameDesign } from "@t3tools/contracts";
import type { GameTheme, Landscape } from "@t3tools/shared/glitchlessLook";
import { type CSSProperties, use, useEffect, useRef } from "react";
import { observeResize } from "~/lib/observeResize";
import { serverEnvironment } from "../../state/server";
import type { Project } from "../../types";
import { CrewSprite } from "./CrewScene";
import { useCrewTheme, useStudioPreference } from "./crewThemes";
import { GameContext } from "./gameContext";
import { landscapeSeed, paintLandscape, worldSetting } from "./pixelLandscape";

export type WorldGame = Pick<Project, "environmentId" | "id" | "title">;

function Scenery({
  design,
  landscape,
  seed,
  light,
  lit,
}: {
  design: GameDesign | undefined;
  landscape: Landscape;
  seed: number;
  light: string;
  lit: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the canvas bitmap in sync with the chat pane size until unmount
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    return observeResize(canvas, ([box]) => {
      if (!box) return;
      paintLandscape(
        canvas,
        box.contentRect.width,
        box.contentRect.height,
        landscape,
        seed,
        light,
        lit,
        design,
      );
    });
  }, [landscape, seed, light, lit, design]);
  return <canvas ref={ref} className="absolute inset-0 h-full w-full" />;
}

export function PixelWorld({
  theme,
  preview,
}: {
  theme: GameTheme;
  preview: WorldGame | undefined;
}) {
  const context = use(GameContext);
  const game = preview ?? context?.game;
  if (!game) return null;
  // Don't project a different game's helpers onto an editor preview. Limit
  // drawing to the same number of stations on large and small displays.
  const helpers = preview
    ? []
    : (context?.helpers ?? [])
        .filter((t) => t.status === "running" || t.status === "waiting")
        .slice(0, 5);
  return (
    <World
      game={game}
      theme={theme}
      preview={!!preview}
      busy={!!preview || !!context?.leadBusy}
      helpers={helpers}
    />
  );
}

function World({
  game,
  theme,
  preview,
  busy,
  helpers,
}: {
  game: WorldGame;
  theme: GameTheme;
  preview: boolean;
  busy: boolean;
  helpers: readonly { id: string; status: string }[];
}) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(game.environmentId));
  const direction = settings?.projectSettingsOverrides[game.id]?.gameDirection;
  const design = direction?.design;
  const custom = theme.landscape ? undefined : design;
  const seed = landscapeSeed(game.id);
  const landscape =
    theme.landscape ??
    custom?.backdrop?.landscape ??
    worldSetting(direction?.storyboard?.title ?? game.title, design) ??
    (["forest", "city", "volcano"] as const)[seed % 3] ??
    "forest";
  const light =
    (!theme.landscape &&
      design?.palette?.find(
        (color) =>
          /^#[0-9a-f]{6}$/i.test(color) &&
          Math.max(...[1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16))) > 165,
      )) ||
    theme.accent;
  const mascot = useCrewTheme()?.mascot;
  const motion = useStudioPreference() !== "quiet" && theme.motion;
  const crew = [{ id: "lead", status: busy ? "running" : "idle" }, ...helpers];
  return (
    <div
      data-pixel-world={landscape}
      data-sky={custom?.backdrop?.sky}
      data-lead={busy ? "working" : "idle"}
      data-preview={preview}
      data-motion={motion}
      style={{ "--signal": light } as CSSProperties}
    >
      <Scenery design={custom} landscape={landscape} seed={seed} light={light} lit={busy} />
      <div data-world-motes="" />
      {busy && landscape === "city" && <div data-world-train="" />}
      {crew.map((member, index) => (
        <div
          key={member.id}
          data-world-bot={member.status}
          data-bank={index % 2 === 0 ? "left" : "right"}
          data-platform={index > 1}
          style={
            {
              "--level": Math.floor(index / 2),
              "--frame-x":
                ((47 + (index === 0 ? 0 : (((index - 1) % 4) + 1) * 120)) / 550) * 100 + "%",
              "--step": -index * 0.27 + "s",
            } as CSSProperties
          }
        >
          {mascot ? (
            <CrewSprite mascot={mascot} pose={member.status === "running" ? "working" : "idle"} />
          ) : (
            <div data-world-sprite="" />
          )}
        </div>
      ))}
    </div>
  );
}
