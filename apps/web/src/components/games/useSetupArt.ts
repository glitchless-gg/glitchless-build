import type { GameCardRequest, GameCardResponse } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  currentStep,
  describeOption,
  stepBrief,
  type SetupInput,
  type SetupStage as Stage,
  type SetupOption,
} from "./useSetupChoices";
import { readCardSheet, type Cover } from "./coverStore";

type Request = Pick<GameCardRequest, "idea" | "direction" | "stage" | "options">;
export interface SetupArtProvider {
  key: string;
  name: string;
  generate: (request: Request) => Promise<GameCardResponse>;
}
type Failure = Exclude<GameCardResponse, { type: "ready" }>["type"];
type Inputs = SetupInput & {
  provider?: SetupArtProvider | undefined;
  options: Record<Stage, readonly SetupOption[]>;
};

export function useSetupArt(input: Inputs) {
  const { provider, stage, idea, options, answers } = input;
  const [consent, setConsent] = useState<string | null>();
  const [sheets, setSheets] = useState(new Map<string, readonly Cover[]>());
  const [failures, setFailures] = useState(new Map<string, Failure>());
  const [busy, setBusy] = useState(false);
  const sent = useRef(new Set<string>());
  const enabled =
    !!provider && (consent === provider.key || (stage === "idea" && consent === undefined));
  function requestFor(step: Stage): Request {
    return { ...stepBrief(input, step), options: options[step].map(describeOption) };
  }
  function keyFor(step: Stage) {
    return JSON.stringify([provider?.key, requestFor(step)]);
  }
  const step = currentStep(stage);
  const key = step && keyFor(step);
  const [attempts, setAttempts] = useState(0);
  const failure = (provider && failures.get(provider.key)) ?? (key && failures.get(key)) ?? null;
  const pending = !!(
    enabled &&
    idea &&
    key &&
    step &&
    options[step].length === 3 &&
    !failure &&
    attempts < 3 &&
    !sheets.has(key)
  );
  // A stepped-through screen should not spend a generation. If an earlier
  // request is still running, start only the screen the creator is still on.
  const illustrate = useEffectEvent(async () => {
    if (!pending || !step || !provider || !key || busy || sent.current.has(key) || attempts >= 3)
      return;
    sent.current.add(key);
    setAttempts((n) => n + 1);
    const setFailure = (reason: Failure) => {
      const accountWide = reason === "limit" || reason === "account" || reason === "unsupported";
      setFailures((old) => new Map(old).set(accountWide ? provider.key : key, reason));
    };
    setBusy(true);
    try {
      const result = await provider.generate(requestFor(step));
      if (result.type !== "ready") {
        if (result.type === "busy") setAttempts((n) => n - 1);
        setFailure(result.type);
        return;
      }
      const tiles = await readCardSheet(result.mime, result.image);
      if (!tiles) setFailure("unavailable");
      else setSheets((old) => new Map(old).set(key, tiles));
    } catch {
      setFailure("unavailable");
    } finally {
      setBusy(false);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own one debounce timer for the visible step. Cancel it when the dialog closes, the provider changes or the user moves on.
  useEffect(() => {
    if (!key || !pending || busy) return;
    const timer = setTimeout(() => void illustrate(), 320);
    return () => clearTimeout(timer);
  }, [pending, busy, key]);

  function sheet(s: Stage) {
    // Stopping new illustration requests doesn't discard a completed sheet or cover.
    return sheets.get(keyFor(s));
  }
  function chosen(s: Stage) {
    const index = options[s].findIndex((item) => item.label === answers[s]?.label);
    return sheet(s)?.[index];
  }
  return {
    enabled,
    confirm: () => setConsent(enabled ? provider?.key : null),
    toggle: (on: boolean) => setConsent(on ? provider?.key : null),
    failure: enabled && step && !sheets.has(keyFor(step)) ? failure : null,
    retry:
      key &&
      attempts < 3 &&
      (failure === "unavailable" || failure === "busy" || failure === "timeout")
        ? () => {
            sent.current.delete(key);
            setFailures((old) => {
              const next = new Map(old);
              next.delete(key);
              return next;
            });
          }
        : null,
    drawing: !!(enabled && (pending || busy)),
    current: step ? sheet(step) : undefined,
    chosen,
    cover: (sheet("mood") ?? sheet("view") ?? sheet("move"))?.[3],
  };
}
