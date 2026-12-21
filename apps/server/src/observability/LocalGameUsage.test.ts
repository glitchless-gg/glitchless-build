import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { canMeasure, localUsageFile, measuredPage } from "./LocalGameUsage.ts";

const selection = {
  model: "claude-private-name",
  instanceId: ProviderInstanceId.make("private-instance"),
};
it.effect("uses an owner-only local file and excludes prompt, identifiers and error text", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped();
    const file = dir + "/test";
    expect(localUsageFile("/a", dir)).not.toBe(localUsageFile("/b", dir));
    expect(yield* canMeasure(file)).toBe(false);
    const page = yield* measuredPage(undefined, selection, (listener) => {
      expect(listener).toBeUndefined();
      return Effect.succeed("private HTML");
    });
    expect(page).toBe("private HTML");
    if ((yield* HostProcess.Platform) === "win32") return;
    yield* fs.writeFileString(file, "", { mode: 0o600 });
    expect(yield* canMeasure(file)).toBe(true);
    yield* measuredPage(file, selection, (listener) => {
      listener?.({
        usageStatus: "complete",
        usageScope: "main_agent",
        hasSubagents: false,
        inputTokens: 23,
        cachedInputTokens: 13,
        outputTokens: 4,
      });
      return Effect.succeed("private HTML");
    });
    const failed = yield* measuredPage(file, selection, () => Effect.fail("private error")).pipe(
      Effect.flip,
    );
    expect(failed).toBe("private error");
    const raw = yield* fs.readFileString(file);
    expect(raw).not.toContain("private");
    expect(raw.trim().split("\n")).toHaveLength(2);
    expect(raw).toContain('"input":23,"cached":13,"output":4');
    expect(raw).toContain('"result":"failed","status":"unavailable","input":null');
    yield* fs.symlink(file, file + ".link");
    expect(yield* canMeasure(file + ".link")).toBe(false);
    const write = (target: string) =>
      measuredPage(target, selection, () => Effect.succeed("original HTML"));
    expect(yield* write(file + ".link")).toBe("original HTML");
    expect(yield* write(dir + "/absent")).toBe("original HTML");
    expect(yield* fs.exists(dir + "/absent")).toBe(false);
    yield* fs.chmod(file, 0o644);
    expect(yield* canMeasure(file)).toBe(false);
    yield* write(file);
    expect(yield* fs.readFileString(file)).toBe(raw);
    yield* fs.chmod(file, 0o600);
    yield* fs.writeFileString(file, "x".repeat(2 ** 20));
    expect(yield* canMeasure(file)).toBe(false);
    yield* write(file);
    expect((yield* fs.readFileString(file)).length).toBe(2 ** 20);
  }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
);
