import {
  COMPOSER_CONTEXT_REVIEW_TEXT_MAX_CHARS,
  NativeFeedback,
  PLAYTEST_TIMELINE_LIMIT,
  PlaytestEventName,
  type LocalPlaytestReport,
  PLAYTEST_SCREENSHOT_LIMIT,
  type PlaytestCommand,
  type PlaytestInbox,
} from "@t3tools/contracts";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as FiberHandle from "effect/FiberHandle";
import * as Semaphore from "effect/Semaphore";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The engine only reaches a separate, write-only loopback inbox.
import * as NodeHttp from "node:http";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Local handles for the single note under review.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Resolve every path before opening a fixed, bounded regular file.
import * as NodeFSP from "node:fs/promises";
import * as Path from "effect/Path";
import { readHead } from "./project/NewGame.ts";

export type PlaytestControl = (
  input: PlaytestCommand,
  root?: string,
) => Effect.Effect<PlaytestInbox | null>;
type Pending = NonNullable<PlaytestInbox["pending"]>;
type Channel = Pick<Pending, "engine" | "folder"> & { id: string; key: string };

function sameDraft(a: Pending, b: Pending) {
  const left = a.feedback.controls ?? [];
  const right = b.feedback.controls ?? [];
  return (
    a.folder === b.folder &&
    a.engine === b.engine &&
    a.feedback.note === b.feedback.note &&
    a.feedback.screenshot === b.feedback.screenshot &&
    left.length === right.length &&
    left.every((c, i) => c.label === right[i]?.label && c.value === right[i]?.value)
  );
}

const decode = Schema.decodeUnknownSync(NativeFeedback);
// Each UTF-16 code unit may occupy six bytes when a kit escapes JSON.
// Keep the original envelope allowance and the independent screenshot cap.
const feedbackLimit = COMPOSER_CONTEXT_REVIEW_TEXT_MAX_CHARS * 6 + 8192;

// A native game may replace only its own latest local report. Never accept event
// properties, paths, log messages or chat/feedback actions on this endpoint.
const milliseconds = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999999000 }));
// An engine may send a valid identifier that the privacy filter excludes.
// Check structure first, then admit only safe names into the report.
const wireName = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,39}$/i));
const safeName = Schema.is(PlaytestEventName);
const decodeSample = Schema.decodeUnknownSync(
  Schema.Struct({
    elapsedMs: milliseconds,
    frames: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60000 }))).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(120),
    ),
    events: Schema.Array(Schema.Struct({ name: wireName, atMs: milliseconds })).check(
      Schema.isMaxLength(PLAYTEST_TIMELINE_LIMIT),
    ),
    errors: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999999 }))),
    partial: Schema.optional(Schema.Boolean),
    automated: Schema.optional(Schema.Boolean),
  }),
);

function readSample(body: string, folder: string): LocalPlaytestReport | "automated" | null {
  try {
    const sample = decodeSample(JSON.parse(body), { onExcessProperty: "error" });
    // Tool-driven checks can verify delivery without replacing the player's run.
    if (sample.automated) return "automated";
    const frames = [...sample.frames].sort((a, b) => a - b);
    const counts = new Map<string, number>();
    const timeline = [];
    let latest = 0;
    for (const { name, atMs } of sample.events) {
      if (atMs < latest || atMs > sample.elapsedMs) return null;
      latest = atMs;
      if (!safeName(name)) continue;
      timeline.push({ name, atMs });
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const filtered = timeline.length !== sample.events.length;
    if (filtered && !timeline.length) return null;
    const take = folder.match(/-version-(\d{1,5})(?:-|$)/)?.[1];
    return {
      version: take ? "v" + take : "",
      seconds: Math.round(sample.elapsedMs / 1000),
      fps: Math.max(1, Math.round((1000 * frames.length) / frames.reduce((a, b) => a + b, 0))),
      p95: frames[Math.ceil(frames.length * 0.95) - 1]!,
      errors: sample.errors ?? null,
      events: Array.from(counts, ([name, count]) => ({ name, count })).slice(0, 16),
      timeline,
      ...(filtered || counts.size > 16 || sample.partial ? { partial: true } : {}),
    };
  } catch {
    return null;
  }
}

function validScreenshot(url: string) {
  const data = url.slice("data:image/jpeg;base64,".length);
  const bytes = Buffer.from(data, "base64");
  const size = readImageDimensions(bytes);
  return (
    bytes.toString("base64") === data &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff &&
    bytes.at(-2) === 0xff &&
    bytes.at(-1) === 0xd9 &&
    !!size &&
    Math.max(size.width, size.height) <= 960
  );
}

function readFeedback(body: string, composing: boolean): NativeFeedback | null {
  try {
    const result = decode(JSON.parse(body), { onExcessProperty: "error" });
    if (result.screenshot && !validScreenshot(result.screenshot)) return null;
    const labels = new Set<string>();
    for (const { label, value } of result.controls ?? []) {
      if (
        !label.trim() ||
        labels.has(label.trim()) ||
        !Number.isFinite(value) ||
        /[\p{Cc}\p{Cf}]/u.test(label)
      )
        return null;
      labels.add(label.trim());
    }
    const note = result.note
      .replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!composing && !note && !labels.size && !result.screenshot) return null;
    return { ...result, note };
  } catch {
    return null;
  }
}

