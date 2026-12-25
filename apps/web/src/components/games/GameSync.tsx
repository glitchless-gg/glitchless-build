import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  GameSyncError,
  type EnvironmentId,
  type GameComputers,
  type GameSyncInput,
  type ProjectId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, part, plural, useGT } from "gt-react";
import {
  CheckCircle2Icon,
  CircleAlertIcon,
  CloudIcon,
  DownloadIcon,
  EllipsisIcon,
  HammerIcon,
  MonitorIcon,
  MonitorUpIcon,
  PlusIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useBroadcastMode } from "../../broadcast/broadcastMode";
import { recordPanelUse } from "../../buildUsage";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { formatBytes } from "../../lib/formatBytes";
import { waitForProject } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { toastManager } from "../ui/toast";
import { AddComputerDialog } from "./AddComputer";
import { ComputerName } from "./ComputerName";
import { useComputers, useThisComputer, type Computer } from "./computers";
import type { CloudRow } from "./DevinCloud";
import { RailTip, railRow } from "./GameLinks";
import { useHeavyWork } from "./useHeavyWork";

type Direction = GameSyncInput["direction"];
type Progress = GameComputers["syncs"][number]["progress"];
type Failure = Omit<Extract<Progress, { type: "failed" }>, "reason"> & {
  reason: GameSyncError["reason"] | undefined;
};
type Job = {
  computer: EnvironmentId;
  name: string;
  direction: Direction;
  // What the last copy said before this one started, so its result isn't shown as this one's.
  started?: { before: Progress | undefined; pending: boolean; failure?: Failure };
};

const isSyncError = Schema.is(GameSyncError);

function jobProgress(job: Job | undefined, syncs: GameComputers["syncs"]) {
  if (!job) return;
  const progress = syncs.find(
    (sync) => sync.environmentId === job.computer && sync.direction === job.direction,
  )?.progress;
  if (progress?.type === "checking" || progress?.type === "copying") return progress;
  const { started } = job;
  // A failure left from earlier can resume. An earlier success is just a reason to copy again.
  if (!started) return progress?.type === "failed" ? progress : undefined;
  if (started.failure) return started.failure;
  return started.pending || !progress || progress === started.before
    ? ({ type: "checking" } as const)
    : progress;
}

