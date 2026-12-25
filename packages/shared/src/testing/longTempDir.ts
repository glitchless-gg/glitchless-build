// oxlint-disable effecttsgo/node-builtin-import -- runs once at test setup, outside any Effect runtime.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as HostProcess from "../HostProcess.ts";

// Windows runner temp paths use 8.3 names; canonicalize to long names before equality checks.
if (HostProcess.Platform.defaultValue() === "win32") {
  try {
    const longForm = NodeFS.realpathSync.native(NodeOS.tmpdir());
    process.env.TEMP = longForm;
    process.env.TMP = longForm;
  } catch {}
}

// macOS keeps its temporary folder behind a symlink, so a path a test makes there would differ from
// the resolved one the code under test reports.
if (HostProcess.Platform.defaultValue() === "darwin") {
  process.env.TMPDIR = NodeFS.realpathSync(NodeOS.tmpdir());
}
