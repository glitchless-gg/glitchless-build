import type { GameDesign } from "@t3tools/contracts";
import type { Landscape } from "@t3tools/shared/glitchlessLook";

// Designs without a composed backdrop still get a setting immediately.
export function worldSetting(title: string, design?: GameDesign) {
  const setting = [design?.art, design?.genre, design?.pitch, design?.title ?? title].join(" ");
  if (
    /\b(?:hell\w*|inferno|volcan\w*|lava|magma|demon\w*|underworld|fiery|forge|dungeon\w*)\b|地獄|地狱|火山|용암/iu.test(
      setting,
    )
  )
    return "volcano";
  if (
    /\b(?:forest\w*|grove|pond\w*|lilypad\w*|jungle|swamp|woods|garden\w*|frog\w*|mushroom\w*|meadow|woodland|farm\w*)\b|森林|森の|숲/iu.test(
      setting,
    )
  )
    return "forest";
  if (
    /\b(?:city|cities|urban|train\w*|neon|rooftop\w*|cyber\w*|skyscraper\w*|subway|rail\w*|arcade|racing|street\w*|metro|sci-fi|boxing)\b|都市|城市|列車|도시/iu.test(
      setting,
    )
  )
    return "city";
  return null;
}

const colors = {
  forest: [
    "#141934",
    "#403e79",
    "#ff968b",
    "#fdcd9f",
    "#483d73",
    "#29335c",
    "#142c46",
    "#24526a",
    "#6ed6ab",
    "#f8de91",
  ],
  city: [
    "#121333",
    "#473686",
    "#de598a",
    "#febb7b",
    "#573462",
    "#34275d",
    "#182044",
    "#313564",
    "#ff82b4",
    "#6ae1fa",
  ],
  volcano: [
    "#221631",
    "#5b274d",
    "#ef504b",
    "#ffc476",
    "#6c2b51",
    "#431f44",
    "#241933",
    "#55304d",
    "#ff7043",
    "#ffe67e",
  ],
} as const;

