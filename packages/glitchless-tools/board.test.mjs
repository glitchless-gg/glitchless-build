import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";
import * as NodeReadline from "node:readline";
import { encodePng } from "glitchless-ui";
import {
  BoardNotInitialized,
  boardTarget,
  createAssetBoards,
  hostAssetBoards,
  openHostedBoard,
} from "./board.mjs";

function fixture(t) {
  const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "test-build-board-"));
  const game = NodePath.join(temp, "Orchard");
  NodeFS.mkdirSync(game);
  const boards = createAssetBoards();
  t.after(async () => {
    await boards.close();
    NodeFS.rmSync(temp, { recursive: true, force: true });
  });
  return { temp, game, boards, config: NodePath.join(game, "glitchless.board.json") };
}
NodeTest.test(
  "inline review is passive and stale clicks cannot change a newer picture or verdict",
  async (t) => {
    const { game, boards, temp, config } = fixture(t);
    const list = () => boards.review(game, { action: "list" });
    NodeAssert.deepEqual(await list(), { status: "closed", items: [] });
    NodeAssert.equal(NodeFS.existsSync(config), false);
    const art = NodePath.join(game, "art");
    NodeFS.mkdirSync(art);
    const image = (r) => encodePng({ width: 1, height: 1, rgba: Buffer.from([r, 90, 230, 255]) });
    const tree = NodePath.join(art, "tree.png");
    NodeFS.writeFileSync(tree, image(12));
    NodeFS.writeFileSync(NodePath.join(art, "code.png"), "<script>game()</script>");
    const linked = NodePath.join(temp, "private.png");
    NodeFS.writeFileSync(linked, image(99));
    NodeFS.linkSync(linked, NodePath.join(art, "linked.png"));
    const first = await boards.review(game, { action: "start" });
    NodeAssert.equal(first.items.length, 1);
    const picture = first.items[0];
    NodeAssert.deepEqual(picture, {
      key: picture.key,
      path: "art/tree.png",
      name: "tree",
      verdict: null,
    });
    NodeAssert.match(picture.key, /^[0-9a-f]{64}$/);
    const port = await boards.open(game);
    const record = () => fetch("http://127.0.0.1:" + port + "/api/state").then((r) => r.json());
    const before = (await record()).seq;
    NodeAssert.deepEqual(await list(), first);
    NodeAssert.equal((await record()).seq, before);
    const kept = await boards.review(game, { action: "keep", key: picture.key });
    NodeAssert.equal(kept.items[0].verdict, "keep");
    NodeAssert.equal(Object.values((await record()).marks)[0].v, "keep");
    const stale = await boards.review(game, { action: "redo", key: picture.key });
    NodeAssert.equal(stale.status, "changed");
    NodeAssert.equal((await record()).seq, before + 1);
    const redo = await boards.review(game, { action: "redo", key: kept.items[0].key });
    NodeAssert.equal(redo.items[0].verdict, "redo");
    const clear = await boards.review(game, { action: "clear", key: redo.items[0].key });
    NodeAssert.equal(clear.items[0].verdict, null);
    const late = await boards.review(game, { action: "keep", key: picture.key });
    NodeAssert.equal(late.status, "changed");
    NodeAssert.equal(late.items[0].verdict, null);
    NodeFS.renameSync(tree, NodePath.join(temp, "previous.png"));
    NodeFS.writeFileSync(tree, image(41));
    const replaced = await boards.review(game, { action: "keep", key: clear.items[0].key });
    NodeAssert.equal(replaced.status, "changed");
    NodeAssert.equal((await record()).seq, before + 3);
    NodeFS.symlinkSync(temp, NodePath.join(game, "audio"), "junction");
    await NodeAssert.rejects(list(), /linked/);
  },
);
NodeTest.test("an Artist can list before setup and post only to the selected game", async (t) => {
  for (const hosted of [true, false]) {
    const { game, config, boards } = fixture(t);
    const host = hosted ? await hostAssetBoards() : boards;
    if (hosted) t.after(() => host.close());
    const folder = NodePath.join(game, "concept-artist-Ac12bD");
    NodeFS.mkdirSync(folder);
    NodeFS.writeFileSync(NodePath.join(folder, "tree.webp"), "fixture");
    NodeFS.writeFileSync(NodePath.join(folder, "tree.glb"), "model");
    const parent = NodeURL.pathToFileURL(game).href;
    NodeAssert.throws(() => boardTarget(folder, parent, ["../sibling/file.png"]));
    NodeAssert.throws(() => boardTarget(game, parent, []));
    const fromRoot = "concept-artist-Ac12bD/tree.webp";
    NodeAssert.deepEqual(
      boardTarget(folder, parent, [fromRoot]),
      boardTarget(folder, parent, ["tree.webp"]),
    );
    NodeAssert.throws(() =>
      boardTarget(folder, parent, ["concept-artist-Ac12bD/../sibling/file.png"]),
    );
    NodeFS.mkdirSync(NodePath.join(game, "captures"));
    NodeFS.writeFileSync(NodePath.join(game, "captures/oak.png"), "oak");
    NodeAssert.deepEqual(boardTarget(folder, parent, ["captures/oak.png"]).files, [
      NodePath.join("captures", "oak.png"),
    ]);
    const other = "concept-builder-Zy98xW/oak.png";
    NodeFS.mkdirSync(NodePath.join(game, NodePath.dirname(other)));
    NodeFS.writeFileSync(NodePath.join(game, other), "oak");
    NodeAssert.throws(() => boardTarget(folder, parent, [other]), /No file at/);
    NodeFS.rmSync(NodePath.join(game, "captures"), { recursive: true });
    NodeFS.rmSync(NodePath.join(game, NodePath.dirname(other)), { recursive: true });
    const child = NodeChildProcess.spawn(
      process.execPath,
      [
        NodePath.join(import.meta.dirname, "bin/glitchless-build-tools"),
        "glitchless-local",
        "--game-root",
        NodeURL.pathToFileURL(folder).href,
        "--board-root",
        parent,
      ],
      {
        timeout: 8000,
        env: {
          HOME: game,
          PATH: "/usr/bin:/bin",
          ...(hosted ? { GLITCHLESS_BOARD_SESSION: host.ticket(game, false) } : {}),
        },
      },
    );
    const lines = NodeReadline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const ask = async (method, params, id) => {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params, id }) + "\n");
      if (id) return JSON.parse((await lines.next()).value);
    };
    try {
      await ask(
        "initialize",
        {
          protocolVersion: "2025-06-18",
          clientInfo: { name: "test", version: "1" },
          capabilities: {},
        },
        1,
      );
      await ask("notifications/initialized", {});
      const list = async (options) => {
        const request = { action: "list", ...options };
        return (await ask("tools/call", { name: "glitchless_board", arguments: request }, 10))
          .result;
      };
      const first = await list({ state: "all", initialize: true });
      NodeAssert.ok(!first.isError, first.content[0].text);
      NodeAssert.deepEqual(JSON.parse(first.content[0].text), {
        state: "all",
        total: 0,
        shown: 0,
        by_group: {},
        items: [],
        agents_waiting: [],
        initialized: false,
      });
      NodeAssert.equal(JSON.parse((await list()).content[0].text).state, "waiting");
      NodeAssert.equal(NodeFS.existsSync(config), false);
      NodeAssert.equal(NodeFS.existsSync(NodePath.join(game, ".glitchless", "board")), false);
      NodeFS.writeFileSync(config, "{");
      NodeAssert.equal((await list()).isError, true);
      NodeFS.unlinkSync(config);
      NodeFS.mkdirSync(NodePath.join(game, ".glitchless", "board"), { recursive: true });
      NodeAssert.equal((await list()).isError, true);
      const port = await host.open(game, true);
      const reply = await ask(
        "tools/call",
        {
          name: "glitchless_board",
          arguments: {
            action: "post",
            files: [fromRoot, "tree.glb"],
            title: "Artist blossom",
            by: "Artist",
          },
        },
        2,
      );
      NodeAssert.ok(reply.result && !reply.result.isError, JSON.stringify(reply));
      const posted = JSON.parse(reply.result.content[0].text);
      NodeAssert.equal(JSON.parse((await list()).content[0].text).total, 1);
      NodeAssert.match(posted.skipped, /GLB/);
      NodeAssert.doesNotMatch(posted.next, /board_wait/);
      for (const files of [["tree.glb"], [fromRoot, "../outside.glb"]]) {
        const refusal = await ask(
          "tools/call",
          { name: "glitchless_board", arguments: { action: "post", files, title: "No post" } },
          3,
        );
        NodeAssert.equal(refusal.result.isError, true);
      }
      const value = await (await fetch("http://127.0.0.1:" + port + "/api/state")).json();
      const item = value.sections[0].items[0];
      NodeAssert.equal(item.name, "Artist blossom");
      NodeAssert.equal(item.takes.at(-1).files.length, 1);
      NodeAssert.equal(value.sections.length, 1);
      NodeAssert.equal(item.takes.at(-1).files[0].name, "tree.webp");
      NodeAssert.deepEqual(value.problems, []);
      NodeAssert.equal(NodeFS.existsSync(NodePath.join(folder, "glitchless.board.json")), false);

      const voices = Array.from({ length: 15 }, (_, index) => "Suzu_line_" + (index + 1) + ".mp3");
      for (const voice of voices) NodeFS.writeFileSync(NodePath.join(folder, voice), "fixture");
      const post = async (files, item) =>
        (
          await ask(
            "tools/call",
            {
              name: "glitchless_board",
              arguments: { action: "post", files, title: "Suzu lines", by: "Artist", item },
            },
            4,
          )
        ).result;
      const refused = await post([...voices, "../other/secret.mp3"]);
      NodeAssert.equal(refused.isError, true);
      const absent = await post([...voices, ".glitchless-art/v3/missing.png"]);
      NodeAssert.match(absent.content[0].text, /send the exact paths to the lead/);
      NodeAssert.equal((await post(voices, posted.posted)).isError, true);
      const before = await list({ state: "all" });
      NodeAssert.doesNotMatch(before.content[0].text, /Suzu lines/);
      const sent = await post(voices);
      NodeAssert.ok(!sent.isError, sent.content[0].text);
      const receipt = JSON.parse(sent.content[0].text);
      NodeAssert.equal(receipt.files, 15);
      NodeAssert.equal(new Set(receipt.posted).size, 2);
      const updated = await (await fetch("http://127.0.0.1:" + port + "/api/state")).json();
      const takes = updated.sections
        .flatMap((section) => section.items)
        .flatMap(({ takes }) => takes.filter((take) => take.title?.includes("Suzu lines")));
      NodeAssert.deepEqual(takes.map((take) => take.files.length).sort(), [7, 8]);
      NodeAssert.deepEqual(
        takes.flatMap((take) => take.files.map((clip) => clip.name)).sort(),
        voices.toSorted(),
      );
    } finally {
      child.stdin.end();
    }
  }
});

