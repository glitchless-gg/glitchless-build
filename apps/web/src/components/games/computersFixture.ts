import {
  BearerConnectionTarget,
  PrimaryConnectionTarget,
  type EnvironmentConnectionPhase,
} from "@t3tools/client-runtime/connection";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  type ServerConfig,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { environmentCatalog } from "../../connection/catalog";
import { environmentPresentations } from "../../state/presentation";

/** Seeds the connection list with the first computer as this one and the rest as saved remotes. */
export function seedComputers(
  computers: readonly {
    readonly id: EnvironmentId;
    readonly name: string;
    readonly phase?: EnvironmentConnectionPhase;
    readonly capabilities?: Partial<ServerConfig["environment"]["capabilities"]>;
    readonly settings?: Partial<ServerSettings>;
  }[],
) {
  const rows = computers.map(({ id, name, phase = "connected", capabilities, settings }, index) => {
    const base = { environmentId: id, label: name };
    const target =
      index === 0
        ? new PrimaryConnectionTarget({
            ...base,
            httpBaseUrl: location.origin,
            wsBaseUrl: "ws://localhost",
          })
        : new BearerConnectionTarget({ ...base, connectionId: id });
    const entry = { target, profile: Option.none(), enabled: true };
    // Only what the games UI reads from a computer's config.
    const serverConfig = {
      environment: {
        environmentId: id,
        label: name,
        platform: { os: "windows", arch: "x64" },
        capabilities: { gameSync: true, peerLinks: true, ...capabilities },
      },
      settings: { ...DEFAULT_SERVER_SETTINGS, ...settings },
    } as unknown as ServerConfig;
    return [
      id,
      {
        entry,
        connection: { phase, error: null, traceId: null },
        refusedRouteIds: [],
        serverConfig,
      },
    ] as const;
  });
  const fixed = { skipInitialRun: true };
  return [
    Atom.initialValue(
      environmentCatalog.catalogAtom,
      AsyncResult.success({
        isReady: true,
        entries: new Map(rows.map(([id, { entry }]) => [id, entry] as const)),
      }),
      fixed,
    ),
    Atom.initialValue(environmentPresentations.presentationsAtom, new Map(rows), fixed),
  ];
}
