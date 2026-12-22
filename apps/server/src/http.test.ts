import { expect, it } from "@effect/vitest";
import { describe } from "vite-plus/test";
import { chromium } from "playwright-core";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Context from "effect/Context";
import { GAME_CHECK_MAX_HTML_BYTES } from "./assets/AssetAccess.ts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Queue from "effect/Queue";
import {
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import {
  injectMcpAppCsp,
  injectMcpAppCookieBootstrap,
  injectMcpAppDocumentBootstrap,
  injectMcpAppThemeBootstrap,
  MCP_APP_MAX_HTML_BYTES,
} from "@t3tools/shared/mcpApp";
import {
  AuthOrchestrationOperateScope,
  AuthSessionId,
  ORCHESTRATION_PROTOCOL_HEADER,
} from "@t3tools/contracts";
import { layerOtlpSerialization } from "@t3tools/shared/observability";
import {
  DESKTOP_READINESS_PROOF_PATH,
  isValidDesktopReadinessProof,
} from "@t3tools/shared/desktopReadinessProof";
import { FILE_PREVIEW_SCROLL_SCRIPT } from "@t3tools/shared/htmlRender";

import { openMediaFile } from "./assets/MediaFile.ts";
import * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import * as ServerConfig from "./config.ts";
import * as BrowserTraceCollector from "./observability/BrowserTraceCollector.ts";

import { assetResponseHeaders, assetFileResponse, downloadContentDisposition } from "./http.ts";
import * as ServerHttp from "./http.ts";
import { firstGameCheck } from "./project/previewGameScripts.ts";

describe("MCP app asset responses", () => {
  it.effect(
    "transforms existing snapshots only with explicit render intent and fresh metadata",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-mcp-theme-" });
        const file = path.join(directory, "app.html");
        const html = injectMcpAppCsp(
          "<html><head><script>vendor()</script></head><body>☃</body></html>",
          undefined,
        );
        yield* fs.writeFileString(file, html);
        const proof = "document-proof";
        const asset = {
          path: file,
          mimeType: "text/html",
          renderIntent: "mcp-app" as const,
          mcpAppDocumentProof: proof,
        };
        for (const method of ["GET", "HEAD"] as const) {
          const response = HttpServerResponse.toWeb(
            yield* assetFileResponse(asset, "bytes=0-1", undefined, method, true),
          );
          const expected = injectMcpAppDocumentBootstrap(
            injectMcpAppCookieBootstrap(injectMcpAppThemeBootstrap(html)),
            proof,
          );
          expect(response.status).toBe(200);
          expect(response.headers.get("content-length")).toBe(
            String(new TextEncoder().encode(expected).byteLength),
          );
          expect(response.headers.get("etag")).toBeNull();
          expect(response.headers.get("last-modified")).toBeNull();
          expect(response.headers.get("cache-control")).toBe("private, no-store");
          expect(response.headers.get("referrer-policy")).toBe("no-referrer");
          expect(response.headers.get("content-security-policy")).toBe(
            "sandbox allow-scripts allow-forms allow-popups allow-downloads",
          );
          expect(yield* Effect.promise(() => response.text())).toBe(
            method === "HEAD" ? "" : expected,
          );
        }
        const fetched = HttpServerResponse.toWeb(yield* assetFileResponse(asset));
        expect(yield* Effect.promise(() => fetched.text())).not.toContain(proof);
        for (const download of [false, true]) {
          const response = HttpServerResponse.toWeb(
            yield* assetFileResponse({
              path: file,
              mimeType: "text/html",
              download,
              ...(download ? { renderIntent: "mcp-app" as const } : {}),
            }),
          );
          expect(yield* Effect.promise(() => response.text())).toBe(html);
        }
      }).pipe(Effect.provide(layerFileResponse)),
  );
});

describe("workspace page preview responses", () => {
  it.effect(
    "keeps the game opaque and requests anonymous errors only from real local scripts",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "game-script-" });
        const file = path.join(dir, "index.html");
        const js = path.join(dir, "level.js");
        const original = [
          '<script defer src="./level.js"></script>',
          '<!-- <script src="ignored.js"></script> -->',
          "<script>const label = '<script src=\"example.js\">'</script>",
          '<script src="https://example.com/lib.js"></script>',
          '<script src="//example.com/lib.js"></script>',
          '<script crossorigin="use-credentials" src="vendor.js"></script>',
        ].join("\n");
        yield* fs.writeFileString(file, original);
        yield* fs.writeFileString(js, "throw Error('wave')");
        const asset = { path: file, renderIntent: "file-preview" as const, gamePlay: true };
        const read = (frame: boolean) =>
          assetFileResponse(asset, undefined, undefined, "GET", frame).pipe(
            Effect.map(HttpServerResponse.toWeb),
          );
        const frame = yield* read(true);
        expect(yield* Effect.promise(() => frame.text())).toBe(
          original.replace("defer src", 'defer crossorigin="anonymous" src') +
            FILE_PREVIEW_SCROLL_SCRIPT,
        );
        expect(frame.headers.get("content-security-policy")).not.toContain("allow-same-origin");
        expect(frame.headers.get("access-control-allow-origin")).toBeNull();
        const directory = "http://127.0.0.1:5011/api/assets/html.signature/";
        const probe = (gameCheck: string, navigation = true) =>
          assetFileResponse({ ...asset, gameCheck }, undefined, undefined, "GET", navigation).pipe(
            Effect.map(HttpServerResponse.toWeb),
          );
        const check = yield* probe(directory);
        const policy = check.headers.get("content-security-policy");
        expect(policy).toContain("sandbox allow-scripts");
        expect(policy).toContain("default-src 'none'");
        expect(policy).toContain("frame-src 'none'");
        expect(policy).toContain("connect-src " + directory + " blob:;");
        expect(policy).toContain("'wasm-unsafe-eval'");
        expect(policy).not.toContain("'unsafe-eval'");
        expect(policy).not.toContain("allow-same-origin");
        expect(policy).not.toContain("https://example.com");
        expect(check.headers.get("permissions-policy")).toContain("autoplay=()");
        const probeHtml = yield* Effect.promise(() => check.text());
        expect(probeHtml).toContain("glitchless-build:first-check");
        expect(probeHtml).not.toContain("<script");
        expect((yield* probe(directory, false)).status).toBe(422);
        expect((yield* probe("https://example.com/")).status).toBe(422);
        expect((yield* probe(directory + "; media-src *")).status).toBe(422);
        // A game can carry its art in the page. Only one past the check's own limit is refused.
        for (const [size, status] of [
          [MCP_APP_MAX_HTML_BYTES * 2, 200],
          [GAME_CHECK_MAX_HTML_BYTES, 422],
        ] as const) {
          yield* fs.writeFileString(file, original + "<!--" + "x".repeat(size) + "-->");
          expect((yield* probe(directory)).status).toBe(status);
          expect((yield* read(true)).status).toBe(200);
        }
        yield* fs.writeFileString(file, original);
        const main = yield* read(false);
        expect(yield* Effect.promise(() => main.text())).toBe(
          original + FILE_PREVIEW_SCROLL_SCRIPT,
        );
        expect(yield* fs.readFileString(file)).toBe(original);
        const external = '<base href="https://assets.example/">' + original;
        yield* fs.writeFileString(file, external);
        const redirected = yield* read(true);
        expect(yield* Effect.promise(() => redirected.text())).toBe(
          external + FILE_PREVIEW_SCROLL_SCRIPT,
        );
        const local = { ...asset, localGame: true };
        for (const custom of [
          '<script>window.glitchless = Glitchless.init({intake:"https://example.invalid"})</script>',
          '<script src="https://example.invalid/glitchless.js"></script><script>start()</script>',
          '<script type="application/json">{"scene":"menu"}</script>',
        ]) {
          yield* fs.writeFileString(file, custom);
          const response = yield* assetFileResponse(local, undefined, undefined, "GET", true);
          expect(yield* Effect.promise(() => HttpServerResponse.toWeb(response).text())).toBe(
            custom + FILE_PREVIEW_SCROLL_SCRIPT,
          );
        }
        const script = { path: js, renderIntent: "file-preview" as const, anonymousScript: true };
        const scriptHeaders = (input: Parameters<typeof assetFileResponse>[0]) =>
          assetFileResponse(input).pipe(Effect.map((r) => r.headers));
        expect((yield* scriptHeaders(script))["access-control-allow-origin"]).toBe("*");
        const modelPath = js + ".glb";
        yield* fs.writeFileString(modelPath, "glTF");
        const model = {
          path: modelPath,
          renderIntent: "file-preview" as const,
          mimeType: "model/gltf-binary",
          anonymousModel: true,
        };
        const headers = yield* scriptHeaders(model);
        expect(headers["content-type"]).toBe("model/gltf-binary");
        expect(headers["access-control-allow-origin"]).toBe("*");
        for (const extension of ["png", "ogg"]) {
          const file = js + "." + extension;
          yield* fs.writeFileString(file, "media");
          const media = { path: file, renderIntent: "file-preview" as const, anonymousModel: true };
          expect((yield* scriptHeaders(media))["access-control-allow-origin"]).toBe("*");
          const texture = { ...media, anonymousModel: false, anonymousTexture: true };
          expect((yield* scriptHeaders(texture))["access-control-allow-origin"]).toBe(
            extension === "png" ? "*" : undefined,
          );
          expect(
            (yield* scriptHeaders({ ...media, anonymousModel: false }))[
              "access-control-allow-origin"
            ],
          ).toBeUndefined();
        }
        for (const denied of [
          { ...model, download: true },
          { ...model, anonymousModel: false },
          { ...model, anonymousModel: false, anonymousTexture: true },
          { ...asset, anonymousTexture: true },
          { ...asset, anonymousModel: true },
          { ...script, anonymousScript: false, anonymousModel: true },
        ]) {
          expect((yield* scriptHeaders(denied))["access-control-allow-origin"]).toBeUndefined();
        }
        expect(
          (yield* scriptHeaders({ ...script, download: true }))["access-control-allow-origin"],
        ).toBeUndefined();
        expect(
          (yield* scriptHeaders({ ...script, anonymousScript: false }))[
            "access-control-allow-origin"
          ],
        ).toBeUndefined();
        expect(
          (yield* scriptHeaders({ ...asset, anonymousScript: true }))[
            "access-control-allow-origin"
          ],
        ).toBeUndefined();
      }).pipe(Effect.provide(layerFileResponse)),
  );
  it.effect("append the scroll script only to inline HTML previews", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-file-preview-" });
      const page = path.join(directory, "report.html");
      const style = path.join(directory, "report.css");
      const html = "<!doctype html><html><body>☃</body></html>";
      yield* fs.writeFileString(page, html);
      yield* fs.writeFileString(style, "body{}");
      const read = (asset: Parameters<typeof assetFileResponse>[0]) =>
        assetFileResponse(asset).pipe(
          Effect.flatMap((response) =>
            Effect.promise(() => HttpServerResponse.toWeb(response).text()),
          ),
        );
      const response = HttpServerResponse.toWeb(
        yield* assetFileResponse({ path: page, renderIntent: "file-preview" }, "bytes=0-1"),
      );
      const expected = html + FILE_PREVIEW_SCROLL_SCRIPT;
      expect(response.status).toBe(200);
      expect(response.headers.get("content-length")).toBe(
        String(new TextEncoder().encode(expected).byteLength),
      );
      expect(yield* Effect.promise(() => response.text())).toBe(expected);
      expect(yield* read({ path: page, renderIntent: "file-preview", download: true })).toBe(html);
      expect(yield* read({ path: page })).toBe(html);
      expect(yield* read({ path: style, renderIntent: "file-preview" })).toBe("body{}");
    }).pipe(Effect.provide(layerFileResponse)),
  );
});

