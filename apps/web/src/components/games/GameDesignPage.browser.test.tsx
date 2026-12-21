import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import {
  deliverStoryArt,
  deliverStoryRecord,
  storyboardDocument,
  storyboardWithArt,
} from "./gameStoryboardDocument";

it("hydrates just the chosen artwork with bounded raster pixels and no signed URL", async () => {
  const source = document.createElement("canvas");
  source.width = 1600;
  source.height = 800;
  const signed = source.toDataURL() + "#private-grant";
  const messages: string[] = [];
  const receive = (event: MessageEvent) => {
    if (
      event.source === document.querySelector("iframe")?.contentWindow?.frames[0] &&
      typeof event.data === "string"
    )
      messages.push(event.data);
  };
  window.addEventListener("message", receive);
  using _cleanup = { [Symbol.dispose]: () => window.removeEventListener("message", receive) };
  const html = `<html><body>
        <img data-zoom src="art/hero.png" alt="Orchard runner"><img src="art/gone.png" alt="Unverified">
        <div data-compare><img alt="Early"><img alt="Late"></div>
        <script>
          parent.parent.postMessage("ready","*");
          const art = document.images[0];
          art.onload = () => {
            const range=document.querySelector("input");
            range.value="73";
            range.dispatchEvent(new Event("input"));
            art.click();
            parent.parent.postMessage([art.naturalWidth,art.naturalHeight,art.src.startsWith("data:image/"),art.src.includes("private-grant"),document.images[1].getAttribute("src"), range.parentElement.style.getPropertyValue("--cut"),document.querySelector("dialog")?.open].join("|"),"*");
          };
        </script>
      </body></html>`;
  await using screen = await render(
    <iframe
      title="Storyboard"
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={storyboardDocument(html, "Story")}
    />,
  );
  await expect.poll(() => messages[0], { timeout: 10_000 }).toBe("ready");
  const frame = screen.getByTitle("Storyboard").element();
  if (!(frame instanceof HTMLIFrameElement)) throw new Error("Missing storyboard");
  const stop = deliverStoryArt(frame, "art/hero.png", signed);
  using _stop = { [Symbol.dispose]: () => stop?.() };
  await expect.poll(() => messages[1]).toBe("1440|720|true|false|art/gone.png|73%|true");
});

it.each([375, 1320])(
  "reuses delivered captures on scripted swaps without new grants or overflow at %i px",
  async (width) => {
    const messages: string[] = [];
    const receive = (event: MessageEvent) => {
      if (
        event.source === document.querySelector("iframe")?.contentWindow?.frames[0] &&
        typeof event.data === "string"
      )
        messages.push(event.data);
    };
    window.addEventListener("message", receive);
    using _cleanup = { [Symbol.dispose]: () => window.removeEventListener("message", receive) };
    const html = `<html><body>
    <style>img{display:block}</style>
    <img id="shot" data-zoom src="captures/open.png" alt="Opening">
    <img hidden src="siege.png" alt="Siege">
    <script>
      const [shot, hidden] = document.images;
      const send = text => parent.parent.postMessage(text, "*");
      async function swap(image, path, attr) {
        if (attr) image.setAttribute("src", path);
        else image.src = path;
        await Promise.resolve();
        await image.decode();
        return image.naturalWidth;
      }
      async function check() {
        if (!shot.naturalWidth || !hidden.naturalWidth) return;
        shot.onload = hidden.onload = null;
        let changes = 0;
        new MutationObserver(records => changes += records.length)
          .observe(shot, {attributes:true, attributeFilter:["src"]});
        // A stale data attribute must not override a subsequent source.
        shot.dataset.storyArt = "captures/open.png";
        const widths = [shot.naturalWidth];
        widths.push(await swap(shot, "siege.png"));
        widths.push(await swap(shot, "captures/open.png", true));
        widths.push(await swap(shot, "art/siege.png"));
        shot.click();
        const zoom = document.querySelector("dialog[open] img")?.src === shot.src;
        const replacement = new Image();
        replacement.src = "captures/open.png";
        document.body.append(replacement);
        await Promise.resolve();
        await replacement.decode();
        widths.push(replacement.naturalWidth);
        dispatchEvent(new MessageEvent("message", {source:parent.parent,
          data:{type:"glitchless-story-art", path:"captures/private.png", data:shot.src}}));
        shot.src = "captures/private.png";
        await Promise.resolve();
        send([widths.join(","), zoom, changes, shot.getAttribute("src"),
          getComputedStyle(hidden).display, getComputedStyle(shot).display,
          innerWidth, document.documentElement.scrollWidth <= innerWidth].join("|"));
      }
      shot.onload = hidden.onload = () => check().catch(() => send("swap failed"));
      send("ready");
    </script></body></html>`;
    await using screen = await render(
      <iframe
        title="Storyboard"
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        style={{ width }}
        srcDoc={storyboardDocument(html, "Story")}
      />,
    );
    await expect.poll(() => messages[0], { timeout: 10_000 }).toBe("ready");
    const frame = screen.getByTitle("Storyboard").element();
    if (!(frame instanceof HTMLIFrameElement)) throw new Error("Missing storyboard");
    const source = document.createElement("canvas");
    source.width = 160;
    const open = deliverStoryArt(frame, "captures/open.png", source.toDataURL());
    source.width = 320;
    expect(
      storyboardWithArt({
        html: html + '<img src="../other.png"><img src="https://example.org/other.png">',
        images: ["captures/open.png"],
      }).images,
    ).toEqual(["captures/open.png", "siege.png"]);
    const siege = deliverStoryArt(frame, "art/siege.png", source.toDataURL());
    using _stop = {
      [Symbol.dispose]: () => {
        open?.();
        siege?.();
      },
    };
    await expect
      .poll(() => messages[1])
      .toBe(`160,320,160,320,160|true|7|captures/private.png|none|block|${width}|true`);
  },
);

