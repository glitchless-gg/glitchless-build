import { useAtomValue } from "@effect/atom-react";
import {
  resolveEnvironmentMachineKind,
  type EnvironmentId,
  type HostResourcesSnapshot,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { T, part, plural, useGT } from "gt-react";
import { HammerIcon, PlusIcon, SmartphoneIcon } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { serverEnvironment } from "../../state/server";
import { percentOf } from "../chat/ThreadDetailsMachineLoad.logic";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { AddComputerDialog } from "./AddComputer";
import { ComputerName } from "./ComputerName";
import { useThisComputer, type Computer } from "./computers";
import type { StudioGame } from "./gameActivity";
import { OpenOnPhoneDialog } from "./OpenOnPhone";
import { useHeavyWork } from "./useHeavyWork";

const noLoad = Atom.make(AsyncResult.initial<HostResourcesSnapshot, never>());

function watchVisibility(notify: () => void) {
  document.addEventListener("visibilitychange", notify);
  return () => document.removeEventListener("visibilitychange", notify);
}
const isVisible = () => document.visibilityState !== "hidden";

// Asking a computer for its load wakes it, so only ask while someone can see the answer.
function ComputerLoad({ id }: { readonly id: EnvironmentId }) {
  const gt = useGT();
  const visible = useSyncExternalStore(watchVisibility, isVisible, isVisible);
  const result = useAtomValue(
    visible ? serverEnvironment.liveHostResources({ environmentId: id, input: {} }) : noLoad,
  );
  if (result._tag !== "Success") return null;
  const { cpuUtilization, availableMemoryBytes, totalMemoryBytes } = result.value;
  const memory = totalMemoryBytes > 0 ? 1 - availableMemoryBytes / totalMemoryBytes : null;
  return (
    <>
      {cpuUtilization !== null && <span>{gt`CPU ${{ percent: percentOf(cpuUtilization) }}%`}</span>}
      {memory !== null && <span>{gt`Memory ${{ percent: percentOf(memory) }}%`}</span>}
    </>
  );
}

function ComputerRow({
  computer,
  cooking,
  main,
  heavy,
  onAdd,
}: {
  readonly computer: Computer;
  readonly cooking: number;
  readonly main: Computer | undefined;
  readonly heavy: boolean;
  readonly onAdd: () => void;
}) {
  const gt = useGT();
  const here = useThisComputer() === computer.id;
  const { id, name, online, offline, config } = computer;
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
      <span className="flex min-w-0 flex-[1_1_16rem] items-start gap-2">
        <EnvironmentMachineIcon
          aria-hidden
          kind={resolveEnvironmentMachineKind(config)}
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <ComputerName name={name} className="min-w-0 font-semibold wrap-anywhere" />
            {here && (
              <span className="text-xs text-muted-foreground">
                <T>This computer</T>
              </span>
            )}
            {heavy && <HeavyBadge />}
          </span>
          <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
            <span className={online ? "text-success-foreground" : undefined}>
              {online ? gt`Connected` : offline ? gt`Offline` : gt`Connecting…`}
            </span>
            {online && cooking > 0 && (
              <span className="text-info-foreground">{gt`${{ cooking }} cooking`}</span>
            )}
            {online && <ComputerLoad id={id} />}
          </span>
        </span>
      </span>
      {main && heavy ? (
        <span className="ps-6 sm:ps-0">
          <HeavyWorkOff main={main} />
        </span>
      ) : main && main.id !== id && online ? (
        <span className="ps-6 sm:ps-0">
          <HeavyWorkHere main={main} computer={computer} onAdd={onAdd} />
        </span>
      ) : null}
    </li>
  );
}

function HeavyBadge() {
  return (
    <Badge variant="info">
      <HammerIcon aria-hidden />
      <T>Heavy work</T>
    </Badge>
  );
}

function HeavyWorkOff({ main }: { readonly main: Computer }) {
  const gt = useGT();
  const work = useHeavyWork(main, () => {});
  return (
    <Button
      size="sm"
      variant="outline"
      aria-label={gt`Turn off heavy work`}
      disabled={!work.allowed}
      onClick={work.turnOff}
    >
      <T>Turn off</T>
    </Button>
  );
}

