import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { beforeEach, expect, it } from "vite-plus/test";
import { gameCrewKey, readSavedCrew, saveCrewChoice } from "../components/games/crewChoice";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { seedDraftModelSelection, seedNewGameCoordinator } from "./seedDraftModelSelection";

const environmentId = EnvironmentId.make("desktop");
const ref = scopeProjectRef(environmentId, ProjectId.make("first-game"));
const draftId = DraftId.make("landing-page-draft");
const instanceId = ProviderInstanceId.make("antigravity");
const driver = ProviderDriverKind.make("antigravity");
const selection = (value: string) =>
  createModelSelection(instanceId, "gemini-4-neon", [{ id: "thought_level", value }]);

const available: ServerProvider = {
  driver,
  instanceId,
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-15T00:00:00.000Z",
  models: [
    {
      name: "Gemini 4 Neon",
      slug: "gemini-4-neon",
      isDefault: true,
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "thought_level",
            type: "select",
            label: "Thinking Level",
            role: "reasoning",
            currentValue: "medium",
            options: ["medium", "high", "xhigh"].map((id) => ({ id, label: id })),
          },
        ],
      },
    },
  ],
  slashCommands: [],
  skills: [],
};

let settings: ServerSettings;
const picked = () =>
  useComposerDraftStore.getState().getComposerDraft(draftId)?.modelSelectionByProvider[instanceId];

beforeEach(() => {
  settings = {
    ...DEFAULT_SERVER_SETTINGS,
    providerInstances: { [instanceId]: { driver, enabled: true, config: {} } },
  };
  useComposerDraftStore.setState({
    draftsByThreadKey: {},
    draftThreadsByThreadKey: {},
    logicalProjectDraftThreadKeyByLogicalProjectKey: {},
  });
  const store = useComposerDraftStore.getState();
  store.setProjectDraftThreadId(ref, draftId);
  store.setModelSelection(draftId, selection("medium"));
});

it("sets High when the index already opened the first game at AGY's default effort", () => {
  seedNewGameCoordinator(ref, { settings, providers: [available] });
  expect(picked()).toEqual(selection("high"));
  expect(useComposerDraftStore.getState().getDraftSessionByProjectRef(ref)?.draftId).toBe(draftId);
});

it("preserves the creator's explicit pick when moving a draft into a new game", () => {
  const store = useComposerDraftStore.getState();
  store.setPrompt(draftId, "Start from this sketch");
  store.setModelSelection(draftId, selection("xhigh"), { explicit: true });
  seedNewGameCoordinator(ref, { settings, providers: [available] });
  expect(picked()).toEqual(selection("xhigh"));
  expect(store.getComposerDraft(draftId)?.prompt).toBe("Start from this sketch");
});

it("respects an explicit machine default over the new-game preference", () => {
  settings = { ...settings, defaultModelSelection: selection("medium") };
  seedNewGameCoordinator(ref, { settings, providers: [available] });
  expect(picked()).toEqual(selection("medium"));
});

it("leaves other games and ordinary project moves alone", () => {
  seedNewGameCoordinator(scopeProjectRef(EnvironmentId.make("other"), ref.projectId), {
    settings,
    providers: [available],
  });
  expect(picked()).toEqual(selection("medium"));
  seedDraftModelSelection(draftId, ref);
  expect(picked()?.options?.[0]?.value).not.toBe("high");
});

it("saves the crew for the game before launch, independent of draft and environment", () => {
  const key = gameCrewKey(ref.environmentId, ref.projectId);
  const crew = { mode: "swarm" as const, workers: [selection("high")] };
  using _clear = { [Symbol.dispose]: () => saveCrewChoice(key, undefined) };
  seedNewGameCoordinator(
    ref,
    { settings, providers: [available] },
    { lead: selection("xhigh"), crew },
  );
  expect(picked()).toEqual(selection("xhigh"));
  expect(readSavedCrew(key)).toEqual(crew);
  expect(readSavedCrew(gameCrewKey(EnvironmentId.make("other"), ref.projectId))).toBeUndefined();
  expect(readSavedCrew(gameCrewKey(ref.environmentId, ProjectId.make("other")))).toBeUndefined();
  expect(readSavedCrew(key)).toEqual(crew);
  seedDraftModelSelection(draftId, ref);
  expect(picked()).toEqual(selection("xhigh"));
});
