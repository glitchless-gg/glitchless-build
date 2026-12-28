// Shared by Build and the bundled stdio MCP. Only an explicit open can
// initialize a game. Never inherit a parent project's config or global record.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";
import * as NodeWorkerThreads from "node:worker_threads";
import { CONFIG_FILE, createServer, loadConfig, servingNow } from "glitchless-board";
import { imageInfo } from "glitchless-ui";
import { liveBoard } from "./board-live.mjs";

function requireLocal(root, file) {
  const relative = NodePath.relative(root, file);
  if (
    relative === ".." ||
    relative.startsWith(".." + NodePath.sep) ||
    NodePath.isAbsolute(relative)
  )
    throw new Error("The board can only use this game's folders.");
  let current = root;
  for (const part of ["", ...relative.split(NodePath.sep)]) {
    current = NodePath.join(current, part);
    const stat = NodeFS.lstatSync(current, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink() || (stat?.isFile() && stat.nlink !== 1))
      throw new Error("The board cannot use linked files or folders.");
  }
}

function validatePaths(config) {
  const { root, file, stateDir } = config;
  requireLocal(root, file);
  for (const name of ["server.json", "port.json", "events.jsonl", "cursors.json"])
    requireLocal(root, NodePath.join(stateDir, name));
  for (const section of config.sections) requireLocal(root, section.folder);
  for (const log of config.logs) requireLocal(root, log.file);
}

// A helper's folder holds its whole workspace, not a folder of finished art. The creator's own
// "ignore" list comes after these, so "!build" there brings a folder back.
const crewIgnore = ["tmp", "temp", "cache", "scratch", "thumbs", "thumbnails", "build", "dist"];
const crewFrames = 24;
const shotName = /^shot-[a-f0-9]{64}\.(?:png|webp|jpg)$/;

const assignment = /^(?:concept|playable)-[a-z0-9-]{1,48}-[a-zA-Z0-9]{6}$/;

export function boardTarget(cwd, parent, files) {
  const work = NodeFS.realpathSync(cwd);
  const root = parent ? NodeFS.realpathSync(NodeURL.fileURLToPath(parent)) : work;
  if (parent && (NodePath.dirname(work) !== root || !assignment.test(NodePath.basename(work))))
    throw new Error("This assignment is outside the selected game.");
  return {
    root,
    files: files?.map((file) => {
      if (!file || NodePath.isAbsolute(file) || file.includes("\0"))
        throw new Error("Use files relative to the current assignment.");
      // A helper may use the same project-relative name it handed to the lead.
      // Resolve either spelling inside the helper's own validated assignment.
      const prefix = NodePath.basename(work) + "/";
      const relative = parent && file.startsWith(prefix) ? file.slice(prefix.length) : file;
      if (!relative || NodePath.isAbsolute(relative))
        throw new Error("Use files relative to the current assignment.");
      const full = NodePath.resolve(work, relative);
      requireLocal(work, full);
      if (!parent || NodeFS.statSync(full, { throwIfNoEntry: false })?.isFile())
        return NodePath.relative(root, full);
      // Helpers often save finished pictures in the game's shared folders. Those
      // are fine to post. Another helper's folder is not.
      const shared = NodePath.resolve(root, file);
      requireLocal(root, shared);
      const [folder] = NodePath.relative(root, shared).split(NodePath.sep);
      if (
        folder !== NodePath.basename(work) &&
        !assignment.test(folder) &&
        !folder.startsWith(".") &&
        NodeFS.statSync(shared, { throwIfNoEntry: false })?.isFile()
      )
        return NodePath.relative(root, shared);
      throw new Error(
        `No file at ${file} in your folder or the game's shared folders. Check the path. For another helper's file, send the exact paths to the lead.`,
      );
    }),
  };
}

export class BoardNotInitialized extends Error {}

