// Regenerate the offline SDKs from the public Glitchless checkout at the
// revision below. Only runtime files, their documentation and licenses ship.
// Run without arguments to check the committed snapshot without a network.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  includeSdkFile,
  nativeSdks,
  sdkFileEncoding,
} from "../apps/server/src/project/gameSdkSources.ts";

const revision = "65e5cc674cef854343f5ae3922114a36668cdc58";
const digest = "41b86fb6c228367cca7aef9b17fb9c4212f159a788362d66cbef3806992d6f81";
const out = new URL("../apps/server/src/project/nativeKits.generated.json", import.meta.url);
const checkout = process.argv[2];

function snapshot() {
  const sdk = {};
  for (const [engine, { root, docs }] of Object.entries(nativeSdks)) {
    const folder = NodePath.join(checkout, root);
    const files = {};
    for (const name of NodeFS.readdirSync(folder, { recursive: true })
      .map((p) => p.split(NodePath.sep).join("/"))
      .sort()) {
      const path = NodePath.join(folder, name);
      const stat = NodeFS.lstatSync(path);
      if (stat.isDirectory() || !includeSdkFile(name)) continue;
      if (!stat.isFile()) throw Error("Unexpected SDK path " + name);
      files[name] = NodeFS.readFileSync(path, sdkFileEncoding(name));
    }
    for (const [name, doc] of Object.entries(docs))
      files[name] = NodeFS.readFileSync(NodePath.join(checkout, doc), "utf8");
    if (!files["LICENSE.md"])
      files.LICENSE = NodeFS.readFileSync(NodePath.join(checkout, "LICENSE"), "utf8");
    sdk[engine] = files;
  }
  return { source: "https://github.com/glitchless-gg/glitchless/tree/" + revision, ...sdk };
}
const kits = checkout ? snapshot() : JSON.parse(NodeFS.readFileSync(out, "utf8"));
const sha = NodeCrypto.createHash("sha256").update(JSON.stringify(kits)).digest("hex");
if (sha !== digest) throw Error("SDK snapshot does not match the reviewed release. SHA-256 " + sha);
if (checkout) NodeFS.writeFileSync(out, JSON.stringify(kits, null, 2) + "\n");
console.log("Checked Glitchless SDKs at " + revision);
