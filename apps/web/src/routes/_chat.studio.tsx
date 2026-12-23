import { createFileRoute, useLocation } from "@tanstack/react-router";
import { StudioView } from "../components/games/StudioView";
import { useStudioActivity } from "../components/games/useStudioActivity";
import { StudioTour } from "../components/onboarding/StudioTour";

export const Route = createFileRoute("/_chat/studio")({
  component: StudioRoute,
});

function StudioRoute() {
  const { games, queue } = useStudioActivity();
  const tour = useLocation({ select: (location) => location.state.tour });
  if (tour) return <StudioTour from={tour} games={games} queue={queue} />;
  return <StudioView games={games} queue={queue} />;
}
