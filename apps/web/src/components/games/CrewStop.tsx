import type { RunId } from "@t3tools/contracts";
import { T } from "gt-react";
import { useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

// The composer button and Escape share this decision. Bind it to the displayed
// turn, so switching threads or finishing a turn can't stop a different one.
export function useCrewStop(lead: RunId | null, interrupt: (leadOnly?: RunId) => void) {
  const [pending, setPending] = useState<RunId | null>(null);
  const request = useStableCallback(() => {
    if (lead) setPending(lead);
    else interrupt();
  });
  const open = !!pending && pending === lead;
  const stop = (onlyLead: boolean) => {
    if (!open) return;
    setPending(null);
    interrupt(onlyLead ? pending : undefined);
  };
  const dialog = open && (
    <Dialog
      open
      onOpenChange={(show) => {
        if (!show) setPending(null);
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Who should stop?</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Stop just Glitchy to let the other builders finish. Their results can bring Glitchy
              back.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setPending(null)}>
            <T>Cancel</T>
          </Button>
          <Button variant="destructive-outline" onClick={() => stop(false)}>
            <T>Stop everyone</T>
          </Button>
          <Button onClick={() => stop(true)}>
            <T>Stop Glitchy</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
  return { request, dialog };
}
