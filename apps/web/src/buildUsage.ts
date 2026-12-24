import type { BuildUsagePreference, BuildUsageSignal, ProjectId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

type State = BuildUsagePreference | "loading";
let state: State = "loading";
let initialized = false;
let revision = 0;
const listeners = new Set<() => void>();
const resets = new Set<() => void>();
const snapshot = (): State => state;

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function onBuildUsageReset(cleanup: () => void) {
  resets.add(cleanup);
  return () => {
    resets.delete(cleanup);
  };
}
function update(next: BuildUsagePreference) {
  if (next === state) return;
  state = next;
  if (next !== "enabled") {
    for (const reset of resets) reset();
  }
  for (const listener of listeners) listener();
}
export function initializeBuildUsage() {
  if (initialized) return;
  initialized = true;
  const bridge = window.desktopBridge;
  if (import.meta.env.VITE_GLITCHLESS_BUILD !== "1" || !bridge?.getBuildUsage) {
    update("unavailable");
    return;
  }
  const load = ++revision;
  void bridge.getBuildUsage().then(
    (value) => {
      if (load === revision) update(value);
    },
    () => {
      if (load === revision) update("unavailable");
    },
  );
}
async function setSharing(share: boolean): Promise<boolean> {
  const bridge = window.desktopBridge;
  if (state === "loading" || state === "unavailable" || !bridge?.setBuildUsage) return false;
  const action = ++revision;
  if (!share) update("disabled");
  try {
    const result = await bridge.setBuildUsage(share);
    if (action !== revision) return false;
    update(result);
    return result === (share ? "enabled" : "disabled");
  } catch {
    return false;
  }
}
export function useBuildUsage() {
  return { state: useSyncExternalStore(subscribe, snapshot, snapshot), setSharing };
}
export function buildUsageEnabled(): boolean {
  return state === "enabled";
}
type BuildFeature = Extract<BuildUsageSignal, { type: "feature_used" }>["feature"];
/** Counts a game panel row someone used. The desktop app keeps the game's ID to itself. */
export function recordPanelUse(
  game: { readonly id: ProjectId } | undefined,
  feature: BuildFeature,
): void {
  if (game) recordBuildUsage({ type: "feature_used", game: game.id, feature });
}
export function recordBuildUsage(signal: BuildUsageSignal): void {
  if (buildUsageEnabled()) void window.desktopBridge?.recordBuildUsage?.(signal).catch(() => {});
}
