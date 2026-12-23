import { useAtomValue } from "@effect/atom-react";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { OrchestrationV2RemoteTaskChild, ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "../../state/environments";
import { environmentThreadDetails, environmentThreadShells } from "../../state/threads";

const NONE: ReadonlyMap<string, EnvironmentThreadShell> = new Map();
const noShellsAtom = Atom.make(NONE).pipe(Atom.withLabel("crew-remote-child-shells:none"));

// Shell summaries only. A linked computer's helper is not among this thread's own descendants.
const shellsAtom = Atom.family((key: string) => {
  let previous = NONE;
  return Atom.make((get) => {
    const next = new Map<string, EnvironmentThreadShell>();
    const thread = get(environmentThreadDetails.quietThreadAtom(parseThreadKey(key)));
    for (const { remoteChild } of thread?.projection.subagents ?? []) {
      if (!remoteChild) continue;
      const shell = get(environmentThreadShells.quietThreadShellAtom(remoteChild));
      if (shell) next.set(threadKey(remoteChild), shell);
    }
    if (next.size !== previous.size || [...next].some(([id, shell]) => previous.get(id) !== shell))
      previous = next;
    return previous;
  }).pipe(Atom.withLabel(`crew-remote-child-shells:${key}`));
});

/** Reads the helpers a lead has on other computers. */
export function useRemoteHelpers(lead: ScopedThreadRef | null) {
  const shells = useAtomValue(lead === null ? noShellsAtom : shellsAtom(threadKey(lead)));
  const connected = new Set(useConnectedEnvironmentIds());
  const saved = new Map(
    useEnvironmentIdentities().map(({ environmentId, label }) => [environmentId, label]),
  );
  return {
    connected,
    saved,
    /** What a computer last said before it went away is not its state now. */
    shellOf: (child: OrchestrationV2RemoteTaskChild) =>
      connected.has(child.environmentId) ? (shells.get(threadKey(child))?.source ?? null) : null,
    computerOf: (child: OrchestrationV2RemoteTaskChild) => ({
      name: saved.get(child.environmentId) ?? child.label,
      connected: connected.has(child.environmentId),
      sending: child.gameCopy?.state === "sending",
    }),
  };
}
