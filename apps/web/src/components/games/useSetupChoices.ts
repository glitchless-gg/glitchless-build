import type { GameCardRequest, GameChoicesResponse } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useRef, useState } from "react";

export type SetupStage = GameCardRequest["stage"];
export type GuidePage = SetupStage | "start" | "idea" | "review";
export type SetupOption = { label: string; hint?: string };
type Brief = Pick<GameCardRequest, "stage" | "idea" | "direction">;
export interface SetupGuide {
  key: string;
  instanceId?: string;
  name: string;
  generate: (request: Brief) => Promise<GameChoicesResponse>;
}

export type SetupInput = {
  stage: GuidePage;
  idea?: string | undefined;
  format: string;
  answers: Partial<Record<SetupStage, SetupOption>>;
};

export function describeOption({ label, hint }: SetupOption) {
  return hint ? label + " · " + hint : label;
}

// The same confirmed brief drives the writer, illustrator and their cache keys.
// Never include the answer to this step or a choice from a later step.
export function stepBrief({ idea, format, answers }: SetupInput, stage: SetupStage): Brief {
  return {
    stage,
    idea: idea ?? "",
    direction: [
      format,
      stage !== "move" && answers.move && "First action: " + describeOption(answers.move),
      stage === "mood" && answers.view && "Camera: " + describeOption(answers.view),
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

export function currentStep(stage: GuidePage) {
  return stage === "move" || stage === "view" || stage === "mood" ? stage : null;
}

export function useSetupChoices(input: SetupInput, provider?: SetupGuide) {
  const [manual, setManual] = useState(false);
  const [confirmed, setConfirmed] = useState<string>();
  const [results, setResults] = useState(new Map<string, GameChoicesResponse>());
  const pending = useRef(new Set<string>());
  const step = currentStep(input.stage);
  // Connection changes must never forward an already entered idea to another account.
  const enabled = !!provider && !manual && (input.stage === "idea" || confirmed === provider.key);
  const keyFor = (s: SetupStage) => JSON.stringify([provider?.key, stepBrief(input, s)]);
  const key = enabled && step && input.idea ? keyFor(step) : null;
  const current = key ? results.get(key) : undefined;
  const loading = !!key && !current;
  const suggest = useEffectEvent(async () => {
    if (!provider || !step || !key || !loading || pending.current.has(key)) return;
    pending.current.add(key);
    let response: GameChoicesResponse;
    try {
      response = await provider.generate(stepBrief(input, step));
    } catch {
      response = { type: "unavailable" };
    }
    // Results stay scoped to this guide and can only render for their exact brief.
    pending.current.delete(key);
    setResults((old) => new Map(old).set(key, response));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only request the confirmed visible step. Cancel rapid back/skip, format changes and dialog close before sending.
  useEffect(() => {
    if (!key || !loading) return;
    const timer = setTimeout(() => void suggest(), 200);
    return () => clearTimeout(timer);
  }, [loading, key]);
  return {
    enabled,
    toggle: (on: boolean) => setManual(!on),
    confirm: () => setConfirmed(enabled ? provider?.key : undefined),
    loading,
    failed: current?.type === "unavailable",
    retry: () => {
      if (key)
        setResults((old) => {
          const next = new Map(old);
          next.delete(key);
          return next;
        });
    },
    options: (s: SetupStage) => {
      const result = results.get(keyFor(s));
      return result?.type === "ready" ? result.options : [];
    },
  };
}
