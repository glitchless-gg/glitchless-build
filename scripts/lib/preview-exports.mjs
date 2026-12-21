import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { inspectApp, sha, withPreviewLock } from "./mac-preview.mjs";
import { command, idleDirectory } from "./preview-storage.mjs";

const bundle = "Glitchless Build.app";
const release = /^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/;
const sources = ["glitchless-build-source.tar.gz", "glitchless-build-skills.zip"];
const stat = (path) => NodeFS.lstatSync(path, { throwIfNoEntry: false });
function regular(path) {
  const s = stat(path);
  return s?.isFile() && s.uid === process.getuid() && s.nlink === 1;
}

function privateDirectory(path) {
  const s = stat(path);
  return (
    s?.isDirectory() &&
    s.uid === process.getuid() &&
    !(s.mode & 0o077) &&
    NodeFS.realpathSync(path) === path
  );
}

// The release workspace prepares a reviewed source and guide pack alongside the
// checkout. A standalone clone keeps its previews inside its own ignored .t3.
export function previewExportsRoot() {
  const checkout = NodePath.resolve(import.meta.dirname, "../..");
  const handoff = NodePath.resolve(checkout, "../exports");
  return privateDirectory(handoff) &&
    [...sources, "SHA256SUMS"].every((file) => regular(NodePath.join(handoff, file)))
    ? handoff
    : NodePath.join(checkout, ".t3/exports");
}

function paths(root, version) {
  if (!release.test(version)) throw Error("Expected a numeric Glitchless Build release.");
  const dir = NodePath.join(root, version);
  const zip = "Glitchless-Build-" + version + "-arm64.zip";
  return {
    dir,
    zip,
    app: NodePath.join(dir, bundle),
    archive: NodePath.join(dir, zip),
    sums: NodePath.join(dir, "SHA256SUMS"),
  };
}

function manifest(path) {
  if (!regular(path) || stat(path).size > 65536) throw Error("Unknown checksum file.");
  return NodeFS.readFileSync(path, "utf8");
}

export function checkExportTarget(root, version) {
  const out = paths(root, version);
  if (!stat(root)) return "";
  if (!privateDirectory(root)) throw Error("Expected a private export folder.");
  if (!stat(out.dir)) return "";
  if (!privateDirectory(out.dir) || stat(out.app) || stat(out.archive))
    throw Error("Preserving existing export " + version + ". Use a new version.");
  // Only extend the exact manifest produced by the source packaging step.
  const text = manifest(out.sums);
  if (
    text.split("\n").length !== 3 ||
    !text.endsWith("\n") ||
    !sources.every((file, i) => {
      const line = text.split("\n")[i];
      return (
        regular(NodePath.join(out.dir, file)) &&
        /^[a-f0-9]{64}  /.test(line) &&
        line.slice(66) === file
      );
    })
  )
    throw Error("Preserving an unfamiliar export manifest.");
  return text;
}

// Do not extract old archives or trust their paths. Compare every file, symlink
// and executable bit against the signed bundle, streaming large Electron assets.
function inventory(app) {
  const entries = new Map();
  const visit = (path) => {
    const s = NodeFS.lstatSync(path, { bigint: true });
    if (
      s.uid !== BigInt(process.getuid()) ||
      !(s.isDirectory() || s.isFile() || s.isSymbolicLink())
    )
      throw Error("Unrecognized bundle contents.");
    const key = NodePath.relative(NodePath.dirname(app), path) + (s.isDirectory() ? "/" : "");
    entries.set(key, { path, s, stamp: [s.dev, s.ino, s.mode, s.size, s.ctimeNs].join(":") });
    if (s.isDirectory())
      for (const name of NodeFS.readdirSync(path)) visit(NodePath.join(path, name));
  };
  visit(app);
  return entries;
}

