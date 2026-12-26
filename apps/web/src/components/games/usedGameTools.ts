import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { gameProviders } from "@t3tools/shared/glitchless";

const providers = new Map<string, string>([
  ...gameProviders.map((p) => [p.id, p.name] as const),
  ["glitchless-ui", "References"],
  ["glitchless-board", "Assets"],
  ["glitchless-local", "Glitchless Local"],
]);

type Call = Pick<
  Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>,
  "type" | "status" | "toolName" | "output"
>;

type FileChange = Pick<
  Extract<OrchestrationV2TurnItem, { type: "file_change" }>,
  "type" | "id" | "runId" | "status" | "fileName" | "changes"
>;

type Command = Pick<
  Extract<OrchestrationV2TurnItem, { type: "command_execution" }>,
  "type" | "id" | "runId" | "status" | "input" | "exitCode"
>;

export type GameActivity =
  | Call
  | FileChange
  | Command
  | {
      type: Exclude<
        OrchestrationV2TurnItem["type"],
        "dynamic_tool" | "file_change" | "command_execution"
      >;
    };

// A file event invalidates the listing. Only the server's validated listing
// supplies launch paths, never the text of a tool call or a diff.
export function latestPlayMapWrite(activity: readonly GameActivity[]) {
  const map = /(?:^|[\\/])\.glitchless[\\/]play\.json$/;
  return activity.findLast((item): item is FileChange | Command => {
    if (item.type === "command_execution")
      return (
        item.status === "completed" &&
        !item.exitCode &&
        /\.glitchless[\\/]play\.json(?![\w.-])/.test(item.input)
      );
    return (
      item.type === "file_change" &&
      item.status === "completed" &&
      (map.test(item.fileName) || !!item.changes?.some(({ path }) => map.test(path)))
    );
  });
}

export function usedGameTools(activity: readonly GameActivity[]) {
  const tools = new Set<string>();
  for (const item of activity) {
    if (item.type !== "dynamic_tool" || item.status !== "completed" || !item.toolName) continue;
    if (
      item.output &&
      typeof item.output === "object" &&
      "isError" in item.output &&
      item.output.isError
    )
      continue;
    const toolName = item.toolName.replace(
      /^(mcp__)?build-([a-z-]+?)(?:-\d+)?(?=__|\.|\/)/i,
      "$1$2",
    );
    const server =
      /^(?:mcp__)?([a-z-]+)(?:__|\.|\/)(?!list_tools$|get_account$|check_auth$).+$/i.exec(
        toolName,
      )?.[1];
    const name = /^(?:mcp__)?glitchless-local(?:__|\.|\/)glitchless_board$/i.test(toolName)
      ? "Assets"
      : server && providers.get(server.toLowerCase());
    if (name) tools.add(name);
  }
  return [...tools];
}
