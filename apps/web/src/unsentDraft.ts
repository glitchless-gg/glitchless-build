import { useEffect, useRef, useState } from "react";
import { useStableCallback } from "./hooks/useStableCallback";

// Writing the creator has not sent yet. It outlives the form it was typed in,
// but only in this window's memory, never in a URL, settings or on disk.
const kept = new Map<string, unknown>();
const open = new Map<string, Set<(value: unknown) => void>>();

export const UNSTARTED_IDEA = "new-game-idea";

export function keepUnsent(key: string, value: unknown) {
  kept.set(key, value);
}

export function readUnsent(key: string) {
  return kept.get(key);
}

export function forgetUnsent(key: string) {
  kept.delete(key);
}

export function resetUnsentForTests() {
  kept.clear();
}

/** False once the component has gone, for replies that arrive after it closed. */
export function useMounted() {
  const mounted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Tracks this component's own lifetime.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

/**
 * State that is still there when its form reopens. Set it to `empty` once it is
 * sent or discarded. A form that already closed can still do that when its
 * delivery ends, unless the creator has written something else since. Pass a
 * null key for a form that should start over each time.
 */
export function useUnsent<T>(key: string | null, empty: T) {
  const read = () => ((key !== null && kept.get(key)) || empty) as T;
  const [state, setState] = useState(() => ({ key, value: read() }));
  let current = state;
  if (state.key !== key) {
    current = { key, value: read() };
    setState(current);
  }
  const latest = useRef(current);
  const mounted = useMounted();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A late reply compares against the value this form last showed.
  useEffect(() => {
    latest.current = current;
  }, [current]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A reopened form must also clear when the closed one's delivery lands.
  useEffect(() => {
    if (key === null) return;
    const follow = (value: unknown) => setState({ key, value: value as T });
    const forms = open.get(key) ?? new Set();
    open.set(key, forms.add(follow));
    return () => {
      forms.delete(follow);
      if (!forms.size) open.delete(key);
    };
  }, [key]);
  const set = useStableCallback((value: T) => {
    if (key !== null) {
      if (!mounted.current && !Object.is(read(), latest.current.value)) return;
      if (Object.is(value, empty)) kept.delete(key);
      else kept.set(key, value);
      if (!mounted.current) for (const follow of open.get(key) ?? []) follow(value);
    }
    latest.current = { key, value };
    setState(latest.current);
  });
  return [current.value, set] as const;
}
