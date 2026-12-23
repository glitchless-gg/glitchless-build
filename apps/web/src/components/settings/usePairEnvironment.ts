import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";

import { connectPairing as connectPairingAtom } from "~/connection/onboarding";
import { useAtomCommand } from "~/state/use-atom-command";

/** Pairs this app with the environment at an address, using a one-time code made there. */
export function usePairEnvironment() {
  const connectPairing = useAtomCommand(connectPairingAtom, { reportFailure: false });
  return async (input: {
    readonly host: string;
    readonly pairingCode: string;
    readonly expectedEnvironmentId?: EnvironmentId;
  }) => {
    const result = await connectPairing(input);
    if (result._tag === "Success") {
      return { kind: "paired", environmentId: result.value } as const;
    }
    return isAtomCommandInterrupted(result)
      ? ({ kind: "interrupted" } as const)
      : ({ kind: "failed", error: squashAtomCommandFailure(result) } as const);
  };
}
