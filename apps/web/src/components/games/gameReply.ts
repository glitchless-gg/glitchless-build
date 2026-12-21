import { requestsLocalPlaytest } from "@t3tools/shared/gameSkills";
import { prefersPlainGameReply, requestsCrewStatus } from "@t3tools/shared/glitchlessCrew";

const concepts = ["ambient-occlusion", "bloom", "hitstop", "screen-shake", "coyote-time"] as const;
export type GameConcept = (typeof concepts)[number];
type LivePanel = "playtest" | "tune" | "versions" | "assets" | "crew";
export type ReplyPanel =
  | { kind: LivePanel }
  | { kind: "explain"; concept: GameConcept }
  | { kind: "progression"; paths: string[][] };

function topic(target: string): ReplyPanel | undefined {
  switch (target) {
    case "playtest":
    case "tune":
    case "versions":
    case "assets":
    case "crew":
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

// A short, standalone Markdown footer works across text-only providers. Never
// interpret examples, code, or model-provided action arguments as controls.
export function parseGameReply(message: string, streaming = false) {
  if (!message.includes("](glitchy:") || message.length > 65536) return;
  const trimmed = message.trimEnd();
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
  if (/^ *(?:\x60{3,}|~{3,})/m.test(prose) || prose.includes("](glitchy:")) return;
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

// Even models that skip the footer can answer direct creator requests. Hints
// only affect presentation on the client. They never trigger an agent or tool.
export function inferGameReply(question: string, answer: string) {
  if (
    !question ||
    question.length > 420 ||
    answer.length > 65536 ||
    !answer.trim() ||
    /^\s*(?:\x60{3}|~{3})/.test(answer) ||
    prefersPlainGameReply(question)
  )
    return;
  const q = question.trim().toLowerCase();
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
