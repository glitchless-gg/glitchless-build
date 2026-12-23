import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProviderModel,
} from "@t3tools/contracts";
import {
  preferredCoordinator,
  crewWithWorkers,
  crewForMessage,
  moreWorkerOptions,
  workerOptions,
} from "./gameCoordinator";
import { it, expect } from "vite-plus/test";
import { crewAtLaunch } from "./crewChoice";
const lead = ProviderInstanceId.make("lead");
const reviewer = ProviderInstanceId.make("other");
const choice = { mode: "swarm" as const, reviewer };
const entry = {
  enabled: true,
  installed: true,
  isAvailable: true,
  status: "ready" as const,
  instanceId: reviewer,
};

it("prefers Neon High for coordination and the latest Opus for the Historian and uses only advertised workers", () => {
  const provider = (driver: string, slug: string) => ({
    ...entry,
    instanceId: ProviderInstanceId.make(driver),
    driverKind: ProviderDriverKind.make(driver),
    models: [
      { slug, name: slug, capabilities: null, isCustom: false } satisfies ServerProviderModel,
    ],
  });
  const google = provider("antigravity", "gemini-4-neon-high");
  const medium = provider("antigravity", "gemini-4-neon-medium");
  const other = {
    ...provider("antigravity", "gemini-pro-orchestrator-neon"),
    instanceId: ProviderInstanceId.make("other-agi"),
  };
  const astra = provider("codex", "gpt-6.3-astra");
  const opus = provider("claudeAgent", "claude-opus-5-5");
  expect(preferredCoordinator([other])).toBeNull();
  expect(preferredCoordinator([{ ...google, installed: false }])).toBeNull();
  const catalog = [
    opus,
    other,
    {
      ...google,
      models: [
        ...medium.models,
        ...provider("antigravity", "gemini-4-neon-xhigh").models,
        ...google.models,
      ],
    },
    astra,
  ];
  const selection = preferredCoordinator(catalog);
  expect(selection).toEqual({ instanceId: google.instanceId, model: "gemini-4-neon-high" });
  for (const unavailable of [
    medium,
    other,
    { ...google, status: "error" as const },
    { ...google, models: google.models.map((m) => ({ ...m, isCustom: true })) },
  ]) {
    expect(preferredCoordinator([unavailable, opus])).toEqual({
      instanceId: opus.instanceId,
      model: "claude-opus-5-5",
    });
  }
  const adjustable = {
    ...google,
    models: [
      {
        slug: "neon",
        name: "Gemini 4 Neon",
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            {
              id: "thought_level",
              label: "Thinking",
              type: "select",
              role: "reasoning",
              currentValue: "medium",
              options: ["medium", "high", "xhigh"].map((id) => ({ id, label: id })),
            },
          ],
        },
      } satisfies ServerProviderModel,
    ],
  };
  expect(preferredCoordinator([opus, adjustable])).toEqual({
    instanceId: google.instanceId,
    model: "neon",
    options: [{ id: "thought_level", value: "high" }],
  });
  expect(preferredCoordinator([google, { ...opus, status: "error" }])?.instanceId).toBe(
    google.instanceId,
  );
  expect(
    preferredCoordinator([{ ...opus, models: opus.models.map((m) => ({ ...m, isCustom: true })) }]),
  ).toBeNull();
  const route = crewForMessage(undefined, catalog, selection!.instanceId, selection!.model);
  expect(route.mode).toBe("swarm");
  const historian = { instanceId: opus.instanceId, model: "claude-opus-5-5" };
  expect(route.writer).toEqual(historian);
  expect(route.storyWriter).toEqual(selection);
  const storyOnly = crewForMessage(
    { mode: "swarm", workers: [], storyWriter: selection! },
    catalog,
    astra.instanceId,
    "gpt-6.3-astra",
  );
  expect(storyOnly.storyWriter).toEqual(selection);
  expect(storyOnly.writer).toBeUndefined();
  expect(crewAtLaunch(storyOnly, [astra, opus], astra.instanceId)).toBeNull();
  expect(
    crewForMessage(
      { mode: "swarm", workers: [], writer: historian },
      catalog,
      astra.instanceId,
      "gpt-6.3-astra",
    ).storyWriter,
  ).toBeUndefined();
  expect(
    crewForMessage({ mode: "auto", workers: [] }, catalog, astra.instanceId, "gpt-6.3-astra")
      .storyWriter,
  ).toBeUndefined();
  expect(crewForMessage(undefined, catalog, astra.instanceId, "gpt-6.3-astra").writer).toEqual(
    historian,
  );
  expect(
    crewForMessage(
      undefined,
      [google, { ...opus, status: "error" }],
      google.instanceId,
      selection!.model,
    ).writer,
  ).toEqual(selection);
  expect(
    crewForMessage(
      { mode: "auto", workers: [], writer: selection! },
      catalog,
      google.instanceId,
      selection!.model,
    ).writer,
  ).toEqual(selection);
  expect(
    crewForMessage(undefined, [astra, adjustable], astra.instanceId, "gpt-6.3-astra").writer,
  ).toEqual({
    instanceId: google.instanceId,
    model: "neon",
    options: [{ id: "thought_level", value: "high" }],
  });
  expect(
    crewForMessage(undefined, [medium, astra], astra.instanceId, "gpt-6.3-astra").writer,
  ).toBeUndefined();
  expect(crewAtLaunch(route, [opus, astra], astra.instanceId)).toBeNull();
  expect(crewAtLaunch(route, catalog, astra.instanceId)).toEqual(route);
  expect(route.helpers).toBeUndefined();
  expect(
    crewForMessage({ ...route, pace: "chill" }, catalog, selection!.instanceId, selection!.model),
  ).toEqual(route);
  expect(route.workers?.map((w) => w.model)).toEqual(["gpt-6.3-astra", "claude-opus-5-5"]);
  const newClaude = {
    ...opus,
    models: [
      ...opus.models,
      ...provider("claudeAgent", "claude-opus-5-6").models,
      ...provider("claudeAgent", "claude-opus-5-10").models,
      ...provider("claudeAgent", "claude-opus-5-12-preview").models,
      ...provider("claudeAgent", "claude-opus-5-6-20261201").models,
      ...provider("claudeAgent", "claude-sonnet-5-6").models,
      ...provider("claudeAgent", "claude-opus-6-1").models.map((m) => ({ ...m, isCustom: true })),
    ],
  };
  const future = [
    newClaude,
    { ...astra, models: [...astra.models, ...provider("codex", "gpt-6.10-astra").models] },
  ];
  expect(preferredCoordinator(future)?.model).toBe("claude-opus-5-10");
  expect(workerOptions(future).map((o) => o.label)).toEqual([
    "Astra 6.10",
    "Opus 5.10",
    "Sonnet 5.6",
  ]);
  const launch = crewForMessage(undefined, future, opus.instanceId, "claude-opus-5-6");
  expect(launch.writer?.model).toBe("claude-opus-5-10");
  for (const [id, model] of [
    [opus.instanceId, "claude-opus-5-6"],
    [opus.instanceId, "claude-sonnet-5-6"],
    [astra.instanceId, "gpt-6.10-astra"],
  ] as const)
    expect(crewForMessage(undefined, future, id, model).workers?.map((w) => w.model)).toEqual([
      "gpt-6.10-astra",
      "claude-opus-5-10",
    ]);
  expect(
    crewForMessage(
      { mode: "swarm", workers: [historian] },
      future,
      opus.instanceId,
      "claude-opus-5-6",
    ).workers,
  ).toEqual([historian]);
  const grok = provider("cursor", "grok-example");
  const second = { ...grok, instanceId: ProviderInstanceId.make("cursor-studio") };
  const menu = new Map([...catalog, grok, second].map((p) => [p.instanceId, p.models]));
  const expanded = [...catalog, grok, second];
  const quick = workerOptions(expanded);
  expect(crewForMessage(undefined, expanded, selection!.instanceId, selection!.model)).toEqual(
    route,
  );
  expect(
    crewForMessage(undefined, expanded, grok.instanceId, "grok-example").workers,
  ).toBeUndefined();
  const requested = { instanceId: second.instanceId, model: "grok-example" };
  expect(moreWorkerOptions([astra, opus, second], menu, quick).map((p) => p.model)).toEqual([
    requested,
  ]);
  expect(moreWorkerOptions([second], new Map(), quick)).toEqual([]);
  const twins = ["one", "two"].map((slug) => ({
    slug,
    name: "Same name",
    isCustom: false,
    capabilities: null,
  }));
  expect(
    moreWorkerOptions(
      [{ ...second, models: twins }],
      new Map([[second.instanceId, twins]]),
      quick,
    ).map((p) => p.label),
  ).toEqual(["Same name · one", "Same name · two"]);
  const assignments = {
    mode: "swarm" as const,
    workers: [historian],
    artist: requested,
    storyWriter: requested,
    writer: { instanceId: astra.instanceId, model: "gpt-6.3-astra" },
    reviewer: opus.instanceId,
    reviewModel: historian,
  };
  const assigned = crewForMessage(assignments, expanded, opus.instanceId, historian.model);
  expect(assigned).toEqual(assignments);
  expect(crewAtLaunch(assigned, expanded, opus.instanceId)).toEqual(assignments);
  expect(crewAtLaunch({ ...assigned, writer: requested }, expanded, opus.instanceId)).toBeNull();
  expect(
    crewAtLaunch({ ...assigned, reviewer: astra.instanceId }, expanded, opus.instanceId),
  ).toBeNull();
  expect(
    crewAtLaunch(
      assigned,
      expanded.filter((p) => p !== second),
      opus.instanceId,
    ),
  ).toBeNull();
  for (const key of ["artist", "reviewModel", "writer", "storyWriter"] as const) {
    expect(
      crewAtLaunch(
        { ...assigned, [key]: { ...assigned[key], model: "removed" } },
        expanded,
        opus.instanceId,
      ),
    ).toBeNull();
  }
  const manual = crewForMessage(
    { mode: "auto", workers: [requested] },
    expanded,
    google.instanceId,
    selection!.model,
  );
  expect(crewAtLaunch(manual, expanded, google.instanceId)?.workers).toEqual([requested]);
  for (const unavailable of [
    { ...second, enabled: false },
    { ...second, models: [] },
    { ...second, models: second.models.map((m) => ({ ...m, isCustom: true })) },
    { ...second, snapshot: { auth: { status: "unauthenticated" as const } } },
    {
      ...second,
      models: second.models.map((m) => ({ ...m, subProvider: "unavailable" })),
      snapshot: {
        auth: { status: "authenticated" as const },
        subProviders: [{ name: "unavailable", unavailableReason: "Sign in" }],
      },
    },
  ]) {
    expect(moreWorkerOptions([unavailable], menu, quick)).toEqual([]);
    expect(crewAtLaunch(manual, [...catalog, grok, unavailable], google.instanceId)).toBeNull();
  }
  expect(
    crewForMessage(
      { mode: "swarm", helpers: 2, workers: [] },
      catalog,
      google.instanceId,
      selection!.model,
    ),
  ).toEqual({ mode: "swarm", workers: [] });
  expect(crewForMessage({ mode: "solo" }, [google], google.instanceId, selection!.model)).toEqual({
    mode: "swarm",
    writer: selection,
    storyWriter: selection,
  });
  expect(crewAtLaunch(route, [google, astra], google.instanceId)).toBeNull();
  expect(crewAtLaunch(route, catalog, selection!.instanceId)).toEqual(route);
  const high = provider("antigravity", "gemini-4-neon-xhigh");
  expect(
    crewWithWorkers(
      { mode: "auto" },
      [high, opus],
      high.instanceId,
      "gemini-4-neon-xhigh",
    ).workers?.map((w) => w.model),
  ).toEqual(["claude-opus-5-5"]);
});
it("defaults to Auto and keeps a missing reviewer from silently changing the launch", () => {
  expect(crewAtLaunch(undefined, [entry], lead)).toEqual({ mode: "auto" });
  expect(crewAtLaunch({ mode: "solo", reviewer }, [entry], lead)).toEqual({ mode: "solo" });
  expect(crewAtLaunch(choice, [entry], lead)).toEqual(choice);
  expect(crewAtLaunch(choice, [entry], reviewer)).toBeNull();
  expect(crewAtLaunch(choice, [entry], undefined)).toBeNull();
  expect(crewAtLaunch(choice, [], lead)).toBeNull();
  expect(crewAtLaunch({ mode: "auto" }, [], lead)).toEqual({ mode: "auto" });
  expect(crewAtLaunch({ mode: "swarm" }, [], lead)).toEqual({ mode: "swarm" });
  expect(crewAtLaunch(choice, [entry], lead)).toEqual(choice);
  for (const variant of [
    { enabled: false },
    { installed: false },
    { isAvailable: false },
    { status: "error" as const },
  ]) {
    expect(crewAtLaunch(choice, [{ ...entry, ...variant }], lead)).toBeNull();
  }
});
