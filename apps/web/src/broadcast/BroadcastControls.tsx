import { T, useGT } from "gt-react";
import { EyeOffIcon, ShieldCheckIcon, ShieldIcon } from "lucide-react";
import { useId } from "react";
import { createPortal } from "react-dom";

import { useBroadcastWebsites } from "./browserTabs";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import { Switch } from "../components/ui/switch";
import { requestConfirmDialog } from "../confirmDialog";
import { useOwnerWindow } from "../lib/ownerWindow";
import {
  resumeWithMasking,
  setBroadcastMode,
  showPrivacyCurtain,
  useBroadcastMode,
  usePrivacyCurtain,
} from "./broadcastMode";

export function BroadcastSwitch() {
  const gt = useGT();
  const view = useOwnerWindow();
  const enabled = useBroadcastMode();
  return (
    <Switch
      checked={enabled}
      aria-label={gt`Broadcast mode`}
      onCheckedChange={async (checked) => {
        if (
          checked ||
          (await requestConfirmDialog(
            gt`Turn off broadcast mode? People watching your screen may see private details.`,
            { variant: "destructive" },
            view,
          ))
        ) {
          setBroadcastMode(checked);
        }
      }}
    />
  );
}

// This sits above the opaque browser mask. Keep URLs, profile names and page data out.
export function BrowserBroadcastNotice() {
  const enabled = useBroadcastMode();
  const covered = usePrivacyCurtain();
  if (!enabled || covered) return null;
  return (
    <div
      data-broadcast-chrome=""
      className="absolute inset-0 z-30 flex overflow-y-auto scrollbar-gutter-both bg-background p-3 text-foreground"
    >
      <div className="m-auto flex w-full max-w-xs flex-col items-center gap-3 text-center">
        <ShieldCheckIcon aria-hidden className="size-6 text-primary" />
        <strong className="text-sm">
          <T>Hidden in broadcast mode</T>
        </strong>
        <p className="text-xs leading-relaxed text-muted-foreground">
          <T>
            To sign in here, stop sharing, then turn off broadcast mode. You can still use the
            address bar to visit another site.
          </T>
        </p>
        <div className="flex items-center gap-3 rounded-lg border px-3 py-2 text-sm">
          <T>Broadcast mode</T>
          <BroadcastSwitch />
        </div>
      </div>
    </div>
  );
}

export function BroadcastControl() {
  const gt = useGT();
  const enabled = useBroadcastMode();
  const [websites, setWebsites] = useBroadcastWebsites();
  const title = enabled ? gt`Broadcast mode on · F9 to hide Build` : gt`Broadcast mode`;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant={enabled ? "secondary" : "ghost-muted"}
            size="icon-sm"
            aria-label={title}
            title={title}
            className="shrink-0 [-webkit-app-region:no-drag]"
          />
        }
      >
        {enabled ? (
          <ShieldCheckIcon aria-hidden className="text-primary" />
        ) : (
          <ShieldIcon aria-hidden />
        )}
      </PopoverTrigger>
      <PopoverPopup width="sm" align="end" touchBackdrop>
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <PopoverTitle>
              <T>Broadcast mode</T>
            </PopoverTitle>
            <BroadcastSwitch />
          </div>
          <p className="text-xs text-muted-foreground">
            <T>
              Hides terminals, notifications and sensitive pages. References and Assets stay
              visible.
            </T>
          </p>
          <div className="flex items-center justify-between gap-2 text-sm">
            <T>Show websites</T>
            <Switch
              checked={websites}
              aria-label={gt`Show websites`}
              onCheckedChange={setWebsites}
            />
          </div>
          {websites && (
            <p className="text-xs text-muted-foreground">
              <T>
                Signed-in pages can show personal details. Press F9 before opening anything private.
              </T>
            </p>
          )}
          <Button variant="outline" size="sm" aria-keyshortcuts="F9" onClick={showPrivacyCurtain}>
            <EyeOffIcon aria-hidden />
            <T>Hide Build</T>
            <kbd className="ml-auto text-xs text-muted-foreground">F9</kbd>
          </Button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

// A native modal covers portals, inerts the underlying UI and restores focus on close.
// Focus the heading so that a pending Enter or Space from the composer cannot dismiss it.
function openCurtain(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  dialog.showModal();
  dialog.querySelector("h2")?.focus();
  return () => dialog.close();
}

export function BroadcastCurtain() {
  const id = useId();
  const view = useOwnerWindow();
  const covered = usePrivacyCurtain();
  if (!covered) return null;
  // Existing Base UI dialogs hide the app root from assistive technology.
  return createPortal(
    <dialog
      ref={openCurtain}
      data-broadcast-cover=""
      aria-labelledby={id}
      onCancel={(event) => event.preventDefault()}
      className="fixed inset-0 m-0 size-full max-h-none max-w-none border-none p-0 text-white"
    >
      <div className="flex min-h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <img src="/glitchless/glitchy.webp" className="size-20" alt="" />
        <h2 tabIndex={-1} id={id} className="text-3xl font-semibold tracking-tight outline-none">
          <T>Be right back</T>
        </h2>
        <Button data-broadcast-resume="" onClick={resumeWithMasking}>
          <ShieldCheckIcon aria-hidden />
          <T>Resume with masking</T>
        </Button>
      </div>
    </dialog>,
    view.document.body,
  );
}