function projectConfig(dir, initialize) {
  if (!dir || !NodePath.isAbsolute(dir)) throw new Error("Select a game first.");
  // The game folder may be a link to another drive. Everything inside it must be real.
  const root = NodeFS.realpathSync(dir);
  if (root === NodePath.parse(root).root || !NodeFS.statSync(root).isDirectory())
    throw new Error("Select a game folder.");
  const file = NodePath.join(root, CONFIG_FILE);
  const record = NodePath.join(root, ".glitchless", "board");
  requireLocal(root, file);
  requireLocal(root, record);
  if (!NodeFS.lstatSync(file, { throwIfNoEntry: false })) {
    if (!initialize) {
      const message =
        "No asset collection for this game. Open Assets in Build or ask the creator before initializing.";
      // A missing config beside an existing record is not a fresh collection.
      if (NodeFS.lstatSync(record, { throwIfNoEntry: false })) throw new Error(message);
      throw new BoardNotInitialized(message);
    }
    // Keep scans off dependency, build and credential folders. These sections
    // also accept the first takes posted after a brand new board is opened.
    const sections = [
      { title: "Art", kind: "pictures", folder: "art" },
      { title: "Game assets", kind: "pictures", folder: "assets" },
      { title: "Audio", kind: "sounds", folder: "audio" },
      { title: "Gameplay", kind: "captures", folder: "captures" },
      { title: "Concepts", kind: "pictures", folder: ".glitchless-art" },
    ];
    for (const { folder } of sections) requireLocal(root, NodePath.join(root, folder));
    try {
      NodeFS.writeFileSync(
        file,
        JSON.stringify({ sections, buildCrewFolders: true }, null, 2) + "\n",
        { flag: "wx" },
      );
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  requireLocal(root, file);
  const stat = NodeFS.lstatSync(file);
  if (!stat.isFile() || stat.size > 1_048_576) throw new Error("Check glitchless.board.json.");
  const config = loadConfig(file, { record });
  if (config.root !== root) throw new Error("The board must belong to this game folder.");
  // Pinned F8 references are copies, never new submissions to review.
  const shots = NodePath.join(root, ".glitchless-art");
  config.hidden = (file) =>
    shotName.test(NodePath.basename(file)) && NodePath.dirname(file) === shots;
  // A new Artist may arrive after the board opens. Only Build-created boards list the pictures in
  // generated folders. Every other board still takes the files a helper posts from its own.
  const listed = JSON.parse(NodeFS.readFileSync(file, "utf8")).buildCrewFolders === true;
  config.listsHelpers = listed;
  const chosen = config.sections;
  Object.defineProperty(config, "sections", {
    get() {
      const extra = NodeFS.readdirSync(root, { withFileTypes: true })
        .filter((d) => d.isDirectory() && assignment.test(d.name))
        .map((d) => ({
          title: d.name,
          folder: NodePath.join(root, d.name),
          kind: "pictures",
          split: false,
          ignore: listed ? [...crewIgnore, ...config.ignore] : ["*"],
          frames: config.frames ?? crewFrames,
        }));
      if (!listed) return chosen.concat(extra);
      // These are possible destinations, not required game directories.
      // Keep checking even absent folders so a later symlink is rejected.
      return chosen
        .filter(({ folder }) => {
          requireLocal(root, folder);
          return NodeFS.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory();
        })
        .concat(extra);
    },
  });
  validatePaths(config);
  return config;
}

async function otherBoard(config) {
  const other = servingNow(config.stateDir);
  if (!other) return null;
  const { pid, port } = other;
  if (pid > 0 && Number.isInteger(port) && port > 0 && port <= 65535) {
    const res = await fetch("http://127.0.0.1:" + port + "/api/ping", {
      redirect: "error",
      signal: AbortSignal.timeout(1500),
    });
    if (res.ok && res.headers.get("content-type")?.startsWith("application/json")) {
      const ping = await res.json();
      if (ping.board === "glitchless-board" && ping.pid === pid && ping.project === config.name)
        return port;
    }
  }
  throw new Error("The recorded server could not be verified as this game's board.");
}

// Board 0.1 serves one nonce-protected HTML file. Extend its existing style
// and toolbar without introducing a second script or changing the review API.
const fitStyle = `
  .clip-label { display:grid; gap:4px; min-width:0; overflow-wrap:anywhere }
  .clip-label audio { width:100%; max-width:100% }
  .board-details { margin: 0 0 12px; overflow-wrap: anywhere }
  .board-details:not(:has(#msgs:not(:empty), #problems:not(:empty))) { display: none }
  .board-details summary { color: var(--mint); cursor: pointer; padding: 8px 0 }
  body:has(#fit-board:checked) #mcp { display: none }
  #art-preview { margin: auto; background: transparent; border: 0; padding: 0; max-width: 98vw; max-height: 98dvh }
  #art-preview::backdrop { background: rgb(5 12 23 / 92%) }
  #art-preview img { display: block; max-width: 96vw; max-height: calc(96dvh - 56px); object-fit: contain; cursor: zoom-out }
  #art-preview form { display: flex; justify-content: center; padding: 6px; }
  .fit-board { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap }
  .fit-board input { accent-color: var(--mint); margin: 0; width: 16px; height: 16px }
  .fit-board:has(:checked) { border-color: var(--mint); color: var(--mint) }
  .fit-board:focus-within { outline: 2px solid var(--mint); outline-offset: 2px }
  .brand { flex: 1 1 245px }
  .grid { grid-template-columns: repeat(auto-fill, minmax(min(230px,100%),1fr)) }
  section, footer { overflow-wrap: anywhere }
  section { scroll-margin-top: 170px }
  body:has(#fit-board:checked) .how { display: none }
  body:has(#fit-board:checked) section h2 { display: inline; margin-right: 10px }
  body:has(#fit-board:checked) .from { display: inline }
  body:has(#fit-board:checked) .from + div { margin-top: 8px }
  body:has(#fit-board:checked) #msgs:empty { display: none }
  body:has(#fit-board:checked) .grid,
  body:has(#fit-board:checked) .shots {
    grid-template-columns: repeat(auto-fit,minmax(min(100%,365px),1fr))
  }
  body:has(#fit-board:checked) .card > .stage,
  body:has(#fit-board:checked) .card > a .stage { padding: 0; min-height: 0 }
  body:has(#fit-board:checked) .card > .stage img,
  body:has(#fit-board:checked) .card > a .stage img {
    width: 100%; height: auto; max-height: clamp(150px,100dvh - 274px,480px);
    object-fit: contain; image-rendering: auto
  }
  body:has(#fit-board:checked) .card > .name { font-size: 16px }
  body:has(#fit-board:checked) .card > .meta:not(.stale),
  body:has(#fit-board:checked) .snd .n small { display: none }
  body:has(#fit-board:checked) .verdict .btn,
  body:has(#fit-board:checked) .snd :is(.k,.r) {
    min-height: 44px; font-size: 16px; flex: 1; min-width: min(100%,86px)
  }
  @media (min-width: 741px) and (min-height: 600px) {
    body:has(#fit-board:checked) .card > .stage,
    body:has(#fit-board:checked) .card > a .stage { height: clamp(225px,23vw,355px) }
    body:has(#fit-board:checked) .card > .stage img,
    body:has(#fit-board:checked) .card > a .stage img { height: 100% }
    body:has(#fit-board:checked) .card:only-child > .stage,
    body:has(#fit-board:checked) .card:only-child > a .stage { height: min(55dvh,480px) }
  }
  @media (max-width: 740px) {
    .bar { padding: 8px 10px; gap: 6px }
    .brand { flex: 1 1 202px }
    .word { font-size: 17px }
    .brand img { width: 26px }
    .pill, .pillbtn { padding: 6px 8px }
    main { padding: 12px 10px 40px }
    header { position: static }
    section { scroll-margin-top: 8px }
  }
  @media (max-width: 490px) {
    .brand { flex-basis: 170px }
    .brand .game { display: none }
    #waiting { max-width: 165px; text-overflow: ellipsis; overflow: hidden }
  }
  @media (max-height: 560px) {
    .bar { padding-block: 5px }
    nav { padding: 0 10px 5px }
    main { padding-top: 6px }
    #toast { bottom: auto; top: 8px; pointer-events: none }
    header { position: static }
    section { scroll-margin-top: 8px }
  }
`;
// Keep full-size art on the same page and origin. A new generic localhost tab
// would be masked on stream. Use only the image already rendered by the board.
const previewArt = `
  const preview = document.getElementById('art-preview');
  const picture = preview.querySelector('img');
  document.getElementById('root').addEventListener('click', (event) => {
    const image = event.target.closest('a')?.querySelector('.stage img');
    if (!image || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    picture.src = image.src;
    picture.alt = image.alt;
    preview.showModal();
  });
  picture.addEventListener('click', () => preview.close());
  preview.addEventListener('close', () => picture.removeAttribute('src'));
`;
function fitBoard(html) {
  const stage = '<button id="stage"';
  if (!html.includes(stage) || !html.includes("</style>")) return html;
  return liveBoard(
    html
      .replaceAll("Glitchless Board", "Assets")
      .replace(
        "a.src = f.src; return a;",
        "a.src = f.src; a.setAttribute('aria-label', f.name); return el('div', 'clip-label', f.name, a);",
      )
      .replace("Glitchless <span>Board</span>", "<span>Assets</span>")
      .replace("</style>", fitStyle + "</style>")
      .replace(
        '<div id="problems"></div>',
        '<details class="board-details"><summary>Agent messages and diagnostics</summary><div id="problems"></div>',
      )
      .replace('<div id="msgs"></div>', '<div id="msgs"></div></details>')
      .replace(
        "</main>",
        '</main><dialog id="art-preview" aria-label="Full-size art"><img alt=""><form method="dialog"><button class="pillbtn">Close</button></form></dialog>',
      )
      .replace(
        "media(newest, { link: section.kind === 'captures' })",
        "media(newest, { link: true })",
      )
      .replace("</script>", previewArt + "</script>")
      .replace(
        stage,
        '<label class="pillbtn fit-board"><input id="fit-board" type="checkbox" checked> Fit to view</label>' +
          stage,
      ),
  );
}

const hash = (bytes) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");
const pathOf = (file) => file.src && new NodeURL.URLSearchParams(file.src.split("?")[1]).get("p");

// A board item may receive new takes while a person inspects an older one.
// Treat replacing even one of the take's files as a different revision.
function identifyTake(config, item, take) {
  let changed = 0;
  const revisions = take.files.map((file) => {
    const name = pathOf(file);
    if (!name) return null;
    try {
      const full = NodePath.resolve(config.root, name);
      requireLocal(config.root, full);
      const s = NodeFS.statSync(full);
      if (!s.isFile()) return null;
      changed = Math.max(changed, s.mtimeMs);
      return [name, s.ino, s.size, s.mtimeMs, s.ctimeMs];
    } catch {
      return null;
    }
  });
  take.arrived = Date.parse(take.at) || changed;
  take.key = hash(JSON.stringify([item, take.take, take.at, revisions]));
  take.available = revisions.every(Boolean);
  for (const [i, file] of take.files.entries()) {
    file.src = revisions[i] ? file.src + "&v=" + take.key : null;
  }
}

function readStill(file, limit = Infinity) {
  const fd = NodeFS.openSync(
    file,
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
  );
  try {
    const s = NodeFS.fstatSync(fd);
    if (!s.isFile() || s.nlink !== 1 || !s.size || s.size > 12 * 1024 * 1024) return null;
    const size = Math.min(limit, s.size);
    const buffer = Buffer.alloc(size);
    return NodeFS.readSync(fd, buffer, 0, size, 0) === size ? buffer : null;
  } finally {
    NodeFS.closeSync(fd);
  }
}

function findTake(board, key, id) {
  for (const section of board.state(id ? { items: [id] } : {}).sections) {
    for (const item of section.items) {
      const selected = item.takes.find((t) => t.key === key && t.available);
      if (selected && item.takes.filter((t) => t.take === selected.take).length === 1) {
        return selected;
      }
    }
  }
  throw Object.assign(new Error("That take has changed. Check the latest image."), { status: 409 });
}

// Board 0.1 directs redo to the latest take. Preserve the actual selection
// in the same synchronous write so waiters, history and the page all agree.
function installLiveVerdicts({ board, record }) {
  const verdict = board.giveVerdict;
  const append = record.append;
  let redo;
  record.append = (event) =>
    append(
      redo && event.type === "verdict" && event.verdict === "redo"
        ? { ...event, take: redo }
        : event,
    );
  board.giveVerdict = (request) => {
    // Keep all passes through the same owner-only route as an individual
    // click. Check the live snapshot so late posts and edits cannot be kept.
    if (Array.isArray(request.take?.pending) && request.v === "keep") {
      const selected = new Set(request.take.pending);
      const { sections, marks } = board.state({ items: request.take.items });
      let kept = 0;
      for (const section of sections) {
        for (const item of section.items) {
          const latest = item.takes.at(-1);
          const mark = marks[item.id];
          if (!latest?.available || mark?.v || !selected.has(latest.key)) continue;
          verdict({ item: item.id, v: "keep", note: mark?.note });
          kept++;
        }
      }
      return { ok: true, kept };
    }
    if (typeof request.take?.key !== "string") return verdict(request);
    const { take } = findTake(board, request.take.key, request.item);
    const v = request.v === "keep" ? "pick" : request.v;
    try {
      if (v === "redo") redo = take;
      return verdict({ ...request, v, take });
    } finally {
      redo = undefined;
    }
  };
}

// Inline review is a small window into the owner's board. Multi-file takes
// belong in Assets so a click never approves unseen files. Return relative
// media names for Build's asset grants, never viewer tokens or helper notes.
function chatPictures({ config, board, record }) {
  validatePaths(board.config);
  const { sections, marks } = board.state();
  // Clearing a verdict removes its visible mark. Keep its sequence in the
  // review key so a card from before that decision can't restore it.
  const decisions = new Map();
  for (const event of record.events) {
    if (event.type === "verdict") decisions.set(event.item, event.seq);
  }
  const latest = sections
    .flatMap((s) => s.items)
    .map((item) => ({ item, take: item.takes.at(-1) }))
    .filter(({ take }) => take?.available && take.files.length === 1 && !take.files[0].audio)
    .sort((a, b) => b.take.arrived - a.take.arrived);
  const pictures = [];
  for (const { item, take } of latest.slice(0, 32)) {
    if (pictures.length === 8) break;
    const source = board.media(pathOf(take.files[0]));
    if (!source) continue;
    const path = NodePath.relative(config.root, source).split(NodePath.sep).join("/");
    if (path.length > 512 || /[\\:\p{Cc}]/u.test(path) || !/\.(png|webp|jpe?g)$/i.test(path))
      continue;
    try {
      requireLocal(config.root, source);
      const header = readStill(source, 4096);
      if (!header) continue;
      const info = imageInfo(header);
      if (
        !info?.width ||
        !info.height ||
        info.width * info.height > 48_000_000 ||
        !["png", "jpeg", "webp"].includes(info.type)
      )
        continue;
    } catch {
      continue; // The artist may be replacing this file.
    }
    const mark = marks[item.id];
    if (mark?.v && !mark.stale && mark.take !== take.take) continue;
    const verdict = mark?.stale || !mark?.v ? null : mark.v === "redo" ? "redo" : "keep";
    const key = hash(JSON.stringify([config.root, take.key, decisions.get(item.id)]));
    const title = String(item.name).replace(/\.(png|webp|jpe?g)$/i, "");
    const name =
      /^[\p{L}\p{N} _'’()—–,?!-]{1,64}$/u.test(title) &&
      !/(?:token|secret|password|prompt|api[-_ ]?key|[\da-z]{24})/i.test(title)
        ? title.replaceAll("_", " ")
        : "";
    pictures.push({
      item: item.id,
      take: { key: take.key },
      note: mark?.note,
      picture: { key, path, name, verdict },
    });
  }
  return pictures;
}

function reviewPictures(owner, request) {
  let pictures = chatPictures(owner);
  let status = "ready";
  if (["keep", "redo", "clear"].includes(request.action)) {
    const selected = pictures.find(({ picture }) => picture.key === request.key);
    // The key includes both the file revision and the last decision. A late
    // chat click cannot undo a newer decision from the full Assets page.
    if (!selected) status = "changed";
    else {
      const { item, take, note } = selected;
      const v = request.action === "clear" ? null : request.action;
      if (selected.picture.verdict !== v) {
        owner.board.giveVerdict({ item, take, note, v });
        pictures = chatPictures(owner);
      }
    }
  }
  return { status, items: pictures.map(({ picture }) => picture) };
}

// Only the board's own review page can pin a still. Never take a path or bytes
// from the client. The fragment sent to Build carries just a content address.
function matchShot(owner, req, res) {
  const { config, board, port } = owner;
  const host = req.headers.host;
  const site = req.headers["sec-fetch-site"];
  if (
    req.method !== "POST" ||
    (host !== "127.0.0.1:" + port && host !== "localhost:" + port) ||
    req.headers.origin !== "http://" + host ||
    (site && site !== "same-origin") ||
    req.headers["x-board-owner"] !== owner.token
  )
    return res.writeHead(403).end();
  try {
    const params = new NodeURL.URLSearchParams(req.url.split("?")[1]);
    const id = params.get("item");
    const selected = findTake(board, params.get("take"), id);
    const index = Number(params.get("file"));
    const file = Number.isSafeInteger(index) && selected.files[index];
    const source = file && !file.audio && board.media(pathOf(file));
    if (!source) return res.writeHead(409).end();
    requireLocal(config.root, source);
    const bytes = readStill(source);
    if (!bytes) return res.writeHead(413).end();
    const info = imageInfo(bytes);
    if (
      !info?.width ||
      !info.height ||
      info.width * info.height > 48_000_000 ||
      !["png", "jpeg", "webp"].includes(info.type)
    )
      return res.writeHead(415).end();
    findTake(board, selected.key, id);
    const shot = hash(bytes) + "." + (info.type === "jpeg" ? "jpg" : info.type);
    const copy = NodePath.join(config.root, ".glitchless-art", "shot-" + shot);
    requireLocal(config.root, copy);
    NodeFS.mkdirSync(NodePath.dirname(copy), { recursive: true });
    requireLocal(config.root, copy);
    if (NodeFS.existsSync(copy)) {
      if (!readStill(copy)?.equals(bytes)) {
        return res.writeHead(409).end();
      }
    } else NodeFS.writeFileSync(copy, bytes, { flag: "wx", mode: 0o600 });
    return res
      .writeHead(200, { "cache-control": "no-store", "content-type": "text/plain" })
      .end(shot);
  } catch {
    return res.writeHead(409).end();
  }
}

function lastPort(file) {
  try {
    const { port } = JSON.parse(NodeFS.readFileSync(file, "utf8"));
    return Number.isInteger(port) && port > 1023 && port <= 65535 ? port : 0;
  } catch {
    return 0;
  }
}

async function start(config) {
  const marker = NodePath.join(config.stateDir, "server.json");
  const prior = await otherBoard(config);
  if (prior) return { port: prior };
  validatePaths(config);
  // If a previous owner died, replace only its stale marker. A live listener
  // holds the exclusive marker until it closes. Use a free loopback port.
  if (NodeFS.existsSync(marker)) {
    const stale = JSON.parse(NodeFS.readFileSync(marker, "utf8"));
    if (
      !Number.isSafeInteger(stale.pid) ||
      stale.pid <= 0 ||
      stale.pid === process.pid ||
      servingNow(config.stateDir)
    )
      throw new Error("The board is already starting.");
    NodeFS.unlinkSync(marker);
  }
  const owner = createServer({
    config,
    codexOn: false,
    reload: () => projectConfig(config.root, false),
  });
  installLiveVerdicts(owner);
  // Board 0.1 groups files already on disk under a filename. Give the
  // creator the Artist's latest title without changing the stable review ID.
  const readState = owner.board.state;
  owner.board.state = (options) => {
    const view = readState(options);
    for (const section of view.sections) {
      for (const item of section.items) {
        for (const t of item.takes) identifyTake(config, item.id, t);
        if (section.kind === "posts" && item.takes.at(-1)?.title)
          item.name = item.takes.at(-1).title;
      }
    }
    // Once posted, the item moves to New from agents. Skip empty helper tabs.
    view.sections = view.sections.filter(
      ({ title, items }) => items.length || !assignment.test(title),
    );
    if (!owner.board.config.listsHelpers)
      view.left = view.left.filter(({ section }) => !assignment.test(section));
    view.problems = view.problems.map((message) =>
      message.replaceAll(config.root + NodePath.sep, ""),
    );
    return view;
  };
  // The board scans between events, so a folder could be swapped for a link after the check below.
  const readMedia = owner.board.media;
  owner.board.media = (file) => {
    const source = readMedia(file);
    try {
      if (source) requireLocal(config.root, source);
      return source;
    } catch {
      return null;
    }
  };
  // A folder can be moved or linked while the viewer is open. The board's
  // ordinary close method also deletes its marker. If the path has changed,
  // release the listener without touching whatever is at the new location.
  const close = () => {
    try {
      requireLocal(config.root, marker);
      const saved = JSON.parse(NodeFS.readFileSync(marker, "utf8"));
      if (saved.pid !== process.pid || saved.port !== owner.port) throw new Error("Board changed.");
    } catch {
      owner.board.close();
      return new Promise((resolve) => {
        owner.server.close(() => resolve());
        owner.server.closeAllConnections();
      });
    }
    return owner.close();
  };
  // Configured folders can be replaced while an agent is working. Check them
  // before the board rescans media or appends a review event.
  const [handle] = owner.server.listeners("request");
  owner.server.removeListener("request", handle);
  owner.server.on("request", (req, res) => {
    try {
      validatePaths(owner.board.config);
    } catch {
      res.writeHead(403).end();
      return;
    }
    if (req.url.split("?")[0] === "/api/match") return matchShot(owner, req, res);
    if (req.method === "GET" && req.url.split("?")[0] === "/") {
      const end = res.end.bind(res);
      res.end = (body, ...args) =>
        end(res.statusCode === 200 && typeof body === "string" ? fitBoard(body) : body, ...args);
    }
    return handle(req, res);
  });
  try {
    // Come back on the last address when it is free, so a tab that is still open keeps working.
    const saved = NodePath.join(config.stateDir, "port.json");
    const port = await owner.listen(lastPort(saved)).catch(() => owner.listen(0));
    validatePaths(config);
    NodeFS.writeFileSync(
      marker,
      JSON.stringify({
        pid: process.pid,
        thread: NodeWorkerThreads.threadId,
        port,
        started: new Date().toISOString(),
      }),
      { flag: "wx", mode: 0o600 },
    );
    NodeFS.writeFileSync(saved, JSON.stringify({ port }), { mode: 0o600 });
    return {
      port,
      close,
      async review(request) {
        await owner.board.ready();
        return reviewPictures(owner, request);
      },
    };
  } catch (error) {
    await close();
    if (error.code !== "EEXIST") throw error;
    const port = await otherBoard(config);
    if (!port) throw error;
    return { port };
  }
}

export function createAssetBoards() {
  const running = new Map();
  const boards = {
    async review(dir, request) {
      if (!dir || !NodePath.isAbsolute(dir)) return null;
      if (request.action === "start") await boards.open(dir, true);
      const pending = running.get(NodeFS.realpathSync(dir));
      if (!pending) return { status: "closed", items: [] };
      return (await pending).review?.(request) ?? null;
    },
    async open(dir, initialize = false) {
      const config = projectConfig(dir, initialize);
      const key = config.root;
      let pending = running.get(key);
      if (!pending) {
        pending = start(config);
        running.set(key, pending);
      }
      try {
        const current = await pending;
        if (!current.close) running.delete(key); // recheck other processes on every request
        return current.port;
      } catch (error) {
        running.delete(key);
        throw error;
      }
    },
    async close() {
      const all = [...running.values()];
      running.clear();
      await Promise.allSettled(all.map(async (pending) => (await pending).close?.()));
    },
  };
  return boards;
}

// A thread that ended early leaves its markers, and they name this process, so no
// board would open there again. Remove only the ones that thread wrote.
function removeMarkers(dirs, thread) {
  for (const dir of dirs) {
    try {
      const root = NodeFS.realpathSync(dir);
      const marker = NodePath.join(root, ".glitchless", "board", "server.json");
      requireLocal(root, marker);
      const saved = JSON.parse(NodeFS.readFileSync(marker, "utf8"));
      if (saved.pid === process.pid && saved.thread === thread) NodeFS.unlinkSync(marker);
    } catch {} // Closed properly, moved or linked.
  }
}

// Count ticks, not elapsed time, so sleep or a busy server is not taken for a hang.
const SILENCE_TICK_MS = 10_000;
const SILENT_TICKS = 6;
const REOPEN_MS = 60_000;

// A board reads and hashes game files, which takes a while in a large game or on a slow disk.
// Do that on a worker, so the server keeps answering. The next worker starts only after the
// last one has gone, so two never write one record.
function workerBoards(warn) {
  const calls = new Map();
  const dirs = new Set();
  const opened = new Set();
  let reopenedAt = -Infinity;
  let current;
  let fallback;
  let canFallBack = true;
  let closing = false;
  let nextId = 0;
  let silent = 0;
  let timer;

  const settle = (id) => {
    const call = calls.get(id);
    calls.delete(id);
    if (!calls.size) {
      clearInterval(timer);
      timer = undefined;
    }
    return call;
  };
  const fail = (message) => {
    for (const id of calls.keys()) settle(id).reject(new Error(message));
  };
  const useServerThread = (reason) => {
    fallback = createAssetBoards();
    warn("Assets boards run on the server's own thread: their worker did not start.", reason);
    for (const id of calls.keys()) {
      const { method, args, resolve, reject } = settle(id);
      fallback[method](...args).then(resolve, reject);
    }
  };
  // Tabs still show the boards that ended. Bring those back once, not in a loop.
  const reopen = () => {
    const last = [...opened];
    opened.clear();
    if (closing || performance.now() - reopenedAt < REOPEN_MS) return;
    reopenedAt = performance.now();
    for (const dir of last) void boards.open(dir, false).catch(() => {});
  };
  const launch = () => {
    const worker = new NodeWorkerThreads.Worker(new URL("./board-worker.mjs", import.meta.url));
    const entry = { worker, thread: worker.threadId, stopping: false };
    let reason;
    worker.on("message", (message) => {
      silent = 0;
      if (message.ready) canFallBack = false;
      const call = settle(message.id);
      if (!call) return;
      if (message.uninitialized) call.reject(new BoardNotInitialized(message.error));
      else if (message.error !== undefined) call.reject(new Error(message.error));
      else call.resolve(message.value);
    });
    worker.on("error", (error) => {
      reason = error;
    });
    entry.gone = new Promise((resolve) => {
      worker.once("exit", () => {
        current = undefined;
        removeMarkers(dirs, entry.thread);
        dirs.clear();
        if (canFallBack && !closing) useServerThread(reason);
        else {
          if (!closing && !entry.stopping)
            warn(
              "The Assets board worker stopped and is being replaced.",
              ...(reason ? [reason] : []),
            );
          fail("The asset board stopped. Try again.");
          reopen();
        }
        resolve();
      });
    });
    return entry;
  };
  const tick = () => {
    if (++silent < SILENT_TICKS) return;
    // Never move a scan that hangs onto the server's thread.
    canFallBack = false;
    if (current) {
      warn("The Assets board worker stopped answering and is being replaced.");
      current.stopping = true;
      void current.worker.terminate();
    }
    fail("The asset board did not answer. Try again.");
  };
  const call = async (method, args) => {
    if (closing) throw new Error("Build is closing.");
    if (fallback) return fallback[method](...args);
    if (current?.stopping) throw new Error("The asset board is restarting. Try again.");
    if (!current) {
      try {
        current = launch();
      } catch (error) {
        if (!canFallBack) throw error;
        useServerThread(error);
        return fallback[method](...args);
      }
    }
    const id = ++nextId;
    dirs.add(args[0]);
    return new Promise((resolve, reject) => {
      if (!calls.size) {
        silent = 0;
        timer = setInterval(tick, SILENCE_TICK_MS);
      }
      calls.set(id, { method, args, resolve, reject });
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Node workers do not accept a target origin.
      current.worker.postMessage({ id, method, args });
    });
  };
  const boards = {
    async open(...args) {
      const port = await call("open", args);
      opened.add(args[0]);
      return port;
    },
    review: (...args) => call("review", args),
    async close() {
      closing = true;
      await fallback?.close();
      if (!current) return;
      const { worker, thread, gone } = current;
      const wait = (ms) =>
        Promise.race([gone, NodeTimersPromises.setTimeout(ms, undefined, { ref: false })]);
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Node workers do not accept a target origin.
      worker.postMessage({ method: "close" });
      await wait(2000);
      if (!current) return;
      void worker.terminate();
      await wait(1000);
      // Still inside a file read that never returns. Its marker must not outlive the server.
      if (current) removeMarkers(dirs, thread);
      fail("Build is closing.");
    },
  };
  return boards;
}

// The MCP process lasts one assignment. Ask the parent Build server to own
// the viewer so the review tab and its EventSource outlive the first artist.
// A ticket identifies exactly one root. Clients never supply a path.
export async function hostAssetBoards(warn = console.warn) {
  const boards = workerBoards(warn);
  const tickets = new Map();
  const byRoot = new Map();
  const host = NodeHttp.createServer(async (request, response) => {
    const ticket = tickets.get(request.headers.authorization);
    if (
      !ticket ||
      request.method !== "POST" ||
      request.headers.origin ||
      request.headers.host !== "127.0.0.1:" + host.address()?.port ||
      !["/open", "/init"].includes(request.url) ||
      (request.url === "/init" && !ticket.allowInit)
    ) {
      response.writeHead(403).end();
      return;
    }
    try {
      const port = await boards.open(ticket.root, request.url === "/init");
      response.writeHead(200, { "cache-control": "no-store" }).end(String(port));
    } catch (error) {
      // Only the authorized game session can distinguish an untouched board.
      response.writeHead(409).end(error instanceof BoardNotInitialized ? "uninitialized" : "");
    }
  });
  await new Promise((resolve, reject) => {
    host.once("error", reject);
    host.listen(0, "127.0.0.1", resolve);
  });
  return {
    open: boards.open,
    review: boards.review,
    ticket(root, allowInit) {
      const key = JSON.stringify([root, allowInit]);
      if (!byRoot.has(key)) {
        const token = NodeCrypto.randomUUID();
        tickets.set("Bearer " + token, { root, allowInit });
        byRoot.set(key, host.address().port + ":" + token);
      }
      return byRoot.get(key);
    },
    async close() {
      tickets.clear();
      byRoot.clear();
      await new Promise((resolve) => {
        host.close(resolve);
        host.closeAllConnections();
      });
      await boards.close();
    },
  };
}

export async function openHostedBoard(session, initialize) {
  const match = /^(\d{1,5}):([a-f0-9-]{36})$/.exec(session);
  if (!match) throw new Error("Reopen Assets in Build.");
  const res = await fetch("http://127.0.0.1:" + match[1] + (initialize ? "/init" : "/open"), {
    redirect: "error",
    method: "POST",
    headers: { authorization: "Bearer " + match[2] },
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.text();
  if (res.status === 409 && body === "uninitialized")
    throw new BoardNotInitialized("Open Assets in Build, then retry.");
  const port = Number(body);
  if (!res.ok || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Open Assets in Build, then retry.");
  return port;
}
