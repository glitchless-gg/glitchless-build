import type { WrappedReport } from "@t3tools/shared/wrappedReport";

import { coverTiles, type Cover } from "../games/coverStore";
import { pixelDigits } from "./pixelDigits";

export type CardLayout = "landscape" | "portrait";
export type CardFrame = "dark" | "light";

export interface CardCopy {
  readonly labels: Readonly<Record<ScoreId, string>>;
  readonly makerTitle: string | undefined;
  readonly caption: string;
  readonly gameLabel: string;
}

const SCORES = {
  games: (report) => report.games?.count,
  days: (report) => report.activeDays,
  playtests: (report) => report.playtests?.plays,
  notes: (report) => report.feedback?.notes,
  quests: (report) => report.quests?.done,
  tasks: (report) => report.crew?.tasks,
  agents: (report) => report.busiest?.agents,
} as const satisfies Record<string, (report: WrappedReport) => number | undefined>;

export type ScoreId = keyof typeof SCORES;

export interface CardContent {
  readonly name: string;
  readonly headline: string;
  readonly game: { readonly label: string; readonly title: string } | null;
  readonly cover: Cover | null;
  readonly scores: ReadonlyArray<{ readonly label: string; readonly value: number }>;
}

/** The game a card can show: only a name its design gave it, never a project's folder name. */
export const shareableGame = (report: WrappedReport) =>
  report.topGame?.shareTitle === undefined ? undefined : report.topGame;

/**
 * Everything on the picture people post. It has counts and no project, computer or prompt; the
 * game's name and cover are in it only when `shared` is given.
 */
export function shareCardContent(
  report: WrappedReport,
  copy: CardCopy,
  shared: { readonly cover: Cover | null } | null,
): CardContent {
  const title = shared === null ? undefined : shareableGame(report)?.shareTitle;
  return {
    name: `Glitchless Wrapped ${report.year}`,
    headline: copy.makerTitle ?? copy.caption,
    game: title === undefined ? null : { label: copy.gameLabel, title },
    cover: title === undefined ? null : shared!.cover,
    scores: (Object.keys(SCORES) as ScoreId[]).flatMap((id) => {
      const value = SCORES[id](report);
      return value ? [{ label: copy.labels[id], value }] : [];
    }),
  };
}

export const CARD_SIZE = {
  landscape: { width: 1920, height: 1080 },
  portrait: { width: 1080, height: 1920 },
} as const;

const FACE = '"Outfit Variable", ui-sans-serif, system-ui, sans-serif';
const font = (size: number, weight: number) => `${weight} ${size}px ${FACE}`;

function loadImage(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = src;
  return image.decode().then(() => image);
}

/** Breaks between words, or inside a word that is wider than the line. */
function wrap(context: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/(?<=\s)/u)) {
    if (context.measureText((line + word).trimEnd()).width <= width) {
      line += word;
      continue;
    }
    if (line) lines.push(line.trimEnd());
    line = "";
    for (const letter of word) {
      if (line && context.measureText(line + letter).width > width) {
        lines.push(line);
        line = "";
      }
      line += letter;
    }
  }
  if (line) lines.push(line.trimEnd());
  return lines;
}

/** Writes at the largest size that fits the lines, and shortens what never fits. */
function writeFitted(
  context: CanvasRenderingContext2D,
  text: string,
  box: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly lines: number;
    readonly size: number;
    readonly least: number;
    /** Centers the lines in this height. */
    readonly height?: number;
  },
): number {
  let { size } = box;
  let lines: string[] = [];
  for (; ; size -= 4) {
    context.font = font(size, 700);
    lines = wrap(context, text, box.width);
    const splitsWord = text
      .split(/\s+/u)
      .some((word) => context.measureText(word).width > box.width);
    if (size <= box.least || (lines.length <= box.lines && !splitsWord)) break;
  }
  if (lines.length > box.lines) {
    lines = lines.slice(0, box.lines);
    let last = lines.at(-1)!;
    while (last && context.measureText(`${last}…`).width > box.width) last = last.slice(0, -1);
    lines[lines.length - 1] = `${last.trimEnd()}…`;
  }
  const height = size * 1.04 * lines.length;
  const top = box.height === undefined ? box.y : box.y + (box.height - height) / 2;
  for (const [index, line] of lines.entries()) {
    context.fillText(line, box.x, top + size * 0.84 + index * size * 1.04);
  }
  return height;
}

function drawArt(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  cover: Cover | null,
  box: { x: number; y: number; width: number; height: number },
) {
  const tile = coverTiles.findIndex((name) => name === cover);
  // Without a cover this is the studio picture, whose left half is empty wall.
  const source =
    cover === null
      ? { x: 1040, y: 0, width: 760, height: 724 }
      : tile >= 0
        ? { x: (tile % 3) * 512, y: Math.floor(tile / 3) * 512, width: 512, height: 512 }
        : { x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight };
  const scale = Math.max(box.width / source.width, box.height / source.height);
  const width = box.width / scale;
  const height = box.height / scale;
  context.imageSmoothingEnabled = cover !== null && tile < 0;
  context.drawImage(
    image,
    source.x + (source.width - width) / 2,
    source.y + (source.height - height) / 2,
    width,
    height,
    box.x,
    box.y,
    box.width,
    box.height,
  );
}

