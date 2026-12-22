import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { observeSpeech, voiceTakes, resolveVoice } from "./speech.mjs";
import { humanRequest } from "./human.mjs";

const text = "[whispers] Hé! [angry] Go.";
const body = (name = "creative_generate_speech", args = { text }) =>
  Buffer.from(
    JSON.stringify({ id: "call", method: "tools/call", params: { name, arguments: args } }),
  );
const reply = (result, id = "call") => JSON.stringify({ jsonrpc: "2.0", id, result });
const bytes = (n) => Buffer.concat([Buffer.from("ID3"), Buffer.alloc(50, n)]);
const signal = new AbortController().signal;
async function local(t) {
  const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "build-takes-"));
  t.after(() => NodeFSP.rm(home, { recursive: true, force: true }));
  const game = NodePath.join(home, "game");
  await NodeFSP.mkdir(game);
  return { home, game };
}

NodeTest.test(
  "chunked speech preserves each signed take's own timing without copying the request or URL into the game",
  async (t) => {
    const { game, home } = await local(t);
    const url = "https://cdn.elevenlabsusercontent.com/out.mp3?variation=";
    const downloads = [];
    t.mock.method(globalThis, "fetch", async (where, options) => {
      downloads.push(where);
      NodeAssert.equal(options.credentials, "omit");
      NodeAssert.equal(options.redirect, "error");
      NodeAssert.equal(options.headers, undefined);
      return new Response(bytes(Number(where.at(-1))));
    });
    const observe = observeSpeech(game, body(), "text/event-stream", home);
    const takes = [1, 2].map((n) => ({
      url: url + n,
      alignment: {
        characters: ["H", "é"],
        character_start_times_seconds: [0, n / 10],
        character_end_times_seconds: [0.08, n / 10 + 0.1],
      },
    }));
    const data = Buffer.from(
      "event: message\r\ndata: " +
        reply({ content: [] }, "other") +
        "\r\n\r\ndata: " +
        reply({
          content: [
            { type: "text", text: JSON.stringify({ takes, headers: { x: "internal-only" } }) },
          ],
        }) +
        "\r\n\r\n",
    );
    for (let i = 0; i < data.length; i += 7) await observe(data.subarray(i, i + 7), signal);
    await observe(data, signal);
    NodeAssert.deepEqual(downloads, [url + 1, url + 2]);
    NodeAssert.deepEqual(await NodeFSP.readdir(game), []);
    const { takes: rows } = await humanRequest(game, { action: "takes" }, home);
    NodeAssert.equal(rows.length, 2);
    for (const [i, row] of rows.entries()) {
      NodeAssert.deepEqual(row.directions, ["whispers", "angry"]);
      NodeAssert.equal(row.alignment, true);
      const { audio, sidecar } = await resolveVoice(game, { take: row.id }, home);
      NodeAssert.deepEqual(await NodeFSP.readFile(audio), bytes(i + 1));
      const contents = await NodeFSP.readFile(sidecar, "utf8");
      NodeAssert.doesNotMatch(contents, /variation|internal-only|https:|base64/);
      NodeAssert.equal(JSON.parse(contents).text, text);
      NodeAssert.equal(
        JSON.parse(contents).alignment.character_start_times_seconds[1],
        (i + 1) / 10,
      );
      if (NodePath.sep === "/") NodeAssert.equal((await NodeFSP.stat(sidecar)).mode & 0o077, 0);
    }
    const file = NodePath.join(game, "renamed.mp3");
    await NodeFSP.writeFile(file, bytes(2));
    NodeAssert.equal(
      (await resolveVoice(game, { audio: file }, home)).sidecar,
      (await resolveVoice(game, { take: rows[1].id }, home)).sidecar,
    );
    await NodeAssert.rejects(
      resolveVoice(game, { take: rows[0].id, audio: file }, home),
      /differs/,
    );
    NodeAssert.deepEqual(await voiceTakes(home, home), []);
    await NodeAssert.rejects(resolveVoice(home, { take: rows[0].id }, home), /unavailable/);
  },
);

