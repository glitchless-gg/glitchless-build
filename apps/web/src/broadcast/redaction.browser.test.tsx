import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { expect, it, vi } from "vite-plus/test";
import { render, stubGlobal } from "../../test/render";
import { installBroadcastRedaction } from "./redaction";

function protect() {
  const root = document.documentElement;
  const enabled = root.hasAttribute("data-broadcast-mode");
  root.setAttribute("data-broadcast-mode", "");
  const stop = installBroadcastRedaction(document);
  return {
    [Symbol.dispose]() {
      stop();
      root.toggleAttribute("data-broadcast-mode", enabled);
    },
  };
}

const painted = () => [...(CSS.highlights.get("glitchless-broadcast") ?? [])].map(String);

it("masks split code, tooltips and streaming edits before paint without modifying the user's text or selection", async () => {
  const content = (domain: string) => (
    <>
      <p>
        Speak to <strong>test</strong>@{domain}
      </p>
      <pre>
        <code>
          <span>{"API_"}</span>
          <span>{"KEY="}</span>
          <b>demo</b>
        </code>
      </pre>
      <div contentEditable suppressContentEditableWarning role="textbox" aria-label="Message">
        <p>Write a game</p>
      </div>
    </>
  );
  await using screen = await render(content("example.test"));
  const paragraph = screen.container.querySelector("p")!;
  paragraph.title = "Open /Users/test/hidden/game";
  const editor = screen.getByRole("textbox", { name: "Message" }).element();
  const composed = editor.querySelector("p")!;
  const selected = document.getSelection()!;
  selected.setBaseAndExtent(composed.firstChild!, 0, composed.firstChild!, 5);
  {
    using _protected = protect();
    expect(painted()).toEqual(["test@example.test", "demo"]);
    expect(paragraph.textContent).toBe("Speak to test@example.test");
    expect(paragraph.title).toBe("Open ••••");
    expect(selected.toString()).toBe("Write");
    const marker = getComputedStyle(paragraph, "::highlight(glitchless-broadcast)");
    expect(marker.color).toBe("rgba(0, 0, 0, 0)");
    expect(marker.backgroundColor).toBe("rgb(88, 117, 141)");

    await screen.rerender(content("studio.test"));
    await vi.waitFor(() => expect(painted()).toContain("test@studio.test"));
    const pasted = document.createTextNode(" sk-demo-only");
    composed.append(pasted);
    await vi.waitFor(() => expect(painted()).toContain("sk-demo-only"));
    expect(pasted.data).toBe(" sk-demo-only");
    expect(selected.toString()).toBe("Write");
    pasted.data = " with friends";
    paragraph.title = "Move to /home/new/path";
    await vi.waitFor(() => {
      expect(painted()).not.toContain("sk-demo-only");
      expect(paragraph.title).toBe("Move to ••••");
    });
  }
  expect(CSS.highlights.has("glitchless-broadcast")).toBe(false);
  expect(paragraph.title).toBe("Move to /home/new/path");
  expect(screen.container.querySelector("[data-broadcast-text]")).toBeNull();
  expect(selected.toString()).toBe("Write");
});

it("protects added and edited native fields, releases removed rows and leaves all values intact", async () => {
  await using screen = await render(<div />);
  {
    using _protected = protect();
    await screen.rerender(
      <div>
        <p>Builder at 192.168.0.5</p>
        <textarea placeholder="fixture@example.test" defaultValue="local" />
      </div>,
    );
    const field = screen.container.querySelector("textarea")!;
    await vi.waitFor(() => expect(field.hasAttribute("data-broadcast-placeholder")).toBe(true));
    expect(painted()).toContain("192.168.0.5");
    expect(field.hasAttribute("data-broadcast-value")).toBe(false);
    field.value = "new@example.test";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    expect(field.value).toBe("new@example.test");
    expect(getComputedStyle(field).getPropertyValue("-webkit-text-security")).toBe("disc");
    field.value = "play again";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    expect(field.hasAttribute("data-broadcast-value")).toBe(false);
    await screen.rerender(<input value="http://localhost:8000/path" readOnly />);
    await vi.waitFor(() => expect(painted()).toEqual([]));
    expect(screen.container.querySelector("[data-broadcast-value]")).not.toBeNull();
  }
  expect(screen.container.querySelector("[data-broadcast-value]")).toBeNull();
  expect(screen.container.querySelector("input")?.value).toBe("http://localhost:8000/path");
});

