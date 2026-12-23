import type { GlitchlessCrew, ModelSelection, ProviderInstanceId } from "@t3tools/contracts";
import type { UnifiedSettings } from "@t3tools/contracts/settings";

import { T, useGT } from "gt-react";
import {
  BookOpenIcon,
  ChevronDownIcon,
  ClipboardCheckIcon,
  PaletteIcon,
  ScrollTextIcon,
  UsersRoundIcon,
} from "lucide-react";
import { useState } from "react";
import { getAppModelOptionsForInstance } from "../../modelSelection";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
  DialogPanel,
} from "../ui/dialog";
import { crewAtLaunch, saveCrewChoice, useSavedCrew } from "./crewChoice";
import {
  crewForMessage,
  moreWorkerOptions,
  neonWriter,
  gamePageModels,
  sameWorker,
  workerOptions,
  type WorkerModelMenu,
} from "./gameCoordinator";
import { CrewRoom } from "./CrewScene";
import { effects, saveStudioEffect, savedStudioEffect, useCrewTheme } from "./crewThemes";

type Props = {
  providers: readonly ProviderInstanceEntry[];
  modelOptionsByInstance: WorkerModelMenu;
  lead: ProviderInstanceId | undefined;
  leadModel: string;
};

export function CrewPicker({ target, ...props }: Props & { target: string; multiline?: boolean }) {
  const stored = useSavedCrew(target);
  return (
    <CrewSelection {...props} stored={stored} onChange={(value) => saveCrewChoice(target, value)} />
  );
}

/** The same saved choice as the composer, for the places that show the crew. */
export function StudioCrewPicker({
  settings,
  ...props
}: Omit<Props, "modelOptionsByInstance"> & { target: string; settings: UnifiedSettings }) {
  const modelOptionsByInstance = new Map(
    props.providers.map((entry) => [
      entry.instanceId,
      getAppModelOptionsForInstance(settings, entry),
    ]),
  );
  return <CrewPicker {...props} multiline modelOptionsByInstance={modelOptionsByInstance} />;
}

type SelectionProps = Props & {
  multiline?: boolean;
  stored: GlitchlessCrew | undefined;
  onChange: (value: GlitchlessCrew) => void | boolean;
};

export function CrewSelection({
  multiline,
  stored,
  onChange,
  providers,
  lead,
  leadModel,
  modelOptionsByInstance,
}: SelectionProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const choice = crewForMessage(stored, providers, lead, leadModel);
  const pool = workerOptions(providers);
  const roster = choice.workers
    ?.map(
      (w) =>
        pool.find((p) => sameWorker(p.model, w))?.label ??
        modelOptionsByInstance.get(w.instanceId)?.find((m) => m.slug === w.model)?.name ??
        w.model,
    )
    .join(" + ");
  const unavailable = crewAtLaunch(choice, providers, lead) === null;
  const title = gt`Worker models`;
  return (
    <>
      <Button
        variant="ghost"
        type="button"
        title={roster || gt`Same as lead`}
        size={multiline ? "sm-multiline" : "sm"}
        className="max-w-full"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <UsersRoundIcon aria-hidden className="text-primary" />
        <span className={multiline ? "min-w-0 wrap-anywhere text-start" : "min-w-0 truncate"}>
          {title}
          {unavailable && " · " + gt`Crew unavailable`}
        </span>
        <ChevronDownIcon aria-hidden className="size-3 opacity-60" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && (
          <Setup
            onChange={onChange}
            providers={providers}
            modelOptionsByInstance={modelOptionsByInstance}
            lead={lead}
            leadModel={leadModel}
            choice={choice}
            close={() => setOpen(false)}
          />
        )}
      </Dialog>
    </>
  );
}

function modelKey(selection: ModelSelection) {
  return JSON.stringify([selection.instanceId, selection.model]);
}

