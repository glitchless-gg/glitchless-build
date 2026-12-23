import * as NodeWS from "@effect/platform-node/NodeWS";
import {
  DevinCloudRequest,
  type DevinCloudError,
  type DevinCloudEvent,
  DevinSessionId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

type Auth = Pick<Extract<DevinCloudRequest, { type: "connect" }>, "orgId" | "token">;
type Result = { ok: true } | { ok: false; error: DevinCloudError };
type Connect = (url: string, options: NodeWS.ClientOptions) => NodeWS.WebSocket;
type JsonObject = Record<string, unknown>;
export type DevinAcpEvent = DevinCloudEvent;

const isRequest = Schema.is(DevinCloudRequest);
const isSession = Schema.is(DevinSessionId);
const failure = (error: DevinCloudError) => ({ ok: false, error }) as const;
const object = (value: unknown): value is JsonObject =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function schedule(ms: number, run: () => void, repeat = false) {
  const tick = Effect.sleep(ms).pipe(Effect.andThen(Effect.sync(run)));
  const fiber = Effect.runFork(repeat ? Effect.forever(tick) : tick);
  return () => fiber.interruptUnsafe();
}

// This connection can only reattach to a session checked by the desktop's organization-scoped
// REST client. It never allocates a machine or grants a remote agent access to the local computer.
export function makeDevinAcp(
  onEvent: (event: DevinAcpEvent) => void,
  connect: Connect = (url, options) => new NodeWS.WebSocket(url, options),
) {
  const links = new Map<string, ReturnType<typeof createLink>>();
  function attach(auth: Auth, sessionId: string) {
    if (!isSession(sessionId) || !isRequest({ ...auth, type: "connect" })) return;
    const current = links.get(sessionId);
    if (current) {
      if (current.auth.orgId !== auth.orgId || current.auth.token !== auth.token) return;
      current.retain();
      return current;
    }
    const link = createLink(auth, sessionId, connect, onEvent, () => links.delete(sessionId));
    links.set(sessionId, link);
    link.open();
    return link;
  }
  return {
    watch(auth: Auth, sessionId: string) {
      attach(auth, sessionId);
    },
    async send(auth: Auth, sessionId: string, prompt: string): Promise<Result> {
      if (!prompt.trim() || prompt.length > 65_536) return failure("invalid");
      return attach(auth, sessionId)?.send(prompt) ?? failure("denied");
    },
    unwatch(sessionId: string, immediately = false) {
      links.get(sessionId)?.close(immediately);
    },
    close() {
      for (const link of links.values()) link.close(true);
    },
  };
}

function createLink(
  auth: Auth,
  sessionId: string,
  connect: Connect,
  onEvent: (event: DevinAcpEvent) => void,
  remove: () => void,
) {
  let current: NodeWS.WebSocket | undefined;
  let ready = Promise.withResolvers<Result>();
  let attempts = 0;
  let retry: ReturnType<typeof schedule> | undefined;
  let deadline: ReturnType<typeof schedule> | undefined;
  let heartbeat: ReturnType<typeof schedule> | undefined;
  let batch: ReturnType<typeof schedule> | undefined;
  let prompt: { id: number; write: PromiseWithResolvers<Result> } | undefined;
  let nextId = 3;
  let text = "";
  let active = false;
  let closeOnAck = false;
  const chunked = new Set<string>();
  let lastMessage: string | undefined;

  function flush() {
    batch?.();
    batch = undefined;
    if (text) {
      const content = text;
      text = "";
      onEvent({ sessionId, type: "text", text: content });
    }
  }
  function emit(type: DevinAcpEvent["type"], value?: string) {
    flush();
    onEvent({ sessionId, type, ...(value && { text: value }) });
  }
  function append(content: unknown, messageId: unknown) {
    if (!object(content) || content.type !== "text" || typeof content.text !== "string") return;
    if (typeof messageId === "string") {
      if (lastMessage && lastMessage !== messageId) text += "\n\n";
      lastMessage = messageId;
    }
    text = (text + content.text).replaceAll(auth.token, "••••");
    while (text.length >= 4096) {
      onEvent({ sessionId, type: "text", text: text.slice(0, 4096) });
      text = text.slice(4096);
    }
    batch ??= schedule(80, flush);
  }
  function update(item: JsonObject) {
    switch (item.sessionUpdate) {
      case "state_update":
        if (item.state === "running" || item.state === "requires_action") {
          active = true;
          emit(item.state === "running" ? "working" : "waiting");
        } else if (item.state === "idle" && active) {
          // The initial idle snapshot on resume does not signal completion.
          active = false;
          chunked.clear();
          emit(item.stopReason && item.stopReason !== "end_turn" ? "failed" : "finished");
        }
        break;
      case "agent_message_chunk":
        if (typeof item.messageId === "string") chunked.add(item.messageId);
        append(item.content, item.messageId);
        break;
      case "agent_message":
        if (typeof item.messageId === "string" && chunked.has(item.messageId)) return;
        if (Array.isArray(item.content))
          item.content.forEach((content) => append(content, item.messageId));
        break;
      case "tool_call_update": {
        const title = item.title ?? item.name;
        if (typeof title === "string" && title.trim())
          emit("tool", title.replaceAll(auth.token, "••••").slice(0, 256));
        break;
      }
    }
  }

  // Replay only initialization and session/resume. A disconnected prompt may already be running.
  function drop(error: DevinCloudError, reconnect: boolean, silent = false) {
    const socket = current;
    current = undefined;
    deadline?.();
    retry?.();
    heartbeat?.();
    flush();
    socket?.terminate();
    ready.resolve(failure(error));
    if (prompt) {
      prompt.write.resolve(failure("delivery"));
      prompt = undefined;
      remove();
      if (!silent) {
        emit("uncertain");
        emit("offline");
      }
    } else if (reconnect && attempts < 4) {
      ready = Promise.withResolvers<Result>();
      retry = schedule(1000 * 2 ** attempts++, open);
      emit("connecting");
    } else {
      remove();
      if (!silent) emit("offline");
    }
  }

  function open() {
    if (!attempts) emit("connecting");
    let socket: NodeWS.WebSocket;
    try {
      socket = connect("wss://api.devin.ai/acp/live", {
        headers: { Authorization: `Bearer ${auth.token}` },
        followRedirects: false,
        perMessageDeflate: false,
        handshakeTimeout: 10_000,
        maxPayload: 2 * 1024 * 1024,
      });
    } catch {
      drop("unavailable", false);
      return;
    }
    current = socket;
    let phase: "init" | "resume" | "live" = "init";
    let alive = true;
    const early: JsonObject[] = [];
    const lost = () => {
      if (current === socket) drop("unavailable", true);
    };
    deadline = schedule(15_000, lost);
    socket.once("unexpected-response", (_, response) => {
      response.destroy();
      if (current !== socket) return;
      const status = response.statusCode ?? 0;
      if (status === 401 || status === 403) drop(status === 401 ? "auth" : "denied", false);
      else drop("unavailable", status >= 500);
    });
    socket.on("error", lost);
    socket.once("close", (code) => {
      if (current !== socket) return;
      if (code === 1008 || code === 4401 || code === 4403) drop("denied", false);
      else lost();
    });
    socket.on("pong", () => {
      attempts = 0;
      alive = true;
    });
    function write(data: JsonObject) {
      if (current === socket && socket.readyState === NodeWS.WebSocket.OPEN) {
        socket.send(JSON.stringify({ jsonrpc: "2.0", ...data }), (error) => {
          if (error) lost();
        });
      }
    }
    socket.once("open", () => {
      if (current !== socket) return;
      write({
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: 2,
          capabilities: {},
          info: { name: "glitchless-build", version: "1" },
        },
      });
    });
    socket.on("message", (data, binary) => {
      if (current !== socket || binary) return;
      let message: unknown;
      try {
        message = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (!object(message) || message.jsonrpc !== "2.0") return;
      const { id, method, params, result } = message;
      if (typeof method === "string") {
        if (typeof id === "number" || typeof id === "string") {
          write({ id, error: { code: -32601, message: "Method not found" } });
          return;
        }
        if (
          method !== "session/update" ||
          phase === "init" ||
          !object(params) ||
          params.sessionId !== sessionId ||
          !object(params.update)
        )
          return;
        if (phase === "live") update(params.update);
        else if (early.length < 64) early.push(params.update);
        return;
      }
      if (phase === "init" && id === 1) {
        if (
          !object(result) ||
          result.protocolVersion !== 2 ||
          !object(result.capabilities) ||
          !object(result.capabilities.session)
        )
          return drop("unavailable", false);
        phase = "resume";
        write({ id: 2, method: "session/resume", params: { sessionId, cwd: "/", mcpServers: [] } });
      } else if (phase === "resume" && id === 2) {
        if (
          !object(result) ||
          (result.sessionId !== undefined && result.sessionId !== sessionId) ||
          (object(result._meta) &&
            result._meta["cognition.ai/orgId"] !== undefined &&
            result._meta["cognition.ai/orgId"] !== auth.orgId)
        )
          return drop("denied", false);
        phase = "live";
        deadline?.();
        heartbeat = schedule(
          25_000,
          () => {
            if (!alive || socket.readyState !== NodeWS.WebSocket.OPEN) return lost();
            alive = false;
            socket.ping();
          },
          true,
        );
        ready.resolve({ ok: true });
        emit("connected");
        early.splice(0).forEach(update);
      } else if (phase === "live" && prompt && id === prompt.id) {
        deadline?.();
        prompt.write.resolve({ ok: true });
        prompt = undefined;
        if (message.error !== undefined) emit("failed");
        else if (!object(result)) emit("uncertain");
        if (closeOnAck) drop("unavailable", false, true);
      }
    });
  }

  async function send(value: string): Promise<Result> {
    const connected = await ready.promise;
    if (!connected.ok) return connected;
    const socket = current;
    if (!socket || socket.readyState !== NodeWS.WebSocket.OPEN) return failure("unavailable");
    if (prompt) return failure("busy");
    const write = Promise.withResolvers<Result>();
    const id = nextId++;
    prompt = { id, write };
    deadline = schedule(60_000, () => drop("unavailable", false));
    const request = {
      jsonrpc: "2.0",
      id,
      method: "session/prompt",
      params: { sessionId, prompt: [{ type: "text", text: value }] },
    };
    socket.send(JSON.stringify(request), (error) => {
      if (error && current === socket && prompt?.id === id) drop("unavailable", false);
      else write.resolve({ ok: true });
    });
    return write.promise;
  }

  return {
    auth,
    open,
    send,
    retain() {
      if (closeOnAck) emit("connected");
      closeOnAck = false;
    },
    close(immediately: boolean) {
      // A user closing the panel right after Send should not cancel a queued message.
      if (prompt && !immediately) closeOnAck = true;
      else drop("unavailable", false, true);
    },
  };
}
