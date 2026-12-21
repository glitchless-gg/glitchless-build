import {
  CrewThemeStyle,
  SpectatorCheer,
  SpectatorCorner,
  SpectatorRole,
  SpectatorState,
  type SpectatorCommand,
  type SpectatorDesk,
  type SpectatorDisplay,
  type SpectatorSource,
  type SpectatorStats,
} from "@t3tools/contracts";
import { totalTokens } from "@t3tools/provider-core/server/usage";
import { priceUsage, type RateTable } from "./usage/usagePricing.ts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- This adapter owns a separate loopback listener for OBS.
import * as NodeHttp from "node:http";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- An independent view capability for each listener.
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as FiberHandle from "effect/FiberHandle";
import * as Semaphore from "effect/Semaphore";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { spectatorHtml, spectatorCss, spectatorScript } from "./spectatorPage.ts";

export type SpectatorControl = (input: SpectatorCommand) => Effect.Effect<SpectatorSource | null>;

type StudioArt = { crew: Uint8Array; room: Uint8Array };

// Only these two bundled sprites are served. No path or bytes come from a
// project, a session, or a request. Load them lazily on the first OBS lease.
export const studioArt = Effect.fn("GameSpectator.art")(function* (staticDir?: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const base = staticDir ?? path.join(import.meta.dirname, "../../web/public");
  return yield* Effect.cached(
    Effect.all({
      crew: fs.readFile(path.join(base, "glitchless", "crew.png")),
      room: fs.readFile(path.join(base, "glitchless", "room.png")),
    }).pipe(Effect.orElseSucceed(() => undefined)),
  );
});

type Pricing = { rates: RateTable; overrides: RateTable };

function estimatedUsd(stats: SpectatorStats, prices: Pricing | undefined) {
  if (!stats.pricing?.length || !prices || !stats.tokens) return undefined;
  let cost = 0;
  let counted = 0;
  for (const { model, totals, calls } of stats.pricing) {
    const priced = priceUsage(
      prices.rates,
      {
        model,
        totals,
        speed: "standard",
        modelCalls: calls,
        reportedCostUsd: null,
      },
      prices.overrides,
    );
    if (priced.costSource === "unpriced") return undefined;
    cost += priced.costUsd;
    counted += totalTokens(totals);
  }
  return counted === stats.tokens && Number.isFinite(cost) && cost >= 0 ? cost : undefined;
}

