// oxlint-disable-next-line effecttsgo/node-builtin-import -- Hash the model streams without buffering them in memory.
import * as NodeCrypto from "node:crypto";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import manifest from "./glitchless-human.json" with { type: "json" };

type Model = { readonly url: string; readonly sha256: string; readonly bytes: number };
export type HumanKit = {
  readonly version: string;
  readonly files: Readonly<Record<string, string>>;
  readonly models: Readonly<Record<string, Model>>;
};

export const humanDirectory = "packages/glitchless-tools/human";

class HumanKitError extends Schema.TaggedError<HumanKitError>()("HumanKitError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

const invalid = (name: string) =>
  new HumanKitError({ message: "Missing or changed Glitchless Human file " + name });

const verifiedInput = Effect.fn("human.verifiedInput")(function* (root: string, name: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(root, name);
  if (
    (yield* fs.lstat(file)).type !== "File" ||
    (yield* fs.realPath(file)) !== path.join(yield* fs.realPath(root), name)
  ) {
    return yield* invalid(name);
  }
  return file;
});

// This runs only on the packaging host. Never put the download path in the game tool.
const download = Effect.fn("human.download")(function* (
  name: string,
  model: Model,
  target: string,
) {
  const fs = yield* FileSystem.FileSystem;
  if (!/^https:\/\/(?:huggingface\.co|github\.com)\//u.test(model.url)) return yield* invalid(name);
  yield* Effect.log("Fetching Glitchless Human build input " + name);
  const response = yield* HttpClient.get(model.url).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
  );
  let remaining = model.bytes;
  yield* response.stream.pipe(
    Stream.tap((chunk) => {
      remaining -= chunk.byteLength;
      return remaining < 0 ? Effect.fail(invalid(name)) : Effect.void;
    }),
    Stream.run(fs.sink(target, { flag: "wx" })),
  );
  if (remaining !== 0) return yield* invalid(name);
});

// Verify the staged bytes and then the unpacked bytes after electron-builder has applied exclusions.
export const verifyHumanKit = Effect.fn("human.verify")(function* (
  root: string,
  kit: HumanKit = manifest,
) {
  const fs = yield* FileSystem.FileSystem;
  for (const [name, entry] of Object.entries({ ...kit.files, ...kit.models })) {
    const file = yield* verifiedInput(root, name);
    const hash = NodeCrypto.createHash("sha256");
    yield* fs
      .stream(file)
      .pipe(Stream.runForEach((chunk) => Effect.sync(() => hash.update(chunk))));
    if (hash.digest("hex") !== (typeof entry === "string" ? entry : entry.sha256)) {
      return yield* invalid(name);
    }
  }
  yield* Effect.log("Verified Glitchless Human " + kit.version + " including offline models.");
});

export const stageHumanKit = Effect.fn("human.stage")(function* (
  source: string,
  target: string,
  kit: HumanKit = manifest,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const models = yield* Config.String("GLITCHLESS_HUMAN_MODELS").pipe(Config.withDefault(""));
  // The kit can sit beside local experiments. Only copy inventoried paths, including every notice.
  for (const [name, entry] of Object.entries({ ...kit.files, ...kit.models })) {
    if (
      !/^[\w.-]+(?:\/[\w.-]+)*$/u.test(name) ||
      name.split("/").some((s) => s === "." || s === "..")
    ) {
      return yield* invalid(name);
    }
    const dest = path.join(target, name);
    yield* fs.makeDirectory(path.dirname(dest), { recursive: true });
    if (typeof entry !== "string" && !models && !(yield* fs.exists(path.join(source, name)))) {
      yield* download(name, entry, dest).pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.timeout("5 minutes"),
        Effect.mapError(
          (cause) =>
            new HumanKitError({
              cause,
              message:
                "Could not download " +
                name +
                ". Retry packaging or set GLITCHLESS_HUMAN_MODELS to a prepared runtime directory.",
            }),
        ),
      );
    } else {
      const offline = typeof entry !== "string" && models;
      const origin = yield* verifiedInput(
        offline || source,
        offline ? name.replace(/^runtime\//u, "") : name,
      );
      yield* fs.copyFile(origin, dest);
    }
    yield* fs.chmod(dest, name === "bin/glitchless-human" ? 0o755 : 0o644);
  }
  yield* verifyHumanKit(target, kit);
});