NodeTest.test(
  "opens only on demand and delivers live agent posts to the same game board",
  async (t) => {
    const { temp, game, config, boards } = fixture(t);
    NodeFS.writeFileSync(NodePath.join(temp, "glitchless.board.json"), "{}");
    await NodeAssert.rejects(boards.open(game), /No asset collection/);
    NodeAssert.equal(NodeFS.existsSync(config), false);
    const [port, same] = await Promise.all([boards.open(game, true), boards.open(game, true)]);
    NodeAssert.equal(port, same);
    NodeAssert.equal(await boards.open(game), port);
    const url = "http://127.0.0.1:" + port;
    const ping = await (await fetch(url + "/api/ping")).json();
    NodeAssert.equal(ping.project, "Orchard");
    const empty = await (await fetch(url + "/api/state")).json();
    NodeAssert.deepEqual(empty.problems, []);
    NodeAssert.deepEqual(empty.sections, []);
    NodeAssert.equal(NodeFS.existsSync(NodePath.join(game, "art")), false);
    NodeAssert.equal(
      (await fetch(url + "/api/state", { headers: { "sec-fetch-site": "cross-site" } })).status,
      403,
    );
    const page = await fetch(url);
    NodeAssert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    const html = await page.text();
    NodeAssert.match(html, /<title>Assets<\/title>/);
    NodeAssert.match(html, /class="word"><span>Assets<\/span>/);
    NodeAssert.doesNotMatch(html, /Glitchless Board/);
    NodeAssert.match(html, /<dialog id="art-preview"/);
    NodeAssert.match(html, /preview\.showModal\(\)/);
    NodeAssert.match(
      html,
      /<details class="board-details">.*id="problems".*id="msgs".*<\/details>/s,
    );
    NodeAssert.match(html, /id="fit-board" type="checkbox" checked> Fit to view/);
    NodeAssert.match(html, /:has\(#fit-board:checked\) \.grid/);
    const nonce = /style-src 'nonce-([^']+)'/.exec(
      page.headers.get("content-security-policy"),
    )?.[1];
    NodeAssert.ok(nonce && html.includes(`<style nonce="${nonce}">`));
    NodeAssert.equal(html.match(/<script\b/g)?.length, 1);
    NodeAssert.equal((await fetch(url + "/api/verdict", { method: "POST" })).status, 403);
    NodeAssert.equal((await fetch(url + "/api/match", { method: "POST" })).status, 403);
    NodeFS.mkdirSync(NodePath.join(game, "art"));
    NodeFS.writeFileSync(NodePath.join(game, "art", "tree.png"), "fixture");
    const response = await fetch(url + "/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "board_post",
          arguments: { title: "Pink blossom take", files: ["art/tree.png"], by: "Artist" },
        },
      }),
    });
    const posted = await response.json();
    NodeAssert.ok(posted.result && !posted.result.isError, JSON.stringify(posted));
    const state = await (await fetch(url + "/api/state")).text();
    NodeAssert.match(state, /Pink blossom take/);
    const second = NodePath.join(temp, "Other");
    NodeFS.mkdirSync(second);
    const other = await boards.open(second, true);
    NodeAssert.notEqual(other, port);
    const otherState = await (await fetch("http://127.0.0.1:" + other + "/api/state")).text();
    NodeAssert.doesNotMatch(otherState, /Pink blossom take/);
    NodeFS.symlinkSync(temp, NodePath.join(game, "audio"), "junction");
    NodeAssert.equal((await fetch(url + "/api/state")).status, 403);
    await boards.close();
    await NodeAssert.rejects(fetch(url + "/api/ping"));
    NodeAssert.equal(
      NodeFS.existsSync(NodePath.join(game, ".glitchless", "board", "server.json")),
      false,
    );
  },
);
NodeTest.test(
  "opens one board for a linked game root and never removes another game's marker on shutdown",
  async (t) => {
    const { game, boards, temp, config } = fixture(t);
    const link = NodePath.join(temp, "link");
    NodeFS.symlinkSync(game, link, "junction");
    const port = await boards.open(link, true);
    NodeAssert.equal(NodeFS.existsSync(config), true);
    NodeAssert.equal(await boards.open(game, true), port);
    NodeAssert.notEqual((await boards.review(link, { action: "list" })).status, "closed");
    const records = NodePath.join(game, ".glitchless", "board");
    NodeFS.renameSync(records, records + "-moved");
    NodeFS.symlinkSync(temp, records, "junction");
    const foreign = NodePath.join(temp, "server.json");
    NodeFS.writeFileSync(foreign, JSON.stringify({ pid: process.pid }));
    await boards.close();
    NodeAssert.equal(NodeFS.existsSync(foreign), true);
  },
);
NodeTest.test(
  "refuses foreign roots, linked files, media folders, record folders and logs without rewriting config",
  async (t) => {
    const { temp, game, config, boards } = fixture(t);
    NodeFS.symlinkSync(temp, NodePath.join(game, "external"), "junction");
    for (const object of [
      { root: ".." },
      { sections: [{ folder: "../other", kind: "pictures" }] },
      { sections: [{ folder: "external/add", kind: "pictures" }] },
      { logs: [{ file: "../other.csv" }] },
    ]) {
      const json = JSON.stringify(object);
      NodeFS.writeFileSync(config, json);
      await NodeAssert.rejects(boards.open(game, true));
      NodeAssert.equal(NodeFS.readFileSync(config, "utf8"), json);
    }
    NodeFS.unlinkSync(config);
    NodeFS.symlinkSync(temp, NodePath.join(game, ".glitchless"), "junction");
    await NodeAssert.rejects(boards.open(game, true));
    NodeAssert.equal(NodeFS.existsSync(config), false);
    NodeAssert.equal(NodeFS.existsSync(NodePath.join(temp, "board")), false);
  },
);

