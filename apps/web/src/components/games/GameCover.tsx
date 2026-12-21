import { Gamepad2Icon } from "lucide-react";
import { cn } from "../../lib/utils";
import { coverTiles, useSavedCover, type Cover, type Game } from "./coverStore";

export function CoverArt({
  value,
  className,
}: {
  readonly value: Cover | null;
  readonly className?: string | undefined;
}) {
  const index = coverTiles.findIndex((tile) => tile === value);
  const style = cn(
    "block size-5 shrink-0 overflow-hidden rounded-sm bg-build-sky object-cover ring-1 ring-inset ring-white/10",
    className,
  );
  if (!value)
    return (
      <span
        aria-hidden
        className={cn(style, "inline-flex items-center justify-center bg-primary/10 text-primary")}
      >
        <Gamepad2Icon className="size-[68%]" />
      </span>
    );
  if (index < 0) return <img alt="" draggable={false} src={value} className={style} />;
  return (
    <span
      aria-hidden
      className={style}
      style={{
        backgroundImage: "url('/glitchless/covers.webp')",
        backgroundSize: "300% 200%",
        backgroundPosition: `${(index % 3) * 50}% ${Math.floor(index / 3) * 100}%`,
        backgroundRepeat: "no-repeat",
      }}
    />
  );
}

export function GameCover({
  game,
  className,
}: {
  readonly game: Game;
  readonly className?: string | undefined;
}) {
  const saved = useSavedCover(game);
  return <CoverArt className={className} value={saved} />;
}
