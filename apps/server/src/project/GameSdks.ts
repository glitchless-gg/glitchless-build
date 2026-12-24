// oxlint-disable-next-line effecttsgo/node-builtin-import -- npm integrity and Git blob IDs need SHA-512 and SHA-1.
import * as NodeCrypto from "node:crypto";
import * as NodeZlib from "node:zlib";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  declaredSdkVersion,
  includeSdkFile,
  isSdkPatch,
  nativeSdkEngines,
  nativeSdks,
  newestSdk,
  NPM_SDK_URL,
  npmSdkVersions,
  sdkFileEncoding,
  sdkTags,
  tagsUrl,
  type NativeSdkEngine,
} from "./gameSdkSources.ts";
import { bundledBrowserSdkRoot } from "./NewGame.ts";

const CHECK_INTERVAL = "6 hours";
const RETRY_INTERVAL = "15 minutes";
const REQUEST_TIMEOUT = "20 seconds";
const MAX_FILES = 300;
const MAX_BYTES = 8 * 1024 * 1024;

export type GameSdkEngine = NativeSdkEngine | "web";
type SdkFiles = Readonly<Record<string, string>>;

export class GameSdkUpdateError extends Schema.TaggedError<GameSdkUpdateError>()(
  "GameSdkUpdateError",
  {
    engine: Schema.String,
    stage: Schema.Literals(["bundled", "lookup", "download", "verify"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Could not update the ${this.engine} game SDK (${this.stage}).`;
  }
}

const isGameSdkUpdateError = Schema.is(GameSdkUpdateError);

/**
 * Patch releases of the SDKs that new games receive. The default knows of none,
 * so without the live layer every game gets the bundled SDK.
 */
export class GameSdks extends Context.Reference<{
  /** A verified patch newer than the bundled SDK. Reads the local cache, never the network. */
  readonly update: (engine: GameSdkEngine) => Effect.Effect<SdkFiles | undefined>;
  /** Fetches published patches into the cache. False when trying again soon could help. */
  readonly refresh: Effect.Effect<boolean>;
}>("t3/project/GameSdks", {
  defaultValue: () => ({ update: () => Effect.undefined, refresh: Effect.succeed(true) }),
}) {}

const CachedSdk = Schema.fromJsonString(
  Schema.Struct({ version: Schema.String, files: Schema.Record(Schema.String, Schema.String) }),
);
const decodeCache = Schema.decodeEffect(CachedSdk);
const encodeCache = Schema.encodeEffect(CachedSdk);
const decodePackage = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({ name: Schema.Literal("glitchless"), version: Schema.String }),
  ),
);
const decodeNpm = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      "dist-tags": Schema.Struct({ latest: Schema.String }),
      versions: Schema.Record(
        Schema.String,
        Schema.Struct({
          deprecated: Schema.optional(Schema.Unknown),
          dist: Schema.Struct({ integrity: Schema.optional(Schema.String) }),
        }),
      ),
    }),
  ),
);
const decodeTree = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      truncated: Schema.Literal(false),
      tree: Schema.Array(
        Schema.Struct({
          path: Schema.String,
          mode: Schema.String,
          type: Schema.String,
          sha: Schema.String,
          size: Schema.optional(Schema.Number),
        }),
      ),
    }),
  ),
);

/** Regular files in an npm tarball, by path. Other entry types are ignored. */
function readTarball(archive: Uint8Array): Map<string, string> {
  const tar = NodeZlib.gunzipSync(archive, { maxOutputLength: MAX_BYTES });
  const field = (at: number, length: number) =>
    tar.toString("utf8", at, at + length).replace(/\0[\s\S]*$/, "");
  const files = new Map<string, string>();
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    const size = Number.parseInt(field(at + 124, 12).trim() || "0", 8);
    if (!Number.isSafeInteger(size) || size < 0 || at + 512 + size > tar.length)
      throw new Error("Unreadable package archive");
    const prefix = field(at + 345, 155);
    const type = field(at + 156, 1);
    if (type === "" || type === "0")
      files.set(
        (prefix ? prefix + "/" : "") + field(at, 100),
        tar.toString("utf8", at + 512, at + 512 + size),
      );
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const http = yield* HttpClient.HttpClient;
  const cacheFile = (engine: GameSdkEngine) => path.join(stateDir, "game-sdks", engine + ".json");

  const bundledVersion = Effect.fn("GameSdks.bundledVersion")(
    function* (engine: GameSdkEngine) {
      if (engine === "web") {
        const file = path.join(bundledBrowserSdkRoot(path), "package.json");
        return (yield* decodePackage(yield* fs.readFileString(file))).version;
      }
      const { default: kits } = yield* Effect.promise(
        () => import("./nativeKits.generated.json", { with: { type: "json" } }),
      );
      return declaredSdkVersion(engine, kits[engine]) ?? "";
    },
    (effect, engine) =>
      effect.pipe(
        Effect.mapError((cause) => new GameSdkUpdateError({ engine, stage: "bundled", cause })),
      ),
  );

  // A newer Build can bundle a later SDK than an old cache holds, so compare on every read.
  const cached = Effect.fn("GameSdks.cached")(
    function* (engine: GameSdkEngine, bundled: string) {
      const sdk = yield* decodeCache(yield* fs.readFileString(cacheFile(engine)));
      const usable = yield* Effect.try({
        try: () =>
          engine === "web"
            ? !!sdk.files["glitchless.js"] && !!sdk.files.LICENSE
            : declaredSdkVersion(engine, sdk.files) === sdk.version &&
              Object.keys(sdk.files).every((name) => name === "LICENSE" || includeSdkFile(name)),
        catch: (cause) => new GameSdkUpdateError({ engine, stage: "verify", cause }),
      });
      return usable && isSdkPatch(bundled, sdk.version) ? sdk : undefined;
    },
    Effect.catchCause(() => Effect.undefined),
  );

  const get = (url: string, accept = "*/*") =>
    http.execute(HttpClientRequest.get(url, { headers: { accept } })).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.arrayBuffer),
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.map((body) => Buffer.from(body)),
    );
  const fetchWeb = Effect.fn("GameSdks.fetchWeb")(function* (
    version: string,
    integrity: string | undefined,
  ) {
    const engine = "web";
    const failed = (stage: "download" | "verify") => (cause: unknown) =>
      new GameSdkUpdateError({ engine, stage, cause });
    const archive = yield* get(`${NPM_SDK_URL}/-/glitchless-${version}.tgz`).pipe(
      Effect.mapError(failed("download")),
    );
    const digest = "sha512-" + NodeCrypto.createHash("sha512").update(archive).digest("base64");
    if (integrity !== digest) return yield* new GameSdkUpdateError({ engine, stage: "verify" });
    const files = yield* Effect.try({ try: () => readTarball(archive), catch: failed("verify") });
    const manifest = yield* decodePackage(files.get("package/package.json") ?? "").pipe(
      Effect.mapError(failed("verify")),
    );
    const source = files.get("package/dist/glitchless.js");
    const license = files.get("package/LICENSE");
    if (manifest.version !== version || !source || !license)
      return yield* new GameSdkUpdateError({ engine, stage: "verify" });
    return { "glitchless.js": source, LICENSE: license };
  });

  const fetchNative = Effect.fn("GameSdks.fetchNative")(function* (
    engine: NativeSdkEngine,
    version: string,
    commit: string,
  ) {
    const { repo, releaseRoot, docs } = nativeSdks[engine];
    const failed = (stage: "download" | "verify") => (cause: unknown) =>
      new GameSdkUpdateError({ engine, stage, cause });
    const { tree } = yield* get(
      `https://api.github.com/repos/${repo}/git/trees/${commit}?recursive=1`,
      "application/vnd.github+json",
    ).pipe(
      Effect.mapError(failed("download")),
      Effect.flatMap((body) => decodeTree(body.toString("utf8"))),
      Effect.mapError(failed("verify")),
    );
    const entries = new Map(tree.map((entry) => [entry.path, entry]));
    const wanted = yield* Effect.try({
      try: () => {
        const names = new Map<string, string>();
        for (const entry of tree) {
          if (entry.type === "tree" || !entry.path.startsWith(releaseRoot + "/")) continue;
          const name = entry.path.slice(releaseRoot.length + 1);
          if (includeSdkFile(name)) names.set(name, entry.path);
        }
        for (const [name, file] of Object.entries(docs)) names.set(name, file);
        if (!names.has("LICENSE.md")) names.set("LICENSE", "LICENSE");
        let bytes = 0;
        const files = [...names].map(([name, file]) => {
          const entry = entries.get(file);
          // Modes 120000 and 160000 are a symlink and a submodule.
          if (entry?.type !== "blob" || !/^100(?:644|755)$/.test(entry.mode))
            throw new Error("Unexpected SDK path " + file);
          bytes += entry.size ?? Infinity;
          return { name, file, sha: entry.sha };
        });
        if (files.length > MAX_FILES || bytes > MAX_BYTES) throw new Error("Unexpected SDK size");
        return files;
      },
      catch: failed("verify"),
    });
    const downloaded = yield* Effect.forEach(
      wanted,
      ({ name, file, sha }) =>
        get(
          `https://raw.githubusercontent.com/${repo}/${commit}/` +
            file.split("/").map(encodeURIComponent).join("/"),
        ).pipe(
          Effect.mapError(failed("download")),
          Effect.flatMap((body) =>
            NodeCrypto.createHash("sha1")
              .update(`blob ${body.length}\0`)
              .update(body)
              .digest("hex") === sha
              ? Effect.succeed([name, body.toString(sdkFileEncoding(name))] as const)
              : Effect.fail(new GameSdkUpdateError({ engine, stage: "verify" })),
          ),
        ),
      { concurrency: 6 },
    );
    const files = Object.fromEntries(downloaded);
    if (declaredSdkVersion(engine, files) !== version)
      return yield* new GameSdkUpdateError({ engine, stage: "verify" });
    return files;
  });

  const updateEngine = Effect.fn("GameSdks.updateEngine")(function* (
    engine: GameSdkEngine,
    published: Iterable<string>,
    download: (version: string) => Effect.Effect<SdkFiles, GameSdkUpdateError>,
  ) {
    const bundled = yield* bundledVersion(engine);
    const version = newestSdk([...published].filter((each) => isSdkPatch(bundled, each)));
    const file = cacheFile(engine);
    // Also how a withdrawn release stops reaching new games.
    if (!version) return yield* fs.remove(file, { force: true });
    if ((yield* cached(engine, bundled))?.version === version) return;
    const contents = yield* encodeCache({ version, files: yield* download(version) });
    yield* writeFileStringAtomically({ filePath: file, contents });
  });

  const refreshWeb = Effect.gen(function* () {
    const metadata = yield* get(NPM_SDK_URL, "application/vnd.npm.install-v1+json").pipe(
      Effect.flatMap((body) => decodeNpm(body.toString("utf8"))),
      Effect.mapError((cause) => new GameSdkUpdateError({ engine: "web", stage: "lookup", cause })),
    );
    yield* updateEngine("web", npmSdkVersions(metadata), (version) =>
      fetchWeb(version, metadata.versions[version]?.dist.integrity),
    );
  });

  const refreshNative = Effect.fn("GameSdks.refreshNative")(function* (repo: string) {
    const refs = yield* get(tagsUrl(repo)).pipe(
      Effect.mapError((cause) => new GameSdkUpdateError({ engine: repo, stage: "lookup", cause })),
    );
    const engines = nativeSdkEngines.filter((engine) => nativeSdks[engine].repo === repo);
    return yield* Effect.forEach(engines, (engine) => {
      const tags = sdkTags(refs.toString("utf8"), nativeSdks[engine].tagPrefix);
      return settle(
        updateEngine(engine, tags.keys(), (version) =>
          fetchNative(engine, version, tags.get(version)!),
        ),
      );
    }).pipe(Effect.map((results) => results.every(Boolean)));
  });

  // Sources are independent: one that is down must not hold back the others.
  const settle = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.map((result) => result !== false),
      Effect.catch((error) =>
        // Fetching a refused release again soon gives the same answer.
        Effect.logWarning("Keeping the current game SDK", error).pipe(
          Effect.as(isGameSdkUpdateError(error) && error.stage === "verify"),
        ),
      ),
    );

  const refresh = Effect.fn("GameSdks.refresh")(
    function* () {
      if (!(yield* settings.getSettings).enableProviderUpdateChecks) return true;
      const repos = new Set(nativeSdkEngines.map((engine) => nativeSdks[engine].repo));
      const results = yield* Effect.all(
        [settle(refreshWeb), ...[...repos].map((repo) => settle(refreshNative(repo)))],
        { concurrency: "unbounded" },
      );
      return results.every(Boolean);
    },
    Effect.catch((error) =>
      Effect.logWarning("Could not check for game SDK updates", error).pipe(Effect.as(false)),
    ),
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
  );

  const update = Effect.fn("GameSdks.update")(
    function* (engine: GameSdkEngine) {
      return (yield* cached(engine, yield* bundledVersion(engine)))?.files;
    },
    Effect.catchCause(() => Effect.undefined),
  );

  return { update, refresh: refresh() };
});

// Checks in the background, so creating a game never waits for the network.
export const layer = Layer.effect(
  GameSdks,
  Effect.gen(function* () {
    const sdks = yield* make;
    yield* sdks.refresh.pipe(
      Effect.flatMap((ok) => Effect.sleep(ok ? CHECK_INTERVAL : RETRY_INTERVAL)),
      Effect.forever,
      Effect.forkScoped,
    );
    return sdks;
  }),
);