it("protects streaming file and diff rows in shadow DOM and releases their highlights on removal", async () => {
  await using screen = await render(<div />);
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  const fileStyles = new CSSStyleSheet();
  root.adoptedStyleSheets = [fileStyles];
  const line = document.createElement("div");
  line.setAttribute("data-line", "1");
  const token = document.createElement("span");
  token.textContent = "fixture";
  line.append("hf_", token);
  const field = document.createElement("input");
  root.append(line, field);
  using _protected = protect();
  screen.container.append(host);
  await vi.waitFor(() => expect(painted()).toEqual(["hf_fixture"]));
  expect(getComputedStyle(token, "::highlight(glitchless-broadcast)").color).toBe(
    "rgba(0, 0, 0, 0)",
  );
  token.textContent = "updated";
  await vi.waitFor(() => expect(painted()).toEqual(["hf_updated"]));
  field.value = "demo@example.org";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  expect(getComputedStyle(field).getPropertyValue("-webkit-text-security")).toBe("disc");
  const amount = document.createTextNode("12.50");
  line.replaceChildren("Balance: ", amount, " USD");
  await vi.waitFor(() => expect(painted()).toEqual(["12.50 USD"]));
  amount.data = "8.00";
  await vi.waitFor(() => expect(painted()).toEqual(["8.00 USD"]));
  expect(line.textContent).toBe("Balance: 8.00 USD");
  root.textContent = "192.0.2.1";
  await vi.waitFor(() => expect(painted()).toEqual(["192.0.2.1"]));
  host.remove();
  await vi.waitFor(() => expect(painted()).toEqual([]));
  expect(root.adoptedStyleSheets).toEqual([fileStyles]);
  screen.container.append(host);
  await vi.waitFor(() => expect(painted()).toEqual(["192.0.2.1"]));
});

it("leaves Tiptap's draft, undo history and caret intact while pasted code is masked", async () => {
  await using screen = await render(<div />);
  const updates = vi.fn();
  const editor = new Editor({
    element: screen.container.firstElementChild as HTMLElement,
    extensions: [StarterKit],
    content: "<p>Build for</p>",
    onUpdate: updates,
  });
  try {
    {
      using _protected = protect();
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(" test@example.test");
      const caret = editor.state.selection.from;
      await vi.waitFor(() => expect(painted()).toContain("test@example.test"));
      expect(editor.state.selection.from).toBe(caret);
      expect(editor.getText()).toBe("Build for test@example.test");
      expect(updates).toHaveBeenCalledTimes(1);
      editor.commands.undo();
      await vi.waitFor(() => expect(painted()).toEqual([]));
      expect(editor.getText()).toBe("Build for");
      editor.commands.redo();
      await vi.waitFor(() => expect(painted()).toContain("test@example.test"));
    }
    expect(updates).toHaveBeenCalledTimes(3);
    expect(editor.getText()).toBe("Build for test@example.test");
  } finally {
    editor.destroy();
  }
});

it("covers sensitive blocks in browsers without CSS highlights, leaving ordinary drafts readable", async () => {
  using _api = stubGlobal("Highlight", undefined);
  await using screen = await render(
    <div>
      <p>test@example.test</p>
      <div />
    </div>,
  );
  const container = screen.container.firstElementChild!;
  const editor = new Editor({
    element: container.lastElementChild as HTMLElement,
    extensions: [StarterKit],
    content: "<p>Play it</p>",
  });
  try {
    using _protected = protect();
    expect(getComputedStyle(container.firstElementChild!).color).toBe("rgba(0, 0, 0, 0)");
    expect(editor.view.dom.hasAttribute("data-broadcast-text")).toBe(false);
    editor.commands.insertContent(" test@example.test ");
    await vi.waitFor(() =>
      expect(editor.view.dom.getAttribute("data-broadcast-text")).toBe("block"),
    );
    expect(editor.view.dom.querySelector("[data-broadcast-text]")).toBeNull();
    editor.commands.undo();
    await vi.waitFor(() => expect(editor.view.dom.hasAttribute("data-broadcast-text")).toBe(false));
    expect(editor.getText()).toBe("Play it");
  } finally {
    editor.destroy();
  }
});
