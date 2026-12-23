import { THREAD_FIND_BLOCK_TAGS } from "@t3tools/shared/threadFindBlockTags";
import { privateSpans, redactBroadcastText } from "./broadcastText";
import redactionCss from "./redaction.css?inline";

export { redactBroadcastText };

const highlightName = "glitchless-broadcast";
const excluded = new Set(["script", "style", "template", "noscript", "head"]);
const blocks = new Set([
  ...THREAD_FIND_BLOCK_TAGS,
  "body",
  "button",
  "input",
  "textarea",
  "select",
]);
const blockSelector = [...blocks].join(",");
type Block = Element | ShadowRoot;

function marker(block: Block) {
  return "localName" in block ? block : block.host;
}

function field(el: Element, labels: readonly string[]) {
  if (el.localName !== "input" && el.localName !== "textarea") return;
  const input = el as HTMLInputElement | HTMLTextAreaElement;
  input.toggleAttribute(
    "data-broadcast-value",
    !!input.value &&
      (input.matches(
        '[type="password"],[type="email"],[autocomplete~="username"],[autocomplete~="one-time-code"],[data-1p-ignore]',
      ) ||
        privateSpans(input.value, labels).length !== 0),
  );
  input.toggleAttribute(
    "data-broadcast-placeholder",
    privateSpans(input.placeholder, labels).length !== 0,
  );
}

// Concatenate inline text, including adjacent syntax tokens. Keep original node offsets for
// painting without editing the chat, the clipboard, or a rich-text editor's document.
function scanBlock(block: Block, mask: Highlight | undefined, labels: readonly string[]) {
  const ranges: Range[] = [];
  let sensitive = false;
  let text = "";
  const parts: { node: Node; start: number; end: number }[] = [];
  const flush = () => {
    if (!text) return;
    let i = 0;
    for (const span of privateSpans(text, labels, parts.length > 1 ? parts : [])) {
      sensitive = true;
      if (!mask) break;
      while (parts[i]!.end <= span.start) i++;
      const first = parts[i]!;
      while (parts[i]!.end < span.end) i++;
      const last = parts[i]!;
      const range = block.ownerDocument.createRange();
      range.setStart(first.node, span.start - first.start);
      range.setEnd(last.node, span.end - last.start);
      mask.add(range);
      ranges.push(range);
    }
    text = "";
    parts.length = 0;
  };
  const walk = (parent: Block) => {
    for (const node of parent.childNodes) {
      if (node.nodeType === 3 && node.nodeValue) {
        const start = text.length;
        text += node.nodeValue;
        parts.push({ node, start, end: text.length });
      } else if (node.nodeType === 1) {
        const element = node as Element;
        if (blocks.has(element.localName)) flush();
        else if (!excluded.has(element.localName)) walk(element);
      }
    }
  };
  walk(block);
  flush();
  return sensitive ? ranges : null;
}