it.effect(
  "fails a playable check on a caught GLB 404 and accepts the same frame when its assets load",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const file = path.join(root, "index.html");
      const directory = "http://127.0.0.1:5011/api/assets/html.signature/";
      yield* fs.writeFileString(
        file,
        `<!doctype html><meta name="glitchless-version" content="0.3.2"><canvas></canvas>
      <script src="../assets/glitchless.js"></script><script src="../glitchless.build.js"></script>
      <script type="module">
        if (!window.glitchless || window.glitchless.opts.intake) throw Error("Missing local SDK");
        await WebAssembly.instantiate(Uint8Array.of(0,97,115,109,1,0,0,0));
        const image = URL.createObjectURL(new Blob(["local texture"]));
        await fetch(image).then(r=>r.blob());
        URL.revokeObjectURL(image);
        await fetch("art/heartwood-tree.glb").then(r=>r.arrayBuffer()).catch(()=>{});
        document.querySelector("canvas").getContext("2d").fillRect(5,10,25,30);
      </script>`,
      );
      const check = HttpServerResponse.toWeb(
        yield* assetFileResponse(
          { path: file, renderIntent: "file-preview", gameCheck: directory, localGame: true },
          undefined,
          undefined,
          "GET",
          true,
        ),
      );
      const document = yield* Effect.promise(() => check.text());
      const browser = yield* Effect.acquireRelease(
        Effect.promise(() => chromium.launch({ headless: true, args: ["--mute-audio"] })),
        (instance) => Effect.promise(() => instance.close()),
      );
      yield* Effect.promise(async () => {
        for (const missing of [true, false]) {
          const page = await browser.newPage();
          const requests: string[] = [];
          await page.route("**/*", (route) => {
            const url = route.request().url();
            requests.push(url);
            if (url === directory + "index.html")
              return route.fulfill({
                status: check.status,
                headers: Object.fromEntries(check.headers),
                body: document,
              });
            if (url === directory + "art/heartwood-tree.glb")
              return route.fulfill({
                status: missing ? 404 : 200,
                headers: {
                  "access-control-allow-origin": "*",
                  "content-type": "model/gltf-binary",
                },
                body: "glTF",
              });
            return route.abort();
          });
          await page.setContent(`<script>addEventListener("message", event=>{
            if(event.data==="glitchless-build:first-check")event.ports[0].onmessage=({data})=>document.title=data.ready?"ok "+data.version:"failed";
          });</script><iframe sandbox="allow-scripts" allow="autoplay 'none'" src="${directory}index.html"></iframe>`);
          await page.waitForFunction("document.title.length>0", undefined, { timeout: 5000 });
          expect(await page.title()).toBe(missing ? "failed" : "ok 0.3.2");
          expect(requests).toContain(directory + "art/heartwood-tree.glb");
          await page.close();
        }
      });
    }).pipe(Effect.scoped, Effect.provide(layerFileResponse)),
);

