import type { DesktopBridge, DevinCloudEvent, DevinCloudState } from "@t3tools/contracts";

type Phase = Exclude<DevinCloudEvent["type"], "text" | "tool" | "uncertain">;
type Activity = {
  phase: Phase;
  text: string;
  tool?: string | undefined;
  uncertain?: boolean | undefined;
};

const initial: Activity = { phase: "connecting", text: "" };

// Text can arrive several times a second. Keep the log in memory and update
// just the open machine panel, independent of the shared Studio card state.
function makeFeed(
  bridge: NonNullable<DesktopBridge["devinCloud"]>,
  game: string,
  sessionId: string,
) {
  const listeners = new Set<() => void>();
  let value = initial;
  const publish = (next: Activity) => {
    value = next;
    for (const listener of listeners) listener();
  };
  const receive = (event: DevinCloudEvent) => {
    if (event.sessionId !== sessionId) return;
    if (event.type === "text") {
      publish({ ...value, text: (value.text + (event.text ?? "")).slice(-12000) });
    } else if (event.type === "tool") {
      publish({ ...value, tool: event.text });
    } else if (event.type === "uncertain") {
      publish({ ...value, uncertain: true });
    } else {
      publish({
        ...value,
        phase: event.type,
        tool: event.type === "working" ? value.tool : undefined,
      });
    }
  };
  const connect = () => {
    publish({ ...value, phase: "connecting" });
    void bridge({ type: "watch", game, sessionId })
      .then((result) => {
        if (!result.ok) publish({ ...value, phase: "offline" });
      })
      .catch(() => publish({ ...value, phase: "offline" }));
  };
  return {
    receive,
    connect,
    get: () => value,
    acknowledge: () => publish({ ...value, uncertain: false }),
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) connect();
      return () => {
        listeners.delete(listener);
        if (!listeners.size) void bridge({ type: "unwatch", game, sessionId }).catch(() => {});
      };
    },
  };
}

export function makeDevinActivity(bridge: NonNullable<DesktopBridge["devinCloud"]>) {
  const feeds = new Map<string, ReturnType<typeof makeFeed>>();
  return {
    get(game: string, sessionId: string) {
      const existing = feeds.get(sessionId);
      if (existing) return existing;
      const feed = makeFeed(bridge, game, sessionId);
      feeds.set(sessionId, feed);
      return feed;
    },
    receive(event: DevinCloudEvent) {
      feeds.get(event.sessionId)?.receive(event);
    },
    update(state: DevinCloudState | undefined) {
      for (const id of feeds.keys()) {
        if (!state?.sessions.some((s) => s.sessionId === id)) feeds.delete(id);
      }
    },
  };
}
