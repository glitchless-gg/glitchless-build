import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeModule from "node:module";
import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";
import { addScreen, callTool, encodePng, search, serve, setGame } from "glitchless-ui";

function fixture(t) {
  const library = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "build-library-"));
  t.after(() => NodeFS.rmSync(library, { recursive: true, force: true }));
  const file = NodePath.join(library, "pixel.png");
  NodeFS.writeFileSync(
    file,
    encodePng({ width: 1, height: 1, rgba: Buffer.from([50, 60, 40, 255]) }),
  );
  const add = (game, title, description, category = "hud", tags = []) =>
    addScreen(library, { game, title, category, file, description, tags });
  setGame(library, "hades-ii", { name: "Hades II" });
  add("hades-ii", "Choice grid", "Boon selection during a run");
  setGame(library, "starcraft-ii", { name: "StarCraft II" });
  add("starcraft-ii", "Base layout", "Different sequel");
  add("other", "Boon selection", "Different game");
  add("orchard", "Café tower defense", "Real time strategy");
  return { library, add };
}

NodeTest.test("rank game and description together, keep partial hits and honor filters", (t) => {
  const { library } = fixture(t);
  const find = (query, game) => search(library, { query, game }).results.map((r) => r.title);
  NodeAssert.deepEqual(find("Hades 2 boon"), ["Choice grid", "Boon selection"]);
  NodeAssert.deepEqual(find("boon", "Hades 2"), ["Choice grid"]);
  NodeAssert.deepEqual(find("cafe td"), ["Café tower defense"]);
  NodeAssert.deepEqual(find("rts"), ["Café tower defense"]);
  NodeAssert.deepEqual(find("hade"), ["Choice grid"]);
  NodeAssert.deepEqual(find("2").sort(), ["Base layout", "Choice grid"]);
  NodeAssert.equal(find("ui").length, 4);
});

function launchBrowser() {
  const { chromium } = NodeModule.createRequire(
    new URL("../../apps/web/package.json", import.meta.url),
  )("playwright");
  return chromium.launch({ args: ["--mute-audio", "--use-mock-keychain"] });
}

function libraryMcp(library, project, method, params) {
  const entry = NodeURL.fileURLToPath(new URL("./bin/glitchless-build-tools", import.meta.url));
  const result = NodeChildProcess.execFileSync(
    process.execPath,
    [entry, "glitchless-ui", "--game-root", NodeURL.pathToFileURL(library).href],
    {
      env: { ...process.env, GLITCHLESS_UI_LIBRARY: library, GLITCHLESS_UI_PROJECT: project },
      encoding: "utf8",
      input: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) + "\n",
    },
  );
  return JSON.parse(result).result;
}

