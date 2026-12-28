import {
  OrchestratorMcpFailure,
  PROJECT_UNDO_NAME_MAX_LENGTH,
  type ProjectId,
  ProjectUndoChange,
  type ProjectUndoProblem,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ProjectUndo from "../../../checkpointing/ProjectUndo.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpClientInput from "../../McpClientInput.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { unavailable } from "../../threadAccess.ts";
import type { ProjectToolkit } from "./tools.ts";

type UndoUpdate = NonNullable<
  (typeof ProjectToolkit.tools.t3_project_update.parametersSchema)["Type"]["undo"]
>;

const PROBLEMS: Record<ProjectUndoProblem, string> = {
  "no-repository": "This project keeps no undo history because it does not use Git.",
  "invalid-folder":
    "Name a folder inside the project, from the project's folder. It cannot be the project itself, a file, a link or a repository of its own.",
  busy: "Other work is running in this project. Try again when it is done.",
  "not-found": "There is no such saved point, skipped folder or temporary folder. Read undo again.",
  "nothing-to-keep": "Set undo.keep first, so a clean-up knows what to leave.",
  "tracked-files":
    "Git tracks files in that folder, so it is part of the game. It was not deleted.",
  "has-repository":
    "That folder holds a Git repository, which may have commits found nowhere else. It was not deleted.",
  "too-large": "This project's history is too large to work this out.",
  "timed-out": "Saving took too long. If undo keeps failing, turn on undo.repair and try again.",
  failed: "It did not work. Nothing else was changed.",
};

// Antigravity drops a tool call after three minutes, and the answer with it.
const IN_APP_WAIT = "150 seconds";

const WAITING_IN_CHAT =
  "Nobody has answered yet, so nothing was changed. The question stays in the chat. Do not ask again. Carry on with other work and mention it in your summary. When their answer arrives as a message, make this same call again.";

const refused = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const decodeChange = Schema.decodeUnknownEffect(ProjectUndoChange);
const encodeAsked = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      projectId: Schema.String,
      changes: Schema.Array(ProjectUndoChange),
      message: Schema.String,
    }),
  ),
);

const changesIn = (undo: UndoUpdate) => {
  const settings = {
    ...(undo.mode === undefined ? {} : { mode: undo.mode }),
    ...(undo.repair === undefined ? {} : { repair: undo.repair }),
    ...(undo.keep === undefined ? {} : { keep: undo.keep }),
  };
  return [
    ...(Object.keys(settings).length === 0 ? [] : [{ type: "settings", ...settings }]),
    ...(undo.markTemporary?.length
      ? [{ type: "skip", folders: undo.markTemporary, temporary: true }]
      : []),
    ...(undo.skip?.length ? [{ type: "skip", folders: undo.skip }] : []),
    ...(undo.unskip?.length ? [{ type: "unskip", folders: undo.unskip }] : []),
    ...(undo.markMerged?.length ? [{ type: "merged", folders: undo.markMerged }] : []),
    ...(undo.save === undefined ? [] : [{ type: "save", name: undo.save.trim() }]),
    ...(undo.cleanUp === undefined
      ? []
      : [{ type: "clean-up", preview: undo.cleanUp === "preview" }]),
    ...(undo.deletePoint === undefined ? [] : [{ type: "forget", id: undo.deletePoint }]),
    ...(undo.deleteFolder === undefined
      ? []
      : [{ type: "delete-folder", folder: undo.deleteFolder }]),
  ];
};

/** Makes the changes one call asks for, once a person has agreed to those that lose something. */
export const updateUndo = Effect.fn("ProjectToolkit.updateUndo")(function* (
  projectId: ProjectId,
  update: UndoUpdate,
  isCallersProject: boolean,
) {
  const undo = yield* ProjectUndo.ProjectUndo;
  const { thread } = yield* McpInvocationContext.McpInvocationContext;
  const changes = yield* Effect.forEach(changesIn(update), (change) =>
    decodeChange(change).pipe(
      Effect.mapError(() =>
        refused(
          change.type === "save"
            ? `A saved point needs a name of up to ${PROJECT_UNDO_NAME_MAX_LENGTH} characters.`
            : "That undo change is not valid.",
        ),
      ),
    ),
  );
  const questions: string[] = [];
  for (const change of changes) {
    const needed = yield* undo.approvalNeeded(projectId, change);
    if (needed.outcome === "problem") return yield* refused(PROBLEMS[needed.problem]);
    if (needed.question !== null) questions.push(needed.question);
  }
  if (questions.length > 0) {
    if (!isCallersProject) {
      const projects = yield* ProjectService.ProjectService;
      const project = yield* projects
        .getById(projectId)
        .pipe(
          Effect.mapError(unavailable),
          Effect.flatMap(Effect.fromOption),
          Effect.catchTags({ NoSuchElementError: () => Effect.fail(unavailable()) }),
        );
      questions.unshift(
        `This is about another project, “${project.title}” in ${project.workspaceRoot}.`,
      );
    }
    const message = questions.join("\n\n");
    // Agreeing to one thing is not agreeing to another, or to the same one grown larger.
    const state = encodeAsked({ projectId, changes, message });
    // Skipping a folder deletes nothing, so a yes that comes later is still safe to act on.
    const chat = changes.every(({ type }) => type === "skip") ? thread?.threadId : undefined;
    const later = chat === undefined ? undefined : yield* undo.laterAnswer(chat, state);
    if (later === "waiting") return yield* refused(WAITING_IN_CHAT);
    const answer =
      later === "yes"
        ? "accepted"
        : later === "no"
          ? "declined"
          : yield* McpClientInput.askApproval({
              key: "project-undo",
              state,
              message,
              wait: IN_APP_WAIT,
            });
    switch (answer) {
      case "accepted":
        break;
      case "asked":
        // Never read: the question is this call's answer.
        return yield* refused("Waiting for approval.");
      case "declined":
        return yield* refused("The user said no. Nothing was changed. Do not ask again this turn.");
      case "unanswered":
        return yield* refused(
          chat !== undefined && (yield* undo.askLater(chat, state, message))
            ? WAITING_IN_CHAT
            : "Nobody answered in time, so nothing was changed. Carry on with other work. In your summary, tell the user in one sentence what needs their OK, and ask again when they reply.",
        );
      default:
        return yield* refused(
          "Nothing was changed: this needs the user's own approval, which cannot be asked for here. They can do it in Project settings, under Undo history.",
        );
    }
  }
  let cleanUp: { readonly checkpoints: number; readonly freedBytes: number } | undefined;
  for (const change of changes) {
    const result = yield* undo.change(projectId, change, {
      by: "glitchy",
      ...(thread === undefined ? {} : { threadId: thread.threadId }),
    });
    if (result.outcome === "problem") return yield* refused(PROBLEMS[result.problem]);
    if (change.type === "clean-up") {
      cleanUp = { checkpoints: result.removed, freedBytes: result.freedBytes };
    }
  }
  return cleanUp === undefined ? {} : { cleanUp };
});

export const readUndo = Effect.fn("ProjectToolkit.readUndo")(function* (
  projectId: ProjectId,
  scan: boolean,
) {
  const status = yield* (yield* ProjectUndo.ProjectUndo).status(projectId, { scan });
  return status.outcome === "ready" ? { undo: status.undo } : {};
});
