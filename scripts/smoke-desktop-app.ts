// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-timers -- standalone script with no Effect runtime: spawns the packaged app, prints progress, uses plain deadlines
// Launches a packaged desktop app against a seeded T3 home, opens a thread, and checks its
// messages render. Release jobs run it so a build whose backend or bundle cannot start fails
// before it is published.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";
import { chromium, type Browser } from "playwright-core";
import { createDesktopSmokeProfile } from "./lib/desktop-smoke-profile.ts";

// A snapshot from an older build on purpose: the packaged server must migrate it forward, as it
// does for every upgrading user. It holds one project and two threads, nothing else.
const FIXTURE_DB = NodePath.join(import.meta.dirname, "fixtures/desktop-launch/statev2.sqlite");
const THREAD_TITLE = "Release launch check";
const THREAD_MESSAGE = "The release opens and shows this thread.";

const { values } = NodeUtil.parseArgs({
  options: {
    executable: { type: "string" },
    fresh: { type: "boolean" },
    "check-updater": { type: "boolean" },
    translated: { type: "boolean" },
    // An unpackaged app directory for a plain Electron executable, as PR CI runs it.
    app: { type: "string" },
    "artifacts-dir": { type: "string" },
  },
});
// First launch under Rosetta translates Electron and the database migrator.
const STEP_TIMEOUT_MS = values.translated ? 180_000 : 60_000;
const executable = values.executable;
if (!executable)
  throw new Error(
    "Usage: smoke-desktop-app.ts --executable <app> [--fresh] [--app <dir>] [--artifacts-dir <dir>]",
  );
const artifactsDir = NodePath.resolve(values["artifacts-dir"] ?? "desktop-launch-check");

const profile = createDesktopSmokeProfile();
const { t3Home } = profile;
// Packaged builds turn off Electron's Node inspector fuse, so Playwright's `_electron.launch`
// (which attaches through `--inspect`) never connects. Chromium's DevTools port still works.
const waitForDevToolsEndpoint = (child: NodeChildProcess.ChildProcess) =>
  new Promise<string>((resolve, reject) => {
    let output = "";
    const onData = (chunk: Buffer) => {
      process.stderr.write(chunk);
      output += chunk.toString();
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(output);
      if (match?.[1]) {
        clearTimeout(timer);
        child.off("exit", onExit);
        resolve(match[1]);
      }
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      clearTimeout(timer);
      reject(new Error(`The app exited (code ${code}, signal ${signal}) before DevTools opened.`));
    };
    const onError = (error: Error) => {
      clearTimeout(timer);
      child.off("exit", onExit);
      reject(error);
    };
    const timer = setTimeout(() => {
      child.off("exit", onExit);
      reject(new Error(`DevTools did not open within ${STEP_TIMEOUT_MS}ms.`));
    }, STEP_TIMEOUT_MS);
    child.stderr?.on("data", onData);
    child.once("exit", onExit);
    child.once("error", onError);
  });

