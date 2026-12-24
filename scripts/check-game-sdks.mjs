// Compare the SDKs this checkout bundles with the published releases. Needs a
// network, so packaging doesn't run it: build-game-sdks.mjs checks the snapshot
// offline. Exits 1 when an SDK is behind and 2 when a source can't be read.
import * as NodeFS from "node:fs";
import {
  declaredSdkVersion,
  isSdkPatch,
  nativeSdks,
  newestSdk,
  NPM_SDK_URL,
  npmSdkVersions,
  sdkTags,
  tagsUrl,
} from "../apps/server/src/project/gameSdkSources.ts";

const read = (path) =>
  JSON.parse(NodeFS.readFileSync(new URL("../apps/server/" + path, import.meta.url), "utf8"));
async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw Error(url + " answered " + response.status);
  return response.text();
}

const kits = read("src/project/nativeKits.generated.json");
const refs = new Map();
const tags = (repo) => {
  if (!refs.has(repo)) refs.set(repo, get(tagsUrl(repo)));
  return refs.get(repo);
};
const sdks = [
  {
    name: "web",
    bundled: read("package.json").dependencies.glitchless,
    published: async () => npmSdkVersions(JSON.parse(await get(NPM_SDK_URL))),
  },
  ...Object.entries(nativeSdks).map(([name, { repo, tagPrefix }]) => ({
    name,
    bundled: declaredSdkVersion(name, kits[name]),
    published: async () => sdkTags(await tags(repo), tagPrefix).keys(),
  })),
];

const results = await Promise.all(
  sdks.map(async ({ name, bundled, published }) => {
    try {
      const newest = newestSdk(await published());
      if (!newest || !newestSdk([bundled ?? ""])) throw Error("No release version found");
      if (newestSdk([bundled, newest]) === bundled)
        return { code: 0, line: `${name} ${bundled} is current` };
      const note = isSdkPatch(bundled, newest)
        ? "a patch, which new games already get when online"
        : "waits for a Build release";
      return { code: 1, line: `${name} ${bundled} is behind ${newest} (${note})` };
    } catch (error) {
      return { code: 2, line: `${name} ${bundled} could not be checked: ${error.message}` };
    }
  }),
);
for (const { line } of results) console.log(line);
if (results.some(({ code }) => code === 1))
  console.log("Update with scripts/build-game-sdks.mjs and the glitchless pin in apps/server.");
process.exitCode = results.some(({ code }) => code === 1)
  ? 1
  : Math.max(...results.map(({ code }) => code));
