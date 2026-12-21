import {
  GameDesignImage,
  resolveProjectProviderInstanceEnabled,
  type GameCardResponse,
  type GameDirection,
  type GameEvidence,
  type ProjectId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import { avoidGeneratedImage, enabledGameSkill } from "@t3tools/shared/gameSkills";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Content suffix keeps an earlier concept intact on regeneration.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Refuse links and check the opened descriptor before touching any bytes.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Compare against the native canonical project root.
import * as NodePath from "node:path";
import { cardResponse } from "../provider/CodexGameCards.ts";
import type * as ServerSettings from "../serverSettings.ts";
import { evidenceExcerpt } from "./HistorianEvidence.ts";
import { sameWrittenRecord } from "./HistorianImages.ts";

const isImage = Schema.is(GameDesignImage);
const folder = ".glitchless-art";
const maxBytes = 6 * 1024 * 1024;

export type HistorianRender = (input: {
  prompt: string;
  references: readonly string[];
  id: string;
}) => Effect.Effect<string | undefined>;

type Account = Pick<
  ProviderInstance,
  "instanceId" | "driverKind" | "enabled" | "storyboardImage"
> & {
  snapshot: Pick<ProviderInstance["snapshot"], "getSnapshot">;
};
type Context = {
  instances: {
    listInstances: Effect.Effect<readonly Account[]>;
    getInstance: (id: ProviderInstanceId) => Effect.Effect<Account | undefined>;
  };
  settings: Pick<ServerSettings.ServerSettingsService["Service"], "getSettings">;
  projectId: ProjectId;
  preferred: ProviderInstanceId;
  cwd: string;
  evidence: readonly GameEvidence[];
  saved?: GameDirection;
};

// Selection is pinned for the round. Never fall back to another account
// if the creator disables this provider or its image skill mid-generation.
const eligible = Effect.fn("HistorianArt.eligible")(function* (ctx: Context, account: Account) {
  if (!account.enabled || account.driverKind !== "codex" || !account.storyboardImage) return false;
  const current = yield* ctx.settings.getSettings;
  const project = resolveProjectSettings(current, ctx.projectId).settings;
  const direction = current.projectSettingsOverrides[ctx.projectId]?.gameDirection;
  if (
    (ctx.saved && !sameWrittenRecord(ctx.saved, direction)) ||
    !resolveProjectProviderInstanceEnabled(current, ctx.projectId, account.instanceId) ||
    !enabledGameSkill("codex-image-generation", project.disabledSkills) ||
    avoidGeneratedImage(direction?.instructions?.text ?? "")
  )
    return false;
  const state = yield* account.snapshot.getSnapshot;
  return (
    state.status === "ready" &&
    state.auth.status === "authenticated" &&
    state.auth.type === "chatgpt" &&
    !state.auth.endpoint &&
    state.availability !== "unavailable" &&
    !exhaustedUsageWindow(state, DateTime.toEpochMillis(yield* DateTime.now))
  );
});

async function projectRoot(cwd: string) {
  if (!NodePath.isAbsolute(cwd) || !(await NodeFSP.lstat(cwd)).isDirectory()) return;
  const root = await NodeFSP.realpath(cwd);
  if (root !== NodePath.parse(root).root) return root;
}

async function usableFolder(root: string) {
  const dir = NodePath.join(root, folder);
  if ((await NodeFSP.realpath(root)) !== root) return false;
  const existing = await NodeFSP.lstat(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  return !existing || (existing.isDirectory() && (await NodeFSP.realpath(dir)) === dir);
}

// Bound the read even if an asset is replaced or grows during generation.
async function reference(root: string, name: string) {
  if (!isImage(name)) return;
  const file = NodePath.join(root, name);
  if ((await NodeFSP.realpath(file)) !== file) return;
  const info = await NodeFSP.lstat(file);
  if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > maxBytes) return;
  const handle = await NodeFSP.open(
    file,
    NodeFSP.constants.O_RDONLY | NodeFSP.constants.O_NOFOLLOW | NodeFSP.constants.O_NONBLOCK,
  );
  try {
    const opened = await handle.stat();
    if (
      info.dev !== opened.dev ||
      info.ino !== opened.ino ||
      opened.nlink !== 1 ||
      (await NodeFSP.realpath(file)) !== file
    )
      return;
    const bytes = Buffer.alloc(info.size);
    const read = await handle.read(bytes, 0, bytes.length, 0);
    if (read.bytesRead !== bytes.length) return;
    const image = cardResponse(bytes);
    if (image.type === "ready") return `data:${image.mime};base64,${image.image}`;
  } finally {
    await handle.close();
  }
}

async function save(
  root: string,
  id: string,
  response: Extract<GameCardResponse, { type: "ready" }>,
) {
  if (response.image.length > 8_388_608) return;
  const bytes = Buffer.from(response.image, "base64");
  const image = cardResponse(bytes);
  if (image.type !== "ready" || image.mime !== response.mime || image.image !== response.image)
    return;
  const key = NodeCrypto.createHash("sha256").update(bytes).digest("hex").slice(0, 12);
  const name = folder + "/historian-" + id + "-" + key + "." + image.mime.slice(6);
  if (!isImage(name)) return;
  const dir = NodePath.join(root, folder);
  if ((await NodeFSP.realpath(root)) !== root) return;
  await NodeFSP.mkdir(dir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  if (!(await NodeFSP.lstat(dir)).isDirectory() || (await NodeFSP.realpath(dir)) !== dir) return;
  const file = NodePath.join(root, name);
  const handle = await NodeFSP.open(file, "wx", 0o600);
  try {
    const opened = await handle.stat();
    const check = await NodeFSP.lstat(file);
    if (
      !check.isFile() ||
      check.dev !== opened.dev ||
      check.ino !== opened.ino ||
      opened.nlink !== 1 ||
      (await NodeFSP.realpath(file)) !== file
    )
      return;
    await handle.writeFile(bytes);
    return name;
  } finally {
    await handle.close();
  }
}

// The model cannot name arbitrary files. Only verified captures, owner-kept
// artwork and the result of this round's first illustration can leave Build.
export const makeHistorianArt = Effect.fn("GameHistorian.makeArt")(
  function* (ctx: Context) {
    const accounts = yield* ctx.instances.listInstances;
    const preferred = accounts.find(
      (a) => a.driverKind === "codex" && a.instanceId === ctx.preferred,
    );
    const available: Account[] = [];
    for (const account of preferred ? [preferred] : accounts)
      if (yield* eligible(ctx, account)) available.push(account);
    const chosen =
      available.find((a) => a.instanceId === "codex") ??
      (available.length === 1 ? available[0] : undefined);
    if (!chosen) return;
    const root = yield* Effect.promise(() => projectRoot(ctx.cwd).catch(() => undefined));
    if (!root) return;
    const allowed = new Set(
      ctx.evidence.flatMap((entry) =>
        (entry.kind === "keep" || entry.kind === "capture") && entry.image ? [entry.image] : [],
      ),
    );
    const requested = new Set<string>();
    const render: HistorianRender = Effect.fn("GameHistorian.renderConcept")(
      function* ({ prompt, references, id }: Parameters<HistorianRender>[0]) {
        if (
          !/^[A-Za-z0-9_-]{1,64}$/.test(id) ||
          requested.has(id) ||
          references.length > 3 ||
          references.some((file) => !allowed.has(file)) ||
          prompt.length > 1800
        )
          return;
        const subject = evidenceExcerpt(prompt, 1800);
        if (!subject || subject.includes("/") || avoidGeneratedImage(subject)) return;
        requested.add(id);
        const account = yield* ctx.instances.getInstance(chosen.instanceId);
        if (!account?.storyboardImage || account !== chosen || !(yield* eligible(ctx, account)))
          return;
        if (!(yield* Effect.promise(() => usableFolder(root).catch(() => false)))) return;
        const data = yield* Effect.forEach(references, (name) =>
          Effect.promise(() => reference(root, name).catch(() => undefined)),
        );
        const images = data.filter((url) => url !== undefined);
        if (images.length !== references.length) return;
        const output = yield* account.storyboardImage({ prompt: subject, references: images });
        if (output.type !== "ready" || !(yield* eligible(ctx, account))) return;
        const file = yield* Effect.promise(() => save(root, id, output).catch(() => undefined));
        if (file) allowed.add(file);
        return file;
      },
      Effect.catchCause(() => Effect.undefined),
    );
    return render;
  },
  Effect.orElseSucceed(() => undefined),
);
