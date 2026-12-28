import { requestsLocalPlaytest } from "@t3tools/shared/gameSkills";
import { prefersPlainGameReply, requestsCrewStatus } from "@t3tools/shared/glitchlessCrew";
import { requestedProviders } from "../game-tools/connections";
import { privateSpans } from "../../broadcast/broadcastText";

const concepts = ["ambient-occlusion", "bloom", "hitstop", "screen-shake", "coyote-time"] as const;
export type GameConcept = (typeof concepts)[number];
type LivePanel = "playtest" | "tune" | "versions" | "assets" | "crew";
/** Settings a reply can bring into chat. */
export type SetupPanel = "spending" | "tools" | "agents";
export type ReplyPanel =
  | { kind: LivePanel }
  | { kind: SetupPanel }
  | { kind: "devin"; tasks: string[]; followUp: boolean }
  | { kind: "explain"; concept: GameConcept }
  | { kind: "progression"; paths: string[][] };

function topic(target: string): ReplyPanel | undefined {
  switch (target) {
    case "playtest":
    case "tune":
    case "versions":
    case "assets":
    case "crew":
    case "spending":
    case "tools":
    case "agents":
      return { kind: target };
  }
  const concept = concepts.find((name) => target === "explain/" + name);
  if (concept) return { kind: "explain", concept };
}

function progression(text: string) {
  if (/(?:\x60{3}|~{3})/.test(text)) return;
  const lines = text.trimEnd().split("\n");
  const paths: string[][] = [];
  const positions: number[] = [];
  for (const [i, line] of lines.entries()) {
    if (line.length > 340 || !/(?:→|->|➜)/.test(line)) continue;
    const list = /^ {0,3}(?:[-*+]|\d[.)])\s+(.+)$/.exec(line.trimEnd());
    if (!list) continue;
    const path = list[1]!
      .replaceAll("**", "")
      .split(/→|->|➜/)
      .map((s) => s.trim());
    if (
      path.length < 2 ||
      path.length > 4 ||
      paths.length === 4 ||
      path.some((s) => !s || s.length > 64 || /[\p{Cc}\p{Cf}\x60<>[\]]|https?:/iu.test(s))
    )
      return;
    paths.push(path);
    positions.push(i);
  }
  if (paths.length < 2 || new Set(paths.map((p) => p.join(" → "))).size !== paths.length) return;
  // A model can annotate individual branches in a longer explanation.
  // Only replace a contiguous list at the end, keeping all other prose.
  return {
    paths,
    text:
      positions[0] === lines.length - paths.length
        ? lines.slice(0, -paths.length).join("\n").trimEnd()
        : text,
  };
}

// Only draft visible prose. The desktop supplies the project, machine,
// limits, local files and session independently during review.
function devinDraft(answer: string, followUp: boolean, fallback?: string) {
  const lines = answer.trimEnd().split("\n");
  const bullet = /^ {0,3}(?:[-*+]|\d+[.)])\s+(.+)$/;
  const tasks: string[] = [];
  for (const line of lines) {
    const item = bullet.exec(line.trimEnd());
    if (item) tasks.push(item[1]!.trim());
    else if (tasks.length && line.trim()) return;
  }
  if (!tasks.length && fallback) tasks.push(fallback.trim());
  if (
    !tasks.length ||
    tasks.length > (followUp ? 1 : 4) ||
    new Set(tasks).size !== tasks.length ||
    tasks.some(
      (task) => !task || /[\p{Cc}\p{Cf}\x60<>[\]]|:\/\//u.test(task) || privateSpans(task).length,
    )
  )
    return;
  return { kind: "devin" as const, tasks, followUp };
}

