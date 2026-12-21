import type { PlayableSnapshot } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";
import { readFileRevision } from "./MediaFile.ts";

const MAX_TRACKED_DOCUMENTS = 64;
export const MAX_TRACKED_FILES_PER_DOCUMENT = 256;
const REVISION_READ_CONCURRENCY = 8;
const MAX_SNAPSHOTS = 6;
const MAX_SNAPSHOT_BYTES = 1024 * 1024 * 1024;
// Active previews renew their signed URL every 30 minutes. A disconnected client
// gets longer than a signed URL's lifetime before we retire its orphaned copy.
const SNAPSHOT_IDLE_MS = 90 * 60_000;

const makeSnapshots = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const copies = new Map<
    string,
    { owner: string; cwd: string; bytes: number; expiresAt: number }
  >();
  const release = Effect.fn("WorkspacePreviewRevisions.release")(function* (
    owner: string,
    id: string,
  ) {
    const copy = copies.get(id);
    if (!copy || copy.owner !== owner) return;
    yield* fs.remove(copy.cwd, { recursive: true, force: true });
    copies.delete(id);
  }, Effect.ignore());
  const clear = Effect.fn("WorkspacePreviewRevisions.clear")(function* (before: number) {
    for (const [id, copy] of copies) if (copy.expiresAt <= before) yield* release(copy.owner, id);
  });
  yield* Effect.addFinalizer(() => clear(Infinity));
  // Renew and prune on use instead of keeping an idle timer running.
  const touch = Effect.fn("WorkspacePreviewRevisions.touch")(function* (root: string) {
    if (!copies.size) return;
    const now = yield* Clock.currentTimeMillis;
    yield* clear(now);
    for (const copy of copies.values())
      if (copy.cwd === root) copy.expiresAt = now + SNAPSHOT_IDLE_MS;
  });
  const begin = Effect.fn("WorkspacePreviewRevisions.begin")(function* (
    owner: string,
    canonicalRoot: string,
    kind: PlayableSnapshot["kind"],
    sourcePath: string,
  ) {
    yield* clear(yield* Clock.currentTimeMillis);
    const id = yield* random.uuidV4();
    let published = false;
    const directory = yield* Effect.acquireRelease(
      fs.makeTempDirectory({ prefix: "glitchless-playtest-" }),
      (dir, exit) => {
        if (published && Exit.isSuccess(exit)) return Effect.void;
        copies.delete(id);
        return fs.remove(dir, { recursive: true, force: true }).pipe(Effect.ignore);
      },
    );
    const cwd = yield* fs.realPath(directory);
    if (copies.size >= MAX_SNAPSHOTS || isWithinRoot(path, cwd, canonicalRoot)) return null;
    const copy = { owner, cwd, bytes: 0, expiresAt: Infinity };
    copies.set(id, copy);
    const reserve = (bytes: number) => {
      let occupied = 0;
      for (const item of copies.values()) occupied += item.bytes;
      if (bytes + occupied > MAX_SNAPSHOT_BYTES) return false;
      copy.bytes += bytes;
      return true;
    };
    const publish = Effect.gen(function* () {
      yield* touch(cwd);
      published = true;
      return { id, cwd, sourcePath, kind, path: "index.html" } satisfies PlayableSnapshot;
    });
    return { cwd, reserve, publish };
  });
  return { begin, release, touch };
});

/** One opened HTML page: the canonical workspace root and the page's path below it. */
export interface PreviewDocument {
  readonly workspaceRoot: string;
  readonly entryRelativePath: string;
}

interface DocumentState {
  version: number;
  /** The page loads more files than are tracked, so no revision can speak for it. */
  overflowed: boolean;
  /** What each file the page asked for looked like when last compared; null while it is missing. */
  readonly files: Map<string, string | null>;
  /** Reads are recorded one batch at a time, so an older read never overwrites a newer one. */
  readonly comparing: Semaphore.Semaphore;
}

/**
 * Tells an unchanged HTML preview from an edited one. A page's revision covers the page and the
 * files it has requested, and no other file: an edit elsewhere, even next to it, leaves it alone.
 */
