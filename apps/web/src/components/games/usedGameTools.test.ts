import { expect, it } from "vite-plus/test";
import { RunId, TurnItemId } from "@t3tools/contracts";
import { latestPlayMapWrite, usedGameTools } from "./usedGameTools";

it("refreshes Play for completed map saves across single and batched file edits", () => {
  const save = {
    id: TurnItemId.make("save"),
    runId: RunId.make("lead"),
    type: "file_change" as const,
    status: "completed" as const,
    fileName: "/game/.glitchless/play.json",
  };
  expect(latestPlayMapWrite([save])).toBe(save);
  const batch = {
    ...save,
    id: TurnItemId.make("batch"),
    fileName: "index.html",
    changes: [{ operation: "update", path: "game\\.glitchless\\play.json" }],
  };
  expect(
    latestPlayMapWrite([
      save,
      batch,
      { ...save, status: "running" },
      { ...save, status: "failed" },
      { ...save, fileName: "play.json" },
      { ...save, fileName: ".glitchless/play.json.bak" },
      { type: "dynamic_tool", toolName: "write", status: "completed", output: save.fileName },
    ]),
  ).toBe(batch);
  const shell = {
    ...save,
    type: "command_execution" as const,
    input: "node -e 'fs.writeFileSync(\".glitchless/play.json\", contents)'",
  };
  expect(
    latestPlayMapWrite([
      batch,
      shell,
      { ...shell, exitCode: 1 },
      { ...shell, input: "echo .glitchless/play.json.bak" },
    ]),
  ).toBe(shell);
});

it("credits a renamed Antigravity server to the tool it stands for", () => {
  const call = (toolName: string) =>
    ({ type: "dynamic_tool", toolName, status: "completed", output: {} }) as const;
  expect(
    usedGameTools([
      call("build-glitchless-ui.ui_add"),
      call("build-glitchless-local-2.glitchless_board"),
      call("build-private.run"),
    ]),
  ).toEqual(["References", "Assets"]);
});