NodeTest.test(
  "ui_add requires a title and recovers only omitted titles on new external references with a stable ID",
  (t) => {
    const { library } = fixture(t);
    const key = "c".repeat(64);
    const { tools } = libraryMcp(library, key, "tools/list", {});
    const { inputSchema } = tools.find((tool) => tool.name === "ui_add");
    NodeAssert.ok(inputSchema.required.includes("title"));
    NodeAssert.equal(inputSchema.properties.title.minLength, 1);
    const fields = {
      game: "crossing",
      category: "hud",
      image: NodePath.join(library, "pixel.png"),
      id: "river-crossing-hud",
      own: false,
    };
    for (const bad of [
      { title: "" },
      { title: " " },
      { title: null },
      { title: 3 },
      { title: false },
      { own: true },
      { own: undefined },
      { replace: true },
      { id: undefined },
      { id: "../capture" },
      { id: "a--b" },
      { id: "UPPER" },
      { id: "ab" },
      { id: "a".repeat(61) },
      { id: "3-a" },
      { id: "has space" },
    ]) {
      NodeAssert.throws(
        () => callTool(library, "ui_add", { ...fields, ...bad }, key),
        /needs a title/,
      );
    }
    const saved = libraryMcp(library, key, "tools/call", { name: "ui_add", arguments: fields });
    NodeAssert.match(saved.content[0].text, /^Saved crossing\/river-crossing-hud/);
    const capture = search(library, { game: "crossing", query: "river" }).results[0];
    NodeAssert.equal(capture.title, "River crossing hud");
    NodeAssert.equal(capture.own, false);
    NodeAssert.equal(capture.source.project, key);
    const read = (id, game) =>
      libraryMcp(library, key, "tools/call", { name: "ui_get", arguments: { id, game } });
    const exact = read(capture.id);
    NodeAssert.equal(exact.content[1].type, "image");
    NodeAssert.deepEqual(read(fields.id, fields.game), exact);
    NodeAssert.equal(read(fields.id, "other").isError, true);
    NodeAssert.equal(read(fields.id).isError, true);
    NodeAssert.equal(read(undefined, fields.game).isError, true);
    NodeAssert.equal(read("missing-screen", fields.game).isError, true);
    NodeAssert.equal(read(capture.id, "other").isError, true);
    NodeAssert.equal(read(capture.id + "/another").isError, true);
    NodeAssert.throws(() => callTool(library, "ui_add", fields, key), /already in the library/);
  },
);

NodeTest.test(
  "Build scopes reference saves to one game, while the global library remains available",
  async (t) => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    for (const width of [1320, 375]) {
      const { library, add } = fixture(t);
      const project = "a".repeat(64);
      const external = "hades-ii";
      setGame(library, external, { own: false });
      add(external, "Legacy tag", "Bridge study", "hud", ["kora-sunbound"]);
      add(external, "Similar tag", "Unrelated", "hud", ["kora-sunbound-sequel"]);
      const citation = add("starcraft-ii", "Reused screen", "Economy study");
      const save = (title, key) => {
        const result = libraryMcp(library, key, "tools/call", {
          name: "ui_add",
          arguments: {
            game: external,
            title,
            category: "hud",
            own: false,
            image: NodePath.join(library, "pixel.png"),
            tags: key === project ? [] : ["kora-sunbound"],
          },
        });
        NodeAssert.match(result.content[0].text, /^Saved /);
      };
      save("Another project", "b".repeat(64));
      const server = await serve({ library, port: 0 });
      t.after(() => {
        server.close();
        server.closeAllConnections();
      });
      const page = await browser.newPage({ viewport: { width, height: 820 } });
      page.setDefaultTimeout(5000);
      const base = "http://127.0.0.1:" + server.address().port + "/";
      const params = new URLSearchParams({ project, tag: "kora-sunbound", ref: citation.id });
      params.append("tag", "orchard");
      await page.goto(base + "#/project?" + params);
      const titles = page.locator("#main .card .title");
      await titles.first().waitFor();
      NodeAssert.deepEqual((await titles.allInnerTexts()).sort(), [
        "Café tower defense",
        "Legacy tag",
        "Reused screen",
      ]);
      NodeAssert.equal(await page.locator("#this-game").getAttribute("aria-pressed"), "true");
      NodeAssert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      save("Fresh from helper", project);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await titles.filter({ hasText: "Fresh from helper" }).waitFor();
      NodeAssert.equal(await titles.count(), 4);
      await page.reload();
      await titles.filter({ hasText: "Fresh from helper" }).waitFor();
      NodeAssert.equal(await titles.count(), 4);
      await page.locator("#all-games").click();
      await titles.filter({ hasText: "Another project" }).first().waitFor();
      await page.getByRole("searchbox").fill("Legacy");
      await page.waitForURL("**/#/search/Legacy");
      await page.locator("#this-game").click();
      NodeAssert.equal(await page.getByRole("searchbox").inputValue(), "Legacy");
      NodeAssert.deepEqual(await titles.allInnerTexts(), ["Legacy tag"]);
      NodeAssert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.goto(base + "#/project?project=" + "c".repeat(64));
      await page.reload();
      await page.getByText(/No references for this game yet/).waitFor();
      await page.locator("#all-games").click();
      await titles.filter({ hasText: "Fresh from helper" }).first().waitFor();
      await page.close();
    }
  },
);

