// Where the game SDKs are published and which files a game may receive. The
// SDK scripts run this file directly with Node, so it has no dependencies.

export const NPM_SDK_URL = "https://registry.npmjs.org/glitchless";
const mainRepo = "glitchless-gg/glitchless";

interface NativeSdk {
  /** The folder in the public Glitchless repo that a Build release copies. */
  readonly root: string;
  /** The repo that tags this SDK's releases, and the SDK's folder in it. */
  readonly repo: string;
  readonly releaseRoot: string;
  readonly tagPrefix: string;
  /** Extra files from outside the folder, by the name a game gets. */
  readonly docs: Readonly<Record<string, string>>;
  readonly versionFile: string;
  readonly version: RegExp;
}

export const nativeSdks = {
  godot: {
    root: "godot/addons/glitchless",
    // The main repo has no Godot tags. This is the addon's own release repo,
    // which the Godot Asset Library installs from.
    repo: "glitchless-gg/glitchless-godot",
    releaseRoot: "addons/glitchless",
    tagPrefix: "v",
    docs: {},
    versionFile: "plugin.cfg",
    version: /^version="([^"]+)"/m,
  },
  unity: {
    root: "unity/Packages/gg.glitchless.sdk",
    repo: mainRepo,
    releaseRoot: "unity/Packages/gg.glitchless.sdk",
    tagPrefix: "gg.glitchless.sdk/v",
    docs: {},
    versionFile: "package.json",
    version: /^\s*"version":\s*"([^"]+)"/m,
  },
  unreal: {
    root: "unreal/Plugins/Glitchless",
    repo: mainRepo,
    releaseRoot: "unreal/Plugins/Glitchless",
    tagPrefix: "glitchless-unreal/v",
    docs: {},
    versionFile: "Glitchless.uplugin",
    version: /"VersionName":\s*"([^"]+)"/,
  },
  roblox: {
    root: "roblox/src",
    repo: mainRepo,
    releaseRoot: "roblox/src",
    tagPrefix: "glitchless-roblox/v",
    docs: { "README.md": "roblox/README.md", "PRIVACY.md": "roblox/PRIVACY.md" },
    versionFile: "init.luau",
    version: /^Glitchless\.VERSION = "([^"]+)"/m,
  },
} satisfies Record<string, NativeSdk>;

export type NativeSdkEngine = keyof typeof nativeSdks;
export const nativeSdkEngines = Object.keys(nativeSdks) as NativeSdkEngine[];

/**
 * Whether a file in an SDK folder goes into a game. Throws on a file type or
 * path nobody has reviewed, so an unexpected release is refused as a whole.
 */
export function includeSdkFile(name: string): boolean {
  if (/^(?:Tests|Samples~)(?:\/|\.|$)|\/Tests\//.test(name)) return false;
  // Kits without a LICENSE.md get the repo's own license under this name.
  if (name === "LICENSE") return false;
  if (
    !/^[\w@+~. -]+(?:\/[\w@+~. -]+)*$/.test(name) ||
    name.split("/").some((part) => part === "." || part === "..") ||
    !/\.(?:md|meta|gd|uid|cfg|cs|asmdef|jslib|json|ini|uplugin|png|cpp|h|luau)$/.test(name)
  )
    throw new Error("Check upstream file " + name);
  return true;
}

export const sdkFileEncoding = (name: string) => (name.endsWith(".png") ? "base64" : "utf8");

export const declaredSdkVersion = (
  engine: NativeSdkEngine,
  files: Readonly<Record<string, string>>,
) => files[nativeSdks[engine].versionFile]?.match(nativeSdks[engine].version)?.[1];

const release = (version: string) => {
  const match = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.exec(version);
  return match ? ([Number(match[1]), Number(match[2]), Number(match[3])] as const) : undefined;
};

/** The highest stable release, ignoring prereleases and anything unreadable. */
export const newestSdk = (versions: Iterable<string>) =>
  [...versions]
    .flatMap((version) => {
      const parts = release(version);
      return parts ? [{ version, parts }] : [];
    })
    .sort(({ parts: a }, { parts: b }) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0]?.version;

/** New games take patches on their own. A new major or minor waits for a Build release. */
export function isSdkPatch(bundled: string, version: string): boolean {
  const from = release(bundled);
  const to = release(version);
  return !!from && !!to && from[0] === to[0] && from[1] === to[1] && to[2] > from[2];
}

export interface NpmSdkMetadata {
  readonly "dist-tags": { readonly latest: string };
  readonly versions: Readonly<Record<string, { readonly deprecated?: unknown }>>;
}

/** Releases npm offers now. Deprecating one, or moving `latest` back, withdraws it. */
export const npmSdkVersions = (metadata: NpmSdkMetadata) =>
  Object.entries(metadata.versions)
    .filter(
      ([version, entry]) =>
        !entry.deprecated &&
        newestSdk([version, metadata["dist-tags"].latest]) === metadata["dist-tags"].latest,
    )
    .map(([version]) => version);

/** One unmetered request lists every tag. The REST API allows 60 an hour per address. */
export const tagsUrl = (repo: string) =>
  `https://github.com/${repo}.git/info/refs?service=git-upload-pack`;

/** Maps each release version to its commit, following annotated tags. */
export function sdkTags(refs: string, tagPrefix: string): Map<string, string> {
  const tags = new Map<string, string>();
  const peeled = new Map<string, string>();
  for (const [, commit, name, annotated] of refs.matchAll(
    /^[0-9a-f]{4}([0-9a-f]{40}) refs\/tags\/([\w./-]+)(\^\{\})?$/gm,
  )) {
    if (!name!.startsWith(tagPrefix)) continue;
    const version = name!.slice(tagPrefix.length);
    if (release(version)) (annotated ? peeled : tags).set(version, commit!);
  }
  return new Map([...tags, ...peeled]);
}
