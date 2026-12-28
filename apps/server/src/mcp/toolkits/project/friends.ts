import { OrchestratorMcpFailure, type ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as GameFriends from "../../../friends/GameFriends.ts";

/** Who else builds this game. Left out for a project that is not shared. */
export const readFriends = Effect.fn("ProjectToolkit.readFriends")(function* (
  projectId: ProjectId,
) {
  const { share } = yield* (yield* GameFriends.GameFriends).status(projectId);
  if (share === null) return {};
  const { friends, waiting, held, syncedAt } = share;
  return { friends: { friends, waiting, held, syncedAt } };
});

export const syncFriends = Effect.fn("ProjectToolkit.syncFriends")(function* (
  projectId: ProjectId,
  type: "get" | "send",
) {
  const friends = yield* GameFriends.GameFriends;
  if ((yield* friends.status(projectId)).share === null)
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message:
        "This game is not shared with a friend yet. Only the user can invite one: game panel, Friends.",
    });
  const { changed, merged, clashes, folder, saved } = yield* friends.run({ type, projectId }).pipe(
    Effect.mapError(
      ({ reason, message }) =>
        new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            reason === "sign_in"
              ? "GitHub is not connected. The user connects it in the game panel, under Friends."
              : message,
        }),
    ),
  );
  return {
    friendsResult: {
      changed,
      ...(type === "get" ? { merged, clashes, theirVersionsIn: folder, savedFirst: saved } : {}),
    },
  };
});
