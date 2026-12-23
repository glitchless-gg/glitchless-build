import * as Schema from "effect/Schema";

// Desktop IPC only. The local game key is never part of a Devin API request.
const game = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9:_-]{1,512}$/));
export const DevinOrgId = Schema.String.check(Schema.isPattern(/^org-[A-Za-z0-9_-]{1,256}$/));
export const DevinSessionId = Schema.String.check(Schema.isPattern(/^devin-[A-Za-z0-9_-]{1,256}$/));
const maxAcu = Schema.Int.check(Schema.isGreaterThan(0));
const prompt = Schema.String.check(Schema.isMaxLength(65_536), Schema.isPattern(/\S/));
// Only self-contained Build versions qualify. A project root can include other games and drafts.
export const DevinVersionEntry = Schema.String.check(
  Schema.isMaxLength(512),
  Schema.isPattern(
    /^playable-[a-zA-Z0-9_-]+\/(?:index\.html|project\.godot|ProjectSettings\/ProjectVersion\.txt|[a-zA-Z0-9_ -]+\.(?:uproject|rbxlx?))$/,
  ),
);
const selection = Schema.String.check(Schema.isPattern(/^[a-f0-9-]{32,64}$/));
const proposal = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const boundSession = { game, sessionId: DevinSessionId };
export const DevinFilePreview = Schema.Struct({
  game,
  selection,
  folder: Schema.String,
  files: Schema.Array(Schema.String),
  bytes: Schema.Int,
  skipped: Schema.Int,
});
export type DevinFilePreview = typeof DevinFilePreview.Type;

export const DevinSessionReport = Schema.Struct({
  ...boundSession,
  reply: Schema.String.check(Schema.isMaxLength(16384)),
  files: Schema.Array(Schema.String.check(Schema.isMaxLength(256))).check(Schema.isMaxLength(50)),
  partial: Schema.Boolean,
});
export type DevinSessionReport = typeof DevinSessionReport.Type;

export const DevinCloudEvent = Schema.Struct({
  sessionId: DevinSessionId,
  type: Schema.Literals([
    "connecting",
    "connected",
    "offline",
    "working",
    "waiting",
    "finished",
    "failed",
    "uncertain",
    "text",
    "tool",
  ]),
  text: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
});
export type DevinCloudEvent = typeof DevinCloudEvent.Type;
export const DevinRepo = Schema.String.check(
  Schema.isMaxLength(256),
  Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9-]*\/(?!\.{1,2}$)[a-zA-Z0-9._-]+$/),
);
const platform = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(256),
  Schema.isTrimmed(),
  Schema.isPattern(/^[^\p{Cc}]+$/u),
);
const target = {
  game,
  repo: Schema.optionalKey(DevinRepo),
  platform: Schema.optionalKey(platform),
  maxAcu,
};

export const DevinCloudRequest = Schema.Union([
  Schema.Struct({ type: Schema.Literal("state") }),
  Schema.Struct({
    type: Schema.Literal("connect"),
    orgId: DevinOrgId,
    token: Schema.String.check(Schema.isPattern(/^cog_[!-~]{1,4092}$/)),
  }),
  Schema.Struct({ type: Schema.Literal("disconnect") }),
  Schema.Struct({
    type: Schema.Literal("preview"),
    game,
    managedOnly: Schema.optionalKey(Schema.Literal(true)),
    initialPath: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
    version: Schema.optionalKey(
      Schema.Struct({
        environmentId: Schema.String,
        workspaceRoot: Schema.String.check(Schema.isMaxLength(4096)),
        entry: DevinVersionEntry,
      }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("start"),
    orgId: DevinOrgId,
    proposal: Schema.optionalKey(proposal),
    fromChat: Schema.optionalKey(Schema.Literal(true)),
    ...target,
    prompt,
    selection: Schema.optionalKey(selection),
    additional: Schema.optionalKey(Schema.Array(prompt).check(Schema.isMaxLength(3))),
    alongside: Schema.optionalKey(Schema.Array(DevinSessionId)),
  }),
  Schema.Struct({ type: Schema.Literal("report"), ...boundSession }),
  Schema.Struct({ type: Schema.Literal("watch"), ...boundSession }),
  Schema.Struct({ type: Schema.Literal("unwatch"), ...boundSession }),
  Schema.Struct({ type: Schema.Literal("message"), ...boundSession, orgId: DevinOrgId, prompt }),
  Schema.Struct({ type: Schema.Literal("clearPending"), game, orgId: DevinOrgId }),
  Schema.Struct({ type: Schema.Literal("link"), ...boundSession, orgId: DevinOrgId }),
  Schema.Struct({ type: Schema.Literal("refresh"), game, sessionId: DevinSessionId }),
  Schema.Struct({ type: Schema.Literal("stop"), game, sessionId: DevinSessionId }),
  Schema.Struct({ type: Schema.Literal("forget"), game, sessionId: DevinSessionId }),
]);
export type DevinCloudRequest = typeof DevinCloudRequest.Type;

export const DevinCloudStatus = Schema.Literals([
  "running",
  "waiting",
  "finished",
  "stopped",
  "blocked",
  "failed",
  "missing",
  "unknown",
]);
export type DevinCloudStatus = typeof DevinCloudStatus.Type;

export const DevinPullRequest = Schema.String.check(
  Schema.isPattern(
    /^https:\/\/github\.com\/[A-Za-z0-9-]+\/(?!\.{1,2}\/)[A-Za-z0-9._-]+\/pull\/[1-9]\d*$/,
  ),
);

export const DevinCloudSession = Schema.Struct({
  ...target,
  proposal: Schema.optionalKey(proposal),
  // A recovered session may not report the limit originally requested.
  maxAcu: Schema.optionalKey(maxAcu),
  slot: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  sessionId: DevinSessionId,
  url: Schema.String.check(
    Schema.isPattern(/^https:\/\/app\.devin\.ai\/sessions\/[A-Za-z0-9_-]+$/),
  ),
  status: DevinCloudStatus,
  acu: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  pullRequest: Schema.optionalKey(DevinPullRequest),
  updatedAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type DevinCloudSession = typeof DevinCloudSession.Type;

export const DevinCloudState = Schema.Struct({
  connected: Schema.Boolean,
  persistent: Schema.Boolean,
  orgId: Schema.optionalKey(DevinOrgId),
  sessions: Schema.Array(DevinCloudSession),
  pending: Schema.optionalKey(Schema.Array(game)),
});
export type DevinCloudState = typeof DevinCloudState.Type;

export const DevinCloudError = Schema.Literals([
  "invalid",
  "auth",
  "denied",
  "missing",
  "limit",
  "unavailable",
  "uncertain",
  "delivery",
  "files",
  "changed",
  "tooLarge",
  "storage",
  "busy",
  "disconnected",
]);
export type DevinCloudError = typeof DevinCloudError.Type;

export const DevinCloudResult = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    state: DevinCloudState,
    preview: Schema.optionalKey(DevinFilePreview),
    report: Schema.optionalKey(DevinSessionReport),
  }),
  Schema.Struct({ ok: Schema.Literal(false), error: DevinCloudError }),
]);
export type DevinCloudResult = typeof DevinCloudResult.Type;