function Setup({
  onChange,
  providers,
  modelOptionsByInstance,
  lead,
  leadModel,
  choice,
  close,
}: Props & { choice: GlitchlessCrew; onChange: SelectionProps["onChange"]; close: () => void }) {
  const gt = useGT();
  const mode = choice.mode;
  const pool = workerOptions(providers);
  const extra = moreWorkerOptions(providers, modelOptionsByInstance, pool);
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState("");
  const account = (id: ProviderInstanceId) => {
    const name = providers.find((p) => p.instanceId === id)?.displayName;
    if (!name) return id;
    return providers.some((p) => p.instanceId !== id && p.displayName === name)
      ? name + " · " + id
      : name;
  };
  const [workers, setWorkers] = useState(() => choice.workers ?? []);
  const isPicked = (model: ModelSelection) => workers.some((w) => sameWorker(w, model));
  const toggle = (model: ModelSelection) =>
    setWorkers((current) =>
      current.some((w) => sameWorker(w, model))
        ? current.filter((w) => !sameWorker(w, model))
        : [...current, model],
    );
  const buttons = [
    ...pool,
    ...workers
      .filter((w) => !pool.some((p) => sameWorker(w, p.model)))
      .map((model) => ({
        model,
        label: extra.find((p) => sameWorker(model, p.model))?.label ?? model.model,
      })),
  ];
  const query = search.trim().toLowerCase();
  const matches =
    !expanded || !query
      ? extra
      : extra.filter(({ model, label }) =>
          [model.model, label, account(model.instanceId)].some((part) =>
            part.toLowerCase().includes(query),
          ),
        );
  const [storyWriter, setStoryWriter] = useState(choice.storyWriter);
  const [writer, setWriter] = useState(choice.writer);
  const [artist, setArtist] = useState(choice.artist);
  const [reviewModel, setReviewModel] = useState(choice.reviewModel);
  const sameAsLead = gt`Same as lead`;
  const next: GlitchlessCrew = {
    mode,
    workers,
    ...(writer ? { writer } : {}),
    ...(storyWriter ? { storyWriter } : {}),
    ...(artist ? { artist } : {}),
    ...(reviewModel ? { reviewModel, reviewer: reviewModel.instanceId } : {}),
  };
  const byAccount = providers.map((p) => neonWriter([p])).filter((p) => p !== null);
  const pageModels = new Map(
    providers.map((p) => [p.instanceId, new Set(gamePageModels(p).map((m) => m.slug))]),
  );
  const choices = [...pool, ...extra].map(({ model, label }) => {
    const high = byAccount.find((item) => sameWorker(model, item));
    return {
      key: modelKey(model),
      model: high ?? model,
      label: high ? gt`Neon High` : label,
      provider: account(model.instanceId),
      historian: pageModels.get(model.instanceId)?.has(model.model),
    };
  });
  const roles = [
    {
      name: gt`Story and dialogue`,
      icon: ScrollTextIcon,
      value: storyWriter,
      set: setStoryWriter,
      fallback: sameAsLead,
      options: choices,
    },
    {
      name: gt`Art`,
      icon: PaletteIcon,
      value: artist,
      set: setArtist,
      fallback: gt`Automatic`,
      options: choices,
    },
    {
      name: gt`Game Historian`,
      icon: BookOpenIcon,
      value: writer,
      set: setWriter,
      fallback: sameAsLead,
      options: choices.filter((item) => item.historian),
    },
    {
      name: gt`Review`,
      icon: ClipboardCheckIcon,
      value: reviewModel,
      set: setReviewModel,
      fallback: sameAsLead,
      options: choices,
    },
  ];
  const missingWorker =
    !crewAtLaunch(next, providers, lead) ||
    roles.some(
      ({ value, options }) => value && !options.some((item) => sameWorker(value, item.model)),
    );
  const leadLabel =
    choices.find((item) => item.model.instanceId === lead && item.model.model === leadModel)
      ?.label ??
    (lead && modelOptionsByInstance.get(lead)?.find((m) => m.slug === leadModel)?.name) ??
    leadModel;
  const theme = useCrewTheme();
  const [initialEffect] = useState(savedStudioEffect);
  const [effect, setEffect] = useState(initialEffect);
  const entrances = theme
    ? ([initialEffect === "quiet" ? "rush" : initialEffect, "quiet"] as const)
    : effects;

  const effectLabels = { rush: gt`Zerg rush`, warp: gt`Pixel warp`, quiet: gt`Quiet` };
  const [saveFailed, setSaveFailed] = useState(false);
  const apply = () => {
    if (onChange(next) === false) {
      setSaveFailed(true);
      return;
    }
    saveStudioEffect(effect);
    close();
  };
  return (
    <DialogPopup className="max-w-lg">
      <DialogHeader>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 pr-5">
          <DialogTitle>
            <T>Worker models</T>
          </DialogTitle>
          {leadLabel && (
            <span className="max-w-full truncate text-xs text-muted-foreground">
              <T>Lead</T> · <span className="font-medium text-foreground">{leadLabel}</span>
            </span>
          )}
        </div>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-3">
          <div className="flex max-h-32 flex-col justify-end overflow-hidden rounded-xl [&>*]:shrink-0">
            <CrewRoom preview key={mode + effect} mode={mode} rows={[]} effect={effect} />
          </div>
          <fieldset className="min-w-0 space-y-1.5">
            <legend className="text-sm font-semibold">
              <T>Builders</T>
            </legend>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant={!workers.length ? "secondary" : "outline"}
                aria-pressed={!workers.length}
                onClick={() => setWorkers([])}
              >
                <T>Same as lead</T>
              </Button>
              {buttons.map(({ model, label }) => {
                const position = workers.findIndex((w) => sameWorker(w, model));
                const enabled = position >= 0;
                return (
                  <Button
                    key={JSON.stringify([model.instanceId, model.model])}
                    type="button"
                    size="sm"
                    variant={enabled ? "secondary" : "outline"}
                    className="max-w-full"
                    title={account(model.instanceId)}
                    aria-description={
                      enabled ? gt`Builder ${{ position: position + 1 }}` : undefined
                    }
                    aria-pressed={enabled}
                    onClick={() => toggle(model)}
                  >
                    {enabled && (
                      <span
                        aria-hidden
                        className="inline-grid size-4 shrink-0 place-items-center rounded-full bg-primary/15 text-3xs font-semibold tabular-nums text-primary"
                      >
                        {position + 1}
                      </span>
                    )}
                    <span className="truncate">
                      {label}
                      {buttons.some((b) => b.label === label && !sameWorker(model, b.model))
                        ? " · " + account(model.instanceId)
                        : ""}
                    </span>
                  </Button>
                );
              })}
              {extra.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  <T>More models</T>
                  <ChevronDownIcon aria-hidden className={expanded ? "rotate-180" : undefined} />
                </Button>
              )}
            </div>
            {expanded && extra.length > 0 && (
              <div className="space-y-1 rounded-lg border p-1.5">
                <Input
                  size="compact"
                  type="search"
                  aria-label={gt`Search models…`}
                  placeholder={gt`Search models…`}
                  value={search}
                  onValueChange={setSearch}
                />
                <div className="max-h-40 overflow-y-auto">
                  {matches.map(({ model, label }) => (
                    <label
                      key={JSON.stringify([model.instanceId, model.model])}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-2 text-xs hover:bg-accent focus-within:bg-accent"
                    >
                      <Checkbox checked={isPicked(model)} onCheckedChange={() => toggle(model)} />
                      <span className="min-w-0 flex-1 wrap-anywhere">{label}</span>
                      <span className="max-w-1/2 wrap-anywhere text-muted-foreground">
                        {account(model.instanceId)}
                      </span>
                    </label>
                  ))}
                  {!matches.length && (
                    <p role="status" className="p-2 text-xs text-muted-foreground">
                      <T>No matching models</T>
                    </p>
                  )}
                </div>
              </div>
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">
              {workers.length > 1 ? (
                <T>Versions are assigned in the order you pick the builders.</T>
              ) : (
                <T>Pick multiple models to compare playable versions.</T>
              )}
            </p>
          </fieldset>
          <div className="space-y-2 border-y py-3">
            {roles.map(({ name, icon: Icon, value, set, fallback, options }) => {
              const selected = value && options.find((item) => sameWorker(value, item.model));
              const text = selected
                ? selected.label +
                  (options.some(
                    (item) => item.label === selected.label && item.key !== selected.key,
                  )
                    ? " · " + selected.provider
                    : "")
                : value
                  ? gt`Unavailable` + " · " + value.model
                  : fallback;
              return (
                <div
                  key={name}
                  className="grid grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] items-center gap-2"
                >
                  <span className="flex items-center gap-2 text-xs font-medium sm:text-sm">
                    <Icon
                      aria-hidden
                      className="hidden size-4 shrink-0 text-muted-foreground sm:block"
                    />
                    {name}
                  </span>
                  <Select
                    value={selected?.key ?? (value ? "missing" : "auto")}
                    onValueChange={(key) => {
                      if (key === "auto") set(undefined);
                      else {
                        const item = options.find((o) => o.key === key);
                        if (item) set(item.model);
                      }
                    }}
                  >
                    <SelectTrigger
                      aria-label={name}
                      size="sm"
                      title={text}
                      className="min-w-0"
                      aria-invalid={!!value && !selected}
                    >
                      <SelectValue>
                        <span className="block truncate">{text}</span>
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      <SelectItem value="auto">{fallback}</SelectItem>
                      {options.map((item) => (
                        <SelectItem key={item.key} value={item.key}>
                          <span className="block wrap-anywhere">
                            {item.label}{" "}
                            <span className="text-xs text-muted-foreground">· {item.provider}</span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              );
            })}
          </div>
          <p className="text-sm">
            <T>
              Save for all chats in this game on this device. Ask for a different model for any job.
            </T>
          </p>
          {missingWorker ? (
            <p role="status" className="text-xs text-warning-foreground">
              <T>A selected model is unavailable. Reconnect it or choose another model.</T>
            </p>
          ) : (
            <p className="wrap-anywhere text-xs leading-relaxed text-muted-foreground">
              <T>
                Selected models can read the game folder and brief. Each uses your provider
                allowance.
              </T>
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-1 pt-0.5">
            <span className="text-xs font-medium">
              <T>Entrance</T>
            </span>
            <div className="flex flex-wrap gap-0.5">
              {entrances.map((f) => (
                <Button
                  key={f}
                  size="xs"
                  type="button"
                  variant={f === effect ? "secondary" : "ghost"}
                  aria-pressed={effect === f}
                  onClick={() => setEffect(f)}
                >
                  {theme && f !== "quiet" ? gt`Theme animation` : effectLabels[f]}
                </Button>
              ))}
            </div>
          </div>
        </div>
      </DialogPanel>
      <DialogFooter className="flex-row flex-wrap justify-end">
        {saveFailed && (
          <p role="alert" className="text-xs text-destructive">
            <T>Couldn’t save your crew. Check device storage and try again.</T>
          </p>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={close}>
          <T>Cancel</T>
        </Button>
        <Button type="button" size="sm" disabled={missingWorker} onClick={apply}>
          <T>Save</T>
        </Button>
      </DialogFooter>
    </DialogPopup>
  );
}
