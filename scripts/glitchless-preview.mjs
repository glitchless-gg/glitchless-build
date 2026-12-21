import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { cleanStaleScratch, command, withBuildScratch } from "./lib/preview-storage.mjs";
import { checkExportTarget, exportPreview, previewExportsRoot } from "./lib/preview-exports.mjs";
import { inspectApp, stagePreview } from "./lib/mac-preview.mjs";

const [option = "--verify", ...extra] = process.argv.slice(2);
const replacePending =
  option === "--stage" && extra.length === 1 && extra[0] === "--replace-pending";
if (
  NodeOS.type() !== "Darwin" ||
  NodeOS.machine() !== "arm64" ||
  !["--verify", "--stage", "--export"].includes(option) ||
  (extra.length && !replacePending)
) {
  throw Error(
    "Use studio:package, studio:preview --verify or studio:preview --stage [--replace-pending] on an Apple silicon Mac.",
  );
}
const version = JSON.parse(
  NodeFS.readFileSync(new URL("../apps/desktop/package.json", import.meta.url), "utf8"),
).version;
const exportsRoot = option === "--export" ? previewExportsRoot() : null;
if (exportsRoot) checkExportTarget(exportsRoot, version);
cleanStaleScratch({ apply: true });
await withBuildScratch("pack", async (work) => {
  const tmp = NodePath.join(work, "tmp"),
    output = NodePath.join(work, "build");
  NodeFS.mkdirSync(tmp, { mode: 0o700 });
  const env = {
    ...process.env,
    TMPDIR: tmp,
    VITE_GLITCHLESS_BUILD: "1",
    T3CODE_TELEMETRY_ENABLED: "false",
    T3CODE_DESKTOP_KEEP_STAGE: "false",
  };
  for (const script of ["scripts/build-game-skills.mjs", "scripts/build-game-sdks.mjs"])
    command(process.execPath, [script], { env });
  command("pnpm", ["exec", "vp", "run", "build:desktop"], { env });
  command(
    process.execPath,
    [
      "scripts/build-desktop-artifact.ts",
      "--platform",
      "mac",
      "--target",
      "dir",
      "--arch",
      "arm64",
      "--skip-build",
      "--build-version",
      version,
      "--output-dir",
      output,
    ],
    { env },
  );
  const app = NodePath.join(output, "mac-arm64", "Glitchless Build.app");
  if (inspectApp(app).version !== version)
    throw Error("Packaged version differs from the desktop version.");
  console.log("Verified Developer ID signed Glitchless Build " + version);
  if (exportsRoot) {
    const result = await exportPreview(app, exportsRoot, work);
    console.log("Packaged " + result.app);
    for (const item of result.cleanup) console.log(item.state + " · " + item.name);
  } else if (option === "--stage") {
    const result = await stagePreview(app, NodeOS.homedir(), work, { replacePending });
    console.log("Quit Build when ready, then open " + result.launcher);
  }
});
