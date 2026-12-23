import type { GameDirection } from "@t3tools/contracts";
import { IMAGE_DIMENSIONS_HEADER_BYTES } from "@t3tools/shared/imageDimensions";
import { MAX_COVER_BYTES, validCoverHeader } from "@t3tools/shared/glitchlessLook";
import { useSyncExternalStore } from "react";
import { gameTheme, type GameTheme, type PixelCover } from "@t3tools/shared/glitchlessLook";
import type { ProjectFaviconProject } from "../ProjectFavicon";

export const coverTiles = ["orbit", "forest", "rush", "tide", "garden", "forge"] as const;
export type CoverTile = (typeof coverTiles)[number];
type Thumbnail = `data:image/${"webp" | "png"};base64,${string}`;
export type Cover = CoverTile | Thumbnail;

// A canvas may return PNG when its encoder does not support WebP. Accept
// only the local raster formats produced here, both now and after a restart.
function thumbnail(value: string): Thumbnail | null {
  return value.startsWith("data:image/webp;base64,") || value.startsWith("data:image/png;base64,")
    ? (value as Thumbnail)
    : null;
}
export type Game = Pick<ProjectFaviconProject, "environmentId" | "workspaceRoot">;

// The Historian can swap artwork in stages. A missing or stale lead file
// shouldn't hide the next verified shot from the same design.
export function designCoverPaths(direction: GameDirection | undefined) {
  const paths = [
    direction?.design?.cover,
    ...(direction?.storyboard?.images ?? []),
    ...(direction?.design?.beats ?? []).map((beat) => beat.image),
  ];
  return [...new Set(paths.filter((path): path is string => !!path))];
}

const coverKey = (game: Game) => JSON.stringify([game.environmentId, game.workspaceRoot]);

const storeName = "covers";
const artwork = new Map<string, Cover | GameTheme | null>();
const listeners = new Map<string, Set<() => void>>();
let pending: Promise<IDBDatabase> | undefined;
let channel: BroadcastChannel | undefined;

function database() {
  return (pending ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("glitchless-build-art", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        pending = undefined;
      };
      resolve(db);
    };
    request.onerror = () => {
      pending = undefined;
      reject(request.error);
    };
  }));
}

function notify(key: string, value: Cover | GameTheme | null) {
  artwork.set(key, value);
  for (const listener of listeners.get(key) ?? []) listener();
}

async function refresh(key: string) {
  const db = await database();
  const read = db.transaction(storeName).objectStore(storeName).get(key);
  read.onsuccess = () => {
    const value: unknown = read.result;
    if (!listeners.has(key)) return;
    if (key.startsWith("theme:")) {
      notify(key, gameTheme(value));
      return;
    }
    notify(
      key,
      typeof value === "string" &&
        (thumbnail(value) !== null || coverTiles.some((tile) => tile === value))
        ? (value as Cover)
        : null,
    );
  };
}

function subscribe(key: string, listener: () => void) {
  let group = listeners.get(key);
  if (!group) {
    group = new Set();
    listeners.set(key, group);
    // Missing or unavailable local storage still gives the game its stable cover.
    void refresh(key).catch(() => undefined);
  }
  group.add(listener);
  if (!channel && typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel("glitchless-build-covers");
    channel.onmessage = ({ data }) => {
      if (typeof data === "string" && listeners.has(data))
        void refresh(data).catch(() => undefined);
    };
  }
  return () => {
    group.delete(listener);
    if (!group.size) {
      listeners.delete(key);
      artwork.delete(key);
    }
    if (!listeners.size) {
      channel?.close();
      channel = undefined;
    }
  };
}

function useStored(key: string | null) {
  return useSyncExternalStore(
    (listener) => (key ? subscribe(key, listener) : () => {}),
    () => (key ? (artwork.get(key) ?? null) : null),
    () => null,
  );
}
/** The tour's made-up game. No real folder can have this name. */
export const sampleWorkspace = "glitchless:tour";

