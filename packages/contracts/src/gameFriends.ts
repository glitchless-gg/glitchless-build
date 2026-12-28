import * as Schema from "effect/Schema";

import { NonNegativeInt, ProjectId } from "./baseSchemas.ts";

/**
 * Shares one game with a friend through a private GitHub repository that Build makes and fills.
 * Nothing moves until a person asks for it, and only the game's own files travel.
 */
export const GameFriendsProblem = Schema.Literals([
  "no_git",
  "sign_in",
  "tool_failed",
  "not_found",
  "yourself",
  "refused",
  "public",
  "behind",
  "too_big",
  "disk_full",
  "offline",
  "busy",
  "missing_game",
  "failed",
]);
export type GameFriendsProblem = typeof GameFriendsProblem.Type;

export class GameFriendsError extends Schema.TaggedError<GameFriendsError>()("GameFriendsError", {
  reason: GameFriendsProblem,
  message: Schema.String,
}) {}

const GitHubName = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/));
const GitHubRepository = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9-]{1,39}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/),
);

/** What still stands between this computer and GitHub. */
export const GameFriendsSetup = Schema.Union([
  Schema.Struct({ type: Schema.Literal("checking") }),
  /** `install` says Build can start the install itself. */
  Schema.Struct({ type: Schema.Literal("needs-git"), install: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("installing-git") }),
  Schema.Struct({ type: Schema.Literal("signed-out") }),
  Schema.Struct({ type: Schema.Literal("preparing") }),
  Schema.Struct({ type: Schema.Literal("code"), code: Schema.String, url: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("failed"),
    reason: GameFriendsProblem,
    message: Schema.String,
  }),
  Schema.Struct({ type: Schema.Literal("ready"), login: Schema.String }),
]);
export type GameFriendsSetup = typeof GameFriendsSetup.Type;

export const GameFriend = Schema.Struct({
  login: Schema.String,
  /** An invited friend has not accepted yet. */
  joined: Schema.Boolean,
});

export const GameFriendsShare = Schema.Struct({
  repository: Schema.String,
  /** Whether this person made the shared copy, so they decide who is in it. */
  owner: Schema.Boolean,
  friends: Schema.Array(GameFriend),
  syncedAt: Schema.NullOr(Schema.String),
  /** A friend sent changes this computer does not have. */
  waiting: Schema.Boolean,
  /** Agent settings a friend changed. They can run commands, so they wait for a yes. */
  held: Schema.Array(Schema.String),
});
export type GameFriendsShare = typeof GameFriendsShare.Type;

export const GameFriendsJob = Schema.Struct({
  action: Schema.Literals(["share", "send", "get", "join"]),
  progress: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("working"),
      step: Schema.Literals(["checking", "saving", "uploading", "downloading", "placing"]),
      percent: Schema.NullOr(NonNegativeInt),
    }),
    Schema.Struct({
      type: Schema.Literal("done"),
      changed: NonNegativeInt,
      /** Files both people changed where Build put the two together. */
      merged: NonNegativeInt,
      /** Files both changed that could not be put together. This computer's version stayed. */
      clashes: Schema.Array(Schema.String),
      /** Folder in the game with the friend's versions, and files the friend deleted. */
      folder: Schema.NullOr(Schema.String),
      /** Whether undo has a saved point from just before. */
      saved: Schema.Boolean,
      projectId: ProjectId,
    }),
    Schema.Struct({
      type: Schema.Literal("failed"),
      reason: GameFriendsProblem,
      message: Schema.String,
    }),
  ]),
});
export type GameFriendsJob = typeof GameFriendsJob.Type;

export const GameFriendsWatchInput = Schema.Struct({
  /** Left out before a game exists, when joining a friend's. */
  projectId: Schema.optionalKey(ProjectId),
});
export const GameFriendsView = Schema.Struct({
  setup: GameFriendsSetup,
  share: Schema.NullOr(GameFriendsShare),
  job: Schema.NullOr(GameFriendsJob),
});
export type GameFriendsView = typeof GameFriendsView.Type;

/** What a first upload would send, shown before anyone agrees to it. */
export const GameFriendsPreview = Schema.Struct({
  files: NonNegativeInt,
  bytes: NonNegativeInt,
  /** GitHub refuses files this large. */
  tooLarge: Schema.Array(Schema.Struct({ path: Schema.String, size: NonNegativeInt })),
  /** Files that look like passwords or keys, or that the game's own ignore list leaves out. */
  private: NonNegativeInt,
  fits: Schema.Boolean,
});
export type GameFriendsPreview = typeof GameFriendsPreview.Type;

export const GameFriendsPerson = Schema.Struct({
  login: Schema.String,
  name: Schema.NullOr(Schema.String),
});
export type GameFriendsPerson = typeof GameFriendsPerson.Type;

/** A game a friend shared with this person. */
export const GameFriendsOffer = Schema.Struct({
  repository: Schema.String,
  title: Schema.String,
  from: Schema.String,
  /** Set while the invite is unanswered. */
  invitation: Schema.NullOr(NonNegativeInt),
});
export type GameFriendsOffer = typeof GameFriendsOffer.Type;

export const GameFriendsAction = Schema.Union([
  /** Asks GitHub who joined and whether a friend sent something. */
  Schema.Struct({ type: Schema.Literal("refresh"), projectId: Schema.optionalKey(ProjectId) }),
  /** The person has read the last result, so the next look starts clean. */
  Schema.Struct({ type: Schema.Literal("seen"), projectId: Schema.optionalKey(ProjectId) }),
  Schema.Struct({ type: Schema.Literal("install-git") }),
  Schema.Struct({ type: Schema.Literal("sign-in") }),
  Schema.Struct({ type: Schema.Literal("cancel-sign-in") }),
  Schema.Struct({ type: Schema.Literal("share"), projectId: ProjectId, friend: GitHubName }),
  Schema.Struct({ type: Schema.Literal("invite"), projectId: ProjectId, friend: GitHubName }),
  Schema.Struct({ type: Schema.Literal("remove"), projectId: ProjectId, friend: GitHubName }),
  Schema.Struct({ type: Schema.Literal("send"), projectId: ProjectId }),
  Schema.Struct({ type: Schema.Literal("get"), projectId: ProjectId }),
  Schema.Struct({
    type: Schema.Literal("settle-held"),
    projectId: ProjectId,
    use: Schema.Boolean,
    /** What the person was shown. Anything that arrived since still waits. */
    paths: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("join"),
    repository: GitHubRepository,
    title: Schema.String.check(Schema.isMaxLength(200)),
    invitation: Schema.NullOr(NonNegativeInt),
  }),
  /** Stops here only. The shared copy stays on GitHub and every game folder stays as it is. */
  Schema.Struct({ type: Schema.Literal("stop"), projectId: ProjectId }),
]);
export type GameFriendsAction = typeof GameFriendsAction.Type;
