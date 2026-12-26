import * as NodeFS from "node:fs";

// Only project-authored guides in this list enter the browser and server bundles.
// No lookup under HOME, provider configuration or game workspaces.
const names = [
  "first-playable",
  "hypercook",
  "game-historian",
  "game-debug",
  "game-ui-design",
  "crew-theme",
  "godot-mobile-dev",
  "codex-image-generation",
  "antigravity-image-generation",
  "game-media",
  "game-asset-production",
  "realistic-humans",
  "anime-characters",
  "photoreal-scenes",
  "character-motion",
  "motion-reference",
  "video-to-game",
  "game-art-review",
  "glitchless-setup",
  "glitchless-playtest",
  "itch-publish",
  "glitchless-triage",
];
const root = new URL("../skills/", import.meta.url);
// A link alone must never opt a new file into the distribution.
const support = {
  "character-motion": [
    "integration.md",
    "scripts/character-motion.mjs",
    "scripts/CharacterMotion.h",
    "scripts/CharacterTake.h",
    "terrain.md",
    "scripts/TerrainMotion.h",
    "three-terrain.md",
    "scripts/terrain-three.mjs",
    "scripts/check-terrain.mjs",
  ],
  "anime-characters": ["cast.md", "handoff.md"],
  "realistic-humans": [
    "cast.md",
    "strand-hair.md",
    "skin-eyes.md",
    "sword.md",
    "head-fit.md",
    "wizard.md",
    "updates.md",
    "scripts/import_groom.py",
    "scripts/export_garment.py",
    "wardrobe.md",
    "performance.md",
  ],
  "game-ui-design": ["references/screens.md", "references/checks.md", "scripts/ui_audit.gd"],
  "codex-image-generation": ["scripts/sheet_frames.py"],
};
const resources = {};
const catalog = {};

function checkContents(folder, allowed) {
  const expected = new Set(allowed.map((file) => file.split("/")[0]));
  for (const entry of NodeFS.readdirSync(folder, { withFileTypes: true })) {
    if (!expected.delete(entry.name)) throw Error("Unexpected file in a bundled skill.");
    if (entry.isFile() && allowed.includes(entry.name)) continue;
    const prefix = entry.name + "/";
    const children = allowed.filter((file) => file.startsWith(prefix));
    if (!entry.isDirectory() || !children.length)
      throw Error("Expected an unlinked skill folder or file.");
    checkContents(
      new URL(prefix, folder),
      children.map((file) => file.slice(prefix.length)),
    );
  }
  if (expected.size) throw Error("Missing bundled skill file: " + [...expected].join(", "));
}

function publicText(name) {
  const path = new URL(name, root);
  const stat = NodeFS.lstatSync(path);
  if (!stat.isFile() || stat.size > 32 * 1024)
    throw Error("Check skill file size and type: " + name);
  const file = new TextDecoder("utf-8", { fatal: true })
    .decode(NodeFS.readFileSync(path))
    .replaceAll("\r\n", "\n");
  if (
    !file.trim() ||
    file.includes("\0") ||
    /(?:\/Users\/|\/home\/|~\/|[A-Z]:\\|\$HOME|https?:|file:|BEGIN [A-Z ]*PRIVATE|gh[pso]_|(?<![a-z0-9])sk-[\w-]{12}|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\b(?:ws|p)_[a-z0-9]{12,})/i.test(
      file,
    )
  )
    throw Error("Check the public guide for private paths, accounts or project details: " + name);
  return file;
}

// Reject links even if they currently resolve to a file under the checkout.
// The same archive must mean the same thing after it is moved to a new machine.
if (!NodeFS.lstatSync(new URL("../skills", import.meta.url)).isDirectory())
  throw Error("Use a real skills directory.");
for (const entry of NodeFS.readdirSync(root, { withFileTypes: true })) {
  if (entry.name === "README.md" && entry.isFile()) continue;
  if (entry.isDirectory() && (names.includes(entry.name) || entry.name === "t3-workflows"))
    continue;
  throw Error("Unexpected file or symlink in the public skills directory.");
}
for (const name of names) {
  if (!NodeFS.lstatSync(new URL(name, root)).isDirectory())
    throw Error("Use a real directory for " + name);
  const files = support[name] ?? [];
  checkContents(new URL(name + "/", root), ["SKILL.md", ...files]);
  const file = publicText(name + "/SKILL.md");
  const fields = /^---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---\n\n(# [^]+)\n?$/.exec(file);
  if (!fields || fields[1] !== name || fields[2].length > 250)
    throw Error("Check frontmatter and length for " + name);
  for (const relative of files) {
    const key = name + "/" + relative;
    if (!file.includes("](" + relative + ")")) throw Error("Missing skill link: " + key);
    resources[key] = publicText(key);
  }
  // The standalone pack keeps relative links. Inside Build the agent has no
  // skill directory, so give it the exact local tool argument instead.
  const linked = fields[3].replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, (_, title, relative) => {
    if (!files.includes(relative)) throw Error("Unapproved skill link in " + name);
    return title + ' (glitchless_skill_read file="' + name + "/" + relative + '")';
  });
  // Keep the portable guide readable end to end. Build sends the core and
  // only matching paragraphs, within the original per-guide prompt budget.
  const [body, ...sections] = linked.trim().split("\n\n## Field notes\n\n");
  const notes = sections[0]?.split("\n\n") ?? [];
  if (
    sections.length > 1 ||
    notes.length > 20 ||
    body.length > 3400 ||
    notes.some((note) => body.length + 2 + note.length > 3400 || !/[“`]/.test(note))
  )
    throw Error("Check field notes and prompt length for " + name);
  catalog[name] = { description: fields[2], body, notes };
}

function verify(path, data) {
  const destination = new URL(path, import.meta.url);
  const expected = JSON.stringify(data, null, 2) + "\n";
  const current = NodeFS.lstatSync(destination, { throwIfNoEntry: false });
  if (current && !current.isFile()) throw Error("The generated catalog must be a regular file.");
  if (process.argv.includes("--write")) NodeFS.writeFileSync(destination, expected);
  if (NodeFS.readFileSync(destination, "utf8") !== expected)
    throw Error("Update the skill catalog using node scripts/build-game-skills.mjs --write");
}
verify("../packages/shared/src/gameSkills.generated.json", catalog);
verify("../packages/glitchless-tools/skillFiles.generated.json", resources);
console.log(
  "Verified " +
    names.length +
    " bundled game skills and " +
    Object.keys(resources).length +
    " supporting files.",
);
