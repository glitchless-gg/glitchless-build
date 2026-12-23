import { T } from "gt-react";

import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { ShareThisComputer } from "./ShareThisComputer";

/** A code that opens this Glitchless Build on a phone. */
export function OpenOnPhoneDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Open on phone</T>
          </DialogTitle>
          <DialogDescription>
            <T>Point your phone’s camera at the code to watch, approve and play from your phone.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            <ShareThisComputer purpose="phone" />
            <div className="space-y-2 border-t pt-3 text-xs text-muted-foreground">
              <p>
                <T>
                  Voice and notifications need Tailscale. Plain Wi-Fi is fine for watching,
                  approving and playing.
                </T>
              </p>
              <p>
                <T>
                  iPhone tip: for a full-screen app, scan the code, add the page to your Home Screen
                  and open it from there. If it asks for a code, make a new link here and type its
                  code, because the Home Screen app may not share Safari’s sign-in.
                </T>
              </p>
            </div>
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