async function verifyContents(app, archive) {
  // Keep scratch cleanup and the installed preview path usable without a workspace install.
  const Effect = await import("effect/Effect");
  const { openZipArchive } = await import("../../apps/server/src/zipArchive.ts");
  const original = inventory(app);
  const remaining = new Map(original);
  const mismatch = () => new Error("Archive contents differ from the signed app.");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const zip = yield* openZipArchive(
          archive,
          (message, cause) => new Error(message, { cause }),
        );
        for (let entry; (entry = yield* zip.next);) {
          const key = entry.fileName;
          const local = remaining.get(key);
          // ditto writes AppleDouble metadata alongside regular entries.
          const companion = key.replace(/\/\._([^/]+)$/, "/$1");
          if (
            !local &&
            key !== companion &&
            (original.has(companion) || original.has(companion + "/"))
          )
            continue;
          if (
            !local ||
            (Number(local.s.mode) & 0o170111) !== ((entry.externalFileAttributes >>> 16) & 0o170111)
          )
            return yield* Effect.fail(mismatch());
          remaining.delete(key);
          if (local.s.isDirectory()) continue;
          if (BigInt(entry.uncompressedSize) !== local.s.size)
            return yield* Effect.fail(mismatch());
          const input = yield* zip.streamEntry(entry);
          const equal = yield* Effect.tryPromise(async () => {
            const h = NodeCrypto.createHash("sha256");
            for await (const chunk of input) h.update(chunk);
            const expected = local.s.isSymbolicLink()
              ? NodeCrypto.createHash("sha256")
                  .update(NodeFS.readlinkSync(local.path, { encoding: "buffer" }))
                  .digest("hex")
              : await sha(local.path);
            return expected === h.digest("hex");
          });
          if (!equal) return yield* Effect.fail(mismatch());
        }
        if (remaining.size) return yield* Effect.fail(mismatch());
      }),
    ),
  );
  return () => {
    const current = inventory(app);
    return (
      current.size === original.size &&
      Array.from(original).every(([key, file]) => current.get(key)?.stamp === file.stamp)
    );
  };
}

async function verifyExport(root, version) {
  const out = paths(root, version);
  if (!privateDirectory(out.dir) || !stat(out.app)?.isDirectory() || !regular(out.archive))
    throw Error("Unrecognized export.");
  const contents = manifest(out.sums);
  const before = NodeFS.lstatSync(out.archive, { bigint: true });
  const digest = await sha(out.archive);
  if (
    !contents.split("\n").includes(digest + "  " + out.zip) ||
    inspectApp(out.app).version !== version
  )
    throw Error("Package identity or checksum mismatch.");
  const unchanged = await verifyContents(out.app, out.archive);
  return () => {
    const now = NodeFS.lstatSync(out.archive, { bigint: true });
    return (
      privateDirectory(root) &&
      privateDirectory(out.dir) &&
      now.ino === before.ino &&
      now.ctimeNs === before.ctimeNs &&
      contents === manifest(out.sums) &&
      unchanged()
    );
  };
}

// The opt-in lives beside local exports, never inside a release. Resolve by
// volume UUID each time. A drive name or a stale /Volumes path isn't an identity.
function archiveId(root) {
  const config = NodePath.join(root, ".archive-volume");
  if (!stat(config)) return;
  const id = manifest(config).trim();
  if (stat(config).mode & 0o077 || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))
    throw Error("Invalid archive volume.");
  return id.toUpperCase();
}

function externalArchive(id, root) {
  const run = (exe, args, input) =>
    NodeChildProcess.execFileSync(exe, args, {
      input,
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 5000,
    });
  const plist = run("/usr/sbin/diskutil", ["info", "-plist", id]);
  const vol = JSON.parse(
    run("/usr/bin/plutil", ["-convert", "json", "-o", "-", "-"], plist).toString(),
  );
  if (
    vol.VolumeUUID !== id ||
    vol.Internal !== false ||
    !vol.WritableVolume ||
    vol.FilesystemType !== "apfs" ||
    !vol.MountPoint
  )
    throw Error("Archive disk unavailable.");
  const path = NodePath.join(vol.MountPoint, "Projects/glitchless-studio-archives/exports");
  if (
    !privateDirectory(path) ||
    stat(path).dev !== stat(vol.MountPoint).dev ||
    stat(path).dev === stat(root).dev
  )
    throw Error("Expected a private archive folder on the external disk.");
  return path;
}

