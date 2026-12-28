import { GameFriendsError, type GameFriendsProblem } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { FallbackGit, resolveCommandPath } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";

interface Download {
  readonly file: string;
  readonly sha256: string;
}
type Platform = `${NodeJS.Platform}-${string}`;

const GH_VERSION = "2.108.0";
const GH_BASE = `https://github.com/cli/cli/releases/download/v${GH_VERSION}/`;
const GH_DOWNLOADS: Partial<Record<Platform, Download>> = {
  "darwin-arm64": {
    file: `gh_${GH_VERSION}_macOS_arm64.zip`,
    sha256: "1d64e18a3b08c9c22109179b4c7e71efee59851afdcf36a67f0dbedbb77dc509",
  },
  "darwin-x64": {
    file: `gh_${GH_VERSION}_macOS_amd64.zip`,
    sha256: "6cbee34b495083414c5d24539741b1cd0628ac96f8ee1007ca205f1a4a3f50c4",
  },
  "win32-x64": {
    file: `gh_${GH_VERSION}_windows_amd64.zip`,
    sha256: "fbf16c540c4c167fd0b55da15e52cd62ee47a36bdb54e3092583699eff301ef7",
  },
  "win32-arm64": {
    file: `gh_${GH_VERSION}_windows_arm64.zip`,
    sha256: "b5c83ab9c836e89ebbe779902495565903b9eddf98688c7bf4af8898693c087e",
  },
  "linux-x64": {
    file: `gh_${GH_VERSION}_linux_amd64.tar.gz`,
    sha256: "09e70fd99387e52be0194131aafbac111d3404970ccc0a936f77654bba5f691e",
  },
  "linux-arm64": {
    file: `gh_${GH_VERSION}_linux_arm64.tar.gz`,
    sha256: "46bb1b078dc84ce817b6a14dc1eeb3e1d7c7e6c16f61a84b73ed8a2f4466df02",
  },
};

// Undo runs this copy too, so a new version must also keep finding the one people already have.
const MINGIT_VERSION = "2.56.1.2";
const MINGIT_BASE = "https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/";
const MINGIT_DOWNLOADS: Partial<Record<Platform, Download>> = {
  "win32-x64": {
    file: `MinGit-${MINGIT_VERSION}-64-bit.zip`,
    sha256: "e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28",
  },
  "win32-arm64": {
    file: `MinGit-${MINGIT_VERSION}-arm64.zip`,
    sha256: "84ae1d8b39131a6ad363004a3681cc9fa7490ce8eb82bc4f956fa047a2701caf",
  },
};

const DOWNLOAD_TIMEOUT = Duration.minutes(10);
/** GitHub's own codes expire after this long. */
const SIGN_IN_TIMEOUT = Duration.minutes(15);
const CODE_TIMEOUT = "30 seconds";
const API_TIMEOUT = Duration.seconds(30);
const MAX_ANSWER_BYTES = 8 * 1024 * 1024;

export interface GitHubAccount {
  readonly login: string;
  readonly id: number;
}
export interface GitHubCode {
  readonly code: string;
  readonly url: string;
}
export interface GitHubRequest {
  readonly method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE";
  readonly path: string;
  readonly body?: Readonly<Record<string, unknown>>;
}
export interface GitHubRemote {
  readonly url: string;
  /** Lets Git ask for the sign-in itself, so no token passes through Build. */
  readonly config: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
}

export const refuse = (reason: GameFriendsProblem, message: string) =>
  new GameFriendsError({ reason, message });

const Account = Schema.Struct({ login: Schema.String, id: Schema.Number });
const decodeAccount = Schema.decodeUnknownEffect(Account);
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const isRefusal = Schema.is(GameFriendsError);
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

// `gh` prints "one-time code: AB12-CD34", or "One-time code (AB12-CD34) copied to clipboard".
const readSignInCode = (output: string): GitHubCode | undefined => {
  const code = /one-time code\W*([A-Z0-9]{4}-[A-Z0-9]{4})/i.exec(output)?.[1];
  return code === undefined ? undefined : { code, url: "https://github.com/login/device" };
};

/**
 * GitHub for people who have never used it: finds or fetches the official tools, signs in with a
 * code shown inside Build, and talks to GitHub as that person. Build never sees the token.
 */
