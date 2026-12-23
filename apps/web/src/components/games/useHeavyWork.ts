import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { use, useState } from "react";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import type { Computer } from "./computers";

/** Changes where `main` sends its heavy work. `onAdd` opens when the two are not linked yet. */
export function useHeavyWork(main: Computer, onAdd: () => void) {
  const gt = useGT();
  const registry = use(RegistryContext);
  const permitted = useAtomValue(serverEnvironment.updateSettings.permissionAtom(main.id));
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const save = async (heavyWorkEnvironmentId: EnvironmentId | null) => {
    const saved = await update({
      environmentId: main.id,
      input: { patch: { heavyWorkEnvironmentId } },
    });
    if (saved._tag === "Failure")
      toastManager.add({
        type: "error",
        title: gt`Couldn’t change where heavy work runs. Try again.`,
      });
  };
  const move = async ({ id, name }: Computer) => {
    if (!offersLinkedEnvironments(main.config)) return onAdd();
    // Listing asks every linked computer whether it answers, so only a click does it.
    const list = await executeAtomQuery(
      registry,
      peerLinkEnvironment.list({ environmentId: main.id, input: {} }),
      { refresh: true, reportFailure: false },
    );
    if (list._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Couldn’t check the connection to ${{ name }}. Try again.`,
      });
      return;
    }
    const link = list.value.links.find((item) => item.environmentId === id);
    if (!link || link.access !== "full-access" || link.status === "expired") return onAdd();
    if (link.status === "unreachable") {
      toastManager.add({
        type: "error",
        title: gt`${{ main: main.name }} can’t reach ${{ name }} right now. Check that both are on.`,
      });
      return;
    }
    await save(id);
  };
  const run = (work: Promise<void>) => {
    setBusy(true);
    void work.then(() => setBusy(false));
  };
  return {
    allowed: permitted && main.online && !busy,
    busy,
    sendTo: (computer: Computer) => run(move(computer)),
    turnOff: () => run(save(null)),
  };
}
