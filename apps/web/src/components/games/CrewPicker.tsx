import type { GlitchlessCrew, ModelSelection, ProviderInstanceId } from "@t3tools/contracts";

import { T, useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, UsersRoundIcon } from "lucide-react";
import { useState } from "react";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
  DialogPanel,
} from "../ui/dialog";
import { availableReviewer, crewAtLaunch, setCrewOverride, useCrewOverrides } from "./crewChoice";
import {
  crewForMessage,
  moreWorkerOptions,
  neonWriter,
  preferredWriter,
  sameWorker,
  workerOptions,
  type WorkerModelMenu,
} from "./gameCoordinator";
import { CrewRoom } from "./CrewScene";
import { effects, saveStudioEffect, savedStudioEffect, useCrewTheme } from "./crewThemes";

type Props = {
  target: string;
  providers: readonly ProviderInstanceEntry[];
  modelOptionsByInstance: WorkerModelMenu;
  lead: ProviderInstanceId | undefined;
  leadModel: string;
};

export function CrewPicker({ target, providers, lead, leadModel, modelOptionsByInstance }: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const stored = useCrewOverrides((s) => s.get(target));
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
  const reviewer = providers.find((p) => p.instanceId === choice.reviewer);
  const title = gt`Worker models`;
  return (
    <>
      <Button
        variant="ghost"
        type="button"
        title={title}
        size="sm"
        className="max-w-full"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <UsersRoundIcon aria-hidden className="text-primary" />
        <span className="min-w-0 truncate">
          {title}
          {unavailable
            ? " · " + gt`Crew unavailable`
            : roster
              ? " · " + roster
              : choice.storyWriter
                ? " · " + gt`Writer on Neon High`
                : reviewer
                  ? " · " + reviewer.displayName
                  : " · " + gt`Same as lead`}
        </span>
        <ChevronDownIcon aria-hidden className="size-3 opacity-60" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && (
          <Setup
            target={target}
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

function Setup({
  target,
  providers,
  modelOptionsByInstance,
  lead,
  choice,
  close,
}: Props & { choice: GlitchlessCrew; close: () => void }) {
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
  const suggestedWriter = preferredWriter(providers);
  const [writer, setWriter] = useState(choice.writer);
  const suggestedStory = neonWriter(providers);
  const [storyWriter, setStoryWriter] = useState(choice.storyWriter);
  const missingWorker =
    crewAtLaunch(
      { mode, workers, ...(writer ? { writer } : {}), ...(storyWriter ? { storyWriter } : {}) },
      providers,
      lead,
    ) === null;
  const [reviewer, setReviewer] = useState(choice.reviewer);
  const theme = useCrewTheme();
  const [initialEffect] = useState(savedStudioEffect);
  const [effect, setEffect] = useState(initialEffect);
  const entrances = theme
    ? ([initialEffect === "quiet" ? "rush" : initialEffect, "quiet"] as const)
    : effects;

  const effectLabels = { rush: gt`Zerg rush`, warp: gt`Pixel warp`, quiet: gt`Quiet` };
  const candidates = providers.filter((p) => availableReviewer(p, lead));
  const leadName = providers.find((p) => p.instanceId === lead)?.displayName;
  const selected = candidates.find((p) => p.instanceId === reviewer);

  const apply = () => {
    const next: GlitchlessCrew = {
      mode,
      ...(reviewer ? { reviewer } : {}),
      ...(writer ? { writer } : {}),
      ...(storyWriter ? { storyWriter } : {}),
      workers,
    };
    setCrewOverride(target, next);
    saveStudioEffect(effect);
    close();
  };
  return (
    <DialogPopup className="max-w-md">
      <DialogHeader>
        <DialogTitle>
          <T>Worker models</T>
        </DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-3">
          <CrewRoom preview key={mode + effect} mode={mode} rows={[]} effect={effect} />
          <fieldset className="min-w-0 space-y-1.5">
            <legend className="sr-only">
              <T>Worker models</T>
            </legend>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant={!workers.length ? "secondary" : "outline"}
                aria-pressed={!workers.length}
                onClick={() => {
                  setWorkers([]);
                  setWriter(undefined);
                  setStoryWriter(undefined);
                }}
              >
                <T>Same as lead</T>
              </Button>
              {buttons.map(({ model, label }) => {
                const enabled = isPicked(model);
                return (
                  <Button
                    key={JSON.stringify([model.instanceId, model.model])}
                    type="button"
                    size="sm"
                    variant={enabled ? "secondary" : "outline"}
                    className="max-w-full"
                    title={account(model.instanceId)}
                    aria-pressed={enabled}
                    onClick={() => toggle(model)}
                  >
                    {enabled && <CheckIcon aria-hidden className="text-primary" />}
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
            {missingWorker ? (
              <p role="status" className="text-xs text-warning-foreground">
                <T>Choose available workers or use the lead model.</T>
              </p>
            ) : (
              <p className="wrap-anywhere text-xs leading-relaxed text-muted-foreground">
                {workers.length ? (
                  gt`Helpers alternate in order. ${{ providers: workers.map((w) => account(w.instanceId)).join(" + ") }} can read the game folder and brief.`
                ) : (
                  <T>Builders use the model selected in chat.</T>
                )}{" "}
                <T>Each helper uses your provider allowance.</T>
              </p>
            )}
            {(suggestedStory || storyWriter || choice.storyWriter) && (
              <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs">
                <Checkbox
                  checked={!!storyWriter}
                  onCheckedChange={(v) =>
                    setStoryWriter(
                      v ? (choice.storyWriter ?? suggestedStory ?? undefined) : undefined,
                    )
                  }
                />
                <T>Use Neon High for story and dialogue</T>
              </label>
            )}
            {(suggestedWriter || writer || choice.writer) && (
              <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs">
                <Checkbox
                  checked={!!writer}
                  onCheckedChange={(v) =>
                    setWriter(v ? (choice.writer ?? suggestedWriter ?? undefined) : undefined)
                  }
                />
                {gt`Use ${{ model: (writer ?? choice.writer ?? suggestedWriter)?.model === "claude-opus-5-5" ? "Opus 5.5" : "Neon High" }} for the Game Historian`}
              </label>
            )}
          </fieldset>
          <fieldset className="min-w-0">
            <legend className="mb-1 text-xs font-semibold">
              <T>Review provider</T>
            </legend>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-pressed={!reviewer}
                onClick={() => setReviewer(undefined)}
                className="max-w-full"
              >
                <span className="truncate">
                  <T>Lead provider</T>
                  {leadName ? " · " + leadName : ""}
                </span>
                {!reviewer && <CheckIcon className="text-primary" aria-hidden />}
              </Button>
              {candidates.map((p) => (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  key={p.instanceId}
                  aria-pressed={p === selected}
                  onClick={() => setReviewer(p.instanceId)}
                  className="max-w-full"
                >
                  <span className="truncate">{p.displayName}</span>
                  {p === selected && <CheckIcon aria-hidden className="text-primary" />}
                </Button>
              ))}
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              {reviewer && !selected ? (
                <span
                  role="status"
                  className="text-warning-foreground"
                >{gt`Choose a ready reviewer or select the lead provider before sending.`}</span>
              ) : selected ? (
                gt`Choosing ${{ name: selected.displayName }} lets it read the game folder and review brief for this thread.`
              ) : (
                <T>Reviews use the lead provider unless you choose another one.</T>
              )}
            </p>
          </fieldset>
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
      <DialogFooter>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setCrewOverride(target, undefined);
            saveStudioEffect(effect);
            close();
          }}
        >
          <T>Let Glitchy decide</T>
        </Button>
        <Button type="button" variant="ghost" onClick={close}>
          <T>Cancel</T>
        </Button>
        <Button type="button" disabled={missingWorker || (!!reviewer && !selected)} onClick={apply}>
          <T>Use once</T>
        </Button>
      </DialogFooter>
    </DialogPopup>
  );
}