it("requires a rendered scene or visible menu in the isolated load check", async () => {
  const browser = await chromium.launch({ headless: true, args: ["--mute-audio"] });
  const directory = "http://127.0.0.1:5011/api/assets/html.signature/";
  const canvas = '<div data-game><canvas width="240" height="144"></canvas></div>';
  const script = (js: string) =>
    canvas + `<script>const screenCanvas=document.querySelector("canvas");${js}</script>`;
  const cases = [
    [script('screenCanvas.getContext("2d")'), "scene"],
    [script('screenCanvas.getContext("webgl2")'), "scene"],
    [script('screenCanvas.getContext("2d").fillRect(0,0,240,144)'), "scene"],
    [script('screenCanvas.getContext("2d").fillRect(8,12,24,30)'), "loaded"],
    [
      script(`const gl=screenCanvas.getContext("webgl2");
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(60,0,60,144);
        gl.clearColor(0,1,0,1);
        gl.clear(gl.COLOR_BUFFER_BIT);`),
      "loaded",
    ],
    [
      `<button id="start">Play</button>` +
        script('document.querySelector("#start").onclick=()=>screenCanvas.getContext("2d")'),
      "loaded",
    ],
    [
      script(`fetch("https://example.invalid/api/profile/register",{method:"POST"}).catch(()=>{
        screenCanvas.getContext("2d").fillRect(8,12,24,30);
      });
      fetch("https://example.invalid/v1/config").catch(()=>{});
      fetch("https://example.invalid/ingest",{method:"POST"}).catch(()=>{});`),
      "offline",
    ],
    [
      script(`const xhr=new XMLHttpRequest();
        xhr.open("GET","https://example.invalid/api/leaderboard");
        xhr.onerror=()=>screenCanvas.getContext("2d").fillRect(8,12,24,30);
        xhr.send();`),
      "offline",
    ],
    [script(`fetch("https://example.invalid/api/profile").catch(()=>{});`), "scene"],
    [
      script(`screenCanvas.getContext("2d").fillRect(8,12,24,30);
        fetch("https://example.invalid/api/profile");`),
      "runtime",
    ],
    [
      script(`screenCanvas.getContext("2d").fillRect(8,12,24,30);
        fetch("https://example.invalid/api/model.glb").catch(()=>{});`),
      "asset",
    ],
  ] as const;
  try {
    for (const width of [1320, 375]) {
      const page = await browser.newPage({ viewport: { width, height: 740 } });
      let outbound = 0;
      await page.route("**/*", async (route) => {
        if (!route.request().url().startsWith(directory)) {
          outbound++;
          return route.abort();
        }
        const name = route.request().url().slice(directory.length);
        const fixture = cases[Number.parseInt(name, 10)];
        if (!fixture) return route.abort();
        const check = firstGameCheck(new TextEncoder().encode(fixture[0]), directory)!;
        await route.fulfill({
          contentType: "text/html",
          headers: { "content-security-policy": check.policy },
          body: Buffer.from(check.body),
        });
      });
      await page.setContent(`<script>
        addEventListener("message", event => {
          if(event.origin!=="null" || event.data!=="glitchless-build:first-check")return;
          const frame = [...document.querySelectorAll("iframe")].find(f => f.contentWindow.frames[0]===event.source);
          event.ports[0].onmessage=({data})=>frame.dataset.result=data.ready?(data.offline?"offline":"loaded"):data.reason;
        });
        </script>${cases.map((_, index) => `<iframe sandbox="allow-scripts" allow="autoplay 'none'" style="position:absolute;inset:0;width:100vw;height:100vh;opacity:0" src="${directory}${index}.html"></iframe>`).join("")}`);
      await page.waitForFunction(
        "document.querySelectorAll('iframe:not([data-result])').length===0",
        undefined,
        { timeout: 12000 },
      );
      const results = await page
        .locator("iframe")
        .evaluateAll((frames) => frames.map((frame) => frame.getAttribute("data-result")));
      expect(results, String(width)).toEqual(cases.map(([, expected]) => expected));
      expect(outbound).toBe(0);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

it.effect("samples local Play without sending event fields or recording a Cloud game", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(yield* fs.makeTempDirectoryScoped(), "index.html");
    const original =
      '<meta name="glitchless-version" content="0.2.0"><script src="glitchless.build.js"></script>';
    yield* fs.writeFileString(file, original);
    const asset = { path: file, renderIntent: "file-preview" as const };
    const read = (gamePlay: boolean) =>
      assetFileResponse({ ...asset, gamePlay }, undefined, undefined, "GET", true).pipe(
        Effect.flatMap((response) =>
          Effect.promise(() => HttpServerResponse.toWeb(response).text()),
        ),
      );
    expect(yield* read(false)).not.toContain("glitchless-build:local-session");
    const play = yield* read(true);
    const browser = yield* Effect.acquireRelease(
      Effect.promise(() => chromium.launch({ headless: true })),
      (instance) => Effect.promise(() => instance.close()),
    );
    yield* Effect.promise(async () => {
      const page = await browser.newPage();
      const base = "http://127.0.0.1:5011/api/assets/html.signature/";
      await page.route("**/*", (route) => {
        const url = route.request().url();
        if (url === base + "index.html")
          return route.fulfill({ contentType: "text/html", body: play });
        if (url !== base + "glitchless.build.js") return route.abort();
        // Repeat a sample, overflow the timeline, then check both opt-out and Cloud suppression.
        return route.fulfill({
          contentType: "text/javascript",
          headers: { "access-control-allow-origin": "*" },
          body: `
          window.glitchless={opts:{},liveStats:()=>({fps:59,p95:20}),
            recentHitches:[{ts:performance.timeOrigin,duration_ms:80,level:"private"}],
            pendingHitches:[{ts:performance.timeOrigin,duration_ms:187.2,ctx:{player:"private"}}],
            history:[{type:"custom",ts:performance.timeOrigin,name:"match_start",secret:"never pass"},{type:"custom",name:"api_key"},{type:"error",message:"private"},{type:"death",cause:"private",x:77},{type:"custom",name:"match_start",attrs:{account:"hidden"}}]};
          addEventListener("message", e=>{
            if(e.data==="version")document.querySelector('meta[name="glitchless-version"]').content="v3-astra-6.3";
            if(e.data==="burst")glitchless.history.push(...Array.from({length:120},()=>({type:"custom",name:"jump"})));
            if(e.data==="optout")glitchless.playerOff=true;
            if(e.data==="cloud"){glitchless.playerOff=false;glitchless.opts.intake="https://example.invalid";}

            if(e.data==="finish")parent.postMessage("done","*");
          });`,
        });
      });
      await page.setContent(`<script>
        const results=[];
        addEventListener("message",e=>{
          if(e.data==="done")document.title=JSON.stringify(results);
          if(e.data?.type==="glitchless-build:local-session")results.push(e.data);
        });
      </script><iframe sandbox="allow-scripts" src="${base}index.html" onload="
        this.focus();
        const sample='glitchless-build:sample';
        for(const data of [sample,sample,'version','burst',sample,'optout',sample,'cloud',sample,'finish'])this.contentWindow.postMessage(data,'*');
      "></iframe>`);
      await page.waitForFunction("document.title.length>0", undefined, { timeout: 5000 });
      const sample = {
        type: "glitchless-build:local-session",
        version: "0.2.0",
        fps: 59,
        p95: 20,
        errors: 1,
        seconds: expect.any(Number),
        partial: false,
        timeline: [
          { name: "match_start", atMs: 0 },
          { name: null, atMs: 0, frameMs: 187 },
          { name: null, atMs: null },
          { name: "death", atMs: null },
          { name: "match_start", atMs: null },
        ],
        events: [
          { name: "match_start", count: 2 },
          { name: "death", count: 1 },
        ],
      };
      const results = JSON.parse(await page.title());
      expect(results).toEqual([
        sample,
        sample,
        {
          ...sample,
          version: "v3",
          partial: true,
          events: [...sample.events, { name: "jump", count: 120 }],
          timeline: Array.from({ length: 96 }, () => ({ name: "jump", atMs: null })),
        },
      ]);
    });
  }).pipe(Effect.scoped, Effect.provide(layerFileResponse)),
);

describe("browser API CORS", () => {
  it("accepts protocol negotiation with authenticated browser headers", async () => {
    const layerRoute = Layer.effectDiscard(
      Effect.gen(function* () {
        const router = yield* HttpRouter.HttpRouter;
        yield* router.add("GET", "/api/environment", HttpServerResponse.empty());
      }),
    );
    const layerApp = Layer.merge(layerRoute, ServerHttp.layerBrowserApiCors).pipe(
      Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "http-cors-test-" })),
      Layer.provide(NodeServices.layer),
    );
    const { handler, dispose } = HttpRouter.toWebHandler(layerApp, { disableLogger: true });

    try {
      const response = await handler(
        new Request("https://backend.example/api/environment", {
          method: "OPTIONS",
          headers: {
            origin: "https://app.t3.codes",
            "access-control-request-method": "GET",
            "access-control-request-headers": [
              ORCHESTRATION_PROTOCOL_HEADER,
              "authorization",
              "dpop",
            ].join(", "),
          },
        }),
      );

      expect(response.status).toBe(204);
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      const allowedHeaders = new Set(
        (response.headers.get("access-control-allow-headers") ?? "")
          .split(",")
          .map((header) => header.trim().toLowerCase()),
      );
      expect(allowedHeaders.has(ORCHESTRATION_PROTOCOL_HEADER)).toBe(true);
      expect(allowedHeaders.has("authorization")).toBe(true);
      expect(allowedHeaders.has("content-encoding")).toBe(true);
      expect(allowedHeaders.has("dpop")).toBe(true);
      expect(allowedHeaders.has("if-none-match")).toBe(true);
      expect(allowedHeaders.has("if-modified-since")).toBe(true);

      const getResponse = await handler(
        new Request("https://backend.example/api/environment", {
          method: "GET",
          headers: { origin: "https://app.t3.codes" },
        }),
      );
      expect(getResponse.headers.get("access-control-expose-headers")?.toLowerCase()).toContain(
        "etag",
      );
    } finally {
      await dispose();
    }
  });

  it("allows originless desktop requests in dev mode while still rejecting disallowed browser origins", async () => {
    const layerRoute = Layer.effectDiscard(
      Effect.gen(function* () {
        const router = yield* HttpRouter.HttpRouter;
        yield* router.add(
          "GET",
          "/api/environment",
          HttpServerResponse.empty({ headers: { vary: "Accept-Encoding" } }),
        );
      }),
    );
    const layerDevConfig = Layer.effect(
      ServerConfig.ServerConfig,
      Effect.map(ServerConfig.ServerConfig, (config) => ({
        ...config,
        devUrl: new URL("http://127.0.0.1:5733"),
      })),
    ).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "http-dev-cors-test-" })));
    const layerApp = Layer.merge(layerRoute, ServerHttp.layerBrowserApiCors).pipe(
      Layer.provide(layerDevConfig),
      Layer.provide(NodeServices.layer),
    );
    const { handler, dispose } = HttpRouter.toWebHandler(layerApp, { disableLogger: true });

    try {
      const originless = await handler(
        new Request("https://dev.example/api/environment", { method: "GET" }),
      );
      expect(originless.headers.get("access-control-allow-origin")).toBe("*");
      expect(originless.headers.get("access-control-allow-credentials")).toBeNull();
      expect(originless.headers.get("vary")).toBe("Accept-Encoding, Origin");

      const originlessPreflight = await handler(
        new Request("https://dev.example/api/environment", { method: "OPTIONS" }),
      );
      expect(originlessPreflight.status).toBe(204);
      expect(originlessPreflight.headers.get("access-control-allow-origin")).toBe("*");
      expect(originlessPreflight.headers.get("vary")).toBe("Origin");

      const allowed = await handler(
        new Request("https://dev.example/api/environment", {
          method: "GET",
          headers: { origin: "http://127.0.0.1:5733" },
        }),
      );
      expect(allowed.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:5733");
      expect(allowed.headers.get("access-control-allow-credentials")).toBe("true");

      const disallowed = await handler(
        new Request("https://dev.example/api/environment", {
          method: "GET",
          headers: { origin: "https://evil.example" },
        }),
      );
      expect(disallowed.headers.get("access-control-allow-origin")).toBeNull();
    } finally {
      await dispose();
    }
  });
});

describe("browser trace export", () => {
  const authenticated = Layer.mock(EnvironmentAuth.EnvironmentAuth, {
    authenticateHttpRequest: () =>
      Effect.succeed({
        sessionId: AuthSessionId.make("otlp-test"),
        subject: "otlp-test",
        method: "bearer-access-token",
        scopes: [AuthOrchestrationOperateScope],
      }),
  });

  it("collects plain and gzip OTLP and caps the decoded size", async () => {
    const names: Array<string> = [];
    const layer = ServerHttp.layerOtlpTracesProxyRoute.pipe(
      Layer.provideMerge([
        ServerConfig.layerTest(process.cwd(), { prefix: "http-otlp-test-" }),
        authenticated,
        Layer.mock(BrowserTraceCollector.BrowserTraceCollector, {
          record: (records) =>
            Effect.sync(() => {
              for (const record of records) names.push(record.name);
            }),
        }),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make(() => Effect.die("unexpected export")),
        ),
        layerOtlpSerialization("http/json"),
      ]),
      Layer.provide(NodeServices.layer),
    );
    const { handler, dispose } = HttpRouter.toWebHandler(layer, { disableLogger: true });
    const post = (body: string | Uint8Array<ArrayBuffer>) =>
      handler(
        new Request("https://backend.example/api/observability/v1/traces", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(typeof body === "string" ? {} : { "content-encoding": "gzip" }),
          },
          body,
        }),
      );
    const json = JSON.stringify({
      resourceSpans: [
        {
          scopeSpans: [
            { spans: [{ name: "browser.work", startTimeUnixNano: "0", endTimeUnixNano: "1000" }] },
          ],
        },
      ],
    });
    try {
      expect((await post(json)).status).toBe(204);
      expect((await post(NodeZlib.gzipSync(json))).status).toBe(204);
      expect(
        (await post(NodeZlib.gzipSync(json + " ".repeat(ServerHttp.API_MAX_BODY_BYTES)))).status,
      ).toBe(413);
      expect((await post(new Uint8Array([1, 2, 3]))).status).toBe(400);
      expect(names).toEqual(["browser.work", "browser.work"]);
    } finally {
      await dispose();
    }
  });

  it.effect("keeps the collector URL's credentials out of the failed-export log", () =>
    Effect.gen(function* () {
      const otlpTracesUrl =
        "https://user:url-password@collector.example/v1/traces?auth=query-secret";
      const logs: Array<string> = [];
      const requestedUrls: Array<string> = [];
      const config = yield* ServerConfig.ServerConfig;
      const route = yield* HttpRouter.toHttpEffect(ServerHttp.layerOtlpTracesProxyRoute);
      const response = yield* route.pipe(
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          HttpServerRequest.fromWeb(
            new Request("https://backend.example/api/observability/v1/traces", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ resourceSpans: [] }),
            }),
          ),
        ),
        Effect.provide([
          ServerConfig.layer({ ...config, otlpTracesUrl }),
          authenticated,
          Layer.mock(BrowserTraceCollector.BrowserTraceCollector, { record: () => Effect.void }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) => {
              requestedUrls.push(request.url);
              return Effect.succeed(
                HttpClientResponse.fromWeb(request, new Response(null, { status: 401 })),
              );
            }),
          ),
          layerOtlpSerialization("http/json"),
          Logger.layer([
            Logger.make(({ message }) => logs.push(NodeUtil.inspect(message, { depth: null }))),
          ]),
        ]),
      );

      expect(response.status).toBe(204);
      expect(requestedUrls).toEqual([otlpTracesUrl]);
      const logged = logs.join("\n");
      expect(logged).toContain("Failed to export browser OTLP traces");
      expect(logged).not.toContain("url-password");
      expect(logged).not.toContain("query-secret");
    }).pipe(
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "http-otlp-test-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
  );
});