export function useSavedCover(game: Game | null | undefined) {
  const saved = useStored(game ? coverKey(game) : null);
  const automatic = useStored(game ? "historian:" + coverKey(game) : null);
  if (game?.workspaceRoot === sampleWorkspace) return "rush";
  return typeof saved === "string" ? saved : typeof automatic === "string" ? automatic : null;
}
const storySlots = ["move", "view", "mood", "cover"] as const;
type StorySlot = (typeof storySlots)[number];
const storyKey = (game: Game, slot: StorySlot) => "story:" + slot + ":" + coverKey(game);
export function useStoryImage(game: Game, slot: StorySlot) {
  const saved = useStored(storyKey(game, slot));
  return typeof saved === "string" ? saved : null;
}
export function useGameTheme(game: Game | null | undefined) {
  const saved = useStored(game ? "theme:" + coverKey(game) : null);
  return typeof saved === "object" ? saved : null;
}
export async function saveLook(
  games: readonly Game[],
  updates: {
    readonly cover?: Cover | null | undefined;
    readonly automatic?: Cover | null;
    readonly storyboard?: Record<StorySlot, Cover | null>;
    readonly theme?: GameTheme | null | undefined;
  },
) {
  const values = new Map<string, Cover | GameTheme | null>();
  for (const game of games) {
    const key = coverKey(game);
    if (updates.storyboard)
      for (const slot of storySlots) values.set(storyKey(game, slot), updates.storyboard[slot]);
    if (updates.automatic !== undefined) values.set("historian:" + key, updates.automatic);
    if (updates.cover !== undefined) values.set(key, updates.cover);
    if (updates.theme !== undefined) values.set("theme:" + key, updates.theme);
  }
  if (!values.size) return;
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    const store = tx.objectStore(storeName);
    for (const [key, value] of values) {
      if (value === null) store.delete(key);
      else store.put(value, key);
    }
  });
  for (const [key, value] of values) {
    if (listeners.has(key)) notify(key, value);
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel has one argument and connects same-origin windows only.
    channel?.postMessage(key);
  }
}
export const saveCover = (games: readonly Game[], cover: Cover | null) =>
  saveLook(games, { cover });

export function renderPixels(art: PixelCover): Cover | null {
  const size = art.rows.length;
  const scale = Math.floor(512 / size);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size * scale;
  const context = canvas.getContext("2d");
  if (!context) return null;
  art.rows.forEach((row, y) =>
    [...row].forEach((pixel, x) => {
      context.fillStyle = art.colors[Number.parseInt(pixel, 16)] ?? "#000000";
      context.fillRect(x * scale, y * scale, scale, scale);
    }),
  );
  const data = canvas.toDataURL("image/webp", 1);
  return thumbnail(data);
}

// Retain only a bounded thumbnail. Neither the original nor its EXIF data leaves this device.
export async function readCover(file: File): Promise<Cover | null> {
  return (await readTiles(file, 1))?.[0] ?? null;
}

// One native generation covers a whole step. Only store compressed crops in
// memory. Saving one as the local box art is a separate user action.
export async function readCardSheet(mime: string, image: string) {
  const bytes = Uint8Array.from(atob(image), (char) => char.charCodeAt(0));
  return readTiles(new Blob([bytes], { type: mime }), 2);
}

async function readTiles(file: Blob, columns: 1 | 2): Promise<readonly Cover[] | null> {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    !file.size ||
    file.size > MAX_COVER_BYTES
  )
    return null;
  const header = new Uint8Array(await file.slice(0, IMAGE_DIMENSIONS_HEADER_BYTES).arrayBuffer());
  if (!validCoverHeader(file.type, header)) return null;
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    if (!side || bitmap.width * bitmap.height > 48_000_000) return null;
    if (columns === 2 && (side < 256 || Math.max(bitmap.width, bitmap.height) > side * 1.05))
      return null;
    const tile = side / columns;
    const crop = columns === 2 ? Math.floor(tile * 0.97) : tile;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = Math.min(columns === 2 ? 512 : 640, crop);
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.imageSmoothingQuality = "high";
    const result: Cover[] = [];
    for (let index = 0; index < columns * columns; index++) {
      const cx = (((index % columns) + 0.5) * bitmap.width) / columns;
      const cy = ((Math.floor(index / columns) + 0.5) * bitmap.height) / columns;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(
        bitmap,
        cx - crop / 2,
        cy - crop / 2,
        crop,
        crop,
        0,
        0,
        canvas.width,
        canvas.height,
      );
      const data = thumbnail(canvas.toDataURL("image/webp", 0.9));
      if (!data) return null;
      result.push(data);
    }
    return result;
  } finally {
    bitmap.close();
  }
}
