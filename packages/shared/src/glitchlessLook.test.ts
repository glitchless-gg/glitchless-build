import { describe, expect, it } from "vite-plus/test";
import { parseGameLook, validCoverHeader } from "./glitchlessLook.ts";

const theme = { canvas: "#141533", accent: "#FFBB99", scene: "stars", motion: false };
const pixels = {
  colors: ["#fcffdf", "#ccddff"],
  rows: Array.from({ length: 16 }, () => "0101010101010101"),
};
const parse = (input: unknown) => parseGameLook(JSON.stringify(input));
describe("game appearance proposals", () => {
  it("allows a bounded pixel drawing and a static theme", () => {
    expect(parse({ pixels, theme })).toEqual({ pixels, theme });
    expect(parse({ image: ".glitchless-art/cover-01.jpg" })).toEqual({
      image: ".glitchless-art/cover-01.jpg",
    });
  });
  it("keeps a world automatic unless the player pins a known landscape", () => {
    const world = { ...theme, scene: "world" };
    for (const choice of [world, { ...world, landscape: "city" }]) {
      expect(parse({ theme: choice })).toEqual({ theme: choice });
    }
    expect(parse({ theme: { ...world, landscape: "https://example.com" } })).toBeNull();
    expect(parse({ theme: { ...theme, landscape: "forest" } })).toBeNull();
  });
  it("rejects unbounded, misshapen or ambiguous responses", () => {
    for (const input of [
      { theme: { ...theme, css: "color:red" } },
      { pixels: { ...pixels, width: 9 } },
      { theme: { ...theme, accent: "url(cover.png)" } },
      { pixels: { ...pixels, rows: ["1"] } },
      { pixels: { ...pixels, rows: pixels.rows.map((v) => v + "2") } },
      { pixels: { ...pixels, colors: ["#ffffff", "transparent"] } },
      { pixels, image: ".glitchless-art/test.jpg" },
      { theme, command: "save" },
      {},
    ])
      expect(parse(input)).toBeNull();
    expect(parseGameLook(" ".repeat(10001) + "{}")).toBeNull();
  });
  it.each([
    "/tmp/file.png",
    "../file.jpeg",
    ".glitchless-art/../bad.png",
    ".glitchless-art/escape%2F.jpg",
    ".glitchless-art/a.png#b",
    ".glitchless-art/file.svg",
    "data:,x",
    "https://example.com/a.webp",
    ".glitchless-art/bad.png\n",
  ])("keeps invalid image references inert (%s)", (image) => {
    expect(parse({ image, theme })).toBeNull();
  });
  it("rejects a misleading file type or an oversized bitmap before decoding", () => {
    const header = Uint8Array.of(
      137,
      80,
      78,
      71,
      13,
      10,
      26,
      10,
      0,
      0,
      0,
      13,
      73,
      72,
      68,
      82,
      0,
      0,
      2,
      0,
      0,
      0,
      2,
      0,
    );
    expect(validCoverHeader("image/png", header)).toBe(true);
    expect(validCoverHeader("image/jpeg", header)).toBe(false);
    expect(validCoverHeader("image/png", new TextEncoder().encode("<svg></svg>"))).toBe(false);
    header[16] = 1;
    expect(validCoverHeader("image/png", header)).toBe(false);
  });
});
