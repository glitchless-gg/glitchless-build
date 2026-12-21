import {
  GAME_IDEA_COUNT,
  GAME_IDEA_LIMIT,
  GAME_STORYBOARD_IMAGES,
  type GameDesign,
  type GameStoryboardPage,
} from "@t3tools/contracts";
import { designArtPath } from "@t3tools/shared/gameDirection";

// The saved manifest can omit a bare filename if the artist put it in art/.
// Inspect inert markup only. The host must still verify every candidate.
export function storyboardWithArt(page: GameStoryboardPage) {
  if (page.images.length >= GAME_STORYBOARD_IMAGES) return page;
  const template = document.createElement("template");
  template.innerHTML = page.html;
  const images = new Set(page.images);
  for (const image of template.content.querySelectorAll("img[src]")) {
    const name = image.getAttribute("src")?.trim();
    if (!name) continue;
    const art = designArtPath(name);
    if (art && !images.has(art)) images.add(name);
    if (images.size === GAME_STORYBOARD_IMAGES) break;
  }
  return images.size === page.images.length ? page : { ...page, images: [...images] };
}

// Keep the app out of the authored page's browsing context. The trusted outer
// document sets frame-src on the *parent* of the authored document, so even a
// script navigating its own frame can't replace it with a remote site.
const restrictive =
  "default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; " +
  "script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; " +
  "worker-src 'none'; media-src 'none'; frame-src 'none'";