function HeavyWorkHere({
  main,
  computer,
  onAdd,
}: {
  readonly main: Computer;
  readonly computer: Computer;
  readonly onAdd: () => void;
}) {
  const gt = useGT();
  const work = useHeavyWork(main, onAdd);
  const { name } = computer;
  return (
    <Button
      size="sm"
      variant="outline"
      aria-label={gt`Send heavy work to ${{ name }}`}
      title={gt`Builds, compiles and playtests run on ${{ name }}.`}
      disabled={!work.allowed}
      onClick={() => work.sendTo(computer)}
    >
      <HammerIcon aria-hidden />
      {work.busy ? gt`Checking…` : gt`Send heavy work here`}
    </Button>
  );
}

/** Every computer Studio knows, and the way to add another one. */
export function StudioComputers({
  games,
  computers,
}: {
  readonly games: readonly StudioGame[];
  readonly computers: readonly Computer[];
}) {
  const gt = useGT();
  const local = useAtomValue(localEnvironmentIdAtom);
  const [dialog, setDialog] = useState<"add" | "phone" | null>(null);
  // A phone has no crews of its own. Show the computer that already sends its work away.
  const main =
    computers.find(({ id }) => id === local) ??
    computers.find(({ settings }) => settings?.heavyWorkEnvironmentId);
  const heavy = main?.settings?.heavyWorkEnvironmentId ?? null;
  const unknown = main && heavy && !computers.some(({ id }) => id === heavy) ? main : undefined;
  const listed = computers.length > 1 || !!unknown;
  // Computers connect in any order. The one that shares its work out stays on top.
  const rows = main ? [main, ...computers.filter((computer) => computer !== main)] : computers;
  const add = () => setDialog("add");
  const actions = (
    <div className="flex flex-wrap items-center gap-1">
      <Button size="sm" variant="ghost-muted" onClick={add}>
        <PlusIcon aria-hidden />
        <T>Add a computer</T>
      </Button>
      <Button size="sm" variant="ghost-muted" onClick={() => setDialog("phone")}>
        <SmartphoneIcon aria-hidden />
        <T>Open on phone</T>
      </Button>
    </div>
  );
  return (
    <>
      {listed ? (
        <section aria-label={gt`Computers`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-build text-base font-semibold">
              <T>Computers</T>
            </h2>
            {actions}
          </div>
          <ul className="mt-1 divide-y rounded-xl border bg-card">
            {rows.map((computer) => (
              <ComputerRow
                key={computer.id}
                computer={computer}
                cooking={
                  games.filter(({ work }) =>
                    work?.threads.some((ref) => ref.environmentId === computer.id),
                  ).length
                }
                main={main}
                heavy={heavy === computer.id}
                onAdd={add}
              />
            ))}
            {unknown && (
              <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="flex flex-wrap items-center gap-2 font-semibold">
                  <T>A computer this app isn’t connected to</T>
                  <HeavyBadge />
                </span>
                <HeavyWorkOff main={unknown} />
              </li>
            )}
          </ul>
        </section>
      ) : (
        actions
      )}
      <AddComputerDialog
        open={dialog === "add"}
        onOpenChange={(open) => setDialog(open ? "add" : null)}
      />
      <OpenOnPhoneDialog
        open={dialog === "phone"}
        onOpenChange={(open) => setDialog(open ? "phone" : null)}
      />
    </>
  );
}

/** "SWARM-1 is offline." and what it was doing, with nothing to press: no answer can reach it. */
export function useAwayComputers(games: readonly StudioGame[], computers: readonly Computer[]) {
  const gt = useGT();
  return computers.flatMap(({ id, name, offline }) => {
    if (!offline) return [];
    let waiting = 0;
    let cooking = 0;
    for (const { away } of games) {
      const known = away?.get(id);
      waiting += known?.waiting ?? 0;
      if (known?.cooking) cooking++;
    }
    if (!waiting && !cooking) return [];
    const text = [
      gt`${{ name }} is offline.`,
      waiting > 0 &&
        gt`${plural({ waiting }, { one: part`${{ waiting }} thing was waiting.`, other: part`${{ waiting }} things were waiting.` })}`,
      cooking > 0 &&
        gt`${plural({ cooking }, { one: part`${{ cooking }} game was cooking.`, other: part`${{ cooking }} games were cooking.` })}`,
    ];
    return [{ id, text: text.filter(Boolean).join(" ") }];
  });
}
