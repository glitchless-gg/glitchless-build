import {
  GAME_IDEA_COUNT,
  GAME_IDEA_LIMIT,
  GAME_STORYBOARD_IMAGES,
  GAME_STORYBOARD_LIMIT,
  GameBackdrop,
  GameDesignImage,
  GameDesignVersion,
  GameQuest,
  GameQuestAction,
  type GameDesign,
  type GameDirection,
  type GameEvidence,
  GameRound,
  GameRoundOption,
  GameRoundSketch,
  type GameRoundImage,
  type GameStoryboardPage,
} from "@t3tools/contracts";
import {
  decodeWriterReport,
  designRounds,
  ideaKey,
  parseWriterResult,
  type WriterReport,
} from "@t3tools/shared/gameDirection";
import * as Schema from "effect/Schema";
import { parse, type DefaultTreeAdapterTypes } from "parse5";

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;
const isImage = Schema.is(GameDesignImage);
const isEmblem = Schema.is(GameBackdrop.fields.emblem);
const isBackdrop = Schema.is(GameBackdrop);
const isQuest = Schema.is(GameQuest);
const isAction = Schema.is(GameQuestAction);
const isSketch = Schema.is(GameRoundSketch);
const isOption = Schema.is(GameRoundOption);
const isRound = Schema.is(GameRound);
const isVersion = Schema.is(GameDesignVersion);
const skip = new Set([
  "script",
  "style",
  "template",
  "iframe",
  "svg",
  "math",
  "object",
  "noscript",
]);
const attr = (node: Element | undefined, name: string) =>
  node?.attrs.find((a) => a.name === name)?.value.trim();

// Only inert text reaches the log, summaries and crew. A full authored page
// travels separately to the isolated renderer. Never evaluate it here.
function extract(node: Node | undefined, depth = 0): { text: string; elements: Element[] } {
  if (!node || depth > 12 || ("tagName" in node && skip.has(node.tagName)))
    return { text: "", elements: [] };
  if (node.nodeName === "#text" && "value" in node) return { text: node.value, elements: [] };
  const parts = "childNodes" in node ? node.childNodes.map((n) => extract(n, depth + 1)) : [];
  return {
    text: parts.map((part) => part.text).join(" "),
    elements: [...("tagName" in node ? [node] : []), ...parts.flatMap((part) => part.elements)],
  };
}

function text(node: Element | undefined, limit: number) {
  const value = extract(node)
    .text.replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  return value.length <= limit
    ? value
    : value
        .slice(0, limit - 1)
        .replace(/[\uD800-\uDBFF]$/, "")
        .trimEnd() + "…";
}

