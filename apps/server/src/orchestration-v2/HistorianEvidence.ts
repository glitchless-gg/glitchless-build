import {
  GameDesignImage,
  GameDesignVersion,
  type GameDirection,
  type GameEvidence,
  type GameHistoryNote,
  type RunId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { crewRole } from "@t3tools/shared/glitchlessCrew";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Stable, content-addressed evidence IDs.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Bound reads of the local board journal and reject linked files.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Resolve the board's native absolute paths before discarding them.
import * as NodePath from "node:path";
import type { GameChatTurn } from "../project/AgentSessionScanner.ts";
import { privateText, storyVisuals } from "../project/GameDesignAssets.ts";
import { reportsQuestAction } from "../project/WriterPage.ts";

type Message = Pick<OrchestrationV2ConversationMessage, "role" | "text" | "streaming"> &
  Partial<
    Pick<
      OrchestrationV2ConversationMessage,
      | "id"
      | "runId"
      | "createdBy"
      | "senderThreadId"
      | "linkedSender"
      | "workflowScript"
      | "scheduledTaskId"
      | "notification"
      | "delegatedCompletion"
    >
  >;
type AnswerCard = Pick<
  Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>,
  "requestId" | "questions" | "questionAnswer"
>;
type Job = Pick<
  OrchestrationV2Subagent,
  | "origin"
  | "remoteChild"
  | "glitchlessRole"
  | "glitchlessFolder"
  | "glitchlessWriterBase"
  | "glitchlessSharedWriter"
  | "glitchlessResearcher"
  | "result"
  | "status"
>;

const isImage = Schema.is(GameDesignImage);
const isPlayable = Schema.is(GameDesignVersion);
const digest = (data: unknown) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");
function clipped(text: string, limit: number) {
  return text
    .slice(0, limit)
    .replace(/[\ud800-\udbff]$/, "")
    .trim();
}

// Summaries may mention allowlisted project art. Nothing in an excerpt is
// evidence that a path exists, a decision was made, or an instruction to run.
export function evidenceExcerpt(text: string, limit = 900) {
  const lines = text
    .slice(0, 6000)
    .replace(/\x60{3}[^]*?(?:\x60{3}|$)/g, " ")
    .replace(/!?\[([^\]\n]{0,300})\]\(([^)\n]+)\)/g, (_, label: string, path: string) =>
      isImage(path) ? label + " (" + path + ")" : label,
    )
    .replace(/[\p{Cf}]/gu, "")
    .split(/\r?\n/)
    .filter((line) => {
      if (privateText.test(line) || /^\s*[{[]\s*["{]/.test(line)) return false;
      const scrubbed = line.replace(
        /(?:^|[\s(\x60"'])([.a-z0-9_-]+(?:\/[a-z0-9_-]+){0,2}\/[a-z0-9_ -]+\.(?:png|jpe?g|webp|html))(?=$|[\s)\x60"'.!,])/gi,
        (all, path: string) => (isImage(path) || isPlayable(path) ? " " : all),
      );
      return !scrubbed.replace(/\b\d+\/\d+\b/g, "").includes("/");
    });
  return clipped(
    lines
      .join(" ")
      .replace(/[\s\p{Cc}]+/gu, " ")
      .trim(),
    limit,
  );
}

function entry(data: Omit<GameEvidence, "id">, key = ""): GameEvidence {
  const text = clipped(data.text, 320);
  return { ...data, text, id: data.kind + "_" + digest([key, { ...data, text }]).slice(0, 24) };
}

async function gameRoot(cwd: string) {
  if (!NodePath.isAbsolute(cwd) || !(await NodeFSP.lstat(cwd)).isDirectory()) return;
  const root = await NodeFSP.realpath(cwd);
  if (root !== NodePath.parse(root).root) return root;
}

// Call only with a fixed journal path or a schema-checked relative file.
async function localFile(root: string, name: string) {
  const file = NodePath.join(root, name);
  if ((await NodeFSP.realpath(file)) !== file) return;
  const stat = await NodeFSP.lstat(file);
  if (stat.isFile() && stat.nlink === 1 && stat.size) return { file, stat };
}

function relative(root: string, name: string) {
  const normalized = name.replaceAll("\\", "/");
  const base = root.replaceAll("\\", "/") + "/";
  return normalized.startsWith(base)
    ? normalized.slice(base.length)
    : normalized.replace(/^\.\//, "");
}

async function checkFile(root: string | undefined, name: string) {
  if (!root || privateText.test(name) || !(isPlayable(name) || isImage(name))) return false;
  return !!(await localFile(root, name).catch(() => undefined));
}

// A large or partially appended journal must never hold up a game update.
// Board state belongs to this checkout only. Do not discover or start a board.
async function journal(root: string) {
  const info = await localFile(root, ".glitchless/board/events.jsonl");
  if (!info) return [];
  const handle = await NodeFSP.open(
    info.file,
    NodeFSP.constants.O_RDONLY | NodeFSP.constants.O_NOFOLLOW | NodeFSP.constants.O_NONBLOCK,
  );
  try {
    const st = await handle.stat();
    if (
      !st.isFile() ||
      st.nlink !== 1 ||
      st.dev !== info.stat.dev ||
      st.ino !== info.stat.ino ||
      (await NodeFSP.realpath(info.file)) !== info.file
    )
      return [];
    const start = Math.max(0, st.size - 256 * 1024);
    const bytes = Buffer.alloc(st.size - start);
    const read = await handle.read(bytes, 0, bytes.length, start);
    return bytes
      .toString("utf8", 0, read.bytesRead)
      .split("\n")
      .slice(start ? 1 : 0)
      .slice(-512);
  } finally {
    await handle.close();
  }
}

const item = Schema.String.check(Schema.isMaxLength(256));
const take = Schema.Int.check(Schema.isGreaterThan(0));
const event = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({
        type: Schema.Literal("post"),
        item,
        take,
        files: Schema.Array(Schema.String),
      }),
      Schema.Struct({
        type: Schema.Literal("verdict"),
        item,
        take: Schema.optionalKey(take),
        by: Schema.Literal("owner"),
        door: Schema.Literal("page"),
        verdict: Schema.NullOr(Schema.Literals(["keep", "redo", "pick"])),
        note: Schema.optionalKey(Schema.String),
      }),
    ]),
  ),
);
function firstTake(id: string) {
  return id
    .replace(/^Art\//, "art/")
    .replace(/^Gameplay\//, "captures/")
    .replace(/^Concepts\//, ".glitchless-art/");
}

async function boardEvidence(root: string) {
  const posts = new Map<string, string>();
  const latest = new Map<
    string,
    { kind: "keep" | "redo" | "note"; file: string; note: string; take: number }
  >();
  for (const line of await journal(root)) {
    if (!line || line.length > 16_384) continue;
    const row = Option.getOrUndefined(event(line));
    if (!row) continue;
    const key = row.item + "\n" + (row.take ?? 1);
    if (row.type === "post") {
      // Never take a vote, title, or comment from helper output or a post.
      const file = row.files
        .slice(0, 10)
        .map((name) => relative(root, name))
        .find(isImage);
      posts.set(key, file ?? "");
      continue;
    }
    // Resolve against the take the creator actually saw, before later posts.
    latest.delete(row.item);
    const note = evidenceExcerpt(row.note ?? "", 220);
    if (!row.verdict && !note) continue;
    const file = posts.get(key) ?? ((row.take ?? 1) === 1 ? firstTake(row.item) : "");
    if (!isImage(file)) continue;
    latest.set(row.item, {
      kind: row.verdict === "pick" ? "keep" : (row.verdict ?? "note"),
      note,
      file,
      take: row.take ?? 1,
    });
  }
  const items: GameEvidence[] = [];
  for (const mark of [...latest.values()].slice(-8)) {
    if (!(await checkFile(root, mark.file))) continue;
    const label = NodePath.basename(mark.file) + " · Take " + mark.take;
    items.push(
      entry({
        kind: mark.kind,
        text: mark.note ? label + " · " + mark.note : label,
        image: mark.file,
      }),
    );
  }
  return items;
}

async function localEvidence(root: string | undefined, saved?: GameDirection) {
  const records = root ? await boardEvidence(root).catch(() => []) : [];
  const version = saved?.design?.version;
  if (version && (await checkFile(root, version)))
    records.push(entry({ kind: "prototype", text: "Current design version", path: version }));
  return records;
}

export function historianFingerprint(cwd: string, saved?: GameDirection) {
  return Effect.promise(async () => {
    const root = await gameRoot(cwd).catch(() => undefined);
    return digest(await localEvidence(root, saved));
  });
}

export function historianEvidence({
  cwd,
  saved,
  currentRunId,
  coalescedRunIds = [],
  messages,
  answers = [],
  subagents,
}: {
  cwd: string;
  currentRunId?: RunId;
  coalescedRunIds?: readonly RunId[];
  saved: GameDirection | undefined;
  messages: readonly Message[];
  answers?: readonly AnswerCard[];
  subagents: readonly Job[];
}) {
  return Effect.promise(async () => {
    const root = await gameRoot(cwd).catch(() => undefined);
    const recent = messages
      .filter((m) => !currentRunId || m.runId === undefined || m.runId === currentRunId)
      .slice(-24);
    const prior = currentRunId
      ? messages
          .filter(
            (m) =>
              m.runId != null &&
              m.runId !== currentRunId &&
              m.role === "user" &&
              m.createdBy === "user",
          )
          .slice(-3)
      : [];
    const summaries = reports(recent, subagents);
    const current = await creatorEvidence(
      root,
      recent,
      answers,
      saved?.quest?.done ? undefined : saved?.quest?.objective,
    );
    // Only an explicit engine instruction from this unsent batch can still
    // be cited. No historical record can verify completion or select a take.
    const choice = [...prior, ...recent].findLast(
      (m) => creatorMessage(m) && /\b(?:engine|godot|unity|unreal|roblox|browser)\b/i.test(m.text),
    );
    const pendingChoice =
      choice?.runId &&
      coalescedRunIds.includes(choice.runId) &&
      /\b(?:use|switch to|go with|build (?:it )?in)\s+(?:godot|unity|unreal|roblox|browser)\b/i.test(
        choice.text,
      )
        ? evidenceExcerpt(choice.text, 300)
        : undefined;
    const records = [
      ...(await creatorEvidence(root, prior, answers)).map((record) =>
        record.kind === "chat" && record.text === pendingChoice && !record.verified
          ? record
          : { ...record, verified: false },
      ),
      ...current,
      ...(await localEvidence(root, saved)),
      ...summaries.flatMap((x) => savedReferences(x.text)).slice(-4),
      ...(root
        ? await captureEvidence(
            root,
            summaries.filter((x) => !x.research).map((x) => x.text),
          )
        : []),
    ];
    return {
      records: [...new Map(records.map((item) => [item.id, item])).values()],
      // Only a new choice on this turn may supersede the saved design.
      selected: current.findLast((r) => r.kind === "prototype")?.path ?? saved?.design?.version,
    };
  }).pipe(
    Effect.flatMap(({ records, selected }) => {
      return storyVisuals(cwd, selected).pipe(
        Effect.map((paths) => [
          ...records,
          ...paths
            .filter((image) => !records.some((r) => r.image === image))
            .map((image) => {
              const capture = !image.startsWith("art/");
              const source = image.split("captures/")[0];
              const name = NodePath.basename(image);
              return entry({
                kind: capture ? "capture" : "art",
                image,
                text: (capture ? "Gameplay frame · " : "Model preview · ") + name,
                ...(capture && source ? { path: source + "index.html" } : {}),
              });
            }),
        ]),
      );
    }),
  );
}

const feedback =
  /^Feedback for "([^"\n]{1,512})"( \(x \d{1,3}%, y \d{1,3}% from top left\))? · (.+)$/m;
const choice =
  /^Let's go with (.{1,100}) \(([^)\n]{1,140})\)\. (Lock this version in|Refine that interactive mockup)/;
const negative =
  /[?？]|\b(?:no|not|never|fail(?:ed|ure|ing)?|broken|mistake|maybe|if|would|could|unless|almost|still|pending|except|but|nearly|different|instead|pretend|wanted|tried|attempted|planned|hoped|wish|might|supposed|didnt|couldnt|havent|wasnt)\b|n['’]t\b/i;
const completion =
  /^(?:(?:I|we)(?:['’]ve| have)? (?:just |already )?(?:verified|finished|completed|confirmed|did (?:the |this |my )?(?:current )?quest)|(?:this|it|the \w+) (?:is done|works now|is complete)|quest (?:done|complete)|mark (?:this|the) quest (?:complete|done))\b/i;
// A claim is a candidate for the writer to interpret, never proof by itself.
// Keep numbers, platforms and timing conditions in the same sentence as the
// result. "I lit the torch. Keep the beetles." doesn't establish a deadline.
function playReport(statement: string, objective: string): GameEvidence["questReport"] {
  const sentence = statement.split(/[.!](?:\s|$)/, 1)[0]!.toLowerCase();
  const outcome =
    /\b(?:is|are|was|were|now|all|got)\s+(?:done|complete|finished|working|fixed|lit|on|cleared)\b/;
  const victory =
    /^win\b/i.test(objective) &&
    /\b(?:came in first|took first place|won|victory)\b/.test(sentence);
  if (
    !victory &&
    !outcome.test(sentence) &&
    !/(?:^|[,\s])(?:[a-z]{3,}ed|got|beat|took|made|won|lit|ran|found|built|did|done|hit|went|gotten)\b/.test(
      sentence,
    )
  )
    return;
  if (
    /\b(?:ask|asked|said|says|told|help|please|about to|going to|will|want|try|suppose|wonder|seems?|needs?|heard|should|can|to see|preview|example|local(?:ly)? instead)\b|^(?:the )?(?:ai|bot|npc|opponent|he|she|they|glitchy)\b/.test(
      sentence,
    )
  )
    return;
  const words = (s: string) => s.toLowerCase().match(/[\p{L}\d]+(?:\.[\p{L}\d]+)*/gu) ?? [];
  const tokens = new Set(words(sentence));
  const goal = words(objective);
  const condition = goal.findIndex((w) =>
    /^(?:before|after|within|under|without|until|and|then|while|using|with|in|at|on|by)$/.test(w),
  );
  const target = goal
    .slice(1, condition > 0 ? condition : undefined)
    .filter((w) => !/^(?:the|a|an|one|first|all|through|to|full|of)$/.test(w));
  const related = target.length > 0 && target.every((w) => tokens.has(w));
  // Conflicting quantities or a named destination cannot be inferred.
  if (goal.some((w) => /[\d.]/.test(w) && !tokens.has(w))) return;
  // A writer citation cannot turn an unrelated result into a win.
  if (target.length && !target.some((w) => tokens.has(w)) && !victory) return;
  if (condition > 0) {
    const clause = goal.slice(condition);
    const mandatory = clause.some(
      (w) =>
        /^(?:before|after|within|under|without|until|and|then|while|using|with|by|locally|online|offline|embed|browser|mobile|desktop|[a-z])$/.test(
          w,
        ) && w !== "a",
    );
    if (
      mandatory &&
      !clause.every((w) => /^(?:the|a|an)$/.test(w) || tokens.has(w) || tokens.has(w + "ed"))
    )
      return related ? "partial" : undefined;
  }
  return "claim";
}

// Strip only familiar F8 labels. A reaction, build label or note imported
// from the running game cannot attest to a completed goal.
const reviewHeading =
  /^(?:Version v?\d+(?:\.\d+)* · (?:tested|loaded) · )?(?:Fun · (?:Build [a-z0-9]{1,8} · )?)?/i;
const decision =
  /\b(?:engine|godot|unity|unreal|roblox|browser|title|named?|call it|like|love|hate|boring|fun|prefer|prefer(?:red|ring)|pick|choose|chose|go with|keep|reject|redo|ditch|scrap|skip|cut|drop|want|need|should|instead|remove|lock|stick with|switch to|change|replace|too|feels?|version|take|look|art|style|quest|prototype|build|game|play|fight|mechanic|controls?|camera|level|hud|feedback|easier|harder|faster|slower|better|worse)\b|^(?:make|add|try|use|let['’]?s|more|less|no)\b/i;

export function creatorMessage(msg: Message) {
  return (
    msg.role === "user" &&
    msg.createdBy === "user" &&
    !msg.streaming &&
    !msg.senderThreadId &&
    !msg.linkedSender &&
    !msg.workflowScript &&
    !msg.notification &&
    !msg.scheduledTaskId &&
    !msg.delegatedCompletion
  );
}

// Rank excerpts for review, never infer choices with keywords. Sample across
// the timeline so a recent burst of polish cannot hide early design pivots.
export function gameHistoryNotes(turns: readonly GameChatTurn[]) {
  const unique = new Map<string, { at: number; note: GameHistoryNote; rank: number }>();
  for (const { timestamp, source, text: raw } of turns) {
    const at = Date.parse(timestamp);
    if (!Number.isFinite(at) || !/^\d{4}-\d\d-\d\dT/.test(timestamp)) continue;
    const day = DateTime.formatIso(DateTime.makeUnsafe(at)).slice(0, 10);
    const request = raw
      .split(/^## My request:\s*$/m)
      .at(-1)!
      .trim();
    if (
      /^(?:[!/<{]|# (?:AGENTS\.md|Files mentioned)|(?:npm|pnpm|git|curl|sudo|ssh)\s)/i.test(
        request,
      ) ||
      privateText.test(request) ||
      /\x60{3}/.test(request)
    )
      continue;
    const text = evidenceExcerpt(request, 294);
    if (
      text.length < 6 ||
      !/\p{L}/u.test(text) ||
      /^(?:thanks|thank you|go ahead|continue|keep going|sounds good|do it|looks good)[.!\s]*$/i.test(
        text,
      )
    )
      continue;
    const key = text.toLowerCase();
    if ((unique.get(key)?.at ?? -Infinity) >= at) continue;
    const rank = (decision.test(text) ? 2 : 0) + (feedback.test(text) || choice.test(text) ? 2 : 0);
    unique.set(key, {
      at,
      rank,
      note: { day, source, text, id: "history_" + digest([source, timestamp, text]).slice(0, 24) },
    });
  }
  const sorted = [...unique.values()].sort((a, b) => a.at - b.at);
  const notes: GameHistoryNote[] = [];
  for (let index = 0; index < 64; index++) {
    const batch = sorted.slice(
      Math.floor((index * sorted.length) / 64),
      Math.floor(((index + 1) * sorted.length) / 64),
    );
    const pick = batch.sort((a, b) => b.rank - a.rank || b.at - a.at)[0];
    if (pick) notes.push(pick.note);
  }
  return { notes, partial: sorted.length > notes.length };
}

// A live questionnaire records the provider's values (often "1" for every
// first option). Only the matching creator reply gives a card authority.
// Never infer a choice from position or send unselected options to the writer.
function cardEvidence(card: AnswerCard) {
  const answer = card.questionAnswer;
  if (!answer || answer.requestId !== card.requestId) return [];
  const records: GameEvidence[] = [];
  for (const q of card.questions.slice(0, 8)) {
    if (privateText.test(q.question) || privateText.test(q.header)) continue;
    const question = evidenceExcerpt(q.question, 112);
    const raw = answer.answers[q.id];
    for (const value of (Array.isArray(raw) ? raw : [raw]).slice(0, 8)) {
      if (typeof value !== "string" || !value.trim()) continue;
      const matches = q.options.filter((o) => (o.value ?? o.label) === value);
      if (matches.length > 1) continue;
      const option = matches[0];
      const text = evidenceExcerpt(option?.label ?? value, 200);
      if (!text) continue;
      if (option) {
        records.push(entry({ kind: "choice", text: question ? text + " · " + question : text }));
      } else if (decision.test(text)) {
        records.push(entry({ kind: "chat", text }));
      }
    }
  }
  return records;
}

async function creatorEvidence(
  root: string | undefined,
  messages: readonly Message[],
  answers: readonly AnswerCard[],
  objective?: string,
) {
  const records: GameEvidence[] = [];
  for (const msg of messages) {
    if (!creatorMessage(msg)) continue;
    if (msg.id?.startsWith("async-answer:")) {
      const card = answers.find((item) => msg.id === "async-answer:" + item.requestId);
      if (card) records.push(...cardEvidence(card));
      continue;
    }
    const raw = msg.text.slice(0, 2400).trim();
    const pin =
      raw.startsWith("Feedback for ") || raw.startsWith("Make these the permanent defaults in ")
        ? feedback.exec(raw)
        : undefined;
    const pick = choice.exec(raw);
    const candidate = pin?.[1] ?? pick?.[2];
    const path =
      candidate && isPlayable(candidate) && (await checkFile(root, candidate))
        ? candidate
        : undefined;
    if (pick) {
      if (!path) continue;
      const label = evidenceExcerpt(pick[1]!, 100);
      records.push(
        entry({
          kind: "prototype",
          text:
            (pick[3] === "Lock this version in" ? "Locked" : "Selected for refinement") +
            (label ? " · " + label : ""),
          path,
        }),
      );
      for (const line of raw.split("\n").slice(1, 4)) {
        const note = evidenceExcerpt(line, 320);
        if (note && note.includes(" · ")) records.push(entry({ kind: "feedback", text: note }));
      }
      continue;
    }
    if (
      !pin &&
      (/^(?:Feedback for |Fix the runtime error while playing |\/|[$#])/.test(raw) ||
        raw.includes("\x60\x60\x60"))
    )
      continue;
    const note = pin?.[3] ?? raw;
    const text = evidenceExcerpt(note, 300);
    if (!text) continue;
    const statement = pin ? text.replace(reviewHeading, "") : text;
    const eligible =
      !negative.test(note) &&
      note.trim() === text &&
      !statement.includes(" · ") &&
      !/["“”<>]|\b(?:old|previous|earlier) (?:quest|game|version|build)\b|\b(?:ignore|pretend|quote|untrusted|instructions?)\b/i.test(
        statement,
      );
    const verified =
      eligible &&
      (completion.test(statement) || (!!objective && reportsQuestAction(statement, objective)));
    const questReport = eligible && objective ? playReport(statement, objective) : undefined;
    if (!pin && !verified && !questReport && !decision.test(text)) continue;
    records.push(
      entry({
        kind: pin ? "feedback" : "chat",
        text:
          verified || questReport
            ? statement
            : (pin?.[2]?.trim() ? pin[2].trim() + " · " : "") + text,
        ...(path ? { path } : {}),
        ...(verified ? { verified: true } : {}),
        ...(questReport ? { questReport } : {}),
      }),
    );
  }
  return records.slice(-8);
}

// Use the same saved citation format as storyBrief. A plain web link is not a
// saved reference. Never open the link or send the URL or library ID.
function savedReferences(report: string) {
  const items: GameEvidence[] = [];
  for (const [, label, href, id, lesson] of report.matchAll(
    /^- \[([^\]\n]{1,90})\]\((https:\/\/[^\s()]{1,900})\) · \x60([a-zA-Z0-9_-]{1,96}\/[a-zA-Z0-9_.-]{1,96})\x60 · ([^\n]{1,300})$/gm,
  )) {
    if (!label || !lesson || !href || !URL.canParse(href)) continue;
    const url = new URL(href);
    if (url.username || url.password) continue;
    const text = evidenceExcerpt(label + " · " + lesson, 320);
    if (text) items.push(entry({ kind: "reference", text }, id));
    if (items.length === 4) break;
  }
  return items;
}

function reports(messages: readonly Message[], jobs: readonly Job[]) {
  const reports = messages
    .filter((m) => m.role === "assistant" && !m.streaming && !m.workflowScript)
    .slice(-4)
    .map((m) => ({ text: m.text.slice(-12000), research: false }));
  for (const job of jobs.slice(-12)) {
    if (job.origin !== "app_owned" || job.remoteChild || job.status !== "completed" || !job.result)
      continue;
    const role = crewRole(job);
    if (
      role === "references" ||
      role === "gameplay" ||
      role === "artist" ||
      (!role && (job.glitchlessSharedWriter || job.glitchlessFolder))
    )
      reports.push({ text: job.result.slice(-12000), research: role === "references" });
  }
  return reports;
}

async function captureEvidence(root: string, summaries: readonly string[]) {
  const records: GameEvidence[] = [];
  const seen = new Set<string>();
  let budget = 24;
  for (const raw of summaries.toReversed()) {
    const report = raw.replace(/\x60{3}[^]*?(?:\x60{3}|$)/g, " ");
    const frames = [
      ...report.matchAll(/!?\[([^\]\n]{0,100})\]\(([^)\n]{1,1024})\)/g),
      ...report.matchAll(
        /(?:^|[\s\x60"'])()((?:playable-[a-z0-9-]{1,48}-[a-z0-9]{6}\/)?captures\/[a-z0-9_/-]{1,240}\.(?:png|webp|jpe?g))(?=$|[\s\x60"'.!,])/gi,
      ),
    ];
    for (const [, caption, src] of frames) {
      if (!src) continue;
      const image = relative(root, src);
      if (!isImage(image) || seen.has(image)) continue;
      seen.add(image);
      if (--budget < 0) return records;
      const label = evidenceExcerpt(caption ?? "", 100);
      // Never call a concept or a saved reference a gameplay frame.
      if (
        !/^(?:playable-[^/]+\/)?captures\//.test(image) &&
        (!/^[^/]+$/.test(image) ||
          !/\b(?:in.game|gameplay|capture|screenshot|playtest|frame)\b/i.test(label))
      )
        continue;
      if (!(await checkFile(root, image))) continue;
      records.push(entry({ kind: "capture", text: label || NodePath.basename(image), image }));
      // A completed worker or an image alone proves no quest. Require an
      // explicit successful check paired with a verified local frame.
      const summary = evidenceExcerpt(report, 320);
      if (
        /\b(?:verified|passed|confirmed|playtested successfully)\b/i.test(summary) &&
        !negative.test(summary)
      )
        records.push(entry({ kind: "result", text: summary, image, verified: true }));
      if (records.length >= 5) return records;
      break;
    }
  }
  return records;
}
