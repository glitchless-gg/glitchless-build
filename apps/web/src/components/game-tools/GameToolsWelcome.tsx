import type { EnvironmentId } from "@t3tools/contracts";
import { T } from "gt-react";
import { ChevronDownIcon, PlugIcon } from "lucide-react";
import { useState } from "react";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { GameTools } from "./GameTools";

export function GameToolsWelcome({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="flex w-full items-center gap-3 rounded-md py-3 text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <PlugIcon aria-hidden className="size-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">
            <T>Optional game tools</T>
          </span>
          <span className="block text-xs text-muted-foreground">
            <T>Glitchy can suggest tools for art, animation, music and voices as you build.</T>
          </span>
        </span>
        <ChevronDownIcon aria-hidden className={open ? "size-4 rotate-180" : "size-4"} />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <GameTools environmentId={environmentId} />
      </CollapsiblePanel>
    </Collapsible>
  );
}
