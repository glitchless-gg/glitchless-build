import { useAtomValue } from "@effect/atom-react";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  type EnvironmentId,
  type PlayableCheckpoint,
  type ProjectId,
  type PlayableSnapshot,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { use, useEffect, useEffectEvent, useRef, useState } from "react";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { toastManager } from "../ui/toast";
import { playEdition, playVersion, type StudySettings } from "./storyboard";
import { GameContext } from "./gameContext";
import { gamePagePath } from "./playTarget";
import { requestGameUsage, type GameLaunch } from "./gameUsage";

const denied = Atom.make(false);

export function useCheckpointAccess(id?: EnvironmentId) {
  const granted = useAtomValue(id ? projectEnvironment.playable.permissionAtom(id) : denied);
  const read = useEnvironmentScope(id ?? null, AuthFilesystemReadScope);
  const write = useEnvironmentScope(id ?? null, AuthFilesystemWriteScope);
  const checkpoint = useAtomCommand(projectEnvironment.playable, { reportFailure: false });
  return granted && read && write ? checkpoint : null;
}

export type PlayCopy = PlayableSnapshot & {
  usage?: GameLaunch | undefined;
  label: string;
  commit?: string;
  version?: string;
  latestAtLaunch: number;
};

type Job = { scope: string; release?: () => void };
type Target = { environmentId: EnvironmentId; id: ProjectId };

export function useBuildCopies(
  scope: string,
  project: Target | undefined,
  thread: string | undefined,
  hasHistory: boolean,
  onReady: (copy: PlayCopy, trial?: StudySettings) => void,
) {
  const gt = useGT();
  const routes = use(GameContext)?.playVersions;
  const checkpoint = useCheckpointAccess(project?.environmentId);
  const canReadHistory = !!checkpoint && hasHistory;
  const [history, setHistory] = useState<{ scope: string; items: readonly PlayableCheckpoint[] }>();
  const [loading, setLoading] = useState<string>();
  const job = useRef<Job | null>(null);
  const pending = useRef<Job | null>(null);
  if (loading && loading !== scope) setLoading(undefined);
  const items = canReadHistory && history?.scope === scope ? history.items : [];
  const latest = items[0];
  const remember = (saved: readonly PlayableCheckpoint[]) => {
    // A load check may save a newer build while the initial history request is in flight.
    setHistory((previous) => {
      const existing = previous?.scope === scope ? previous.items : [];
      const byCommit = new Map([...saved, ...existing].map((item) => [item.commit, item]));
      return {
        scope,
        items: [...byCommit.values()].sort((a, b) => b.number - a.number).slice(0, 40),
      };
    });
  };
  const load = useEffectEvent(async () => {
    if (!project || !checkpoint) return;
    const result = await checkpoint({
      environmentId: project.environmentId,
      input: { projectId: project.id, request: { action: "history" } },
    });
    if (result._tag === "Success") return result.value?.history;
  });
  const loaded = useEffectEvent((key: string, saved: readonly PlayableCheckpoint[]) => {
    if (scope === key) remember(saved);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Follow the private ref on checkout entry; newer load checks publish directly.
  useEffect(() => {
    if (!canReadHistory) return;
    let active = true;
    void load()
      .catch(() => undefined)
      .then((saved) => {
        if (active) loaded(scope, saved ?? []);
      });
    return () => {
      active = false;
    };
  }, [canReadHistory, scope]);

  const cancel = () => {
    pending.current = null;
    job.current?.release?.();
    job.current = null;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Release a private preview on thread switch, including requests that finish after unmount.
  useEffect(
    () => () => {
      if (pending.current?.scope === scope) pending.current = null;
      if (job.current?.scope === scope) {
        job.current.release?.();
        job.current = null;
      }
    },
    [scope],
  );

  const close = () => {
    cancel();
    setLoading(undefined);
  };
  const launch = async (target: PlayableCheckpoint | string, trial?: StudySettings) => {
    if (!project || !checkpoint || pending.current) return;
    const owner: Job = { scope };
    pending.current = owner;
    setLoading(scope);
    const environmentId = project.environmentId;
    const projectId = project.id;
    const usage =
      thread && typeof target !== "string"
        ? requestGameUsage(projectId, thread, {
            path: "",
            commit: target.commit,
            version: target.version,
          })
        : undefined;
    const request =
      typeof target === "string"
        ? { action: "snapshot" as const, path: target }
        : { action: "play" as const, commit: target.commit };
    const fail = (stale = false) => {
      if (owner !== pending.current) return;
      usage?.finish(stale ? "Wrong version" : "Failed");
      pending.current = null;
      setLoading(undefined);
      toastManager.add({
        type: "error",
        title: stale
          ? gt`The game changed during the copy. Try Snapshot again.`
          : request.action === "play"
            ? gt`Couldn’t open the saved copy. Your game is unchanged.`
            : gt`No snapshot yet. Try again when the game files are ready.`,
      });
    };
    try {
      const result = await checkpoint({ environmentId, input: { projectId, request } });
      const data = result._tag === "Success" ? result.value : null;
      const snapshot = data?.snapshot;
      if (!snapshot) return fail(data?.stale);
      const release = () => {
        void checkpoint({
          environmentId,
          input: { projectId, request: { action: "release", id: snapshot.id } },
        }).catch(() => {});
      };
      if (owner !== pending.current) return release();
      if (
        !gamePagePath(snapshot.path) ||
        !gamePagePath(snapshot.sourcePath) ||
        snapshot.kind !== (request.action === "play" ? "tested" : "wip")
      ) {
        release();
        return fail();
      }
      pending.current = null;
      job.current?.release?.();
      job.current = { scope, release };
      setLoading(undefined);
      usage?.copy(snapshot.sourcePath);
      const version =
        typeof target === "string"
          ? undefined
          : playVersion(routes, snapshot.sourcePath, target.version);
      const label = playEdition(routes, snapshot.sourcePath) ?? version;
      onReady(
        {
          ...snapshot,
          usage,
          ...(typeof target === "string"
            ? {}
            : { commit: target.commit, ...(version ? { version } : {}) }),
          // Replaying history should announce only builds finished after the switch.
          latestAtLaunch: Math.max(
            latest?.number ?? 0,
            typeof target === "string" ? 0 : target.number,
          ),
          label:
            typeof target === "string"
              ? gt`Snapshot · untested`
              : label
                ? gt`${{ version: label }} · loaded`
                : gt`Build ${{ number: target.number }}`,
        },
        trial,
      );
    } catch {
      fail();
    }
  };
  return {
    available: !!checkpoint,
    historyPending: canReadHistory && history?.scope !== scope,
    latest,
    history: items,
    remember,
    launch,
    close,
    busy: loading === scope,
  };
}