// Read only the marker emitted with the bundled kit. Neither a path nor an
// executable is ever taken from the guide or from an engine's HTTP request.
async function channelAt(path: Path.Path, root: string, folder: string): Promise<Channel | null> {
  if (folder && !/^playable-[a-z0-9-]{1,48}-[a-zA-Z0-9]{6}$/.test(folder)) return null;
  try {
    const cwd = await NodeFSP.realpath(root);
    const file = path.join(cwd, folder, "GLITCHLESS-PLAYTEST.md");
    if ((await NodeFSP.realpath(file)) !== file) return null;
    const tag =
      /^<!-- build-playtest:(godot|unity|unreal|roblox):([a-f0-9]{24})-([a-f0-9]{24}) -->\r?\n/.exec(
        (await readHead(file, 128)) ?? "",
      );
    if (!tag) return null;
    return { folder, engine: tag[1] as Pending["engine"], id: tag[2]!, key: tag[3]! };
  } catch {
    return null;
  }
}

export async function isRobloxPlaytest(path: Path.Path, root: string, entry: string) {
  const relative = path.relative(root, entry);
  if (path.isAbsolute(relative) || relative.startsWith(".." + path.sep)) return false;
  const [folder, child] = relative.split(path.sep);
  const take = folder && child ? await channelAt(path, root, folder) : null;
  return (take ?? (await channelAt(path, root, "")))?.engine === "roblox";
}

function listener(
  channel: Channel,
  receive: (entry: Pending) => boolean,
  sample: (report: LocalPlaytestReport) => boolean,
) {
  const server = NodeHttp.createServer(
    { requestTimeout: 5000, headersTimeout: 5000, maxHeaderSize: 8192 },
    (req, res) => {
      const reply = (status: number, text = "") => {
        res.writeHead(status, {
          Connection: "close",
          "Cache-Control": "no-store",
          "Content-Type": "text/plain",
          "Content-Length": Buffer.byteLength(text),
          "Cross-Origin-Resource-Policy": "same-origin",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(text);
      };
      // Studio permits plugin calls via localhost. Keep the listener IPv4-only
      // and require this exact port, a non-browser request and a paired draft.
      if (
        (req.headers.host !== "127.0.0.1:" + req.socket.localPort &&
          !(
            channel.engine === "roblox" && req.headers.host === "localhost:" + req.socket.localPort
          )) ||
        req.headers.origin !== undefined ||
        req.headers["sec-fetch-site"] !== undefined
      )
        return reply(403);
      // Only a random routing ID is public. No endpoints for reading notes,
      // editing files, running commands, discovering paths or sending to chat.
      if (req.method === "GET" && req.url === "/ready")
        return reply(200, "glitchless:" + channel.id);
      // A blank composer is an explicit request for the local input UI. It
      // has no authority to record, choose a thread or send a message.
      const composing = req.url === "/feedback/compose";
      const sampling = req.url === "/playtest";
      if (req.method !== "POST" || (!composing && !sampling && req.url !== "/feedback"))
        return reply(404);
      if (req.headers["x-glitchless-pair"] !== channel.key) return reply(403);
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? ""))
        return reply(415);
      const chunks: Buffer[] = [];
      let size = 0;
      req.on("error", () => res.destroy());
      req.on("data", (chunk: Buffer) => {
        if (res.writableEnded) return;
        size += chunk.length;
        if (size > (sampling ? 16384 : feedbackLimit + PLAYTEST_SCREENSHOT_LIMIT))
          return reply(413);
        chunks.push(chunk);
      });
      req.on("end", () => {
        if (res.writableEnded) return;
        const body = Buffer.concat(chunks).toString("utf8");
        if (sampling) {
          const report = readSample(body, channel.folder);
          if (!report) return reply(400);
          if (report === "automated") return reply(200);
          return reply(sample(report) ? 200 : 409);
        }
        const feedback = readFeedback(body, composing);
        if (size > feedbackLimit + (feedback?.screenshot?.length ?? 0)) return reply(413);
        if (!feedback) return reply(400);
        reply(
          receive({
            folder: channel.folder,
            engine: channel.engine,
            feedback,
            id: NodeCrypto.randomUUID(),
          })
            ? 200
            : 409,
        );
      });
    },
  );
  server.maxConnections = 12;
  server.setTimeout(5000);
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  const listen = (signal: AbortSignal) =>
    new Promise<boolean>((resolve) => {
      let port = 5393;
      const next = () => {
        if (port > 5399 || signal.aborted) {
          resolve(false);
          return;
        }
        server.listen({ host: "127.0.0.1", port: port++, signal });
      };
      const failed = (error: NodeJS.ErrnoException) => {
        if (error.code === "EADDRINUSE") next();
        else resolve(false);
      };
      server.on("error", failed);
      server.once("listening", () => {
        server.off("error", failed);
        resolve(true);
      });
      next();
    });
  return { listen, close };
}