/** Copies a game to another computer or brings its changes back, and shows how that goes. */
export function GameSync({
  placement,
  environmentId,
  projectId,
  name,
  cloud,
}: {
  readonly cloud?: CloudRow | undefined;
  readonly placement: "card" | "rail";
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly name: string;
}) {
  const gt = useGT();
  const computers = useComputers();
  const owner = computers.find(({ id }) => id === environmentId);
  const others = computers.filter(({ id, online }) => id !== environmentId && online);
  const allowed = useAtomValue(projectEnvironment.syncGame.permissionAtom(environmentId));
  const sync = useAtomCommand(projectEnvironment.syncGame, { reportFailure: false });
  const [job, setJob] = useState<Job>();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [adding, setAdding] = useState(false);
  const available = !!owner?.online && others.length > 0 && allowed;
  // Studio can hold many games. A card only follows its copies once someone asks about them.
  const watching = !!owner?.canSync && (job ? true : available && (placement === "rail" || menu));
  const { data } = useEnvironmentQuery(
    watching ? projectEnvironment.gameComputers({ environmentId, input: { projectId } }) : null,
  );
  const syncs = data?.syncs ?? [];
  const running = syncs.find(
    ({ progress }) => progress.type === "checking" || progress.type === "copying",
  );
  const nameOf = (id: EnvironmentId) =>
    computers.find((computer) => computer.id === id)?.name ?? gt`the other computer`;
  // A copy started in another window has no job here, but it is still this game's copy.
  const shown: Job | undefined =
    job ??
    (running && {
      computer: running.environmentId,
      name: nameOf(running.environmentId),
      direction: running.direction,
    });
  const progress = jobProgress(shown, syncs);
  if (placement === "card" && !available && !shown) return null;

  const start = async (current: Job) => {
    const started = {
      before: syncs.find(
        (item) => item.environmentId === current.computer && item.direction === current.direction,
      )?.progress,
      pending: true,
    };
    setJob({ ...current, started });
    const result = await sync({
      environmentId,
      input: { projectId, environmentId: current.computer, direction: current.direction },
    });
    let failure: Failure | undefined;
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      failure = isSyncError(error)
        ? { type: "failed", reason: error.reason, message: error.message }
        : { type: "failed", reason: undefined, message: gt`The copy couldn’t start.` };
    }
    // Another copy may have been picked while this one was starting.
    setJob((latest) =>
      latest?.started === started
        ? { ...latest, started: { ...started, pending: false, ...(failure ? { failure } : {}) } }
        : latest,
    );
  };
  const pick = (computer: EnvironmentId, direction: Direction) => {
    setJob({ computer, name: nameOf(computer), direction });
    setOpen(true);
  };
  const items =
    owner && !owner.canSync ? (
      <MenuItem disabled>
        <MonitorIcon aria-hidden />
        <span className="wrap-anywhere">{gt`Update Glitchless Build on ${{ name: owner.name }}`}</span>
      </MenuItem>
    ) : (
      others.map((computer) =>
        computer.canSync ? (
          <div key={computer.id}>
            <MenuItem density="touch" onClick={() => pick(computer.id, "send")}>
              <MonitorUpIcon aria-hidden />
              <span className="wrap-anywhere">{gt`Copy to ${{ name: computer.name }}`}</span>
            </MenuItem>
            {data?.copies.some((copy) => copy.environmentId === computer.id) && (
              <MenuItem density="touch" onClick={() => pick(computer.id, "bring")}>
                <DownloadIcon aria-hidden />
                <span className="wrap-anywhere">{gt`Bring back changes from ${{ name: computer.name }}`}</span>
              </MenuItem>
            )}
          </div>
        ) : computer.needsUpdate ? (
          <MenuItem key={computer.id} disabled>
            <MonitorIcon aria-hidden />
            <span className="wrap-anywhere">{gt`Update Glitchless Build on ${{ name: computer.name }}`}</span>
          </MenuItem>
        ) : null,
      )
    );
  const control = (
    <>
      {placement === "rail" ? (
        <RailComputers
          owner={owner}
          others={computers.filter(({ id }) => id !== environmentId)}
          open={menu}
          onOpenChange={setMenu}
          onUse={() => recordPanelUse({ id: projectId }, "Computers")}
          onAdd={() => setAdding(true)}
          cloud={cloud}
        >
          {available && items}
        </RailComputers>
      ) : available ? (
        <Menu open={menu} onOpenChange={setMenu}>
          <MenuTrigger
            render={
              <Button
                size="icon-sm"
                variant="ghost-muted"
                className="relative"
                aria-label={gt`More for ${{ name }}`}
              >
                <EllipsisIcon aria-hidden />
              </Button>
            }
          />
          <MenuPopup align="end" className="max-w-72">
            {items}
          </MenuPopup>
        </Menu>
      ) : null}
      {shown && progress && (
        <span className="relative max-w-full min-w-0">
          <Button
            size="sm-multiline"
            variant="ghost-muted"
            onClick={() => {
              setJob(shown);
              setOpen(true);
            }}
          >
            <SyncLabel job={shown} progress={progress} />
          </Button>
        </span>
      )}
    </>
  );
  return (
    <>
      {control}
      {job && (
        <SyncDialog
          open={open}
          onOpenChange={setOpen}
          job={job}
          progress={progress}
          game={name}
          owner={environmentId}
          ownerName={owner?.name ?? gt`the other computer`}
          onStart={() => void start(job)}
          onConnect={() => {
            setOpen(false);
            setAdding(true);
          }}
        />
      )}
      <AddComputerDialog open={adding} onOpenChange={setAdding} />
    </>
  );
}

