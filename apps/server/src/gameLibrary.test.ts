import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { FetchHttpClient, HttpClient } from "effect/http";
import { boardSession, makeAssetBoards } from "./gameLibrary.ts";

it.layer(NodeServices.layer)("the game asset board", (it) => {
  it.effect(
    "loads the bundled runtime on request, reuses the listener and closes it with Build",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "glitchless-art-test-" });
        const file = path.join(root, "glitchless.board.json");
        const runtime = path.resolve(
          import.meta.dirname,
          "../../../packages/glitchless-tools/bin/glitchless-build-tools",
        );
        const ping = (port: number) =>
          HttpClient.get("http://127.0.0.1:" + port + "/api/ping").pipe(
            Effect.flatMap((r) => r.json),
            Effect.provide(FetchHttpClient.layer),
          );
        const port = yield* Effect.scoped(
          Effect.gen(function* () {
            const missing = yield* makeAssetBoards(undefined);
            expect(yield* missing.open(root)).toBeNull();
            expect(yield* missing.review(root, { action: "list" })).toBeNull();
            const { open, review } = yield* makeAssetBoards(runtime);
            const ticket = boardSession(root, false);
            expect(ticket).toBeTruthy();
            expect(boardSession(root, false)).toBe(ticket);
            expect(boardSession(root, true)).not.toBe(ticket);
            expect(yield* review(root, { action: "list" })).toEqual({
              status: "closed",
              items: [],
            });
            expect(yield* fs.exists(file)).toBe(false);
            const [first, same] = yield* Effect.all([open(root), open(root)], { concurrency: 2 });
            expect(first).toBeGreaterThan(0);
            expect(same).toBe(first);
            expect(yield* ping(first!)).toMatchObject({ board: "glitchless-board" });
            expect(yield* fs.exists(file)).toBe(true);
            expect(yield* review(root, { action: "list" })).toEqual({ status: "ready", items: [] });
            return first!;
          }),
        );
        expect(boardSession(root, false)).toBeUndefined();
        expect(yield* Effect.isSuccess(ping(port))).toBe(false);
      }),
  );
});
