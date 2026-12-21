import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import afterSign from "./mac-after-sign.ts";
import { parseUpdateManifest, serializeUpdateManifest } from "./lib/update-manifest.ts";
import {
  artifactsFor,
  checkMacUpdatePermissions,
  packageEnvironment,
  releaseTarget,
  verifyDigests,
} from "./glitchless-release.ts";

const local = { signed: false, repository: "" };

it("preserves an AppImage's embedded block map but rejects invalid lengths", () => {
  const manifest = [
    "version: 1.0.0",
    "files:",
    "  - url: Glitchless-Build-x64.AppImage",
    "    sha512: example",
    "    size: 500",
    "    blockMapSize: 64",
    "  - url: Glitchless-Build-1.0.0-amd64.deb",
    "    sha512: example2",
    "    size: 550",
    "releaseDate: '2026-12-17T12:10:05Z'",
  ].join("\n");
  const parse = (text: string) => parseUpdateManifest(text, "latest-linux.yml", "Linux");
  const result = parse(manifest);
  assert.equal(result.files[0]?.blockMapSize, 64);
  assert.isUndefined(result.files[1]?.blockMapSize);
  assert.deepEqual(parse(serializeUpdateManifest(result, { platformLabel: "Linux" })), result);
  for (const bad of ["0", "-1", "497", "64\n    blockMapSize: 21"]) {
    assert.throws(() => parse(manifest.replace("64\n  - url", bad + "\n  - url")));
  }
});

it.effect("selects native desktop installers and excludes debug reports", () =>
  Effect.gen(function* () {
    for (const [os, expected, exts] of [
      ["darwin", "mac", ["dmg", "zip"]],
      ["linux", "linux", ["AppImage", "deb"]],
      ["win32", "win", ["exe"]],
    ] as const) {
      const target = yield* releaseTarget(os, "x64", local);
      assert.equal(target.platform, expected);
      const pkg = exts.map((ext) => "Glitchless-Build-1.0.0-x64." + ext);
      assert.deepEqual(
        yield* artifactsFor(target, [...pkg, "builder-debug.yml", "other.zip"], false),
        pkg,
      );
      assert.isTrue(yield* Effect.isFailure(artifactsFor(target, pkg.slice(1), false)));
      assert.isTrue(yield* Effect.isFailure(artifactsFor(target, pkg, true)));
    }
  }),
);

it.effect("keeps local builds away from distribution credentials and upstream updates", () =>
  Effect.gen(function* () {
    const opts = { ...local, repository: "owner/build" };
    for (const host of ["darwin", "win32"] as const) {
      assert.isTrue(yield* Effect.isFailure(releaseTarget(host, "arm64", opts)));
      yield* releaseTarget(host, "arm64", { ...opts, signed: true });
    }
    assert.isTrue(
      yield* Effect.isFailure(
        releaseTarget("linux", "x64", { ...local, repository: "pingdotgg/T3code" }),
      ),
    );
    assert.isTrue(
      yield* Effect.isFailure(
        releaseTarget("linux", "x64", { ...local, repository: "../secrets" }),
      ),
    );
    const env = packageEnvironment(
      {
        CSC_LINK: "example",
        GLITCHLESS_MAC_TEAM_ID: "ABC1234567",
        APPLE_KEYCHAIN_PROFILE: "example",
        AZURE_CLIENT_ID: "example",
        GITHUB_TOKEN: "example",
        T3CODE_DESKTOP_SIGNED: "true",
        GLITCHLESS_RELEASE_REPOSITORY: "other/project",
        VITE_HTTP_URL: "example",
      },
      local,
    );
    assert.propertyVal(env, "GLITCHLESS_MAC_TEAM_ID", "ABC1234567");
    assert.equal(env.GLITCHLESS_RELEASE_REPOSITORY, "");
    assert.equal(env.GLITCHLESS_SMOKE_PACKAGED, "1");
    assert.notInclude(Object.values(env), "example");
    assert.isFalse("T3CODE_DESKTOP_SIGNED" in env);
  }),
);

it.effect("rejects mismatched digests and version in a generated feed", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped();
    const exe = "Glitchless-Build-1.0.0-x64.exe";
    const names = [exe, "latest.yml"];
    yield* fs.writeFileString(path.join(dir, exe), "abc");
    yield* fs.writeFileString(
      path.join(dir, "latest.yml"),
      [
        "version: 1.0.0",
        "files:",
        "  - url: " + exe,
        "    sha512: 3a81oZNherrMQXNJriBBMRLm+k6JqX6iCp7u5ktV05ohkpkqJ0/BqDa6PCOj/uu9RU1EI2Q86A4qmslPpUyknw==",
        "    size: 3",
        "releaseDate: '2026-12-17T12:10:05Z'",
      ].join("\n"),
    );
    assert.include(
      yield* verifyDigests(dir, names, "1.0.0"),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    assert.isTrue(yield* Effect.isFailure(verifyDigests(dir, names, "1.0.1")));
    yield* fs.writeFileString(path.join(dir, exe), "abd");
    assert.isTrue(yield* Effect.isFailure(verifyDigests(dir, names, "1.0.0")));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("keeps a Mac update usable when ShipIt installs it as root", () =>
  Effect.gen(function* () {
    if ((yield* HostProcess.Platform) === "win32") return;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const appOutDir = yield* fs.makeTempDirectoryScoped();
    const productFilename = "Glitchless Build";
    const app = path.join(appOutDir, productFilename + ".app");
    const bin = path.join(app, "Contents", "MacOS");
    const main = path.join(bin, productFilename);
    const resource = path.join(app, "Contents", "CodeResources");
    const outside = path.join(appOutDir, "outside");
    yield* fs.makeDirectory(bin, { recursive: true });
    yield* fs.chmod(app, 0o700);
    for (const file of [main, resource, outside]) {
      yield* fs.writeFileString(file, "test");
      yield* fs.chmod(file, file === main ? 0o700 : 0o600);
    }
    yield* fs.symlink(outside, path.join(bin, "linked"));
    const check = checkMacUpdatePermissions(app);
    assert.isTrue(yield* Effect.isFailure(check));
    yield* Effect.promise(() =>
      afterSign({ appOutDir, packager: { appInfo: { productFilename } } }),
    );
    yield* check;
    const mode = (file: string) => fs.stat(file).pipe(Effect.map((stat) => stat.mode & 0o7777));
    assert.equal(yield* mode(app), 0o755);
    assert.equal(yield* mode(main), 0o755);
    assert.equal(yield* mode(resource), 0o644);
    assert.equal(yield* mode(outside), 0o600);
    yield* fs.chmod(resource, 0o600);
    assert.isTrue(yield* Effect.isFailure(check));
    assert.equal(yield* mode(resource), 0o600);
    yield* fs.chmod(resource, 0o644);
    yield* fs.chmod(main, 0o644);
    assert.isTrue(yield* Effect.isFailure(check));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
