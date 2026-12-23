import * as NodeWS from "@effect/platform-node/NodeWS";
import { expect, it, vi } from "vite-plus/test";
import { makeDevinAcp, type DevinAcpEvent } from "./DevinAcp.ts";

const auth = { orgId: "org-arcade", token: "cog_test_placeholder" };
const sessionId = "devin-hellbowl";
const initialized = {
  protocolVersion: 2,
  info: { name: "devin", version: "1" },
  capabilities: { session: {} },
};

function queue<T>() {
  const values: T[] = [];
  const waiting: Array<(value: T) => void> = [];
  return {
    put(value: T) {
      const resolve = waiting.shift();
      if (resolve) resolve(value);
      else values.push(value);
    },
    next: () =>
      values.length
        ? Promise.resolve(values.shift()!)
        : new Promise<T>((resolve) => waiting.push(resolve)),
  };
}

// Exercise ws framing and callback ordering without a credential or a billable session.
async function fixture(rejectStatus?: number) {
  const server = new NodeWS.WebSocketServer({
    host: "127.0.0.1",
    port: 0,
    ...(rejectStatus && {
      verifyClient: (_info, done) => done(false, rejectStatus),
    }),
  });
  await new Promise<void>((resolve, reject) => server.on("listening", resolve).on("error", reject));
  const address = server.address();
  if (typeof address !== "object" || !address) throw new Error("No listener");
  const frames = queue<Record<string, unknown>>();
  const events: DevinAcpEvent[] = [];
  const statuses = queue<string>();
  const connections = queue<NodeWS.WebSocket>();
  const options = vi.fn(
    (url: string, init: NodeWS.ClientOptions) =>
      new NodeWS.WebSocket(`ws://127.0.0.1:${address.port}${new URL(url).pathname}`, init),
  );
  server.on("connection", (socket) => {
    connections.put(socket);
    socket.on("message", (data) => frames.put(JSON.parse(data.toString())));
  });
  const client = makeDevinAcp((event) => {
    events.push(event);
    if (event.type !== "text" && event.type !== "tool") statuses.put(event.type);
  }, options);
  const handshake = async () => {
    const socket = await connections.next();
    const reply = (data: object) => socket.send(JSON.stringify({ jsonrpc: "2.0", ...data }));
    const update = (value: object, target = sessionId) =>
      reply({
        method: "session/update",
        params: { sessionId: target, update: value },
      });
    const init = await frames.next();
    expect(init).toMatchObject({
      method: "initialize",
      params: { protocolVersion: 2, capabilities: {}, info: { name: "glitchless-build" } },
    });
    reply({ id: init.id, result: initialized });
    const resume = await frames.next();
    expect(resume).toMatchObject({
      method: "session/resume",
      params: { sessionId, cwd: "/", mcpServers: [] },
    });
    return { socket, reply, update, resume: (result = {}) => reply({ id: resume.id, result }) };
  };
  return {
    client,
    frames,
    options,
    events,
    statuses,
    handshake,
    async [Symbol.asyncDispose]() {
      client.close();
      for (const s of server.clients) s.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

it("resumes a single checked machine, denies client tools and streams user-facing v2 updates only", async () => {
  await using f = await fixture();
  f.client.watch(auth, sessionId);
  const { reply, update, resume } = await f.handshake();
  expect(f.options).toHaveBeenCalledWith(
    "wss://api.devin.ai/acp/live",
    expect.objectContaining({
      followRedirects: false,
      headers: { Authorization: `Bearer ${auth.token}` },
    }),
  );
  update({ sessionUpdate: "state_update", state: "idle" });
  resume();
  expect(await f.statuses.next()).toBe("connecting");
  expect(await f.statuses.next()).toBe("connected");
  for (const method of [
    "fs/read_text_file",
    "terminal/create",
    "session/request_permission",
    "elicitation/create",
  ]) {
    reply({ method, id: "server-request", params: { sessionId } });
    expect(await f.frames.next()).toMatchObject({ id: "server-request", error: { code: -32601 } });
  }
  const prompt = "Retry the Kingpin fight";
  expect(await f.client.send(auth, sessionId, prompt)).toEqual({ ok: true });
  const sent = await f.frames.next();
  expect(sent).toMatchObject({
    method: "session/prompt",
    params: { sessionId, prompt: [{ type: "text", text: prompt }] },
  });
  reply({ id: sent.id, result: { messageId: "user-1" } });
  const chunk = (text: string) => ({
    sessionUpdate: "agent_message_chunk",
    messageId: "msg-1",
    content: { type: "text", text },
  });
  update(chunk("private"), "devin-other");
  update({ ...chunk("private"), sessionUpdate: "agent_thought_chunk" });
  update({ sessionUpdate: "state_update", state: "running" });
  update(chunk("King"));
  update(chunk("pin"));
  update({
    sessionUpdate: "agent_message",
    messageId: "msg-1",
    content: [{ type: "text", text: "Kingpin" }],
  });
  update({
    sessionUpdate: "tool_call_update",
    toolCallId: "tool-1",
    title: "Run playtest",
    rawOutput: "private",
  });
  update({ sessionUpdate: "state_update", state: "requires_action" });
  update({ sessionUpdate: "state_update", state: "running" });
  update({
    sessionUpdate: "agent_message",
    messageId: "msg-2",
    content: [{ type: "text", text: auth.token }],
  });
  update({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" });
  for (const status of ["working", "waiting", "working", "finished"])
    expect(await f.statuses.next()).toBe(status);
  expect(
    f.events
      .filter((e) => e.type === "text")
      .map((e) => e.text)
      .join(""),
  ).toEqual("Kingpin\n\n••••");
  expect(f.events).toContainEqual({ sessionId, type: "tool", text: "Run playtest" });
  expect(JSON.stringify(f.events)).not.toContain("private");
});

it("does not expose buffered updates or dispatch into a mismatched organization", async () => {
  await using f = await fixture();
  const attempt = f.client.send(auth, sessionId, "Play");
  const { resume, update } = await f.handshake();
  expect(await f.client.send({ ...auth, orgId: "org-other" }, sessionId, "Play")).toEqual({
    ok: false,
    error: "denied",
  });
  update({
    sessionUpdate: "agent_message_chunk",
    messageId: "msg-1",
    content: { type: "text", text: "private" },
  });
  resume({ _meta: { "cognition.ai/orgId": "org-elsewhere" } });
  expect(await attempt).toEqual({ ok: false, error: "denied" });
  expect(f.events.map((e) => e.type)).toEqual(["connecting", "offline"]);
  expect(f.options).toHaveBeenCalledTimes(1);
});

it("reports rejected credentials or access without trying to reconnect or sending a prompt", async () => {
  for (const [status, error] of [
    [401, "auth"],
    [403, "denied"],
  ] as const) {
    await using f = await fixture(status);
    expect(await f.client.send(auth, sessionId, "Play")).toEqual({ ok: false, error });
    expect(f.events.map((event) => event.type)).toEqual(["connecting", "offline"]);
    expect(f.options).toHaveBeenCalledTimes(1);
  }
});

it("reports an interrupted prompt as uncertain and never replays it", async () => {
  await using f = await fixture();
  const sent = f.client.send(auth, sessionId, "Run a playtest");
  const { resume, socket } = await f.handshake();
  resume();
  expect(await sent).toEqual({ ok: true });
  expect(await f.frames.next()).toMatchObject({ method: "session/prompt" });
  expect(await f.client.send(auth, sessionId, "Retry")).toEqual({ ok: false, error: "busy" });
  socket.terminate();
  for (const status of ["connecting", "connected", "uncertain", "offline"])
    expect(await f.statuses.next()).toBe(status);
  expect(f.options).toHaveBeenCalledTimes(1);
});

it("resumes an active stream after a drain without starting or sending work again", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await using f = await fixture();
    const sent = f.client.send(auth, sessionId, "Run a playtest");
    const first = await f.handshake();
    first.resume();
    expect(await sent).toEqual({ ok: true });
    const submitted = await f.frames.next();
    first.reply({ id: submitted.id, result: { messageId: "msg-1" } });
    first.update({ sessionUpdate: "state_update", state: "running" });
    for (const status of ["connecting", "connected", "working"])
      expect(await f.statuses.next()).toBe(status);
    first.socket.terminate();
    expect(await f.statuses.next()).toBe("connecting");
    await vi.advanceTimersByTimeAsync(1000);
    const second = await f.handshake();
    second.update({ sessionUpdate: "state_update", state: "idle", stopReason: "end_turn" });
    second.resume();
    for (const status of ["connected", "finished"]) expect(await f.statuses.next()).toBe(status);
    second.reply({ method: "terminal/create", id: "probe", params: { sessionId } });
    expect(await f.frames.next()).toMatchObject({ id: "probe", error: { code: -32601 } });
    f.client.unwatch(sessionId);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.options).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps a sent prompt until acknowledgement on panel close and revokes it immediately on disconnect", async () => {
  await using f = await fixture();
  for (const disconnect of [false, true]) {
    const sent = f.client.send(auth, sessionId, "Play");
    const { resume, socket, reply } = await f.handshake();
    resume();
    expect(await sent).toEqual({ ok: true });
    const prompt = await f.frames.next();
    const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
    if (disconnect) f.client.close();
    else {
      f.client.unwatch(sessionId);
      reply({ id: "pre-ack", method: "fs/read_text_file", params: { sessionId } });
      expect(await f.frames.next()).toMatchObject({ id: "pre-ack", error: { code: -32601 } });
      reply({ id: prompt.id, result: { messageId: "sent" } });
    }
    await closed;
    expect(f.events.some((e) => e.type === "uncertain")).toBe(false);
  }
});