describe("desktop readiness proof", () => {
  // Request handlers read these from the app's own context.
  const serveRoute = (overrides: Partial<ServerConfig.ServerConfig["Service"]>) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        HttpRouter.toWebHandler(
          ServerHttp.layerDesktopReadinessProofRoute.pipe(
            Layer.provideMerge(
              Layer.effect(
                ServerConfig.ServerConfig,
                Effect.map(ServerConfig.ServerConfig, (config) => ({ ...config, ...overrides })),
              ).pipe(
                Layer.provide(
                  ServerConfig.layerTest(process.cwd(), { prefix: "http-readiness-test-" }),
                ),
              ),
            ),
            Layer.provideMerge(NodeCrypto.layerMac),
            Layer.provide(NodeServices.layer),
          ),
          { disableLogger: true },
        ),
      ),
      ({ dispose }) => Effect.promise(() => dispose()),
    ).pipe(
      Effect.map(
        ({ handler }) =>
          (query: string) =>
            Effect.promise(() =>
              handler(
                new Request(`http://172.20.84.98:3773${DESKTOP_READINESS_PROOF_PATH}${query}`),
              ),
            ),
      ),
    );

  it.effect("answers a challenge with a proof bound to the launch's readiness secret", () =>
    Effect.gen(function* () {
      const get = yield* serveRoute({ desktopReadinessSecret: "launch-secret" });

      const response = yield* get("?challenge=abc123");
      const proof = yield* Effect.promise(() => response.text());

      expect(response.status).toBe(200);
      expect(yield* isValidDesktopReadinessProof("launch-secret", "abc123", proof)).toBe(true);
      expect(yield* isValidDesktopReadinessProof("launch-secret", "other", proof)).toBe(false);
      expect(yield* isValidDesktopReadinessProof("another-launch", "abc123", proof)).toBe(false);
      expect(proof).not.toContain("launch-secret");

      expect((yield* get("")).status).toBe(404);
      expect((yield* get(`?challenge=${"a".repeat(129)}`)).status).toBe(404);
    }).pipe(Effect.scoped, Effect.provide(NodeCrypto.layerMac)),
  );
});

const layerFileResponse = Layer.mergeAll(
  NodeHttpPlatform.layer,
  NodeServices.layer,
  NodeCrypto.layerDigest,
);

const makeStaticRequest = Effect.fn("HttpTest.makeStaticRequest")(function* (staticDir: string) {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const layerApp = Layer.merge(
    ServerHttp.layerStaticAndDevRoute,
    ServerHttp.layerHttpCompression,
  ).pipe(Layer.provideMerge(NodeHttpPlatform.layer));
  // HttpRouter.serve prefers outer services; inject the test FileSystem between it and NodeHttpServer.layerTest.
  const services = yield* Layer.build(
    HttpRouter.serve(layerApp, { disableListenLog: true }).pipe(
      Layer.provideMerge(ServerConfig.layer({ ...config, staticDir })),
      Layer.provideMerge(Layer.succeed(FileSystem.FileSystem, fileSystem)),
      Layer.provideMerge(NodeHttpServer.layerTest),
    ),
  );
  const client = Context.get(services, HttpClient.HttpClient);
  return (resource: string, options?: HttpClientRequest.Options) =>
    client.execute(HttpClientRequest.make(options?.method ?? "GET")(resource, options));
});

it.layer(
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-static-http-test-" }).pipe(
    Layer.provideMerge(NodeServices.layer),
  ),
)("static HTTP responses", (it) => {
  it.effect("revalidates non-HTML files and returns changed contents", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const staticDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-static-cache-" });
      const assetPath = path.join(staticDir, "app.js");
      yield* fs.writeFileString(assetPath, 'export const build = "first";');
      const request = yield* makeStaticRequest(staticDir);

      const initial = yield* request("/app.js");
      expect(initial.status).toBe(200);
      expect(yield* initial.text).toContain("first");
      const etag = initial.headers["etag"]!;
      const lastModified = initial.headers["last-modified"]!;
      expect(etag).toBeTruthy();
      expect(lastModified).toBeTruthy();
      for (const headers of [
        { "if-none-match": etag },
        { "if-none-match": etag.replace(/^W\//, "") },
        { "if-none-match": `"other", ${etag}` },
        { "if-none-match": "*" },
        { "if-modified-since": lastModified },
      ]) {
        const response = yield* request("/app.js", { headers });
        expect(response.status).toBe(304);
        expect(response.headers["etag"]).toBe(etag);
        expect(response.headers["cache-control"]).toBe("no-cache");
        expect(yield* response.text).toBe("");
      }
      const mismatched = yield* request("/app.js", {
        headers: { "if-none-match": '"another-build"', "if-modified-since": lastModified },
      });
      expect(mismatched.status).toBe(200);
      expect(yield* mismatched.text).toContain("first");

      yield* fs.writeFileString(assetPath, 'export const build = "the next build";');
      const changed = yield* request("/app.js", { headers: { "if-none-match": etag } });
      expect(changed.status).toBe(200);
      expect(changed.headers["etag"]).not.toBe(etag);
      expect(yield* changed.text).toContain("next build");
    }),
  );

  it.effect("serves static files without handles and skips fallback reads for HEAD and 304", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const staticDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-static-no-open-" });
      const filePath = path.join(staticDir, "app.txt");
      const body = "packaged asset";
      yield* fs.writeFileString(filePath, body);
      let reads = 0;
      // Electron asar files can be statted and read even when opening a handle fails.
      const fileSystem = FileSystem.FileSystem.of({
        ...fs,
        open: (candidate, options) =>
          candidate === filePath
            ? Effect.fail(
                PlatformError.systemError({
                  _tag: "NotFound",
                  module: "FileSystem",
                  method: "open",
                  pathOrDescriptor: candidate,
                }),
              )
            : fs.open(candidate, options),
        readFile: (candidate) =>
          Effect.gen(function* () {
            if (candidate === filePath) reads += 1;
            return yield* fs.readFile(candidate);
          }),
      });
      const request = yield* makeStaticRequest(staticDir).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
      );

      const get = yield* request("/app.txt");
      expect(get.status).toBe(200);
      expect(yield* get.text).toBe(body);
      expect(reads).toBeGreaterThan(0);
      const readsAfterGet = reads;
      const head = yield* request("/app.txt", { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(yield* head.text).toBe("");
      expect(reads).toBe(readsAfterGet);
      const unchanged = yield* request("/app.txt", {
        headers: { "if-none-match": get.headers["etag"]! },
      });
      expect(unchanged.status).toBe(304);
      expect(yield* unchanged.text).toBe("");
      expect(reads).toBe(readsAfterGet);
    }),
  );

  it.effect("serves changed HTML when deployments preserve its size and timestamp", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const staticDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-static-html-" });
      const indexPath = path.join(staticDir, "index.html");
      const modifiedAt = DateTime.toDateUtc(DateTime.makeUnsafe("1985-10-26T08:15:00.000Z"));
      yield* fs.writeFileString(indexPath, "<html>old build</html>");
      yield* fs.utimes(indexPath, modifiedAt, modifiedAt);
      const request = yield* makeStaticRequest(staticDir);
      const initial = yield* request("/");
      expect(yield* initial.text).toBe("<html>old build</html>");
      const previousEtag = initial.headers["etag"] ?? '"previous-html"';
      const nextHtml = "<html>new build</html>";
      yield* fs.writeFileString(indexPath, nextHtml);
      yield* fs.utimes(indexPath, modifiedAt, modifiedAt);

      for (const [resource, headers] of [
        ["/", { "if-none-match": previousEtag }],
        ["/threads/example", { "if-modified-since": modifiedAt.toUTCString() }],
        ["/", { "if-none-match": "*" }],
      ] as const) {
        const response = yield* request(resource, { headers });
        expect(response.status).toBe(200);
        expect(yield* response.text).toBe(nextHtml);
        expect(response.headers["cache-control"]).toBe("no-cache");
        expect(response.headers["content-security-policy"]).toBe("frame-ancestors 'none'");
        expect(response.headers["x-frame-options"]).toBe("DENY");
        expect(response.headers["etag"]).toBeUndefined();
        expect(response.headers["last-modified"]).toBeUndefined();
      }
      const head = yield* request("/", {
        method: "HEAD",
        headers: { "if-none-match": previousEtag, "accept-encoding": "identity" },
      });
      expect(head.status).toBe(200);
      expect(head.headers["content-length"]).toBe(String(Buffer.byteLength(nextHtml)));
      expect(yield* head.text).toBe("");
    }),
  );

  it.effect("closes static descriptors after GET, HEAD, 304, and request cancellation", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const staticDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-static-close-" });
      const filePath = path.join(staticDir, "app.txt");
      const body = "file content\n".repeat(1024);
      yield* fs.writeFileString(filePath, body);
      const closed = yield* Queue.unbounded<FileSystem.File>();
      const blocked = yield* Deferred.make<void>();
      const active = new Set<FileSystem.File>();
      let blockAfterOpen = false;
      let bodyReads = 0;
      const trackedFileSystem = FileSystem.FileSystem.of({
        ...fs,
        open: (candidate, options) =>
          Effect.gen(function* () {
            if (candidate !== filePath) return yield* fs.open(candidate, options);
            let opened: FileSystem.File | undefined;
            yield* Effect.addFinalizer(() =>
              Effect.gen(function* () {
                if (opened === undefined) return;
                active.delete(opened);
                yield* Queue.offer(closed, opened);
              }),
            );
            const file = yield* fs.open(candidate, options);
            opened = file;
            active.add(file);
            if (blockAfterOpen) {
              yield* Deferred.succeed(blocked, undefined);
              return yield* Effect.never;
            }
            return new Proxy(file, {
              get(target, key) {
                if (key === "readAlloc") {
                  return (size: number) => {
                    bodyReads += 1;
                    return target.readAlloc(size);
                  };
                }
                return Reflect.get(target, key, target);
              },
            });
          }),
      });
      const request = yield* makeStaticRequest(staticDir).pipe(
        Effect.provideService(FileSystem.FileSystem, trackedFileSystem),
      );

      const get = yield* request("/app.txt");
      expect(yield* get.text).toBe(body);
      yield* Queue.take(closed);
      expect(active.size).toBe(0);
      expect(bodyReads).toBeGreaterThan(0);
      const readsAfterGet = bodyReads;
      const head = yield* request("/app.txt", {
        method: "HEAD",
        headers: { "accept-encoding": "gzip" },
      });
      expect(head.status).toBe(200);
      expect(head.headers["content-encoding"]).toBe("gzip");
      expect(yield* head.text).toBe("");
      yield* Queue.take(closed);
      expect(active.size).toBe(0);
      expect(bodyReads).toBe(readsAfterGet);
      const unchanged = yield* request("/app.txt", {
        headers: { "if-none-match": get.headers["etag"]! },
      });
      expect(unchanged.status).toBe(304);
      yield* Queue.take(closed);
      expect(active.size).toBe(0);
      expect(bodyReads).toBe(readsAfterGet);

      blockAfterOpen = true;
      const cancelled = yield* request("/app.txt").pipe(Effect.forkChild);
      yield* Deferred.await(blocked);
      expect(active.size).toBe(1);
      yield* Fiber.interrupt(cancelled);
      yield* Queue.take(closed);
      expect(active.size).toBe(0);
    }),
  );
});

