// oxlint-disable-next-line effecttsgo/node-builtin-import -- builds the npm and Git digests the service checks.
import * as NodeCrypto from "node:crypto";
import * as NodeZlib from "node:zlib";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { HttpClient, HttpClientResponse } from "effect/http";

import serverPackage from "../../package.json" with { type: "json" };
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GameSdks from "./GameSdks.ts";
import { declaredSdkVersion, tagsUrl } from "./gameSdkSources.ts";
import kits from "./nativeKits.generated.json" with { type: "json" };
import { createPlaytestKit, createStarter } from "./NewGame.ts";

const next = (version: string, part: "minor" | "patch") => {
  const [major, minor, patch] = version.split(".").map(Number) as [number, number, number];
  return part === "patch" ? `${major}.${minor}.${patch + 1}` : `${major}.${minor + 1}.0`;
};
const bundled = {
  web: serverPackage.dependencies.glitchless,
  godot: declaredSdkVersion("godot", kits.godot)!,
};
const patch = { web: next(bundled.web, "patch"), godot: next(bundled.godot, "patch") };
const commit = "a".repeat(40);
const mirror = "glitchless-gg/glitchless-godot";

function tarball(files: Record<string, string>) {
  const blocks = Object.entries(files).flatMap(([name, text]) => {
    const body = Buffer.from(text);
    const header = Buffer.alloc(512);
    header.write(name);
    header.write(body.length.toString(8).padStart(11, "0"), 124);
    header.write("0", 156);
    return [header, body, Buffer.alloc((512 - (body.length % 512)) % 512)];
  });
  return NodeZlib.gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

/** What npm and GitHub serve, by URL. Anything missing answers 404. */
type Published = Map<string, Buffer | string>;

function publishWeb(published: Published, version: string, integrity?: string) {
  const archive = tarball({
    "package/package.json": JSON.stringify({ name: "glitchless", version }),
    "package/dist/glitchless.js": `/* web ${version} */`,
    "package/LICENSE": "MIT",
  });
  const digest = "sha512-" + NodeCrypto.createHash("sha512").update(archive).digest("base64");
  const npm = "https://registry.npmjs.org/glitchless";
  published.set(`${npm}/-/glitchless-${version}.tgz`, archive);
  published.set(
    npm,
    JSON.stringify({
      "dist-tags": { latest: version },
      versions: { [version]: { dist: { integrity: integrity ?? digest } } },
    }),
  );
}

function publishGodot(
  published: Published,
  version: string,
  options: { declared?: string; tamper?: boolean; extra?: { path: string; mode: string } } = {},
) {
  const files: Record<string, string> = Object.fromEntries(
    Object.entries({
      ...kits.godot,
      "plugin.cfg": kits.godot["plugin.cfg"].replace(bundled.godot, options.declared ?? version),
    }).map(([name, text]) => [name === "LICENSE" ? name : "addons/glitchless/" + name, text]),
  );
  const tree = Object.entries(files).map(([path, text]) => {
    const body = Buffer.from(text);
    published.set(
      `https://raw.githubusercontent.com/${mirror}/${commit}/${path}`,
      options.tamper && path.endsWith("/glitchless.gd") ? text + "\n# changed" : text,
    );
    const sha = NodeCrypto.createHash("sha1")
      .update(`blob ${body.length}\0`)
      .update(body)
      .digest("hex");
    return { path, mode: "100644", type: "blob", sha, size: body.length };
  });
  if (options.extra) tree.push({ ...options.extra, type: "blob", sha: commit, size: 1 });
  published.set(tagsUrl(mirror), `003f${commit} refs/tags/v${version}\n`);
  published.set(
    `https://api.github.com/repos/${mirror}/git/trees/${commit}?recursive=1`,
    JSON.stringify({ truncated: false, tree }),
  );
}

const withSdks = <A, E>(
  body: (input: {
    readonly published: Published;
    readonly requests: string[];
    readonly baseDir: string;
    readonly sdks: Effect.Success<typeof GameSdks.make>;
  }) => Effect.Effect<
    A,
    E,
    NodeServices.NodeServices | ServerConfig.ServerConfig | ServerSettings.ServerSettingsService
  >,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-game-sdks-" });
    const published: Published = new Map();
    const requests: string[] = [];
    const http = HttpClient.make((request) => {
      requests.push(request.url);
      const found = published.get(request.url);
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(typeof found === "string" ? found : found && new Uint8Array(found), {
            status: found === undefined ? 404 : 200,
          }),
        ),
      );
    });
    return yield* Effect.gen(function* () {
      const sdks = yield* GameSdks.make;
      return yield* body({ published, requests, baseDir, sdks });
    }).pipe(
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.provide(
        Layer.merge(ServerSettings.layerTest(), ServerConfig.layerTest(baseDir, baseDir)),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect("gives new games a published patch and leaves existing games alone", () =>
  withSdks(({ published, requests, baseDir, sdks }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = (name: string) => {
        const cwd = path.join(baseDir, name);
        return fs.makeDirectory(path.join(cwd, "assets"), { recursive: true }).pipe(Effect.as(cwd));
      };
      const read = (cwd: string, file: string) => fs.readFileString(path.join(cwd, file));
      const plugin = "addons/glitchless/plugin.cfg";
      const web = "assets/glitchless.js";

      const godot = yield* folder("godot");
      const browser = yield* folder("browser");
      yield* createStarter(fs, path, godot, "godot", true, sdks);
      yield* createStarter(fs, path, browser, "web", true, sdks);
      const before = [yield* read(godot, plugin), yield* read(browser, web)];
      assert.include(before[0], `version="${bundled.godot}"`);

      publishGodot(published, patch.godot);
      publishWeb(published, patch.web);
      // Unity, Unreal and Roblox tags are unreachable here, which must not hold these back.
      assert.isFalse(yield* sdks.refresh);

      const version = yield* fs.makeTempDirectory({ directory: godot, prefix: "playable-" });
      yield* createPlaytestKit(fs, path, version, "godot", sdks);
      assert.include(yield* read(version, plugin), `version="${patch.godot}"`);
      const page = yield* fs.makeTempDirectory({ directory: browser, prefix: "playable-" });
      yield* createPlaytestKit(fs, path, page, "web", sdks);
      assert.include(yield* read(page, web), `/* web ${patch.web} */`);

      yield* Effect.flip(createPlaytestKit(fs, path, godot, "godot", sdks));
      assert.deepEqual([yield* read(godot, plugin), yield* read(browser, web)], before);

      // A cached patch is not downloaded again.
      requests.length = 0;
      yield* sdks.refresh;
      assert.isFalse(requests.some((url) => /raw\.githubusercontent|\.tgz$/.test(url)));

      // Once the network is gone the verified patch stays in use.
      published.clear();
      yield* sdks.refresh;
      assert.isDefined(yield* sdks.update("godot"));
      assert.isDefined(yield* sdks.update("web"));

      // Withdrawing the release returns new games to the bundled SDK.
      publishGodot(published, bundled.godot);
      yield* sdks.refresh;
      assert.isUndefined(yield* sdks.update("godot"));
    }),
  ),
);

it.effect("leaves a new minor version for the next Build release", () =>
  withSdks(({ published, requests, sdks }) =>
    Effect.gen(function* () {
      publishGodot(published, next(bundled.godot, "minor"));
      publishWeb(published, next(bundled.web, "minor"));
      yield* sdks.refresh;
      assert.isUndefined(yield* sdks.update("godot"));
      assert.isUndefined(yield* sdks.update("web"));
      assert.isFalse(requests.some((url) => /raw\.githubusercontent|\.tgz$/.test(url)));
    }),
  ),
);

it.effect("refuses a release that fails verification", () =>
  withSdks(({ published, sdks }) =>
    Effect.gen(function* () {
      publishWeb(published, patch.web, "sha512-" + "A".repeat(86) + "==");
      yield* sdks.refresh;
      assert.isUndefined(yield* sdks.update("web"));
      for (const release of [
        { tamper: true },
        { declared: bundled.godot },
        { extra: { path: "addons/glitchless/run.sh", mode: "100755" } },
        { extra: { path: "addons/glitchless/link.gd", mode: "120000" } },
      ]) {
        publishGodot(published, patch.godot, release);
        yield* sdks.refresh;
        assert.isUndefined(yield* sdks.update("godot"), JSON.stringify(release));
      }
    }),
  ),
);

it.effect("creates games offline from the bundled SDK, also with a damaged cache", () =>
  withSdks(({ requests, baseDir, sdks }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      assert.isFalse(yield* sdks.refresh);
      const { stateDir } = yield* ServerConfig.ServerConfig;
      yield* fs.makeDirectory(path.join(stateDir, "game-sdks"), { recursive: true });
      yield* fs.writeFileString(path.join(stateDir, "game-sdks", "godot.json"), '{"version":');
      requests.length = 0;
      yield* createPlaytestKit(fs, path, baseDir, "godot", sdks);
      assert.include(
        yield* fs.readFileString(path.join(baseDir, "addons/glitchless/plugin.cfg")),
        `version="${bundled.godot}"`,
      );
      assert.deepEqual(requests, []);

      const settings = yield* ServerSettings.ServerSettingsService;
      yield* settings.updateSettings({ enableProviderUpdateChecks: false });
      yield* sdks.refresh;
      assert.deepEqual(requests, []);
    }),
  ),
);