NodeTest.test(
  "inline audio and single TTS flows work, duplicate audio needs explicit selection",
  async (t) => {
    const { game, home } = await local(t);
    for (const data of [
      body("text_to_speech_with_timestamps"),
      body("creative_generate_in_flow", { node_type: "text_to_speech", inputs: [{ text }] }),
    ]) {
      const observe = observeSpeech(game, data, "application/json", home);
      const response = Buffer.from(
        reply({ structuredContent: { audio_base64: bytes(3).toString("base64") } }),
      );
      await observe(response.subarray(0, 11), signal);
      await observe(response.subarray(11), signal);
    }
    const rows = await voiceTakes(game, home);
    NodeAssert.equal(rows.length, 2);
    const { audio } = await resolveVoice(game, { take: rows[0].id }, home);
    await NodeAssert.rejects(resolveVoice(game, { audio }, home), /Multiple takes/);
    NodeAssert.equal((await resolveVoice(game, { audio, take: rows[1].id }, home)).audio, audio);
  },
);

NodeTest.test(
  "ignore failed calls, unrelated tools, oversized replies and untrusted download hosts",
  async (t) => {
    const { game, home } = await local(t);
    const mock = t.mock.method(globalThis, "fetch", async () => new Response(bytes(9)));
    for (const request of [
      body("music"),
      body("creative_generate_in_flow", { type: "image", text }),
      body("creative_generate_speech", { inputs: [{ text }, { text }] }),
    ])
      NodeAssert.equal(observeSpeech(game, request, "application/json", home), undefined);
    for (const response of [
      reply({ isError: true }),
      reply({ content: [] }, "wrong"),
      " ".repeat(3 * 1024 * 1024) + reply({ content: [] }),
    ]) {
      await observeSpeech(game, body(), "application/json", home)(Buffer.from(response), signal);
    }
    NodeAssert.deepEqual(await voiceTakes(game, home), []);
    const links = [
      "https://fakeelevenlabsusercontent.com/a",
      "https://elevenlabsusercontent.com.example.org/b",
      "https://name@elevenlabsusercontent.com/c",
      "http://elevenlabsusercontent.com/d",
    ];
    const observe = observeSpeech(game, body(), "application/json", home);
    await observe(
      Buffer.from(reply({ structuredContent: { takes: links.map((url) => ({ url })) } })),
      signal,
    );
    NodeAssert.equal(mock.mock.callCount(), 0);
    const [row] = await voiceTakes(game, home);
    NodeAssert.equal(row.audio, null);
    await NodeAssert.rejects(resolveVoice(game, { take: row.id }, home), /local audio/);
  },
);

NodeTest.test(
  "game photos, audio, timing and motion paths cannot escape the selected game",
  async (t) => {
    const { home, game } = await local(t);
    const outside = NodePath.join(home, "private.json");
    await NodeFSP.writeFile(outside, "{}");
    await NodeFSP.writeFile(NodePath.join(game, "line.mp3"), bytes(0));
    await NodeFSP.writeFile(NodePath.join(game, "first.jpg"), bytes(1));
    if (NodePath.sep === "/") {
      await NodeFSP.symlink(outside, NodePath.join(game, "second.png"));
      await NodeAssert.rejects(
        humanRequest(
          game,
          { action: "make", photos: ["first.jpg", "second.png"], out: "Ren" },
          home,
        ),
        /inside this game/,
      );
      await NodeFSP.symlink(outside, NodePath.join(game, "line.tags.json"));
      await NodeAssert.rejects(
        humanRequest(game, { action: "make", audio: "line.mp3", out: "Ren" }, home),
        /inside this game/,
      );
    }
    for (const args of [
      { photos: ["../first.jpg", "second.jpg"] },
      { photos: ["first.jpg", NodePath.join(home, "outside.png")] },
      { photos: ["first.jpg", "invalid.svg"] },
      { recipe: outside },
      { audio: "../voice.mp3" },
      { motions: [{ file: "../act.fbx", name: "Act" }] },
    ])
      await NodeAssert.rejects(
        humanRequest(game, { action: "make", out: "Ren", ...args }, home),
        /inside this game/,
      );
  },
);