describe("video asset byte ranges", () => {
  it.effect("streams exactly the requested bytes and leaves full downloads intact", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-video-range-" });
      const file = path.join(directory, "clip.mp4");
      yield* fs.writeFileString(file, "0123456789");
      const asset = { path: file, mimeType: "video/mp4" };
      for (const [header, expected, contentRange] of [
        ["bytes=0-1", "01", "bytes 0-1/10"],
        ["bytes=4-", "456789", "bytes 4-9/10"],
        ["bytes=-3", "789", "bytes 7-9/10"],
        ["bytes=-999999999999999999999999", "0123456789", "bytes 0-9/10"],
        ["bytes=8-999999999999999999999999", "89", "bytes 8-9/10"],
      ] as const) {
        const response = HttpServerResponse.toWeb(yield* assetFileResponse(asset, header));
        expect(response.status).toBe(206);
        expect(response.headers.get("accept-ranges")).toBe("bytes");
        expect(response.headers.get("content-range")).toBe(contentRange);
        expect(response.headers.get("content-length")).toBe(String(expected.length));
        expect(yield* Effect.promise(() => response.text())).toBe(expected);
      }
      for (const header of [
        undefined,
        "items=0-1",
        "bytes=0-1,4-5",
        "bytes=8-2",
        "bytes=-",
        "bytes=bad",
      ]) {
        const response = HttpServerResponse.toWeb(yield* assetFileResponse(asset, header));
        expect(response.status).toBe(200);
        expect(yield* Effect.promise(() => response.text())).toBe("0123456789");
      }
      const conditional = HttpServerResponse.toWeb(
        yield* assetFileResponse(asset, "bytes=0-1", '"old-etag"'),
      );
      expect(conditional.status).toBe(200);
      expect(yield* Effect.promise(() => conditional.text())).toBe("0123456789");
      const uppercase = HttpServerResponse.toWeb(
        yield* assetFileResponse({ ...asset, mimeType: "Video/MP4" }, "bytes=0-1"),
      );
      expect(uppercase.status).toBe(206);
      expect(yield* Effect.promise(() => uppercase.text())).toBe("01");
      const image = HttpServerResponse.toWeb(
        yield* assetFileResponse({ path: file, mimeType: "image/png" }, "bytes=0-1"),
      );
      expect(image.status).toBe(206);
      expect(image.headers.get("accept-ranges")).toBe("bytes");
      expect(yield* Effect.promise(() => image.text())).toBe("01");
      for (const mimeType of ["text/plain", "text/csv", "application/octet-stream"]) {
        for (const [range, expected, status] of [
          ["bytes=2-5", "2345", 206],
          ["bytes=-3", "789", 206],
          ["bytes=10-", "", 416],
        ] as const) {
          const result = HttpServerResponse.toWeb(
            yield* assetFileResponse({ path: file, mimeType }, range),
          );
          expect(result.status).toBe(status);
          expect(yield* Effect.promise(() => result.text())).toBe(expected);
        }
      }
    }).pipe(Effect.provide(layerFileResponse)),
  );
});

