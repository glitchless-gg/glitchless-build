import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { cleanStaleScratch, command, withBuildScratch } from "./lib/preview-storage.mjs";

const [file, ...args] = process.argv.slice(2);
if (!file || file.startsWith("-"))
  throw Error("Run studio:qa with a test program and its arguments.");
cleanStaleScratch({ apply: true });
await withBuildScratch("qa", (dir) => {
  const home = NodePath.join(dir, "home"),
    profile = NodePath.join(dir, "profile"),
    tmp = NodePath.join(dir, "tmp");
  for (const path of [home, profile, tmp]) NodeFS.mkdirSync(path, { mode: 0o700 });
  // Opt in to this wrapper for stand-in providers and muted UI smoke tests.
  // Explicit profile directories keep Chromium/Electron away from real cookies.
  command(file, args, {
    env: {
      PATH: process.env.PATH,
      USER: process.env.USER,
      LOGNAME: process.env.LOGNAME,
      LANG: "en_US.UTF-8",
      SHELL: "/bin/bash",
      HOME: home,
      CFFIXED_USER_HOME: home,
      TMPDIR: tmp,
      GLITCHLESS_QA_DIR: dir,
      GLITCHLESS_QA_APP: process.env.GLITCHLESS_QA_APP,
      GLITCHLESS_BUILD_HOME: profile,
      GLITCHLESS_BUILD_DESKTOP_HOME: profile,
      T3CODE_HOME: profile,
      T3CODE_TELEMETRY_ENABLED: "false",
      T3CODE_DISABLE_AUTO_UPDATE: "1",
    },
  });
});
