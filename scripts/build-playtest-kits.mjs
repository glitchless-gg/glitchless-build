import * as NodeFS from "node:fs";
import sdk from "../apps/server/src/project/nativeKits.generated.json" with { type: "json" };

// An explicit list keeps engine caches, user projects and platform binaries
// out of both the server bundle and the desktop agent tools.
const unreal = "Plugins/GlitchlessPlaytest/";
const source = unreal + "Source/GlitchlessPlaytest/";
const targets = {
  godot: ["addons/glitchless_playtest/playtest.gd"],
  unity: ["Assets/GlitchlessPlaytest.cs", "Assets/Editor/GlitchlessBuildPlay.cs"],
  unreal: [
    unreal + "GlitchlessPlaytest.uplugin",
    source + "GlitchlessPlaytest.Build.cs",
    source + "Public/GlitchlessPlaytestSubsystem.h",
    source + "Private/GlitchlessPlaytestSubsystem.cpp",
  ],
  roblox: [
    "src/ServerScriptService/GlitchlessPlaytest.luau",
    "src/ServerScriptService/GlitchlessPlaytestStart.server.luau",
    "src/StarterPlayer/StarterPlayerScripts/GlitchlessPlaytest.client.luau",
  ],
};
const kits = {};
for (const [engine, paths] of Object.entries(targets)) {
  const kit = {};
  for (const relative of [...paths, "GLITCHLESS-PLAYTEST.md"]) {
    const file = new URL("../templates/playtest/" + engine + "/" + relative, import.meta.url);
    if (!NodeFS.lstatSync(file).isFile()) throw Error("Expected a regular file " + relative);
    kit[relative] = NodeFS.readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  }
  if (Object.values(kit).join("\n").split('"GLITCHLESS_PLAYTEST_CHANNEL"').length !== 2)
    throw Error("Expected one automatic routing marker in " + engine);
  kits[engine] = kit;
}
// The Unreal SDK's JPEG helper is private to its module. Generate the editor
// include from the same pinned source without importing its network runtime.
const report = sdk.unreal["Source/Glitchless/Private/GlitchlessBugReport.cpp"];
const shrink = report.match(/^\tTArray<FColor> Shrink\([\s\S]*?^\t\}/m)?.[0];
const encode = report.match(/^\tFString EncodeJpegDataUrl\([\s\S]*?^\t\}/m)?.[0];
if (!shrink || !encode || !encode.includes("Shrink(") || !sdk.unreal.LICENSE)
  throw Error("Review the updated Unreal SDK screenshot encoder before generating playtest kits.");
const imagePath = source + "Private/GlitchlessPlaytestImage.inl";
const imageSource =
  `/* Generated from ${sdk.source} by build-playtest-kits.mjs.\n${sdk.unreal.LICENSE}\n*/\n` +
  `namespace GlitchlessPlaytestImage\n{\n${shrink}\n\n${encode}\n}\n`;
kits.unreal[imagePath] = imageSource;
// Keep the source plugin and the bundled installer independently usable.
function generated(path, expected) {
  const output = new URL(path, import.meta.url);
  if (NodeFS.lstatSync(output, { throwIfNoEntry: false })?.isSymbolicLink())
    throw Error("Unexpected template symlink");
  if (process.argv.includes("--write")) NodeFS.writeFileSync(output, expected);
  if (!NodeFS.existsSync(output) || NodeFS.readFileSync(output, "utf8") !== expected)
    throw Error("Run node scripts/build-playtest-kits.mjs --write");
}
generated("../templates/playtest/unreal/" + imagePath, imageSource);
// Studio plugins have more privileges than game scripts. Distribute this
// separate local plugin with the host, never via the per-game kit.
const studioFile = new URL(
  "../templates/playtest/roblox/GlitchlessBuildFeedback.server.luau",
  import.meta.url,
);
if (!NodeFS.lstatSync(studioFile).isFile()) throw Error("Expected a regular Studio plugin.");
const studio = NodeFS.readFileSync(studioFile, "utf8").replaceAll("\r\n", "\n");
if (studio.includes("]]>")) throw Error("Invalid Studio plugin CDATA.");
const plugin = `<roblox version="4"><Item class="Script" referent="RBX0"><Properties>
<string name="Name">GlitchlessBuildFeedback</string>
<ProtectedString name="Source"><![CDATA[${studio}]]></ProtectedString>
</Properties></Item></roblox>\n`;
generated(
  "../apps/server/src/project/robloxFeedbackPlugin.generated.json",
  JSON.stringify(plugin) + "\n",
);
generated(
  "../packages/glitchless-tools/playtest.generated.json",
  JSON.stringify(kits, null, 2) + "\n",
);
console.log("Verified the four native playtest kits.");
