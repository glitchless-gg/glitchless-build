import {
  AuthDiagnosticsReadScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type WrappedHistory,
  type WrappedHistoryInput,
  sessionGrantsScope,
} from "@t3tools/contracts";
import {
  buildWrappedReport,
  type WrappedReport,
  type WrappedSource,
} from "@t3tools/shared/wrappedReport";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentPresentation } from "../connection/presentation.ts";
import type { createEnvironmentSessionAtoms } from "./session.ts";

/**
 * What a computer adds to Wrapped. `outdated` runs a Build from before Wrapped, and `denied` is
 * connected without permission to read its history.
 */
export type WrappedComputerStatus =
  | "ready"
  | "loading"
  | "offline"
  | "outdated"
  | "denied"
  | "failed";

export interface WrappedComputer {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly status: WrappedComputerStatus;
}

export interface WrappedView {
  readonly computers: ReadonlyArray<WrappedComputer>;
  /** Nothing to show yet. It ends once every computer answered, or a slow one had its chance. */
  readonly isPending: boolean;
  /** Some computer is still being read, so the report can still grow. */
  readonly isLoading: boolean;
  /** Everything the ready computers know, as one year. Null while pending or when none is ready. */
  readonly report: WrappedReport | null;
}

export interface WrappedAtomOptions {
  readonly presentationsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>;
  readonly sessionStateAtom: ReturnType<typeof createEnvironmentSessionAtoms>["sessionStateAtom"];
  readonly wrappedHistory: (target: {
    readonly environmentId: EnvironmentId;
    readonly input: WrappedHistoryInput;
  }) => Atom.Atom<AsyncResult.AsyncResult<WrappedHistory, unknown>>;
}

/** How long the page waits for every computer before it starts without the rest. */
const PATIENCE = "5 seconds";

export function createWrappedViewAtom(options: WrappedAtomOptions) {
  const family = Atom.family((key: string) => {
    const [year, timeZone] = JSON.parse(key) as [number, string];
    // Adding up a year is slow with many computers, and this follows every connection's changes.
    let built: {
      readonly sources: ReadonlyArray<WrappedSource>;
      readonly report: WrappedReport;
    } | null = null;
    const buildReport = (sources: ReadonlyArray<WrappedSource>) => {
      if (
        built?.sources.length !== sources.length ||
        sources.some(({ history }, index) => history !== built?.sources[index]?.history)
      ) {
        const now = DateTime.toEpochMillis(DateTime.nowUnsafe());
        built = { sources, report: buildWrappedReport(sources, { year, timeZone, now }) };
      }
      return built.report;
    };
    const patienceAtom = Atom.make(Effect.sleep(PATIENCE));
    return Atom.make((get): WrappedView => {
      const sources: WrappedSource[] = [];
      const read = (
        environmentId: EnvironmentId,
        { connection, serverConfig }: EnvironmentPresentation,
      ): WrappedComputerStatus => {
        const isConnected = connection.phase === "connected";
        const session = isConnected ? get(options.sessionStateAtom(environmentId)) : null;
        if (session !== null) {
          if (AsyncResult.isFailure(session)) return "failed";
          if (!AsyncResult.isSuccess(session) || serverConfig === null) return "loading";
          if (
            !sessionGrantsScope(session.value, AuthDiagnosticsReadScope) ||
            !sessionGrantsScope(session.value, AuthOrchestrationReadScope)
          )
            return "denied";
          if (!serverConfig.environment.capabilities.wrapped) return "outdated";
        }
        // A saved year still answers for a computer that is offline now.
        const result = get(options.wrappedHistory({ environmentId, input: { year } }));
        if (AsyncResult.isSuccess(result)) {
          sources.push({ environmentId, history: result.value });
          return "ready";
        }
        // Build does not wait for a computer that is often asleep.
        if (!isConnected)
          return connection.phase === "connecting" && serverConfig?.environment.alwaysOn !== false
            ? "loading"
            : "offline";
        return AsyncResult.isInitial(result) || result.waiting ? "loading" : "failed";
      };
      const computers = Array.from(
        get(options.presentationsAtom),
        ([environmentId, presentation]): WrappedComputer => ({
          environmentId,
          label: presentation.entry.target.label,
          status: read(environmentId, presentation),
        }),
      );
      const isLoading = computers.some(({ status }) => status === "loading");
      const isPending =
        isLoading && (sources.length === 0 || !AsyncResult.isSuccess(get(patienceAtom)));
      return {
        computers,
        isPending,
        isLoading,
        report: isPending || sources.length === 0 ? null : buildReport(sources),
      };
    }).pipe(Atom.withLabel(`wrapped:${key}`));
  });
  return (year: number, timeZone: string) => family(JSON.stringify([year, timeZone]));
}
