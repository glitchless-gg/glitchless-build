import { type DesktopBridge, PRIMARY_LOCAL_ENVIRONMENT_ID } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { HttpClient, HttpClientRequest } from "effect/http";

import { __resetDesktopPrimaryAuthForTests } from "./desktopAuth";
import * as PrimaryEnvironmentHttpLayer from "./httpLayer";

function createSignal<A>() {
  let resolve!: (value: A) => void;
  const promise = new Promise<A>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

describe("primary environment HTTP layer", { concurrent: false }, () => {
  afterEach(() => {
    __resetDesktopPrimaryAuthForTests();
    Reflect.deleteProperty(globalThis, "window");
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.effect("uses cookie credentials for browser primary environments", () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: {
          href: "http://127.0.0.1:3773/settings",
          origin: "http://127.0.0.1:3773",
        },
      },
    });

    return Effect.gen(function* () {
      yield* HttpClient.get("http://127.0.0.1:3773/api/auth/session");

      const request = new Request(fetchMock.mock.calls[0]?.[0], fetchMock.mock.calls[0]?.[1]);
      expect(request.credentials).toBe("include");
      expect(request.headers.get("authorization")).toBeNull();
    }).pipe(Effect.provide(PrimaryEnvironmentHttpLayer.layerForCurrentOrigin()));
  });

  it.effect("uses bearer auth without cookies for desktop-managed primaries", () => {
    const requested = createSignal<void>();
    const bearerToken = createSignal<string>();
    let renewed: string | undefined;
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { origin: "t3code://app" },
        desktopBridge: {
          getLocalEnvironmentEnabled: () => true,
          getLocalEnvironmentBootstraps: () => [
            {
              id: PRIMARY_LOCAL_ENVIRONMENT_ID,
              label: "Local environment",
              httpBaseUrl: "http://127.0.0.1:3773",
              wsBaseUrl: "ws://127.0.0.1:3773",
            },
          ],
          getLocalEnvironmentBearerToken: () => {
            requested.resolve(undefined);
            return renewed === undefined ? bearerToken.promise : Promise.resolve(renewed);
          },
        } as unknown as DesktopBridge,
      },
    });

    return Effect.gen(function* () {
      const requestFiber = yield* HttpClient.get(
        "http://127.0.0.1:3773/api/connect/link-state",
      ).pipe(Effect.forkChild);
      yield* Effect.promise(() => requested.promise);
      expect(fetchMock).not.toHaveBeenCalled();
      bearerToken.resolve("desktop-bearer-token");
      yield* Fiber.join(requestFiber);

      const request = new Request(fetchMock.mock.calls[0]?.[0], fetchMock.mock.calls[0]?.[1]);
      expect(request.credentials).not.toBe("include");
      expect(request.headers.get("authorization")).toBe("Bearer desktop-bearer-token");

      renewed = "renewed-bearer-token";
      yield* HttpClient.get("http://127.0.0.1:3773/api/connect/link-state");
      const later = new Request(fetchMock.mock.calls[1]?.[0], fetchMock.mock.calls[1]?.[1]);
      expect(later.headers.get("authorization")).toBe("Bearer renewed-bearer-token");
    }).pipe(Effect.provide(PrimaryEnvironmentHttpLayer.layerForCurrentOrigin()));
  });

  it.effect("never sends a desktop credential to a port lost during startup", () => {
    const requested = createSignal<void>();
    const token = createSignal<string>();
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    let port = 3774;
    const getLocalEnvironmentBootstraps = vi.fn(() => [
      {
        id: PRIMARY_LOCAL_ENVIRONMENT_ID,
        label: "Local environment",
        httpBaseUrl: "http://127.0.0.1:" + port,
        wsBaseUrl: "ws://127.0.0.1:" + port,
      },
    ]);
    vi.stubGlobal("window", {
      location: { origin: "t3code://app" },
      desktopBridge: {
        getLocalEnvironmentEnabled: () => true,
        getLocalEnvironmentBootstraps,
        getLocalEnvironmentBearerToken: () => {
          requested.resolve(undefined);
          return token.promise;
        },
      },
    });
    return Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient;
      // The generated API client adds its origin to a relative path in a later mapping.
      const session = (origin: string) =>
        HttpClient.mapRequest(http, HttpClientRequest.prependUrl(origin)).get("/api/auth/session");
      const stale = session("http://127.0.0.1:3774");
      const pending = yield* stale.pipe(Effect.flip, Effect.forkChild);
      yield* Effect.promise(() => requested.promise);
      port = 49111;
      token.resolve("desktop-bearer-token");
      yield* Fiber.join(pending);
      yield* Effect.flip(stale);
      yield* Effect.flip(HttpClient.get("https://remote.example.com/api/auth/session"));
      expect(fetchMock).not.toHaveBeenCalled();
      yield* session("http://127.0.0.1:49111");
      expect(fetchMock).toHaveBeenCalledOnce();
      const request = new Request(fetchMock.mock.calls[0]?.[0], fetchMock.mock.calls[0]?.[1]);
      expect(request.headers.get("authorization")).toBe("Bearer desktop-bearer-token");
      expect(request.url).toBe("http://127.0.0.1:49111/api/auth/session");
      expect(getLocalEnvironmentBootstraps).toHaveBeenCalledOnce();
    }).pipe(Effect.provide(PrimaryEnvironmentHttpLayer.layerForCurrentOrigin()));
  });

  it.effect("keeps the configured local development proxy and descriptor endpoint usable", () => {
    const origin = "http://localhost:5173";
    vi.stubEnv("VITE_DEV_SERVER_URL", origin);
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", {
      location: { origin, href: origin + "/" },
      desktopBridge: {
        getLocalEnvironmentEnabled: () => true,
        getLocalEnvironmentBootstraps: () => [
          {
            id: PRIMARY_LOCAL_ENVIRONMENT_ID,
            httpBaseUrl: "http://127.0.0.1:49111",
            wsBaseUrl: "ws://127.0.0.1:49111",
          },
        ],
        getLocalEnvironmentBearerToken: () => Promise.resolve("desktop-bearer-token"),
      },
    });
    return Effect.gen(function* () {
      yield* HttpClient.get(origin + "/api/auth/session");
      yield* HttpClient.get("http://127.0.0.1:49111/.well-known/t3/environment");
      expect(fetchMock).toHaveBeenCalledTimes(2);
      for (const [url, init] of fetchMock.mock.calls) {
        expect(new Request(url, init).headers.get("authorization")).toBe(
          "Bearer desktop-bearer-token",
        );
      }
    }).pipe(Effect.provide(PrimaryEnvironmentHttpLayer.layerForCurrentOrigin()));
  });
});
