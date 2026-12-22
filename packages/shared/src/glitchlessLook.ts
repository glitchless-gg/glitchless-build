import { readImageDimensions } from "./imageDimensions.ts";
export const scenes = ["plain", "stars", "rain", "aurora", "sunset", "cover", "world"] as const;
export const landscapes = ["forest", "city", "volcano"] as const;
export type Landscape = (typeof landscapes)[number];
export type Backdrop = (typeof scenes)[number];
export type GameTheme = {
  readonly canvas: string;
  readonly accent: string;
  readonly scene: Backdrop;
  readonly landscape?: Landscape;
  readonly motion: boolean;
};
export type PixelCover = { readonly colors: readonly string[]; readonly rows: readonly string[] };
export type GameLook = {
  readonly theme?: GameTheme;
  readonly image?: string;
  readonly pixels?: PixelCover;
};

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const color = (value: unknown): value is string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/iu.test(value);

export function gameTheme(value: unknown): GameTheme | null {
  if (!record(value) || !color(value.canvas) || !color(value.accent)) return null;
  if (
    Object.keys(value).some(
      (key) => !["canvas", "accent", "scene", "motion", "landscape"].includes(key),
    )
  )
    return null;
  const scene = scenes.find((v) => v === value.scene);
  if (!scene || (value.motion !== undefined && typeof value.motion !== "boolean")) return null;
  const landscape = landscapes.find((v) => v === value.landscape);
  if (value.landscape !== undefined && (!landscape || scene !== "world")) return null;
  return {
    canvas: value.canvas,
    accent: value.accent,
    scene,
    motion: value.motion !== false,
    ...(landscape && { landscape }),
  };
}

function pixelCover(value: unknown): PixelCover | null {
  if (!record(value)) return null;
  if (Object.keys(value).some((key) => !["colors", "rows"].includes(key))) return null;
  const { colors, rows } = value;
  if (!Array.isArray(colors) || colors.length < 2 || colors.length > 16 || !colors.every(color))
    return null;
  if (
    !Array.isArray(rows) ||
    rows.length < 8 ||
    rows.length > 64 ||
    !rows.every(
      (row): row is string =>
        typeof row === "string" &&
        row.length === rows.length &&
        /^[0-9a-f]+$/iu.test(row) &&
        [...row].every((c) => Number.parseInt(c, 16) < colors.length),
    )
  )
    return null;
  return { colors, rows };
}

export function isGameCoverPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\.glitchless-art\/[a-z0-9][a-z0-9_-]{0,70}\.(?:png|jpg|jpeg|webp)$/i.test(value)
  );
}

export const MAX_COVER_BYTES = 12 * 1024 * 1024;
export function validCoverHeader(mime: string, bytes: Uint8Array): boolean {
  const matches = (start: number, ...sequence: number[]) =>
    sequence.every((n, i) => bytes[start + i] === n);
  if (
    !(mime === "image/png" && matches(0, 137, 80, 78, 71, 13, 10, 26, 10)) &&
    !(mime === "image/jpeg" && matches(0, 255, 216, 255)) &&
    !(mime === "image/webp" && matches(0, 82, 73, 70, 70) && matches(8, 87, 69, 66, 80))
  )
    return false;
  const dimensions = readImageDimensions(bytes);
  return !!dimensions && dimensions.width * dimensions.height <= 48_000_000;
}

// Only data, never markup, URLs, general filesystem paths, CSS or shader code.
export function parseGameLook(text: string): GameLook | null {
  if (text.length > 10_000) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!record(raw) || Object.keys(raw).some((key) => !["theme", "pixels", "image"].includes(key)))
    return null;
  const theme = gameTheme(raw.theme);
  const pixels = pixelCover(raw.pixels);
  if ((raw.theme !== undefined && !theme) || (raw.pixels !== undefined && !pixels)) return null;
  if (raw.image !== undefined && (pixels || !isGameCoverPath(raw.image))) return null;
  if (!theme && !pixels && !raw.image) return null;
  return {
    ...(theme ? { theme } : {}),
    ...(pixels ? { pixels } : {}),
    ...(raw.image ? { image: raw.image } : {}),
  };
}

export type DesignBrief = {
  readonly focus: "both" | "art" | "theme";
  readonly format: "pixels" | "image";
  readonly notes: string;
};

