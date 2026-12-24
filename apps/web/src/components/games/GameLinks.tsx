import { useGT } from "gt-react";
import {
  GalleryHorizontalEndIcon,
  ImagesIcon,
  LayersIcon,
  PlugIcon,
  ScrollTextIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

// Both the live panel and the product tour use these controls. Only the live
// panel supplies callbacks that open a project or connect to local services.
export function useGameLinks() {
  const gt = useGT();
  return {
    references: {
      label: gt`References`,
      icon: ImagesIcon,
      tip: gt`Screenshots and clips that show the look you want.`,
    },
    assets: {
      label: gt`Assets`,
      icon: GalleryHorizontalEndIcon,
      tip: gt`Art, sound and 3D models made for this game.`,
    },
    design: {
      label: gt`Game design`,
      icon: LayersIcon,
      tip: gt`The plan for your game. It updates as you build.`,
    },
    quest: {
      label: gt`Quest log`,
      icon: ScrollTextIcon,
      tip: gt`Your current goal, recent decisions and earlier quests.`,
    },
    tools: { label: gt`Game tools`, icon: PlugIcon },
  };
}

/** Every row of the side panel, so their icons and labels line up with the links above. */
export const railRow =
  "flex min-h-11 w-full cursor-pointer list-none items-center gap-1.5 rounded-lg px-2.5 text-start text-sm font-medium hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-ring sm:min-h-9 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden [&>svg:first-child]:-mx-0.5 [&>svg:first-child]:size-4 [&>svg:first-child]:shrink-0 [&>svg:first-child]:text-muted-foreground";
export const railSection = "mt-1 border-t pt-1";

/** Says what a row of the panel does. Rows span the panel, so their tip opens beside it. */
export function RailTip({
  tip,
  side = "left",
  render,
  children,
}: {
  tip: string | undefined;
  side?: "left" | "top";
  render: ReactElement;
  children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      label={tip}
      side={side}
      disabled={!tip}
      className="max-w-64"
      render={render}
    >
      {children}
    </SharedTooltipTrigger>
  );
}

type GameLink = {
  tip?: string | undefined;
  label: string;
  icon: LucideIcon;
  run: () => void;
  selected?: boolean;
};

export function GameLinks({
  items,
  children,
}: {
  items: readonly GameLink[];
  children?: ReactNode;
}) {
  if (!items.length) return null;
  return (
    <div className="mt-1 grid auto-rows-[minmax(2.75rem,auto)] grid-cols-2 gap-y-1 sm:auto-rows-[minmax(2.25rem,auto)]">
      {items.map(({ label, icon: Icon, run, selected, tip }) => (
        <RailTip
          key={label}
          tip={tip}
          side="top"
          render={
            <Button
              size="sm-multiline"
              variant={selected ? "default" : "ghost"}
              aria-pressed={selected}
              className="min-w-0 justify-start text-start last:odd:col-span-2 pointer-coarse:min-h-11"
              onClick={run}
            />
          }
        >
          <Icon
            aria-hidden
            className={selected ? "size-4 shrink-0" : "size-4 shrink-0 text-muted-foreground"}
          />
          <span className="min-w-0 leading-snug tracking-tight wrap-anywhere">{label}</span>
        </RailTip>
      ))}
      {children}
    </div>
  );
}