// Public quest labels can be supplied by a writer. Drop path-like references,
// pasted transcripts, control characters and markup instead of broadcasting them.
function publicLabel(value: string | undefined, fallback: string, max = 72) {
  return typeof value === "string" &&
    value.length <= max &&
    value.trim() &&
    !/@|\b(?:sk[-_]|gl_sk_|xox[baprs]-|gh[pousr]_|github_pat_|AKIA|bearer\s|(?:[a-z]+_)?(?:key|password|token|secret)\s*[:=]|(?:\d{1,3}\.){3}\d{1,3}\b)/iu.test(
      value,
    ) &&
    !/[\\/<>\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]|`|\b(?:user|assistant|system|developer|tool):|\w\.(?:tsx?|jsx?|html|md|png|jpeg|jpg|gd|json|project|cs|cpp|blend|env)\b/iu.test(
      value,
    )
    ? value
    : fallback;
}
function count(n: number) {
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}

const decodeStyle = Schema.decodeUnknownSync(CrewThemeStyle);
function publicStyle(value: unknown) {
  try {
    return decodeStyle(value, { onExcessProperty: "error" });
  } catch {
    return null;
  }
}

// No application routes, login cookies, filenames or transcript data on this origin.
// Rebuild the small public payload explicitly, even for direct in-process callers.
function forView(
  {
    quest,
    active,
    cheer,
    cheerKind,
    corner,
    labels,
    desks,
    showTheme,
    theme,
    crew: seats,
    showStats,
    stats,
  }: SpectatorDisplay,
  prices: Pricing | undefined,
) {
  const style = showTheme === true ? publicStyle(theme) : null;
  const { start, done: win, swarm, cook, crew, chat, play } = { ...labels, ...style?.calls };
  const visible =
    desks === true && Array.isArray(seats)
      ? seats.slice(0, 5).flatMap<SpectatorDesk>((seat, i) => {
          const role = SpectatorRole.literals.find((r) => r === seat?.role);
          const state = SpectatorState.literals.find((s) => s === seat?.state);
          if (i === 0)
            return [
              {
                role: "lead" as const,
                state: role === "lead" && state ? state : ("idle" as const),
              },
            ];
          return role && role !== "lead" && state ? [{ role, state }] : [];
        })
      : undefined;
  return JSON.stringify({
    quest: quest
      ? {
          phase: publicLabel(quest.phase, "Quest", 36),
          objective: publicLabel(quest.objective, "…", 96),
          done: quest.done === true,
        }
      : null,
    active: count(active),
    corner: SpectatorCorner.literals.find((c) => c === corner),
    cheerKind: SpectatorCheer.literals.find((k) => k === cheerKind),
    ...(desks === true ? { desks: true } : {}),
    ...(style
      ? {
          theme: {
            accent: style.accent,
            effect: style.effect,
            mascot: style.mascot,
            ...(desks === true ? { lines: style.lines, tag: style.tag } : {}),
          },
        }
      : {}),
    ...(visible?.length ? { crew: visible } : {}),
    ...(showStats === true && stats
      ? {
          stats: {
            elapsedSeconds: count(stats.elapsedSeconds),
            builds: count(stats.builds),
            buildLabel: publicLabel(stats.buildLabel, "builds"),
            tokens: stats.tokens ? count(stats.tokens) : undefined,
            tokenLabel: publicLabel(stats.tokenLabel, "tokens"),
            costUsd: estimatedUsd(stats, prices),
          },
        }
      : {}),
    cheer: count(cheer),
    labels: {
      start: publicLabel(start, "New quest"),
      done: publicLabel(win, "Quest complete"),
      swarm: publicLabel(swarm, "Swarm launched"),
      cook: publicLabel(cook, "Let’s cook!"),
      crew: publicLabel(crew, "Crew"),
      chat: chat ? publicLabel(chat, "Chat’s idea!") : undefined,
      play: play ? publicLabel(play, "Playtest time!") : undefined,
    },
  });
}

function localSource(read: () => string | null, art: StudioArt | undefined) {
  const id = NodeCrypto.randomUUID();
  const base = "/" + id + "/";
  const server = NodeHttp.createServer((req, res) => {
    const host = "127.0.0.1:" + req.socket.localPort;
    // A new private lease can immediately reclaim this port. Don't let an
    // HTTP connection outlive its lease in a browser's keep-alive pool.
    res.setHeader("Connection", "close");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Referrer-Policy", "no-referrer");
    const send = (type: string, body: string) => {
      res.writeHead(200, { "Content-Type": type + "; charset=utf-8" });
      res.end(body);
    };
    if (
      req.method === "GET" &&
      req.headers.host === host &&
      (!req.headers.origin || req.headers.origin === "http://" + host)
    ) {
      switch (req.url) {
        case base:
          return send("text/html", spectatorHtml);
        case base + "style.css":
          return send("text/css", spectatorCss);
        case base + "view.js":
          return send("text/javascript", spectatorScript);
        case base + "crew.png":
        case base + "room.png":
          if (!art) break;
          res.writeHead(200, { "Content-Type": "image/png" });
          res.end(req.url === base + "crew.png" ? art.crew : art.room);
          return;
        case base + "state":
          return send("application/json", read() ?? "null");
      }
    }
    res.writeHead(404);
    res.end();
  });
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  return { server, id, close };
}

// Only an explicit start may open a viewer. Late heartbeats cannot resurrect it.
// One lease per local host prevents a second window from taking over an on-air overlay.
export const makeGameSpectator = Effect.fn("GameSpectator.make")(function* (
  art: Effect.Effect<StudioArt | undefined> = Effect.undefined,
  pricing: Effect.Effect<Pricing | undefined> = Effect.undefined,
) {
  const serial = yield* Semaphore.make(1);
  let showing:
    | { session: string; source: SpectatorSource; close: () => void; payload: string }
    | undefined;
  const expiry = yield* FiberHandle.make();
  const stop = () => {
    showing?.close();
    showing = undefined;
  };
  yield* Effect.addFinalizer(() => Effect.sync(stop));
  const update = Effect.fn("GameSpectator.update")(function* ({
    session,
    open,
    display,
  }: SpectatorCommand) {
    if (showing && showing.session !== session) return null;
    if (!display) {
      stop();
      yield* FiberHandle.clear(expiry);
      return null;
    }
    if (!showing && !open) return null;
    const prices =
      display.showStats === true && display.stats?.pricing?.length ? yield* pricing : undefined;
    const payload = forView(display, prices);
    if (!showing) {
      const { server, id, close } = localSource(
        () => (showing?.source.id === id ? showing.payload : null),
        yield* art,
      );
      const port = yield* Effect.tryPromise({
        try: (signal) =>
          new Promise<number>((resolve, reject) => {
            const ready = () => {
              server.off("error", fallback);
              server.off("error", reject);
              const address = server.address();
              if (address && typeof address === "object" && address.address === "127.0.0.1")
                resolve(address.port);
              else reject(new Error("Cannot open the local spectator view."));
            };
            const fallback = (error: NodeJS.ErrnoException) => {
              if (signal.aborted || (error.code !== "EADDRINUSE" && error.code !== "EACCES")) {
                reject(error);
                return;
              }
              server.once("error", reject);
              server.listen({ host: "127.0.0.1", port: 0, signal });
            };
            server.once("listening", ready);
            server.once("error", fallback);
            server.listen({ host: "127.0.0.1", port: 5392, signal });
          }),
        catch: () => "unavailable" as const,
      }).pipe(Effect.orElseSucceed(() => null));
      if (!port) {
        close();
        return null;
      }
      showing = { source: { id, port }, session, close, payload };
    }
    showing.payload = payload;
    yield* FiberHandle.run(
      expiry,
      Effect.sleep("16 seconds").pipe(Effect.andThen(serial.withPermits(1)(Effect.sync(stop)))),
    );
    return showing.source;
  }, serial.withPermits(1));
  return update satisfies SpectatorControl;
});