it("keeps an authored interaction alive while the objective and progress change as text", async () => {
  const seen: string[] = [];
  const receive = (event: MessageEvent) => {
    if (
      event.source === document.querySelector("iframe")?.contentWindow?.frames[0] &&
      typeof event.data === "string"
    )
      seen.push(event.data);
  };
  window.addEventListener("message", receive);
  using _dispose = { [Symbol.dispose]: () => window.removeEventListener("message", receive) };
  const html = `<section id="quest"><h2>OLD</h2><p>old goal</p></section>
  <p id="decision">old decision</p><p id="progress">old note</p><ul id="ideas"><li>Old idea</li></ul><button>One</button>
  <p id="pitch">${"a".repeat(179)} whole sentence.</p>
  <script>
    const button=document.querySelector("button");
    button.onclick=()=>button.textContent="Two";
    button.click();
    addEventListener("message",()=>parent.parent.postMessage(
      ["h2","#quest p","#progress","#decision","#ideas","button"].map(s=>document.querySelector(s).textContent).join("|")+"|"+document.querySelector("#pitch").textContent.slice(179),"*"));
    parent.parent.postMessage("ready","*");
  </script>`;
  await using screen = await render(
    <iframe sandbox="allow-scripts" title="Updates" srcDoc={storyboardDocument(html, "Test")} />,
  );
  await expect.poll(() => seen[0], { timeout: 10_000 }).toBe("ready");
  const frame = screen.getByTitle("Updates").element();
  if (!(frame instanceof HTMLIFrameElement)) throw Error("no frame");
  deliverStoryRecord(frame, {
    design: {
      title: "Castle",
      genre: "Strategy",
      pitch: "a".repeat(179) + "…",
      art: "Ink",
      decision: "Keep",
      objective: "Hold",
      mechanics: "Cross",
    },
    phase: "Bridge",
    objective: "Test route",
    progress: "Game loaded",
    decision: "<b>Keep</b>",
    ideas: ["<b>A new idea</b>"],
  });
  await expect
    .poll(() => seen[1])
    .toBe("Bridge|Test route|Game loaded|<b>Keep</b>|<b>A new idea</b>|Two| whole sentence.");
  deliverStoryRecord(frame, { ideas: [] });
  await expect
    .poll(() => seen[2])
    .toBe("Bridge|Test route|Game loaded|<b>Keep</b>||Two| whole sentence.");
});