describe("asset conditional requests", () => {
  it.effect("returns weak ETag and 304 Not Modified on regular and guarded file assets", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-asset-304-" });
      const filePath = path.join(directory, "photo.png");
      const firstModified = DateTime.toDateUtc(DateTime.makeUnsafe("2026-01-10T00:00:00.000Z"));
      const sameSecondModified = DateTime.toDateUtc(
        DateTime.makeUnsafe("2026-01-10T00:00:00.500Z"),
      );
      const secondModified = DateTime.toDateUtc(DateTime.makeUnsafe("2026-01-11T00:00:00.000Z"));
      yield* fs.writeFileString(filePath, "png-bytes-v1");
      yield* fs.utimes(filePath, firstModified, firstModified);
      const canonicalPath = yield* fs.realPath(filePath);

      for (const guarded of [false, true] as const) {
        const openAsset = Effect.gen(function* () {
          if (!guarded) return { path: canonicalPath, mimeType: "image/png" };
          const file = yield* openMediaFile(canonicalPath);
          if (!file) throw new Error("Expected an opened media file");
          return { path: canonicalPath, file, mimeType: "image/png" };
        });

        yield* fs.writeFileString(filePath, "png-bytes-v1");
        yield* fs.utimes(filePath, firstModified, firstModified);

        const initial = HttpServerResponse.toWeb(yield* assetFileResponse(yield* openAsset));
        expect(initial.status).toBe(200);
        const etag = initial.headers.get("etag");
        const lastModified = initial.headers.get("last-modified");
        expect(etag).toMatch(/^W\/"[0-9a-f]+-[0-9a-f]+"$/);
        expect(lastModified).toBe(firstModified.toUTCString());
        expect(yield* Effect.promise(() => initial.text())).toBe("png-bytes-v1");

        for (const conditional of [
          { ifNoneMatch: etag! },
          { ifNoneMatch: etag!.replace(/^W\//, "") },
          { ifNoneMatch: `"other", ${etag!}` },
          { ifNoneMatch: "*" },
          { ifNoneMatch: etag!, ifModifiedSince: lastModified! },
        ]) {
          // Matching conditional headers take precedence over Range requests (RFC 9110 §13.2.2).
          const unchanged = HttpServerResponse.toWeb(
            yield* assetFileResponse(
              yield* openAsset,
              "bytes=0-2",
              undefined,
              "GET",
              false,
              conditional,
            ),
          );
          expect(unchanged.status).toBe(304);
          expect(unchanged.headers.get("etag")).toBe(etag);
          expect(unchanged.headers.get("last-modified")).toBe(lastModified);
          expect(unchanged.headers.get("vary")).toBe("Accept-Encoding");
          expect(yield* Effect.promise(() => unchanged.text())).toBe("");
        }

        // Date-only If-Modified-Since does not return 304 for signed files, avoiding stale same-second overwrites.
        const dateOnly = HttpServerResponse.toWeb(
          yield* assetFileResponse(yield* openAsset, undefined, undefined, "GET", false, {
            ifModifiedSince: lastModified!,
          }),
        );
        expect(dateOnly.status).toBe(200);
        expect(yield* Effect.promise(() => dateOnly.text())).toBe("png-bytes-v1");

        // If-None-Match mismatch takes precedence over matching If-Modified-Since.
        const mismatched = HttpServerResponse.toWeb(
          yield* assetFileResponse(yield* openAsset, undefined, undefined, "GET", false, {
            ifNoneMatch: '"stale"',
            ifModifiedSince: lastModified!,
          }),
        );
        expect(mismatched.status).toBe(200);
        expect(yield* Effect.promise(() => mismatched.text())).toBe("png-bytes-v1");

        // Same-second overwrite keeps the same HTTP-date Last-Modified; date-only requests still receive fresh bytes.
        yield* fs.writeFileString(filePath, "png-bytes-same-second");
        yield* fs.utimes(filePath, sameSecondModified, sameSecondModified);
        const sameSecondDateOnly = HttpServerResponse.toWeb(
          yield* assetFileResponse(yield* openAsset, undefined, undefined, "GET", false, {
            ifModifiedSince: lastModified!,
          }),
        );
        expect(sameSecondDateOnly.status).toBe(200);
        expect(sameSecondDateOnly.headers.get("last-modified")).toBe(lastModified);
        expect(sameSecondDateOnly.headers.get("etag")).not.toBe(etag);
        expect(yield* Effect.promise(() => sameSecondDateOnly.text())).toBe(
          "png-bytes-same-second",
        );

        // Changing the file invalidates the ETag and returns 200 with updated bytes.
        yield* fs.writeFileString(filePath, "png-bytes-version-2");
        yield* fs.utimes(filePath, secondModified, secondModified);
        const updated = HttpServerResponse.toWeb(
          yield* assetFileResponse(yield* openAsset, undefined, undefined, "GET", false, {
            ifNoneMatch: etag!,
          }),
        );
        expect(updated.status).toBe(200);
        expect(updated.headers.get("etag")).not.toBe(etag);
        expect(yield* Effect.promise(() => updated.text())).toBe("png-bytes-version-2");
      }
    }).pipe(Effect.scoped, Effect.provide(layerFileResponse)),
  );

  it.effect(
    "revalidates file-preview HTML from rendered bytes across same-size same-mtime edits and script changes",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const digest = yield* Digest.Digest;
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-file-preview-304-" });
        const page = path.join(directory, "report.html");
        const firstModified = DateTime.toDateUtc(DateTime.makeUnsafe("2026-02-01T00:00:00.000Z"));
        const expectedEtag = (html: string, script = FILE_PREVIEW_SCROLL_SCRIPT) =>
          digest
            .digestHex(Digest.sha256, new TextEncoder().encode(html + script))
            .pipe(Effect.map((hash) => `W/"fp-${hash.slice(0, 32)}"`));

        yield* fs.writeFileString(page, "<h1>v1</h1>");
        yield* fs.utimes(page, firstModified, firstModified);

        const initial = HttpServerResponse.toWeb(
          yield* assetFileResponse({ path: page, renderIntent: "file-preview" }),
        );
        expect(initial.status).toBe(200);
        expect(initial.headers.get("cache-control")).toBe("private, no-cache");
        expect(initial.headers.get("last-modified")).toBeNull();
        const etagV1 = initial.headers.get("etag");
        expect(etagV1).toMatch(/^W\/"fp-[0-9a-f]{32}"$/);
        expect(etagV1).toBe(yield* expectedEtag("<h1>v1</h1>"));
        expect(etagV1).not.toBe(yield* expectedEtag("<h1>v1</h1>", ""));
        expect(yield* Effect.promise(() => initial.text())).toBe(
          "<h1>v1</h1>" + FILE_PREVIEW_SCROLL_SCRIPT,
        );

        const head = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: page, renderIntent: "file-preview" },
            undefined,
            undefined,
            "HEAD",
          ),
        );
        expect(head.status).toBe(200);
        expect(head.headers.get("etag")).toBe(etagV1);
        expect(head.headers.get("content-length")).toBe(
          String(new TextEncoder().encode("<h1>v1</h1>" + FILE_PREVIEW_SCROLL_SCRIPT).byteLength),
        );
        expect(yield* Effect.promise(() => head.text())).toBe("");

        for (const [method, ifNoneMatch] of [
          ["GET", etagV1!],
          ["GET", etagV1!.replace(/^W\//, "")],
          ["GET", `"other", ${etagV1!}`],
          ["GET", "*"],
          ["HEAD", etagV1!],
        ] as const) {
          const unchanged = HttpServerResponse.toWeb(
            yield* assetFileResponse(
              { path: page, renderIntent: "file-preview" },
              undefined,
              undefined,
              method,
              false,
              { ifNoneMatch },
            ),
          );
          expect(unchanged.status).toBe(304);
          expect(unchanged.headers.get("cache-control")).toBe("private, no-cache");
          expect(unchanged.headers.get("etag")).toBe(etagV1);
          expect(unchanged.headers.get("last-modified")).toBeNull();
          expect(unchanged.headers.get("vary")).toBe("Accept-Encoding");
          expect(yield* Effect.promise(() => unchanged.text())).toBe("");
        }

        // Synthesized preview HTML does not validate by timestamp alone.
        const ifModifiedOnly = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: page, renderIntent: "file-preview" },
            undefined,
            undefined,
            "GET",
            false,
            { ifModifiedSince: firstModified.toUTCString() },
          ),
        );
        expect(ifModifiedOnly.status).toBe(200);
        expect(ifModifiedOnly.headers.get("etag")).toBe(etagV1);

        // Changing the injected script invalidates cached ETags even when the file on disk is unchanged.
        const differentScriptEtag = yield* expectedEtag(
          "<h1>v1</h1>",
          FILE_PREVIEW_SCROLL_SCRIPT.replace("scrollY", "scrollX"),
        );
        expect(differentScriptEtag).not.toBe(etagV1);
        const scriptChanged = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: page, renderIntent: "file-preview" },
            undefined,
            undefined,
            "GET",
            false,
            { ifNoneMatch: differentScriptEtag },
          ),
        );
        expect(scriptChanged.status).toBe(200);
        expect(scriptChanged.headers.get("etag")).toBe(etagV1);
        expect(yield* Effect.promise(() => scriptChanged.text())).toBe(
          "<h1>v1</h1>" + FILE_PREVIEW_SCROLL_SCRIPT,
        );

        // Same-length replacement with an unchanged mtime must still invalidate the ETag.
        yield* fs.writeFileString(page, "<h1>v2</h1>");
        yield* fs.utimes(page, firstModified, firstModified);
        const statAfterEdit = yield* fs.stat(page);
        expect(statAfterEdit.size).toBe(BigInt(Buffer.byteLength("<h1>v1</h1>")));
        expect(Option.getOrUndefined(statAfterEdit.mtime)?.getTime()).toBe(firstModified.getTime());

        const updated = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: page, renderIntent: "file-preview" },
            undefined,
            undefined,
            "GET",
            false,
            { ifNoneMatch: etagV1!, ifModifiedSince: firstModified.toUTCString() },
          ),
        );
        expect(updated.status).toBe(200);
        const etagV2 = updated.headers.get("etag");
        expect(etagV2).toBe(yield* expectedEtag("<h1>v2</h1>"));
        expect(etagV2).not.toBe(etagV1);
        expect(yield* Effect.promise(() => updated.text())).toBe(
          "<h1>v2</h1>" + FILE_PREVIEW_SCROLL_SCRIPT,
        );

        const unchangedV2 = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: page, renderIntent: "file-preview" },
            undefined,
            undefined,
            "GET",
            false,
            { ifNoneMatch: etagV2! },
          ),
        );
        expect(unchangedV2.status).toBe(304);
        expect(unchangedV2.headers.get("etag")).toBe(etagV2);
        expect(yield* Effect.promise(() => unchangedV2.text())).toBe("");

        // Oversized preview HTML falls through without stat-based validators or 304 responses.
        const oversizedPage = path.join(directory, "huge.html");
        yield* fs.writeFileString(
          oversizedPage,
          "x".repeat(MCP_APP_MAX_HTML_BYTES + 128 * 1024 + 1),
        );
        const oversized = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: oversizedPage, renderIntent: "file-preview" },
            undefined,
            undefined,
            "GET",
            false,
            { ifNoneMatch: "*" },
          ),
        );
        expect(oversized.status).toBe(200);
        expect(oversized.headers.get("cache-control")).toBe("private, no-cache");
        expect(oversized.headers.get("etag")).toBeNull();
        expect(oversized.headers.get("last-modified")).toBeNull();
      }).pipe(Effect.provide(layerFileResponse)),
  );

  it.effect(
    "revalidates mutable file-preview dependencies from content bytes across same-size same-mtime edits while preserving Range",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const digest = yield* Digest.Digest;
        const directory = yield* fs.makeTempDirectoryScoped({
          prefix: "t3-file-preview-dep-304-",
        });
        const style = path.join(directory, "report.css");
        const firstModified = DateTime.toDateUtc(DateTime.makeUnsafe("2026-02-01T00:00:00.000Z"));
        const expectedEtag = (content: string) =>
          digest
            .digestHex(Digest.sha256, new TextEncoder().encode(content))
            .pipe(Effect.map((hash) => `W/"fp-${hash.slice(0, 32)}"`));

        yield* fs.writeFileString(style, "body{color:red}");
        yield* fs.utimes(style, firstModified, firstModified);

        const initial = HttpServerResponse.toWeb(
          yield* assetFileResponse({ path: style, renderIntent: "file-preview" }),
        );
        expect(initial.status).toBe(200);
        expect(initial.headers.get("cache-control")).toBe("private, no-cache");
        expect(initial.headers.get("accept-ranges")).toBe("bytes");
        expect(initial.headers.get("last-modified")).toBeNull();
        const etagV1 = initial.headers.get("etag");
        expect(etagV1).toMatch(/^W\/"fp-[0-9a-f]{32}"$/);
        expect(etagV1).toBe(yield* expectedEtag("body{color:red}"));
        expect(yield* Effect.promise(() => initial.text())).toBe("body{color:red}");

        const head = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: style, renderIntent: "file-preview" },
            undefined,
            undefined,
            "HEAD",
          ),
        );
        expect(head.status).toBe(200);
        expect(head.headers.get("etag")).toBe(etagV1);
        expect(head.headers.get("accept-ranges")).toBe("bytes");
        expect(head.headers.get("last-modified")).toBeNull();
        expect(head.headers.get("content-length")).toBe(String("body{color:red}".length));
        expect(yield* Effect.promise(() => head.text())).toBe("");

        for (const [method, ifNoneMatch] of [
          ["GET", etagV1!],
          ["GET", etagV1!.replace(/^W\//, "")],
          ["GET", `"other", ${etagV1!}`],
          ["GET", "*"],
          ["HEAD", etagV1!],
        ] as const) {
          const unchanged = HttpServerResponse.toWeb(
            yield* assetFileResponse(
              { path: style, renderIntent: "file-preview" },
              undefined,
              undefined,
              method,
              false,
              { ifNoneMatch },
            ),
          );
          expect(unchanged.status).toBe(304);
          expect(unchanged.headers.get("cache-control")).toBe("private, no-cache");
          expect(unchanged.headers.get("etag")).toBe(etagV1);
          expect(unchanged.headers.get("last-modified")).toBeNull();
          expect(unchanged.headers.get("vary")).toBe("Accept-Encoding");
          expect(yield* Effect.promise(() => unchanged.text())).toBe("");
        }

        // Mutable file-preview dependencies never revalidate by timestamp alone.
        const ifModifiedOnly = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: style, renderIntent: "file-preview" },
            undefined,
            undefined,
            "GET",
            false,
            { ifModifiedSince: firstModified.toUTCString() },
          ),
        );
        expect(ifModifiedOnly.status).toBe(200);
        expect(ifModifiedOnly.headers.get("etag")).toBe(etagV1);
        expect(ifModifiedOnly.headers.get("last-modified")).toBeNull();
        expect(yield* Effect.promise(() => ifModifiedOnly.text())).toBe("body{color:red}");

        // Same-length overwrite with restored mtime must not return stale 304 on If-None-Match or If-Modified-Since.
        yield* fs.writeFileString(style, "body{color:tan}");
        yield* fs.utimes(style, firstModified, firstModified);
        const statAfterEdit = yield* fs.stat(style);
        expect(statAfterEdit.size).toBe(BigInt(Buffer.byteLength("body{color:red}")));
        expect(Option.getOrUndefined(statAfterEdit.mtime)?.getTime()).toBe(firstModified.getTime());

        const updatedByEtag = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: style, renderIntent: "file-preview" },
            undefined,
            undefined,
            "GET",
            false,
            { ifNoneMatch: etagV1! },
          ),
        );
        expect(updatedByEtag.status).toBe(200);
        const etagV2 = updatedByEtag.headers.get("etag");
        expect(etagV2).toBe(yield* expectedEtag("body{color:tan}"));
        expect(etagV2).not.toBe(etagV1);
        expect(updatedByEtag.headers.get("last-modified")).toBeNull();
        expect(yield* Effect.promise(() => updatedByEtag.text())).toBe("body{color:tan}");

        const updatedByMtime = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: style, renderIntent: "file-preview" },
            undefined,
            undefined,
            "GET",
            false,
            { ifModifiedSince: firstModified.toUTCString() },
          ),
        );
        expect(updatedByMtime.status).toBe(200);
        expect(updatedByMtime.headers.get("etag")).toBe(etagV2);
        expect(updatedByMtime.headers.get("last-modified")).toBeNull();
        expect(yield* Effect.promise(() => updatedByMtime.text())).toBe("body{color:tan}");

        const unchangedV2 = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: style, renderIntent: "file-preview" },
            undefined,
            undefined,
            "GET",
            false,
            { ifNoneMatch: etagV2! },
          ),
        );
        expect(unchangedV2.status).toBe(304);
        expect(unchangedV2.headers.get("etag")).toBe(etagV2);
        expect(yield* Effect.promise(() => unchangedV2.text())).toBe("");

        // If-None-Match takes precedence over Range on bounded file-preview dependencies (RFC 9110 §13.2.2).
        for (const range of ["bytes=11-14", "bytes=15-"] as const) {
          const rangeUnchanged = HttpServerResponse.toWeb(
            yield* assetFileResponse(
              { path: style, renderIntent: "file-preview" },
              range,
              undefined,
              "GET",
              false,
              { ifNoneMatch: etagV2! },
            ),
          );
          expect(rangeUnchanged.status).toBe(304);
          expect(rangeUnchanged.headers.get("etag")).toBe(etagV2);
          expect(rangeUnchanged.headers.get("content-range")).toBeNull();
          expect(rangeUnchanged.headers.get("vary")).toBe("Accept-Encoding");
          expect(yield* Effect.promise(() => rangeUnchanged.text())).toBe("");
        }

        // Byte-range requests with mismatched ETag or without validators remain 206/416 and honor If-Range fallback.
        const partial = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: style, renderIntent: "file-preview" },
            "bytes=11-14",
            undefined,
            "GET",
            false,
            { ifNoneMatch: etagV1! },
          ),
        );
        expect(partial.status).toBe(206);
        expect(partial.headers.get("accept-ranges")).toBe("bytes");
        expect(partial.headers.get("content-range")).toBe("bytes 11-14/15");
        expect(partial.headers.get("etag")).toBeNull();
        expect(partial.headers.get("last-modified")).toBeNull();
        expect(yield* Effect.promise(() => partial.text())).toBe("tan}");

        const ifRangeFallback = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: style, renderIntent: "file-preview" },
            "bytes=0-3",
            '"old-etag"',
            "GET",
          ),
        );
        expect(ifRangeFallback.status).toBe(200);
        expect(ifRangeFallback.headers.get("etag")).toBe(etagV2);
        expect(yield* Effect.promise(() => ifRangeFallback.text())).toBe("body{color:tan}");

        for (const conditional of [undefined, { ifNoneMatch: etagV1! }]) {
          const unsatisfiable = HttpServerResponse.toWeb(
            yield* assetFileResponse(
              { path: style, renderIntent: "file-preview" },
              "bytes=15-",
              undefined,
              "GET",
              false,
              conditional,
            ),
          );
          expect(unsatisfiable.status).toBe(416);
          expect(unsatisfiable.headers.get("content-range")).toBe("bytes */15");
          expect(unsatisfiable.headers.get("etag")).toBeNull();
        }

        // Audio/video dependencies inside a file-preview skip buffering and validators while supporting Range.
        const clip = path.join(directory, "clip.mp4");
        yield* fs.writeFileString(clip, "0123456789");
        const previewVideoRange = HttpServerResponse.toWeb(
          yield* assetFileResponse({ path: clip, renderIntent: "file-preview" }, "bytes=0-3"),
        );
        expect(previewVideoRange.status).toBe(206);
        expect(previewVideoRange.headers.get("content-type")).toBe("video/mp4");
        expect(previewVideoRange.headers.get("content-range")).toBe("bytes 0-3/10");
        expect(previewVideoRange.headers.get("etag")).toBeNull();
        expect(previewVideoRange.headers.get("last-modified")).toBeNull();
        expect(yield* Effect.promise(() => previewVideoRange.text())).toBe("0123");

        const previewVideoConditional = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: clip, renderIntent: "file-preview" },
            undefined,
            undefined,
            "GET",
            false,
            { ifNoneMatch: "*" },
          ),
        );
        expect(previewVideoConditional.status).toBe(200);
        expect(previewVideoConditional.headers.get("etag")).toBeNull();
        expect(previewVideoConditional.headers.get("last-modified")).toBeNull();
        expect(yield* Effect.promise(() => previewVideoConditional.text())).toBe("0123456789");

        // Oversized file-preview dependencies omit validators and never return 304 while preserving Range.
        const oversizedStyle = path.join(directory, "huge.css");
        const oversizedBytes = new Uint8Array(MCP_APP_MAX_HTML_BYTES + 1).fill(120);
        yield* fs.writeFile(oversizedStyle, oversizedBytes);
        yield* fs.utimes(oversizedStyle, firstModified, firstModified);
        for (const conditional of [
          { ifNoneMatch: "*" },
          { ifModifiedSince: firstModified.toUTCString() },
        ]) {
          const oversized = HttpServerResponse.toWeb(
            yield* assetFileResponse(
              { path: oversizedStyle, renderIntent: "file-preview" },
              undefined,
              undefined,
              "GET",
              false,
              conditional,
            ),
          );
          expect(oversized.status).toBe(200);
          expect(oversized.headers.get("cache-control")).toBe("private, no-cache");
          expect(oversized.headers.get("etag")).toBeNull();
          expect(oversized.headers.get("last-modified")).toBeNull();
        }
        const oversizedRange = HttpServerResponse.toWeb(
          yield* assetFileResponse(
            { path: oversizedStyle, renderIntent: "file-preview" },
            "bytes=0-3",
          ),
        );
        expect(oversizedRange.status).toBe(206);
        expect(oversizedRange.headers.get("content-range")).toBe(
          `bytes 0-3/${oversizedBytes.byteLength}`,
        );
        expect(oversizedRange.headers.get("etag")).toBeNull();
        expect(oversizedRange.headers.get("last-modified")).toBeNull();
        expect(yield* Effect.promise(() => oversizedRange.text())).toBe("xxxx");
      }).pipe(Effect.provide(layerFileResponse)),
  );

  it.effect("keeps audio and video assets no-store without validators or 304 responses", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-media-no-304-" });
      const filePath = path.join(directory, "clip.mp4");
      yield* fs.writeFileString(filePath, "video-bytes");
      const canonicalPath = yield* fs.realPath(filePath);
      const file = yield* openMediaFile(canonicalPath);
      if (!file) throw new Error("Expected an opened media file");

      for (const asset of [
        { path: canonicalPath, mimeType: "video/mp4" },
        { path: canonicalPath, file, mimeType: "audio/wav" },
      ]) {
        const response = HttpServerResponse.toWeb(
          yield* assetFileResponse(asset, undefined, undefined, "GET", false, { ifNoneMatch: "*" }),
        );
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("private, no-store");
        expect(response.headers.get("etag")).toBeNull();
        expect(response.headers.get("last-modified")).toBeNull();
        expect(yield* Effect.promise(() => response.text())).toBe("video-bytes");
      }
    }).pipe(Effect.scoped, Effect.provide(layerFileResponse)),
  );

  it.effect("omits validators and skips 304 when a file lacks an mtime", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-asset-no-mtime-" });
      const filePath = path.join(directory, "photo.png");
      yield* fs.writeFileString(filePath, "png-without-mtime");
      const noMtimeFs = FileSystem.FileSystem.of({
        ...fs,
        stat: (candidate) =>
          fs.stat(candidate).pipe(Effect.map((info) => ({ ...info, mtime: Option.none() }))),
      });
      const response = HttpServerResponse.toWeb(
        yield* assetFileResponse(
          { path: filePath, mimeType: "image/png" },
          undefined,
          undefined,
          "GET",
          false,
          { ifNoneMatch: "*" },
        ).pipe(Effect.provideService(FileSystem.FileSystem, noMtimeFs)),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("etag")).toBeNull();
      expect(response.headers.get("last-modified")).toBeNull();
      expect(yield* Effect.promise(() => response.text())).toBe("png-without-mtime");
    }).pipe(Effect.provide(layerFileResponse)),
  );

  it.effect(
    "omits stale uncompressed Content-Length on compressed HEAD while keeping identity length when uncompressed",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-preview-head-gzip-" });
          const largeCss = "body{color:red;margin:0;padding:0;}\n".repeat(40);
          const smallCss = "body{color:red}";
          const largePng = new Uint8Array(1024).fill(0x41);
          const largeCssPath = path.join(directory, "large.css");
          const smallCssPath = path.join(directory, "small.css");
          const largePngPath = path.join(directory, "large.png");
          yield* fs.writeFileString(largeCssPath, largeCss);
          yield* fs.writeFileString(smallCssPath, smallCss);
          yield* fs.writeFile(largePngPath, largePng);

          const assets = {
            "/large.css": largeCssPath,
            "/small.css": smallCssPath,
            "/large.png": largePngPath,
          } as const;
          const route = (resource: keyof typeof assets) =>
            HttpRouter.add(
              "GET",
              resource,
              Effect.gen(function* () {
                const request = yield* HttpServerRequest.HttpServerRequest;
                return yield* assetFileResponse(
                  { path: assets[resource], renderIntent: "file-preview" },
                  request.method === "GET" ? request.headers.range : undefined,
                  request.headers["if-range"],
                  request.method === "HEAD" ? "HEAD" : "GET",
                  false,
                  { ifNoneMatch: request.headers["if-none-match"] },
                );
              }),
            );
          const layerApp = Layer.mergeAll(
            route("/large.css"),
            route("/small.css"),
            route("/large.png"),
            ServerHttp.layerHttpCompression,
          ).pipe(Layer.provideMerge(layerFileResponse));
          const services = yield* Layer.build(
            HttpRouter.serve(layerApp, { disableListenLog: true, disableLogger: true }).pipe(
              Layer.provideMerge(NodeHttpServer.layerTest),
            ),
          );
          const client = Context.get(services, HttpClient.HttpClient);
          const request = (resource: string, method: "GET" | "HEAD", acceptEncoding: string) =>
            client.execute(
              HttpClientRequest.make(method)(resource, {
                headers: { "accept-encoding": acceptEncoding },
              }),
            );

          const getGzip = yield* request("/large.css", "GET", "gzip");
          expect(getGzip.status).toBe(200);
          expect(getGzip.headers["content-encoding"]).toBe("gzip");
          expect(getGzip.headers["vary"]).toContain("Accept-Encoding");
          expect(Number(getGzip.headers["content-length"])).toBeLessThan(
            Buffer.byteLength(largeCss),
          );
          expect(yield* getGzip.text).toBe(largeCss);

          const headGzip = yield* request("/large.css", "HEAD", "gzip");
          expect(headGzip.status).toBe(200);
          expect(headGzip.headers["content-encoding"]).toBe("gzip");
          expect(headGzip.headers["vary"]).toContain("Accept-Encoding");
          expect(headGzip.headers["content-length"]).toBeUndefined();
          expect(headGzip.headers["etag"]).toBe(getGzip.headers["etag"]);
          expect(yield* headGzip.text).toBe("");

          const headIdentity = yield* request("/large.css", "HEAD", "identity");
          expect(headIdentity.status).toBe(200);
          expect(headIdentity.headers["content-encoding"]).toBeUndefined();
          expect(headIdentity.headers["vary"]).toContain("Accept-Encoding");
          expect(headIdentity.headers["content-length"]).toBe(String(Buffer.byteLength(largeCss)));
          expect(yield* headIdentity.text).toBe("");

          const headSmall = yield* request("/small.css", "HEAD", "gzip");
          expect(headSmall.status).toBe(200);
          expect(headSmall.headers["content-encoding"]).toBeUndefined();
          expect(headSmall.headers["content-length"]).toBe(String(Buffer.byteLength(smallCss)));
          expect(yield* headSmall.text).toBe("");

          const headPng = yield* request("/large.png", "HEAD", "gzip");
          expect(headPng.status).toBe(200);
          expect(headPng.headers["content-encoding"]).toBeUndefined();
          expect(headPng.headers["content-length"]).toBe(String(largePng.byteLength));
          expect(yield* headPng.text).toBe("");
        }),
      ).pipe(Effect.provide(layerFileResponse)),
  );
});

