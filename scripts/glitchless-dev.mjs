import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { initialBuildSettings } from "../packages/shared/src/glitchless.ts";

const root = NodePath.resolve(import.meta.dirname, "..");
const home = NodePath.resolve(
  process.env.GLITCHLESS_BUILD_HOME || NodePath.join(NodeOS.homedir(), ".glitchless-build"),
);
const data = NodePath.join(home, "userdata");
NodeFS.mkdirSync(data, { recursive: true, mode: 0o700 });
// A missing connection after first launch can be a deliberate disconnect.
try {
  NodeFS.writeFileSync(
    NodePath.join(data, "settings.json"),
    JSON.stringify(initialBuildSettings(), null, 2),
    {
      mode: 0o600,
      flag: "wx",
    },
  );
} catch (error) {
  if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
}

const browser = process.argv.includes("--browser") ? ["--browser"] : [];
const child = NodeChildProcess.spawn(
  process.execPath,
  [
    "scripts/dev-runner.ts",
    "dev",
    "--no-seed",
    "--no-auto-bootstrap-project-from-cwd",
    "--home-dir",
    home,
    "--host",
    "127.0.0.1",
    ...browser,
  ],
  {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      PATH: [
        NodePath.join(root, "packages/glitchless-tools/bin"),
        NodePath.join(root, "node_modules/.bin"),
        process.env.PATH,
      ].join(NodePath.delimiter),
      T3CODE_PORT_OFFSET: "1459",
      GLITCHLESS_BUILD_RUNTIME: NodePath.join(
        root,
        "packages/glitchless-tools/bin/glitchless-build-tools",
      ),
      T3CODE_TELEMETRY_ENABLED: "false",
      T3CODE_LOG_WS_EVENTS: "false",
      VITE_GLITCHLESS_BUILD: "1",
    },
  },
);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (status, signal) => {
  process.exitCode = status ?? (signal ? 1 : 0);
});
