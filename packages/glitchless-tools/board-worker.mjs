/* oxlint-disable unicorn/require-post-message-target-origin -- Node workers do not accept a target origin. */
import * as NodeDiagnosticsChannel from "node:diagnostics_channel";
import * as NodeWorkerThreads from "node:worker_threads";
import { BoardNotInitialized, createAssetBoards } from "./board.mjs";

const { parentPort } = NodeWorkerThreads;
const boards = createAssetBoards();
parentPort.on("message", async ({ id, method, args }) => {
  if (method === "close") {
    await boards.close();
    process.exit();
  }
  try {
    parentPort.postMessage({ id, value: await boards[method](...args) });
  } catch (error) {
    const uninitialized = error instanceof BoardNotInitialized;
    parentPort.postMessage({ id, error: String(error?.message ?? error), uninitialized });
  }
});

// Agents post straight to a board's own port. Say that this thread is alive between their
// requests, so a queue of slow scans is not taken for a hang.
let told = 0;
NodeDiagnosticsChannel.subscribe("http.server.request.start", () => {
  if (performance.now() - told < 1000) return;
  told = performance.now();
  parentPort.postMessage({});
});
parentPort.postMessage({ ready: true });