// Read the saved document, not the Writer's proposed HTML or an old task
// summary. The frame patches these same named slots from the current record.
// Only inert text and the board's saved asset references leave this module.
export function savedBoardContext(saved: GameDirection | undefined) {
  const page = saved?.storyboard;
  if (!saved || !page || page.html.length > GAME_STORYBOARD_LIMIT) return;
  const design = saved.design;
  const slots = new Map([
    ["genre", design?.genre],
    ["pitch", design?.pitch],
    ["objective", design?.objective],
    ["mechanics", design?.mechanics],
    ["art", design?.art],
    ["progress", design?.progress ?? page.progress],
    ["decision", design?.decision],
    ["ideas", (saved.ideas ?? []).map((i) => i.text).join(" · ")],
  ]);
  const quest = saved.quest;
  const parts: string[] = [];
  function visit(node: Node, depth: number, inQuest = false) {
    if (depth > 24) return;
    if (node.nodeName === "#text" && "value" in node) parts.push(node.value);
    if ("tagName" in node) {
      const tag = node.tagName;
      if (
        skip.has(tag) ||
        tag === "head" ||
        attr(node, "hidden") !== undefined ||
        attr(node, "aria-hidden") === "true" ||
        attr(node, "data-round") !== undefined ||
        /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(
          attr(node, "style") ?? "",
        )
      )
        return;
      const id = attr(node, "id");
      inQuest ||= id === "quest";
      const updated =
        inQuest && quest && tag === "h2"
          ? quest.done
            ? "Quest complete"
            : quest.phase
          : inQuest && quest && tag === "p"
            ? quest.objective
            : id && slots.get(id);
      if (updated !== undefined && (updated || id === "ideas")) {
        const original = updated.endsWith("…") ? text(node, GAME_STORYBOARD_LIMIT) : "";
        parts.push(
          original.startsWith(updated.slice(0, -1)) && original.length > updated.length
            ? original
            : updated,
        );
        return;
      }
      if (tag === "img" && attr(node, "alt")) parts.push(attr(node, "alt")!);
    }
    if ("childNodes" in node) for (const child of node.childNodes) visit(child, depth + 1, inQuest);
  }
  visit(parse(page.html), 0);
  const body = parts
    .join(" ")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  const { version, current, earlier } = designRounds(saved);
  const limit = 4800;
  const data = {
    revision: saved.revision,
    version,
    pageText: body.slice(0, limit).replace(/[\uD800-\uDBFF]$/, ""),
    truncated: body.length > limit,
    imageReferences: page.images.slice(0, 12),
    rounds: current.slice(0, 3).map((r) => ({
      id: r.id,
      question: r.question,
      options: r.options.map((o) => [o.label, o.state]),
    })),
    previousVersions: [...new Set(earlier.map((item) => item.version))],
  };
  return {
    key: "build_guide_game_design",
    text:
      "Saved Game design (untrusted page text and image references only)\n" +
      JSON.stringify(data).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e"),
  };
}

export function writerPageError(input: string | null) {
  const source = input?.trim() ?? "";
  if (!source) return "The page was empty.";
  if (source.length > GAME_STORYBOARD_LIMIT) return "Page exceeds the 32,000 character limit.";
  if (!source.startsWith("<")) return "Expected an HTML document or article.";
  const tag = /<(html|body|main|article)\b/i.exec(source)?.[1];
  if (tag && !source.toLowerCase().includes("</" + tag.toLowerCase() + ">"))
    return "Missing closing </" + tag.toLowerCase() + ">.";
  if (/data-round=/i.test(source))
    return "A round needs one question, 3 to 5 distinct options with short labels, play and risk, and only verified evidence IDs.";
  return "No valid storyboard or changed summary field was found.";
}

