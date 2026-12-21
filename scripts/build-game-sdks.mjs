// Regenerate the offline SDKs from the public Glitchless checkout at the
// revision below. Only runtime files, their documentation and licenses ship.
// Run without arguments to check the committed snapshot without a network.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const revision = "8c192364ac7c18ed0d0538908a174c57241cdd7d";
const digest = "bc9132fcc45ab842ae2148dd6d23ac35dba7ccffdf307967f71be3b929e0dc7d";
const out = new URL("../apps/server/src/project/nativeKits.generated.json", import.meta.url);
const checkout = process.argv[2];
const roots = {
  godot: "godot/addons/glitchless",
  unity: "unity/Packages/gg.glitchless.sdk",
  unreal: "unreal/Plugins/Glitchless",
  roblox: "roblox/src",
};

function snapshot() {
  const sdk = {};
  for (const [engine, dir] of Object.entries(roots)) {
    const folder = NodePath.join(checkout, dir);
    const files = {};
    for (const name of NodeFS.readdirSync(folder, { recursive: true })
      .map((p) => p.split(NodePath.sep).join("/"))
      .sort()) {
      if (/^(?:Tests|Samples~)(?:\/|\.|$)|\/Tests\//.test(name)) continue;
      const path = NodePath.join(folder, name);
      const stat = NodeFS.lstatSync(path);
      if (stat.isDirectory()) continue;
      if (!stat.isFile()) throw Error("Unexpected SDK path " + name);
      if (!/\.(?:md|meta|gd|uid|cfg|cs|asmdef|jslib|json|ini|uplugin|png|cpp|h|luau)$/.test(name))
        throw Error("Check upstream file " + name);
      files[name] = NodeFS.readFileSync(path, name.endsWith(".png") ? "base64" : "utf8");
    }
    if (engine === "roblox") {
      for (const doc of ["README.md", "PRIVACY.md"])
        files[doc] = NodeFS.readFileSync(NodePath.join(checkout, "roblox", doc), "utf8");
    }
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
