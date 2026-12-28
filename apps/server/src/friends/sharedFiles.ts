// oxlint-disable effecttsgo/node-builtin-import -- Works on the same native file handles as the game copy it extends.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { GameSyncFile } from "@t3tools/contracts";

import * as Files from "../gameSync/gameFiles.ts";

/** GitHub refuses a file over 100 MB, and a push over 2 GB. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 1.9 * 1024 ** 3;
const MAX_MERGE_BYTES = 2 * 1024 * 1024;

const PLAY_FILE = ".glitchless/play.json";

const looksPrivate = (name: string) =>
  /^\.(?:npmrc|netrc|pypirc|git-credentials|aws|ssh|gnupg)$/i.test(name) ||
  /^id_(?:rsa|dsa|ecdsa|ed25519)/i.test(name) ||
  /\.(?:pem|key|p8|p12|pfx|jks|keystore|mobileprovision|env|kdbx)$/i.test(name) ||
  /^(?:credentials|secrets?|service[-_]?account|client_secret)\b.*\.(?:json|ya?ml|toml|txt|ini)$/i.test(
    name,
  );

/** Whether a file may travel to, or arrive from, a friend at all. */
export const isShareable = (path: string) =>
  Files.acceptsPath(path) &&
  !path.split("/").some(looksPrivate) &&
  (!/^\.glitchless\//i.test(path) || path.toLowerCase() === PLAY_FILE);

const AGENT_FOLDER =
  /(?:^|\/)(?:\.claude|\.codex|\.cursor|\.gemini|\.agents|\.agent|\.opencode|\.kiro|\.grok|\.pi|\.vscode|\.idea|\.husky|\.devcontainer|\.github)(?:\/|$)/i;
const AGENT_FILE =
  /(?:^|\/)(?:\.mcp\.json|mcp\.json|(?:agents|claude|gemini|skill)(?:\.[a-z]+)?\.md|\.cursorrules|\.windsurfrules|opencode\.jsonc?|t3\.json|\.gitmodules|\.gitattributes|\.gitconfig|\.lfsconfig|\.envrc)$/i;

/**
 * Files that tell agents or tools on this computer what to run. A friend's versions wait for a
 * person, because an agent with full access would follow them without asking.
 */
export const steersAgents = (path: string) =>
  AGENT_FOLDER.test(path) || AGENT_FILE.test(path) || path.toLowerCase() === PLAY_FILE;

export interface TreeEntry {
  readonly mode: string;
  readonly sha: string;
  readonly size: number;
}
export type Tree = ReadonlyMap<string, TreeEntry>;

/** Reads `git ls-tree -r -l -z`. */
export const readTree = (output: string): Tree => {
  const tree = new Map<string, TreeEntry>();
  for (const line of output.split("\0")) {
    const match = /^(\d{6}) (\w+) ([0-9a-f]+) +(\d+|-)\t([\s\S]+)$/.exec(line);
    if (match)
      tree.set(match[5]!, { mode: match[1]!, sha: match[3]!, size: Number(match[4]) || 0 });
  }
  return tree;
};

/** Leaves out links, submodules and names this computer cannot hold or should not take. */
export const acceptedTree = (tree: Tree): Tree => {
  const spelled = new Set<string>();
  return new Map(
    Array.from(tree).filter(([path, { mode }]) => {
      const lower = path.toLowerCase();
      if ((mode !== "100644" && mode !== "100755") || !isShareable(path) || spelled.has(lower))
        return false;
      spelled.add(lower);
      return true;
    }),
  );
};

export interface Arrivals {
  readonly write: ReadonlyMap<string, TreeEntry>;
  readonly remove: readonly string[];
  /** Changed by both, with the version both started from. */
  readonly both: ReadonlyMap<
    string,
    { readonly theirs: TreeEntry; readonly base: string | undefined }
  >;
  /** Agent settings that changed there, to ask about. */
  readonly held: readonly string[];
}

/** What a friend's version does to this game. `here` lists every file on disk, shared or not. */
export function planArrivals(input: {
  readonly base: Tree;
  readonly theirs: Tree;
  readonly mine: ReadonlyMap<string, { readonly sha: string }>;
  readonly here: ReadonlyMap<string, GameSyncFile>;
}): Arrivals {
  const { base, theirs, mine, here } = input;
  const write = new Map<string, TreeEntry>();
  const remove: string[] = [];
  const both = new Map<string, { theirs: TreeEntry; base: string | undefined }>();
  const held: string[] = [];
  const added: [string, TreeEntry][] = [];
  for (const path of new Set([...base.keys(), ...theirs.keys()])) {
    const before = base.get(path)?.sha;
    const incoming = theirs.get(path);
    const own = mine.get(path)?.sha;
    if (incoming?.sha === before || incoming?.sha === own) continue;
    if (steersAgents(path)) held.push(path);
    else if (incoming === undefined) {
      if (own === before) remove.push(path);
    } else if (own === undefined && !here.has(path)) added.push([path, incoming]);
    else if (own !== undefined && own === before) write.set(path, incoming);
    else both.set(path, { theirs: incoming, base: before });
  }
  // One name in two spellings is one file on Windows and macOS.
  const gone = new Set(remove);
  const spelled = new Set<string>();
  for (const path of here.keys()) if (!gone.has(path)) spelled.add(path.toLowerCase());
  for (const [path, incoming] of added)
    if (spelled.has(path.toLowerCase())) both.set(path, { theirs: incoming, base: undefined });
    else write.set(path, incoming);
  return { write, remove, both, held };
}

/** Scenes, maps and art are text too, but two halves of one rarely make a scene that opens. */
export const isMergeable = (path: string, size: number) =>
  size <= MAX_MERGE_BYTES &&
  /\.(?:[cm]?[jt]sx?|gd|cs|cpp|cc|c|h|hpp|py|lua|luau|glsl|hlsl|wgsl|vert|frag|gdshader|shader|css|scss|html?|vue|svelte|md|txt|csv|ini|cfg|toml|ya?ml|json|gml)$/i.test(
    path,
  );

export async function parsesStill(path: string, file: string): Promise<boolean> {
  if (!/\.json$/i.test(path)) return true;
  try {
    JSON.parse(await NodeFSP.readFile(file, "utf8"));
    return true;
  } catch {
    return false;
  }
}

/** Whether something is still at `path`, so a file this computer only leaves out is not a deletion. */
export const isOnDisk = (root: string, path: string) => Files.isPresent(NodePath.join(root, path));