NodeTest.test(
  "head verification accepts only game GLBs and an optional registered JSON",
  async (t) => {
    const { game, home } = await local(t);
    const request = {
      action: "verify-head",
      baseline: "first.glb",
      source: "second.glb",
      out: "Review",
    };
    for (const extra of [
      { source: undefined },
      { baseline: undefined },
      { audio: "line.mp3" },
      { photos: ["a.jpg", "b.jpg"] },
      { web: true },
    ])
      await NodeAssert.rejects(
        humanRequest(game, { ...request, ...extra }, home),
        /Use verify-head/,
      );
    await NodeAssert.rejects(
      humanRequest(game, { action: "make", headScan: "head.json", out: "Rig" }, home),
      /with make and photos/,
    );
    await NodeAssert.rejects(
      humanRequest(game, { action: "takes", baseline: "a.glb" }, home),
      /only with verify-head/,
    );
    for (const file of ["first.glb", "second.glb"])
      await NodeFSP.writeFile(NodePath.join(game, file), "fixture");
    for (const extra of [
      { baseline: "../first.glb" },
      { source: "second.fbx" },
      { headScan: "../outside.json" },
      { headScan: "front.jpg" },
    ])
      await NodeAssert.rejects(
        humanRequest(game, { ...request, ...extra }, home),
        /inside this game/,
      );
    NodeAssert.deepEqual((await NodeFSP.readdir(game)).sort(), ["first.glb", "second.glb"]);
  },
);

NodeTest.test("a Humanoit update check accepts no game inputs or remote overrides", async (t) => {
  const { game, home } = await local(t);
  for (const extra of [{ source: "game" }, { out: "check" }, { photos: ["a.jpg", "b.jpg"] }]) {
    await NodeAssert.rejects(
      humanRequest(game, { action: "check-updates", ...extra }, home),
      /check-updates alone/,
    );
  }
  await NodeAssert.rejects(
    humanRequest(game, { action: "check-updates", url: "https://example.invalid" }, home),
  );
  NodeAssert.deepEqual(await NodeFSP.readdir(game), []);
});

NodeTest.test("local GNM setup is separate from photos and accepts no endpoint", async (t) => {
  const { game, home } = await local(t);
  const photos = ["front.jpg", "angle.jpg"];
  for (const action of ["gnm-status", "install-gnm"]) {
    await NodeAssert.rejects(humanRequest(game, { action, photos }, home), /alone/);
    await NodeAssert.rejects(humanRequest(game, { action, url: "https://example.invalid" }, home));
  }
  for (const args of [{}, { photos, headScan: "scan.json" }]) {
    await NodeAssert.rejects(
      humanRequest(game, { action: "make", gnm: true, ...args }, home),
      /Use gnm with make/,
    );
  }
  NodeAssert.deepEqual(await NodeFSP.readdir(game), []);
});

NodeTest.test("a groom only reads its game folder and cannot consume a voice take", async (t) => {
  const { game, home } = await local(t);
  const bake = { action: "groom", source: "HairBake", out: "HairWeb" };
  await NodeFSP.mkdir(NodePath.join(game, bake.source));
  await NodeFSP.symlink(home, NodePath.join(game, "outside"), "dir");
  for (const source of ["..", "outside", home]) {
    await NodeAssert.rejects(humanRequest(game, { ...bake, source }, home), /inside this game/);
  }
  await NodeAssert.rejects(humanRequest(game, { ...bake, audio: "a.mp3" }, home), /just source/);
  await NodeAssert.rejects(humanRequest(game, { ...bake, action: "make" }, home), /Use groom/);
  await NodeAssert.rejects(NodeFSP.access(NodePath.join(game, bake.out)), { code: "ENOENT" });
});

