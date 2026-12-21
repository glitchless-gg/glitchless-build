import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { PlayIcon, Volume1Icon, Volume2Icon, VolumeXIcon } from "lucide-react";
import { useId, useRef, useState, type CSSProperties } from "react";
import { getClientSettings, updateClientSettings, useClientSettings } from "../hooks/useSettings";
import { hasNotificationSound, previewNotificationSound } from "../threadNotifications";
import { Button } from "./ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "./ui/popover";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem } from "./ui/sidebar";

export function NotificationVolume() {
  const gt = useGT();
  const id = useId();
  const saved = useClientSettings((s) => s.notificationVolume);
  const [draft, setDraft] = useState<number | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const muted = useClientSettings((s) => s.notificationMuted);
  const dragging = useRef(false);
  const volume = draft ?? (muted ? 0 : saved);
  const previewLabel = gt`Test sound`;
  const save = (value: number) => {
    setUnavailable(false);
    if (value === 0) {
      if (!muted) void updateClientSettings({ notificationMuted: true });
    } else if (muted || value !== saved) {
      void updateClientSettings({ notificationVolume: value, notificationMuted: false });
    }
  };
  const commit = (input: HTMLInputElement) => {
    if (!dragging.current) return;
    dragging.current = false;
    setDraft(null);
    save(input.valueAsNumber);
  };
  return (
    <div className="@container/volume flex w-full min-w-0 flex-col gap-1">
      <div className="flex w-full min-w-0 items-center gap-2">
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={volume ? gt`Mute notifications` : gt`Unmute notifications`}
          onClick={() => save(volume ? 0 : saved || DEFAULT_CLIENT_SETTINGS.notificationVolume)}
        >
          {volume === 0 ? <VolumeXIcon /> : volume <= 50 ? <Volume1Icon /> : <Volume2Icon />}
        </Button>
        <input
          aria-label={gt`Notification volume`}
          aria-valuetext={volume + "%"}
          type="range"
          min={0}
          max={100}
          step={1}
          id={id}
          className="settings-slider min-w-0 flex-1"
          style={
            {
              "--settings-slider-progress": volume + "%",
              "--settings-slider-fill-offset": 0.5 - volume / 100 + "rem",
            } as CSSProperties
          }
          value={volume}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            dragging.current = true;
          }}
          onChange={(event) => {
            // Save once per drag. Keyboard and assistive technology changes are immediate.
            if (dragging.current) setDraft(event.currentTarget.valueAsNumber);
            else save(event.currentTarget.valueAsNumber);
          }}
          onLostPointerCapture={(event) => commit(event.currentTarget)}
          onBlur={(event) => commit(event.currentTarget)}
        />
        <output htmlFor={id} className="w-10 shrink-0 text-end font-mono text-xs tabular-nums">
          {volume}%
        </output>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={volume === 0}
          aria-label={previewLabel}
          title={previewLabel}
          onClick={async () => setUnavailable(!(await previewNotificationSound(getClientSettings)))}
        >
          <span className="hidden @min-[18rem]/volume:inline">{previewLabel}</span>
          <span className="@min-[18rem]/volume:hidden">
            <PlayIcon aria-hidden />
          </span>
        </Button>
      </div>
      {unavailable && (
        <span role="status" className="text-xs text-muted-foreground">
          <T>Could not play the test sound.</T>
        </span>
      )}
    </div>
  );
}

export function SidebarNotificationVolume() {
  const gt = useGT();
  const enabled = useClientSettings((s) => hasNotificationSound(s.notificationMode));
  const muted = useClientSettings((s) => s.notificationMuted || s.notificationVolume === 0);
  if (!enabled) return null;
  const title = gt`Notification volume`;
  return (
    <SidebarMenuItem className="shrink-0">
      <Popover>
        <SharedTooltipTrigger
          label={title}
          render={
            <PopoverTrigger
              render={
                <SidebarMenuButton size="icon" aria-label={title}>
                  {muted ? <VolumeXIcon /> : <Volume1Icon />}
                </SidebarMenuButton>
              }
            />
          }
        />
        <PopoverPopup side="top" align="start" width="sm">
          <PopoverTitle className="mb-3">{title}</PopoverTitle>
          <NotificationVolume />
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
}
