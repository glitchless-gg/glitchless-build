import { PLAYTEST_TIMELINE_LIMIT } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { html as parseHtml, parse, type DefaultTreeAdapterTypes } from "parse5";
import {
  browserSdkSource,
  gameLoader,
  hasBrowserScript,
  starterScript,
  webSdk,
} from "./NewGame.ts";

type Edit = { start: number; end: number; text: string };
type StarterTag = {
  start: number;
  end: number;
  name: typeof webSdk | typeof gameLoader;
  local: boolean;
};

// A classic script is cross-origin from an opaque game frame. Without the
// anonymous fetch Chrome hides its errors, line numbers and promise failures.
// Edit only actual script elements by offset. Never serialize the game's DOM.
export const previewGameScripts = Effect.fn("previewGameScripts")(function* (
  bytes: Uint8Array,
  play: boolean,
  localFile?: string,
) {
  const html = new TextDecoder().decode(bytes);
  const document = parse(html, { sourceCodeLocationInfo: true });
  const stack: DefaultTreeAdapterTypes.Node[] = [document];
  const edits: Edit[] = [];
  const tags: StarterTag[] = [];
  let starter = false;
  let first = Infinity;
  let custom = false;
  while (stack.length) {
    const node = stack.pop()!;
    if ("childNodes" in node) for (const child of node.childNodes) stack.push(child);
    if (!("tagName" in node)) continue;
    if (node.tagName === "base" && node.attrs.some((a) => a.name === "href")) return bytes;
    const loc = node.sourceCodeLocation;
    if (node.tagName !== "script" || !loc || node.namespaceURI !== parseHtml.NS.HTML) continue;
    const src = node.attrs.find((a) => a.name === "src")?.value.trim();
    const type = node.attrs
      .find((a) => a.name === "type")
      ?.value.trim()
      .toLowerCase();
    const match = src?.match(
      /^(\/|(?:\.{1,2}\/)*)(assets\/glitchless\.js|glitchless\.build\.js)(?:[?#].*)?$/,
    );
    const classic = !type || /^(?:application|text)\/(?:java|ecma)script$/.test(type);
    if (
      match &&
      loc.endTag &&
      classic &&
      !node.attrs.some((a) => a.name === "integrity" || a.name === "nomodule")
    ) {
      tags.push({
        start: loc.startOffset,
        end: loc.endOffset,
        name: match[2] === webSdk ? webSdk : gameLoader,
        local: !match[1]?.includes("..") && match[1] !== "/",
      });
    } else {
      if (classic || type === "module") first = Math.min(first, loc.startOffset);
      // A custom initializer, protected script or alternate SDK owns its configuration.
      if (
        src
          ? /(?:^|\/)glitchless(?:[.-][^/?#]*)?\.js(?:[?#]|$)/i.test(src)
          : /\bGlitchless\s*\.\s*init\s*\(|\bwindow\s*\.\s*glitchless\s*=(?!=)/.test(
              html.slice(loc.startOffset, loc.endOffset),
            )
      )
        custom = true;
    }
    const offset = loc.attrs?.src?.startOffset;
    if (!src || offset === undefined || /^(?:\/|[\w+.-]+:)|[\\\p{Cc}]/u.test(src)) continue;
    if (/(?:^|\/)glitchless\.build\.js(?:[?#]|$)/.test(src)) starter = true;
    if (!node.attrs.some((a) => a.name === "crossorigin"))
      edits.push({ start: offset, end: offset, text: 'crossorigin="anonymous" ' });
  }
  // Only a managed, opted-in game gets a safety net. Never resolve ../ paths,
  // inline project files or execute a project loader the page didn't request.
  if (localFile && !custom && Number.isFinite(first)) {
    const path = yield* Path.Path;
    const folder = path.dirname(localFile);
    const sdk = tags.find((t) => t.name === webSdk);
    const loader = tags.find((t) => t.name === gameLoader);
    const useSdk = sdk?.local && (yield* hasBrowserScript(path, folder, webSdk));
    const useLoader = loader?.local && (yield* hasBrowserScript(path, folder, gameLoader));
    if (
      !useSdk ||
      !useLoader ||
      tags.length !== 2 ||
      sdk.start > loader.start ||
      loader.start > first
    ) {
      const script = (source: string) =>
        "<script>" + source.replace(/<\/script/gi, "<\\/script") + "</script>";
      const source = useSdk
        ? '<script crossorigin="anonymous" src="./assets/glitchless.js"></script>'
        : script(yield* browserSdkSource(yield* FileSystem.FileSystem, path));
      const init = useLoader
        ? '<script crossorigin="anonymous" src="./glitchless.build.js"></script>'
        : script(starterScript("local-play"));
      for (const { start, end } of tags) {
        first = Math.min(first, start);
        edits.push({ start, end, text: "" });
      }
      // A repaired preview can work even when a standalone export would fail.
      // Only the disposable check needs to report that distinction.
      const marker = play ? "" : "<meta name=glitchless-preview-repaired>";
      edits.push({ start: first, end: first, text: marker + source + init });
    }
    starter = true;
  }
  if (!edits.length && !(play && starter)) return bytes;
  const parts: string[] = [];
  let start = 0;
  for (const edit of edits.sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (edit.start < start) continue; // A replaced script already includes CORS.
    parts.push(html.slice(start, edit.start), edit.text);
    start = edit.end;
  }
  parts.push(html.slice(start));
  if (play && starter) parts.push(localPlaySession);
  return new TextEncoder().encode(parts.join(""));
});

// Added to explicit loopback Play responses only. Old starters get the same
// readout without rewriting anyone's files. Read the bounded SDK history in
// place. Never forward attributes, identities, coordinates, URLs or error text.
const localPlaySession = String.raw`<script>
(() => {
  if (parent === window) return;
  const seen = new WeakSet(), counts = new Map(), timeline = [], slowFrames = new Map();
  const outcomes = new Set(["level_start", "level_complete", "level_abandon", "level_fail", "death"]);
  let errors = 0, started = false, partial = false;
  const mark = (item, name, elapsed) => {
    if (timeline.length >= ${PLAYTEST_TIMELINE_LIMIT}) {
      partial = true;
      timeline.shift();
    }
    const offset = Number.isFinite(item.ts) ? Math.round(item.ts - performance.timeOrigin) : -2;
    const atMs = offset >= -1 && offset <= elapsed + 1 ? Math.max(0, Math.min(offset, elapsed)) : null;
    // Keep an unknown time unknown. Order it after timed entries from this sample.
    timeline.push({time: atMs ?? elapsed + 0.5, event: {name, atMs}});
  };
  // The SDK resolves hitches after the frame and can repeat a pending
  // sample in a later window. Keep at most eight distinct seconds of stalls.
  const withStalls = (sdk, elapsed) => {
    for (const batch of [sdk.recentHitches, sdk.pendingHitches]) {
      if (!Array.isArray(batch)) continue;
      for (const entry of batch.slice(-20)) {
        if (!Number.isFinite(entry?.ts) || !Number.isFinite(entry.duration_ms)) continue;
        const frameMs = Math.round(entry.duration_ms);
        const atMs = Math.round(entry.ts - performance.timeOrigin);
        if (atMs < 0 || atMs > elapsed || frameMs < 1 || frameMs > 60000) continue;
        const bucket = Math.floor(atMs / 1000);
        if ((slowFrames.get(bucket)?.frameMs ?? 0) < frameMs)
          slowFrames.set(bucket, {name:null,atMs,frameMs});
      }
    }
    if (slowFrames.size === 0) return timeline.map(row => row.event);
    while (slowFrames.size > 8) slowFrames.delete(Math.min(...slowFrames.keys()));
    const result = timeline.concat(Array.from(slowFrames.values(), event => ({time:event.atMs,event})));
    if (result.length > ${PLAYTEST_TIMELINE_LIMIT}) partial = true;
    return result.sort((a,b) => a.time - b.time).slice(-${PLAYTEST_TIMELINE_LIMIT}).map(row => row.event);
  };
  addEventListener("message", event => {
    if (event.source !== parent || event.data !== "glitchless-build:sample" || document.hidden) return;
    // Focus starts collection. F8 and the report itself move focus to Build
    // while the same match is still playing in the visible frame.
    if (!started && !document.hasFocus()) return;
    try {
      const sdk = window.glitchless;
      if (!sdk?.opts || sdk.opts.intake || sdk.playerOff || sdk.opts.sessionType === "synthetic") return;
      const stats = sdk.liveStats();
      if (!stats || !Number.isFinite(stats.fps) || !Number.isFinite(stats.p95)) return;
      started = true;
      const elapsed = Math.min(999999000, Math.round(performance.now()));
      const history = Array.isArray(sdk.history) ? sdk.history.slice(-300) : [];
      if (history.length === 300 && !seen.has(history[0])) partial = true;
      for (const item of history) {
        if (!item || typeof item !== "object" || seen.has(item)) continue;
        seen.add(item);
        if (item.type === "error") {
          errors = Math.min(errors + 1, 999999);
          mark(item, null, elapsed);
          continue;
        }
        const name = outcomes.has(item.type) ? item.type : item.type === "custom" ? item.name : null;
        if (typeof name !== "string" || !/^[a-z][a-z0-9_]{0,39}$/i.test(name) ||
            /password|token|secret|api_?key|bearer|email|^gl_(?:sk|pub|ws)_/i.test(name)) continue;
        mark(item, name, elapsed);
        if (counts.size >= 16 && !counts.has(name)) { partial = true; continue; }
        counts.set(name, Math.min((counts.get(name) || 0) + 1, 999999));
      }
      // Keep the numeric launch label only. A suffix can contain private game text.
      const version = document.querySelector('meta[name="glitchless-version"]')?.content
        ?.trim().match(/^(v\d{1,5}(?:\.\d{1,5}){0,3}|\d{1,5}(?:\.\d{1,5}){1,3})(?:[-+][a-zA-Z0-9.-]{1,64})?$/)?.[1] ?? "";
      parent.postMessage({
        version,
        type:"glitchless-build:local-session", fps:Math.round(stats.fps), p95:Math.round(stats.p95),
        seconds:Math.ceil(elapsed / 1000), timeline:withStalls(sdk, elapsed), partial,
        errors, events:Array.from(counts, ([name,count]) => ({name,count})),
      },"*");
    } catch { /* An incompatible SDK should never interrupt play. */ }
  });
})();
</script>`;

// The automatic playable check runs separately from the live game. A browser fires iframe
// "load" even for a 404. Issue a one-use channel before any game script and
// check the rendered page after load, including failures during early frames.
const firstCheck = String.raw`<!doctype html><script>
(() => {
  const {port1, port2} = new MessageChannel();
  parent.parent.postMessage("glitchless-build:first-check","*",[port2]);
  const report = port1.postMessage.bind(port1);
  let failed = false;
  const fail = (reason = "runtime", sdkError = false) => { if (!failed) report({ready:false,reason,sdkError}); failed = true; };
  addEventListener("error", e => {
    const src = e.target instanceof HTMLScriptElement ? e.target.src : e.filename;
    fail(e.target === window ? "runtime" : "asset", /\/glitchless(?:\.build)?\.js(?:[?#]|$)/i.test(src || ""));
  }, true);
  addEventListener("unhandledrejection", () => fail(), true);
  // The offline check deliberately blocks analytics, player profiles and
  // matchmaking. A handled service outage isn't a missing game file. Keep
  // the network policy intact and require a rendered fallback. Unhandled
  // errors, failed local files and blocked remote assets still fail.
  const origin = new URL(document.baseURI).origin;
  const services = new Set();
  let offline = false;
  function service(input, method) {
    try {
      const url = new URL(input instanceof Request ? input.url : input, document.baseURI);
      if (url.origin === origin || !/^https?:$/.test(url.protocol) ||
          /\.[^/]+$/.test(url.pathname) || /\/(assets|audio|art)\//i.test(url.pathname)) return false;
      if (!/^\/(?:api|v[0-9]+)\//.test(url.pathname) && !/^(POST|PUT|PATCH|DELETE)$/i.test(method)) return false;
      services.add(url.origin + url.pathname);
      return true;
    } catch { return false; }
  }
  addEventListener("securitypolicyviolation", event => {
    if (event.effectiveDirective === "connect-src" && URL.canParse(event.blockedURI)) {
      const url = new URL(event.blockedURI);
      if (services.has(url.origin + url.pathname) || /^wss?:$/.test(url.protocol)) {
        offline = true;
        return;
      }
    }
    fail("blocked");
  }, true);
  // Libraries can catch and log a missing GLB instead of throwing. Wait for
  // startup requests to settle even if an earlier frame shows a loading UI.
  let pending = 0, settled = 0;
  const end = () => { pending--; settled = performance.now(); };
  const request = window.fetch.bind(window);
  window.fetch = async (...args) => {
    pending++;
    const optional = service(args[0], args[1]?.method ?? args[0]?.method);
    try {
      const response = await request(...args);
      if (!response.ok) fail("asset");
      return response;
    } catch (error) {
      if (optional) offline = true;
      else fail("asset");
      throw error;
    }
    finally { end(); }
  };
  const optionalRequests = new WeakSet();
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url, ...args) {
    if (service(url, method)) optionalRequests.add(this);
    else optionalRequests.delete(this);
    return open.call(this, method, url, ...args);
  };
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function(...args) {
    pending++;
    const optional = optionalRequests.has(this);
    this.addEventListener("loadend", () => {
      if (optional && this.status === 0) offline = true;
      else if (this.status < 200 || this.status >= 400) fail("asset");
      end();
    }, {once:true});
    return send.apply(this, args);
  };
  const log = console.error.bind(console);
  console.error = (...args) => { fail(); log(...args); };
  addEventListener("play", event => { if (event.target instanceof HTMLMediaElement) event.target.muted=true; },true);
  if (window.AudioContext) {
    // Keep the device suspended in this disposable frame. A frozen time
    // would also freeze speech and rhythm games that sample currentTime.
    const Silent = class extends AudioContext {
      #started = null;
      #elapsed = 0;
      constructor(...args){super(...args); super.suspend()}
      get currentTime(){
        return this.#elapsed + (this.#started === null ? 0 : (performance.now()-this.#started)/1000);
      }
      resume(){
        if (this.state === "closed") return super.resume();
        this.#started ??= performance.now();
        return Promise.resolve();
      }
      suspend(){
        this.#elapsed = this.currentTime;
        this.#started = null;
        return super.suspend();
      }
      close(){
        this.#elapsed = this.currentTime;
        this.#started = null;
        return super.close();
      }
    };
    window.AudioContext=window.webkitAudioContext=Silent;
  }
  // Only this disposable frame retains WebGL output. Otherwise a static
  // title screen can have an empty drawing buffer after the first composite.
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, options) {
    if (type === "webgl" || type === "webgl2" || type === "experimental-webgl")
      return getContext.call(this, type, {...options, preserveDrawingBuffer:true});
    return getContext.apply(this, arguments);
  };
  function painted(canvas) {
    if (!canvas.width || !canvas.height) return false;
    // Downsample locally. Only the ready flag leaves this opaque frame.
    const sample = document.createElement("canvas");
    sample.width = 96;
    sample.height = 64;
    const ctx = sample.getContext("2d", {willReadFrequently:true});
    if (!ctx) return false;
    try {
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(canvas, 0, 0, 96, 64);
      const pixels = new Uint32Array(ctx.getImageData(0, 0, 96, 64).data.buffer);
      return pixels.some(pixel => pixel !== pixels[0]);
    } catch (error) {
      // Drawing a local sprite can taint a canvas in an opaque iframe.
      // That draw is evidence of rendering. Never try to recover its pixels.
      return error.name === "SecurityError";
    }
  }
  function scene(el) {
    const rect = el.getBoundingClientRect();
    if (Math.min(rect.right,innerWidth)-Math.max(rect.left,0) < 16 ||
        Math.min(rect.bottom,innerHeight)-Math.max(rect.top,0) < 16 ||
        !el.checkVisibility({checkVisibilityCSS:true,checkOpacity:true})) return false;
    if (el instanceof HTMLCanvasElement) return painted(el);
    if (el instanceof SVGSVGElement) {
      const box = el.getBBox();
      return box.width > 0 && box.height > 0;
    }
    if (el.matches("button,[role=button]")) return !el.matches(":disabled,[aria-disabled=true]");
    // A data-game wrapper around a blank canvas isn't a separate scene.
    return !!el.innerText?.trim() || getComputedStyle(el).backgroundImage !== "none";
  }
  addEventListener("load", () => {
    const start = performance.now();
    let frames = 0, nextProbe = 0;
    function check(now) {
      if (failed) return;
      if (++frames < 3 || now-start < 900 || pending || now-settled < 500 || now < nextProbe) return requestAnimationFrame(check);
      nextProbe = now + 200;
      const visible = [...document.querySelectorAll("canvas,svg,button,[role=button],[data-game]")].some(scene);
      if (!visible && now-start < 4500) return requestAnimationFrame(check);
      if (!visible || document.scripts.length < 2) return fail("scene");
      const controls = document.querySelector('meta[name="glitchless-controls"]')?.content ||
        document.querySelector("[data-controls],#controls")?.textContent || "";
      const version = document.querySelector('meta[name="glitchless-version"]')?.content ||
        document.querySelector("[data-game-version]")?.dataset.gameVersion || "";
      // Match localPlaySession's readiness check, without sampling a synthetic
      // playtest into the creator's history or forwarding any game data.
      let localPlaytest = false;
      try {
        const sdk = window.glitchless;
        if (sdk?.opts && !sdk.opts.intake && !sdk.playerOff && sdk.opts.sessionType !== "synthetic" &&
            typeof sdk.track === "function" && typeof sdk.openBugReport === "function") {
          const stats = sdk.liveStats();
          localPlaytest = Number.isFinite(stats?.fps) && Number.isFinite(stats?.p95);
        }
      } catch {}
      const previewRepaired = !!document.querySelector("meta[name=glitchless-preview-repaired]");
      report({ready:true,offline,localPlaytest,previewRepaired,controls:controls.slice(0,160),version:version.slice(0,32)});
    }
    requestAnimationFrame(check);
  },{once:true});
})();
</script>`;

// The inner srcdoc inherits the signed document's base URL and CSP. Its
// parent disallows frame navigations, so a game cannot navigate itself out
// of this restricted preview. Neither document has a same-origin grant.
export function firstGameCheck(bytes: Uint8Array, directory: string) {
  const local =
    /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/api\/assets\/[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\/$/.test(
      directory,
    );
  if (!local) return null;
  const child = (firstCheck + new TextDecoder().decode(bytes))
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
  return {
    policy: [
      "sandbox allow-scripts",
      "default-src 'none'",
      "frame-src 'none'",
      "worker-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      // Meshopt decompresses local GLBs with WebAssembly. Three.js then
      // fetches embedded textures via object URLs in the same opaque frame.
      "script-src 'unsafe-inline' 'wasm-unsafe-eval' " + directory,
      "style-src 'unsafe-inline' " + directory,
      "connect-src " + directory + " blob:",
      "img-src data: blob: " + directory,
      "media-src data: blob: " + directory,
      "font-src data: " + directory,
    ].join("; "),
    body: new TextEncoder().encode(
      `<!doctype html><style>body,iframe{margin:0;border:0;width:100vw;height:100vh}</style><iframe sandbox="allow-scripts" allow="autoplay 'none'" referrerpolicy="no-referrer" srcdoc="${child}"></iframe>`,
    ),
  };
}
