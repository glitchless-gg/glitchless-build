import type { DesktopBridge, DesktopCliCommandState } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { type BootErrorEnvironment, buildErrorReport, resolveTriageCommand } from "./bootError";

const desktopWith = (getState: () => Promise<DesktopCliCommandState>) =>
  ({ cliCommand: { getState } }) as unknown as DesktopBridge;

const notOnPath = (launcherPath: string | null): DesktopCliCommandState => ({
  supported: launcherPath !== null,
  installedPath: null,
  onPath: false,
  launcherPath,
});

describe("resolveTriageCommand", () => {
  it("does not suggest installing an upstream CLI when the app has no launcher", async () => {
    await expect(resolveTriageCommand(undefined)).resolves.toBeNull();
    await expect(
      resolveTriageCommand(desktopWith(async () => notOnPath(null))),
    ).resolves.toBeNull();
  });

  it("uses Build's own launcher even when another command is on PATH", async () => {
    const onPath = { ...notOnPath("/home/me/Glitchless Build/bin/t3"), onPath: true };
    await expect(resolveTriageCommand(desktopWith(async () => onPath))).resolves.toBe(
      "'/home/me/Glitchless Build/bin/t3' triage",
    );
    const windows = notOnPath("C:\\Glitchless Build\\bin\\t3.cmd");
    await expect(resolveTriageCommand(desktopWith(async () => windows))).resolves.toBe(
      "& 'C:\\Glitchless Build\\bin\\t3.cmd' triage",
    );
  });
});

const environment: BootErrorEnvironment = {
  version: "0.1.3-nightly.20261026.3707",
  channel: "nightly",
  surface: "web",
  platform: "MacIntel",
  userAgent: "Test",
  time: "2026-10-26T00:00:00.000Z",
};

describe("buildErrorReport", () => {
  it("uses Build branding for errors from older servers and preserves the diagnostic path", () => {
    const error = new Error("T3 Code failed to open /opt/T3 Code/data", {
      cause: new Error("T3 Code server is busy"),
    });
    const report = buildErrorReport(error, environment);
    expect(report).toContain("Glitchless Build failed to open /opt/T3 Code/data");
    expect(report).toContain("Caused by: Error: Glitchless Build server is busy");
  });

  it("drops hosts and tokens from URLs in the error", () => {
    const error = new TypeError(
      "Failed to fetch dynamically imported module: http://studio.tail1234.ts.net:3773/assets/a.js?pair=SECRET#token=SECRET",
      {
        cause: new Error(
          "ws://studio.tail1234.ts.net:3773/ws?token=SECRET closed, main-a.js?sig=SECRET",
        ),
      },
    );
    error.stack = `TypeError: ${error.message}\n    at http://studio.tail1234.ts.net:3773/src/main.tsx?t=1:10:5`;
    const report = buildErrorReport(error, environment);
    expect(report).not.toContain("SECRET");
    expect(report).not.toContain("tail1234");
    expect(report).toContain("module: /assets/a.js\n    at /src/main.tsx:10:5");
    expect(report).toContain("Caused by: Error: /ws closed, main-a.js");
    expect(report).toContain("Version: 0.1.3-nightly.20261026.3707");
  });
});
