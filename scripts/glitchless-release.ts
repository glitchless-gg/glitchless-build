#!/usr/bin/env node
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Hash multi-GB installers incrementally.
import * as NodeCrypto from "node:crypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Host from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import desktop from "../apps/desktop/package.json" with { type: "json" };
import { parseUpdateManifest } from "./lib/update-manifest.ts";
import { macSigningTeam, macVerificationArgs } from "./lib/mac-signing.ts";
import { verifyMacUpdatePermissions } from "./mac-after-sign.ts";

class ReleaseError extends Schema.TaggedError<ReleaseError>()("GlitchlessReleaseError", {
  message: Schema.String,
}) {}

const targets = {
  darwin: { platform: "mac", target: "dmg", formats: ["dmg", "zip"] },
  win32: { platform: "win", target: "nsis", formats: ["exe"] },
  linux: { platform: "linux", target: "AppImage", formats: ["AppImage", "deb"] },
} as const;

type Target = (typeof targets)[keyof typeof targets];
type Options = { signed: boolean; repository: string };

export const releaseTarget = Effect.fn("releaseTarget")(function* (
  os: NodeJS.Platform,
  arch: NodeJS.Architecture,
  { signed, repository }: Options,
) {
  if (
    (os !== "darwin" && os !== "linux" && os !== "win32") ||
    (arch !== "x64" && arch !== "arm64")
  ) {
    return yield* new ReleaseError({
      message: "Use a native macOS, Windows or Linux x64/arm64 runner.",
    });
  }
  if (signed && os === "linux") {
    return yield* new ReleaseError({
      message: "Sign Linux checksums separately with your distribution key.",
    });
  }
  if (
    repository &&
    (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9_][a-z0-9._-]{0,99}$/i.test(repository) ||
      repository.toLowerCase() === "pingdotgg/t3code")
  ) {
    return yield* new ReleaseError({
      message: "Use your own update repository in owner/name format.",
    });
  }
  if (repository && os !== "linux" && !signed) {
    return yield* new ReleaseError({
      message: "Update feeds require --signed for Mac notarization or Windows signing.",
    });
  }
  return targets[os];
});

export function packageEnvironment(input: NodeJS.ProcessEnv, options: Options) {
  const env: NodeJS.ProcessEnv = { ...input };
  for (const name of Object.keys(env)) {
    if (
      /^(?:GH_TOKEN$|GITHUB_TOKEN$|T3CODE_DESKTOP_|VITE_|T3CODE_CLERK_|T3CODE_RELAY_)/i.test(
        name,
      ) ||
      (!options.signed && /^(?:APPLE_|CSC_|WIN_CSC_|AZURE_)/i.test(name))
    )
      delete env[name];
  }
  return {
    ...env,
    VITE_GLITCHLESS_BUILD: "1",
    VITE_CLERK_PUBLISHABLE_KEY: "",
    T3CODE_CLERK_PUBLISHABLE_KEY: "",
    T3CODE_TELEMETRY_ENABLED: "false",
    GLITCHLESS_RELEASE_REPOSITORY: options.repository,
    GLITCHLESS_SMOKE_PACKAGED: "1",
    RAYON_NUM_THREADS: input.RAYON_NUM_THREADS || "4",
  };
}

const run = Effect.fn("release.run")(function* (
  cmd: string,
  args: string[],
  env: NodeJS.ProcessEnv,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const code = yield* spawner.exitCode(
    ChildProcess.make(cmd, args, {
      env,
      extendEnv: false,
      stdin: "ignore",
      stdout: "inherit",
      stderr: "inherit",
    }),
  );
  if (Number(code) !== 0) {
    return yield* new ReleaseError({ message: `${cmd} failed with exit code ${code}.` });
  }
});

export const artifactsFor = Effect.fn("artifactsFor")(function* (
  target: Target,
  files: string[],
  updates: boolean,
) {
  const artifacts: string[] = [];
  for (const ext of target.formats) {
    const matches = files.filter(
      (name) => /^Glitchless-Build-[a-zA-Z0-9._-]+$/.test(name) && name.endsWith("." + ext),
    );
    const first = matches[0];
    if (!first || matches.length !== 1) {
      return yield* new ReleaseError({
        message: `Expected exactly one Glitchless Build .${ext} file.`,
      });
    }
    artifacts.push(first);
    if (files.includes(first + ".blockmap")) artifacts.push(first + ".blockmap");
  }
  const manifests = files.filter((name) => /^latest(?:-[\w-]+)?\.yml$/.test(name));
  if (updates !== manifests.length > 0) {
    return yield* new ReleaseError({
      message: "Unexpected or missing update feed. Check the repository configuration.",
    });
  }
  return [...artifacts, ...manifests].sort();
});