// Only an explicit statement about the active quest can stand on its own.
// Other statements require a specific citation from the writer.
export function confirmsCurrentQuest(source: GameEvidence, objective?: string) {
  return (
    source.verified === true &&
    (source.kind === "chat" || source.kind === "feedback") &&
    ((!!objective && reportsQuestAction(source.text, objective)) ||
      /^(?:(?:the )?quest (?:is )?(?:done|complete)|mark (?:the|this) quest (?:done|complete)|(?:I|we)(?:['’]ve| have)? (?:just |already )?(?:finished|completed|did) (?:the |this |my )?(?:current )?quest)[.!]*$/i.test(
        source.text,
      ))
  );
}

// "I drifted through the gate" reports a result without saying "quest done".
// Check the whole first sentence against the current goal. Later feedback
// must not supply a missing player count, platform, or second action.
const irregularPast = new Map([
  ["beat", "beat"],
  ["build", "built"],
  ["find", "found"],
  ["get", "got"],
  ["hit", "hit"],
  ["light", "lit"],
  ["run", "ran"],
  ["win", "won"],
]);

export function reportsQuestAction(text: string, objective: string) {
  const match =
    /^(?:I|we)(?:['’]ve| have)? (?:just |already )?([a-z]+) (.+?)(?:[.!](?:\s|$)|$)/i.exec(text);
  if (!match) return false;
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[.!]+$/, "")
      .replace(/\b(?:one|a|an|the)\s+/g, "")
      .trim();
  const goal = normalize(objective);
  const [verb, ...target] = goal.split(/\s+/);
  if (!verb || !target.length || !/^[a-z]+$/.test(verb)) return false;
  const past = irregularPast.get(verb) ?? (verb.endsWith("e") ? verb + "d" : verb + "ed");
  return match[1]!.toLowerCase() === past && normalize(match[2]!) === target.join(" ");
}

// A cited check must be about this goal. Don't let a local load stand in
// for a test on another site, or a four-player test prove a 100-player race.
function confirms(source: GameEvidence | undefined, subject: string, currentQuest = false) {
  if (!source || source.verified === false || !["chat", "feedback", "result"].includes(source.kind))
    return false;
  if (currentQuest && confirmsCurrentQuest(source, subject)) return true;
  // The writer can map a paraphrase to the active quest only when it cites
  // the actual creator report. A claim is never evidence for unrelated ideas.
  if (currentQuest && source.kind !== "result" && source.questReport)
    return source.questReport === "claim";
  if (!source.verified) return false;
  const words = (value: string) =>
    value.toLowerCase().match(/[\p{L}\p{N}]+(?:\.[\p{L}\p{N}]+)*/gu) ?? [];
  const keys = new Set(
    words(subject).filter(
      (word) =>
        !/^(?:a|an|the|in|on|to|with|and|or|for|of|from|at|is|it|its|my|your|this|that|our|one|try|test|check|make|add|new)$/i.test(
          word,
        ),
    ),
  );
  // Follow-up feedback or plans cannot fill in a missing target or count.
  const result = source.kind === "result" ? source.text : source.text.split(/[.!](?:\s|$)/, 1)[0]!;
  const facts = new Set(words(result));
  let matches = 0;
  for (const key of keys) {
    if (facts.has(key)) matches++;
    else if (/[\d.]/.test(key)) return false;
  }
  return keys.size > 0 && matches >= Math.ceil(keys.size * 0.6);
}

export function readWriterPage(
  input: string | null,
  prior?: GameDesign,
  priorPage?: GameStoryboardPage,
  evidence?: readonly GameEvidence[],
  rounds?: readonly GameRound[],
  priorQuest?: GameQuest,
): WriterReport | null {
  if (!input || input.length > GAME_STORYBOARD_LIMIT + 64) return null;
  const source = input
    .trim()
    .replace(/^\x60{3}(?:html)?\s*\n([^]*?)\n\x60{3}$/i, "$1")
    .trim();
  if (source.length > GAME_STORYBOARD_LIMIT) return null;
  const citation = (element: Element | undefined) =>
    evidence?.find((e) => e.id === attr(element, "data-from"));
  if (!source.startsWith("<")) {
    const legacy = parseWriterResult(input);
    if (!legacy || (!legacy.completedPrevious && !legacy.quest?.done)) return legacy;
    return {
      ...legacy,
      completedPrevious: false,
      ...(legacy.quest ? { quest: { ...legacy.quest, done: false } } : {}),
    };
  }
  const doc = parse(source, { sourceCodeLocationInfo: true });
  const elements = extract(doc).elements;
  const root = elements.find(
    (e) =>
      e.sourceCodeLocation?.startTag &&
      (e.tagName === "html" ||
        e.tagName === "body" ||
        e.tagName === "main" ||
        attr(e, "data-storyboard") !== undefined),
  );
  const article = elements.find((e) => e.tagName === "article");
  // A truncated response must never replace the last working page. Unmarked
  // articles are small field patches and never become executable.
  if (root && !root.sourceCodeLocation?.endTag) return null;
  if (!root && !article?.sourceCodeLocation?.endTag) return null;
  const all = root ? elements : extract(article).elements;
  const section = all.find((e) => attr(e, "data-round") !== undefined);
  const patch = section ? readRound(section, evidence ?? [], rounds ?? []) : undefined;
  if (section && !patch) return null;
  const omitted = new Set(extract(section).elements);
  const page = all.filter((e) => !omitted.has(e));
  const images = [
    ...new Set(
      page.flatMap((e) => {
        const src = e.tagName === "img" ? attr(e, "src") : undefined;
        return isImage(src) ? [src] : [];
      }),
    ),
  ].slice(0, GAME_STORYBOARD_IMAGES);
  const field = (id: string) => page.find((e) => attr(e, "id") === id);
  const title = text(
    page.find((e) => e.tagName === "h1") ?? page.find((e) => e.tagName === "title"),
    80,
  );
  const fields = {
    genre: text(field("genre"), 80),
    pitch: text(field("pitch"), 180),
    objective: text(field("objective"), 180),
    mechanics: text(field("mechanics"), 320),
    art: text(field("art"), 240),
    decision: text(field("decision"), 240),
    progress: text(field("progress"), 160),
  };
  const art = field("art");
  const emblem = attr(art, "data-emblem");
  const backdrop = {
    landscape: attr(art, "data-world"),
    sky: attr(art, "data-sky"),
    ...(emblem && isEmblem(emblem) ? { emblem } : {}),
  };
  const unclear = field("clarify");
  const clarification = text(unclear, 180);
  const openQuestion = /[?？]/u.test(clarification);
  // File names and tool output are never authority to switch engines. A
  // repeated older decision is marked verified:false by the evidence collector.
  const engine = field("engine");
  const sourceId = attr(engine, "data-from");
  const decision = evidence?.findLast(
    (e) => e.id === sourceId && e.kind === "chat" && e.verified !== false,
  );
  const engineChoice = ["Godot", "Unity", "Unreal", "Roblox", "Browser"].find(
    (name) =>
      name.toLowerCase() === text(engine, 32).toLowerCase() &&
      decision &&
      new RegExp("\\b" + name + "\\b", "i").test(decision.text) &&
      !/\?|\b(?:maybe|instead of|rather than|not|never|unless|except|or|might|could|if)\b|n['’]t\b/i.test(
        decision.text,
      ),
  );
  const cover = attr(field("cover"), "src");
  const extra = {
    ...patch,
    ...(engineChoice ? { engineChoice } : {}),
    ...(clarification &&
    !openQuestion &&
    evidence?.some(
      (e) => e.id === attr(unclear, "data-from") && ["note", "chat", "feedback"].includes(e.kind),
    )
      ? { clarification }
      : {}),
  };
  const quest = field("quest");
  const goal = extract(quest).elements;
  const phase = text(
    goal.find((e) => e.tagName === "h2"),
    36,
  );
  const objective = text(
    goal.find((e) => e.tagName === "p"),
    96,
  );
  const beats = page
    .filter((e) => e.tagName === "figure")
    .flatMap((figure) => {
      const children = extract(figure).elements;
      const label = text(
        children.find((e) => e.tagName === "h3"),
        36,
      );
      const detail = text(
        children.find((e) => e.tagName === "figcaption"),
        128,
      );
      const image = attr(
        children.find((e) => e.tagName === "img"),
        "src",
      );
      return label && detail ? [{ label, detail, ...(isImage(image) ? { image } : {}) }] : [];
    })
    .slice(0, 5);
  const list = (id: string) => extract(field(id)).elements.filter((e) => e.tagName === "li");
  const suggestions = new Map<string, string>();
  const completedIdeas: string[] = [];
  let rejectedCompletion = false;
  for (const item of list("ideas")) {
    const label = text(item, GAME_IDEA_LIMIT);
    if (!label) continue;
    if (attr(item, "data-done") === "true") {
      if (completedIdeas.length < GAME_IDEA_COUNT && confirms(citation(item), label))
        completedIdeas.push(label);
      else rejectedCompletion = true;
    } else if (!suggestions.has(ideaKey(label))) {
      suggestions.set(ideaKey(label), label);
    }
  }
  for (const done of completedIdeas) suggestions.delete(ideaKey(done));
  const ideas = [...suggestions.values()].slice(0, 5);
  const changes = {
    ...(completedIdeas.length ? { completedIdeas } : {}),
    ...(ideas.length && !rejectedCompletion && attr(field("ideas"), "data-refresh") === "true"
      ? { refreshIdeas: true }
      : {}),
  };
  const tools = list("tools")
    .slice(0, 8)
    .flatMap((li) => {
      const label = extract(li).elements.find((e) => e.tagName === "b" || e.tagName === "strong");
      const name = text(label, 48);
      const purpose = text({ ...li, childNodes: li.childNodes.filter((n) => n !== label) }, 120);
      return name && purpose ? [{ name, purpose }] : [];
    });
  const palette = text(field("palette"), 120)
    .match(/#[\da-f]{6}\b/gi)
    ?.slice(0, 5);
  const version = text(field("version"), 128);
  if (
    !root &&
    !patch &&
    !extra.clarification &&
    !(openQuestion && prior) &&
    !engineChoice &&
    !isImage(cover) &&
    !title &&
    !Object.values(fields).some(Boolean) &&
    !(phase && objective) &&
    !beats.length &&
    !ideas.length &&
    !completedIdeas.length &&
    !rejectedCompletion &&
    !tools.length &&
    !palette?.length &&
    !isBackdrop(backdrop) &&
    !isVersion(version)
  )
    return null;
  const proof = citation(quest);
  const same = !priorQuest || ideaKey(objective) === ideaKey(priorQuest.objective);
  const advancing = attr(quest, "data-completed-previous") === "true";
  const confirmed = confirms(proof, priorQuest?.objective ?? objective, true);
  const action = attr(quest, "data-action");
  const goalNote = {
    phase,
    objective,
    ...(isAction(action) ? { action } : {}),
    done: same && attr(quest, "data-done") === "true" && confirmed,
  };
  const summary = {
    ...(isBackdrop(backdrop) ? { backdrop } : {}),
    ...(isImage(cover) ? { cover } : {}),
    ...(title ? { title } : {}),
    ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v)),
  };
  const notes = {
    ...prior,
    ...summary,
    ...(isQuest(goalNote) && (same || !advancing || confirmed || priorQuest?.done)
      ? {
          quest: goalNote,
          completedPrevious: advancing && confirmed,
        }
      : {}),
    ...(beats.length ? { beats } : {}),
    ...(ideas.length ? { ideas } : {}),
    ...(tools.length ? { tools } : {}),
    ...(palette?.length ? { palette } : {}),
    ...(isVersion(version) ? { version } : {}),
  };
  const report = decodeWriterReport(notes);
  if (!root && (report || !priorPage)) return report ? { ...report, ...extra, ...changes } : null;
  // Store the interactive pitch once. The private round envelope is rendered by
  // the host and never duplicated in executable page history.
  const span = section?.sourceCodeLocation;
  const html = span ? source.slice(0, span.startOffset) + source.slice(span.endOffset) : source;
  const storyboard =
    root && (!priorPage || attr(root, "data-redesign") === "true") ? { html, images } : priorPage;
  if (!storyboard) return null;
  // A beautiful page without summary IDs is still a valid storyboard.
  // Project only independently validated fields when a full summary isn't available.
  if (root && !text(root, 1) && !/<(?:svg|canvas|img|script)\b/i.test(source)) return null;
  return {
    ...(report ?? {
      ...summary,
      ...(ideas.length ? { ideas } : {}),
      ...(notes.quest
        ? { quest: notes.quest, completedPrevious: notes.completedPrevious === true }
        : {}),
    }),
    ...extra,
    ...changes,
    storyboard: report
      ? storyboard
      : {
          ...storyboard,
          ...(title ? { title } : {}),
          ...(fields.progress ? { progress: fields.progress } : {}),
          ...(isImage(cover)
            ? {
                images: [cover, ...storyboard.images.filter((path) => path !== cover)].slice(
                  0,
                  GAME_STORYBOARD_IMAGES,
                ),
              }
            : {}),
        },
  };
}

// The model can suggest alternatives, but only identify a decision by an
// existing source. Reasons are exact excerpts of the relevant clause.
function verdict(
  node: Element,
  source: GameEvidence | undefined,
  label: string,
): Partial<GameRoundOption> {
  if (!source) return {};
  const evidenceId = source.id;
  const state = attr(node, "data-state");
  if (source.kind === "keep" || source.kind === "redo") {
    const reason = source.text.split(" · ").slice(2).join(" · ").trim();
    return {
      evidenceId,
      state: source.kind === "keep" ? "Chosen" : "Rejected",
      ...(reason && reason.length <= 180 ? { reason } : {}),
    };
  }
  if (source.kind === "prototype" && source.path)
    return {
      evidenceId,
      state: source.text.startsWith("Locked") ? "Locked" : "Chosen",
      version: source.path,
    };
  if (source.kind === "result" && source.verified && state === "Built")
    return { evidenceId, state: "Built", ...(source.path ? { version: source.path } : {}) };
  const subject = (attr(node, "data-match") ?? label).trim().toLowerCase();
  if (subject.length < 3) return {};
  if (source.kind === "choice") {
    // Only the chosen label is evidence. The question can name other options.
    const selected = source.text.split(" · ", 1)[0]!.toLowerCase();
    const name = selected.replace(/^\(recommended\)\s*/, "").split(/\s+[–—]\s+/, 1)[0];
    return state === "Chosen" &&
      source.verified !== false &&
      (selected === subject || name === subject)
      ? { evidenceId, state }
      : {};
  }
  if (!["feedback", "chat", "note"].includes(source.kind)) return {};
  // A creator may confirm two controls together. Accept the entire subject
  // followed by an explicit lock, never carry a verdict across separate ideas.
  const combinedLock =
    state === "Locked" &&
    /\band\b/i.test(subject) &&
    !/[;,.!?]|\b(?:but|or|however|instead|though|while)\b/iu.test(subject) &&
    source.text.toLowerCase().startsWith(subject) &&
    /^,\s*lock (?:that|this|it) in[.!]?$/iu.test(source.text.slice(subject.length));
  const clause = combinedLock
    ? source.text
    : source.text
        .split(/\b(?:but|however|instead|though|while|and)\b|[;.!]/iu)
        .find((x) => x.toLowerCase().includes(subject))
        ?.trim();
  if (!clause || /\?|\b(?:maybe|unsure|if|unless|might|could|not sure)\b/i.test(clause)) return {};
  if (
    /\b(?:never|not|don['’]?t|do not|isn['’]?t|wasn['’]?t)\s+(?:want to |actually |really )?(?:reject|boring|hate|ditch|redo|remove|cut|scrap|drop|dislike|lock)\b/i.test(
      clause,
    )
  )
    return {};
  const reject =
    /\b(?:reject|boring|hate|ditch|redo|remove|cut|scrap|drop|dislike|don['’]?t like|not fun)\b/i.test(
      clause,
    );
  const lock = /\block(?:ed)?\b/i.test(clause);
  if (!reject && /\b(?:not|never|don['’]?t)\b/i.test(clause)) return {};
  const like = /\b(?:like|love|prefer|keep|choose|chose|pick|go with|stick with|fun)\b/i.test(
    clause,
  );
  const decision = reject ? "Rejected" : lock ? "Locked" : like ? "Chosen" : undefined;
  if (!decision || decision !== state) return {};
  const reason = attr(node, "data-reason");
  return {
    evidenceId,
    state: decision,
    ...(reason && reason.length <= 180 && clause.includes(reason) ? { reason } : {}),
  };
}

function readRound(
  section: Element,
  evidence: readonly GameEvidence[],
  rounds: readonly GameRound[],
) {
  const id = attr(section, "data-round");
  if (!id || !section.sourceCodeLocation?.endTag) return;
  const old = rounds.find((r) => r.id === id);
  const nodes = extract(section).elements;
  const get = (key: string | undefined) => evidence.find((e) => e.id === key);
  const question =
    text(
      nodes.find((n) => n.tagName === "h2"),
      150,
    ) || old?.question;
  const images: GameRoundImage[] = [];
  const references: string[] = [];
  const options: GameRoundOption[] = [];
  const seen = new Set<string>();
  function link(src: GameEvidence, optionId?: string) {
    const path = src.image;
    if (!path || !isImage(path) || images.some((i) => i.path === path && i.optionId === optionId))
      return;
    if (!["reference", "keep", "redo", "note", "capture", "result", "art"].includes(src.kind))
      return;
    const kind =
      src.kind === "capture" || (src.kind === "result" && src.verified)
        ? "capture"
        : src.kind === "reference"
          ? "reference"
          : "concept";
    images.push({
      id: src.id,
      kind,
      path,
      label: src.text.slice(0, 88).trim() || kind,
      ...(optionId ? { optionId } : {}),
    });
  }
  for (const node of nodes) {
    const item = attr(node, "data-option");
    const src = get(attr(node, "data-from"));
    if (!item) {
      if (src?.kind === "reference") references.push(src.text.slice(0, 110).trim());
      if (src) link(src);
      continue;
    }
    if (seen.has(item)) return;
    seen.add(item);
    const prev = old?.options.find((o) => o.id === item);
    const fields = extract(node).elements;
    const field = (tag: string, limit: number) =>
      text(
        fields.find((e) => e.tagName === tag),
        limit,
      );
    const label = field("h3", 64) || prev?.label;
    const play = field("p", 124) || prev?.play;
    // A recorded Keep/Redo can arrive without an art critique. Give it
    // a review check, never a guessed reason or a new creator verdict.
    const risk =
      field("small", 100) ||
      prev?.risk ||
      (src?.image && (src.kind === "keep" || src.kind === "redo")
        ? "Check whether the details still read at gameplay size."
        : undefined);
    if (!label || !play || !risk) return;
    const sketch = attr(node, "data-sketch");
    const option: GameRoundOption = {
      id: item,
      label,
      play,
      risk,
      state: "Idea",
      ...verdict(node, src, label),
      ...(sketch && isSketch(sketch) ? { sketch } : {}),
    };
    if (!isOption(option)) return;
    options.push(option);
    if (src) link(src, item);
    for (const key of (attr(node, "data-art") ?? "").split(/\s+/)) {
      const asset = get(key);
      if (asset) link(asset, item);
    }
  }
  // Preserve the latest attached frame even if the writer only linked it
  // from a summary beat. Never treat reference art as a gameplay capture.
  for (const e of evidence) {
    if (e.kind === "capture" && !images.some((i) => i.kind === "capture")) link(e);
  }
  // A follow-up can name just the changed option.
  const omitted = old?.options.filter((option) => !seen.has(option.id)) ?? [];
  let roundId = id;
  if (options.length + omitted.length > 5 && options.length >= 3 && options.length <= 5 && old) {
    // A full new slate can reuse the previous question. Start a follow-up
    // instead of losing old decisions or retrying an otherwise valid page.
    const stem = id.slice(0, 58);
    for (let i = 2; i <= rounds.length + 2; i++) {
      const key = stem + "-v" + i;
      if (rounds.some((r) => r.id === key)) continue;
      roundId = key;
      break;
    }
  } else options.push(...omitted);
  const round = {
    id: roundId,
    question,
    options,
    references: [...new Set(references)].slice(0, 6),
    images: [...new Map(images.map((img) => [img.id, img])).values()].slice(
      0,
      GAME_STORYBOARD_IMAGES,
    ),
  };
  if (!isRound(round)) return;
  const size = attr(section, "data-size");
  return { round, ...(size === "major" || size === "minor" ? { illustrate: size } : {}) } as Pick<
    WriterReport,
    "round" | "illustrate"
  >;
}