it.each([375, 1320])(
  "paints Opus palettes and links illustrated beats at %i px without reloading",
  async (width) => {
    const events: string[] = [];
    const receive = (event: MessageEvent) => {
      if (
        event.source === document.querySelector("iframe")?.contentWindow?.frames[0] &&
        typeof event.data === "string"
      )
        events.push(event.data);
    };
    window.addEventListener("message", receive);
    using _dispose = { [Symbol.dispose]: () => window.removeEventListener("message", receive) };
    const doc = `<p id="palette">#0D1430 #1D2B5C #F4EFD2 #FFD36B #FF8A3D</p>
    <section data-sequence><figure><h3>Pull</h3><svg viewBox="0 0 160 90"></svg></figure><figure><h3>Release</h3></figure></section>
    <script>
    const tell=()=>{
      const samples=document.querySelectorAll("#palette span");
      const first=samples[0];
      parent.parent.postMessage([samples.length,first?.textContent,first && getComputedStyle(first,"::before").backgroundColor,
      getComputedStyle(document.querySelector("figure"),"::after").content,document.documentElement.scrollWidth<=innerWidth].join("|"),"*");
    };
    addEventListener("DOMContentLoaded",tell);
    addEventListener("message",tell);
    </script>`;
    await using screen = await render(
      <iframe
        style={{ width }}
        title="Color samples"
        sandbox="allow-scripts"
        srcDoc={storyboardDocument(doc, "Color samples")}
      />,
    );
    const arrow = width === 375 ? '"↓"' : '"→"';
    const start = `5|#0D1430|rgb(13, 20, 48)|${arrow}|true`;
    await expect.poll(() => events[0]).toBe(start);
    const frame = screen.getByTitle("Color samples").element();
    if (!(frame instanceof HTMLIFrameElement)) throw Error("no frame");
    deliverStoryRecord(frame, { palette: ["#fff000; background:url(https://invalid.local)"] });
    await expect.poll(() => events[1]).toBe(start);
    deliverStoryRecord(frame, { palette: ["#FFD36B", "#F4EFD2"] });
    await expect.poll(() => events[2]).toBe(`2|#FFD36B|rgb(255, 211, 107)|${arrow}|true`);
  },
);

it.each([375, 1320])(
  "gives an existing sketch real gameplay and model thumbnails as pixels arrive at %i px",
  async (width) => {
    const seen: string[] = [];
    const receive = (event: MessageEvent) => {
      if (
        event.source === document.querySelector("iframe")?.contentWindow?.frames[0] &&
        typeof event.data === "string"
      )
        seen.push(event.data);
    };
    window.addEventListener("message", receive);
    using _dispose = { [Symbol.dispose]: () => window.removeEventListener("message", receive) };
    const html = `<main><h1>Castle</h1><p id="pitch">Sketch</p><svg><rect width="10" height="10" /></svg><button id="choice">Keep</button>
    <script>
      const button=document.querySelector("#choice");
      button.onclick=()=>button.textContent="Selected";
      button.click();
      document.addEventListener("load", (event)=>{
        if(!event.target.matches?.("[data-live-frames] img"))return;
        const images=[...document.querySelectorAll("[data-live-frames] img")];
        if(images.length!==2||!images.every(i=>i.naturalWidth))return;
        queueMicrotask(()=>{
          images[0].click();
          parent.parent.postMessage([document.querySelector("#pitch").textContent,button.textContent,images.map(i=>i.alt).join(","),
            images.every(i=>i.src.startsWith("data:image/")&&!i.src.includes("private-grant")),document.querySelector("dialog")?.open,
            document.documentElement.scrollWidth<=innerWidth].join("|"),"*");
        });
      },true);
      parent.parent.postMessage("ready","*");
    </script></main>`;
    await using screen = await render(
      <iframe
        title="Filmstrip"
        sandbox="allow-scripts"
        style={{ width }}
        srcDoc={storyboardDocument(html, "Story")}
      />,
    );
    await expect.poll(() => seen[0]).toBe("ready");
    const frame = screen.getByTitle("Filmstrip").element();
    if (!(frame instanceof HTMLIFrameElement)) throw Error("No frame");
    const source = document.createElement("canvas");
    const signed = source.toDataURL() + "#private-grant";
    const game = "playable-dawn-abc123/captures/01-opening.png";
    const art = "art/models/previews/hero-sparrow-preview.webp";
    const stopFrame = deliverStoryArt(frame, game, signed);
    deliverStoryRecord(frame, {
      design: {
        title: "Castle",
        genre: "Builder",
        pitch: "Defend the bridge",
        mechanics: "Build",
        objective: "Hold on",
        art: "Chalk",
        decision: "Long route",
      },
      visuals: [
        { path: game, label: "Opening" },
        { path: art, label: "Model preview" },
      ],
    });
    const stopArt = deliverStoryArt(frame, art, signed);
    using _stop = {
      [Symbol.dispose]: () => {
        stopFrame?.();
        stopArt?.();
      },
    };
    await expect
      .poll(() => seen[1])
      .toBe("Defend the bridge|Selected|Opening,Model preview|true|true|true");
  },
);
