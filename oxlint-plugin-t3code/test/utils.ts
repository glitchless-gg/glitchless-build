import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as NodeModule from "node:module";

// oxlint is only a transitive dependency (via vite-plus), so its bin placement
// varies by package manager: pnpm hoists it into the virtual store, while
// other layouts expose vite-plus's LSP-only wrapper instead. Resolve the real
// package through vite-plus rather than hardcoding either layout, and do it at
const oxlintPackageJsonPath = NodeModule.createRequire(
  NodeModule.createRequire(import.meta.url).resolve("vite-plus/package.json"),
).resolve("oxlint/package.json");

class OxlintBatchFailure extends Schema.TaggedError<OxlintBatchFailure>()("OxlintBatchFailure", {
  exitCode: Schema.Number,
  stdout: Schema.String,
  stderr: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

const encodeOxlintConfig = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const decodeOxlintReport = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      number_of_files: Schema.Number,
      diagnostics: Schema.Array(
        Schema.Struct({
          message: Schema.String,
          code: Schema.optional(Schema.String),
          help: Schema.optional(Schema.String),
          severity: Schema.String,
          filename: Schema.String,
        }),
      ),
    }),
  ),
);

interface FixtureResult {
  readonly failed: boolean;
  readonly output: string;
}

interface RuleHarness {
  readonly valid: (name: string, source: string) => void;
  readonly invalid: (name: string, source: string, assertion?: (output: string) => void) => void;
}

interface RuleHarnessOptions {
  readonly filename?: string;
  readonly ruleOptions?: ReadonlyArray<unknown>;
}

const collectStreamAsString = <E>(stream: Stream.Stream<Uint8Array, E>): Effect.Effect<string, E> =>
  stream.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (acc, chunk) => acc + chunk,
    ),
  );

const spawnAndCollectOutput = Effect.fnUntraced(function* (command: ChildProcess.Command) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(command);

  const [stdout, stderr, exitCode] = yield* Effect.all(
    [
      collectStreamAsString(child.stdout),
      collectStreamAsString(child.stderr),
      child.exitCode.pipe(Effect.map(Number)),
    ],
    { concurrency: "unbounded" },
  );

  return { exitCode, stdout, stderr };
}, Effect.scoped);

export const createOxlintRuleHarness = (
  ruleName: string,
  options: RuleHarnessOptions = {},
): RuleHarness => {
  const [pluginName, shortRuleName] = ruleName.split("/");
  const diagnosticRuleName =
    pluginName && shortRuleName ? `${pluginName}\\(${shortRuleName}\\)` : ruleName;
  const test = it.layer(NodeServices.layer);
  // Every case registers its source before the first one runs.
  const sources: Array<string> = [];

  const lintSources = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    // oxlint reports real paths, and macOS keeps its temporary folder behind a symlink.
    const batchDir = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "t3code-oxlint-" }),
    );
    const configPath = path.join(batchDir, ".oxlintrc.json");
    const repoRoot = path.join(import.meta.dirname, "..", "..");
    const oxlintBin = path.join(path.dirname(oxlintPackageJsonPath), "bin", "oxlint");
    const pluginPath = path.join(repoRoot, "oxlint-plugin-t3code", "index.ts");

    yield* fs.writeFileString(
      configPath,
      yield* encodeOxlintConfig({
        jsPlugins: [{ name: "t3code", specifier: pluginPath }],
        rules: { [ruleName]: ["error", ...(options.ruleOptions ?? [])] },
      }),
    );
    const sourcePaths = yield* Effect.forEach(sources, (source, index) =>
      Effect.gen(function* () {
        const sourcePath = path.join(batchDir, `${index}`, options.filename ?? "fixture.ts");
        yield* fs.makeDirectory(path.dirname(sourcePath), { recursive: true });
        yield* fs.writeFileString(sourcePath, source);
        return sourcePath;
      }),
    );

    // Run through the current Node binary: oxlint's bin is an extensionless
    // shebang script, which Windows cannot spawn directly and which would
    // otherwise pick up whatever node is first on PATH.
    const { exitCode, stdout, stderr } = yield* spawnAndCollectOutput(
      ChildProcess.make(
        process.execPath,
        [oxlintBin, "--config", configPath, "--format", "json", ...sourcePaths],
        { cwd: repoRoot },
      ),
    );
    const report = yield* decodeOxlintReport(stdout).pipe(
      Effect.mapError((cause) => new OxlintBatchFailure({ exitCode, stdout, stderr, cause })),
    );
    // A fixture oxlint skipped would look like one that passed.
    if (report.number_of_files !== sources.length) {
      return yield* new OxlintBatchFailure({ exitCode, stdout, stderr });
    }
    return sourcePaths.map((sourcePath): FixtureResult => {
      const diagnostics = report.diagnostics.filter(({ filename }) => filename === sourcePath);
      return {
        failed: diagnostics.some(({ severity }) => severity === "error"),
        output: diagnostics
          .map(({ severity, code, message, help }) =>
            [severity, code, message, help].filter(Boolean).join(" "),
          )
          .join("\n"),
      };
    });
  }).pipe(Effect.scoped);
  // Starting oxlint is nearly the whole cost of a case, so a harness starts it once.
  const lintOnce = Effect.runSync(Effect.cached(lintSources));

  const register = (
    name: string,
    title: string,
    source: string,
    check: (r: FixtureResult) => void,
  ) => {
    const index = sources.push(source) - 1;
    test(name, (it) => {
      it.effect(title, () => Effect.map(lintOnce, (results) => check(results[index]!)));
    });
  };

  return {
    valid(name, source) {
      register(name, "passes", source, ({ failed, output }) => assert.isFalse(failed, output));
    },
    invalid(name, source, assertion) {
      register(name, "reports the rule diagnostic", source, ({ failed, output }) => {
        assert.isTrue(failed, `Expected oxlint to report ${ruleName}, but it passed.`);
        assert.match(output, new RegExp(diagnosticRuleName));
        assertion?.(output);
      });
    },
  };
};
