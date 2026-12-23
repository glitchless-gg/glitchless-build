// oxlint-disable effecttsgo/node-builtin-import -- The desktop archive boundary needs O_NOFOLLOW, native file identities and an incremental digest.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DevinCloudRequest } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type JSZip from "jszip";

type Auth = Pick<Extract<DevinCloudRequest, { type: "connect" }>, "orgId" | "token">;
type ScanError = "files" | "tooLarge";
type Manifest = {
  readonly digest: string;
  readonly files: readonly string[];
  readonly bytes: number;
  readonly skipped: number;
};
type Result<A, E extends string> = { ok: true; value: A } | { ok: false; error: E };
type UploadError = ScanError | "changed" | "auth" | "denied" | "limit" | "unavailable" | "invalid";

const isRequest = Schema.is(DevinCloudRequest);

// Desktop memory limits on the uncompressed selection.
const maxBytes = 100 * 1024 * 1024;
const maxFiles = 5_000;
const maxEntries = 20_000;
const tooLarge = Symbol("tooLarge");

const ignoredFolder =
  /^(?:node_modules|bower_components|__pycache__|__macosx|venv|library|logs?|temp|cache|obj|deriveddatacache|intermediate|saved|usersettings|backups?|config\.local)$/i;
const privateName =
  /(?:^|[._ -])(?:env|secrets?|private|credentials?|tokens?|passwords?|secretsmanager|keyrings?|keystores?|cookies?|auth|oauth|api[-_]?keys?|service[-_]?account|id_rsa|id_ed25519|google-services|googleservice-info|glitchless[-.]live)(?:[._ -]|$)/i;
// Leave out installers, archives, local databases, credentials and unrelated documents.
const extensions = new Set(
  [
    "htm html css scss less js mjs cjs ts tsx jsx vue svelte json jsonc toml ini cfg yaml yml lock xml md txt csv tsv po wasm data bin",
    "glsl wgsl frag vert shader cginc hlsl gdshader gd godot tscn scn tres res gdextension import uid",
    "cs csproj unity asset meta asmdef asmref prefab mat controller anim uxml uss lua luau rbxl rbxlx rbxm rbxmx",
    "c h cpp hpp inl mm swift java kt rs go py sh bat ps1 uproject uplugin umap uasset yy yyp gml",
    "png jpg jpeg gif webp avif bmp tif tiff svg ico tga ktx ktx2 dds exr hdr psd aseprite ase atlas tmx tmj tsj ldtk",
    "glb gltf fbx blend obj dae stl mtl vox ply wav mp3 oga ogg flac aac m4a opus mid mp4 m4v mov webm otf woff woff2 ttf fnt",
  ].flatMap((group) => group.split(" ")),
);
const unsafeName = /[\\<>:"|?*\p{Cc}\p{Cf}]|^\.|[. ]$|^(?:con|aux|prn|nul|com\d|lpt\d)(?:\.|$)/iu;
const tokenPattern =
  /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\b(?:(?:gl_(?:sk|ct|pk|pub)_|cog_|sk-|gh[pousr]_|github_pat_|glpat-|npm_|hf_|xox[baprs]-|[rs]k_live_)[\w+/-]{8,}|(?:AKIA|ASIA)[A-Z\d]{16}|AIza[\w-]{35}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})/;