/** The game panel's row. It stays when there is nothing to pick, or nobody would find it. */
function RailComputers({
  owner,
  others,
  open,
  onOpenChange: setOpen,
  onUse,
  onAdd,
  cloud,
  children,
}: {
  readonly cloud: CloudRow | undefined;
  readonly owner: Computer | undefined;
  readonly others: readonly Computer[];
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onUse: () => void;
  readonly onAdd: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const onOpenChange = (next: boolean) => {
    if (next) onUse();
    setOpen(next);
  };
  const heavy = owner?.settings?.heavyWorkEnvironmentId ?? null;
  const tip = cloud
    ? gt`Add a computer, choose where heavy work runs or use Devin Cloud.`
    : gt`Add a computer or choose where heavy work runs.`;
  if (owner && (others.length > 0 || heavy !== null))
    return (
      <RailComputersMenu
        owner={owner}
        others={others}
        heavy={heavy}
        open={open}
        onOpenChange={onOpenChange}
        onAdd={onAdd}
        cloud={cloud}
        tip={tip}
      >
        {children}
      </RailComputersMenu>
    );
  const label = (
    <>
      <MonitorIcon aria-hidden />
      <span className="me-auto">
        <T>Computers</T>
      </span>
      {cloud?.status ? (
        <CloudStatus cloud={cloud} />
      ) : (
        <span className="text-xs text-muted-foreground">
          <T>Add a computer</T>
        </span>
      )}
    </>
  );
  if (!cloud)
    return (
      <RailTip
        tip={tip}
        render={
          <button
            type="button"
            className={railRow}
            onClick={() => {
              onUse();
              onAdd();
            }}
          />
        }
      >
        {label}
      </RailTip>
    );
  return (
    <Menu open={open} onOpenChange={onOpenChange}>
      <RailTip
        tip={tip}
        render={<MenuTrigger render={<button type="button" className={railRow} />} />}
      >
        {label}
      </RailTip>
      <MenuPopup align="end" className="max-w-72">
        <AddComputerItem onAdd={onAdd} />
        <CloudItem cloud={cloud} />
      </MenuPopup>
    </Menu>
  );
}

function CloudStatus({ cloud }: { readonly cloud: CloudRow }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <T>Cloud</T> {cloud.status}
    </span>
  );
}

function CloudItem({ cloud }: { readonly cloud: CloudRow }) {
  return (
    <MenuItem density="touch" onClick={cloud.open}>
      <CloudIcon aria-hidden />
      <span className="me-auto">{cloud.name}</span>{" "}
      <span className="min-w-0 truncate text-xs text-muted-foreground">{cloud.action}</span>
    </MenuItem>
  );
}

function AddComputerItem({ onAdd }: { readonly onAdd: () => void }) {
  return (
    <MenuItem density="touch" onClick={onAdd}>
      <PlusIcon aria-hidden />
      <T>Add a computer</T>
    </MenuItem>
  );
}