NodeTest.test("typing before the initial library response needs no second refresh", async (t) => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const { library } = fixture(t);
  const server = await serve({ library, port: 0 });
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  for (const width of [1320, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 820 } });
    page.setDefaultTimeout(3000);
    const query = page.locator("#q");
    await page.route(
      "**/library.json",
      async (route) => {
        const response = await route.fetch();
        await query.fill("Hades 2 boon");
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await page.goto(base);
    const titles = page.locator("#main .card .title");
    await titles.first().waitFor();
    NodeAssert.deepEqual(await titles.allInnerTexts(), ["Choice grid", "Boon selection"]);
    NodeAssert.equal(await query.inputValue(), "Hades 2 boon");
    NodeAssert.ok(await query.evaluate((input) => input === document.activeElement));
    await titles.first().click();
    await page.locator("#view.open").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#view.open").waitFor({ state: "hidden" });
    NodeAssert.equal(await query.inputValue(), "Hades 2 boon");
    await query.clear();
    await page.waitForURL(base + "/#/");
    NodeAssert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.close();
  }
});

NodeTest.test(
  "a game reference arriving during search shows up without losing focus",
  async (t) => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    for (const width of [1280, 375]) {
      const { library, add } = fixture(t);
      const server = await serve({ library, port: 0 });
      const base = "http://127.0.0.1:" + server.address().port;
      try {
        NodeAssert.equal((await fetch(base + "/%zz")).status, 400);
        const page = await browser.newPage({ viewport: { width, height: 820 } });
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.setDefaultTimeout(5500);
        await page.goto(base);
        const query = page.locator("#q");
        await query.fill("Hades 2 boon");
        const first = page.locator("#main .card .title").first();
        await page.locator("#main h1").filter({ hasText: "Hades 2 boon" }).waitFor();
        NodeAssert.equal(await first.innerText(), "Choice grid");
        add("hades-ii", "Boon shop", "A shop", "shop", ["genre:Action RPG"]);
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.locator("#main .card .title").filter({ hasText: "Boon shop" }).waitFor();
        NodeAssert.equal(await first.innerText(), "Boon shop");
        NodeAssert.equal(
          await page.locator("#genre-filter option").last().innerText(),
          "Action RPG",
        );
        NodeAssert.equal(await query.inputValue(), "Hades 2 boon");
        NodeAssert.ok(await query.evaluate((el) => el === document.activeElement));
        NodeAssert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        );
        NodeAssert.deepEqual(errors, []);
        await page.close();
      } finally {
        server.close();
        server.closeAllConnections();
      }
    }
  },
);

