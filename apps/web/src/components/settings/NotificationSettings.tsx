import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { NotificationVolume } from "../NotificationVolume";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import {
  hasDesktopNotifications,
  hasNotificationSound,
  NOTIFICATION_MODE_LABELS,
  unlockNotificationAudio,
} from "../../threadNotifications";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function NotificationSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const volume = useScopedSettings((settings) =>
    settings.notificationMuted ? 0 : settings.notificationVolume,
  );
  const updateSettings = useUpdateScopedSettings();
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);

  return (
    <>
      <SettingsRow
        {...searchableSetting("thread-notifications")}
        description={
          permissionMessage ??
          gt`System alerts when a thread finishes, fails, or needs input or approval. Applies to this device while Glitchless Build is open.`
        }
        control={
          <Select
            value={mode}
            disabled={requesting}
            onValueChange={async (value) => {
              if (
                value !== "off" &&
                value !== "notifications" &&
                value !== "sound" &&
                value !== "notifications-and-sound"
              )
                return;
              setPermissionMessage(null);
              if (hasNotificationSound(value)) unlockNotificationAudio();
              if (hasDesktopNotifications(value)) {
                if (typeof Notification === "undefined" || !window.isSecureContext) {
                  setPermissionMessage(
                    gt`Notifications need a supported browser over HTTPS, or the desktop app. Sound only is still available.`,
                  );
                  return;
                }
                setRequesting(true);
                const permission = await settlePromise(() => Notification.requestPermission());
                setRequesting(false);
                if (permission._tag === "Failure") {
                  setPermissionMessage(
                    gt`Notifications are unavailable in this browser. Sound only is still available.`,
                  );
                  return;
                }
                if (permission.value !== "granted") {
                  setPermissionMessage(
                    gt`Allow notifications in your browser or system settings, then choose this option again. Sound only is still available.`,
                  );
                  return;
                }
              }
              updateSettings({ notificationMode: value });
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-full sm:w-56"
              aria-label={gt`Thread notifications`}
            >
              <SelectValue>{m(NOTIFICATION_MODE_LABELS[mode])}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {Object.entries(NOTIFICATION_MODE_LABELS).map(([value, label]) => (
                <SelectItem key={value} hideIndicator value={value}>
                  {m(label)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        {...searchableSetting("notification-volume")}
        description={
          hasNotificationSound(mode)
            ? gt`Only affects Build alerts on this device. Game and voice audio stay the same.`
            : gt`Sound is off. You can test the volume here before enabling thread sounds.`
        }
        resetAction={
          volume !== DEFAULT_CLIENT_SETTINGS.notificationVolume ? (
            <SettingResetButton
              ariaLabel={gt`Reset notification volume`}
              onClick={() =>
                updateSettings({
                  notificationVolume: DEFAULT_CLIENT_SETTINGS.notificationVolume,
                  notificationMuted: false,
                })
              }
            />
          ) : null
        }
        control={
          <div className="w-full sm:w-72">
            <NotificationVolume />
          </div>
        }
      />
    </>
  );
}
