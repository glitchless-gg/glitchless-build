import * as NodeURL from "node:url";
import * as NodeVM from "node:vm";
import { expect, it, vi } from "vite-plus/test";
import { playtestEngine, readHead, robloxPlayScript, starterScript } from "./NewGame.ts";

function preview(hostname = "127.0.0.1", top = false, version?: string) {
  const listeners = new Map<string, (event: object) => void>();
  const relayed: Record<string, unknown>[] = [];
  let time = 1;
  const sdk = { openBugReport: vi.fn() };
  const playerReport = sdk.openBugReport;
  const init = vi.fn(() => sdk);
  const window = {
    document: {
      querySelector: (selector: string) =>
        selector === 'meta[name="glitchless-version"]' ? { content: version } : null,
    },
    Glitchless: { init },
    addEventListener: (name: string, listener: (event: object) => void) =>
      listeners.set(name, listener),
  };
  NodeVM.runInNewContext(starterScript("orchard"), {
    location: { hostname, search: "" },
    window,
    URLSearchParams,
    Date: { now: () => time },
    parent: top ? window : { postMessage: (value: Record<string, unknown>) => relayed.push(value) },
  });
  return {
    sdk,
    init,
    playerReport,
    send: (type: string, payload: object) => listeners.get(type)?.({ type, ...payload }),
    advance: () => {
      time += 10_001;
    },
    relayed,
  };
}

it("labels diagnostics with the playable version and falls back for an unversioned game", () => {
  expect(preview("localhost", true, " 0.4.0 ").init).toHaveBeenCalledWith(
    expect.objectContaining({ version: "0.4.0" }),
  );
  expect(preview().init).toHaveBeenCalledWith(expect.objectContaining({ version: "0.1.0" }));
});

it("uses one Feedback button and keeps local review separate from player reports", () => {
  const local = preview();
  local.sdk.openBugReport();
  expect(local.playerReport).not.toHaveBeenCalled();
  expect(local.relayed).toEqual(["glitchless-build:feedback"]);
  for (const published of [preview("games.example"), preview("localhost", true)]) {
    published.sdk.openBugReport();
    expect(published.playerReport).toHaveBeenCalledOnce();
    expect(published.relayed).toEqual([]);
  }
});

it("relays bounded, scrubbed local errors and rejected promises once per burst", () => {
  const { send, advance, relayed } = preview();
  const filename = "http://localhost:8000/api/secret-path/arena.js?token=hidden";
  for (let i = 0; i < 120; i++)
    send("error", {
      message: "TypeError: missing actor",
      filename,
      lineno: 103,
      colno: 17,
      error: { stack: "at update (" + filename + ":103:17)\n" + "e".repeat(4000) },
    });
  expect(relayed).toHaveLength(1);
  expect(relayed[0]).toMatchObject({
    type: "glitchless-build:error",
    message: "TypeError: missing actor",
    source: "arena.js",
    line: 103,
    col: 17,
  });
  expect(relayed[0]?.stack).toContain("arena.js:103:17");
  expect(JSON.stringify(relayed[0])).not.toMatch(/hidden|secret-path|localhost/);
  send("unhandledrejection", { reason: new Error("No music. token=hidden") });
  expect(relayed[1]?.message).toBe("No music. [redacted]");
  send("unhandledrejection", { reason: "image failed" });
  expect(relayed[2]?.message).toBe("image failed");
  send("unhandledrejection", {
    reason: {
      get message() {
        throw new Error("unreadable");
      },
    },
  });
  for (let i = 0; i < 100; i++)
    send("error", {
      message: String(i) + "x".repeat(5000),
      filename: "a".repeat(500),
      error: { stack: "s".repeat(5000) },
    });
  expect(relayed).toHaveLength(4);
  for (const item of relayed) expect(JSON.stringify(item).length).toBeLessThan(1200);
  advance();
  send("error", { message: "new wave" });
  expect(relayed).toHaveLength(5);
});

it("extracts the first location from a promise stack without sharing the asset URL", () => {
  const { send, relayed } = preview();
  send("unhandledrejection", {
    reason: {
      message: "Missing wave",
      stack:
        "Error: Missing wave\n    at tick (http://localhost:8989/private-key/level.js?debug=1:91:5)",
    },
  });
  expect(relayed[0]).toMatchObject({
    source: "level.js",
    line: 91,
    col: 5,
    message: "Missing wave",
  });
  expect(JSON.stringify(relayed)).not.toMatch(/private-key|debug=|localhost/);
});

it("never relays runtime details in a published iframe or top-level window", () => {
  for (const page of [preview("play.example.com"), preview("localhost", true)]) {
    page.send("keydown", { key: "F9", isTrusted: true });
    page.send("error", { message: "test" });
    page.send("unhandledrejection", { reason: "test" });
    expect(page.relayed).toEqual([]);
  }
});

it("only relays trusted, unmodified local review and curtain shortcuts, never typed text", () => {
  const { send, relayed } = preview();
  for (const key of ["a", "F8", "F9"]) {
    send("keydown", { key });
    send("keydown", { key, isTrusted: true, repeat: true });
    send("keydown", { key, isTrusted: true, ctrlKey: true });
    send("keydown", { key, isTrusted: true });
  }
  expect(relayed).toEqual(["glitchless-build:review", "glitchless-build:cover"]);
});

it("only hands Studio the verified local Play script from this Build installation", async () => {
  vi.stubEnv("GLITCHLESS_BUILD_RUNTIME", "/games/untrusted/bin/glitchless-build-tools");
  try {
    const file = await robloxPlayScript();
    expect(file).toBe(
      NodeURL.fileURLToPath(
        new URL("../../../../packages/glitchless-tools/GlitchlessBuildPlay.luau", import.meta.url),
      ),
    );
    const script = await readHead(file!, 4096);
    expect(script).toContain('ExecutePlayModeAsync("glitchless")');
    expect(script).not.toMatch(/Publish|SavePlace|require\(|loadstring\(/);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("seeds browser and native versions while honoring a locked engine and opt-outs", () => {
  const game = { engine: "web", status: "starter" } as const;
  expect(playtestEngine(game, "Godot")).toBe("godot");
  expect(playtestEngine(game)).toBe("web");
  expect(playtestEngine({ engine: "web", status: "linked" })).toBe("web");
  expect(playtestEngine({ engine: "unity", status: "native" })).toBe("unity");
  expect(playtestEngine({ engine: "godot", status: "native" }, "Browser")).toBe("web");
  expect(playtestEngine({ engine: "web", status: "off" }, "Browser")).toBeUndefined();
  expect(playtestEngine(undefined, "Browser")).toBeUndefined();
  expect(playtestEngine({ engine: "godot", status: "off" }, "Unreal")).toBeUndefined();
});
