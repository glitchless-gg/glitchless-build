import type { ProjectId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProjectUndo from "./ProjectUndo.ts";

// A turn must not wait for a repository that is slow to answer.
const LIMIT_MS = 2_000;

/** What a game's lead should know about its undo before it starts a turn, if anything. */
export const UndoNotice = Context.Reference<
  (projectId: ProjectId, milestone: string | undefined) => Effect.Effect<string | undefined>
>("glitchless/UndoNotice", { defaultValue: () => () => Effect.undefined });

export const layer = Layer.effect(
  UndoNotice,
  Effect.map(
    ProjectUndo.ProjectUndo,
    ({ notice }) =>
      (projectId, milestone) =>
        notice(projectId, milestone).pipe(
          Effect.timeoutOrElse({ duration: LIMIT_MS, orElse: () => Effect.undefined }),
        ),
  ),
);