// Record eligibility while we still have the signed app to compare to the ZIP.
// Never infer eligibility merely from a version number or a loose ZIP.
const ready = ".archive-ready";
function receipt(out, id) {
  return id + " " + NodeCrypto.createHash("sha256").update(manifest(out.sums)).digest("hex") + "\n";
}

function stamp(path) {
  const s = NodeFS.lstatSync(path, { bigint: true });
  return [s.dev, s.ino, s.ctimeNs, s.size].join(":");
}

async function archiveRelease(root, version, id, destination, apply, kept) {
  const out = paths(root, version);
  const marker = NodePath.join(out.dir, ready);
  const target = NodePath.join(destination, version);
  const text = manifest(out.sums);
  const names = text.split("\n").length === 4 ? [...sources, out.zip] : [out.zip];
  const files = [...names, "SHA256SUMS"].map((name) => NodePath.join(out.dir, name));
  // Dry runs can still have the expanded app in place of the receipt.
  const pending = !apply && stat(out.app);
  const finder = regular(NodePath.join(out.dir, ".DS_Store"));
  if (
    !privateDirectory(out.dir) ||
    !privateDirectory(destination) ||
    stat(target) ||
    !files.every(regular) ||
    (!pending && manifest(marker) !== receipt(out, id)) ||
    NodeFS.readdirSync(out.dir).length !== files.length + 1 + (finder ? 1 : 0) ||
    !idleDirectory(out.dir)
  )
    throw Error("Busy or unexpected export.");
  const watch = [out.dir, ...files, ...(pending ? [] : [marker])];
  const before = watch.map(stamp);
  const disk = stat(destination);
  const connected = () =>
    privateDirectory(destination) &&
    stat(destination).dev === disk.dev &&
    stat(destination).ino === disk.ino &&
    archiveId(root) === id;
  const checks = new Map();
  let verified = "";
  for (const name of names) {
    const digest = await sha(NodePath.join(out.dir, name));
    checks.set(name, digest);
    verified += digest + "  " + name + "\n";
  }
  if (text !== verified) throw Error("Checksum mismatch.");
  checks.set("SHA256SUMS", NodeCrypto.createHash("sha256").update(text).digest("hex"));
  const unchanged = () =>
    connected() &&
    privateDirectory(root) &&
    kept() &&
    watch.every((file, i) => stamp(file) === before[i]);
  if (!unchanged() || stat(target)) throw Error("Archive changed.");
  if (!apply) return;
  const temp = NodeFS.mkdtempSync(NodePath.join(destination, ".saving-" + version + "-"));
  const copies = new Map();
  try {
    for (const [name, digest] of checks) {
      const copy = NodePath.join(temp, name);
      NodeFS.copyFileSync(NodePath.join(out.dir, name), copy, NodeFS.constants.COPYFILE_EXCL);
      const fd = NodeFS.openSync(copy, NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW);
      try {
        NodeFS.fsyncSync(fd);
      } finally {
        NodeFS.closeSync(fd);
      }
      copies.set(name, stamp(copy));
      if (!regular(copy) || (await sha(copy)) !== digest)
        throw Error("Archive verification failed.");
    }
    if (!unchanged() || stat(target)) throw Error("Export changed.");
    NodeFS.renameSync(temp, target);
  } finally {
    if (connected() && stat(temp)) NodeFS.rmSync(temp, { recursive: true });
  }
  if (
    !idleDirectory(out.dir) ||
    !unchanged() ||
    !privateDirectory(target) ||
    !Array.from(copies).every(([name, saved]) => stamp(NodePath.join(target, name)) === saved)
  )
    throw Error("Export changed while archiving.");
  // Remove only the individual files just verified. Leave Finder metadata alone.
  for (const file of [...files, marker]) NodeFS.unlinkSync(file);
  if (!finder) NodeFS.rmdirSync(out.dir);
}