export function declinesDevin(question: string) {
  return /\b(?:local(?:ly)? only|(?:no|without|skip|avoid|don['’]?t|do not|never)(?: (?:use|using|send|this|it|to|launch|contact|run|on|the|any))* (?:devin|cloud|remote|uploads?))\b/i.test(
    question,
  );
}

// A review link separates the machine briefs from creator-only instructions.
// Preserve both sides in chat, and only offer the tasks above the link.
const devinReview =
  /^ {0,3}\[[^[\]\x60<>\p{Cc}]{1,90}\]\(glitchy:(devin(?:-follow-up)?)\)[ \t]*\r?$/mu;

function hasOtherControlsOrCode(text: string) {
  return /^ *(?:\x60{3,}|~{3,})/m.test(text) || text.includes("](glitchy:");
}

// A short, standalone Markdown footer works across text-only providers. Never
// interpret examples, code, or model-provided action arguments as controls.
export function parseGameReply(message: string, streaming = false) {
  if (!message.includes("](glitchy:") || message.length > 65536) return;
  const trimmed = message.trimEnd();
  const review = devinReview.exec(trimmed);
  if (review) {
    const brief = trimmed.slice(0, review.index).trimEnd();
    const notes = trimmed.slice(review.index + review[0].length).replace(/^(?:[ \t]*\r?\n)+/, "");
    const plain = [brief, notes].filter(Boolean).join("\n\n");
    if (hasOtherControlsOrCode(plain)) return;
    const panel = !streaming && devinDraft(brief, review[1] === "devin-follow-up");
    return { text: plain, panels: panel ? [panel] : [], plain };
  }
  const lines = trimmed.split("\n");
  const targets: string[] = [];
  let cursor = lines.length;
  let partial = false;
  for (let n = 0; n < 2 && cursor; n++) {
    const line = lines[cursor - 1]!.trimEnd();
    if (line.length > 340 || !/^ {0,3}\[/.test(line)) break;
    const found: string[] = [];
    let rest = line.trimStart();
    while (rest) {
      const link = /^\[[^[\]\x60<>\p{Cc}]{1,90}\]\(glitchy:([a-z-]+(?:\/[a-z-]+)?)\)/u.exec(rest);
      if (!link) break;
      found.push(link[1]!);
      rest = rest.slice(link[0].length).replace(/^\s*[·|]?\s*/, "");
      if (!rest) break;
    }
    if (streaming && n === 0 && /^\[[^[\]\x60<>]{1,90}\]\(glitchy:[a-z/-]*$/.test(rest)) {
      partial = true;
    } else if (rest || !found.length) break;
    targets.unshift(...found);
    cursor--;
  }
  if (!partial && !targets.length) return;
  const prose = lines.slice(0, cursor).join("\n").trimEnd();
  if (hasOtherControlsOrCode(prose)) return;
  const panels: ReplyPanel[] = [];
  let text = prose;
  if (targets.length > 2 || streaming) return { text, panels, plain: prose };
  for (const target of new Set(targets)) {
    if (target === "progression") {
      const tree = progression(text);
      if (tree) {
        panels.push({ kind: "progression", paths: tree.paths });
        text = tree.text;
      }
    } else {
      const panel = topic(target);
      if (panel) panels.push(panel);
    }
  }
  return { text, panels, plain: prose };
}

/** The paid services named in a message that asks the creator to spend. */
export function spendingRequest(text: string) {
  if (text.length > 65536) return [];
  const money = /\b(?:spend(?:ing)?|credits?|cents|cost|paid|budget)\b/i;
  const asks =
    money.test(text) &&
    text
      .split(/\n+/)
      .some(
        (line) =>
          /\bapprove\b[^?]*\?|\b(?:reply|say)\b.{0,12}\b(?:yes|approve)\b/i.test(line) ||
          (/\b(?:can|may|could|should|shall|want|ok(?:ay)?|are)\b[^?]*\?/i
            .exec(line)
            ?.some((part) => money.test(part)) ??
            false),
      );
  return asks ? requestedProviders(text).filter(({ id }) => id !== "glitchless") : [];
}

// Even models that skip the footer can answer direct creator requests. Hints
// only affect presentation on the client. They never trigger an agent or tool.
export function inferGameReply(question: string, answer: string) {
  if (
    !question ||
    question.length > 65536 ||
    (question.length > 420 && !/\bdevin\b/i.test(question)) ||
    answer.length > 65536 ||
    !answer.trim() ||
    /^\s*(?:\x60{3}|~{3})/.test(answer) ||
    prefersPlainGameReply(question)
  )
    return;
  const q = question.trim().toLowerCase();
  if (
    !/^(?:how|why|what|which|where|when|does|can i|could i)\b/.test(q) &&
    /\b(?:devin|(?:cloud|remote) (?:machines?|computers?|vms?|gpus?|workers?|box(?:es)?)|spin up (?:\w+ )?(?:machines?|computers?|vms?))\b/.test(
      q,
    ) &&
    /\b(?:spin up|offload|start|run|test|playtest|send|launch|hand off|build|ask|tell|message|use|delegate)\b/.test(
      q,
    ) &&
    !declinesDevin(q) &&
    !hasOtherControlsOrCode(answer)
  ) {
    const followUp =
      /\b(?:(?:ask|tell|message) devin|follow[ -]?up|(?:existing|same|running) (?:devin|computer|machine|session|vm))\b/.test(
        q,
      );
    // Long playtest requests are common. Only infer a draft from visible task
    // bullets in that case, never copy a long conversation into a cloud task.
    return devinDraft(answer, followUp, question.length <= 420 ? question : undefined);
  }
  if (question.length > 420) return;
  if (requestsLocalPlaytest(q)) return { kind: "playtest" } as const;
  if (requestsCrewStatus(q)) return { kind: "crew" } as const;
  if (
    /\b(?:show|see|watch|preview|review|compare|pick|choose|which)\b/.test(q) &&
    /\b(?:assets?|portraits?|sprites?|artwork|concept art|art options|pictures?|images?|art)\b/.test(
      q,
    ) &&
    !/\bart (?:style|direction|pipeline|tools?|skills?)\b/.test(q)
  )
    return { kind: "assets" } as const;
  if (
    /\b(?:show|see|compare|review|pick|choose|what|which|where|how|explain|why|preview|try|tune|adjust|test|let me|play|make|give|draw|sketch|design|suggest)\b/.test(
      q,
    )
  ) {
    const concept =
      concepts.find((name) => q.includes(name.replaceAll("-", " ")) || q.includes(name)) ??
      (/\bhit stop\b/.test(q) ? "hitstop" : undefined);
    if (
      concept &&
      /\b(?:explain|what|difference|show|see|example|mean|demonstrate|preview|how)\b/.test(q)
    )
      return { kind: "explain", concept } as const;
    if (/\b(?:skill tree|upgrade paths?|progression|upgrades?)\b/.test(q)) {
      const tree = progression(answer);
      if (tree) return { kind: "progression", ...tree } as const;
    }
    if (
      /\b(?:compare|side by side|side-by-side|what changed|which|play both|switch between)\b/.test(
        q,
      ) &&
      /\b(?:takes?|versions?|builds?|v\d+)\b/.test(q)
    )
      return { kind: "versions" } as const;
    if (
      /\b(?:tune|adjust|try|sliders?|feel better)\b/.test(q) &&
      /\b(?:game feel|combat|difficulty|speed|sliders?|jump|wave delay|timing|hitstop|knockback)\b/.test(
        q,
      )
    )
      return { kind: "tune" } as const;
  }
  return;
}