/** Draws the card. The preview on the page is this canvas, so it is exactly what gets saved. */
export async function drawShareCard(
  canvas: HTMLCanvasElement,
  content: CardContent,
  layout: CardLayout,
  frame: CardFrame,
): Promise<void> {
  const text = [content.name, content.headline, content.game?.title ?? ""].join("");
  const [art, mark] = await Promise.all([
    loadImage(
      content.cover === null
        ? "/glitchless/studio.webp"
        : content.cover.startsWith("data:")
          ? content.cover
          : "/glitchless/covers.webp",
    ),
    loadImage("/glitchless/mark.svg"),
    document.fonts.load(font(40, 700), text),
    document.fonts.load(font(40, 500), text),
  ]);
  const { width, height } = CARD_SIZE[layout];
  const isLandscape = layout === "landscape";
  const colors =
    frame === "dark"
      ? { paper: "#0b1427", ink: "#f6f8fc", dim: "#a9b6d0", score: "#2ee6a6", rule: "#22304f" }
      : { paper: "#f6f8fc", ink: "#14213d", dim: "#4c5b7a", score: "#0a7256", rule: "#d5deee" };

  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("2D canvas is unavailable");
  context.textBaseline = "alphabetic";
  context.fillStyle = colors.paper;
  context.fillRect(0, 0, width, height);

  const picture = isLandscape
    ? { x: 0, y: 0, width: 800, height: 740 }
    : { x: 0, y: 0, width: 1080, height: 720 };
  drawArt(context, art, content.cover, picture);

  const plate = isLandscape
    ? { x: 0, y: 740, width: 800, height: 340 }
    : { x: 0, y: 720, width: 1080, height: 300 };
  context.fillStyle = "#2ee6a6";
  context.fillRect(plate.x, plate.y, plate.width, plate.height);
  context.fillStyle = "#07231c";
  const inset = 56;
  const wide = plate.width - inset * 2;
  if (content.game === null) {
    writeFitted(context, content.headline, {
      x: inset,
      y: plate.y,
      height: plate.height,
      width: wide,
      lines: 2,
      size: 112,
      least: 56,
    });
  } else {
    const used = writeFitted(context, content.headline, {
      x: inset,
      y: plate.y + 50,
      width: wide,
      lines: 1,
      size: 84,
      least: 44,
    });
    const top = plate.y + 50 + used + 26;
    context.font = font(30, 500);
    context.fillText(content.game.label, inset, top + 24);
    writeFitted(context, content.game.title, {
      x: inset,
      y: top + 46,
      width: wide,
      lines: plate.y + plate.height - top > 170 ? 2 : 1,
      size: 52,
      least: 40,
    });
  }

  const table = isLandscape
    ? { x: 880, y: 74, width: 968, bottom: 1010 }
    : { x: 64, y: 1078, width: 952, bottom: 1858 };
  context.drawImage(mark, table.x, table.y, 76, 76);
  context.fillStyle = colors.ink;
  context.font = font(46, 700);
  context.fillText(content.name, table.x + 98, table.y + 54);
  context.fillStyle = colors.dim;
  context.font = font(30, 500);
  context.textAlign = "right";
  context.fillText("glitchless.gg", table.x + table.width, table.y + 52);
  context.textAlign = "left";

  const top = table.y + 76 + 38;
  const row = Math.min(
    isLandscape ? 150 : 118,
    (table.bottom - top) / Math.max(1, content.scores.length),
  );
  const dot = Math.floor((row * 0.5) / 7);
  const digits = Math.max(4, ...content.scores.map(({ value }) => String(value).length));
  for (const [index, { label, value }] of content.scores.entries()) {
    const y = top + index * row;
    context.fillStyle = colors.rule;
    context.fillRect(table.x, y, table.width, 3);
    const score = pixelDigits(value, digits);
    const left = table.x + table.width - score.width * dot;
    const middle = y + row / 2;
    for (const cell of score.cells) {
      context.globalAlpha = cell.faint ? 0.16 : 1;
      context.fillStyle = colors.score;
      context.fillRect(
        left + cell.x * dot,
        Math.round(middle - (score.height * dot) / 2) + cell.y * dot,
        dot,
        dot,
      );
    }
    context.globalAlpha = 1;
    const room = left - table.x - 32;
    let size = Math.min(54, Math.round(row * 0.36));
    for (; size > 24; size -= 2) {
      context.font = font(size, 500);
      if (context.measureText(label).width <= room) break;
    }
    context.fillStyle = colors.ink;
    context.fillText(label, table.x, middle + size * 0.34, room);
  }
}

export const shareCardFilename = (year: number) => `glitchless-wrapped-${year}.png`;

export const canvasPng = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("PNG encoding failed"))),
      "image/png",
    );
  });
