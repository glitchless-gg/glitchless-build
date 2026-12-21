// oxlint-disable effecttsgo/node-builtin-import -- reads the repository playbook synchronously to compare it with the bundled copy
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";

import { TRIAGE_PLAYBOOK } from "./triagePrompt.ts";

it("stays byte-identical to .github/triage/PLAYBOOK.md", () => {
  const canonicalPath = NodePath.join(
    import.meta.dirname,
    "../../../../.github/triage/PLAYBOOK.md",
  );
  assert.equal(TRIAGE_PLAYBOOK, NodeFS.readFileSync(canonicalPath, "utf8"));
});

it("routes triage reports to Build and security reports to private support", () => {
  const repo = "glitchless-gg/glitchless-build";
  assert.include(TRIAGE_PLAYBOOK, `repos/${repo}`);
  assert.include(TRIAGE_PLAYBOOK, `https://github.com/${repo}/issues/new?template=via-triage.yml`);
  assert.include(TRIAGE_PLAYBOOK, "support@glitchless.gg");
});
