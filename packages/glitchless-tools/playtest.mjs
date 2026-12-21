import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import kits from "./playtest.generated.json" with { type: "json" };

// A correlation tag for this copy, not an account credential. Even a
// matching POST can only offer a draft or a bounded local playtest report.
export function playtestFiles(engine, withUnitySdk = false) {
  if (!Object.hasOwn(kits, engine)) throw Error("Choose Godot, Unity, Unreal or Roblox.");
  const random = () => NodeCrypto.randomBytes(12).toString("hex");
  const channel = random() + "-" + random();
  return Object.fromEntries(
    Object.entries(kits[engine]).map(([name, source]) => [
      name,
      name === "GLITCHLESS-PLAYTEST.md"
        ? "<!-- build-playtest:" + engine + ":" + channel + " -->\n" + source
        : (name === "Assets/GlitchlessPlaytest.cs" && withUnitySdk
            ? "#define GLITCHLESS_GAME_SDK\n"
            : "") + source.replace("GLITCHLESS_PLAYTEST_CHANNEL", channel),
    ]),
  );
}

// The stdio server is started in the assigned project or isolated version.
// No client-supplied destination, no recursive copy, no symlink traversal
// and no replacement, even if a second helper starts at the same time.
export function addPlaytestKit(root, engine) {
  const directory = NodeFS.realpathSync(root);
  function target(relative, create) {
    const parts = relative.split("/");
    const name = parts.pop();
    let dir = directory;
    for (const part of parts) {
      dir = NodePath.join(dir, part);
      if (create && !NodeFS.existsSync(dir)) NodeFS.mkdirSync(dir);
      const info = NodeFS.lstatSync(dir, { throwIfNoEntry: false });
      if (info && !info.isDirectory())
        throw Error("The playtest folder must be local and unlinked.");
    }
    return NodePath.join(dir, name);
  }
  const withUnitySdk =
    engine === "unity" &&
    NodeFS.lstatSync(target("Packages/gg.glitchless.sdk/Runtime/BugReports.cs", false), {
      throwIfNoEntry: false,
    })?.isFile();
  const entries = Object.entries(playtestFiles(engine, withUnitySdk));
  for (const [relative] of entries) {
    if (NodeFS.lstatSync(target(relative, false), { throwIfNoEntry: false }))
      throw Error(
        "Existing playtest files found. Read GLITCHLESS-PLAYTEST.md or inspect " +
          relative +
          " and preserve your setup.",
      );
  }
  for (const [relative, contents] of entries)
    NodeFS.writeFileSync(target(relative, true), contents, { flag: "wx" });
  return entries.map(([relative]) => relative);
}