NodeTest.test(
  "a helper's renders are grouped, decisions stay, and an edited config keeps Build's checks",
  async (t) => {
    const { temp, game, config, boards } = fixture(t);
    const crew = "playable-level-Bd34eF";
    const put = (file) => {
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(game, file)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(game, file), "fixture");
    };
    for (let i = 10; i < 50; i++) put(crew + "/renders/frame_" + i + ".png");
    put(crew + "/poster.png");
    put(crew + "/tmp/crop.png");
    const base = "http://127.0.0.1:" + (await boards.open(game, true));
    const look = async () => {
      const view = await (await fetch(base + "/api/state")).json();
      const items = view.sections.flatMap((section) => section.items);
      return { view, ids: items.map((item) => item.id).sort() };
    };
    const first = await look();
    const run = crew + "/renders/frame_####.png";
    NodeAssert.deepEqual(first.ids, [crew + "/poster.png", run]);
    NodeAssert.deepEqual(first.view.left, [
      { section: crew, frames: 40, runs: 1, ignored: 1, over: 0 },
    ]);
    const token = /"token":"([a-f0-9]+)"/.exec(await (await fetch(base)).text())[1];
    const vote = await fetch(base + "/api/verdict", {
      method: "POST",
      headers: { "x-board-owner": token },
      body: JSON.stringify({ item: crew + "/poster.png", v: "keep" }),
    });
    NodeAssert.equal(vote.status, 200);

    const settings = JSON.parse(NodeFS.readFileSync(config, "utf8"));
    NodeFS.writeFileSync(config, JSON.stringify({ ...settings, ignore: ["*.png", "!tmp"] }));
    const edited = await look();
    NodeAssert.deepEqual(edited.ids, [crew + "/poster.png"]);
    NodeAssert.equal(edited.view.marks[crew + "/poster.png"].v, "keep");

    NodeFS.symlinkSync(temp, NodePath.join(game, "external"), "junction");
    const sections = [{ title: "Outside", kind: "pictures", folder: "external" }];
    NodeFS.writeFileSync(config, JSON.stringify({ sections, buildCrewFolders: true }));
    const refused = await look();
    NodeAssert.deepEqual(refused.ids, edited.ids);
    NodeAssert.match(refused.view.problems[0], /last good settings.*linked/);
  },
);