describe("assetResponseHeaders", () => {
  it("sandboxes SVG and other XML assets", () => {
    expect(assetResponseHeaders("/attachments/user-image.svg")).toMatchObject({
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "X-Content-Type-Options": "nosniff",
    });
    expect(assetResponseHeaders("/attachments/user-image.SVG")).toHaveProperty(
      "Content-Security-Policy",
    );
    for (const name of ["page.xhtml", "page.XHT", "feed.xml", "sheet.xsl", "feed.rss"]) {
      expect(assetResponseHeaders(`/workspace/${name}`)).toHaveProperty(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      );
    }
    expect(assetResponseHeaders("/workspace/photo.png")).not.toHaveProperty(
      "Content-Security-Policy",
    );
  });

  it("chooses the sandbox from the same type it serves", () => {
    for (const name of ["page.html", "page.HTM", "page.shtml"]) {
      expect(assetResponseHeaders(`/workspace/${name}`)).toMatchObject({
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "sandbox allow-scripts allow-forms allow-popups allow-downloads",
      });
    }
    expect(assetResponseHeaders("/workspace/page.xhtml")).toMatchObject({
      "Content-Type": "application/xhtml+xml",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    });
    expect(assetResponseHeaders("/workspace/report.docx")).toHaveProperty(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(assetResponseHeaders("/attachments/upload.bin")).toHaveProperty(
      "Content-Type",
      "application/octet-stream",
    );
  });
  it("serves inline attachment documents with their declared mime type", () => {
    expect(
      assetResponseHeaders("/attachments/upload.bin", { mimeType: "application/pdf" }),
    ).toMatchObject({
      "Content-Type": "application/pdf",
    });
    expect(
      assetResponseHeaders("/attachments/upload.bin", { mimeType: "text/html" }),
    ).toMatchObject({
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "sandbox allow-scripts allow-forms allow-popups allow-downloads",
    });
  });

  it("serves the real filename and mime type when the claims carry them", () => {
    expect(
      assetResponseHeaders("/attachments/thread-1-abc-pdf.pdf", {
        download: true,
        fileName: "Q3 report.pdf",
        mimeType: "application/pdf",
      }),
    ).toMatchObject({
      "Content-Disposition": 'attachment; filename="Q3 report.pdf"',
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Type": "application/pdf",
    });
  });

  it("keeps renderable mime types as octet-stream downloads", () => {
    for (const mimeType of [
      "text/html",
      "text/xml",
      "image/svg+xml",
      "application/xhtml+xml",
      "application/rss+xml",
      "APPLICATION/XML",
      "IMAGE/SVG+XML",
      "application/xml-dtd",
      "application/xml-external-parsed-entity",
      "not a mime",
    ]) {
      expect(
        assetResponseHeaders("/attachments/upload.bin", { download: true, mimeType }),
      ).toHaveProperty("Content-Type", "application/octet-stream");
    }
  });
});

describe("downloadContentDisposition", () => {
  it("quotes plain names and strips quotes and control characters", () => {
    expect(downloadContentDisposition("report.pdf")).toBe('attachment; filename="report.pdf"');
    expect(downloadContentDisposition('we"ird\n.pdf')).toBe('attachment; filename="we_ird_.pdf"');
  });
});