/** Keep the visible draft about the direction. The agent receives the preview format separately. */
export function gameLookBrief({ focus, format, notes }: DesignBrief) {
  const subject =
    focus === "theme"
      ? "a conversation theme"
      : focus === "art"
        ? "box art"
        : "box art and a matching conversation theme";
  return [
    `Design ${subject} for this game in Glitchless Build.`,
    notes.trim().replace(/([^.!?])$/u, "$1."),
    focus === "theme"
      ? ""
      : format === "pixels"
        ? "Use a 16×16 pixel grid. No image tool or extra spend."
        : "Use your built-in image tool if available. Ask before using credits or sharing files.",
    "Draw on the game's own style and show me a preview before applying anything.",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * An output contract for the in-chat preview. Never copy a user's freeform
 * text into system context or treat a cover request as provider authorization.
 */
export function gameLookContext(text: string, avoidImages: boolean) {
  const request = text.trim().slice(0, 6000).toLowerCase();
  if (
    !request ||
    request.startsWith("/") ||
    crewThemeRequest(request) ||
    !/\b(?:design|draw|paint|redraw|make|generate|regenerate|create|render|illustrate|produce|give me|change|customize|update|new|redo|theme my)\b/.test(
      request,
    )
  )
    return [];
  const target = lookPrompt.exec(request)?.[1];
  const hasCover = target
    ? target.startsWith("box art")
    : /\b(?:box ?art|game cover|cover (?:art|image)|cover for (?:this|the|my) game)\b/.test(
        request,
      );
  const wantsTheme = target
    ? target.endsWith("theme")
    : /\b(?:(?:chat|conversation|build|glitchless|workspace) (?:theme|backdrop|background)|theme (?:my|the|this) (?:workspace|chat|conversation))\b/.test(
        request,
      ) ||
      (hasCover &&
        /\b(?:matching )?theme\b/.test(request) &&
        !/\btheme (?:music|song)\b/.test(request));
  const grid = /\b(?:pixel grid|16\s*[x×]\s*16 grid)\b/.test(request);
  const wantsCover = hasCover && (grid || !avoidImages);
  if (!wantsCover && !wantsTheme) return [];
  return [
    {
      key: "glitchless_design",
      text: [
        "Only when the creator wants a Glitchless Build cover or conversation theme, offer a reviewable design using the game's available art direction. A mention, review, in-game asset, or negative request does not authorize generation. Follow the creator's constraints and omit fields they did not ask for.",
        "For a completed proposal end with one fenced code block labeled glitchless-look containing a valid JSON object, no comments, scripts or extra keys. Build will preview the result. Do not apply changes, edit settings or call t3_theme_set.",
        wantsCover
          ? grid
            ? 'For a square pixel cover use "pixels":{"colors":[...],"rows":[...]}. Use 2–16 #RRGGBB colors. Draw exactly 16 strings of 16 hexadecimal digits, each indexing colors from 0 through F. Verify the indices. No files, uploads, image tool or paid service.'
            : 'For an original square cover use "image" with the relative path of a real result. Prefer a built-in image tool when available. Ask before using credits, uploading files or changing providers. Save one new PNG, JPEG or WebP up to 12 MB and 48 megapixels inside .glitchless-art/ at the workspace root with a unique name of letters, digits or hyphens. No symlinks, overwrites or commits. If unavailable, report that and offer a pixel grid. Never invent a path.'
          : "",
        wantsTheme
          ? 'For "theme" use an object with "canvas" and "accent" (contrasting #RRGGBB colors), "scene" (stars, rain, aurora, sunset, cover, world or plain), and "motion" (boolean). For an animated pixel world with live crew use world. Omit "landscape" to follow the game design or set it to forest, city or volcano for a requested setting. Keep messages readable.'
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
    },
  ];
}

const lookPrompt =
  /^design (a conversation theme|box art(?: and a matching conversation theme)?) for this game in glitchless build\./i;

export function crewThemeRequest(request: string) {
  if (lookPrompt.test(request)) return false;
  if (/(?:^|\s)\$crew-theme\b/i.test(request)) return true;
  if (
    /\bcrew (?:themes?|skins?|mascots?|catchphrases?|quips?)\b(?! (?:music|song|tune|track)\b)/i.test(
      request,
    )
  )
    return true;
  return (
    /\b(?:change|make|customi[sz]e|reskin|redesign|dress up|remix|turn|give|rename|swap)\b/i.test(
      request,
    ) &&
    /\b(?:glitchy (?:bots?|mascot|skins?|say)|crew bots?|(?:cook(?:ing)?|swarm) (?:animations?|celebrations?|catchphrases?|entrances?))\b/i.test(
      request,
    )
  );
}