NodeTest.test(
  "a board that does not list helper folders still takes what a helper posts",
  async (t) => {
    const { game, config, boards } = fixture(t);
    const crew = "playable-music-Bd34eF";
    NodeFS.mkdirSync(NodePath.join(game, crew));
    NodeFS.mkdirSync(NodePath.join(game, "notes"));
    for (const file of [crew + "/a.png", crew + "/b.png", crew + "/song.mp3", "notes/c.png"])
      NodeFS.writeFileSync(NodePath.join(game, file), "fixture");
    NodeFS.writeFileSync(config, JSON.stringify({ sections: [], buildCrewFolders: false }));
    const base = "http://127.0.0.1:" + (await boards.open(game, false));
    const look = async () => (await fetch(base + "/api/state")).json();
    const post = async (file) => {
      const body = {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "board_post", arguments: { by: "Composer", title: file, files: [file] } },
      };
      const headers = { "content-type": "application/json" };
      const response = await fetch(base + "/mcp", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      return (await response.json()).result;
    };
    const before = await look();
    NodeAssert.deepEqual([before.sections.flatMap((s) => s.items), before.left], [[], []]);
    for (const file of [crew + "/song.mp3", crew + "/b.png"])
      NodeAssert.ok(!(await post(file)).isError, file);
    NodeAssert.match(JSON.stringify(await post("notes/c.png")), /Not posted/);
    const after = await look();
    const files = after.sections.flatMap((s) => s.items).flatMap((i) => i.takes[0].files);
    NodeAssert.deepEqual(files.map((f) => f.name).sort(), ["b.png", "song.mp3"]);
    for (const { src } of files) NodeAssert.equal((await fetch(base + src)).status, 200);
  },
);