NodeTest.test(
  "portrait restricts input to the game's own JSON and never consumes a take",
  async (t) => {
    const { game, home } = await local(t);
    const request = { action: "portrait", source: "look.json", out: "Finish" };
    await NodeFSP.writeFile(NodePath.join(home, "outside.json"), "{}");
    await NodeFSP.symlink(NodePath.join(home, "outside.json"), NodePath.join(game, "alias.json"));
    for (const source of ["../outside.json", "alias.json", "voice.mp3"]) {
      await NodeAssert.rejects(
        humanRequest(game, { ...request, source }, home),
        /inside this game/,
      );
    }
    await NodeAssert.rejects(
      humanRequest(game, { ...request, take: "a".repeat(32) }, home),
      /optional source JSON/,
    );
    await NodeAssert.rejects(NodeFSP.access(NodePath.join(game, request.out)), { code: "ENOENT" });
  },
);

NodeTest.test("wizard requests cannot consume offline inputs or pair implicitly", async (t) => {
  const { game } = await local(t);
  for (const extra of [
    { photos: ["a.jpg", "b.jpg"] },
    { out: "Rig" },
    { audio: "x.mp3" },
    { input: { revision: 1 } },
    { guide: "wizard", method: "close" },
    { confirmPaid: true },
  ]) {
    await NodeAssert.rejects(humanRequest(game, { action: "wizard", ...extra }), /Use wizard/);
  }
  for (const action of ["make", "takes", "check-updates"]) {
    await NodeAssert.rejects(
      humanRequest(game, { action, method: "close" }),
      /only with action wizard/,
    );
  }
  await NodeAssert.rejects(humanRequest(game, { action: "wizard", guide: "../outside" }));
  await NodeAssert.rejects(humanRequest(game, { action: "wizard", code: "private" }));
  const result = await humanRequest(game, { action: "wizard", method: "close" });
  NodeAssert.equal(result.connected, false);
  NodeAssert.deepEqual(await NodeFSP.readdir(game), []);
});

NodeTest.test("local studio scopes images and keeps provider calls separate", async (t) => {
  const { game, home } = await local(t);
  const opts = { action: "studio", brief: "Make a game character", references: ["photo.png"] };
  await NodeFSP.writeFile(NodePath.join(home, "outside.png"), "fixture");
  await NodeFSP.symlink(NodePath.join(home, "outside.png"), NodePath.join(game, "photo.png"));
  await NodeAssert.rejects(humanRequest(game, opts), /inside this game/);
  for (const extra of [
    { confirmPaid: true },
    { source: "ref.png" },
    { character: "runner" },
    { method: "review" },
    { code: "private" },
  ])
    await NodeAssert.rejects(humanRequest(game, { ...opts, ...extra }));
  await NodeAssert.rejects(humanRequest(game, { action: "wizard", method: "review" }));
  await NodeAssert.rejects(humanRequest(game, { action: "make", autoReview: true }));
  await NodeAssert.deepEqual(await humanRequest(game, { action: "studio", method: "close" }), {
    closed: true,
  });
});

NodeTest.test(
  "performance manifests stay within the audio folder, including linked recordings",
  async (t) => {
    const { home, game } = await local(t);
    const dir = NodePath.join(game, "audio");
    await NodeFSP.mkdir(dir);
    const source = NodePath.join(dir, "lines.json");
    const request = { action: "performances", source: "audio/lines.json", out: "Acting" };
    const write = (file) =>
      NodeFSP.writeFile(source, JSON.stringify({ clips: { open: { file } } }));
    await write("../other.mp3");
    await NodeAssert.rejects(humanRequest(game, request, home), /manifest directory/);
    await write("line.mp3");
    const outside = NodePath.join(home, "other.mp3");
    await NodeFSP.writeFile(outside, bytes(9));
    await NodeFSP.symlink(outside, NodePath.join(dir, "line.mp3"));
    await NodeAssert.rejects(humanRequest(game, request, home), /manifest directory/);
    await NodeAssert.rejects(
      humanRequest(game, { ...request, garment: "gear.json" }, home),
      /garment/,
    );
    await NodeAssert.rejects(NodeFSP.stat(NodePath.join(game, "Acting")), { code: "ENOENT" });
  },
);

NodeTest.test("UE wardrobe output belongs to the character creation action", async (t) => {
  const { game, home } = await local(t);
  await NodeAssert.rejects(
    humanRequest(game, { action: "takes", unreal: true }, home),
    /Use unreal with make/,
  );
});
