import type { DesignBrief, GameTheme } from "@t3tools/shared/glitchlessLook";
import { landscapes, scenes } from "@t3tools/shared/glitchlessLook";
import { T, useGT } from "gt-react";
import { CheckIcon, MapIcon, RotateCcwIcon } from "lucide-react";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import type { Cover } from "./coverStore";
import type { WorldGame } from "./PixelWorld";
import { LookPreview } from "./GameScene";

const defaults: GameTheme = { canvas: "#0b1222", accent: "#2ee6a6", scene: "stars", motion: true };
const choiceClass =
  "cursor-pointer rounded-lg border border-border px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-foreground";

export function GameAppearance({
  game,
  theme,
  cover,
  change,
}: {
  readonly game: WorldGame;
  readonly theme: GameTheme | null;
  readonly cover: Cover | null;
  readonly change: (theme: GameTheme | null) => void;
}) {
  const gt = useGT();
  const current = theme ?? defaults;
  const names = {
    plain: gt`Plain`,
    stars: gt`Stars`,
    rain: gt`Rain`,
    aurora: gt`Aurora`,
    sunset: gt`Sunset`,
    cover: gt`Box art`,
    world: gt`Pixel world`,
  };
  const landscapeLabels = {
    auto: gt`Follow Historian`,
    forest: gt`Forest`,
    city: gt`City`,
    volcano: gt`Volcano`,
  };
  const animated = theme && ["stars", "aurora", "rain", "world"].includes(theme.scene);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <LookPreview game={game} theme={theme} cover={cover} />
      <div className="grid grid-cols-2 gap-2">
        {(["canvas", "accent"] as const).map((key) => (
          <label
            className="flex cursor-pointer items-center gap-2 rounded-lg border border-input p-2 text-xs font-medium"
            key={key}
          >
            <input
              type="color"
              className="size-7 cursor-pointer"
              value={current[key]}
              onChange={(event) => change({ ...current, [key]: event.currentTarget.value })}
            />
            <span>
              {key === "canvas" ? gt`Background` : gt`Accent`}
              <span className="block font-mono text-2xs text-muted-foreground">
                {current[key].toUpperCase()}
              </span>
            </span>
          </label>
        ))}
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">
          <T>Conversation backdrop</T>
        </legend>
        <div className="grid grid-cols-3 gap-2">
          {scenes.map((scene) => (
            <button
              type="button"
              key={scene}
              className={
                scene === "world"
                  ? choiceClass + " col-span-3 flex items-center justify-center gap-1.5"
                  : choiceClass
              }
              disabled={scene === "cover" && !cover}
              aria-pressed={theme?.scene === scene}
              onClick={() => {
                if (current.scene !== scene || !theme)
                  change({
                    canvas: current.canvas,
                    accent: current.accent,
                    motion: current.motion,
                    scene,
                  });
              }}
            >
              {scene === "world" && <MapIcon aria-hidden className="size-4" />}
              {names[scene]}
            </button>
          ))}
        </div>
      </fieldset>
      {theme?.scene === "world" && (
        <div className="grid gap-2">
          <div className="flex flex-wrap gap-1.5">
            {(["auto", ...landscapes] as const).map((landscape) => (
              <button
                key={landscape}
                type="button"
                className={choiceClass}
                aria-pressed={(theme.landscape ?? "auto") === landscape}
                onClick={() =>
                  change(
                    landscape === "auto"
                      ? {
                          canvas: theme.canvas,
                          accent: theme.accent,
                          motion: theme.motion,
                          scene: "world",
                        }
                      : { ...theme, landscape },
                  )
                }
              >
                {landscapeLabels[landscape]}
              </button>
            ))}
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            <T>
              Follow Historian lets your game’s design set the landscape, sky, colors and pixel
              emblem. Pick a scene to keep it fixed.
            </T>
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={() => change(null)}>
          <RotateCcwIcon aria-hidden />
          <T>Use app theme</T>
        </Button>
        {animated ? (
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
            <T>Motion</T>
            <Switch
              checked={theme.motion}
              onCheckedChange={(value) => change({ ...theme, motion: value })}
            />
          </label>
        ) : null}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        <T>
          Only conversations for this game change on this device. Motion follows your system
          settings.
        </T>
      </p>
    </div>
  );
}

export function AgentDesignBrief({
  brief,
  change,
}: {
  readonly brief: DesignBrief;
  readonly change: (brief: DesignBrief) => void;
}) {
  const gt = useGT();
  const names = { art: gt`Box art`, theme: gt`Theme`, both: gt`Both` };
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <fieldset>
        <legend className="mb-2 text-sm font-medium">
          <T>What should Glitchy design?</T>
        </legend>
        <div className="grid grid-cols-3 gap-2">
          {(["art", "theme", "both"] as const).map((focus) => (
            <button
              type="button"
              key={focus}
              className={choiceClass}
              aria-pressed={brief.focus === focus}
              onClick={() => change({ ...brief, focus })}
            >
              {names[focus]}
            </button>
          ))}
        </div>
      </fieldset>
      {brief.focus !== "theme" ? (
        <div className="grid grid-cols-2 gap-2">
          {(["pixels", "image"] as const).map((format) => (
            <button
              key={format}
              className={choiceClass}
              type="button"
              aria-pressed={brief.format === format}
              onClick={() => change({ ...brief, format })}
            >
              <span className="inline-flex items-center gap-1">
                {brief.format === format ? <CheckIcon className="size-3" aria-hidden /> : null}
                {format === "pixels" ? gt`Pixel art` : gt`Agent image`}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <label className="grid gap-1.5 text-sm font-medium">
        <T>Art direction</T>
        <Textarea
          rows={3}
          maxLength={1500}
          placeholder={gt`A moonlit harbor, gold lights and soft rain…`}
          value={brief.notes}
          onChange={(e) => change({ ...brief, notes: e.currentTarget.value })}
        />
      </label>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {brief.focus !== "theme" && brief.format === "image" ? (
          <T>
            Codex and Antigravity can use built-in image tools when available. This saves a new file
            in the game folder. Review the draft before sending. Usage limits may apply.
          </T>
        ) : (
          <T>
            Your selected agent designs a preview in chat. Review the draft before you send it. You
            choose what to apply.
          </T>
        )}
      </p>
    </div>
  );
}