NodeTest.test(
  "game rows separate external games and keep game type filters while browsing",
  async (t) => {
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const { library, add } = fixture(t);
    for (let i = 0; i < 14; i++) {
      const game = `extra-${i}`;
      setGame(library, game, { name: `Towers of the Sun (Reference collection ${i})`, own: false });
      add(game, "Army", "Unit count");
    }
    add("hades-ii", "Boon options", "Menu choices", "dialogue", ["roguelike", "action-menu"]);
    setGame(library, "extra-0", { genre: ["Roguelike"] });
    add("hades-ii", "Power meter", "Energy gauge");
    const server = await serve({ library, port: 0 });
    t.after(() => {
      server.close();
      server.closeAllConnections();
    });
    const base = "http://127.0.0.1:" + server.address().port;
    for (const width of [1320, 375]) {
      const page = await browser.newPage({ viewport: { width, height: 820 } });
      page.setDefaultTimeout(4000);
      await page.goto(base);
      await page.locator("#main .cover").first().waitFor();
      const query = page.getByRole("searchbox");
      const toggle = page.getByRole("button", { name: /Filters/ });
      const rows = page.locator("#main .row");
      NodeAssert.deepEqual((await rows.locator("h2").allTextContents()).slice(0, 3), [
        "My Games",
        "External Games",
        "Recently added",
      ]);
      NodeAssert.equal(await rows.first().locator(".cover").count(), 4);
      NodeAssert.equal(await rows.nth(1).locator(".cover").count(), 14);
      await rows.nth(1).getByRole("link", { name: "See all 14" }).click();
      await page.getByRole("heading", { name: "External Games", level: 1 }).waitFor();
      NodeAssert.equal(await page.locator("#main .grid .cover").count(), 14);
      NodeAssert.equal(await page.locator("#main .cover:not([href^='#/game/extra-'])").count(), 0);
      NodeAssert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.goBack();
      await rows.first().waitFor();
      const game = page.getByRole("combobox", { name: "Game", exact: true });
      const genre = page.getByRole("combobox", { name: "Game type" });
      const type = page.getByRole("combobox", { name: "Screen type" });
      const titles = page.locator("#main .card .title");
      NodeAssert.ok(await query.evaluate((input) => input.clientWidth > innerWidth * 0.65));
      NodeAssert.equal(await toggle.getAttribute("aria-expanded"), "false");
      await toggle.click();
      NodeAssert.equal(await page.locator("#media-filter").isVisible(), false);
      await genre.selectOption("roguelike");
      await page.getByRole("status").filter({ hasText: "4 screens · Roguelike" }).waitFor();
      NodeAssert.deepEqual((await titles.allInnerTexts()).sort(), [
        "Army",
        "Boon options",
        "Choice grid",
        "Power meter",
      ]);
      await game.selectOption("hades-ii");
      await type.selectOption("hud");
      await page.getByText("2 screens", { exact: false }).waitFor();
      NodeAssert.deepEqual((await titles.allInnerTexts()).sort(), ["Choice grid", "Power meter"]);
      await query.fill("boon? #1 & 2");
      await query.press("Enter");
      await page.getByRole("heading", { name: /boon\? #1 & 2/ }).waitFor();
      NodeAssert.deepEqual(await titles.allInnerTexts(), ["Choice grid"]);
      await titles.first().click();
      await page.locator("#view.open").waitFor();
      await page.keyboard.press("Escape");
      await page.locator("#view.open").waitFor({ state: "hidden" });
      await page.reload();
      await page.getByRole("heading", { name: /boon\? #1 & 2/ }).waitFor();
      await toggle.click();
      NodeAssert.equal(await game.inputValue(), "hades-ii");
      NodeAssert.equal(await genre.inputValue(), "roguelike");
      NodeAssert.equal(await page.locator("#filter-count").textContent(), "3");
      NodeAssert.equal(await type.inputValue(), "hud");
      NodeAssert.equal(await query.inputValue(), "boon? #1 & 2");
      NodeAssert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await toggle.click();
      await page.getByRole("button", { name: "Clear filters" }).click();
      await titles.filter({ hasText: "Boon options" }).waitFor();
      NodeAssert.equal(await titles.count(), 3);
      NodeAssert.equal(await page.locator("#genre-filter").inputValue(), "");
      NodeAssert.equal(await query.inputValue(), "boon? #1 & 2");
      await query.clear();
      await page.locator("#main .cover").first().waitFor();
      await page.close();
    }
  },
);

NodeTest.test(
  "a saved clip shares its searchable timeline with the browser and crew",
  async (t) => {
    const encoders = NodeChildProcess.spawnSync("ffmpeg", ["-hide_banner", "-encoders"], {
      encoding: "utf8",
    });
    if (
      !encoders.stdout?.includes("libvpx-vp9") ||
      NodeChildProcess.spawnSync("ffprobe", ["-version"]).status !== 0
    ) {
      return t.skip("Requires FFmpeg with libvpx-vp9 and ffprobe");
    }
    const { library } = fixture(t);
    const video = NodePath.join(library, "fade.webm");
    NodeChildProcess.execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=160x90:rate=10:duration=2",
      "-c:v",
      "libvpx-vp9",
      video,
    ]);
    const save = (cues) =>
      callTool(library, "ui_add", {
        video,
        game: "orchard",
        title: "Menu fade",
        category: "title",
        description: "Title transition",
        tags: ["tower-defense"],
        cues,
      });
    for (const invalid of [
      '{label:"oops",time:alert(1)}',
      `{label:"${"x".repeat(1024)}",time:0.5}`,
      "{time:0,time:1}",
      '{"time":1,"extra":"value"}',
      { time: "1" },
      { time: 1, label: 42 },
      { time: -1 },
      { time: 3 },
    ]) {
      NodeAssert.throws(() => save([invalid]), /cue|seconds/);
    }
    const saved = save([
      { time: 0, label: "Menu appears" },
      '{label:"Cursor pulse",time:0.7}',
      '{"time":2,"label":"End"}',
    ]);
    NodeAssert.match(saved[0].text, /1\.900s  End/);
    const last = callTool(library, "ui_get", { game: "orchard", id: "menu-fade", at: [2] });
    NodeAssert.match(last[1].text, /1\.900s  End/);
    const hits = callTool(library, "ui_search", { media: "video", query: "cursor pulse" });
    NodeAssert.match(hits[0].text, /Cursor pulse/);
    const browser = await launchBrowser();
    t.after(() => browser.close());
    const server = await serve({ library, port: 0 });
    t.after(() => {
      server.close();
      server.closeAllConnections();
    });
    for (const width of [1320, 375]) {
      const page = await browser.newPage({ viewport: { width, height: 820 } });
      page.setDefaultTimeout(4500);
      await page.goto("http://127.0.0.1:" + server.address().port);
      await page.locator("#toggle-filters").click();
      await page.locator("#genre-filter").selectOption("tower-defense");
      await page.getByRole("status").filter({ hasText: "2 screens · Tower defense" }).waitFor();
      await page.locator("#media-filter").selectOption("video");
      await page.waitForURL(/media=video/);
      await page.locator("#main h1").filter({ hasText: "Results" }).waitFor();
      const titles = page.locator("#main .card .title");
      NodeAssert.deepEqual(await titles.allInnerTexts(), ["Menu fade"]);
      const query = page.getByRole("searchbox");
      await query.fill("cursor pulse");
      await page.locator("#main h1").filter({ hasText: "cursor pulse" }).waitFor();
      await titles.click();
      const player = page.locator("#player video");
      await page.waitForFunction(() => document.querySelector("#player video")?.readyState > 0);
      await page.getByRole("button", { name: "Loop", exact: true }).click();
      await page.getByRole("button", { name: "Play at 0.5 times speed" }).click();
      await page.locator(".moment").filter({ hasText: "Cursor pulse" }).click();
      NodeAssert.ok(
        await player.evaluate(
          (v) =>
            v.paused &&
            v.muted &&
            v.loop &&
            v.playbackRate === 0.5 &&
            Math.abs(v.currentTime - 0.7) < 0.01,
        ),
      );
      await player.evaluate((v) => v.play());
      await page.waitForFunction(() => document.querySelector("#player video")?.currentTime > 0.74);
      NodeAssert.ok(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            document.querySelector("#view").scrollWidth <= innerWidth,
        ),
      );
      await page.keyboard.press("Escape");
      await player.waitFor({ state: "detached" });
      NodeAssert.equal(await page.locator("#media-filter").inputValue(), "video");
      await page.locator(".clear").click();
      await page.waitForFunction(() => !location.hash.includes("media="));
      NodeAssert.equal(await query.inputValue(), "cursor pulse");
      await page.close();
    }
  },
);
