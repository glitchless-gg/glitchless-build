import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { designCoverPaths, readCover, renderPixels, saveCover, saveLook } from "./coverStore";
import { GameCover } from "./GameCover";

it("keeps fallback shots in order for workspace verification when a cover goes missing", () => {
  const paths = designCoverPaths({
    revision: 1,
    current: "Moon racer",
    storyboard: {
      html: "<main>Race</main>",
      images: ["art/old.png", "art/title.png", "art/title.png"],
    },
    design: {
      title: "Moon racer",
      genre: "Racing",
      pitch: "Drive",
      objective: "Win",
      mechanics: "Boost",
      art: "Two tone",
      decision: "Race at night",
      cover: "art/missing.png",
      beats: [{ label: "Finish", detail: "Win", image: "art/finish.png" }],
    },
  });
  expect(paths).toEqual(["art/missing.png", "art/old.png", "art/title.png", "art/finish.png"]);
  expect(designCoverPaths(undefined)).toEqual([]);
});

it.each(["png", "webp"] as const)("saves and reopens a %s canvas thumbnail", async (format) => {
  const encode = HTMLCanvasElement.prototype.toDataURL;
  const game = { environmentId: EnvironmentId.make("local"), workspaceRoot: "/test/" + format };
  // Exercise the browser fallback with a real PNG, including upload and reload.
  const encoder = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (
    this: HTMLCanvasElement,
    type,
    quality,
  ) {
    return encode.call(this, format === "png" ? "image/png" : type, quality);
  });
  try {
    const rows = Array.from({ length: 16 }, () => "01".repeat(8));
    const pix = renderPixels({ colors: ["#122544", "#22dd99"], rows });
    expect(pix).toMatch(new RegExp("^data:image/" + format + ";base64,"));
    if (!pix) throw Error("Expected a thumbnail");
    const input = await (await fetch(pix)).blob();
    const upload = await readCover(new File([input], "cover." + format, { type: input.type }));
    expect(upload).toMatch(new RegExp("^data:image/" + format + ";base64,"));
    await saveCover([game], upload);
    await using screen = await render(<GameCover game={game} />);
    await expect.poll(() => screen.container.querySelector("img")?.src).toBe(upload);
    await saveLook([game], { automatic: pix });
    await expect.poll(() => screen.container.querySelector("img")?.src).toBe(upload);
    await saveCover([game], null);
    await expect.poll(() => screen.container.querySelector("img")?.src).toBe(pix);
  } finally {
    encoder.mockRestore();
    await saveLook([game], { automatic: null, cover: null });
  }
});
