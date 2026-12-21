import * as NodeHttp from "node:http";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";
import * as NodeEvents from "node:events";
import { runtime } from "./install.mjs";

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
  ".wasm": "application/wasm",
};
const limit = 132 * 1024 * 1024;
async function jsonBody(req) {
  if (req.headers["content-type"] !== "application/json") throw Error("Expected JSON.");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Error("Too large.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}
function send(res, value) {
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(value));
}
async function asset(root, route, res) {
  const name = route === "/" ? "index.html" : decodeURIComponent(route.slice(1));
  const library = name.startsWith("library/");
  if (
    !/^(index\.html|(?:assets|docs\/media|library)\/.+)$/.test(name) ||
    name.includes("\\") ||
    name.split("/").some((part) => part.startsWith("."))
  )
    throw Error("Invalid asset.");
  const base = await NodeFSP.realpath(NodePath.join(root, library ? "public" : "studio"));
  const file = await NodeFSP.realpath(NodePath.join(base, name));
  if (!file.startsWith(base + NodePath.sep) || !(await NodeFSP.stat(file)).isFile())
    throw Error("Unknown asset.");
  res.setHeader("Content-Type", types[NodePath.extname(file)] ?? "application/octet-stream");
  NodeFS.createReadStream(file)
    .on("error", () => res.destroy())
    .pipe(res);
}
export async function launch(project, expired = () => {}, reference) {
  const root = await runtime();
  const token = NodeCrypto.randomBytes(24).toString("hex");
  let origin,
    poll,
    job,
    idle,
    closed = false,
    linked = false;
  function touch() {
    clearTimeout(idle);
    idle = setTimeout(
      () => {
        close();
        expired();
      },
      30 * 60 * 1000,
    );
    idle.unref();
  }
  function dispatch() {
    if (!poll || !job || job.sent) return;
    job.sent = true;
    send(poll, { id: job.id, method: job.method, input: job.input });
    poll = null;
  }
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(idle);
    job?.finish(Error("Mazat editor disconnected."));
    server.close();
    server.closeAllConnections();
  }
  const server = NodeHttp.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    );
    try {
      if (
        !origin ||
        "http://" + req.headers.host !== origin ||
        (req.headers.origin && req.headers.origin !== origin)
      )
        throw Error("Wrong origin.");
      const route = new URL(req.url, origin).pathname;
      if (req.method === "GET") {
        if (route === "/workspace.json") return send(res, {});
        return await asset(root, route, res);
      }
      if (
        req.method !== "POST" ||
        req.headers.origin !== origin ||
        req.headers["x-editor-link"] !== token
      )
        throw Error("Not linked.");
      const data = await jsonBody(req);
      if (route === "/agent/open") {
        touch();
        return send(res, { project, reference });
      }
      if (route === "/agent/stop") {
        linked = false;
        if (poll) {
          send(poll, {});
          poll = null;
        }
        job?.finish(Error("Open the editor and select Allow agent edits again."));
        return send(res, {});
      }
      if (route === "/agent/next") {
        linked = true;
        if (poll) throw Error("One agent tab per editor.");
        poll = res;
        const timer = setTimeout(() => {
          if (poll === res) {
            poll = null;
            send(res, {});
          }
        }, 15000);
        res.on("close", () => {
          clearTimeout(timer);
          if (poll === res) poll = null;
        });
        return dispatch();
      }
      if (route === "/agent/reply" && job && job.sent && job.id === data.id) {
        job.finish(data.error ? Error(String(data.error).slice(0, 512)) : null, data.result);
        return send(res, {});
      }
      throw Error("No matching command.");
    } catch {
      if (!res.headersSent) res.writeHead(404);
      res.end();
    }
  });
  server.listen(0, "127.0.0.1");
  await NodeEvents.once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
  touch();
  return {
    url: origin + "/#link=" + token,
    close,
    async request(method, input = {}, signal) {
      if (closed) throw Error("Open a Mazat editor session first.");
      if (job) throw Error("Wait for the previous editor command.");
      if (
        !["inspect", "update", "view", "undo", "redo", "portrait", "snapshot", "export"].includes(
          method,
        )
      )
        throw Error("Unknown Mazat editor command.");
      signal?.throwIfAborted();
      touch();
      return new Promise((resolve, reject) => {
        const cancel = () =>
          job?.finish(Error("Request cancelled. Inspect the current state before retrying."));
        const timer = setTimeout(
          () =>
            job?.finish(
              Error(
                job.sent
                  ? "Command timed out. Inspect the character before retrying."
                  : "Open the returned editor link and select Allow agent edits on this character.",
              ),
            ),
          linked ? 48000 : 3500,
        );
        job = {
          id: crypto.randomUUID(),
          method,
          input,
          finish(error, result) {
            clearTimeout(timer);
            signal?.removeEventListener("abort", cancel);
            job = null;
            if (error) reject(error);
            else resolve(result);
          },
        };
        signal?.addEventListener("abort", cancel, { once: true });
        dispatch();
      });
    },
  };
}
