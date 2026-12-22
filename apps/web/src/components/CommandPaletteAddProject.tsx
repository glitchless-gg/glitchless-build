import {
  getNewProjectPathPreview,
  getNewProjectPublishTarget,
  getNewProjectRepository,
  type AddProjectRemoteSource,
  type NewProjectPublishTarget,
} from "@t3tools/client-runtime/operations/projects";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentId,
  GameEngine,
  SourceControlProviderKind,
  ServerProvider,
  ModelSelection,
} from "@t3tools/contracts";
import {
  ArrowLeftIcon,
  CompassIcon,
  FolderIcon,
  LinkIcon,
  PlayIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useRef, useId, useState } from "react";
import { T, useGT } from "gt-react";

import { GAME_IDEA_MAX_LENGTH } from "../commandPaletteBus";
import {
  TextFieldSpeechControls,
  TextFieldSpeechMeter,
  useTextFieldSpeech,
} from "~/speech/useTextFieldSpeech";
import { useBroadcastMode } from "../broadcast/broadcastMode";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { getAppModelOptionsForInstance } from "../modelSelection";
import { providerInstanceEntriesFor } from "../providerInstances";
import { CrewSelection } from "./games/CrewPicker";
import { crewAtLaunch } from "./games/crewChoice";
import { availableWorkerModels, preferredCoordinator, sameWorker } from "./games/gameCoordinator";
import {
  suggestedEngine,
  suggestedGameName,
  type GameLineup,
  type NewGameStart,
} from "./games/newGameStart";
import { sourceControlIcon } from "~/sourceControlPresentation";
import { UNSTARTED_IDEA, useUnsent } from "~/unsentDraft";
import { ITEM_ICON_CLASS } from "./CommandPalette.logic";
import { Button } from "./ui/button";
import { Kbd, KbdGroup } from "./ui/kbd";
import { PickerRowContent } from "./ui/picker-row-content";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

export function remoteProjectSourceIcon(
  source: AddProjectRemoteSource,
  className: string,
): ReactNode {
  if (source === "url") return <LinkIcon className={className} />;
  const Icon = sourceControlIcon(sourceControlClients.get(source));
  return <Icon className={className} />;
}

function sourceControlHostIcon(
  definition: NewProjectPublishTarget["definition"],
  className: string,
): ReactNode {
  const Icon = sourceControlIcon(definition);
  return <Icon className={className} />;
}

/** The input's trailing submit button for the add-project and clone flows. */
export function CommandPaletteSubmitButton(props: {
  readonly id: string;
  readonly label: ReactNode;
  readonly shortcutLabel?: string;
  readonly ariaLabel: string;
  readonly tooltip: ReactNode;
  readonly disabled: boolean;
  readonly onSubmit: () => void;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          id={props.id}
          variant={props.shortcutLabel ? "outline" : "default"}
          size={props.shortcutLabel ? "xs" : "sm"}
          className="absolute inset-e-2.5 top-1/2 -translate-y-1/2"
          aria-label={props.ariaLabel}
          disabled={props.disabled}
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          onClick={props.onSubmit}
        />
      }
      label={props.tooltip}
    >
      <span>{props.label}</span>
      {props.shortcutLabel && (
        <KbdGroup className="pointer-events-none -me-0.5">
          <Kbd>{props.shortcutLabel}</Kbd>
        </KbdGroup>
      )}
    </SharedTooltipTrigger>
  );
}

/**
 * Picks which host a new project publishes to. The row it sits in toggles on click, so the
 * picker keeps its clicks to itself. The row also cancels pointerdown to keep focus in the
 * input, which drops the mousedown Select opens on, so the picker opens on click instead.
 */
