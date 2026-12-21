// oxlint-disable effecttsgo/node-builtin-import -- Standalone Node launcher with no Effect runtime.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/** The test-only key provider must never be paired with an existing profile. */
export function createDesktopSmokeProfile() {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-desktop-launch-"));
  const t3Home = NodePath.join(home, "t3");
  const mac = NodeOS.type() === "Darwin";
  // A clean HOME alone doesn't stop Chromium asking for the login Keychain's cookie key.
  // Use Electron's test switch only for this throwaway Mac child, with no provider tokens.
  const base: NodeJS.ProcessEnv = mac
    ? {
        HOME: home,
        CFFIXED_USER_HOME: home,
        TMPDIR: home,
        PATH: [NodePath.dirname(process.execPath), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(
          ":",
        ),
        LANG: "en_US.UTF-8",
        SHELL: "/bin/bash",
        USER: process.env.USER,
        LOGNAME: process.env.LOGNAME,
      }
    : {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([key]) =>
            /^(?:path|pathext|windir|systemroot|systemdrive|comspec|display|xauthority|xdg_runtime_dir|wayland_display|ld_library_path)$/i.test(
              key,
            ),
          ),
        ),
        HOME: home,
        USERPROFILE: home,
        APPDATA: NodePath.join(home, "AppData", "Roaming"),
        LOCALAPPDATA: NodePath.join(home, "AppData", "Local"),
        TEMP: home,
        TMP: home,
        TMPDIR: home,
        LANG: "en_US.UTF-8",
      };
  const env: NodeJS.ProcessEnv = {
    ...base,
    XDG_CONFIG_HOME: NodePath.join(home, ".config"),
    XDG_DATA_HOME: NodePath.join(home, ".local/share"),
    GLITCHLESS_BUILD_DESKTOP_HOME: t3Home,
    GLITCHLESS_BUILD_HOME: t3Home,
    T3CODE_HOME: t3Home,
    T3CODE_TELEMETRY_ENABLED: "false",
    T3CODE_DISABLE_AUTO_UPDATE: "true",
  };
  return {
    home,
    t3Home,
    env,
    args: [
      ...(mac ? ["--use-mock-keychain"] : []),
      // Linux CI runners do not allow the Chromium sandbox's user namespaces.
      ...(NodeOS.type() === "Linux" ? ["--no-sandbox", "--password-store=basic"] : []),
      "--lang=en-US",
      "--user-data-dir=" + NodePath.join(home, "chromium"),
      "--mute-audio",
      "--remote-debugging-port=0",
    ],
    dispose() {
      NodeFS.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}
