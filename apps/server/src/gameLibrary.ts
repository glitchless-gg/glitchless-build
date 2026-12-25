import * as NodeModule from "node:module";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The packaged library owns this server and exposes its native close methods.
import type * as NodeHttp from "node:http";
import * as Effect from "effect/Effect";
import type { AssetReview, AssetReviewRequest } from "@t3tools/contracts";

interface Library {
  libraryPath(): string;
  serve(options: { library: string; port: number }): Promise<NodeHttp.Server>;
}

interface Boards {
  ticket(root: string, allowInit: boolean): string;
  open(dir: string, initialize: boolean): Promise<number>;
  review(dir: string, request: AssetReviewRequest): Promise<AssetReview | null>;
  close(): Promise<void>;
}

export type AssetBoards = {
  open(root: string): Effect.Effect<number | null>;
  review(root: string, request: AssetReviewRequest): Effect.Effect<AssetReview | null>;
};

// Only Build's packaged stdio adapter receives a scoped, local viewer ticket.
// Each assignment can reach its game only. No game data is read at startup.
let boardHost: Boards | undefined;
export function boardSession(root: string, allowInit: boolean) {
  return boardHost?.ticket(root, allowInit);
}
export const makeAssetBoards = Effect.fn("makeAssetBoards")(function* (entry: string | undefined) {
  const log = Effect.runForkWith(yield* Effect.context());
  const warn = (message: string, cause?: unknown) => void log(Effect.logWarning(message, cause));
  const host = yield* Effect.acquireRelease(
    Effect.promise(async () => {
      if (!entry) return undefined;
      try {
        const tools = NodeModule.createRequire(entry)("../board.mjs") as {
          hostAssetBoards(warn: (message: string, cause?: unknown) => void): Promise<Boards>;
        };
        const boards = await tools.hostAssetBoards(warn);
        boardHost = boards;
        return boards;
      } catch {
        return undefined;
      }
    }),
    (boards) =>
      Effect.promise(async () => {
        if (boardHost === boards) boardHost = undefined;
        await boards?.close();
      }),
  );
  return {
    open: (root) => Effect.promise(async () => host?.open(root, true).catch(() => null) ?? null),
    review: (root, request) =>
      Effect.promise(async () => host?.review(root, request).catch(() => null) ?? null),
  } satisfies AssetBoards;
});

// The UI ships alongside the MCP binary. Its viewer binds 127.0.0.1 only.
// Acquire it on the first click, reuse it across tabs in this session and
// close it on shutdown. A busy default port must never open another app.
export const makeGameLibrary = Effect.fn("makeGameLibrary")(function* (entry: string | undefined) {
  let pending: Promise<NodeHttp.Server> | undefined;
  yield* Effect.addFinalizer(() =>
    Effect.promise(async () => {
      const server = await pending?.catch(() => undefined);
      server?.close();
      server?.closeAllConnections();
    }),
  );
  return Effect.promise(async () => {
    if (!entry) return null;
    try {
      const library = NodeModule.createRequire(entry)("glitchless-ui") as Library;
      if (!pending) {
        const opening = library.serve({ library: library.libraryPath(), port: 0 });
        pending = opening;
        void opening.then(
          (server) => {
            server.once("close", () => {
              if (pending === opening) pending = undefined;
            });
          },
          () => {
            if (pending === opening) pending = undefined;
          },
        );
      }
      const address = (await pending).address();
      return address && typeof address === "object" && address.address === "127.0.0.1"
        ? address.port
        : null;
    } catch {
      return null;
    }
  });
});