export const checkMacUpdatePermissions = (app: string) =>
  Effect.tryPromise({
    try: () => verifyMacUpdatePermissions(app),
    catch: (cause) => new ReleaseError({ message: String(cause) }),
  });

const verifyMac = Effect.fn("verifyMac")(function* (
  folder: string,
  files: string[],
  work: string,
  signed: boolean,
  env: NodeJS.ProcessEnv,
) {
  const path = yield* Path.Path;
  const dmg = path.join(
    folder,
    files.find((f) => f.endsWith(".dmg"))!,
  );
  const zip = path.join(
    folder,
    files.find((f) => f.endsWith(".zip"))!,
  );
  const app = path.join(work, "Glitchless Build.app");
  yield* run("hdiutil", ["verify", dmg], env);
  yield* run("ditto", ["-x", "-k", zip, work], env);
  yield* checkMacUpdatePermissions(app);
  const team = yield* macSigningTeam();
  yield* run("/usr/bin/codesign", macVerificationArgs(app, team, "gg.glitchless.build"), env);
  yield* run("/usr/bin/codesign", macVerificationArgs(dmg, team), env);
  if (!signed) return;
  yield* run("xcrun", ["stapler", "validate", app], env);
  yield* run("spctl", ["--assess", "--type", "execute", app], env);
  const auth = env.APPLE_KEYCHAIN_PROFILE
    ? [
        "--keychain-profile",
        env.APPLE_KEYCHAIN_PROFILE,
        ...(env.APPLE_KEYCHAIN ? ["--keychain", env.APPLE_KEYCHAIN] : []),
      ]
    : [
        "--key",
        env.APPLE_API_KEY!,
        "--key-id",
        env.APPLE_API_KEY_ID!,
        "--issuer",
        env.APPLE_API_ISSUER!,
      ];
  yield* run("xcrun", ["notarytool", "submit", dmg, ...auth, "--wait"], env);
  yield* run("xcrun", ["stapler", "staple", dmg], env);
  yield* run("xcrun", ["stapler", "validate", dmg], env);
  yield* run(
    "spctl",
    ["--assess", "--type", "open", "--context", "context:primary-signature", dmg],
    env,
  );
});

const hashFile = Effect.fn("release.hashFile")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const sha256 = NodeCrypto.createHash("sha256");
  const sha512 = NodeCrypto.createHash("sha512");
  let size = 0;
  yield* fs.stream(file).pipe(
    Stream.runForEach((chunk) =>
      Effect.sync(() => {
        sha256.update(chunk);
        sha512.update(chunk);
        size += chunk.length;
      }),
    ),
  );
  if (!size) return yield* new ReleaseError({ message: "An empty release artifact was produced." });
  return { size, sha256: sha256.digest("hex"), sha512: sha512.digest("base64") };
});

export const verifyDigests = Effect.fn("release.verifyDigests")(function* (
  folder: string,
  names: string[],
  version: string,
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const hashes = new Map<string, { size: number; sha512: string }>();
  const checksums = [];
  for (const name of names) {
    const digest = yield* hashFile(path.join(folder, name));
    hashes.set(name, digest);
    checksums.push(digest.sha256 + "  " + name);
  }
  for (const name of names.filter((f) => f.endsWith(".yml"))) {
    const text = yield* fs.readFileString(path.join(folder, name));
    const feed = yield* Effect.try({
      try: () => parseUpdateManifest(text, name, "Glitchless Build"),
      catch: () => new ReleaseError({ message: "Invalid update metadata in " + name }),
    });
    if (feed.version !== version || feed.files.length === 0) {
      return yield* new ReleaseError({ message: "Update metadata doesn't match this version." });
    }
    for (const entry of feed.files) {
      const file = hashes.get(entry.url);
      if (!file || file.size !== entry.size || file.sha512 !== entry.sha512) {
        return yield* new ReleaseError({
          message: "Update metadata does not match the installer in " + name,
        });
      }
    }
  }
  return checksums.join("\n") + "\n";
});