// The host view renews a short lease. A stale tab cannot redirect another
// game's feedback or reopen a listener with a late heartbeat.
export const makeNativePlaytest = Effect.fn("NativePlaytest.make")(function* () {
  const path = yield* Path.Path;
  const serial = yield* Semaphore.make(1);
  const expiry = yield* FiberHandle.make();
  let active:
    | {
        session: string;
        projectId: string;
        close: Array<() => void>;
        pending?: Pending;
        sample?: NonNullable<PlaytestInbox["sample"]>;
        sampleChannel?: string;
      }
    | undefined;
  const stop = () => {
    for (const close of active?.close ?? []) close();
    active = undefined;
  };
  yield* Effect.addFinalizer(() => Effect.sync(stop));
  const control = Effect.fn("NativePlaytest.control")(function* (
    input: PlaytestCommand,
    root?: string,
  ) {
    if (input.action === "start" && root) {
      const prior =
        active?.session === input.session && active.projectId === input.projectId
          ? active
          : undefined;
      stop();
      const lease: NonNullable<typeof active> = {
        session: input.session,
        projectId: input.projectId,
        close: [],
        ...(prior?.pending ? { pending: prior.pending } : {}),
      };
      active = lease;
      const ids = new Set<string>();
      for (const folder of new Set(input.folders ?? [""])) {
        const channel = yield* Effect.promise(() => channelAt(path, root, folder));
        if (!channel || ids.has(channel.id)) continue;
        ids.add(channel.id);
        const port = listener(
          channel,
          (entry) => {
            if (active !== lease) return false;
            // A double click or a retry after a lost reply must preserve the open review.
            if (lease.pending) return sameDraft(lease.pending, entry);
            lease.pending = entry;
            return true;
          },
          (report) => {
            if (active !== lease) return false;
            // Another version left open can still offer notes, but must not
            // replace the run the creator chose in Play.
            if (input.playing !== undefined && input.playing !== channel.folder) return true;
            lease.sample = { id: NodeCrypto.randomUUID(), folder: channel.folder, report };
            lease.sampleChannel = channel.id;
            return true;
          },
        );
        const ok = yield* Effect.tryPromise({
          try: port.listen,
          catch: () => "unavailable" as const,
        }).pipe(Effect.orElseSucceed(() => false));
        if (!ok) {
          port.close();
          continue;
        }
        lease.close.push(port.close);
        // New versions can arrive between the game's last POST and the next
        // inbox poll. Carry that report only for the same still-selected kit.
        if (
          !lease.sample &&
          prior?.sample &&
          prior.sampleChannel === channel.id &&
          prior.sample.folder === channel.folder &&
          (input.playing === undefined || input.playing === channel.folder)
        ) {
          lease.sample = prior.sample;
          lease.sampleChannel = channel.id;
        }
      }
    }
    if (!active || active.session !== input.session || active.projectId !== input.projectId)
      return null;
    if (input.action === "stop" || !active.close.length) {
      stop();
      yield* FiberHandle.clear(expiry);
      return null;
    }
    if (input.reviewed && active.pending?.id === input.reviewed) delete active.pending;
    yield* FiberHandle.run(
      expiry,
      Effect.sleep("90 seconds").pipe(Effect.andThen(serial.withPermits(1)(Effect.sync(stop)))),
    );
    const pending = active.pending;
    // A review can stay open for minutes. Send the frame just once to its owner.
    const draft =
      pending?.feedback.screenshot && input.received === pending.id
        ? {
            ...pending,
            feedback: { note: pending.feedback.note, controls: pending.feedback.controls },
          }
        : pending;
    return {
      connected: active.close.length,
      ...(active.sample && input.sampled !== active.sample.id ? { sample: active.sample } : {}),
      ...(draft ? { pending: draft } : {}),
    };
  }, serial.withPermits(1));
  return control satisfies PlaytestControl;
});
