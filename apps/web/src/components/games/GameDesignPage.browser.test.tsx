import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { deliverStoryArt, deliverStoryRecord, storyboardDocument } from "./gameStoryboardDocument";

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
