import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as device from "glitchless-deck";
import { z } from "zod";

// A model must specify the exact paired device, game and operation. Do not
// fall back to the machine's global default game or send a build by omission.
const name = z.string().trim().min(1).max(160);
const runName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
export const deckInput = {
  action: z
    .enum(["measure", "send", "send-and-launch"])
    .describe(
      "Use only the operation the creator requested. Measuring runs the already-installed game.",
    ),
  device: name.describe("The paired Deck name confirmed by the creator."),
  game: name.describe("Exact local game ID in this project's Deck configuration."),
  project: name.optional().describe("Game root if different from the current working directory."),
  seconds: z.number().min(2).max(300).optional(),
  warmup: z.number().min(0).max(120).optional(),
  save_as: runName.optional(),
  compare_to: runName.optional(),
};
const input = z.object(deckInput).strict();
const log = () => {};
const reply = (text, isError = false) => ({ isError, content: [{ type: "text", text }] });
export async function deckRequest(raw, api = device) {
  const parsed = input.safeParse(raw);
  if (!parsed.success)
    return reply("Choose the game ID, paired device and operation before using Steam Deck.", true);
  const args = parsed.data;
  const sending = args.action !== "measure";
  if (
    sending &&
    [args.seconds, args.warmup, args.save_as, args.compare_to].some((x) => x !== undefined)
  )
    return reply("Measurement options only apply to measure. No build sent.", true);
  try {
    const root = NodePath.resolve(args.project ?? process.cwd());
    const file = api.PROJECT_FILES.map((name) => NodePath.join(root, name)).find((path) =>
      NodeFS.lstatSync(path, { throwIfNoEntry: false })?.isFile(),
    );
    if (!file)
      return reply(
        "This game folder has no local Steam Deck configuration. Check the project folder first.",
        true,
      );
    const games = api.readProject(file).filter((game) => game.id === args.game);
    if (games.length !== 1)
      return reply("Choose one exact game ID from the local Steam Deck configuration.", true);
    const game = games[0];
    const options = { which: args.device, log };
    if (!sending) {
      const result = await api.measure(game, {
        ...options,
        seconds: args.seconds,
        warmup: args.warmup,
        saveAs: args.save_as,
        compareTo: args.compare_to,
      });
      return reply(result.report);
    }
    await api.send(game, options);
    if (args.action === "send-and-launch") {
      try {
        await api.launch(game, options);
      } catch {
        return reply("Build sent. Launch failed. Check the device before retrying.", true);
      }
      return reply("Build sent and launch requested on the selected Steam Deck.");
    }
    return reply("Build sent to the selected Steam Deck. No launch requested.");
  } catch {
    return reply(
      "The Steam Deck operation did not complete. Check the game configuration, pairing and device before retrying.",
      true,
    );
  }
}
