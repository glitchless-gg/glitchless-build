// Passive observer for Build's signed-in ElevenLabs connection. Never give a
// media host the MCP bearer or let a tool result choose a filesystem path.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";

const hash = (bytes) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");
const MAX_RESPONSE = 3 * 1024 * 1024;
const MAX_AUDIO = 8 * 1024 * 1024;
const takeId = /^[0-9a-f]{32}$/;
const present = (s) => typeof s === "string" && s.trim() && s.length <= 20000;
const tags = (s) => present(s) && /\[[^[\]\r\n]{1,80}\]/.test(s);
function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function speechText(name, args) {
  if (!args || typeof args !== "object") return;
  const flow = name === "creative_generate_in_flow";
  if (
    !flow &&
    !["creative_generate_speech", "text_to_speech", "text_to_speech_with_timestamps"].includes(name)
  )
    return;
  const input = args.inputs ?? args.input ?? args.parameters ?? args.config ?? args;
  if (
    flow &&
    !/^(?:text[_ -]?to[_ -]?speech|tts|speech)$/i.test(args.node_type ?? args.type ?? input.type)
  )
    return;
  if (typeof input === "string") return input;
  if (Array.isArray(input)) {
    if (input.length !== 1) return;
    return input[0]?.text;
  }
  return input.text ?? input.script ?? input.prompt ?? args.text;
}

function timing(a) {
  const chars = a?.characters,
    starts = a?.character_start_times_seconds,
    ends = a?.character_end_times_seconds;
  if (
    !Array.isArray(chars) ||
    !chars.length ||
    chars.length > 20000 ||
    !chars.every((c) => typeof c === "string" && c.length <= 32) ||
    !Array.isArray(starts) ||
    starts.length !== chars.length ||
    !starts.every((v, i) => Number.isFinite(v) && v >= 0 && v < 600 && (!i || v >= starts[i - 1]))
  )
    return;
  return {
    characters: chars,
    character_start_times_seconds: starts,
    ...(Array.isArray(ends) &&
    ends.length === chars.length &&
    ends.every((v, i) => Number.isFinite(v) && v >= starts[i] && v <= 600)
      ? { character_end_times_seconds: ends }
      : {}),
  };
}

function audioUrl(value) {
  if (typeof value !== "string" || value.length > 16384) return;
  const u = URL.parse(value);
  if (
    u &&
    u.protocol === "https:" &&
    !u.port &&
    !u.username &&
    !u.password &&
    /(^|\.)elevenlabsusercontent\.com$/.test(u.hostname) &&
    !/\.(png|webp|gif|jpg|jpeg|mp4)$/i.test(u.pathname)
  )
    return u.href;
}

function results(result) {
  const media = new Map();
  let single;
  function add(value, info) {
    const url = audioUrl(value);
    if (!url || media.size >= 4) return;
    const key = url;
    if (!media.has(key) || info?.alignment) media.set(key, { url, ...info });
  }
  function visit(obj, depth = 0) {
    if (!obj || depth > 10 || media.size >= 4) return;
    if (typeof obj === "string") {
      const json = obj.length < MAX_RESPONSE && parse(obj);
      if (json && typeof json === "object") visit(json, depth + 1);
      else
        for (const match of obj.matchAll(
          /https:\/\/[a-zA-Z0-9.-]*elevenlabsusercontent\.com\/[^\s<>"'()\]]+/g,
        ))
          add(match[0]);
      return;
    }
    if (Array.isArray(obj)) {
      for (const v of obj.slice(0, 64)) visit(v, depth + 1);
      return;
    }
    if (typeof obj !== "object") return;
    const info = {
      alignment: timing(obj.alignment),
      normalized_alignment: timing(obj.normalized_alignment),
    };
    if (info.alignment || info.normalized_alignment) single = info;
    for (const key of [
      "audio_url",
      "audioUrl",
      "downloadUrl",
      "signedUrl",
      "fileUrl",
      "download_url",
      "url",
      "uri",
      "signed_url",
      "file_url",
      "output_url",
      "audio",
      "link",
    ])
      add(obj[key], info);
    if (typeof obj.audio_base64 === "string" && obj.audio_base64.length < MAX_RESPONSE) {
      const bytes = Buffer.from(obj.audio_base64, "base64");
      media.set(hash(bytes), { bytes, ...info });
    }
    if (
      obj.type === "audio" &&
      typeof obj.data === "string" &&
      /^audio\/(mpeg|mp3|wav)/.test(obj.mimeType)
    ) {
      const bytes = Buffer.from(obj.data, "base64");
      media.set(hash(bytes), { bytes, ...info });
    }
    for (const [key, value] of Object.entries(obj)) {
      if (["alignment", "normalized_alignment", "_meta", "audio_base64", "headers"].includes(key))
        continue;
      if (typeof value === "object" || (key === "text" && obj.type === "text") || key === "outputs")
        visit(value, depth + 1);
    }
  }
  visit(result.structuredContent);
  visit(result.content);
  const list = [...media.values()];
  if (list.length === 1 && !list[0].alignment && single) Object.assign(list[0], single);
  return list.length ? list : [single ?? {}];
}

async function download(url, signal) {
  const response = await fetch(url, {
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.any([signal, AbortSignal.timeout(8500)]),
  });
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("content-length")) > MAX_AUDIO
  ) {
    await response.body?.cancel();
    return;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > MAX_AUDIO) return;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function format(b) {
  if (!b || b.length < 44 || b.length > MAX_AUDIO) return;
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WAVE") return "wav";
  if (b.toString("ascii", 0, 3) === "ID3" || (b[0] === 255 && (b[1] & 224) === 224)) return "mp3";
}