NodeTest.test("the first artist can exit without closing the creator's board", async (t) => {
  const { game } = fixture(t);
  let worker;
  process.once("worker", (started) => (worker = started));
  const host = await hostAssetBoards();
  t.after(() => host.close());
  const artist = host.ticket(game, false);
  const unknown = artist.split(":")[0] + ":" + NodeCrypto.randomUUID();
  const refused = (error) => !(error instanceof BoardNotInitialized);
  await NodeAssert.rejects(openHostedBoard(artist, true), refused);
  await NodeAssert.rejects(openHostedBoard(unknown, false), refused);
  await NodeAssert.rejects(openHostedBoard(artist, false), BoardNotInitialized);
  await NodeAssert.rejects(openHostedBoard("1:wrong", false));
  const lead = host.ticket(game, true);
  const port = await openHostedBoard(lead, true);
  NodeAssert.equal(await openHostedBoard(artist, false), port);
  NodeAssert.equal(await host.open(game, false), port);
  NodeAssert.equal(await openHostedBoard(host.ticket(game, false), false), port);
  const answer = NodeChildProcess.spawnSync(
    process.execPath,
    ["-e", `fetch("http://127.0.0.1:${port}/api/state").then((r) => r.text()).then(console.log)`],
    { encoding: "utf8", timeout: 5000 },
  );
  NodeAssert.match(answer.stdout, /"sections"/, "the board must not need the server's thread");

  const marker = NodePath.join(game, ".glitchless", "board", "server.json");
  await worker.terminate();
  NodeAssert.equal(NodeFS.existsSync(marker), false);
  const reopened = await openHostedBoard(artist, false);
  NodeAssert.equal(reopened, port, "an open tab must find the board again");
  NodeAssert.equal(JSON.parse(NodeFS.readFileSync(marker, "utf8")).port, reopened);
  NodeAssert.ok((await fetch("http://127.0.0.1:" + reopened + "/api/ping")).ok);
  await host.close();
  NodeAssert.equal(NodeFS.existsSync(marker), false);
});

