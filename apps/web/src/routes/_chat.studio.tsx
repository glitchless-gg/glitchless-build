import { createFileRoute } from "@tanstack/react-router";
import { StudioView } from "../components/games/StudioView";
import { useStudioActivity } from "../components/games/useStudioActivity";

export const Route = createFileRoute("/_chat/studio")({
  component: StudioRoute,
});

function StudioRoute() {
  const { games, queue } = useStudioActivity();
  return <StudioView games={games} queue={queue} />;
}
