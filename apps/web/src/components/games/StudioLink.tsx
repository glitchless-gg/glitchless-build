import { Link } from "@tanstack/react-router";
import { LayoutGridIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useSidebarMobile } from "../ui/sidebar";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useStudioIndex } from "./useStudioActivity";
import { useStudioLayout } from "./studioLayout";

export function StudioLink({ groups }: { readonly groups: readonly SidebarProjectSnapshot[] }) {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const { queue } = useStudioIndex(groups);
  const { hidden } = useStudioLayout();
  const count = queue.filter(
    (item) => item.kind !== "ready" && !hidden.has(item.game.projectKey),
  ).length;
  return (
    <Link
      to="/studio"
      onClick={() => {
        if (isMobile) setOpenMobile(false);
      }}
      className="mx-1 mb-1.5 flex min-h-9 items-center gap-2 rounded-lg px-2 font-build text-sm font-semibold text-sidebar-foreground hover:bg-sidebar-row-hover focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:bg-primary/10 aria-[current=page]:text-primary pointer-coarse:min-h-11"
    >
      <LayoutGridIcon className="size-4 text-build-green dark:text-build-mint" aria-hidden />
      <T>Studio</T>
      {count > 0 && (
        <span
          aria-label={gt`Needs you · ${{ count }}`}
          className="ml-auto rounded-md bg-warning/15 px-1.5 text-xs font-semibold text-warning-foreground tabular-nums"
        >
          {count}
        </span>
      )}
    </Link>
  );
}