export class GitHubAccess extends Context.Service<
  GitHubAccess,
  {
    /** The Git to run, or null when this computer has none. */
    readonly git: Effect.Effect<string | null>;
    /** Whether `installGit` can do anything here. */
    readonly canInstallGit: boolean;
    readonly installGit: Effect.Effect<void, GameFriendsError>;
    /** Null when nobody is signed in. */
    readonly account: Effect.Effect<GitHubAccount | null, GameFriendsError>;
    readonly signIn: (
      onCode: (code: GitHubCode) => Effect.Effect<void>,
    ) => Effect.Effect<void, GameFriendsError>;
    readonly api: (request: GitHubRequest) => Effect.Effect<unknown, GameFriendsError>;
    readonly remote: (repository: string) => Effect.Effect<GitHubRemote, GameFriendsError>;
  }
>()("t3/friends/GitHubAccess") {}

export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const httpClient = HttpClient.followRedirects(yield* HttpClient.HttpClient, 5);
  const processes = yield* ProcessRunner.ProcessRunner;
  const environment = yield* HostProcess.Environment;
  const platform = yield* HostProcess.Platform;
  const target: Platform = `${platform}-${yield* HostProcess.Architecture}`;
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const suffix = platform === "win32" ? ".exe" : "";
  const tools = path.join(config.stateDir, "tools");
  const ownLogin = path.join(config.stateDir, "friends", "github");
  // Every `gh` shares one keychain entry per account, so signing in here could replace or delete the
  // sign-in someone's own `gh` uses. These keep it out of reach. Windows has no way to do that.
  const apart: Record<string, string> =
    platform === "win32" ? {} : { HOME: ownLogin, DBUS_SESSION_BUS_ADDRESS: "unix:path=/dev/null" };
  const installing = yield* Semaphore.make(1);

  const onPath = (command: string) =>
    resolveCommandPath(command).pipe(
      Effect.provideContext(context),
      Effect.orElseSucceed(() => null),
    );
  const exists = (file: string) => fileSystem.exists(file).pipe(Effect.orElseSucceed(() => false));

  const install = Effect.fn("GitHubAccess.install")(
    function* (input: {
      readonly url: string;
      readonly download: Download;
      readonly folder: string;
      readonly entry: string;
    }) {
      const { download, folder } = input;
      const failed = () => refuse("tool_failed", "The download did not finish. Try again.");
      const response = yield* httpClient
        .execute(HttpClientRequest.get(input.url + download.file))
        .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk), Effect.mapError(failed));
      const bytes = new Uint8Array(yield* response.arrayBuffer.pipe(Effect.mapError(failed)));
      const sum = Hex.encode(
        yield* digest.digest(Digest.sha256, bytes).pipe(Effect.mapError(failed)),
      );
      if (sum !== download.sha256)
        return yield* refuse("tool_failed", "The download was damaged. Try again.");
      const work = path.join(tools, `.install-${yield* random.uuidV4()}`);
      yield* Effect.addFinalizer(() =>
        fileSystem.remove(work, { recursive: true, force: true }).pipe(Effect.ignore),
      );
      const unpacked = path.join(work, "files");
      yield* fileSystem.makeDirectory(unpacked, { recursive: true });
      const archive = path.join(work, download.file);
      yield* fileSystem.writeFile(archive, bytes);
      // Git for Windows puts a tar on PATH that cannot read zip files. Windows' own can.
      const tar =
        platform === "win32"
          ? path.join(environment.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
          : "tar";
      const result = yield* processes.run({
        command: tar,
        args: ["-xf", archive, "-C", unpacked],
        timeout: "2 minutes",
      });
      if (result.code !== 0) return yield* failed();
      // Some of these archives hold one folder named after the version.
      const inside = yield* fileSystem.readDirectory(unpacked);
      const root = (yield* exists(path.join(unpacked, input.entry)))
        ? unpacked
        : path.join(unpacked, inside[0] ?? "");
      if (!(yield* exists(path.join(root, input.entry)))) return yield* failed();
      yield* fileSystem.makeDirectory(path.dirname(folder), { recursive: true });
      yield* fileSystem.remove(folder, { recursive: true, force: true });
      yield* fileSystem.rename(root, folder);
    },
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: DOWNLOAD_TIMEOUT,
      orElse: () => Effect.fail(refuse("offline", "The download took too long. Try again.")),
    }),
    (run) =>
      run.pipe(
        Effect.catchIf(
          (error) => !isRefusal(error),
          (cause) =>
            Effect.logWarning("Could not set up a tool for playing with friends", { cause }).pipe(
              Effect.andThen(
                Effect.fail(refuse("tool_failed", "Build could not set this up. Try again.")),
              ),
            ),
        ),
      ),
  );

  const ownGhFolder = path.join(tools, "gh", GH_VERSION);
  const ownGh = path.join(ownGhFolder, "bin", `gh${suffix}`);
  const findGh = Effect.gen(function* () {
    if (yield* exists(ownGh)) return ownGh;
    return yield* onPath("gh");
  });
  const ensureGh = installing.withPermits(1)(
    Effect.gen(function* () {
      const found = yield* findGh;
      if (found !== null) return found;
      const download = GH_DOWNLOADS[target];
      if (download === undefined)
        return yield* refuse("tool_failed", "This computer cannot connect to GitHub from Build.");
      yield* install({
        url: GH_BASE,
        download,
        folder: ownGhFolder,
        entry: path.join("bin", `gh${suffix}`),
      });
      return ownGh;
    }),
  );

  const gitFolder = path.join(tools, "git", MINGIT_VERSION);
  const ownGit = path.join(gitFolder, "cmd", "git.exe");
  // Set before it is downloaded: every lookup checks that the file is there.
  if (platform === "win32") (yield* FallbackGit).executable = ownGit;
  const git = Effect.gen(function* () {
    const found = yield* onPath("git");
    // Without Apple's tools this file only opens their installer.
    if (platform === "darwin" && found === "/usr/bin/git") {
      const tooling = yield* processes
        .run({ command: "/usr/bin/xcode-select", args: ["-p"], timeout: "10 seconds" })
        .pipe(Effect.orElseSucceed(() => null));
      return tooling?.code === 0 ? found : null;
    }
    if (found !== null) return found;
    return platform === "win32" && (yield* exists(ownGit)) ? ownGit : null;
  });
  const gitDownload = MINGIT_DOWNLOADS[target];
  const installGit = Effect.gen(function* () {
    if (platform === "darwin") {
      // Opens Apple's own window, which the person answers.
      yield* processes
        .run({ command: "/usr/bin/xcode-select", args: ["--install"], timeout: "30 seconds" })
        .pipe(
          Effect.mapError(() =>
            refuse("tool_failed", "Apple's installer did not open. Try again."),
          ),
        );
      return;
    }
    if (gitDownload === undefined)
      return yield* refuse("no_git", "Install Git from your system's app store, then come back.");
    yield* installing.withPermits(1)(
      install({
        url: MINGIT_BASE,
        download: gitDownload,
        folder: gitFolder,
        entry: path.join("cmd", "git.exe"),
      }),
    );
  });

  const usesOwnLogin = exists(path.join(ownLogin, "hosts.yml"));
  const baseEnv = {
    // A token in the environment would answer for a different account than the one shown.
    GH_TOKEN: "",
    GITHUB_TOKEN: "",
    GH_PROMPT_DISABLED: "1",
    GH_NO_UPDATE_NOTIFIER: "1",
  };
  const ownEnv = { ...baseEnv, GH_CONFIG_DIR: ownLogin, ...apart };
  const loginEnv = usesOwnLogin.pipe(Effect.map((own) => (own ? ownEnv : baseEnv)));

  const offline = () =>
    refuse("offline", "Could not reach GitHub. Check your internet, then try again.");
  const signedOut = () => refuse("sign_in", "Connect to GitHub again.");

  let known: GitHubAccount | undefined;
  const api: GitHubAccess["Service"]["api"] = Effect.fn("GitHubAccess.api")(function* (request) {
    const gh = yield* findGh;
    if (gh === null) return yield* signedOut();
    const result = yield* processes
      .run({
        command: gh,
        args: [
          "api",
          "--hostname",
          "github.com",
          "--method",
          request.method,
          request.path,
          ...(request.body === undefined ? [] : ["--input", "-"]),
        ],
        env: yield* loginEnv,
        ...(request.body === undefined ? {} : { stdin: encodeJson(request.body) }),
        timeout: API_TIMEOUT,
        maxOutputBytes: MAX_ANSWER_BYTES,
      })
      .pipe(Effect.mapError(offline));
    if (result.code !== 0) {
      const status = /\(HTTP (\d{3})\)/.exec(result.stderr)?.[1];
      if (result.code === 4 || status === "401") {
        known = undefined;
        return yield* signedOut();
      }
      // New accounts cannot make anything until this is done, and GitHub's message says so.
      if (/verif/i.test(result.stderr) && /e-?mail/i.test(result.stderr))
        return yield* refuse(
          "refused",
          "GitHub needs to check your email first. Open the message GitHub sent you, press the link in it, then try again here.",
        );
      if (status === undefined) return yield* offline();
      if (status === "404")
        return yield* refuse(
          "not_found",
          "GitHub could not find that, or you no longer have access.",
        );
      yield* Effect.logWarning("GitHub refused a request for playing with friends", {
        method: request.method,
        status,
      });
      return yield* refuse(
        Number(status) >= 500 ? "offline" : "refused",
        Number(status) >= 500
          ? "GitHub is having trouble. Try again in a few minutes."
          : "GitHub said no. Try again in a few minutes.",
      );
    }
    if (result.stdout.trim() === "") return null;
    return yield* decodeJson(result.stdout).pipe(Effect.mapError(offline));
  });

  const account = Effect.gen(function* () {
    if (known !== undefined) return known;
    if ((yield* findGh) === null) return null;
    const user = yield* api({ method: "GET", path: "user" });
    known = yield* decodeAccount(user).pipe(Effect.mapError(offline));
    return known;
  }).pipe(
    Effect.catchIf(
      (error) => error.reason === "sign_in",
      () => Effect.succeed(null),
    ),
  );

  const signIn: GitHubAccess["Service"]["signIn"] = Effect.fn("GitHubAccess.signIn")(
    function* (onCode) {
      const gh = yield* ensureGh;
      yield* fileSystem
        .makeDirectory(ownLogin, { recursive: true, mode: 0o700 })
        .pipe(Effect.mapError(() => refuse("tool_failed", "Build could not save the sign-in.")));
      const services = yield* Effect.context<never>();
      const run = Effect.runForkWith(services);
      let output = "";
      let shown = false;
      const arrived = yield* Deferred.make<void>();
      const result = yield* processes
        .run({
          command: gh,
          args: [
            "auth",
            "login",
            "--hostname",
            "github.com",
            "--git-protocol",
            "https",
            "--web",
            "--skip-ssh-key",
            ...(platform === "win32" ? [] : ["--insecure-storage"]),
          ],
          env: ownEnv,
          timeout: SIGN_IN_TIMEOUT,
          onStderrChunk: (chunk) => {
            if (shown) return;
            output += Buffer.from(chunk).toString("utf8");
            const code = readSignInCode(output);
            if (code === undefined) return;
            shown = true;
            run(Deferred.succeed(arrived, undefined).pipe(Effect.andThen(onCode(code))));
          },
        })
        .pipe(
          Effect.mapError(() =>
            refuse("sign_in", "The code ran out. Get a new one and try again."),
          ),
          Effect.raceFirst(
            Deferred.await(arrived).pipe(
              Effect.timeoutOrElse({
                duration: CODE_TIMEOUT,
                orElse: () => Effect.fail(offline()),
              }),
              Effect.andThen(Effect.never),
            ),
          ),
        );
      if (result.code !== 0)
        return yield* shown
          ? refuse("sign_in", "GitHub did not finish connecting. Try again.")
          : offline();
      known = undefined;
    },
  );

  const remote: GitHubAccess["Service"]["remote"] = Effect.fn("GitHubAccess.remote")(
    function* (repository) {
      const gh = yield* findGh;
      if (gh === null) return yield* signedOut();
      const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
      const own = yield* usesOwnLogin;
      // Only `gh` gets the separate home: Git itself still needs the person's proxy settings.
      const settings = Object.entries(own ? apart : {}).map(
        ([key, value]) => `${key}=${quote(value)} `,
      );
      return {
        url: `https://github.com/${repository}.git`,
        config: [
          "credential.helper=",
          `credential.helper=!${settings.join("")}${quote(gh.replaceAll("\\", "/"))} auth git-credential`,
        ],
        env: own ? { ...baseEnv, GH_CONFIG_DIR: ownLogin } : baseEnv,
      };
    },
  );

  return GitHubAccess.of({
    git,
    canInstallGit: platform === "darwin" || gitDownload !== undefined,
    installGit,
    account,
    signIn,
    api,
    remote,
  });
});

export const layer = Layer.effect(GitHubAccess, make).pipe(Layer.provide(ProcessRunner.layer));
