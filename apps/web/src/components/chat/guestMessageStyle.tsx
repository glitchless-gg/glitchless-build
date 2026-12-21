import { useGT } from "gt-react";
import { useBroadcastMode } from "~/broadcast/broadcastMode";

/** Bubble classes for a guest's message. A pending one has a dashed edge and no fill. */
export function guestBubbleClassName(pending: boolean): string {
  return pending ? "border border-dashed border-guest/50 bg-transparent" : "bg-guest-surface";
}

/** The guest's name above their message, where "Sent by T3 Code" sits for server messages. */
export function GuestMessageName({ name }: { readonly name?: string }) {
  const gt = useGT();
  const broadcasting = useBroadcastMode();
  return (
    <p className="me-1 text-2xs text-guest-foreground">
      {name === undefined
        ? gt({ context: "the guest's own messages" })`You`
        : broadcasting
          ? gt`Guest`
          : name}
      <span className="sr-only">
        {" "}
        {gt({ context: "marks the sender of a message as a guest" })`(guest)`}
      </span>
    </p>
  );
}
