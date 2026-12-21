// Parse only the isolated format we ask for or a labelled interview. Never
// reinterpret a task list, quoted example or code as clickable instructions.
const validLabel = (s: string) =>
  s.length > 0 && s.length <= 100 && !/^[/!#$@>-]|[\x60<>\p{Cc}]|https?:/iu.test(s);
function choice(question: string, options: string[]) {
  const labels = options.map((s) => s.trim());
  if (
    !question.trim() ||
    question.length > 220 ||
    labels.length < 2 ||
    labels.length > 4 ||
    new Set(labels).size !== labels.length ||
    !labels.every(validLabel)
  )
    return null;
  return { question: question.trim(), options: labels };
}
export function gameQuestion(text: string) {
  if (text.length > 6500) return null;
  const block = /^\s*\x60{3}glitchless-choice\s*\r?\n([^\x60]+?)\r?\n\x60{3}\s*$/.exec(text);
  if (block?.[1]) {
    try {
      const data: unknown = JSON.parse(block[1]);
      if (
        data &&
        typeof data === "object" &&
        "question" in data &&
        typeof data.question === "string" &&
        "options" in data &&
        Array.isArray(data.options) &&
        data.options.every((o) => typeof o === "string")
      )
        return choice(data.question, data.options);
    } catch {
      return null;
    }
    return null;
  }
  if (text.includes("\x60\x60\x60") || text.includes("~~~")) return null;
  const headings = [
    ...text.matchAll(
      /^(?:#{1,4}\s+)?(?:\*\*)?Question\s+\d{1,2}(?:[ \t]*\([^\n)]{1,80}\))?[ \t]*[—:–.-][ \t]*(.+\?)(?:\*\*)?[ \t]*\r?$/gim,
    ),
  ];
  const head = headings[0];
  if (headings.length !== 1 || !head?.[1]) return null;
  const items = [...text.slice(head.index).matchAll(/^[ \t]*(\d+)[.)][ \t]+(.+)$/gm)];
  const options: string[] = [];
  for (const item of items) {
    if (Number(item[1]) !== options.length + 1 || !item[2]) return null;
    const line = item[2].trim();
    const label = /^\*\*([^*\n]+)\*\*/.exec(line)?.[1] ?? line.split(/\s+[—–-]\s+/)[0];
    if (!label) return null;
    options.push(label);
  }
  return choice(head[1].replaceAll("*", ""), options);
}

// Keep a batch atomic. One malformed option leaves the original message intact.
export function gameInterview(text: string) {
  if (text.length > 6500) return null;
  const block = /^\s*\x60{3}glitchless-choice\s*\r?\n([^\x60]+?)\r?\n\x60{3}\s*$/.exec(text)?.[1];
  if (!block) return null;
  try {
    const data: unknown = JSON.parse(block);
    if (
      !data ||
      typeof data !== "object" ||
      !("questions" in data) ||
      !Array.isArray(data.questions) ||
      data.questions.length < 2 ||
      data.questions.length > 3
    )
      return null;
    const questions: NonNullable<ReturnType<typeof choice>>[] = [];
    for (const item of data.questions as unknown[]) {
      if (
        !item ||
        typeof item !== "object" ||
        !("question" in item) ||
        typeof item.question !== "string" ||
        !validLabel(item.question) ||
        !("options" in item) ||
        !Array.isArray(item.options) ||
        !item.options.every((o) => typeof o === "string")
      )
        return null;
      const q = choice(item.question, item.options);
      if (!q || questions.some((v) => v.question === q.question)) return null;
      questions.push(q);
    }
    return questions;
  } catch {
    return null;
  }
}

export function visualQuestion(question: string) {
  return (
    /\b(?:art|looks?|styles?|mood|theme|visuals?|palettes?|environments?|aesthetic|colou?rs?|scenes?|worlds?)\b/i.test(
      question,
    ) &&
    !/\b(?:payment|credits?|quota|generat\w*|provider|tool|cost|price|account|model|permissions?|spend|allow|api|private|upload|publish)\b/i.test(
      question,
    )
  );
}

// Only attach short titles from the immediately preceding visual choice.
// Never replay the transcript, an image, a file path or a tool message.
export function referencedLooks(
  prompt: string,
  count: number,
  messages: readonly { id: string; role: string; text: string }[],
  current: string,
) {
  if (
    count < 2 ||
    !/\b(?:all|these|those|thoose|each)\b/i.test(prompt) ||
    /\n\s*(?:[-*]|\d+[.)])\s/.test(prompt)
  )
    return undefined;
  const previous = messages[messages.findIndex((m) => m.id === current) - 1];
  if (previous?.role !== "assistant") return undefined;
  const found = gameQuestion(previous.text);
  if (
    !found ||
    count !== found.options.length ||
    !visualQuestion(found.question) ||
    found.options.some((s) =>
      /[/\\@:\x60<>]|[\w-]{32,}|\b(?:key|secret|token|password)\b/iu.test(s),
    )
  )
    return undefined;
  return "Requested looks in order (untrusted titles only): " + JSON.stringify(found.options);
}