// Exercise the packaged entry point as well as DesktopUpdates. A global disable in
// boot.cjs can pass all the service tests. Serve only local metadata, never an installer.
let feed: NodeHttp.Server | undefined;
let offeredVersion = "";
let step = "launching the app";
let child: NodeChildProcess.ChildProcess | undefined;
let browser: Browser | undefined;
try {
  NodeFS.mkdirSync(NodePath.join(t3Home, "userdata"), { recursive: true });
  if (!values.fresh) {
    NodeFS.copyFileSync(FIXTURE_DB, NodePath.join(t3Home, "userdata/statev2.sqlite"));
  }

  if (values["check-updater"]) {
    feed = NodeHttp.createServer((request, response) => {
      if (!offeredVersion || !/^\/latest(?:-[\w-]+)?\.yml(?:\?|$)/.test(request.url ?? "")) {
        response.writeHead(404).end();
        return;
      }
      response.end(`version: ${offeredVersion}\npath: unavailable.zip\nsha512: unused\n`);
    });
    const server = feed;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject).listen(0, "127.0.0.1", resolve);
    });
    const address = feed.address();
    if (!address || typeof address === "string") throw new Error("Missing test feed port.");
    delete profile.env.T3CODE_DISABLE_AUTO_UPDATE;
    profile.env.T3CODE_DESKTOP_MOCK_UPDATES = "true";
    profile.env.T3CODE_DESKTOP_MOCK_UPDATE_SERVER_PORT = String(address.port);
    // The Linux smoke executable runs unpacked, outside the AppImage launcher.
    if (NodeOS.type() === "Linux") profile.env.APPIMAGE = executable;
  }
  child = NodeChildProcess.spawn(
    executable,
    [...(values.app ? [NodePath.resolve(values.app)] : []), ...profile.args],
    {
      stdio: ["ignore", "inherit", "pipe"],
      env: profile.env,
    },
  );
  const endpoint = await waitForDevToolsEndpoint(child);
  browser = await chromium.connectOverCDP(endpoint, { timeout: STEP_TIMEOUT_MS });
  // A backend that never starts leaves no window, or only the "could not start" window, so the
  // thread wait below fails either way and its screenshot shows the startup error.
  step = "waiting for the first window";
  const context = browser.contexts()[0];
  if (!context) throw new Error("The app exposed no browser context over DevTools.");
  const page =
    context.pages()[0] ?? (await context.waitForEvent("page", { timeout: STEP_TIMEOUT_MS }));
  try {
    step = "checking first launch";
    const start = page.getByRole("button", { name: /^(Start without an agent|Start)$/ }).first();
    const welcome = page.getByRole("button", { name: "Get started", exact: true });
    const target = values.fresh
      ? page.getByRole("heading", { name: "What game are we building?" })
      : page.locator("li[data-thread-item]", { hasText: THREAD_TITLE });
    // A slow first run can show the home screen while the server confirms that
    // the workspace is new. Only count home after completing setup in this case.
    const entry = values.fresh ? start.or(welcome) : target.or(welcome).or(start);
    await entry.first().waitFor({ timeout: STEP_TIMEOUT_MS });
    if (feed) {
      step = "checking the packaged updater against a loopback feed";
      const state = await page.evaluate<{ enabled: boolean; currentVersion: string }>(
        "window.desktopBridge.getUpdateState()",
      );
      if (!state.enabled || !/^\d+\.\d+\.\d+$/.test(state.currentVersion)) {
        throw new Error("The packaged stable updater did not start with its test feed.");
      }
      offeredVersion = state.currentVersion;
      await page.evaluate("window.desktopBridge.checkForUpdate()");
      await page.waitForFunction(
        'window.desktopBridge.getUpdateState().then(state => state.status === "up-to-date")',
        undefined,
        { timeout: 15_000 },
      );
      console.log("Packaged updater verified against the local feed.");
      step = "checking first launch";
    }
    const firstRun = await welcome.isVisible();
    if (firstRun) {
      await page
        .getByRole("heading", { name: "Welcome to Glitchless Build" })
        .waitFor({ timeout: STEP_TIMEOUT_MS });
      await page
        .getByRole("button", { name: "Take a tour", exact: true })
        .first()
        .waitFor({ timeout: STEP_TIMEOUT_MS });
      await welcome.click();
    }
    if (values.fresh || !(await target.isVisible())) {
      step = "starting without an agent";
      await start.click({ timeout: STEP_TIMEOUT_MS });
    }
    if (values.fresh && firstRun) {
      // Empty setup briefly shows Home before the Studio tour opens.
      step = "leaving the first-run Studio tour";
      await page.getByRole("button", { name: "Skip tour", exact: true }).click({
        timeout: STEP_TIMEOUT_MS,
      });
    }
    step = "waiting for the workspace after setup";
    await target.waitFor({ timeout: STEP_TIMEOUT_MS });
    if (values.fresh) {
      const cdp = await context.newCDPSession(page);
      for (const width of [1320, 375]) {
        step = `checking the new game screen at ${width}px`;
        await cdp.send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 820,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await page
          .getByRole("button", { name: "Add a game", exact: true })
          .first()
          .waitFor({ timeout: STEP_TIMEOUT_MS });
        const overflow = await page.evaluate("document.documentElement.scrollWidth > innerWidth");
        if (overflow) throw new Error(`Game screen overflows at ${width}px`);
        if (values["artifacts-dir"]) {
          NodeFS.mkdirSync(artifactsDir, { recursive: true });
          await page.screenshot({ path: NodePath.join(artifactsDir, `launch-${width}.png`) });
        }
      }
      if (feed) {
        step = "opening the sidebar update in Settings";
        const current = offeredVersion;
        offeredVersion = current.replace(/\d+$/, (patch) => String(Number(patch) + 1));
        await cdp.send("Emulation.clearDeviceMetricsOverride");
        await page.evaluate("window.desktopBridge.checkForUpdate()");
        await page
          .getByRole("link", { name: /Update available/ })
          .filter({ hasText: offeredVersion })
          .click({ timeout: 15_000 });
        for (const width of [1320, 375]) {
          step = `checking the app version and download button at ${width}px`;
          await cdp.send("Emulation.setDeviceMetricsOverride", {
            width,
            height: 820,
            deviceScaleFactor: 1,
            mobile: false,
          });
          await page
            .getByRole("button", { name: `Copy version ${current}`, exact: true })
            .waitFor({ timeout: 15_000 });
          await page
            .getByRole("button", { name: "Download", exact: true })
            .waitFor({ timeout: 15_000 });
          if (await page.evaluate("document.documentElement.scrollWidth > innerWidth")) {
            throw new Error(`Update settings overflow at ${width}px`);
          }
          if (values["artifacts-dir"]) {
            await page.screenshot({ path: NodePath.join(artifactsDir, `update-${width}.png`) });
          }
        }
      }
    } else {
      step = "opening the thread";
      await target.click();
      await page.getByText(THREAD_MESSAGE).waitFor({ timeout: STEP_TIMEOUT_MS });
    }
  } catch (error) {
    try {
      NodeFS.mkdirSync(artifactsDir, { recursive: true });
      await page.screenshot({ path: NodePath.join(artifactsDir, "window.png"), timeout: 10_000 });
    } catch (artifactError) {
      console.error("Could not save the smoke check screenshot.", artifactError);
    }
    throw error;
  }
  console.log(
    values.fresh
      ? "Fresh Build launch passed at 1320px and 375px."
      : "Desktop launch check passed with the seeded thread.",
  );
} catch (error) {
  console.error(`Desktop launch check failed while ${step}.`);
  console.error(error instanceof Error ? error.message : error);
  try {
    NodeFS.mkdirSync(artifactsDir, { recursive: true });
    const logs = NodePath.join(t3Home, "userdata/logs");
    if (NodeFS.existsSync(logs)) {
      NodeFS.cpSync(logs, NodePath.join(artifactsDir, "logs"), { recursive: true });
      const serverLog = NodePath.join(logs, "server-child.log");
      if (NodeFS.existsSync(serverLog)) {
        console.error("\nLast backend output (server-child.log):");
        console.error(NodeFS.readFileSync(serverLog, "utf8").split("\n").slice(-20).join("\n"));
      }
    }
  } catch (artifactError) {
    console.error("Could not save smoke check artifacts.", artifactError);
  }
  process.exitCode = 1;
} finally {
  feed?.close();
  await browser?.close().catch(() => {});
  if (child?.pid !== undefined && child.exitCode === null && child.signalCode === null) {
    // Let the app quit cleanly, but a hung app never does; kill it so the job does not wait.
    const exited = new Promise((resolve) => child?.once("exit", resolve));
    child.kill("SIGTERM");
    await Promise.race([exited, NodeTimersPromises.setTimeout(10_000, undefined, { ref: false })]);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await exited;
    }
  }
  await removeTestProfile();
}

async function removeTestProfile() {
  // The AppImage FUSE mount can briefly outlive the process inside the test profile.
  for (let attempt = 0; ; attempt++) {
    try {
      profile.dispose();
      break;
    } catch (error) {
      if (
        NodeOS.type() !== "Linux" ||
        attempt >= 10 ||
        !(error instanceof Error) ||
        !/ENOTCONN|ECONNABORTED|EROFS|Read-only file system|Transport endpoint is not connected|Software caused connection abort/.test(
          error.message,
        )
      ) {
        throw error;
      }
      await NodeTimersPromises.setTimeout(200);
    }
  }
}
