import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { inspectApp, sha, stagePreview } from "./lib/mac-preview.mjs";
import { macVerificationArgs } from "./lib/mac-signing.ts";
import { cleanPreviewExports, exportPreview } from "./lib/preview-exports.mjs";
import { createDesktopSmokeProfile } from "./lib/desktop-smoke-profile.ts";
import { withBuildScratch, cleanStaleScratch, storageRoot } from "./lib/preview-storage.mjs";

// These are macOS integration tests using real codesign, ditto and lockf.
const mac = (name, fn) => {
  if (NodeOS.type() === "Darwin") NodeTest.test(name, fn);
};
const appName = "Glitchless Build.app";
mac("isolates smoke tests from the login Keychain, provider secrets and installed profiles", () => {
  const profile = createDesktopSmokeProfile();
  const other = createDesktopSmokeProfile();
  try {
    NodeAssert.notEqual(profile.home, other.home);
    NodeAssert.notEqual(profile.home, NodeOS.homedir());
    NodeAssert.equal(NodeFS.lstatSync(profile.home).mode & 0o077, 0);
    NodeAssert.equal(profile.env.HOME, profile.home);
    NodeAssert.equal(profile.env.CFFIXED_USER_HOME, profile.home);
    NodeAssert.equal(profile.env.GLITCHLESS_BUILD_DESKTOP_HOME, profile.t3Home);
    NodeAssert.equal(profile.env.T3CODE_HOME, profile.t3Home);
    NodeAssert.equal(profile.env.TMPDIR, profile.home);
    NodeAssert.equal(NodePath.dirname(profile.t3Home), profile.home);
    NodeAssert.ok(!("CURSOR_API_KEY" in profile.env));
    NodeAssert.ok(!("NODE_OPTIONS" in profile.env));
    NodeAssert.ok(
      profile.args.includes("--user-data-dir=" + NodePath.join(profile.home, "chromium")),
    );
    NodeAssert.ok(profile.args.includes("--use-mock-keychain"));
    NodeAssert.ok(!profile.args.includes("--no-sandbox"));
  } finally {
    profile.dispose();
    other.dispose();
  }
  NodeAssert.ok(!NodeFS.existsSync(profile.home));
  NodeAssert.ok(!NodeFS.existsSync(other.home));
});