function NewProjectPublishHostPicker(props: {
  readonly disabled: boolean;
  readonly targets: ReadonlyArray<NewProjectPublishTarget>;
  readonly value: SourceControlProviderKind;
  readonly onValueChange: (kind: SourceControlProviderKind) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <span
      className="flex"
      onClick={(event) => {
        event.stopPropagation();
        // React bubbles the popup's clicks here through its portal; only the
        // trigger opens the picker.
        if (!event.currentTarget.contains(event.target as Node)) return;
        if (!props.disabled) setOpen(true);
      }}
    >
      <Select
        disabled={props.disabled}
        open={open}
        onOpenChange={setOpen}
        value={props.value}
        onValueChange={(kind) => {
          if (kind !== null) props.onValueChange(kind);
        }}
      >
        <SelectTrigger size="xs" variant="ghost" aria-label={gt`Host for the new repository`}>
          <SelectValue>
            {(kind: SourceControlProviderKind) => sourceControlClients.get(kind).label}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup align="end" alignItemWithTrigger={false}>
          {props.targets.map((target) => (
            <SelectItem key={target.definition.kind} hideIndicator value={target.definition.kind}>
              <span className="inline-flex items-center gap-1.5">
                {sourceControlHostIcon(target.definition, "size-3.5")}
                {target.definition.label}
              </span>
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </span>
  );
}

export type NewProjectRequest = {
  readonly name: string;
  readonly includeGlitchless: boolean;
  readonly start: NewGameStart;
  readonly publishTo: NewProjectPublishTarget | null;
};

function useGameLineup(environmentId: EnvironmentId, providers: readonly ServerProvider[]) {
  const settings = useEnvironmentSettings(environmentId);
  const [lineup, change] = useState<GameLineup>({});
  const menu = new Map<
    ServerProvider["instanceId"],
    ReturnType<typeof getAppModelOptionsForInstance>
  >();
  const entries = providerInstanceEntriesFor(providers, settings, null).map((entry) => {
    const options = getAppModelOptionsForInstance(settings, entry).filter(
      (m) => !m.isUnavailable && !m.isCustom,
    );
    menu.set(entry.instanceId, options);
    const visible = new Set(options.map((o) => o.slug));
    return { ...entry, models: availableWorkerModels(entry).filter((m) => visible.has(m.slug)) };
  });
  const automatic = settings.defaultModelSelection ?? preferredCoordinator(entries);
  const lead = lineup.lead ?? automatic;
  const leads = entries.flatMap((entry) => {
    const account = entries.some((p) => p !== entry && p.displayName === entry.displayName)
      ? entry.displayName + " · " + entry.instanceId
      : entry.displayName;
    return entry.models.map((m) => {
      const model = { instanceId: entry.instanceId, model: m.slug };
      return {
        key: JSON.stringify([entry.instanceId, m.slug]),
        model,
        label: m.name + " · " + account,
      };
    });
  });
  const selected = lead && leads.find((l) => sameWorker(l.model, lead));
  const crew = crewAtLaunch(lineup.crew, entries, lead?.instanceId);
  const missing = (!!lineup.lead && !selected) || !crew || crew.reviewer !== lineup.crew?.reviewer;
  function chooseLead(next: ModelSelection | undefined) {
    change({ ...(next ? { lead: next } : {}), ...(lineup.crew ? { crew: lineup.crew } : {}) });
  }
  return { lineup, change, entries, menu, lead, leads, selected, chooseLead, missing };
}

function GameModels({ options }: { options: ReturnType<typeof useGameLineup> }) {
  const gt = useGT();
  const { lineup, entries, lead, leads, selected, change, menu } = options;
  if (!leads.length && !options.missing) return null;
  const title = gt`Lead model`;
  const auto = gt`Automatic`;
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="text-xs font-medium text-muted-foreground">{title}</div>
      <Select
        value={lineup.lead ? (selected?.key ?? "missing") : "auto"}
        onValueChange={(key) => {
          if (key === "auto") options.chooseLead(undefined);
          else {
            const picked = leads.find((l) => l.key === key);
            if (picked) options.chooseLead(picked.model);
          }
        }}
      >
        <SelectTrigger aria-label={title}>
          <SelectValue>
            {lineup.lead
              ? (selected?.label ?? gt`Unavailable`)
              : selected
                ? auto + " · " + selected.label
                : auto}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          <SelectItem value="auto">{auto}</SelectItem>
          {leads.map((l) => (
            <SelectItem key={l.key} value={l.key}>
              {l.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <CrewSelection
        multiline
        key={JSON.stringify([lead?.instanceId, lead?.model])}
        providers={entries}
        modelOptionsByInstance={menu}
        lead={lead?.instanceId}
        leadModel={lead?.model ?? ""}
        stored={lineup.crew}
        onChange={(crew) =>
          change({ ...(lineup.lead ? { lead: lineup.lead } : {}), ...(crew ? { crew } : {}) })
        }
      />
      {options.missing ? (
        <p role="alert" className="text-xs text-warning-foreground">
          <T>Choose an available lead and workers before starting.</T>
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          <T>The lead plans the game and assigns work. Worker choices apply to the first prompt.</T>
        </p>
      )}
    </div>
  );
}

export function NewProjectSummary(props: {
  readonly providers?: readonly ServerProvider[];
  readonly environmentId: EnvironmentId;
  readonly environments: readonly { environmentId: EnvironmentId; label: string }[];
  readonly onEnvironmentChange: (environmentId: EnvironmentId) => void;
  readonly projectsRoot: string | null;
  readonly projects?: ReadonlyArray<Pick<EnvironmentProject, "environmentId" | "workspaceRoot">>;
  readonly attachingDraft?: boolean;
  readonly targets: readonly NewProjectPublishTarget[];
  readonly disabled: boolean;
  readonly creating: boolean;
  readonly onSubmit: (request: NewProjectRequest) => void;
  readonly onExisting: (() => void) | undefined;
  readonly back: () => void;
  readonly close: () => void;
}) {
  const gt = useGT();
  // Closing the form keeps the idea until it becomes a game.
  const [idea, setIdea] = useUnsent(props.attachingDraft ? null : UNSTARTED_IDEA, "");
  const models = useGameLineup(props.environmentId, props.providers ?? []);
  const broadcast = useBroadcastMode();
  const [nameOverride, setName] = useState<string>();
  const [engineOverride, setEngine] = useState<GameEngine>();
  const [includeGlitchless, setIncludeGlitchless] = useState(true);
  const [publish, setPublish] = useState<SourceControlProviderKind | null>(null);
  const [host, setHost] = useState<SourceControlProviderKind | null>(null);
  const target = getNewProjectPublishTarget(props.targets, host);
  const name =
    nameOverride ?? (props.attachingDraft ? idea.trim() : suggestedGameName(idea) || gt`New game`);
  const engine = engineOverride ?? suggestedEngine(idea);
  const folder =
    props.projectsRoot &&
    getNewProjectPathPreview(props.projectsRoot, name.trim(), {
      environmentId: props.environmentId,
      projects: props.projects ?? [],
    });
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const label = props.attachingDraft ? gt`Name this game` : gt`What do you want to make?`;
  const speech = useTextFieldSpeech({
    ownerKey: JSON.stringify(["new-game", props.environmentId, id]),
    environmentId: props.environmentId,
    projectId: null,
    textareaRef: field,
    label,
    text: idea,
    onTextChange: setIdea,
    disabled: props.creating,
    offerSetup: true,
  });
  const blocked = props.creating || speech.blocksSubmission;
  const canStart =
    !blocked &&
    !props.disabled &&
    (props.attachingDraft || !models.missing) &&
    !!name.trim() &&
    !!idea.trim() &&
    !!folder;
  const start = (mode: NewGameStart["mode"]) => {
    if (!canStart) return;
    props.onSubmit({
      name: name.trim(),
      includeGlitchless,
      start: { mode, idea: idea.trim(), engine, ...(!props.attachingDraft ? models.lineup : {}) },
      publishTo: target && publish === target.definition.kind ? target : null,
    });
  };
  return (
    <div data-game-idea="" className="min-h-0 space-y-3 overflow-y-auto p-4 sm:space-y-4 sm:p-5">
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          disabled={blocked}
          onClick={props.back}
          aria-label={gt`Back`}
        >
          <ArrowLeftIcon />
        </Button>
        <label
          htmlFor={id}
          className="min-w-0 grow font-build text-xl leading-tight font-bold sm:text-2xl"
        >
          {label}
        </label>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          onClick={props.close}
          aria-label={gt`Close`}
        >
          <XIcon />
        </Button>
      </div>
      <div className="rounded-xl border bg-card p-3 focus-within:border-primary focus-within:ring-1 focus-within:ring-inset focus-within:ring-primary">
        <textarea
          autoFocus
          id={id}
          ref={field}
          rows={props.attachingDraft ? 1 : 3}
          maxLength={props.attachingDraft ? 80 : GAME_IDEA_MAX_LENGTH}
          placeholder={
            props.attachingDraft ? gt`Game name` : gt`A frog races down a mountain on a skateboard…`
          }
          value={idea}
          readOnly={blocked || speech.freezesEditor}
          onChange={(e) => setIdea(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              (e.metaKey || e.ctrlKey) &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229
            ) {
              e.preventDefault();
              start("prompt");
            }
          }}
          className="block min-h-20 w-full resize-y bg-transparent text-base outline-none placeholder:text-muted-foreground"
        />
        <div className="relative flex min-h-8 min-w-0 items-center justify-end gap-2">
          <TextFieldSpeechMeter speech={speech} />
          <TextFieldSpeechControls speech={speech} disabled={props.creating} floatingStatus />
        </div>
      </div>
      <details className="group min-w-0">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md py-1 text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <SlidersHorizontalIcon aria-hidden className="size-4" />
          <T>Options</T>
        </summary>
        <fieldset
          disabled={blocked}
          className="mt-2 min-w-0 space-y-3 rounded-xl border bg-card p-3"
        >
          {!props.attachingDraft && <GameModels options={models} />}
          <label className="block min-w-0 text-xs font-medium text-muted-foreground">
            <T>Game name</T>
            <input
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.currentTarget.value)}
              className="mt-1 block h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm text-foreground focus-visible:outline-ring"
            />
          </label>
          <fieldset className="min-w-0">
            <legend className="mb-1.5 text-xs font-medium text-muted-foreground">
              <T>Game engine</T>
            </legend>
            <div className="flex flex-wrap gap-1">
              {(["web", "godot", "unity", "unreal", "roblox", "custom", "undecided"] as const).map(
                (option) => (
                  <button
                    key={option}
                    type="button"
                    className="flex-1 whitespace-nowrap rounded-md border px-2 py-1.5 text-xs font-medium transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:border-primary/40 aria-pressed:bg-primary/10 aria-pressed:text-primary"
                    aria-pressed={engine === option}
                    onClick={() => setEngine(option)}
                  >
                    {
                      {
                        undecided: gt`Decide later`,
                        custom: gt`Custom`,
                        web: gt`Browser`,
                        godot: "Godot",
                        unity: "Unity",
                        unreal: "Unreal",
                        roblox: "Roblox",
                      }[option]
                    }
                  </button>
                ),
              )}
            </div>
          </fieldset>
          <label className="mx-2 mt-1 mb-2 flex cursor-pointer items-start gap-2 rounded-lg bg-primary/5 p-2 text-sm">
            <input
              aria-label={gt`Include Glitchless`}
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-primary"
              checked={includeGlitchless}

              onChange={(event) => setIncludeGlitchless(event.currentTarget.checked)}
            />
            <span>
              <span className="block font-medium">
                <T>Include Glitchless</T>
              </span>
              <span className="block text-xs text-muted-foreground">
                {engine === "undecided" || engine === "custom" ? (
                  <T>Add the local SDK once you pick an engine. Cloud stays off.</T>
                ) : engine === "web" ? (
                  <T>
                    Measure frames and catch errors locally. You choose when to connect to Cloud.
                  </T>
                ) : (
                  <T>
                    Include the engine SDK. Glitchy wires it into the first build. Cloud stays off.
                  </T>
                )}
              </span>
            </span>
          </label>

          {props.environments.length > 1 && (
            <label className="block text-xs text-muted-foreground">
              <T>Computer</T>
              <select
                className="mt-1 block w-full rounded border bg-background p-2 text-sm"
                value={props.environmentId}
                onChange={(e) => {
                  const target = props.environments.find(
                    (x) => x.environmentId === e.currentTarget.value,
                  );
                  if (target) {
                    setPublish(null);
                    setHost(null);
                    models.change({});
                    props.onEnvironmentChange(target.environmentId);
                  }
                }}
              >
                {props.environments.map((x) => (
                  <option key={x.environmentId} value={x.environmentId}>
                    {x.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p className="flex min-w-0 gap-1.5 text-xs text-muted-foreground">
            <span className="sr-only">
              <T>Game folder</T>
            </span>
            <FolderIcon className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {folder
                ? broadcast
                  ? folder.split(/[\\/]/).at(-1)
                  : folder
                : gt`Waiting for a game folder…`}
            </span>
          </p>
          {folder && target && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <label className="flex min-w-0 items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-primary"
                  checked={publish === target.definition.kind}
                  onChange={(e) =>
                    setPublish(e.currentTarget.checked ? target.definition.kind : null)
                  }
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {gt`Create private repository on ${{ host: target.definition.label }}`}
                  <span className="block text-xs text-muted-foreground">
                    {getNewProjectRepository(target, folder)}
                  </span>
                </span>
              </label>
              {props.targets.length > 1 && (
                <NewProjectPublishHostPicker
                  disabled={blocked}
                  targets={props.targets}
                  value={target.definition.kind}
                  onValueChange={(v) => {
                    setHost(v);
                    setPublish(null);
                  }}
                />
              )}
            </div>
          )}
        </fieldset>
      </details>
      {props.attachingDraft ? (
        <Button disabled={!canStart} onClick={() => start("prompt")}>
          <T>Create game</T>
        </Button>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              {
                mode: "guided",
                label: gt`Guided setup`,
                hint: gt`Answer a few questions, then build your first version.`,
                Icon: CompassIcon,
              },
              {
                mode: "prompt",
                label: gt`Just prompt`,
                hint: gt`Send your idea to Glitchy and start building now.`,
                Icon: PlayIcon,
              },
            ] as const
          ).map(({ mode, label, hint, Icon }) => (
            <button
              key={mode}
              type="button"
              disabled={!canStart}
              onClick={() => start(mode)}
              className="flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border bg-card p-3 text-left transition-colors enabled:hover:border-primary enabled:hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-70"
            >
              <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
              <span>
                <strong className="block text-sm">{label}</strong>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                  {hint}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
      {props.creating && (
        <div role="status" className="text-sm text-muted-foreground">
          <T>Creating game…</T>
        </div>
      )}
      {props.onExisting && (
        <Button variant="ghost" size="sm" disabled={blocked} onClick={props.onExisting}>
          <FolderIcon />
          <T>Open an existing game</T>
        </Button>
      )}
    </div>
  );
}

export function RemoteRepositorySummary(props: {
  readonly source: AddProjectRemoteSource;
  readonly title: string;
  readonly description: string;
}) {
  return (
    <div className="shrink-0 p-2 pb-0">
      <div className="px-2 py-1.5 font-medium text-muted-foreground text-xs">
        <T>Repository</T>
      </div>
      <div className="flex min-h-8 items-center rounded-sm px-2 py-1.5">
        <PickerRowContent
          variant="palette"
          icon={remoteProjectSourceIcon(props.source, ITEM_ICON_CLASS)}
          title={<span className="truncate">{props.title}</span>}
          description={
            <span className="truncate text-muted-foreground/85 text-xs">{props.description}</span>
          }
        />
      </div>
    </div>
  );
}