const secretAssignment =
  /(?:api[-_]?key|access[-_]?key|(?:client|auth|access|refresh)?[-_]?token|password|secret|private[-_]?key)["']?\s*[:=]\s*(?:["'`][^'"`\r\n]{6,}|[\w+-]{8,}(?=[&#\s;,]|$))|(?:https?|postgres(?:ql)?|mongodb):\/\/[^\s/@]{1,128}:[^/\s@]{1,128}@|\bbearer\s+[-\w.]{12,}/i;

function sensitive(data: Buffer) {
  // Scan embedded strings too. The SDK ships with a public local development placeholder.
  const text = data.toString("latin1").replaceAll('clientToken:"gl_pub_dev"', "");
  return tokenPattern.test(text) || secretAssignment.test(text);
}

async function readFile(file: string, remaining: number) {
  const before = await NodeFSP.lstat(file);
  if (!before.isFile() || before.nlink !== 1 || (await NodeFSP.realpath(file)) !== file) return;
  if (before.size > remaining) throw tooLarge;
  const flags =
    NodeFS.constants.O_RDONLY |
    (NodeFS.constants.O_NOFOLLOW ?? 0) |
    (NodeFS.constants.O_NONBLOCK ?? 0);
  await using handle = await NodeFSP.open(file, flags);
  const opened = await handle.stat();
  if (
    !opened.isFile() ||
    opened.dev !== before.dev ||
    opened.ino !== before.ino ||
    opened.nlink !== 1 ||
    opened.size !== before.size ||
    (await NodeFSP.realpath(file)) !== file
  )
    return;
  // A writer may still be appending. Never read beyond the checked size.
  const data = Buffer.allocUnsafe(opened.size);
  let offset = 0;
  while (offset < data.length) {
    const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
    if (!bytesRead) return;
    offset += bytesRead;
  }
  const after = await handle.stat();
  if (after.size !== opened.size || after.ctimeMs !== opened.ctimeMs) return;
  return data;
}

// Only a direct child of a managed game can skip the native picker. Recheck the
// canonical location during both scans so a replaced parent cannot redirect the upload.
export async function managedDevinFolder(base: string, workspace: string, entry: string) {
  const projects = NodePath.join(base, "projects");
  const project = NodePath.basename(workspace);
  const [folder] = entry.split("/");
  if (
    !folder ||
    !/^playable-[a-zA-Z0-9_-]+$/.test(folder) ||
    unsafeName.test(project) ||
    !project ||
    NodePath.join(projects, project) !== workspace ||
    NodePath.dirname(workspace) !== projects
  )
    return;
  return NodePath.join(await NodeFSP.realpath(base), "projects", project, folder);
}

async function scan(
  folder: string,
  zip?: JSZip,
  managed = false,
): Promise<Result<Manifest, ScanError>> {
  try {
    if (!NodePath.isAbsolute(folder)) return { ok: false, error: "files" };
    const selected = NodePath.resolve(folder);
    if (!(await NodeFSP.lstat(selected)).isDirectory()) return { ok: false, error: "files" };
    const root = await NodeFSP.realpath(selected);
    const label = NodePath.basename(root);
    if (
      (managed && root !== selected) ||
      root === NodePath.parse(root).root ||
      root === NodeOS.homedir() ||
      unsafeName.test(label) ||
      tokenPattern.test(label) ||
      /^(?:node_modules|credentials|secrets|keychains|passwords)$/i.test(label)
    ) {
      return { ok: false, error: "files" };
    }
    const candidates: string[] = [];
    const names = new Set<string>();
    let skipped = 0;
    let entries = 0;
    const visit = async (parts: string[]): Promise<void> => {
      const directory = NodePath.join(root, ...parts);
      if (
        (await NodeFSP.realpath(directory)) !== directory ||
        !(await NodeFSP.lstat(directory)).isDirectory()
      ) {
        throw new Error("Unstable game folder");
      }
      for await (const entry of await NodeFSP.opendir(directory)) {
        if (++entries > maxEntries) throw tooLarge;
        const name = entry.name;
        if (unsafeName.test(name) || privateName.test(name) || tokenPattern.test(name)) {
          skipped++;
          continue;
        }
        const children = [...parts, name];
        const relative = children.join("/");
        if (children.length > 40 || relative.length > 1_024) throw tooLarge;
        if (entry.isDirectory() && !ignoredFolder.test(name)) {
          await visit(children);
        } else if (
          entry.isFile() &&
          extensions.has(NodePath.extname(name).slice(1).toLowerCase())
        ) {
          if (candidates.length >= maxFiles) throw tooLarge;
          const key = relative.normalize("NFC").toLowerCase();
          if (names.has(key)) throw new Error("Ambiguous game paths");
          names.add(key);
          candidates.push(relative);
        } else {
          skipped++;
        }
      }
    };
    await visit([]);
    const files: string[] = [];
    const hash = NodeCrypto.createHash("sha256");
    let bytes = 0;
    let budget = maxBytes;
    for (const name of candidates.sort()) {
      const data = await readFile(NodePath.join(root, name), budget);
      budget -= data?.byteLength ?? 0;
      if (!data || sensitive(data)) {
        skipped++;
        continue;
      }
      files.push(name);
      bytes += data.byteLength;
      hash.update(JSON.stringify([name, data.byteLength])).update(data);
      zip?.file(name, data, { createFolders: false });
    }
    if (!files.length) return { ok: false, error: "files" };
    return { ok: true, value: { files, bytes, skipped, digest: hash.digest("hex") } };
  } catch (reason) {
    return { ok: false, error: reason === tooLarge ? "tooLarge" : "files" };
  }
}

export function previewDevinFiles(root: string, managed = false) {
  return scan(root, undefined, managed);
}

export async function uploadDevinFiles(
  auth: Auth,
  root: string,
  digest: string,
  fetcher = globalThis.fetch,
  managed = false,
): Promise<Result<string, UploadError>> {
  if (!isRequest({ type: "connect", orgId: auth.orgId, token: auth.token })) {
    return { ok: false, error: "invalid" };
  }
  try {
    const { default: Zip } = await import("jszip");
    const zip = new Zip();
    // Hash the exact bytes retained by the ZIP writer. No disk reads after this check.
    const selected = await scan(root, zip, managed);
    if (!selected.ok) return selected;
    if (selected.value.digest !== digest) return { ok: false, error: "changed" };
    const bytes = await zip.generateAsync({
      type: "arraybuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 1 },
    });
    const body = new FormData();
    body.append("file", new Blob([bytes], { type: "application/zip" }), "game.zip");
    const response = await fetcher(
      "https://api.devin.ai/v3/organizations/" + auth.orgId + "/attachments",
      {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        signal: AbortSignal.timeout(120_000),
        headers: { authorization: "Bearer " + auth.token, accept: "application/json" },
        body,
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      switch (response.status) {
        case 400:
        case 422:
          return { ok: false, error: "invalid" };
        case 401:
          return { ok: false, error: "auth" };
        case 403:
          return { ok: false, error: "denied" };
        case 413:
          return { ok: false, error: "tooLarge" };
        case 402:
        case 429:
          return { ok: false, error: "limit" };
        default:
          return { ok: false, error: "unavailable" };
      }
    }
    const value: unknown = await response.json();
    if (value && typeof value === "object" && "url" in value && typeof value.url === "string") {
      const link = new URL(value.url);
      if (link.protocol === "https:" && !link.username && !link.password)
        return { ok: true, value: value.url };
    }
    return { ok: false, error: "unavailable" };
  } catch {
    return { ok: false, error: "unavailable" };
  }
}
