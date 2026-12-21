import { cleanPreviewExports, previewExportsRoot } from "./lib/preview-exports.mjs";
import * as NodeOS from "node:os";
import { cleanStaleScratch } from "./lib/preview-storage.mjs";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== "--apply"))
  throw Error("Run studio:clean to preview or pass --apply.");
const apply = args[0] === "--apply";
const result = cleanStaleScratch({ apply });
if (NodeOS.type() === "Darwin")
  result.push(...(await cleanPreviewExports(previewExportsRoot(), { apply })));
if (!result.length) console.log("No abandoned builds, test profiles or older unpacked previews.");
for (const item of result) console.log(item.state + " · " + item.name);
