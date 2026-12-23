import { approvesDevinFive } from "@t3tools/shared/devinApproval";
import type { ContextType } from "react";
import type { GameContext } from "./gameContext";

type Workspace = NonNullable<ContextType<typeof GameContext>>;
type Approval = { button: HTMLButtonElement; start: () => void };

// The draft belongs to this mounted workspace only. The composer cannot
// approve an old card after switching threads or replaying a transcript.
const offers = new WeakMap<Workspace, Set<Approval>>();

export function registerDevinApproval(workspace: Workspace, approval: Approval) {
  const active = offers.get(workspace) ?? new Set<Approval>();
  active.add(approval);
  offers.set(workspace, active);
  return () => {
    active.delete(approval);
  };
}

export function sendDevinApproval(workspace: Workspace, prompt: string) {
  if (!approvesDevinFive(prompt)) return false;
  const active = offers.get(workspace);
  if (active?.size !== 1 || workspace.leadBusy) return false;
  const offer = active.values().next().value!;
  const { button } = offer;
  if (button.disabled || !button.isConnected || !button.checkVisibility()) return false;
  const rect = button.getBoundingClientRect();
  if (rect.bottom <= 0 || rect.top >= window.innerHeight || rect.width === 0) return false;
  // Execute synchronously inside the original trusted gesture, once.
  active.delete(offer);
  offer.start();
  return true;
}
