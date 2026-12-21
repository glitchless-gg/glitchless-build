import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { deckRequest } from "./deck.mjs";

const request = {
  project: import.meta.dirname,
  game: "test-game",
  action: "measure",
  device: "test-device",
};
function standIn() {
  const actions = [];
  const api = {
    PROJECT_FILES: ["package.json"],
    readProject: () => [{ id: "test-game" }],
    measure: async (game, options) => {
      actions.push(["measure", game.id, options.which]);
      return { report: "measured" };
    },
    send: async (game, options) => actions.push(["send", game.id, options.which]),
    launch: async (game, options) => actions.push(["launch", game.id, options.which]),
  };
  return { actions, api };
}
NodeTest.test("invalid, ambiguous or incomplete requests never touch a device", async () => {
  const { api, actions } = standIn();
  for (const input of [
    {},
    { ...request, device: "  " },
    { ...request, game: "another-game" },
    { ...request, action: undefined },
    { ...request, action: "send", seconds: 30 },
    { ...request, save_as: "../outside" },
    { ...request, action: "send", device: undefined },
  ]) {
    NodeAssert.equal((await deckRequest(input, api)).isError, true);
  }
  NodeAssert.deepEqual(actions, []);
});
NodeTest.test("measurement never sends and a transfer never implies launch", async () => {
  const { api, actions } = standIn();
  NodeAssert.equal((await deckRequest(request, api)).content[0].text, "measured");
  await deckRequest({ ...request, action: "send" }, api);
  await deckRequest({ ...request, action: "send-and-launch" }, api);
  NodeAssert.deepEqual(
    actions,
    ["measure", "send", "send", "launch"].map((action) => [action, "test-game", "test-device"]),
  );
});
NodeTest.test(
  "launch errors preserve the earlier transfer result without leaking the transport error",
  async () => {
    const { api, actions } = standIn();
    api.launch = async () => {
      throw Error("stand-in error");
    };
    const result = await deckRequest({ ...request, action: "send-and-launch" }, api);
    NodeAssert.equal(result.isError, true);
    NodeAssert.match(result.content[0].text, /Build sent/);
    NodeAssert.doesNotMatch(result.content[0].text, /stand-in/);
    NodeAssert.equal(actions.length, 1);
  },
);