// The download that another computer fetches when someone adds it over SSH.
const buildServer = Effect.fn("release.buildServer")(function* (input: {
  readonly platform: "mac" | "linux";
  readonly arch: "x64" | "arm64";
  readonly version: string;
  readonly work: string;
  readonly staging: string;
  readonly env: NodeJS.ProcessEnv;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const node = yield* Host.ExecutablePath;
  const { platform, arch, version, work, staging } = input;
  const env = {
    ...input.env,
    APP_VERSION: version,
    // macOS tar otherwise adds a `._` file beside each one with extended attributes.
    COPYFILE_DISABLE: "1",
  };
  yield* run("vp", ["run", "--filter", "t3", "build"], env);
  yield* run(node, ["apps/server/scripts/cli.ts", "build-exe"], env);
  // Built here with `env`, whose Rust flags keep the builder's own paths out of the binary.
  const monitor = path.join(work, "resource-monitor");
  const cargoTarget = path.join(work, "cargo");
  yield* run(
    "cargo",
    [
      "build",
      "--locked",
      "--release",
      "--manifest-path",
      "native/resource-monitor/Cargo.toml",
      "--target-dir",
      cargoTarget,
    ],
    env,
  );
  yield* fs.makeDirectory(monitor);
  yield* fs.copyFile(
    path.join(cargoTarget, "release/t3-resource-monitor"),
    path.join(monitor, "t3-resource-monitor"),
  );
  yield* fs.chmod(path.join(monitor, "t3-resource-monitor"), 0o755);
  // Cargo's own strip leaves Mac debug entries, which name the builder's folders.
  if (platform === "mac") {
    yield* run("strip", ["-S", path.join(monitor, "t3-resource-monitor")], env);
  }
  yield* run(
    node,
    [
      "scripts/build-cli-archive.ts",
      "--platform",
      platform,
      "--arch",
      arch,
      "--version",
      version,
      "--output-dir",
      staging,
      "--resource-monitor-dir",
      monitor,
    ],
    env,
  );
  const files = yield* fs.readDirectory(staging);
  const [archive] = files;
  if (!archive || files.length !== 1) {
    return yield* new ReleaseError({ message: "Expected exactly one server archive." });
  }
  yield* run(
    node,
    [
      "scripts/smoke-cli-archive.ts",
      "--archive",
      path.join(staging, archive),
      "--expect-version",
      version,
    ],
    env,
  );
  return files;
});

const release = Effect.fn("glitchlessRelease")(function* (
  options: Options & { intel: boolean; server: boolean },
) {
  const os = yield* Host.Platform;
  const hostArch = yield* Host.Architecture;
  if (options.intel && os !== "darwin") {
    return yield* new ReleaseError({ message: "--intel requires a Mac." });
  }
  const arch = options.intel ? "x64" : hostArch;
  const target = yield* releaseTarget(os, arch, options);
  if (options.server && (target.platform === "win" || (os === "darwin" && arch !== "arm64"))) {
    return yield* new ReleaseError({
      message: "--server requires Linux or an Apple silicon Mac.",
    });
  }
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const node = yield* Host.ExecutablePath;
  const input = yield* Host.Environment;
  if (input.T3CODE_DESKTOP_UNTRUSTED_BUNDLE) {
    return yield* new ReleaseError({ message: "Cannot package or launch an untrusted bundle." });
  }
  const env: NodeJS.ProcessEnv = packageEnvironment(input, options);
  // Rust panic locations otherwise include the developer's home and Cargo registry.
  const home = yield* Host.HomeDirectory;
  const cargo = input.CARGO_HOME || path.join(home, ".cargo");
  env.CARGO_ENCODED_RUSTFLAGS = [
    ...(os === "win32" ? ["-C", "target-feature=+crt-static"] : []),
    "--remap-path-prefix=" + home + "=/home/build",
    "--remap-path-prefix=" + cargo + "=/cargo",
    "--remap-path-prefix=" + path.resolve(".") + "=/source",
  ].join("\u001f");
  // Chromium cache files can embed the per-user Darwin temporary directory.
  if (os === "darwin") env.TMPDIR = "/tmp";
  const { version } = desktop;
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    return yield* new ReleaseError({
      message: "Set a stable numeric version in apps/desktop/package.json.",
    });
  }
  if (
    options.signed &&
    os === "darwin" &&
    (env.APPLE_ID ||
      env.APPLE_APP_SPECIFIC_PASSWORD ||
      !(
        env.APPLE_KEYCHAIN_PROFILE ||
        (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER)
      ) ||
      (env.APPLE_KEYCHAIN_PROFILE && env.APPLE_API_KEY))
  ) {
    return yield* new ReleaseError({
      message:
        "Select one notarytool keychain profile or App Store Connect API key. See the release guide.",
    });
  }
  const root = path.resolve("release", version);
  const destination = path.join(
    root,
    (options.server ? "server-" : "") + target.platform + "-" + arch,
  );
  if (yield* fs.exists(destination)) {
    return yield* new ReleaseError({
      message: "Preserving the existing candidate at " + destination,
    });
  }
  for (const location of [".", "apps/desktop", "apps/web", "apps/server"]) {
    const entries = yield* fs.readDirectory(location);
    if (entries.some((name) => /^\.env(?:\.|$)/i.test(name) && name !== ".env.example")) {
      return yield* new ReleaseError({
        message: "Package a clean checkout without local .env overrides.",
      });
    }
  }
  for (const privatePath of [
    "apps/web/src/components/game-tools/provider-marks",
    "apps/web/src/components/device/licensed-models",
    "apps/web/src/components/mcp/logos",
  ]) {
    if (yield* fs.exists(privatePath)) {
      return yield* new ReleaseError({
        message: "Use the reviewed source export without private assets.",
      });
    }
  }
  yield* fs.makeDirectory(root, { recursive: true });
  const temp = yield* fs.makeTempDirectoryScoped({ directory: root, prefix: ".candidate-" });
  const staging = path.join(temp, "artifacts");
  for (const check of ["build-game-skills", "build-game-sdks"]) {
    yield* run(
      node,
      ["scripts/" + check + ".mjs"],
      packageEnvironment(input, { signed: false, repository: "" }),
    );
  }
  const finish = Effect.fn("release.finish")(function* (files: string[]) {
    const checksums = yield* verifyDigests(staging, files, version);
    const output = path.join(temp, "verified");
    yield* fs.makeDirectory(output);
    for (const name of files) yield* fs.rename(path.join(staging, name), path.join(output, name));
    yield* fs.writeFileString(path.join(output, "SHA256SUMS"), checksums);
    yield* fs.rename(output, destination);
    yield* Effect.log(
      `Verified ${options.signed ? "signed" : "local"} candidate at ${destination}`,
    );
  });
  if (options.server && target.platform !== "win" && (arch === "x64" || arch === "arm64")) {
    const { platform } = target;
    yield* finish(yield* buildServer({ platform, arch, version, work: temp, staging, env }));
    return;
  }
  yield* run(
    node,
    [
      "scripts/build-desktop-artifact.ts",
      "--platform",
      target.platform,
      "--target",
      target.target,
      "--arch",
      arch,
      "--build-version",
      version,
      "--output-dir",
      staging,
      ...(options.signed ? ["--signed"] : []),
    ],
    env,
  );
  const files = yield* artifactsFor(
    target,
    yield* fs.readDirectory(staging),
    Boolean(options.repository),
  );
  if (os === "darwin") {
    yield* verifyMac(staging, files, path.join(temp, "extracted"), options.signed, env);
  } else if (os === "win32" && options.signed) {
    yield* run(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "if ((Get-AuthenticodeSignature -LiteralPath $env:BUILD_INSTALLER).Status -ne 'Valid') { exit 1 }",
      ],
      {
        ...env,
        BUILD_INSTALLER: path.join(
          staging,
          files.find((f) => f.endsWith(".exe"))!,
        ),
      },
    );
  } else if (os === "linux") {
    yield* run(
      "dpkg-deb",
      [
        "--info",
        path.join(
          staging,
          files.find((f) => f.endsWith(".deb"))!,
        ),
      ],
      env,
    );
  }
  yield* finish(files);
});

const command = Command.make(
  "studio:release",
  {
    intel: Flag.Boolean("intel").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Build the Intel Mac package. Requires Rosetta on Apple silicon."),
    ),
    server: Flag.Boolean("server").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Build only the server that other computers install over SSH."),
    ),
    signed: Flag.Boolean("signed").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Also notarize the Developer ID signed Mac app and disk image, or use Azure signing on Windows.",
      ),
    ),
    repository: Flag.String("repository").pipe(
      Flag.withDescription("Optional GitHub owner/name for update checks. Does not publish."),
      Flag.withDefault(""),
    ),
  },
  release,
);

if (import.meta.main) {
  Command.run(command, { version: desktop.version }).pipe(
    Effect.scoped,
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