// Blend swatches into the scene instead of substituting them directly.
// Even a very bright game palette needs a dark silhouette behind chat.
function mixColor(base: string, swatch: string | undefined, portion: number) {
  if (!swatch || !/^#[0-9a-f]{6}$/i.test(swatch)) return base;
  const channel = (color: string, i: number) => Number.parseInt(color.slice(i, i + 2), 16);
  return (
    "#" +
    [1, 3, 5]
      .map((i) =>
        Math.round(channel(base, i) * (1 - portion) + channel(swatch, i) * portion)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

export function landscapeSeed(id: string) {
  let n = 42;
  for (const letter of id) n = (Math.imul(n, 31) + letter.charCodeAt(0)) >>> 0;
  return n;
}

// Paint only on resize or a change of landscape or lead state. A logical pixel
// spans several screen pixels; motion uses independent CSS sprite layers.
export function paintLandscape(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  landscape: Landscape,
  seed: number,
  light: string,
  lit: boolean,
  design?: Pick<GameDesign, "palette" | "backdrop">,
) {
  if (width < 2 || height < 2) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const unit = Math.max(1, height / 280, width / 840);
  const w = (canvas.width = Math.round(width / unit));
  const h = (canvas.height = Math.round(height / unit));
  const horizon = Math.floor(h * 0.57);
  const pier = Math.round(h * 0.82);
  const [night, baseSky, baseDawn, sun, far, baseMid, dark, stone, baseEdge, glow] =
    colors[landscape];
  const palette = design?.palette;
  const sky = mixColor(baseSky, palette?.[0], 0.32);
  const dawn = mixColor(baseDawn, palette?.[1] ?? palette?.[0], 0.55);
  const mid = mixColor(baseMid, palette?.[2], 0.18);
  const edge = mixColor(baseEdge, palette?.[3] ?? palette?.[0], 0.55);
  const city = landscape === "city",
    fire = landscape === "volcano";
  let n = seed;
  const random = (max: number) => {
    n = (Math.imul(1664525, n) + 1013904223) >>> 0;
    return Math.floor((n / 4294967296) * max);
  };
  const rect = (x: number, y: number, dx: number, dy: number, paint: string) => {
    ctx.fillStyle = paint;
    ctx.fillRect(Math.floor(x), Math.floor(y), Math.floor(dx), Math.floor(dy));
  };
  const oval = (x: number, y: number, r: number, ry: number, paint: string) => {
    for (let i = -ry; i <= ry; i++) {
      const dx = Math.floor(r * Math.sqrt(1 - (i / ry) ** 2));
      rect(x - dx, y + i, dx * 2 + 1, 1, paint);
    }
  };
  const halo = (x: number, y: number, r: number, tint: string) => {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
    gradient.addColorStop(0, tint + "9a");
    gradient.addColorStop(1, tint + "00");
    ctx.fillStyle = gradient;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const lamp = (x: number, y: number, tint: string) => {
    rect(x - 2, y - 2, 5, 6, dark);
    rect(x - 3, y - 2, 7, 1, edge);
    rect(x - 1, y - 1, 3, 4, lit ? tint : stone);
    if (lit) {
      halo(x, y, 12, tint);
      rect(x, y, 1, 2, "#fffada");
    }
  };
  const gradient = ctx.createLinearGradient(0, 0, 0, horizon);
  for (const [i, c] of [night, sky, dawn, sun].entries())
    gradient.addColorStop([0, 0.47, 0.84, 1][i] ?? 1, c);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, horizon);
  for (let i = 0; i < w / 2; i++) {
    const x = random(w),
      y = random(Math.floor(horizon * 0.63));
    rect(x, y, 1, 1, random(3) ? "#fff9ed89" : "#fffcdf");
    if (!random(12)) {
      rect(x - 1, y, 3, 1, "#fcdeb5a8");
      rect(x, y - 2, 1, 5, "#fcdeb589");
    }
  }
  const moonX = w - Math.min(Math.round(w * 0.18), 21 + random(24)),
    moonY = Math.round(horizon * 0.46);
  const radius = Math.max(7, Math.min(Math.floor(h * 0.087), 18));
  halo(moonX, moonY, radius * 3, sun);
  oval(moonX, moonY, radius, radius, fire ? "#ff9b70" : "#ffe0ad");
  oval(moonX, moonY - 2, radius - 2, radius - 2, fire ? "#ffcc7d" : "#fff1c9");
  const skyArt = design?.backdrop?.sky;
  if (skyArt === "crescent") {
    oval(moonX + Math.floor(radius * 0.43), moonY - 3, radius - 1, radius - 1, sky);
  } else if (skyArt === "eclipse") {
    oval(moonX, moonY, radius - 2, radius - 2, night);
    rect(moonX - radius + 1, moonY, 3, 1, "#fff9eb");
    halo(moonX - radius, moonY, 7, sun);
  } else if (skyArt === "rings") {
    for (let dx = -radius * 2; dx <= radius * 2; dx++) {
      const dy = Math.round(radius * 0.34 * Math.sqrt(1 - (dx / (radius * 2)) ** 2));
      const y = moonY - Math.round(dx * 0.26);
      if (Math.abs(dx) > radius) rect(moonX + dx, y - dy, 1, 2, edge);
      rect(moonX + dx, y + dy, 1, 3, edge);
      rect(moonX + dx, y + dy, 1, 1, sun);
    }
  } else {
    for (let i = 2; i < radius; i += 3) rect(moonX - radius, moonY + i, radius * 2, 1, sky + "68");
  }
  for (let i = 0; i < w / 11; i++) {
    const x = random(w),
      y = Math.floor(horizon * 0.35) + random(Math.floor(horizon * 0.52));
    const tint = random(2) ? far + "80" : dawn + "62";
    rect(x - 10, y + 1, 16 + random(41), 1, tint);
    for (let j = 0; j < 5; j++) rect(x + random(16), y - j, random(24) + 2, 1, tint);
  }
  const pine = (x: number, y: number, size: number, paint: string) => {
    rect(x - 1, y - size, 2, size, paint);
    for (let i = 0; i < size - 2; i += 2) {
      const dx = Math.floor(i * 0.24 + random(3) - (i % 5) * 0.4);
      rect(x - dx, y - size + i, dx * 2 + 1, 2, paint);
    }
  };
  // Layered silhouettes, with the tallest peaks away from the conversation.
  for (const [layer, paint] of [far, mid, dark].entries()) {
    const shift = random(500);
    for (let x = 0; x < w; x++) {
      const ridge =
        Math.abs(Math.sin((x + shift) / 31)) * 0.7 + Math.abs(Math.sin((x + shift) / 11)) * 0.25;
      const y = horizon - Math.round((3 - layer) * h * (0.026 + 0.04 * ridge)) - random(2);
      rect(x, y, 1, horizon - y, paint);
      if (!city && !fire && !random(5)) pine(x, y + 4, 7 + random(13), paint);
    }
    if (city)
      for (let x = -3; x < w;) {
        const width = 7 + random(16);
        const roof = horizon - Math.round(h * (0.11 + random(26 - layer * 6) / 100));
        rect(x, roof, width, horizon - roof, paint);
        rect(x + 2, roof - 3, width - 5, 4, paint);
        rect(x + 2, roof - 8, 1, 8, paint);
        rect(x + 2, roof - 9, 1, 1, edge);
        rect(x + width - 2, roof + 1, 2, horizon - roof - 1, night + "77");
        for (let y = roof + 3; y < horizon - 2; y += 4)
          for (let j = 2; j < width - 2; j += 4)
            if (!random(3)) rect(x + j, y, 2, 2, (random(2) ? glow : edge) + (lit ? "b4" : "52"));
        if (!random(4)) rect(x + 1, roof, 1, 13, glow);
        x += width + random(5);
      }
    if (fire && layer === 0) {
      const summit = Math.floor(horizon * 0.55),
        cone = 31 + random(15);
      for (let y = summit; y < horizon; y++) {
        const offset = y - summit;
        const dx = 9 + Math.floor(offset * 0.78) + random(2);
        rect(cone - dx, y, 2 * dx, 1, mid);
        rect(cone - dx, y, dx, 1, dark);
        for (const f of [-0.63, -0.2, 0.38, 0.62]) {
          const x = cone + dx * f + Math.sin(offset * 0.4 + f * 7) * 2;
          rect(x, y, 3, 1, edge);
          rect(x, y, 1, 1, glow);
        }
      }
      halo(cone, summit, 24, edge);
      rect(cone - 9, summit, 19, 2, glow);
      for (let i = 0; i < 34; i++)
        rect(cone + random(24) - 12, summit - random(23), 1, 1, random(2) ? glow : edge);
    }
  }
  // Hang the game's insignia over the water so it reflects with the skyline.
  const emblem = design?.backdrop?.emblem;
  if (emblem && w > 70 && h > 80) {
    const size = h >= 180 ? 2 : 1;
    const x = Math.min(33, Math.floor(w * 0.12));
    const y = horizon - size * 23;
    rect(x - 3, y - 4, 2, horizon - y + 4, night);
    rect(x - 5, y - 3, 8 * size + 10, 2, night);
    rect(x, y, 8 * size + 2, 8 * size + 3, edge);
    rect(x + 1, y + 1, 8 * size, 8 * size + 1, mid);
    for (const [row, line] of emblem.split("/").entries()) {
      for (const [col, dot] of Array.from(line).entries()) {
        if (dot === ".") continue;
        const paint = dot === "1" ? night : dot === "2" ? light : "#fff5cd";
        rect(x + 1 + col * size, y + 1 + row * size, size, size, paint);
      }
    }
    if (lit) halo(x + 4 * size, y + 4 * size, 9 * size, light);
  }
  // Broken silhouettes in the water, with a line of reflected moonlight.
  ctx.imageSmoothingEnabled = false;
  for (let y = horizon; y < h; y++) {
    const d = y - horizon;
    const offset = random(6) - 3;
    rect(0, y, w, 1, night);
    ctx.drawImage(canvas, 0, Math.max(0, horizon - d - 1), w, 1, offset, y, w, 1);
    rect(0, y, w, 1, (fire ? mid : night) + "91");
    for (let i = 0; i < w / 34; i++)
      rect(random(w), y, random(13) + 1, 1, (fire ? edge : sky) + "76");
    rect(moonX - random(11), y, random(24), 1, sun + "5d");
  }
  if (city || fire) {
    const track = horizon - 12;
    rect(0, track, w, 5, dark);
    rect(0, track, w, 1, edge);
    for (let x = 0; x < w; x += 36) {
      rect(x, track + 4, 6, 17, dark);
      rect(x - 3, track + 3, 12, 4, dark);
      rect(x, track - 4, 1, 4, stone);
      if (lit) rect(x, track - 4, 2, 1, glow);
    }
    rect(0, track - 3, w, 1, stone);
  }
  for (const side of [0, 1]) {
    // Mirror only the foreground geometry, keeping the world asymmetric.
    ctx.save();
    if (side) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    const rim = Math.min(w * 0.35, 95 + random(40));
    if (!city && !fire) {
      for (let x = 0; x < rim; x += 6)
        pine(x, pier + 3, Math.floor((rim - x) * 0.55) + random(32) + 11, mid);
      for (let x = 0; x < rim; x += 9)
        pine(x, pier + 7, Math.floor((rim - x) * 0.52) + random(19), dark);
    }
    const end = Math.ceil(w * 0.48);
    for (let x = 0; x < end; x += 15) {
      rect(x, pier, 14, 6, stone);
      rect(x, pier, 14, 1, edge);
      rect(x + random(8), pier + 2, 5, 1, mid);
      if (x % 45 === 0) {
        rect(x, pier + 6, 5, h - pier, dark);
        rect(x - 2, pier + 6, 9, 4, dark);
      }
    }
    rect(0, pier + 5, end, 3, dark);
    rect(0, pier + 7, end, 1, mid);
    const post = Math.min(16, Math.floor(w * 0.05));
    rect(post, pier - 38, 2, 38, night);
    rect(post - 1, pier - 4, 4, 4, dark);
    rect(post - 2, pier - 37, 11, 2, night);
    rect(post + 6, pier - 35, 1, 5, night);
    lamp(post + 6, pier - 31, light);
    for (let x = 0; x < rim; x += 3) {
      const y = h - 4 - Math.floor(22 * (1 - x / rim)) - random(7);
      rect(x, y, 4, h - y, dark);
      rect(x, y, 3, 1, stone);
      if (!random(2)) rect(x + 1, y - 2, 1, 2, edge);
      if (!random(7)) rect(x, y - 3, 2, 2, glow);
    }
    if (!city)
      for (let i = 0; i < 6; i++) {
        const x = 5 + random(Math.floor(rim * 0.8)),
          y = h - 12 - random(13);
        if (fire) {
          const r = 3 + random(5);
          for (let j = 0; j < r; j++) {
            rect(x - j, y - r * 2 + j * 2, j * 2 + 1, 2, edge);
            rect(x, y - r * 2 + j * 2, j + 1, 2, glow);
          }
          rect(x - r, y, r * 2, r, mid);
        } else {
          const r = 4 + random(7);
          rect(x - 1, y - 5, 3, 14, stone);
          oval(x, y, r, 2, dark);
          oval(x, y - 2, r, r - 3, i % 2 ? edge : dawn);
          rect(x - 2, y - r + 1, 3, 2, sun);
          rect(x + 3, y - 2, 2, 1, sun);
          halo(x, y - 2, r + 3, i % 2 ? edge : dawn);
        }
      }
    ctx.restore();
  }
}
