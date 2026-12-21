import { useGT } from "gt-react";
import {
  GalleryHorizontalEndIcon,
  ImagesIcon,
  LayersIcon,
  PlugIcon,
  type LucideIcon,
} from "lucide-react";
import { Button } from "../ui/button";

// Both the live panel and the product tour use these controls. Only the live
// panel supplies callbacks that open a project or connect to local services.
export function useGameLinks() {
  const gt = useGT();
  return {
    references: { label: gt`References`, icon: ImagesIcon },
    assets: { label: gt`Assets`, icon: GalleryHorizontalEndIcon },
    design: { label: gt`Game design`, icon: LayersIcon },
    tools: { label: gt`Game tools`, icon: PlugIcon },
  };
}

type GameLink = {
  label: string;
  icon: LucideIcon;
  run: () => void;
  selected?: boolean;
};

export function GameLinks({ items }: { items: readonly GameLink[] }) {
  if (!items.length) return null;
  return (
    <div className="mt-1 grid auto-rows-[minmax(2.75rem,auto)] grid-cols-2 gap-y-1 sm:auto-rows-[minmax(2.25rem,auto)]">
      {items.map(({ label, icon: Icon, run, selected }) => (
        <Button
          key={label}
          size="sm-multiline"
          variant={selected ? "default" : "ghost"}
          aria-pressed={selected}
          className="min-w-0 justify-start text-start last:odd:col-span-2 pointer-coarse:min-h-11"
          onClick={run}
        >
          <Icon
            aria-hidden
            className={selected ? "size-4 shrink-0" : "size-4 shrink-0 text-muted-foreground"}
          />
          <span className="min-w-0 leading-snug tracking-tight wrap-anywhere">{label}</span>
        </Button>
      ))}
    </div>
  );
}
