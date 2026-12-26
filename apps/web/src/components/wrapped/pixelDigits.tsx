const GLYPHS = {
  "0": "01110 11011 11011 11011 11011 11011 01110",
  "1": "00110 01110 00110 00110 00110 00110 01111",
  "2": "11110 00011 00011 01110 11000 11000 11111",
  "3": "11110 00011 00011 01110 00011 00011 11110",
  "4": "11011 11011 11011 11111 00011 00011 00011",
  "5": "11111 11000 11110 00011 00011 11011 01110",
  "6": "01110 11000 11110 11011 11011 11011 01110",
  "7": "11111 00011 00011 00110 00110 01100 01100",
  "8": "01110 11011 11011 01110 11011 11011 01110",
  "9": "01110 11011 11011 01111 00011 00011 01110",
  ":": "0 0 1 0 1 0 0",
} as const;

const ROWS = 7;

export interface PixelDigits {
  readonly width: number;
  readonly height: number;
  /** Cells to fill, `faint` for the zeros in front of a score. */
  readonly cells: ReadonlyArray<{
    readonly x: number;
    readonly y: number;
    readonly faint: boolean;
  }>;
}

/** An arcade score: a number, or a clock such as "05:47", as cells of a grid. */
export function pixelDigits(value: number | string, least = 4): PixelDigits {
  const digits = String(value).padStart(least, "0");
  const lead = digits.length - String(value).length;
  const cells: Array<PixelDigits["cells"][number]> = [];
  let left = 0;
  for (const [index, digit] of Array.from(digits).entries()) {
    const rows = GLYPHS[digit as keyof typeof GLYPHS].split(" ");
    for (const [y, row] of rows.entries()) {
      for (const [x, lit] of Array.from(row).entries()) {
        if (lit === "1") cells.push({ x: left + x, y, faint: index < lead });
      }
    }
    left += rows[0]!.length + 1;
  }
  return { width: left - 1, height: ROWS, cells };
}

const pathOf = (cells: PixelDigits["cells"]) =>
  cells.map(({ x, y }) => `M${x} ${y}h1v1h-1z`).join("");

/** `label` is what a screen reader says instead of the drawing. */
export function PixelScore({
  value,
  label,
  least,
}: {
  readonly value: number | string;
  readonly label: string;
  readonly least?: number;
}) {
  const { width, height, cells } = pixelDigits(value, least);
  return (
    <svg
      data-wr="score"
      viewBox={`0 0 ${width} ${height}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label}
    >
      <path d={pathOf(cells.filter(({ faint }) => faint))} opacity="0.16" />
      <path d={pathOf(cells.filter(({ faint }) => !faint))} />
    </svg>
  );
}