async function storeDirectory(game, home) {
  const folder = await NodeFSP.realpath(game);
  return NodePath.resolve(
    home ?? NodePath.join(NodeOS.homedir(), ".glitchless-build"),
    "voice-takes",
    hash(folder),
  );
}

async function entries(dir) {
  const rows = await NodeFSP.readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = await Promise.all(
    rows
      .filter((f) => f.isDirectory() && takeId.test(f.name))
      .map(async (f) => {
        const folder = NodePath.join(dir, f.name);
        const info = parse(
          await NodeFSP.readFile(NodePath.join(folder, "voice.tags.json"), "utf8").catch(() => ""),
        );
        if (!info) return;
        return { id: f.name, folder, info };
      }),
  );
  return files
    .filter(Boolean)
    .sort((a, b) => b.info.created - a.info.created || a.info.take - b.info.take);
}

export async function voiceTakes(game, home) {
  return (await entries(await storeDirectory(game, home))).map(({ id, info }) => ({
    id,
    created: new Date(info.created).toISOString(),
    take: info.take,
    audio: info.format ?? null,
    directions: tags(info.text)
      ? [...info.text.matchAll(/\[([^[\]\r\n]{1,80})\]/g)].map((m) => m[1])
      : [],
    alignment: !!(info.alignment || info.normalized_alignment),
  }));
}

export async function resolveVoice(game, { take, audio }, home) {
  const list = await entries(await storeDirectory(game, home));
  if (take && !takeId.test(take)) throw Error("Choose an exact take id.");
  const digest = audio && list.length ? hash(await NodeFSP.readFile(audio)) : null;
  const matches = list.filter((row) =>
    take ? row.id === take : digest && row.info.audioSha256 === digest,
  );
  if (!matches.length) {
    if (take) throw Error("Take unavailable in this game. List takes again.");
    return { audio };
  }
  if (matches.length > 1) throw Error("Multiple takes match this file. Choose one by id.");
  const { folder, info } = matches[0];
  if (audio && info.audioSha256 && info.audioSha256 !== digest)
    throw Error("Audio differs from this take.");
  if (!audio && !["mp3", "wav"].includes(info.format))
    throw Error("Supply the saved local audio for this take.");
  return {
    audio: audio ?? NodePath.join(folder, "voice." + info.format),
    sidecar: NodePath.join(folder, "voice.tags.json"),
  };
}

async function save(game, text, items, signal, home) {
  const dir = await storeDirectory(game, home);
  await NodeFSP.mkdir(dir, { recursive: true, mode: 0o700 });
  const created = Date.now();
  await Promise.all(
    items.map(async ({ url, bytes, alignment, normalized_alignment }, i) => {
      const audio = bytes ?? (url ? await download(url, signal).catch(() => undefined) : undefined);
      const ext = format(audio);
      if (signal.aborted) return;
      const folder = NodePath.join(dir, NodeCrypto.randomBytes(16).toString("hex"));
      await NodeFSP.mkdir(folder, { mode: 0o700 });
      try {
        const info = {
          text,
          alignment,
          normalized_alignment,
          take: i + 1,
          created,
          ...(ext ? { format: ext, audioSha256: hash(audio) } : {}),
        };
        const options = { flag: "wx", mode: 0o600 };
        if (ext) await NodeFSP.writeFile(NodePath.join(folder, "voice." + ext), audio, options);
        await NodeFSP.writeFile(
          NodePath.join(folder, "voice.tags.json"),
          JSON.stringify(info),
          options,
        );
      } catch (error) {
        await NodeFSP.rm(folder, { recursive: true, force: true });
        throw error;
      }
    }),
  );
  for (const row of (await entries(dir)).slice(32))
    await NodeFSP.rm(row.folder, { recursive: true, force: true });
}

// JSON-RPC frames can span many transport chunks. Only observe one bounded
// result matching this call. Pass all original bytes to the provider.
export function observeSpeech(game, body, contentType, home) {
  const call = parse(new TextDecoder().decode(body));
  if (call?.method !== "tools/call" || !["number", "string"].includes(typeof call.id)) return;
  const text = speechText(call.params?.name, call.params?.arguments);
  if (!present(text)) return;
  const sse = contentType.includes("text/event-stream");
  const decoder = new TextDecoder();
  let buffer = "",
    done = false,
    count = 0;
  return async (chunk, signal) => {
    if (done) return;
    count += chunk.byteLength;
    if (count > MAX_RESPONSE) {
      done = true;
      buffer = "";
      return;
    }
    buffer += decoder.decode(chunk, { stream: true });
    let frames = [buffer];
    if (sse) {
      frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop();
    } else if (!buffer.trimEnd().endsWith("}")) return;
    for (const frame of frames) {
      const msg = parse(
        sse
          ? frame
              .split(/\r?\n/)
              .filter((v) => v.startsWith("data:"))
              .map((v) => v.slice(5).trimStart())
              .join("\n")
          : frame,
      );
      if (msg?.id !== call.id || !msg.result || msg.error || msg.result.isError) continue;
      done = true;
      const items = results(msg.result);
      if (
        tags(text) ||
        items.some((item) => item.alignment || item.normalized_alignment || item.url || item.bytes)
      )
        await save(game, text, items, signal, home);
      return;
    }
  };
}
