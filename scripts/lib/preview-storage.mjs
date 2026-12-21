import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import * as NodeChildProcess from "node:child_process";

// Keep packaging probes outside node_modules' ancestor tree. Each checkout
// can reclaim its own scratch directories after a crash, never another's.
const project = NodeFS.realpathSync(NodePath.resolve(import.meta.dirname, "../.."));
const identity = NodeCrypto.createHash("sha256").update(project).digest("hex").slice(0, 20);
const owner = ".glitchless-disposable";
const prefix = "glitchless-build-" + identity;
export function storageRoot() {
  const root = NodePath.join(NodeFS.realpathSync(NodeOS.tmpdir()), prefix);
  NodeFS.mkdirSync(root, { recursive: true, mode: 0o700 });
  const stat = NodeFS.lstatSync(root);
  if (
    !stat.isDirectory() ||
    (process.getuid && (stat.uid !== process.getuid() || stat.mode & 0o077))
  ) {
    throw Error("Refusing a linked or shared scratch folder.");
  }
  return root;
}

function ownership(dir) {
  try {
    const name = NodePath.basename(dir);
    if (!/^(?:pack|qa)-[A-Za-z0-9]{6}$/.test(name) || NodePath.dirname(dir) !== storageRoot())
      return;
    const marker = NodePath.join(dir, owner);
    const d = NodeFS.lstatSync(dir),
      m = NodeFS.lstatSync(marker);
    if (
      !d.isDirectory() ||
      !m.isFile() ||
      m.nlink !== 1 ||
      m.size > 512 ||
      (process.getuid && (d.uid !== process.getuid() || m.uid !== d.uid || d.mode & 0o077))
    )
      return;
    const { v, token, pid } = JSON.parse(NodeFS.readFileSync(marker, "utf8"));
    if (v !== 1 || token !== identity + "-" + name || !Number.isSafeInteger(pid) || pid < 1) return;
    return { pid, created: m.mtimeMs };
  } catch {
    return;
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code !== "ESRCH";
  }
}

// A surviving renderer or packager can outlive the process in the marker.
// Treat uncertain ownership and unavailable scanners as busy.
export function idleDirectory(dir) {
  const probe = NodeChildProcess.spawnSync("/usr/sbin/lsof", ["-nP", "-t", "+D", dir], {
    encoding: "utf8",
    timeout: 30000,
  });
  return !probe.error && probe.status === 1 && !probe.stdout && !probe.stderr;
}

export async function withBuildScratch(kind, fn) {
  if (kind !== "qa" && kind !== "pack") throw Error("Unknown temporary workspace type");
  const dir = NodeFS.mkdtempSync(NodePath.join(storageRoot(), kind + "-"));
  NodeFS.writeFileSync(
    NodePath.join(dir, owner),
    JSON.stringify({
      v: 1,
      token: identity + "-" + NodePath.basename(dir),
      pid: process.pid,
    }),
    { flag: "wx", mode: 0o600 },
  );
  try {
    return await fn(dir);
  } finally {
    if (ownership(dir)?.pid === process.pid && idleDirectory(dir)) {
      NodeFS.rmSync(dir, { recursive: true, maxRetries: 3 });
    } else {
      console.warn(
        "A scratch directory is still in use or ownership changed. Run studio:clean later.",
      );
    }
  }
}

export function cleanStaleScratch({ apply = false } = {}) {
  const root = storageRoot(),
    results = [];
  for (const name of NodeFS.readdirSync(root)) {
    const dir = NodePath.join(root, name),
      lease = ownership(dir);
    if (!lease) continue;
    const eligible =
      Date.now() - lease.created > 3600000 && !alive(lease.pid) && idleDirectory(dir);
    if (eligible && apply && ownership(dir)?.pid === lease.pid) {
      NodeFS.rmSync(dir, { recursive: true, maxRetries: 3 });
      results.push({ name, state: "removed" });
    } else results.push({ name, state: eligible ? "would remove" : "retained" });
  }
  return results;
}

// Run synchronously so a normal error or interrupt unwinds through the
// scratch finalizer. Only the launched process gets disposable paths.
export function command(file, args, options = {}) {
  const result = NodeChildProcess.spawnSync(file, args, {
    stdio: "inherit",
    cwd: project,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw Error(NodePath.basename(file) + " stopped (" + (result.signal ?? result.status) + ")");
}
