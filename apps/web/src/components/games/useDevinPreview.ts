import { useAtomValue } from "@effect/atom-react";
import type { DevinCloudRequest } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";

type Version = Extract<DevinCloudRequest, { type: "preview" }>["version"];

// The card and dialog share a local selection only while mounted. Recheck
// on the next visit, and never open a folder picker or upload on render.
const localReview = Atom.family((key: string) => {
  const target = key ? (JSON.parse(key) as [string, NonNullable<Version>]) : undefined;
  return Atom.make(
    Effect.promise(async () => {
      if (!target) return;
      const [game, version] = target;
      const result = await window.desktopBridge
        ?.devinCloud?.({
          type: "preview",
          game,
          version,
          managedOnly: true,
        })
        .catch(() => undefined);
      return result?.ok && result.preview?.game === game ? result.preview : undefined;
    }),
  ).pipe(Atom.setIdleTTL(0));
});

export function useDevinPreview(game: string, orgId: string | undefined, version: Version) {
  const key = orgId && version ? JSON.stringify([game, version, orgId]) : "";
  const result = useAtomValue(localReview(key));
  return {
    checking: !!key && result._tag === "Initial",
    files: result._tag === "Success" ? result.value : undefined,
  };
}
