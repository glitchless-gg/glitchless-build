import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  getNewProjectRepository,
  type NewProjectPublishTarget,
} from "@t3tools/client-runtime/operations/projects";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  dismissNewGame,
  completeFirstBuild,
  markNewGame,
  readyNewGame,
  type NewGameStart,
} from "../components/games/newGameStart";
import { seedNewGameCoordinator } from "../lib/seedDraftModelSelection";
import type { EnvironmentId, GameEngine, ScopedProjectRef } from "@t3tools/contracts";
import { msg } from "gt-react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { m } from "~/i18n/messages";
import { waitForProject } from "~/state/entities";
import { readEnvironment, readEnvironmentProviders } from "~/state/environments";
import { projectEnvironment } from "~/state/projects";
import { sourceControlEnvironment } from "~/state/sourceControl";
import { useAtomCommand } from "~/state/use-atom-command";
import { suggestAppAccessForRemote } from "../components/sourceControlAppAccessToast";

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : m(msg("An error occurred."));
}

export function useNewProject() {
  const createNew = useAtomCommand(projectEnvironment.createNew, { reportFailure: false });
  const publishRepository = useAtomCommand(sourceControlEnvironment.publishRepository, {
    reportFailure: false,
  });

  const publishNewRepository = async (input: {
    readonly environmentId: EnvironmentId;
    readonly workspaceRoot: string;
    readonly target: NewProjectPublishTarget;
  }) => {
    const { label } = input.target.definition;
    const result = await publishRepository({
      environmentId: input.environmentId,
      input: {
        cwd: input.workspaceRoot,
        provider: input.target.definition.kind,
        repository: getNewProjectRepository(input.target, input.workspaceRoot),
        visibility: "private",
      },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(msg`Could not create the ${{ label }} repository`),
            description: m(
              msg`${{ error: errorMessage(squashAtomCommandFailure(result)) }} Use Publish Repository in the Git menu to try again.`,
            ),
          }),
        );
      }
      return;
    }
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: m(msg`Published to ${{ label }}`),
        description: result.value.repository.nameWithOwner,
      }),
    );
    void suggestAppAccessForRemote(input.environmentId, result.value.remoteUrl);
  };

  return async (
    input: {
      readonly environmentId: EnvironmentId;
      readonly name: string;
      readonly includeGlitchless?: boolean;
      readonly gameEngine?: GameEngine;
      readonly gameStart?: NewGameStart;
      readonly publishTo: NewProjectPublishTarget | null;
    },
    openProject: (projectRef: ScopedProjectRef, project: EnvironmentProject) => Promise<boolean>,
  ): Promise<boolean> => {
    const result = await createNew({
      environmentId: input.environmentId,
      input: {
        name: input.name,
        includeGlitchless: input.includeGlitchless ?? true,
        gameEngine: input.gameEngine ?? "undecided",
      },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(msg("Could not create the project")),
            description: errorMessage(squashAtomCommandFailure(result)),
          }),
        );
      }
      return false;
    }

    const { projectId, workspaceRoot, commitError } = result.value;
    if (commitError !== undefined)
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: m(msg`Created ${{ name: input.name }}`),
          description: m(msg`Version history couldn’t start. ${{ error: commitError }}`),
        }),
      );
    if (input.publishTo) {
      void publishNewRepository({
        environmentId: input.environmentId,
        workspaceRoot,
        target: input.publishTo,
      });
    }

    const projectRef = scopeProjectRef(input.environmentId, projectId);
    // Wait for the stored project path; drafts use it as their key.
    const project = await waitForProject(projectRef).catch((error: unknown) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Failed to open project")),
          description: m(
            msg`${{ error: errorMessage(error) }} It will appear in the sidebar once this client catches up.`,
          ),
        }),
      );
      return null;
    });
    if (project === null) return true;
    if (input.gameStart) markNewGame(projectRef.environmentId, projectId, input.gameStart);
    const opened = await openProject(projectRef, project).catch((error: unknown) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Failed to open project")),
          description: errorMessage(error),
        }),
      );
      return false;
    });
    // A superseded navigation must not send a stale idea when reopened later.
    if (!opened) {
      dismissNewGame(projectRef.environmentId, projectId);
      completeFirstBuild(projectRef.environmentId, projectId);
      return true;
    }
    const settings = readEnvironment(projectRef.environmentId)?.serverConfig?.settings;
    const seeded =
      settings &&
      seedNewGameCoordinator(
        projectRef,
        {
          settings,
          providers: readEnvironmentProviders(projectRef.environmentId) ?? [],
        },
        input.gameStart,
      );
    readyNewGame(
      projectRef.environmentId,
      projectId,
      !seeded && !!(input.gameStart?.lead || input.gameStart?.crew),
    );
    return true;
  };
}
