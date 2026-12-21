import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";
import {
  readLocalStorageValue,
  setLocalStorageItem,
  subscribeLocalStorageKey,
} from "../hooks/useLocalStorage";
import { installBroadcastRedaction } from "./redaction";
import "./broadcastMode.css";

// Keep the curtain and masking in one setting. A reload while hidden should never expose Build.
const key = "glitchless-build:broadcast-mode";
const Mode = Schema.Literals(["off", "masked", "covered"]);
let sessionMode: typeof Mode.Type | undefined;
const listeners = new Set<() => void>();

function readMode() {
  return sessionMode ?? readLocalStorageValue(key, "off", Mode);
}

function writeMode(mode: typeof Mode.Type) {
  try {
    setLocalStorageItem(key, mode, Mode);
    sessionMode = undefined;
  } catch {
    // Even if storage is disabled the emergency curtain must work in this session.
    sessionMode = mode;
  }
  for (const notify of listeners) notify();
}

export function subscribeBroadcastMode(notify: () => void) {
  listeners.add(notify);
  const stop = typeof window !== "undefined" ? subscribeLocalStorageKey(key, notify) : undefined;
  return () => {
    listeners.delete(notify);
    stop?.();
  };
}

export function readBroadcastMode(): boolean {
  return readMode() !== "off";
}

export function useBroadcastMode(): boolean {
  return useSyncExternalStore(subscribeBroadcastMode, readBroadcastMode, readBroadcastMode);
}

export function isCovered() {
  return readMode() === "covered";
}

export function usePrivacyCurtain() {
  return useSyncExternalStore(subscribeBroadcastMode, isCovered, isCovered);
}

export function setBroadcastMode(enabled: boolean) {
  if (!isCovered()) writeMode(enabled ? "masked" : "off");
}

export function showPrivacyCurtain() {
  if (!isCovered()) writeMode("covered");
}

export function resumeWithMasking() {
  if (isCovered()) writeMode("masked");
}

let computerLabels: readonly string[] = [];
const labelListeners = new Set<() => void>();

export function setBroadcastComputerLabels(names: readonly string[]) {
  const next = [...new Set(names.map((s) => s.trim()).filter((name) => name.length >= 3))].sort();
  if (
    next.length === computerLabels.length &&
    next.every((name, index) => name === computerLabels[index])
  )
    return;
  computerLabels = next;
  for (const refresh of labelListeners) refresh();
}

// Start before the first render in the main window and each thread pop-out. Apply synchronously
// so even a delayed React commit leaves an opaque cover over the app.
export function installBroadcastMode(view: Window): () => void {
  const doc = view.document;
  const root = doc.documentElement;
  let stopRedaction: (() => void) | undefined;
  let covered = false;
  function apply() {
    const mode = readMode();
    covered = mode === "covered";
    root.toggleAttribute("data-broadcast-curtain", covered);
    root.toggleAttribute("data-broadcast-mode", mode !== "off");
    if (mode === "off") {
      stopRedaction?.();
      stopRedaction = undefined;
    } else {
      stopRedaction ??= installBroadcastRedaction(doc, computerLabels);
    }
  }

  function onKey(event: KeyboardEvent) {
    if (covered) {
      event.stopImmediatePropagation();
      // Allow keyboard navigation and deliberate activation of the resume button only.
      if (
        event.key !== "Tab" &&
        !(
          (event.key === "Enter" || event.key === " ") &&
          !event.repeat &&
          doc.activeElement?.hasAttribute("data-broadcast-resume")
        )
      ) {
        event.preventDefault();
      }
      return;
    }
    if (
      event.key === "F9" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) showPrivacyCurtain();
    }
  }

  apply();
  const refreshNames = () => {
    if (!stopRedaction) return;
    stopRedaction();
    stopRedaction = installBroadcastRedaction(doc, computerLabels);
  };
  labelListeners.add(refreshNames);
  const unsubscribe = subscribeBroadcastMode(apply);
  // A native browser guest consumes key presses before the host DOM sees them.
  const offMenu = view.desktopBridge?.onMenuAction?.((action) => {
    if (action === "broadcast.hide") showPrivacyCurtain();
  });
  view.addEventListener("keydown", onKey, true);
  return () => {
    offMenu?.();
    view.removeEventListener("keydown", onKey, true);
    labelListeners.delete(refreshNames);
    unsubscribe();
    stopRedaction?.();
    root.removeAttribute("data-broadcast-mode");
    root.removeAttribute("data-broadcast-curtain");
  };
}