export class WorkspacePreviewRevisions extends Context.Service<
  WorkspacePreviewRevisions,
  {
    readonly snapshots: Effect.Success<typeof makeSnapshots>;
    /** Undefined when the page cannot be tracked; the client then reloads on workspace changes. */
    readonly revision: (document: PreviewDocument) => Effect.Effect<string | undefined>;
    /** Only dependencies observed by the preview server, never a file list supplied by a game. */
    readonly filesAt: (
      document: PreviewDocument,
      revision: string,
    ) => Effect.Effect<ReadonlyMap<string, string | null> | null>;
    /** Records a file the page requested, found or not, as part of the page. */
    readonly observe: (document: PreviewDocument, relativePath: string) => Effect.Effect<void>;
  }
>()("t3/assets/WorkspacePreviewRevisions") {}

const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const snapshots = yield* makeSnapshots;
  // Tracked files are forgotten on restart, so revisions from an earlier process must not match.
  const processId = yield* (yield* SecureRandom.SecureRandom).uuidV4();
  // Insertion order is recency: the least recently minted document is dropped first.
  const documents = new Map<string, DocumentState>();
  // One counter for all documents, so a document tracked again never repeats a revision.
  let versions = 0;

  const documentKey = (document: PreviewDocument) =>
    JSON.stringify([document.workspaceRoot, document.entryRelativePath]);

  const record = (state: DocumentState, relativePath: string, revision: string | null) => {
    if (!state.files.has(relativePath)) {
      if (state.files.size >= MAX_TRACKED_FILES_PER_DOCUMENT) state.overflowed = true;
      else state.files.set(relativePath, revision);
      return;
    }
    if (state.files.get(relativePath) === revision) return;
    state.files.set(relativePath, revision);
    state.version = ++versions;
  };

  const revision = Effect.fn("WorkspacePreviewRevisions.revision")(function* (
    document: PreviewDocument,
  ) {
    yield* snapshots.touch(document.workspaceRoot);
    const key = documentKey(document);
    const state = documents.get(key) ?? {
      version: ++versions,
      overflowed: false,
      files: new Map<string, string | null>(),
      comparing: Semaphore.makeUnsafe(1),
    };
    documents.delete(key);
    documents.set(key, state);
    if (documents.size > MAX_TRACKED_DOCUMENTS) {
      for (const oldest of documents.keys()) {
        documents.delete(oldest);
        break;
      }
    }
    return yield* state.comparing.withPermits(1)(
      Effect.gen(function* () {
        const relativePaths = [...new Set([document.entryRelativePath, ...state.files.keys()])];
        const revisions = yield* Effect.forEach(
          relativePaths,
          (relativePath) => readFileRevision(path.join(document.workspaceRoot, relativePath)),
          { concurrency: REVISION_READ_CONCURRENCY },
        );
        for (const [index, relativePath] of relativePaths.entries()) {
          record(state, relativePath, revisions[index] ?? null);
        }
        return state.overflowed ? undefined : `${processId}:${state.version}`;
      }),
    );
  });

  const observe = Effect.fn("WorkspacePreviewRevisions.observe")(function* (
    document: PreviewDocument,
    relativePath: string,
  ) {
    // A document nobody minted here gets a new revision on its next mint, which reloads it.
    const state = documents.get(documentKey(document));
    if (state === undefined) return;
    yield* state.comparing.withPermits(1)(
      Effect.map(readFileRevision(path.join(document.workspaceRoot, relativePath)), (revision) =>
        record(state, relativePath, revision),
      ),
    );
  });

  const filesAt = Effect.fn("WorkspacePreviewRevisions.filesAt")(function* (
    document: PreviewDocument,
    expected: string,
  ) {
    if ((yield* revision(document)) !== expected) return null;
    const state = documents.get(documentKey(document));
    return state && !state.overflowed && expected === `${processId}:${state.version}`
      ? new Map(state.files)
      : null;
  });

  return WorkspacePreviewRevisions.of({ revision, observe, filesAt, snapshots });
});

export const layer = Layer.effect(WorkspacePreviewRevisions, make);
