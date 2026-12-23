import { linkWithMintedCode, type LinkBatchFailure } from "@t3tools/client-runtime/link-batch";
import { createPeerPairingCodeCommand } from "@t3tools/client-runtime/state/peerPairingCode";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Result from "effect/Result";

import { connectionAtomRuntime } from "../../connection/runtime";
import { peerLinkEnvironment, useLinkableMachines } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";

export const mintWorkCode = createPeerPairingCodeCommand(connectionAtomRuntime);

// Requests and answers here hold one-time codes, so failures stay out of the console.
const quiet = { reportFailure: false, reportDefect: false } as const;

/**
 * Gives the computer `from` full access to `to`, which crews need to work there. Settles to null
 * once they are linked, or to why they are not. A working link is left as it is.
 * `allowHomeNetworkHttp` is for after the user read that the link is not encrypted.
 */
export function useHeavyWorkLink(from: EnvironmentId, to: EnvironmentId) {
  const machine = useLinkableMachines(from, true).find((item) => item.environmentId === to);
  const links = useEnvironmentQuery(peerLinkEnvironment.list({ environmentId: from, input: {} }));
  const mint = useAtomCommand(mintWorkCode, quiet);
  const link = useAtomCommand(peerLinkEnvironment.link, quiet);
  return async (allowHomeNetworkHttp: boolean): Promise<LinkBatchFailure | null> => {
    const linked = links.data?.links.some(
      (item) =>
        item.environmentId === to && item.access === "full-access" && item.status === "reachable",
    );
    if (linked) return null;
    if (machine === undefined) return "unreachable";
    const outcome = await linkWithMintedCode({
      machine,
      access: "full-access",
      allowHomeNetworkHttp,
      mint: async (environmentId, access) => {
        const minted = await mint({ environmentId, input: access });
        return minted._tag === "Success"
          ? Result.succeed(minted.value)
          : Result.fail(squashAtomCommandFailure(minted));
      },
      link: async (input) => {
        const made = await link({ environmentId: from, input });
        return made._tag === "Success"
          ? Result.succeed(made.value)
          : Result.fail(squashAtomCommandFailure(made));
      },
    });
    return outcome.kind === "linked" ? null : outcome.failure;
  };
}