NodeTest.test(
  "Live follows posts until held, votes on exactly that take and passes an immutable shot to F8",
  async (t) => {
    const { chromium } = NodeModule.createRequire(
      new URL("../../apps/web/package.json", import.meta.url),
    )("playwright");
    const browser = await chromium.launch({ args: ["--mute-audio", "--use-mock-keychain"] });
    t.after(() => browser.close());
    for (const width of [1320, 375]) {
      const { game, boards } = fixture(t);
      const base = "http://127.0.0.1:" + (await boards.open(game, true));
      const art = NodePath.join(game, "art");
      NodeFS.mkdirSync(art);
      const image = (r) => encodePng({ width: 1, height: 1, rgba: Buffer.from([r, 90, 230, 255]) });
      const post = async (n, item) => {
        NodeFS.writeFileSync(NodePath.join(art, n + ".png"), image(n));
        const result = await (
          await fetch(base + "/mcp", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: n,
              method: "tools/call",
              params: {
                name: "board_post",
                arguments: {
                  by: "Terrain",
                  title: "Valley " + n,
                  files: ["art/" + n + ".png"],
                  note: "PRIVATE PROMPT",
                  item,
                },
              },
            }),
          })
        ).json();
        NodeAssert.ok(!result.result?.isError, JSON.stringify(result));
      };
      const state = async () => (await fetch(base + "/api/state")).json();
      await post(1);
      const entry = (await state()).sections[0].items[0];
      const board = await browser.newPage({ viewport: { width, height: 850 } });
      board.setDefaultTimeout(5500);
      try {
        const errors = [];
        board.on("pageerror", (e) => errors.push(e.message));
        await board.goto(base);
        await board.locator("#root .stage img").first().waitFor();
        const bulk = board.locator("#keep-all");
        await bulk.filter({ hasText: "Keep all · 1" }).waitFor();
        NodeAssert.equal(await board.evaluate(() => document.documentElement.scrollWidth), width);
        NodeAssert.deepEqual((await state()).marks, {});
        await board.getByRole("button", { name: "Live", exact: true }).click();
        await board.getByText("Valley 1", { exact: true }).first().waitFor();
        await post(2);
        await board.locator("#take-name").filter({ hasText: "Valley 2" }).waitFor();
        await board.getByRole("button", { name: "Hold #1 Valley 1" }).click();
        await board
          .getByRole("textbox", { name: "Note for this take" })
          .fill("Keep that soft light");
        await post(3, entry.id);
        await board.getByRole("button", { name: "+1 new · Catch up" }).waitFor();
        NodeAssert.equal(await board.locator("#take-name").innerText(), "Valley 1");
        NodeAssert.match(await board.locator("#credit").innerText(), /terrain/);
        NodeAssert.doesNotMatch(await board.locator("body").innerText(), /PRIVATE PROMPT|\.png/);
        NodeAssert.equal(await board.evaluate(() => document.documentElement.scrollWidth), width);
        const vote = async (name, expected) => {
          const received = board.waitForResponse((r) => r.url() === base + "/api/verdict");
          await board.getByRole("button", { name, exact: true }).click();
          NodeAssert.equal((await received).status(), 200);
          const mark = (await state()).marks[entry.id];
          NodeAssert.equal(mark.v, expected);
          NodeAssert.equal(mark.take, entry.takes.at(-1).take);
          NodeAssert.equal(mark.note, "Keep that soft light");
        };
        await vote("Keep", "pick");
        await vote("Redo", "redo");
        await bulk.filter({ hasText: "Keep all · 1" }).waitFor();
        const bulkResponse = board.waitForResponse((r) => r.url() === base + "/api/verdict");
        await bulk.click();
        NodeAssert.equal((await (await bulkResponse).json()).kept, 1);
        const after = (await state()).marks;
        NodeAssert.equal(after[entry.id].v, "redo");
        NodeAssert.equal(after[entry.id].note, "Keep that soft light");
        NodeAssert.equal(Object.values(after).filter((m) => m.v === "keep").length, 1);
        NodeAssert.equal(await board.evaluate(() => document.documentElement.scrollWidth), width);
        const digest = NodeCrypto.createHash("sha256").update(image(1)).digest("hex");
        await board.getByRole("button", { name: "Compare in Play", exact: true }).click();
        await board.waitForURL(new RegExp("#match/" + digest + "\\.png/\\d+$"));
        const shot = NodePath.join(game, ".glitchless-art", "shot-" + digest + ".png");
        NodeAssert.deepEqual(NodeFS.readFileSync(shot), image(1));
        NodeFS.writeFileSync(shot, image(9));
        const refused = board.waitForResponse((r) => r.url().startsWith(base + "/api/match"));
        await board.getByRole("button", { name: "Compare in Play", exact: true }).click();
        NodeAssert.equal((await refused).status(), 409);
        NodeAssert.deepEqual(NodeFS.readFileSync(shot), image(9));
        NodeFS.writeFileSync(shot, image(1));
        await board.getByRole("button", { name: "+1 new · Catch up" }).click();
        NodeAssert.equal(await board.locator("#take-name").innerText(), "Valley 3");
        await board.getByRole("button", { name: "Pause", exact: true }).click();
        const latest = (await state()).sections[0].items
          .find((item) => item.id === entry.id)
          .takes.at(-1);
        NodeFS.writeFileSync(NodePath.join(art, "3.png"), image(4));
        const stale = await board.evaluate(
          async ({ item, key }) => {
            const result = await post("/api/verdict", { item, v: "keep", take: { key } });
            const pin = await post("/api/match?take=" + key + "&file=0", {});
            return [result.status, pin.status];
          },
          { item: entry.id, key: latest.key },
        );
        NodeAssert.deepEqual(stale, [409, 409]);
        await post(5);
        await board.getByRole("button", { name: "Keep", exact: true, disabled: true }).waitFor();
        NodeAssert.equal((await state()).marks[entry.id].v, "redo");
        NodeAssert.deepEqual(NodeFS.readFileSync(shot), image(1));
        await board.getByRole("button", { name: "Grid", exact: true }).click();
        await board.locator("#root .stage img").first().click();
        await board.locator("#art-preview[open]").waitFor();
        await board.keyboard.press("Escape");

        const audio = NodePath.join(game, "audio");
        NodeFS.mkdirSync(audio);
        const files = ["Suzu_attack_1.wav", "Suzu_attack_2.wav"];
        for (const file of files) NodeFS.writeFileSync(NodePath.join(audio, file), "fixture");
        const voice = await (
          await fetch(base + "/mcp", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 6,
              method: "tools/call",
              params: {
                name: "board_post",
                arguments: {
                  title: "Suzu battle cries",
                  files: files.map((file) => "audio/" + file),
                },
              },
            }),
          })
        ).json();
        NodeAssert.ok(!voice.result?.isError);
        await board.reload();
        await board.locator("#root audio[aria-label='Suzu_attack_1.wav']").first().waitFor();
        await board.getByRole("button", { name: "Live", exact: true }).click();
        await board.getByRole("button", { name: "Suzu attack 2", exact: true }).click();
        const player = board.locator("#feature audio[aria-label='Suzu attack 2']");
        await player.waitFor();
        NodeAssert.match(decodeURIComponent(await player.getAttribute("src")), /Suzu_attack_2/);
        NodeAssert.equal(await player.getAttribute("preload"), "none");
        NodeAssert.equal(await player.evaluate((clip) => clip.paused && clip.controls), true);
        NodeAssert.equal(await board.evaluate(() => document.documentElement.scrollWidth), width);
        NodeAssert.deepEqual(errors, []);
      } finally {
        await board.close();
      }
    }
  },
);
