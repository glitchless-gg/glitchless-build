import type {
  DevinCloudError,
  DevinCloudEvent,
  DevinCloudStatus,
  DevinCloudRequest,
  DevinCloudResult,
  DevinCloudState,
  DevinFilePreview,
} from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { makeDevinActivity } from "./devinActivity";

type Bridge = (request: DevinCloudRequest) => Promise<DevinCloudResult>;
type Snapshot = {
  state?: DevinCloudState | undefined;
  error?: DevinCloudError | undefined;
  pending?: DevinCloudRequest["type"] | undefined;
  game?: string | undefined;
};

function makeStore(bridge: Bridge) {
  const activity = makeDevinActivity(bridge);
  let stopListening: (() => void) | undefined;
  const listeners = new Set<() => void>();
  let snapshot: Snapshot = {};
  const update = (next: Snapshot) => {
    activity.update(next.state);
    snapshot = next;
    for (const listener of listeners) listener();
  };

  // Keep streamed status separate from the timestamp of the last usage check.
  const receive = (event: DevinCloudEvent) => {
    activity.receive(event);
    const { state } = snapshot;
    const type = event.type;
    if (
      !state ||
      (type !== "working" && type !== "waiting" && type !== "finished" && type !== "failed")
    )
      return;
    const status: DevinCloudStatus = type === "working" ? "running" : type;
    const target = state.sessions.find((s) => s.sessionId === event.sessionId);
    if (
      !target ||
      target.status === "missing" ||
      target.status === "stopped" ||
      target.status === status
    )
      return;
    update({
      ...snapshot,
      state: {
        ...state,
        sessions: state.sessions.map((s) => (s === target ? { ...s, status } : s)),
      },
    });
  };

  const run = async (input: DevinCloudRequest, onPreview?: (preview: DevinFilePreview) => void) => {
    if (snapshot.pending) return false;
    const before = snapshot;
    const game = "game" in input ? input.game : undefined;
    const read = input.type === "state";
    if (read) update({ ...before, pending: input.type });
    else update({ state: before.state, pending: input.type, game });
    let result: DevinCloudResult;
    try {
      result = await bridge(input);
    } catch {
      result = {
        ok: false,
        error:
          input.type === "start"
            ? "uncertain"
            : input.type === "message"
              ? "delivery"
              : "unavailable",
      };
    }
    if (!result.ok) {
      let state = read ? undefined : snapshot.state;
      if (input.type === "message" && result.error === "delivery") {
        receive({ type: "uncertain", sessionId: input.sessionId });
      }
      if (
        input.type === "start" ||
        result.error === "uncertain" ||
        result.error === "disconnected" ||
        result.error === "busy"
      ) {
        const fresh = await bridge({ type: "state" }).catch(() => undefined);
        if (fresh?.ok) state = fresh.state;
      }
      update({ state, error: result.error, game });
      return false;
    }
    if (result.preview) onPreview?.(result.preview);
    // A local read on window focus should not erase a failed dispatch warning.
    const keep = read && before.state && result.state.orgId === before.state.orgId;
    const current = snapshot.state;
    const state =
      current?.orgId && current.orgId === result.state.orgId
        ? {
            ...result.state,
            sessions: result.state.sessions.map((s) => {
              if (
                (input.type === "stop" || input.type === "refresh") &&
                input.sessionId === s.sessionId
              )
                return s;
              return (
                current.sessions.find(
                  (prev) => prev.sessionId === s.sessionId && prev.updatedAt === s.updatedAt,
                ) ?? s
              );
            }),
          }
        : result.state;
    update({ state, ...(keep && { error: before.error, game: before.game }) });
    return true;
  };

  // All Studio cards share one local snapshot. Only a deliberate action contacts Devin.
  const read = () => void run({ type: "state" });
  return {
    activity,
    // Keep report contents out of the shared snapshot and the chat transcript.
    async report(game: string, sessionId: string) {
      const result = await bridge({ type: "report", game, sessionId }).catch(() => undefined);
      if (result?.ok && result.report?.game === game && result.report.sessionId === sessionId)
        return result.report;
    },
    get: () => snapshot,
    run,
    dismiss: () => {
      if (!snapshot.pending) update({ state: snapshot.state });
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (listeners.size === 1) {
        stopListening = window.desktopBridge?.onDevinCloudEvent?.(receive);
        read();
        window.addEventListener("focus", read);
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          stopListening?.();
          window.removeEventListener("focus", read);
        }
      };
    },
  };
}

const stores = new WeakMap<Bridge, ReturnType<typeof makeStore>>();
function storeFor(bridge: Bridge) {
  const previous = stores.get(bridge);
  if (previous) return previous;
  const store = makeStore(bridge);
  stores.set(bridge, store);
  return store;
}

const empty = () => undefined;
const skip = () => empty;

export function useDevinCloud() {
  const bridge = typeof window !== "undefined" && window.desktopBridge?.devinCloud;
  const store = bridge ? storeFor(bridge) : undefined;
  const snapshot = useSyncExternalStore(store?.subscribe ?? skip, store?.get ?? empty, empty);
  if (!store || !snapshot) return undefined;
  return {
    ...snapshot,
    report: store.report,
    run: store.run,
    dismiss: store.dismiss,
    activity: store.activity,
  };
}

export type DevinCloud = NonNullable<ReturnType<typeof useDevinCloud>>;