function RailComputersMenu({
  owner,
  others,
  heavy,
  open,
  onOpenChange,
  onAdd,
  cloud,
  tip,
  children,
}: {
  readonly cloud: CloudRow | undefined;
  readonly tip: string;
  readonly owner: Computer;
  readonly others: readonly Computer[];
  readonly heavy: EnvironmentId | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onAdd: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const here = useThisComputer() === owner.id;
  const work = useHeavyWork(owner, onAdd);
  const worker = others.find(({ id }) => id === heavy);
  const unknown = heavy !== null && heavy !== owner.id && !worker;
  return (
    <Menu open={open} onOpenChange={onOpenChange}>
      <RailTip
        tip={tip}
        render={<MenuTrigger render={<button type="button" className={railRow} />} />}
      >
        <MonitorIcon aria-hidden />
        <span className="me-auto">
          <T>Computers</T>
        </span>
        <span className="flex min-w-0 flex-col items-end gap-0.5 py-1">
          <span className="flex max-w-full min-w-0 items-center gap-1 text-xs text-muted-foreground">
            {work.busy ? (
              gt`Checking…`
            ) : worker ? (
              <>
                <HammerIcon aria-hidden className="size-3.5 shrink-0" />
                <ComputerName name={worker.name} className="truncate" />{" "}
                {worker.offline && <span className="shrink-0">{gt`Offline`}</span>}
              </>
            ) : unknown ? (
              gt`Not connected`
            ) : cloud?.status ? null : (
              gt`Heavy work off`
            )}
          </span>
          {cloud?.status && <CloudStatus cloud={cloud} />}
        </span>
      </RailTip>
      <MenuPopup align="end" className="max-w-72">
        <MenuGroup>
          <MenuGroupLabel>
            <T>Heavy work for all games runs on</T>
          </MenuGroupLabel>
          <MenuRadioGroup
            value={heavy ?? owner.id}
            onValueChange={(id: EnvironmentId) => {
              const next = others.find((computer) => computer.id === id);
              if (next) work.sendTo(next);
              else work.turnOff();
            }}
          >
            <MenuRadioItem closeOnClick value={owner.id} disabled={!work.allowed}>
              <span className="flex items-center gap-2">
                <span className="me-auto min-w-0 wrap-anywhere">
                  {here ? <T>This computer</T> : <ComputerName name={owner.name} />}
                </span>
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
            {others.map((computer) => (
              <MenuRadioItem
                key={computer.id}
                closeOnClick
                value={computer.id}
                disabled={!work.allowed || !computer.online || !computer.canSync}
              >
                <span className="flex items-center gap-2">
                  <ComputerName name={computer.name} className="me-auto min-w-0 wrap-anywhere" />{" "}
                  {computer.offline && (
                    <span className="text-xs text-muted-foreground">{gt`Offline`}</span>
                  )}
                  <MenuRadioItemIndicator />
                </span>
              </MenuRadioItem>
            ))}
            {unknown && (
              <MenuRadioItem value={heavy} disabled>
                <T>A computer this app isn’t connected to</T>
              </MenuRadioItem>
            )}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        {children}
        <AddComputerItem onAdd={onAdd} />
        {cloud && <CloudItem cloud={cloud} />}
      </MenuPopup>
    </Menu>
  );
}

const percent = ({ bytes, totalBytes }: { bytes: number; totalBytes: number }) =>
  totalBytes > 0 ? Math.min(100, Math.floor((bytes / totalBytes) * 100)) : 0;

function SyncLabel({ job, progress }: { job: Job; progress: Progress | Failure }) {
  const gt = useGT();
  const { name, direction } = job;
  const sending = direction === "send";
  if (progress.type === "failed")
    return sending
      ? gt`Copy to ${{ name }} didn’t finish`
      : gt`Changes from ${{ name }} didn’t finish copying`;
  if (progress.type === "done")
    return sending ? gt`Copied to ${{ name }}` : gt`Changes from ${{ name }} are here`;
  if (progress.type === "checking")
    return sending ? gt`Copying to ${{ name }}…` : gt`Bringing changes from ${{ name }}…`;
  return sending
    ? gt`Copying to ${{ name }} · ${{ percent: percent(progress) }}%`
    : gt`Bringing changes from ${{ name }} · ${{ percent: percent(progress) }}%`;
}

function SyncDialog({
  open,
  onOpenChange,
  job,
  progress,
  game,
  owner,
  ownerName,
  onStart,
  onConnect,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly job: Job;
  readonly progress: Progress | Failure | undefined;
  readonly game: string;
  readonly owner: EnvironmentId;
  readonly ownerName: string;
  readonly onStart: () => void;
  readonly onConnect: () => void;
}) {
  const gt = useGT();
  const here = useThisComputer() === owner;
  const startThread = useNewThreadHandler();
  const [opening, setOpening] = useState(false);
  const { name, direction } = job;
  const sending = direction === "send";
  const busy = progress?.type === "checking" || progress?.type === "copying";
  const unlinked =
    progress?.type === "failed" &&
    (progress.reason === "not_linked" || progress.reason === "access");
  const openThere = (remoteProjectId: ProjectId) => {
    const ref = scopeProjectRef(job.computer, remoteProjectId);
    setOpening(true);
    // The other computer lists its new game a moment after the copy lands.
    void waitForProject(ref)
      .then(() => startThread(ref))
      .then(
        () => onOpenChange(false),
        () =>
          toastManager.add({
            type: "error",
            title: gt`${{ name }} hasn’t listed the game yet. Try again in a moment.`,
          }),
      )
      .then(() => setOpening(false));
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {sending ? gt`Copy to ${{ name }}` : gt`Bring back changes from ${{ name }}`}
          </DialogTitle>
          <DialogDescription>{game}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-3 text-sm" aria-live="polite">
            {!progress ? (
              sending ? (
                <>
                  <p>{gt`The whole game goes to ${{ name }}, so you can build, run and test it there.`}</p>
                  <ul className="list-disc space-y-1 ps-5 text-muted-foreground">
                    <li>
                      {here
                        ? gt`This computer keeps its own copy.`
                        : gt`${{ name: ownerName }} keeps its own copy.`}
                    </li>
                    <li>
                      {here
                        ? gt`Chat history stays here.`
                        : gt`Chat history stays on ${{ name: ownerName }}.`}
                    </li>
                    <li>
                      <T>.env files and engine caches are not copied.</T>
                    </li>
                  </ul>
                </>
              ) : (
                <p>{gt`Files that changed on ${{ name }} are copied back. If you both changed a file, yours is kept and theirs goes in a separate folder.`}</p>
              )
            ) : progress.type === "checking" ? (
              <p role="status">
                <T>Checking what needs to be copied…</T>
              </p>
            ) : progress.type === "copying" ? (
              <Copying progress={progress} />
            ) : progress.type === "done" ? (
              <Done progress={progress} job={job} />
            ) : (
              <Failed progress={progress} />
            )}
            {busy && (
              <p className="text-muted-foreground">
                <T>You can close this. The copy keeps going.</T>
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {progress ? gt`Close` : gt`Cancel`}
          </Button>
          {!progress && (
            <Button onClick={onStart}>{sending ? gt`Copy game` : gt`Bring back changes`}</Button>
          )}
          {unlinked && (
            <Button variant="outline" onClick={onConnect}>
              <T>Connect the computers</T>
            </Button>
          )}
          {progress?.type === "failed" && (
            <Button onClick={onStart}>
              <T>Try again</T>
            </Button>
          )}
          {progress?.type === "done" && sending && (
            <Button disabled={opening} onClick={() => openThere(progress.remoteProjectId)}>
              {gt`Open on ${{ name }}`}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function Copying({ progress }: { progress: Extract<Progress, { type: "copying" }> }) {
  const gt = useGT();
  const { files, totalFiles, bytes, totalBytes } = progress;
  const done = percent(progress);
  return (
    <div className="space-y-2 tabular-nums">
      <div
        role="progressbar"
        aria-label={gt`Copying`}
        aria-valuenow={done}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${done}%` }} />
      </div>
      <p>{gt`${{ files }} of ${{ totalFiles }} files · ${{ copied: formatBytes(bytes) }} of ${{ total: formatBytes(totalBytes) }}`}</p>
    </div>
  );
}

function Done({ progress, job }: { progress: Extract<Progress, { type: "done" }>; job: Job }) {
  const gt = useGT();
  const broadcast = useBroadcastMode();
  const { changed, conflictFolder, skipped = 0 } = progress;
  const { name } = job;
  const both = progress.conflicts.length;
  const sending = job.direction === "send";
  return (
    <>
      <p role="status" className="flex items-start gap-2 font-medium">
        <CheckCircle2Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-success-foreground" />
        <span className="min-w-0">
          {changed === 0
            ? both || skipped
              ? gt`No other files changed.`
              : gt`Both computers already match.`
            : sending
              ? gt`${plural({ changed }, { one: part`${{ changed }} file changed on ${{ name }}.`, other: part`${{ changed }} files changed on ${{ name }}.` })}`
              : gt`${plural({ changed }, { one: part`${{ changed }} file changed here.`, other: part`${{ changed }} files changed here.` })}`}
        </span>
      </p>
      {both > 0 && (
        <p className="wrap-anywhere">
          {sending
            ? gt`${plural({ both }, { one: part`You both changed ${{ both }} file. ${{ name }} kept its own.`, other: part`You both changed ${{ both }} files. ${{ name }} kept its own.` })}`
            : conflictFolder && !broadcast
              ? gt`${plural({ both }, { one: part`You both changed ${{ both }} file. Yours is kept, theirs is in ${{ folder: conflictFolder }}`, other: part`You both changed ${{ both }} files. Yours are kept, theirs are in ${{ folder: conflictFolder }}` })}`
              : gt`${plural({ both }, { one: part`You both changed ${{ both }} file. Yours is kept, theirs is in a separate folder in your game.`, other: part`You both changed ${{ both }} files. Yours are kept, theirs are in a separate folder in your game.` })}`}
        </p>
      )}
      {skipped > 0 && (
        <p className="text-muted-foreground">
          {gt`${plural({ skipped }, { one: part`${{ skipped }} item wasn’t copied. Links and names that don’t work on every computer stay behind.`, other: part`${{ skipped }} items weren’t copied. Links and names that don’t work on every computer stay behind.` })}`}
        </p>
      )}
    </>
  );
}

function Failed({ progress }: { progress: Failure | Extract<Progress, { type: "failed" }> }) {
  const gt = useGT();
  // The message can name a file.
  const broadcast = useBroadcastMode();
  return (
    <>
      <p role="alert" className="flex items-start gap-2 font-medium">
        <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
        <span className="min-w-0 wrap-anywhere">
          {broadcast ? gt`The copy didn’t finish.` : progress.message}
        </span>
      </p>
      <p className="text-muted-foreground">
        <T>Files already copied are kept, so trying again picks up where it stopped.</T>
      </p>
    </>
  );
}
