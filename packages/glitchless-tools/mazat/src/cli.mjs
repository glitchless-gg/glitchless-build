import * as NodeUtil from "node:util";
import { at, runtime, setup } from "./install.mjs";
import { createSession, fields, description, result } from "./api.mjs";

async function mcp(session) {
  const root = await runtime();
  const sdk = "node_modules/@modelcontextprotocol/sdk/dist/esm/server/";
  const { McpServer } = await at(root, sdk + "mcp.js");
  const { StdioServerTransport } = await at(root, sdk + "stdio.js");
  const { z } = await at(root, "node_modules/zod/index.js");
  const server = new McpServer({ name: "glitchless-anime", version: "0.1.0" });
  server.registerTool(
    "glitchless_anime",
    { description, inputSchema: fields(z) },
    async (args, ctx) => {
      try {
        return result(await session.request(args, ctx.signal));
      } catch (e) {
        return {
          isError: true,
          content: [{ type: "text", text: e.code ? "Check the local files." : e.message }],
        };
      }
    },
  );
  process.stdin.once("end", session.close);
  await server.connect(new StdioServerTransport());
}
const help = [
  "glitchless-anime status | setup [--from PINNED_GIT] [--destination DIR] | check-updates [--offline]",
  "glitchless-anime options [--section templates] | pieces [--slot Top] [--body Female] [--query TEXT]",
  "glitchless-anime make --template akane --name Kaede --out Hero [--patch JSON] [--hybrid true|JSON]",
  'glitchless-anime make --source Hero/character.avatar.json --patch \'{"build":"Chibi"}\' --out HeroSmall',
  "glitchless-anime retune --source Hero/motion/profile.json",
  "glitchless-anime motions [--query kick] [--offset 24]",
  "glitchless-anime make --source Hero/character.avatar.json --motion Hero/motion/profile.json --out HeroB",
  "glitchless-anime inspect --source Hero/character.vrm",
  "glitchless-anime editor [--source FILE | --template akane] [--reference IMAGE]",
  "glitchless-anime mcp | native-mcp",
].join("\n");
export async function main(argv) {
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) return console.log(help);
  const [action, ...args] = argv;
  const options = Object.fromEntries(
    "from destination source recipe template name out patch section slot body query offset reference motion hybrid"
      .split(" ")
      .map((k) => [k, { type: "string" }]),
  );
  const { values: v } = NodeUtil.parseArgs({
    args,
    options: { ...options, offline: { type: "boolean" } },
  });
  if (action === "setup") {
    if (Object.keys(v).some((k) => !["from", "destination"].includes(k)))
      throw Error("Use setup with optional from and destination.");
    return console.log(JSON.stringify(await setup(v)));
  }
  const session = createSession(process.cwd(), { scoped: false });
  if (!args.length && action === "mcp") return mcp(session);
  if (!args.length && action === "native-mcp") return at(await runtime(), "tools/mcp.js");
  if (v.offline && action !== "check-updates") throw Error("Use offline with check-updates.");
  if (v.recipe) {
    if (v.source || v.template) throw Error("Choose one recipe, template or source.");
    v.source = v.recipe;
    delete v.recipe;
  }
  if (v.template) {
    v.recipe = { template: v.template, ...(v.name ? { name: v.name } : {}) };
    delete v.name;
    delete v.template;
  }
  if (v.offset) v.offset = Number(v.offset);
  if (v.motion?.trimStart().startsWith("{")) v.motion = JSON.parse(v.motion);
  if (v.hybrid !== undefined) v.hybrid = JSON.parse(v.hybrid);
  if (v.patch) v.patch = JSON.parse(v.patch);
  const { offline, ...input } = v;
  if (action === "editor") {
    process.once("SIGINT", session.close);
    process.once("SIGTERM", session.close);
  }
  console.log(
    JSON.stringify(await session.request({ action: offline ? "status" : action, ...input })),
  );
}