export function installBroadcastRedaction(
  doc: Document,
  labels: readonly string[] = [],
): () => void {
  const view = doc.defaultView;
  if (!view) return () => {};
  const Observer = view.MutationObserver;
  const mask = view.CSS?.highlights && view.Highlight ? new view.Highlight() : undefined;
  if (mask) {
    // Find and read-aloud must never repaint a secret above this one.
    mask.priority = 0x7fffffff;
    view.CSS.highlights.set(highlightName, mask);
  }
  // A pop-out and its file previews need a sheet created by their own document.
  const sheet = new view.CSSStyleSheet();
  sheet.replaceSync(redactionCss);
  const observers = new Map<Document | ShadowRoot, MutationObserver>();
  const marked = new Map<Block, Range[]>();
  const titles = new Map<Element, { original: string; safe: string }>();
  const dirty = new Set<Block>();

  function connected(node: Node) {
    return node.isConnected && node.ownerDocument === doc;
  }

  function title(el: Element) {
    const original = el.getAttribute("title");
    if (original === titles.get(el)?.safe) return;
    titles.delete(el);
    if (!original) return;
    const safe = redactBroadcastText(original, labels);
    if (safe === original) return;
    titles.set(el, { original, safe });
    el.setAttribute("title", safe);
  }
  function restoreTitle(el: Element) {
    const entry = titles.get(el);
    if (entry && el.getAttribute("title") === entry.safe) el.setAttribute("title", entry.original);
    titles.delete(el);
  }
  function inspect(el: Element) {
    if (excluded.has(el.localName)) return;
    if (el.hasAttribute("title")) title(el);
    if (el.localName === "input" || el.localName === "textarea") {
      field(el, labels);
      return;
    }
    if (blocks.has(el.localName)) dirty.add(el);
    if (el.shadowRoot && !observers.has(el.shadowRoot)) observe(el.shadowRoot);
    for (const child of el.children) inspect(child);
  }
  function clear(block: Block) {
    for (const range of marked.get(block) ?? []) mask?.delete(range);
    marked.delete(block);
    marker(block).removeAttribute("data-broadcast-text");
  }
  function paint() {
    for (const block of dirty) {
      if (!connected(block)) continue;
      const owner = marker(block);
      if (owner.localName === "textarea" || owner.localName === "input") {
        field(owner, labels);
        continue;
      }
      // ProseMirror restores attributes on each child it owns. Never write into its draft.
      // On older browsers, mask a sensitive editor at its root like a native text field.
      const editor = "localName" in block ? block.closest("[contenteditable]") : null;
      if (!mask && editor && editor !== block) {
        dirty.add(editor);
        continue;
      }
      const ranges =
        !mask && editor
          ? privateSpans(editor.textContent, labels).length
            ? []
            : null
          : scanBlock(block, mask, labels);
      if (!ranges) {
        if (marked.has(block)) clear(block);
        continue;
      }
      for (const range of marked.get(block) ?? []) mask?.delete(range);
      marked.set(block, ranges);
      if (mask && editor) continue;
      const kind = mask ? "ranges" : "block";
      if (owner.getAttribute("data-broadcast-text") !== kind)
        owner.setAttribute("data-broadcast-text", kind);
    }
    dirty.clear();
  }

  // Flush each mutation batch before paint. Streaming one word only rescans its containing
  // block, never the full transcript. Native input values are properties, not text nodes.
  function onChanges(records: MutationRecord[], root: Document | ShadowRoot) {
    let removed = false;
    for (const record of records) {
      removed ||= record.removedNodes.length > 0;
      if (!connected(record.target)) continue;
      const el =
        record.target.nodeType === 1 ? (record.target as Element) : record.target.parentElement;
      if (el && record.type === "attributes") {
        if (record.attributeName === "title") title(el);
        else field(el, labels);
        continue;
      }
      for (const child of record.addedNodes)
        if (child.nodeType === 1 && connected(child)) inspect(child as Element);
      const block = el?.closest(blockSelector);
      if (block) dirty.add(block);
      else if ("host" in root) dirty.add(root);
    }
    if (removed) {
      for (const block of marked.keys()) if (!connected(block)) clear(block);
      for (const el of titles.keys()) if (!connected(el)) restoreTitle(el);
      for (const scope of observers.keys())
        if (scope !== doc && !connected(scope)) disconnect(scope);
    }
    paint();
  }
  const onInput = (event: Event) => {
    if (event.target && (event.target as Node).nodeType === 1)
      field(event.target as Element, labels);
  };

  function observe(root: Document | ShadowRoot) {
    const observer = new Observer((records) => onChanges(records, root));
    observers.set(root, observer);
    root.adoptedStyleSheets.push(sheet);
    if ("host" in root) {
      dirty.add(root);
      for (const child of root.children) inspect(child);
    } else if (root.body) inspect(root.body);
    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributeFilter: ["title", "type", "value", "placeholder", "autocomplete"],
    });
    root.addEventListener("input", onInput, true);
    root.addEventListener("change", onInput, true);
    root.addEventListener("focusin", onInput, true);
    // React blur handlers can restore a value without firing an input event.
    root.addEventListener("focusout", onInput);
  }
  function disconnect(root: Document | ShadowRoot) {
    observers.get(root)?.disconnect();
    observers.delete(root);
    root.adoptedStyleSheets = root.adoptedStyleSheets.filter((value) => value !== sheet);
    root.removeEventListener("input", onInput, true);
    root.removeEventListener("change", onInput, true);
    root.removeEventListener("focusin", onInput, true);
    root.removeEventListener("focusout", onInput);
    for (const el of root.querySelectorAll("[data-broadcast-value],[data-broadcast-placeholder]")) {
      el.removeAttribute("data-broadcast-value");
      el.removeAttribute("data-broadcast-placeholder");
    }
  }
  observe(doc);
  paint();
  return () => {
    for (const root of observers.keys()) disconnect(root);
    if (mask) view.CSS.highlights.delete(highlightName);
    for (const block of marked.keys()) clear(block);
    for (const el of titles.keys()) restoreTitle(el);
  };
}