const head = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${restrictive}"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">`;

function attribute(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function storyboardDocument(html: string, title: string) {
  const page =
    head +
    `<style>
    :where(body){margin:0;color:#e6edf9;background:#0b1221;font:16px/1.45 system-ui;overflow-wrap:anywhere}
    :where(img,svg,canvas,video){max-width:100%}
    img[hidden]{display:none!important}
    :where(button){cursor:pointer}
    :where(*, *::before, *::after){box-sizing:border-box}
    :where(img[data-zoom]){cursor:zoom-in}
    #palette[data-swatches]{display:flex;flex-wrap:wrap;gap:.5rem}
    #palette[data-swatches]>span{display:grid;gap:.35rem;flex:1 1 5rem;min-width:0;font:600 .75rem/1.4 ui-monospace,monospace;letter-spacing:normal}
    #palette[data-swatches]>span::before{content:"";height:2.75rem;background:var(--swatch);border:1px solid #80808066;border-radius:.35rem}
    :where([data-sequence]){display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:1.5rem}
    :where([data-sequence]>figure){margin:0;position:relative;min-width:0}
    :where([data-sequence]>figure:not(:last-of-type))::after{content:"→";position:absolute;left:100%;top:45%;width:1.5rem;text-align:center;font:700 1.2rem/1 system-ui}
    @media(max-width:720px){
      :where([data-sequence]){grid-auto-flow:row}
      :where([data-sequence]>figure:not(:last-of-type))::after{content:"↓";left:calc(50% - .75rem);top:100%;line-height:1.5rem}
    }
    [data-live-frames]{display:grid;grid-column:1/-1;grid-template-columns:repeat(auto-fit,minmax(min(138px,100%),1fr));gap:.65rem;margin:1rem auto;min-width:0;max-width:100%}
    [data-live-frames]:empty{display:none}
    [data-live-frames]>div{display:flex;flex-direction:column;min-width:0;gap:.35rem}
    [data-live-frames]>[hidden]{display:none}
    [data-live-frames] img{display:block;width:100%;height:auto;aspect-ratio:16/10;object-fit:contain;background:#17203013;border-radius:.4rem;box-shadow:0 0 0 1px #80808050}
    [data-live-frames] span{font:600 .75rem/1.35 system-ui;overflow-wrap:anywhere}
    @media(max-width:440px){[data-live-frames]>div:first-child:nth-last-child(odd){grid-column:1/-1}}
    [data-compare]{position:relative;isolation:isolate;overflow:hidden;aspect-ratio:16/9;--cut:50%}
    [data-compare]>img{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover}
    [data-compare]>img:first-of-type{clip-path:inset(0 calc(100% - var(--cut)) 0 0);z-index:1}
    [data-compare]>input[type=range]{position:absolute;inset:0;cursor:ew-resize;opacity:0;width:100%;height:100%;margin:0;z-index:3}
    [data-compare]:focus-within,img[data-zoom]:focus-visible{outline:3px solid #39cca9;outline-offset:2px}
    [data-compare]::after{content:"↔";position:absolute;left:var(--cut);top:50%;transform:translate(-50%,-50%);width:32px;background:white;border-radius:50%;color:#122333;text-align:center;font:700 20px/32px system-ui;z-index:2;pointer-events:none}
    [data-compare]::before{content:"";position:absolute;top:0;bottom:0;left:var(--cut);border-left:2px solid white;z-index:2;pointer-events:none}
    dialog[data-enlarged]{max-width:96vw;max-height:96vh;background:#0b1221;color:white;cursor:zoom-out;border:0;padding:8px;border-radius:6px}
    dialog[data-enlarged]::backdrop{background:#000a}
    dialog[data-enlarged] img{display:block;object-fit:contain;max-height:80vh;width:auto}
    dialog[data-enlarged] button{float:right;background:transparent;color:inherit;border:0;font:22px/1 system-ui}
  </style><script>
    // Only upgrade the Writer's plain-text palette. Leave custom artwork and controls alone.
    let paintPalette, showFrames;
    const liveImages = new WeakMap();
    addEventListener("DOMContentLoaded", () => {
      const palette = document.querySelector("p#palette");
      if (palette && !palette.hidden && !palette.childElementCount) {
        const valid = colors => Array.isArray(colors) && colors.length > 0 && colors.length <= 5 &&
          colors.every(color => typeof color === "string" && /^#[\\da-f]{6}$/i.test(color));
        const initial = palette.textContent.trim().split(/\\s+/);
        if (valid(initial)) {
          let previous;
          paintPalette = colors => {
            if (!valid(colors) || previous === colors.join(" ")) return;
            previous = colors.join(" ");
            palette.setAttribute("data-swatches", "");
            palette.replaceChildren(...colors.map(color => {
              const sample = document.createElement("span");
              sample.style.setProperty("--swatch", color);
              sample.textContent = color;
              return sample;
            }));
          };
          paintPalette(initial);
        }
      }
      for (const pair of document.querySelectorAll("[data-compare]")) {
        const pictures = pair.querySelectorAll(":scope > img");
        if (pictures.length !== 2 || pair.querySelector("input")) continue;
        const bar = document.createElement("input");
        bar.type = "range";
        bar.setAttribute("aria-label", pictures[0].alt + " ↔ " + pictures[1].alt);
        bar.oninput = () => pair.style.setProperty("--cut", bar.value + "%");
        pair.append(bar);
      }
      function enableZoom(img) {
        if (img.closest("[data-compare],button")) return;
        img.tabIndex = 0;
        img.setAttribute("role","button");
        img.onclick = () => {
          if (!img.src.startsWith("data:image/")) return;
          const zoom = document.createElement("dialog");
          zoom.dataset.enlarged = "";
          const close = document.createElement("button");
          close.textContent = "×";
          const full = new Image();
          full.src = img.src;
          full.alt = img.alt;
          zoom.append(close, full, img.alt);
          zoom.onclick = () => zoom.close();
          zoom.onclose = () => zoom.remove();
          document.body.append(zoom);
          zoom.showModal();
        };
        img.onkeydown = event => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); img.click(); }
        };
      }
      for (const img of document.querySelectorAll("img[data-zoom]")) enableZoom(img);
      // A first sketch can predate all the playable takes. Keep its interactive
      // diagrams intact and show fresh, already-granted frames beside the pitch.
      const strip = document.createElement("div");
      strip.setAttribute("data-live-frames", "");
      let previous;
      showFrames = visuals => {
        if (!Array.isArray(visuals) || visuals.length > 10) return;
        const key = JSON.stringify(visuals);
        if (previous === key) return;
        previous = key;
        strip.replaceChildren();
        if (!visuals.length) return;
        const anchor = ["#pitch", "h1"].map(s => document.querySelector(s)).find(n=>n?.getClientRects().length);
        if (!strip.isConnected) {
          if (anchor) (anchor.closest("header") || anchor).after(strip);
          else (document.querySelector("main") || document.body).prepend(strip);
        }
        for (const item of visuals) {
          const card = document.createElement("div");
          const pic = document.createElement("img");
          const label = document.createElement("span");
          label.textContent = pic.alt = item.label;
          pic.setAttribute("data-zoom", "");
          liveImages.set(pic, item.path);
          card.hidden = true;
          pic.onload = () => { card.hidden = false; };
          card.append(pic, label);
          strip.append(card);
          enableZoom(pic);
        }
      };
    });
    // Mirror the current record in the page's named text slots. No markup,
    // script, private evidence, or capability to write back crosses this boundary.
    addEventListener("message", event => {
      const record = event.data;
      if (!event.isTrusted || event.source !== parent.parent || record?.type !== "glitchless-story-record") return;
      function fill(selector, value, limit) {
        const el = document.querySelector(selector);
        if (typeof value !== "string" || !value || value.length > limit || !el ||
            !(el instanceof HTMLElement) || !el.matches("h2,h3,p,span,div,dd,figcaption,small,li") ||
            el.querySelector("a,button,input,textarea,select,iframe,img,svg,canvas,[role=button]")) return;
        // Preserve the full sentence when the log contains its clipped extract.
        const original = el.textContent.trim();
        if (value.endsWith("…") && original.length > limit &&
            original.replace(/\\s+/g," ").slice(0,limit-1).trimEnd() + "…" === value) return;
        if (original !== value) el.textContent = value;
      }
      fill("#genre", record.genre, 80);
      fill("#pitch", record.pitch, 180);
      fill("#objective", record.goal, 180);
      fill("#mechanics", record.mechanics, 320);
      fill("#art", record.art, 240);
      fill("#quest h2", record.phase, 80);
      fill("#quest p", record.objective, 320);
      const list = document.querySelector("ul#ideas,ol#ideas");
      if (list && Array.isArray(record.ideas) && record.ideas.length <= ${GAME_IDEA_COUNT} &&
          record.ideas.every(item => typeof item === "string" && item.length <= ${GAME_IDEA_LIMIT}) &&
          !list.querySelector("a,button,input,textarea,select,iframe,img,svg,canvas,[role=button]")) {
        const previous = Array.from(list.children, child => child.textContent.trim());
        if (JSON.stringify(previous) !== JSON.stringify(record.ideas)) {
          list.replaceChildren(...record.ideas.map(item => {
            const li = document.createElement("li");
            li.textContent = item;
            return li;
          }));
        }
      }
      fill("#progress", record.progress, 160);
      fill("#decision", record.decision, 240);
      paintPalette?.(record.palette);
      showFrames?.(record.visuals);
    });
    // Authored controls can switch the frame or replace its image node.
    // Resolve only pixels already delivered to this document. Never ask
    // the host for a path or trust a path stored in an element's dataset.
    (() => {
      const pixels = new Map();
      const applied = new WeakMap();
      function hydrate(image) {
        if (!(image instanceof HTMLImageElement)) return;
        const src = image.getAttribute("src")?.trim();
        const previous = applied.get(image);
        const path = liveImages.get(image) ?? (previous && previous.data === src ? previous.path : src);
        const data = pixels.get(path) ?? (path && !path.includes("/") ? pixels.get("art/" + path) : undefined);
        if (!data) {
          applied.delete(image);
          return;
        }
        if (src === data) return;
        applied.set(image, { path, data });
        image.src = data;
      }
      new MutationObserver(records => {
        if (!pixels.size) return;
        for (const record of records) {
          if (record.type === "attributes") hydrate(record.target);
          for (const node of record.addedNodes) {
            if (!(node instanceof Element)) continue;
            hydrate(node);
            node.querySelectorAll("img").forEach(hydrate);
          }
        }
      }).observe(document, { subtree:true, childList:true, attributes:true, attributeFilter:["src"] });
      addEventListener("message", event => {
        const item = event.data;
        if (!event.isTrusted || event.source !== parent.parent ||
            item?.type !== "glitchless-story-art" || typeof item.path !== "string" ||
            typeof item.data !== "string" || !item.data.startsWith("data:image/")) return;
        pixels.set(item.path, item.data);
        for (const image of document.images) hydrate(image);
      });
    })();
  </script>` +
    html;
  return (
    head +
    `<style>html,body,iframe{display:block;width:100%;height:100%;margin:0;border:0}body{overflow:hidden}</style>
    <iframe title="${attribute(title)}" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${attribute(page)}"></iframe>`
  );
}

export type StoryRecord = {
  ideas?: readonly string[] | undefined;
  design?: GameDesign | undefined;
  visuals?: readonly { path: string; label: string }[];
  phase?: string | undefined;
  objective?: string | undefined;
  progress?: string | undefined;
  decision?: string | undefined;
  palette?: readonly string[] | undefined;
};

export function deliverStoryRecord(
  frame: HTMLIFrameElement,
  { phase, objective, ideas, progress, decision, palette, design, visuals }: StoryRecord,
) {
  frame.contentWindow?.frames[0]?.postMessage(
    {
      type: "glitchless-story-record",
      genre: design?.genre,
      pitch: design?.pitch,
      goal: design?.objective,
      mechanics: design?.mechanics,
      art: design?.art,
      visuals,
      phase,
      objective,
      ideas,
      progress,
      decision,
      ...(palette?.length && palette.length <= 5 && palette.every((c) => /^#[\da-f]{6}$/i.test(c))
        ? { palette }
        : {}),
    },
    "*",
  );
}

export function deliverStoryArt(frame: HTMLIFrameElement, path: string, url: string) {
  const target = frame.contentWindow?.frames[0];
  if (!target) return;
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.referrerPolicy = "no-referrer";
  image.onload = () => {
    if (target !== frame.contentWindow?.frames[0]) return;
    try {
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 1440 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      target.postMessage(
        { type: "glitchless-story-art", path, data: canvas.toDataURL("image/webp", 0.9) },
        "*",
      );
    } catch {
      // The authored fallback stays visible if the browser disallows a pixel read.
    }
  };
  image.src = url;
  return () => {
    image.onload = null;
  };
}