const template = NodePath.resolve(
  import.meta.dirname,
  "../apps/desktop/resources/glitchless-update.sh",
);
const stub = (root, v) => {
  const app = NodePath.join(root, appName),
    contents = NodePath.join(app, "Contents");
  NodeFS.mkdirSync(NodePath.join(contents, "MacOS"), { recursive: true });
  NodeFS.copyFileSync("/usr/bin/true", NodePath.join(contents, "MacOS/Preview"));
  NodeFS.writeFileSync(
    NodePath.join(contents, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
 <plist version="1.0"><dict>
 <key>CFBundleIdentifier</key><string>gg.glitchless.build</string>
 <key>CFBundleExecutable</key><string>Preview</string>
 <key>CFBundleShortVersionString</key><string>${v}</string>
 <key>CFBundleVersion</key><string>${v}</string>
 <key>CFBundlePackageType</key><string>APPL</string>
 </dict></plist>`,
  );
  NodeChildProcess.execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", app], {
    stdio: "pipe",
  });
  return app;
};
async function setup(t) {
  const work = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "gb-mac-test-"));
  t.after(() => NodeFS.rmSync(work, { recursive: true, force: true }));
  const home = NodePath.join(work, "Test Home"),
    apps = NodePath.join(home, "Applications");
  const target = stub(apps, "1.0.1"),
    next = stub(NodePath.join(work, "new"), "1.0.2");
  const staged = await stagePreview(next, home, work);
  const store = NodePath.dirname(staged.archive);
  const run = (file, ...args) =>
    NodeChildProcess.spawnSync("/bin/bash", ["-p", file, ...args], {
      cwd: home,
      encoding: "utf8",
      env: { HOME: home, GLITCHLESS_INSTALL_ONLY: "1" },
      timeout: 45000,
    });
  const good = (file, ...args) => {
    const r = run(file, ...args);
    NodeAssert.equal(r.status, 0, r.stderr + " " + r.stdout);
  };
  const previous = () =>
    NodeFS.readdirSync(store)
      .filter((n) => n.startsWith("previous."))
      .map((n) => NodePath.join(store, n));
  const leftover = () => NodeFS.readdirSync(store).filter((n) => n.startsWith("stage."));
  return { ...staged, target, home, work, store, run, good, previous, leftover };
}

mac(
  "upgrades, retains one rollback, switches back and forward offline, handles launch cleanup",
  async (t) => {
    const { store, target, archive, from, to, launcher, rollback, good, previous, leftover, home } =
      await setup(t);
    const legacy = NodePath.join(store, "previous.12345678");
    // Legacy ad hoc installs can still be upgraded. The same signature must
    // never qualify a new package as a Developer ID signed app.
    const adHoc = NodeChildProcess.spawnSync(
      "/usr/bin/codesign",
      macVerificationArgs(target, "ABC1234567", "gg.glitchless.build"),
    );
    NodeAssert.equal(adHoc.status, 3);
    stub(legacy, "1.0.0");
    const notes = NodePath.join(store, "previous.12345679");
    NodeFS.mkdirSync(notes);
    NodeFS.writeFileSync(NodePath.join(notes, "keep"), "mine");
    const userFile = NodePath.join(home, "save");
    NodeFS.writeFileSync(userFile, "abc");
    const link = NodePath.join(store, "stage.11111111");
    NodeFS.symlinkSync(home, link);
    const unrelated = NodePath.join(store, "personal.zip");
    NodeFS.writeFileSync(unrelated, "mine");
    const zip = NodeFS.readFileSync(archive);
    good(launcher);
    NodeAssert.deepEqual(inspectApp(target), to);
    NodeAssert.equal(NodeFS.existsSync(archive), false);
    NodeAssert.equal(NodeFS.existsSync(legacy), false);
    const backups = previous().filter((d) => d !== notes);
    NodeAssert.equal(backups.length, 1);
    NodeAssert.deepEqual(inspectApp(NodePath.join(backups[0], appName)), from);
    NodeAssert.deepEqual(leftover(), ["stage.11111111"]);
    NodeAssert.ok(NodeFS.existsSync(NodePath.join(notes, "keep")));
    NodeAssert.ok(NodeFS.existsSync(unrelated));
    NodeAssert.equal(NodeFS.readFileSync(userFile, "utf8"), "abc");
    NodeFS.writeFileSync(archive, zip);
    const temp = NodePath.join(store, "stage.12345678");
    NodeFS.mkdirSync(temp);
    NodeFS.writeFileSync(NodePath.join(temp, ".build-owner"), "Glitchless Build staging 1\n");
    NodeFS.mkdirSync(NodePath.join(temp, "incoming"));
    good(template, "--maintain");
    NodeAssert.equal(NodeFS.existsSync(temp), false);
    NodeAssert.equal(NodeFS.existsSync(archive), false);
    good(rollback);
    NodeAssert.deepEqual(inspectApp(target), from);
    good(launcher);
    NodeAssert.deepEqual(inspectApp(target), to);
    good(launcher);
    NodeAssert.deepEqual(inspectApp(target), to);
    NodeAssert.equal(previous().filter((d) => d !== notes).length, 1);
  },
);

mac(
  "refuses corrupted downloads, open files and symlinked inputs without touching the installed copy",
  async (t) => {
    const { store, target, archive, from, launcher, run, previous, leftover, home } =
      await setup(t);
    const saved = NodePath.join(home, "payload");
    NodeFS.renameSync(archive, saved);
    NodeFS.symlinkSync(saved, archive);
    NodeAssert.notEqual(run(launcher).status, 0);
    NodeFS.unlinkSync(archive);
    NodeFS.copyFileSync(saved, archive);
    const fd = NodeFS.openSync(NodePath.join(target, "Contents/Info.plist"), "r");
    try {
      NodeAssert.notEqual(run(launcher).status, 0);
    } finally {
      NodeFS.closeSync(fd);
    }
    NodeFS.writeFileSync(archive, "bad");
    const bad = run(launcher);
    NodeAssert.notEqual(bad.status, 0);
    NodeAssert.match(bad.stderr, /checksum/i);
    NodeAssert.deepEqual(previous(), []);
    NodeAssert.deepEqual(leftover(), []);
    NodeAssert.deepEqual(inspectApp(target), from);
    const moved = store + "-other";
    NodeFS.renameSync(store, moved);
    NodeFS.symlinkSync(moved, store);
    NodeAssert.notEqual(run(launcher).status, 0);
    NodeAssert.deepEqual(inspectApp(target), from);
  },
);

mac(
  "can explicitly replace a verified older pending preview without running the installer",
  async (t) => {
    const { target, home, work, archive, from, good, previous, store } = await setup(t);
    const next = stub(NodePath.join(work, "next"), "1.0.3");
    const notes = NodePath.join(store, "manual.zip");
    NodeFS.writeFileSync(notes, "keep");
    const newer = await stagePreview(next, home, work, { replacePending: true });
    NodeAssert.deepEqual(inspectApp(target), from);
    NodeAssert.equal(NodeFS.existsSync(archive), false);
    NodeAssert.equal(NodeFS.readFileSync(notes, "utf8"), "keep");
    NodeAssert.equal(previous().length, 0);
    good(newer.launcher);
    NodeAssert.deepEqual(inspectApp(target), newer.to);
    good(newer.rollback);
    NodeAssert.deepEqual(inspectApp(target), from);
  },
);

mac("preserves mismatched, modified, same-version and busy pending installers", async (t) => {
  const { target, home, work, archive, from, launcher, rollback, store } = await setup(t);
  const before = NodeFS.readFileSync(launcher);
  const next = stub(NodePath.join(work, "next"), "1.0.3");
  const replace = () => stagePreview(next, home, work, { replacePending: true });
  await NodeAssert.rejects(
    stagePreview(NodePath.join(work, "new", appName), home, work, { replacePending: true }),
    /pending installer/,
  );
  NodeFS.appendFileSync(rollback, "# modified\n");
  await NodeAssert.rejects(replace(), /pending installer/);
  NodeFS.writeFileSync(rollback, before);
  const zip = NodeFS.readFileSync(archive);
  NodeFS.appendFileSync(archive, "changed");
  await NodeAssert.rejects(replace(), /pending installer/);
  NodeFS.writeFileSync(archive, zip);
  const fd = NodeFS.openSync(NodePath.join(store, ".preview.lock"), "a");
  try {
    NodeChildProcess.execFileSync("/usr/bin/lockf", ["-st", "0", "3"], {
      stdio: ["ignore", "ignore", "pipe", fd],
    });
    await NodeAssert.rejects(replace(), /in progress/);
  } finally {
    NodeFS.closeSync(fd);
  }
  NodeAssert.deepEqual(NodeFS.readFileSync(launcher), before);
  NodeAssert.deepEqual(NodeFS.readFileSync(rollback), before);
  NodeAssert.deepEqual(NodeFS.readFileSync(archive), zip);
  NodeAssert.deepEqual(inspectApp(target), from);
});

mac("recovers the exact saved version after interruption between app renames", async (t) => {
  const { store, target, archive, from, to, launcher, good, previous } = await setup(t);
  const slot = NodePath.join(store, "previous.11111111");
  NodeFS.mkdirSync(slot);
  NodeFS.writeFileSync(
    NodePath.join(slot, "restore-for"),
    [to.hash, from.version, from.hash, "-"].join(" ") + "\n",
  );
  NodeFS.renameSync(target, NodePath.join(slot, appName));
  good(launcher);
  NodeAssert.deepEqual(inspectApp(target), from);
  NodeAssert.equal(previous().length, 0);
  NodeAssert.ok(NodeFS.existsSync(archive));
  good(launcher);
  NodeAssert.deepEqual(inspectApp(target), to);
});

mac("recovers interrupted offline swaps and updates from a rolled-back release", async (t) => {
  const { target, store, launcher, rollback, from, to, previous, good, home, work } =
    await setup(t);
  const newer = stub(NodePath.join(work, "newer"), "1.0.3");
  await NodeAssert.rejects(stagePreview(newer, home, work), /pending installer/);
  good(launcher);
  for (const [command, before, after] of [
    [rollback, to, from],
    [launcher, from, to],
  ]) {
    // Simulate a power loss after parking the installed app, with its
    // verified counterpart already in a second slot, and no ZIP on disk.
    const slot = NodeFS.mkdtempSync(NodePath.join(store, "previous.AA"));
    NodeFS.writeFileSync(
      NodePath.join(slot, "restore-for"),
      [after.hash, before.version, before.hash, "-"].join(" ") + "\n",
    );
    NodeFS.renameSync(target, NodePath.join(slot, appName));
    good(command);
    NodeAssert.deepEqual(inspectApp(target), before);
    NodeAssert.equal(previous().length, 1);
    good(command);
    NodeAssert.deepEqual(inspectApp(target), after);
    NodeAssert.equal(previous().length, 1);
  }
  good(rollback);
  const next = await stagePreview(newer, home, work);
  NodeAssert.deepEqual(next.from, from);
  good(next.launcher);
  NodeAssert.deepEqual(inspectApp(target), next.to);
  NodeAssert.equal(previous().length, 1);
  NodeAssert.deepEqual(inspectApp(NodePath.join(previous()[0], appName)), from);
  NodeAssert.equal(NodeFS.existsSync(next.archive), false);
});

mac(
  "cleans temporary builds and QA on success or error and refuses active or unknown work",
  async (t) => {
    let ok, failed;
    await withBuildScratch("pack", (dir) => {
      ok = dir;
    });
    NodeAssert.ok(!NodeFS.existsSync(ok));
    await NodeAssert.rejects(
      withBuildScratch("qa", (dir) => {
        failed = dir;
        throw Error("failed test");
      }),
      /failed test/,
    );
    NodeAssert.ok(!NodeFS.existsSync(failed));
    const keep = NodeFS.mkdtempSync(NodePath.join(storageRoot(), "qa-"));
    t.after(() => NodeFS.rmSync(keep, { recursive: true, force: true }));
    NodeFS.writeFileSync(NodePath.join(keep, "source"), "untouched");
    await withBuildScratch("qa", (dir) => {
      const owner = NodePath.join(dir, ".glitchless-disposable");
      const before = new Date(1);
      NodeFS.utimesSync(owner, before, before);
      const result = cleanStaleScratch();
      NodeAssert.equal(result.find((x) => x.name === NodePath.basename(dir)).state, "retained");
      NodeAssert.ok(!result.find((x) => x.name === NodePath.basename(keep)));
    });
  },
);

mac(
  "packaging keeps two signed previews in numeric order and retires only idle archived duplicates",
  async () => {
    await withBuildScratch("pack", async (work) => {
      const root = NodePath.join(work, "exports");
      const build = (v) =>
        exportPreview(stub(NodeFS.mkdtempSync(NodePath.join(work, "build-")), v), root, work);
      const first = await build("1.0.8");
      const second = await build("1.0.9");
      const third = await build("1.0.10");
      NodeAssert.deepEqual(third.cleanup, [{ name: "1.0.8/" + appName, state: "removed" }]);
      NodeAssert.ok(!NodeFS.existsSync(first.app));
      const zip = NodePath.join(root, "1.0.8", "Glitchless-Build-1.0.8-arm64.zip");
      NodeAssert.ok(
        NodeFS.readFileSync(NodePath.join(root, "1.0.8/SHA256SUMS"), "utf8").includes(
          await sha(zip),
        ),
      );
      const open = NodeFS.openSync(NodePath.join(second.app, "Contents/MacOS/Preview"), "r");
      try {
        const fourth = await build("1.0.11");
        NodeAssert.equal(fourth.cleanup[0]?.state, "retained (busy or changed)");
        NodeAssert.equal(inspectApp(second.app).version, "1.0.9");
        NodeAssert.equal(inspectApp(fourth.app).version, "1.0.11");
      } finally {
        NodeFS.closeSync(open);
      }
      NodeAssert.equal((await cleanPreviewExports(root))[0]?.state, "would remove");
      NodeAssert.ok(NodeFS.existsSync(second.app));
      NodeAssert.equal((await cleanPreviewExports(root, { apply: true }))[0]?.state, "removed");
      NodeAssert.ok(!NodeFS.existsSync(second.app));
      NodeAssert.equal(inspectApp(third.app).version, "1.0.10");
      NodeAssert.deepEqual(await cleanPreviewExports(root, { apply: true }), []);
    });
  },
);

mac(
  "an incomplete, altered or linked handoff never triggers deletion or loses its other files",
  async () => {
    await withBuildScratch("pack", async (work) => {
      const root = NodePath.join(work, "exports");
      const build = (v) =>
        exportPreview(stub(NodeFS.mkdtempSync(NodePath.join(work, "build-")), v), root, work);
      const folder = NodePath.join(root, "1.0.1");
      NodeFS.mkdirSync(folder, { recursive: true, mode: 0o700 });
      let prior = "";
      for (const name of ["glitchless-build-source.tar.gz", "glitchless-build-skills.zip"]) {
        const path = NodePath.join(folder, name);
        NodeFS.writeFileSync(path, "preserve");
        prior += (await sha(path)) + "  " + name + "\n";
      }
      const sums = NodePath.join(folder, "SHA256SUMS");
      NodeFS.writeFileSync(sums, prior);
      const first = await build("1.0.1");
      NodeAssert.ok(NodeFS.readFileSync(sums, "utf8").startsWith(prior));
      const second = await build("1.0.2");
      await NodeAssert.rejects(build("1.0.2"), /Preserving existing/);
      const elsewhere = NodePath.join(work, "other");
      stub(elsewhere, "1.0.3");
      NodeFS.symlinkSync(elsewhere, NodePath.join(root, "1.0.3"));
      await NodeAssert.rejects(build("1.0.3"), /Preserving existing/);
      const failed = stub(NodePath.join(work, "bad"), "1.0.4");
      NodeFS.unlinkSync(NodePath.join(failed, "Contents/Info.plist"));
      await NodeAssert.rejects(exportPreview(failed, root, work), /Expected a local app/);
      NodeAssert.ok(NodeFS.existsSync(first.app));
      const zip = NodePath.join(folder, "Glitchless-Build-1.0.1-arm64.zip");
      const saved = NodeFS.readFileSync(zip);
      NodeFS.writeFileSync(zip, "incomplete");
      await build("1.0.4");
      NodeAssert.ok(NodeFS.existsSync(first.app));
      NodeFS.writeFileSync(zip, saved);
      const orig = NodePath.join(work, "safe");
      NodeFS.renameSync(first.app, orig);
      NodeFS.symlinkSync(orig, first.app);
      await cleanPreviewExports(root, { apply: true });
      NodeAssert.ok(NodeFS.lstatSync(first.app).isSymbolicLink());
      NodeFS.unlinkSync(first.app);
      const changed = stub(folder, "1.0.1");
      NodeFS.mkdirSync(NodePath.join(changed, "Contents/Resources"));
      NodeFS.writeFileSync(NodePath.join(changed, "Contents/Resources/note"), "keep");
      NodeChildProcess.execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", changed], {
        stdio: "pipe",
      });
      NodeAssert.equal(inspectApp(changed).version, "1.0.1");
      const result = await cleanPreviewExports(root, { apply: true });
      NodeAssert.equal(result[0]?.state, "retained (could not verify)");
      NodeAssert.equal(
        NodeFS.readFileSync(NodePath.join(changed, "Contents/Resources/note"), "utf8"),
        "keep",
      );
      NodeAssert.ok(NodeFS.existsSync(second.app));
      NodeAssert.equal(
        NodeFS.readFileSync(NodePath.join(folder, "glitchless-build-skills.zip"), "utf8"),
        "preserve",
      );
      NodeAssert.equal(inspectApp(NodePath.join(elsewhere, appName)).version, "1.0.3");
    });
  },
);

mac(
  "only verified, idle, superseded handoffs move to the opted-in archive, including after reconnect",
  async () => {
    await withBuildScratch("pack", async (work) => {
      const root = NodePath.join(work, "exports");
      const external = NodePath.join(work, "saved");
      NodeFS.mkdirSync(external, { mode: 0o700 });
      const build = (v) =>
        exportPreview(stub(NodeFS.mkdtempSync(NodePath.join(work, "build-")), v), root, work);
      const first = NodePath.join(root, "1.0.1");
      NodeFS.mkdirSync(first, { recursive: true, mode: 0o700 });
      const source = NodePath.join(first, "glitchless-build-source.tar.gz");
      const sums = NodePath.join(first, "SHA256SUMS");
      for (const name of ["glitchless-build-source.tar.gz", "glitchless-build-skills.zip"]) {
        const path = NodePath.join(first, name);
        NodeFS.writeFileSync(path, "original");
        NodeFS.appendFileSync(sums, (await sha(path)) + "  " + name + "\n");
      }
      const old = await build("1.0.1");
      const prior = await build("1.0.2");
      const id = "00000000-0000-0000-0000-000000000001";
      const config = NodePath.join(root, ".archive-volume");
      NodeFS.writeFileSync(config, id + "\n", { mode: 0o600 });
      const newest = await build("1.0.3");
      NodeAssert.ok(!NodeFS.existsSync(old.app));
      NodeAssert.ok(NodeFS.existsSync(source));
      NodeAssert.match(newest.cleanup.at(-1).state, /drive unavailable/);
      const findArchive = (uuid) => {
        NodeAssert.equal(uuid, id);
        return external;
      };
      const run = (apply = true) => cleanPreviewExports(root, { apply, findArchive });
      const saved = NodePath.join(external, "1.0.1");
      NodeAssert.equal((await run(false)).at(-1).state, "would archive");
      NodeAssert.ok(!NodeFS.existsSync(saved));
      NodeFS.writeFileSync(source, "edited");
      NodeAssert.match((await run()).at(-1).state, /retained/);
      NodeAssert.ok(!NodeFS.existsSync(saved));
      NodeFS.writeFileSync(source, "original");
      NodeFS.symlinkSync(external, saved);
      NodeAssert.match((await run()).at(-1).state, /retained/);
      NodeFS.unlinkSync(saved);
      const open = NodeFS.openSync(source, "r");
      try {
        NodeAssert.match((await run()).at(-1).state, /retained/);
        NodeAssert.ok(NodeFS.existsSync(source));
      } finally {
        NodeFS.closeSync(open);
      }
      const original = NodeFS.readFileSync(sums, "utf8");
      NodeAssert.equal((await run()).at(-1).state, "archived");
      NodeAssert.ok(!NodeFS.existsSync(first));
      NodeAssert.equal(NodeFS.readFileSync(NodePath.join(saved, "SHA256SUMS"), "utf8"), original);
      for (const line of original.trim().split("\n")) {
        NodeAssert.equal(await sha(NodePath.join(saved, line.slice(66))), line.slice(0, 64));
      }
      NodeAssert.deepEqual(NodeFS.readdirSync(external), ["1.0.1"]);
      NodeAssert.ok(NodeFS.existsSync(prior.app) && NodeFS.existsSync(newest.app));
      NodeAssert.deepEqual(await run(), []);
    });
  },
);
