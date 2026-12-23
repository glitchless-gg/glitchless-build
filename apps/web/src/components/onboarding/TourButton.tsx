import { useNavigate } from "@tanstack/react-router";
import { T } from "gt-react";
import { MapIcon } from "lucide-react";
import { Button } from "../ui/button";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** Studio shows the tour while this is set. Setup isn't finished yet for "welcome". */
    tour?: "app" | "welcome";
  }
}

// Finishing setup offers the tour by itself, unless it was already opened from the first screen.
let taken = false;

export function useStartTour() {
  const navigate = useNavigate();
  return {
    start: (from: "app" | "welcome" = "app") => {
      taken = true;
      return navigate({ to: "/studio", state: { tour: from } });
    },
    taken: () => taken,
  };
}

export function TourButton({
  welcome = false,
  disabled = false,
  onStart,
}: {
  readonly welcome?: boolean;
  readonly disabled?: boolean;
  readonly onStart?: () => void;
}) {
  const { start } = useStartTour();
  return (
    <Button
      size={welcome ? "xl" : "sm"}
      variant={welcome ? "outline" : "ghost"}
      disabled={disabled}
      onClick={() => {
        onStart?.();
        void start(welcome ? "welcome" : "app");
      }}
    >
      <MapIcon aria-hidden />
      <T>Take a tour</T>
    </Button>
  );
}