async function prune(root, apply, current, findArchive = externalArchive) {
  const results = [];
  let id;
  try {
    id = archiveId(root);
  } catch {
    results.push({ name: ".archive-volume", state: "archiving disabled (invalid setting)" });
  }
  const versions = NodeFS.readdirSync(root)
    .filter(
      (v) =>
        release.test(v) &&
        stat(NodePath.join(root, v))?.isDirectory() &&
        (stat(paths(root, v).app) || (id && stat(NodePath.join(root, v, ready)))),
    )
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  if (versions.length <= 2) return results;
  const keep = [];
  const kept = () => keep.length === 2 && keep.every((check) => check());
  for (const version of versions) {
    const out = paths(root, version);
    const name = version + "/" + bundle;
    if (stat(out.app)) {
      try {
        const unchanged = await verifyExport(root, version);
        if (keep.length < 2) {
          keep.push(unchanged);
          continue;
        }
        if (version === current || !idleDirectory(out.app) || !kept() || !unchanged()) {
          results.push({ name, state: "retained (busy or changed)" });
          continue;
        }
        if (apply) {
          if (id && !stat(NodePath.join(out.dir, ready)))
            NodeFS.writeFileSync(NodePath.join(out.dir, ready), receipt(out, id), {
              flag: "wx",
              mode: 0o600,
            });
          NodeFS.rmSync(out.app, { recursive: true });
        }
        results.push({ name, state: apply ? "removed" : "would remove" });
      } catch {
        results.push({ name, state: "retained (could not verify)" });
        continue;
      }
    }
    if (!id || keep.length < 2 || version === current) continue;
    let destination;
    try {
      destination = findArchive(id, root);
    } catch {
      destination = null;
    }
    if (!destination) {
      results.push({ name: version, state: "retained (archive drive unavailable)" });
      continue;
    }
    try {
      await archiveRelease(root, version, id, destination, apply, kept);
      results.push({ name: version, state: apply ? "archived" : "would archive" });
    } catch {
      results.push({ name: version, state: "retained (busy, changed or archive not verified)" });
    }
  }
  return results;
}

export async function cleanPreviewExports(root, { apply = false, findArchive } = {}) {
  if (!privateDirectory(root)) return [];
  const run = () => prune(root, apply, undefined, findArchive);
  return apply ? withPreviewLock(root, run) : run();
}

export async function exportPreview(app, root, work) {
  const { version } = inspectApp(app);
  const out = paths(root, version);
  const prior = checkExportTarget(root, version);
  const archive = NodePath.join(work, out.zip);
  const sums = NodePath.join(work, "SHA256SUMS");
  if (stat(archive) || stat(sums)) throw Error("Expected an empty packaging area.");
  command("/usr/bin/ditto", ["-c", "-k", "--keepParent", "--norsrc", app, archive]);
  const unchanged = await verifyContents(app, archive);
  NodeFS.writeFileSync(sums, prior + (await sha(archive)) + "  " + out.zip + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  if (!stat(root)) NodeFS.mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!privateDirectory(root) || stat(root).dev !== stat(work).dev)
    throw Error("Use a private local export folder on the temporary volume.");
  return withPreviewLock(root, async () => {
    if (checkExportTarget(root, version) !== prior || !unchanged())
      throw Error("Export changed during packaging.");
    if (!stat(out.dir)) NodeFS.mkdirSync(out.dir, { mode: 0o700 });
    NodeFS.renameSync(archive, out.archive);
    try {
      NodeFS.renameSync(app, out.app);
      try {
        NodeFS.renameSync(sums, out.sums);
      } catch (error) {
        NodeFS.renameSync(out.app, app);
        throw error;
      }
    } catch (error) {
      NodeFS.renameSync(out.archive, archive);
      throw error;
    }
    return { app: out.app, cleanup: await prune(root, true, version) };
  });
}
