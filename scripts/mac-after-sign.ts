// oxlint-disable effecttsgo/node-builtin-import -- electron-builder runs afterSign outside the Effect runtime.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

interface MacSignContext {
  readonly appOutDir: string;
  readonly packager: { readonly appInfo: { readonly productFilename: string } };
}

// ShipIt can install as root. The desktop user must be able to read the entire
// bundle and traverse its directories, even when packaging under umask 077.
async function checkBundle(app: string, action: "prepare" | "verify"): Promise<void> {
  const product = NodePath.basename(app, ".app");
  const executable = NodePath.join(app, "Contents", "MacOS", product);
  let foundExecutable = false;
  async function visit(path: string): Promise<void> {
    const stat = await NodeFSP.lstat(path);
    // Electron frameworks contain links. Never chmod or descend through one.
    if (stat.isSymbolicLink()) return;
    if (!stat.isDirectory() && !stat.isFile())
      throw new Error(`Unexpected Mac bundle entry: ${path}`);
    const runnable = stat.isDirectory() || (stat.mode & 0o111) !== 0;
    if (path === executable && stat.isFile() && runnable) foundExecutable = true;
    const expected = runnable ? 0o755 : 0o644;
    const mode = stat.mode & 0o7777;
    if (mode !== expected) {
      if (action === "verify") {
        throw new Error(
          `Mac update permissions for ${path} are ${mode.toString(8)}, expected ${expected.toString(8)}`,
        );
      }
      if (stat.isFile() && stat.nlink > 1)
        throw new Error(`Refusing to chmod a hard link: ${path}`);
      await NodeFSP.chmod(path, expected);
    }
    if (stat.isDirectory()) {
      for (const name of await NodeFSP.readdir(path)) await visit(NodePath.join(path, name));
    }
  }
  await visit(app);
  if (!foundExecutable) throw new Error(`Missing or non-executable Mac app binary: ${executable}`);
}

// Run after the signature and staple are in place, before the ZIP and block map.
export default async function afterSign({ appOutDir, packager }: MacSignContext): Promise<void> {
  await checkBundle(NodePath.join(appOutDir, packager.appInfo.productFilename + ".app"), "prepare");
}

export function verifyMacUpdatePermissions(app: string): Promise<void> {
  return checkBundle(app, "verify");
}
