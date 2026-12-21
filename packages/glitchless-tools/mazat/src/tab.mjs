// Vite attaches this module body to the pinned editor. Use its own document, history
// and worker. No window globals, project paths or user files are exposed to WebMCP.
import { revise, visible } from "./glitchless-changes.mjs";
{
  const link = new URLSearchParams(location.hash.slice(1)).get("link");
  if (link) window.history.replaceState(null, "", location.pathname);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "glass";
  button.style.cssText =
    "position:absolute;right:12px;bottom:12px;z-index:8;min-height:32px;padding:6px 12px;border-radius:18px;font-size:12px;box-shadow:0 2px 14px #0002;";
  const placement = new ResizeObserver(([entry]) => {
    const small = entry.contentRect.width < 500;
    button.style.top = small ? "52px" : "auto";
    button.style.bottom = small ? "auto" : "12px";
  });
  placement.observe($("stage"));
  $("stage").append(button);
  const context = document.modelContext ?? navigator.modelContext;
  const revision = { type: "integer", minimum: 1 };
  const tool = (name, description, properties = {}) => ({
    name: "mazat_" + name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  });
  const tools = [
    tool(
      "inspect",
      "Inspect the active Mazat character and current revision. Texture and source bytes stay private.",
    ),
    tool(
      "update",
      "Apply one undoable appearance change at the inspected revision. Use exact Mazat fields. Wear and locks replace their whole slot map.",
      { revision, patch: { type: "object", additionalProperties: true } },
    ),
    tool("undo", "Undo one character edit at the inspected revision.", { revision }),
    tool("redo", "Redo one character edit at the inspected revision.", { revision }),
    tool("view", "Frame the character in the editor.", {
      revision,
      frame: { type: "string", enum: ["full", "torso", "face"] },
    }),
    tool("export", "Download one current VRM or editable project when requested by the creator.", {
      revision,
      format: { type: "string", enum: ["vrm", "project"] },
    }),
  ];
  let current,
    last,
    number = 0,
    busy = false,
    inspection = 0;
  function version() {
    if (last !== recipe) {
      last = recipe;
      number++;
    }
    return number;
  }
  function display() {
    button.textContent = current ? "Disconnect agent" : "Allow agent edits";
    button.title = current
      ? "Stop control of this character"
      : "Allow edits, undo and export for this tab until disconnected";
    button.setAttribute("aria-pressed", String(!!current));
    button.style.background = current ? "#186653" : "#222637ed";
    button.style.color = "white";
  }
  function stop() {
    if (current && link) void post("stop", {}).catch(() => {});
    current?.abort();
    current = undefined;
    inspection = 0;
    display();
  }
  function guard(signal) {
    signal.throwIfAborted();
    if (
      !current ||
      current.signal !== signal ||
      session !== current.project ||
      !recipe ||
      $("workspace").hidden
    )
      throw Error("The active project changed. Reconnect the intended character.");
  }
  async function execute(method, args, signal, local = false) {
    guard(signal);
    if (busy || !output || !loaded || modal.open)
      throw Error("Wait for the active edit to finish and close dialogs.");
    if (method !== "inspect" && (args.revision !== version() || inspection !== version()))
      throw Error("The character changed. Inspect the current revision first.");
    busy = true;
    try {
      if (method === "update" || method === "undo" || method === "redo") {
        if (method === "update") {
          const next = normalizeHair(normalizeOutfit(revise(recipe, args.patch)));
          validate(next, lib);
          change((p) => Object.assign(p, next));
          $("name").value = recipe.name;
          viewer.shade(shadingFor(recipe));
        } else {
          if (!(method === "undo" ? undo : redo).length)
            throw Error("No more history in that direction.");
          history(method === "undo" ? -1 : 1);
        }
        const ticket = sequence,
          expected = recipe,
          start = Date.now();
        while (!output) {
          guard(signal);
          if (ticket !== sequence || expected !== recipe)
            throw Error("The edit was rejected or superseded. Inspect again.");
          if (Date.now() - start > 40000)
            throw Error("The editor is still compiling. Inspect before retrying.");
          await new Promise((resolve) => setTimeout(resolve, 60));
        }
        if (expected !== recipe || ticket !== sequence)
          throw Error("The character changed during the edit. Inspect again.");
      } else if (method === "view") {
        if (!["face", "torso", "full"].includes(args.frame))
          throw Error("Choose full, torso or face.");
        viewer.cameraView(args.frame, true);
      } else if (method === "export") {
        if (!["vrm", "project"].includes(args.format)) throw Error("Choose vrm or project.");
        $(args.format === "vrm" ? "export" : "save").click();
      } else if (method === "snapshot" && local) return { project: recipe };
      else if (method === "portrait" && local)
        return { image: { mimeType: "image/png", data: viewer.portrait(true).split(",")[1] } };
      else if (method !== "inspect") throw Error("Unknown character action.");
      guard(signal);
      inspection = version();
      return {
        revision: inspection,
        character: visible(recipe),
        undo: undo.length,
        redo: redo.length,
        webmcp: !!current.registered,
      };
    } finally {
      busy = false;
    }
  }
  async function post(route, data, signal) {
    const res = await fetch("/agent/" + route, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Editor-Link": link },
      body: JSON.stringify(data),
      signal,
    });
    if (!res.ok) throw Error("The local Mazat session ended.");
    return res.json();
  }
  async function listen(signal) {
    while (!signal.aborted) {
      const command = await post("next", {}, signal);
      if (!command.id) continue;
      let response;
      try {
        response = { result: await execute(command.method, command.input, signal, true) };
      } catch (e) {
        response = { error: e.message };
      }
      await post("reply", { id: command.id, ...response }, signal);
    }
  }
  button.onclick = async () => {
    if (current) {
      stop();
      return;
    }
    if (!loaded || !output) return notify("Wait for the character to finish loading.");
    const control = (current = new AbortController());
    control.project = session;
    const { signal } = control;
    display();
    if (context?.registerTool) {
      try {
        for (const spec of tools)
          await context.registerTool(
            { ...spec, execute: (args) => execute(spec.name.slice(6), args ?? {}, signal) },
            { signal },
          );
        control.registered = true;
      } catch {
        if (!link) {
          stop();
          return notify("Could not register browser tools. Use the local Build connection.");
        }
      }
    }
    if (signal.aborted) return;
    if (!link && !control.registered) {
      stop();
      return notify("Use a WebMCP browser or the link from the local agent.");
    }
    if (link)
      listen(signal).catch(() => {
        if (!signal.aborted) {
          stop();
          notify("The local agent disconnected.");
        }
      });
    notify(
      control.registered
        ? "Agent edits and WebMCP enabled for this character."
        : "Local agent edits enabled for this character.",
    );
  };
  window.addEventListener("pagehide", stop);
  new MutationObserver(() => {
    if (current && ($("workspace").hidden || session !== current.project)) stop();
  }).observe($("workspace"), { attributes: true });
  display();
  if (link) loadLinked().catch((e) => notify(e.message));
  async function loadLinked() {
    const { project, reference } = await post("open", {});
    if (reference) {
      const panel = document.createElement("details");
      panel.style.cssText =
        "position:absolute;left:12px;top:52px;z-index:7;border-radius:12px;background:#222637ed;color:white;padding:8px 10px;font-size:12px;max-width:30%";
      const label = document.createElement("summary");
      label.textContent = "Reference";
      label.style.cursor = "pointer";
      const img = document.createElement("img");
      img.alt = "Local visual reference";
      img.style.cssText =
        "display:block;margin-top:6px;max-width:100%;max-height:38vh;border-radius:6px";
      img.src = "data:" + reference.mimeType + ";base64," + reference.data;
      panel.append(label, img);
      $("stage").append(panel);
    }
    if (!project) return;
    const start = Date.now();
    while (!lib && Date.now() - start < 20000)
      await new Promise((resolve) => setTimeout(resolve, 40));
    if (!recipe && !modal.open) openProject(project);
  }
}
